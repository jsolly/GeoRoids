import { DAMAGE, GAME } from '../../shared/constants/gameplay';
import { consumeTickAccumulator, GAME_TICK_MS } from '../../shared/gameClock';
import { isTowCableUtility } from '../../shared/shipUtilities';
import { boundedDiagnosticError } from '../../shared/stateDiagnostics';
import { spiderHitRadius } from '../../shared/terrainSpider';
import type {
  AsteroidData,
  AsteroidDestroyEvent,
  AsteroidHitEvent,
  FurnaceDelivery,
  LootData,
  SatellitePickupCollected,
  ShipKitId,
} from '../../shared-types';
import { updateShipLoops } from '../audio/shipLoops';
import { playCue } from '../audio/soundEngine';
import { bindGameAudio, resetGameAudio } from '../audio/spatialAudio';
import { mountSpiderScore } from '../audio/spiderScore';
import { playDeliveryAccepted, playRockDestroyed, resetWorldSounds } from '../audio/worldSounds';
import { clientPerformance } from '../diagnostics/performanceMetrics';
import { LootField } from '../entities/loot/LootField';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { advanceRemotePlayerShips } from '../entities/player/remoteShips';
import { Roid, RoidBelt } from '../entities/roid/Roid';
import { bindHarpoonFieldSource, publishHarpoonField } from '../entities/ship/harpoonField';
import { isShipCollisionImmune } from '../entities/ship/shipUtils';
import { noteFurnacePipePulse, resetFurnacePipePulses } from '../fx/furnacePipePulse';
import { playLocalHaptic } from '../fx/haptics';
import { resetDesktopMouse } from '../input/mouse';
import { updateMovementLock } from '../input/movementLock';
import { tickTouchControls } from '../input/touchControls';
import { advanceMeteors } from '../network/meteorField';
import { resolveLocalShipContacts } from '../network/prediction/localShipContacts';
import type { MotionReport } from '../network/prediction/motionDiagnostics';
import type { CrewHull, RockFrame } from '../network/prediction/rockMotion';
import {
  applyAsteroidRow,
  bindAsteroidFieldApply,
  bindRockStrikes,
  unbindAsteroidFieldApply,
  unbindRockStrikes,
} from '../network/services/asteroidFieldSync';
import { ConnectionManager, type PlayerJoinOutcome } from '../network/services/ConnectionManager';
import { CollisionManager } from '../physics/CollisionManager';
import { getSpiderField } from '../physics/terrain/spiderSession';
import { stopTerrainPrefetch } from '../physics/terrain/terrainSession';
import {
  drawGame,
  presentRockBreak,
  presentRockCreated,
  presentRockHit,
  presentRockImpacts,
  resetWorldScene,
} from '../rendering/canvas';
import { canvasManager } from '../rendering/canvasSurface';
import { crewCallsigns } from '../rendering/crewCallsigns';
import { noteCrewHaul } from '../rendering/hud/crewHaul';
import { noteLocalDelivery } from '../rendering/hud/hudFx';
import { HUD_INK } from '../rendering/hud/hudStyle';
import { noteCrewChip, noteLocalChip } from '../rendering/hud/rockTarget';
import { cutRocksAhead } from '../rendering/scene/rockEffects';
import { fitOf, ownHullReady, ShipHullError } from '../rendering/scene/shipHulls';
import { isGameOverlayOpen } from '../runtime/overlayState';
import { getPreferredLoadout, launchNotice } from '../runtime/shipLoadout';
import { getSelectedShipKitId } from '../runtime/shipSelection';
import { syncCargoFullHint } from '../ui/cargoFullHint';
import { mountFurnaceTravelPrompt, syncFurnaceTravelPrompt } from '../ui/furnaceTravelPrompt';
import { isPlayCovered, setLaunchHold, setPlayView } from '../ui/uiUtils';
import { bindUniverseMapField } from '../ui/universeMap';
import { logger } from '../utils/Logger';
import { GameStateManager } from './services/GameStateManager';
import { InputManager } from './services/InputManager';

/**
 * How often a page that is not simulating reports its pilot: well inside the
 * 30 s after which the server drops a silent ship (`EntityManager`).
 */
const IDLE_POSE_MS = 10_000;

export class GameController {
  private harpoonBodies() {
    return [
      ...this.currRoidBelt.getRoids(),
      ...getSpiderField().spiders.map((spider) => ({
        kind: 'spider' as const,
        id: spider.id,
        position: spider.position,
        velocity: { x: 0, y: 0 },
        health: spider.health,
        size: spiderHitRadius(spider.id),
      })),
    ];
  }

  private static instance: GameController;

  private gameStateManager: GameStateManager;
  private playerManager: PlayerManager;
  private inputManager: InputManager;
  private networkManager: ConnectionManager;
  private collisionManager: CollisionManager;

  private currRoidBelt: RoidBelt;
  private readonly localFirstPlayers: Player[] = [];
  private simulationAccumulatorMs = 0;
  private readonly remoteCargo = new Map<string, number>();
  private readonly drawnHull = { x: 0, y: 0 };
  /** Play has painted its one warm-up frame under the title's launch. */
  private paintedUnderLaunch = false;

  private constructor() {
    this.gameStateManager = GameStateManager.getInstance();
    this.networkManager = ConnectionManager.getInstance();
    this.playerManager = PlayerManager.getInstance({
      networkPort: this.networkManager,
      combatNetwork: this.networkManager.combatNetwork,
    });
    this.inputManager = InputManager.getInstance();
    this.collisionManager = CollisionManager.getInstance();
    // Initialize with empty asteroid belt - will be populated by server
    this.currRoidBelt = new RoidBelt();
  }

  private runtimeListeners: AbortController | null = null;
  private joinGeneration = 0;
  private idlePoseTimer: ReturnType<typeof setInterval> | null = null;
  /** Whether a simulation step reported its pose since the idle timer last looked. */
  private flewSinceIdleCheck = false;

  /**
   * Every simulation step reports its own pose. A page that is not simulating
   * (a hidden tab) still has to say its pilot is there, so the server keeps
   * the ship; that is all this slow timer is for.
   */
  private startIdlePoses(): void {
    this.stopIdlePoses();
    this.idlePoseTimer = setInterval(() => {
      if (!this.flewSinceIdleCheck) {
        this.playerManager.updateNetworkState();
      }
      this.flewSinceIdleCheck = false;
    }, IDLE_POSE_MS);
  }

  private stopIdlePoses(): void {
    if (this.idlePoseTimer !== null) {
      clearInterval(this.idlePoseTimer);
      this.idlePoseTimer = null;
    }
  }

  /** Reattach the retained production graph for one mounted browser shell. */
  attachRuntime(): void {
    if (this.runtimeListeners) {
      return;
    }
    this.runtimeListeners = new AbortController();
    mountSpiderScore(this.runtimeListeners.signal);
    mountFurnaceTravelPrompt(this.runtimeListeners.signal);
    bindGameAudio({
      getListenerPosition: () => this.playerManager.getLocalShip()?.position,
      getViewport: () => {
        const canvas = canvasManager.getCanvas();
        if (!canvas) {
          return undefined;
        }
        const viewport = canvasManager.getViewportSize();
        return {
          width: viewport.width,
          height: viewport.height,
          rotation: 0,
        };
      },
    });

    bindHarpoonFieldSource(() => this.harpoonBodies());
    bindUniverseMapField(() => this.currRoidBelt.getRoids());
    this.networkManager.attachRuntime(this.runtimeListeners.signal);
    this.setupNetworkDisconnectionHandler(this.runtimeListeners.signal);
    window.gameController = this;
  }

  detachRuntime(): void {
    resetWorldScene();
    resetWorldSounds();
    this.joinGeneration++;
    this.gameStateManager.setIsGameRunning(false);
    this.runtimeListeners?.abort();
    this.runtimeListeners = null;
    this.cleanupServerAsteroidListeners();
    this.inputManager.detachRuntime();
    this.stopIdlePoses();
    this.networkManager.disconnect();
    resetGameAudio();
    stopTerrainPrefetch();
    bindHarpoonFieldSource(null);
    bindUniverseMapField(() => []);
    if (window.gameController === this) {
      delete window.gameController;
    }
  }

  static getInstance(): GameController {
    if (!GameController.instance) {
      GameController.instance = new GameController();
    }
    return GameController.instance;
  }

  // Game lifecycle methods
  newGame(playerName?: string, kitId?: ShipKitId): void {
    resetWorldScene();
    resetWorldSounds();
    resetFurnacePipePulses();
    this.simulationAccumulatorMs = 0;
    // Create new player
    this.playerManager.createLocalPlayer(kitId ?? getSelectedShipKitId());

    // Set the player name if provided
    if (playerName != null && playerName !== '') {
      this.playerManager.setPlayerName(playerName);
    }

    // startGame waits for the authoritative asteroid field.
  }

  /**
   * Start a game and join it. Resolves how the player's join ended (see
   * `joinAndWaitForWorld`), or undefined when a newer start superseded it.
   */
  async startGame(playerName?: string, kitId?: ShipKitId): Promise<PlayerJoinOutcome | undefined> {
    logger.debug('GAME_CONTROLLER', 'startGame called', { kitId });
    this.attachRuntime();
    const generation = ++this.joinGeneration;
    const joinStartedAt = performance.now();
    try {
      this.resetSessionForNewGame();
      clientPerformance.join(joinStartedAt);
      this.newGame(playerName, kitId ?? getSelectedShipKitId());
      // Held before the join goes out, which tells the server so: the new hull stays parked and
      // out of harm from its first moment in the world until the pilot first uses the ship or a tool (`takeControls`).
      setLaunchHold(true);
      updateMovementLock();

      // Connect before joining the server-owned world.
      await this.networkManager.connect();
      if (generation !== this.joinGeneration) {
        return undefined;
      }

      logger.debug('NETWORK', 'Connected to server, using server-authoritative game state');
      // Empty belt + listeners must be ready before join so the first
      // asteroidCreateBatch / snapshot cannot land on a static local set.
      this.currRoidBelt = new RoidBelt();
      this.networkManager.rockMotion.clear();
      this.setupServerAsteroidListeners();
      const joined = await this.networkManager.joinAndWaitForWorld();
      if (generation !== this.joinGeneration) {
        return undefined;
      }
      if (joined !== true) {
        this.gameStateManager.setIsGameRunning(false);
        setPlayView(false);
        return joined;
      }
      const pilot = this.playerManager.getLocalPlayer();
      if (!pilot) {
        throw new Error('Cannot initialize input listeners without a local player');
      }
      // The title stays up until this ship can be drawn as it is fitted; it is parked, out of harm,
      // all the while.
      await ownHullReady(fitOf(pilot.ship));
      if (generation !== this.joinGeneration) {
        return undefined;
      }
      setPlayView(true);
      this.gameStateManager.setIsGameRunning(true);

      // The join asks for the hangar's refit, so name it before the server's answer lands.
      this.gameStateManager.setNotice(
        launchNotice(pilot.ship.kitId, getPreferredLoadout() ?? pilot.ship.loadout)
      );
      logger.debug('GAME_CONTROLLER', 'Initializing input listeners');
      this.inputManager.initializeListeners(canvasManager.requireCanvas());

      // Begin sending continuous local player updates to server
      this.startIdlePoses();

      // The title's launch voices the arrival (its ignition and the launch stinger), so the
      // first spawn plays no respawn tone of its own.
      window.dispatchEvent(new CustomEvent('gameStart'));
      return true;
    } catch (error) {
      if (generation !== this.joinGeneration) {
        return undefined;
      }
      clientPerformance.joinFailed();
      this.gameStateManager.setIsGameRunning(false);
      this.networkManager.disconnect();
      setPlayView(false);
      if (error instanceof ShipHullError) {
        throw error;
      }
      const reportedError = boundedDiagnosticError(error, 'Unknown connection failure');
      const errorMessage = reportedError.message;

      logger.error('NETWORK', 'Failed to connect to game server', reportedError);

      throw new Error(`Network connection failed: ${errorMessage}`, {
        cause: error,
      });
    }
  }

  // Event handler methods for server asteroid synchronization
  private applyServerAsteroidCreated = (asteroid: AsteroidData, tick: number): void => {
    const roid = new Roid(asteroid);
    this.currRoidBelt.add(roid);
    this.networkManager.rockMotion.receive(roid, asteroid, tick);
    presentRockCreated(roid);
  };

  private applyServerAsteroidUpdated = (
    asteroidId: string,
    updates: AsteroidData,
    tick: number
  ): void => {
    const roid = this.currRoidBelt.getById(asteroidId);
    if (roid) {
      applyAsteroidRow(roid, updates);
      this.networkManager.rockMotion.receive(roid, updates, tick);
    }
  };

  private removeServerAsteroid = (
    event: AsteroidDestroyEvent,
    showDestructionVfx: boolean
  ): void => {
    const { asteroidId } = event;

    const roid = this.currRoidBelt.getById(asteroidId);
    if (!roid) {
      return;
    }
    // A rock this pilot's own shoulder shattered broke here when it was struck.
    const shown = this.networkManager.rockMotion.brokeHere(asteroidId);
    this.networkManager.rockMotion.forget(asteroidId);
    if (showDestructionVfx && !shown) {
      this.showRockBreak(roid, event.breakerId === this.networkManager.getLocalPlayerId(), event);
    }
    this.currRoidBelt.remove(roid);
  };

  /** Play the break of `roid` where it is drawn, with what the server's `event` says of it, if it has. */
  private showRockBreak(roid: Roid, own: boolean, event?: AsteroidDestroyEvent): void {
    playRockDestroyed(
      {
        asteroidId: roid.id,
        at: roid.position,
        ...(roid.material ? { material: roid.material } : {}),
        size: roid.r,
        own,
        tough: roid.maxHealth > DAMAGE.LASER_HIT,
        fragment: roid.fragment !== undefined,
        ...(event?.consumedBy ? { consumedBy: event.consumedBy } : {}),
        ...(event?.cause === 'smash' ? { smash: true } : {}),
        ...(this.towedRockIds().includes(roid.id) ? { towed: true } : {}),
      },
      performance.now()
    );
    // The break's own report of the rock's drift and spin, so its debris flies where the crew saw it go.
    presentRockBreak(
      roid,
      event?.debris ?? { velocity: roid.velocity, spin: roid.angularVelocity },
      event?.consumedBy === 'furnace'
    );
  }

  /** Every rock some pilot currently holds on a tow line. */
  private towedRockIds(): string[] {
    const local = this.playerManager.getLocalPlayer();
    const players = local
      ? [local, ...this.networkManager.getAllPlayers()]
      : this.networkManager.getAllPlayers();
    return players.flatMap(({ ship }) =>
      ship.harpoonTargetId === null || ship.harpoonTargetId === '' ? [] : [ship.harpoonTargetId]
    );
  }

  private applyServerAsteroidDestroyed = (event: AsteroidDestroyEvent): void => {
    this.removeServerAsteroid(event, true);
  };

  private applyServerAsteroidHit = (event: AsteroidHitEvent): void => {
    const roid = this.currRoidBelt.getById(event.asteroidId);
    if (roid) {
      presentRockHit(roid, event.position);
      if (event.shooterId === this.networkManager.getLocalPlayerId()) {
        noteLocalChip(roid.id, event.material ?? roid.material, event.wear ?? 0);
      } else {
        noteCrewChip(roid.id, event.shooterId);
      }
    }
  };

  private applyServerAsteroidReconciled = (asteroidId: string): void => {
    this.removeServerAsteroid({ asteroidId }, false);
  };

  private handleSatellitePickupCollected = (event: Event): void => {
    const detail = (event as CustomEvent<SatellitePickupCollected>).detail;
    if (
      detail?.playerId !== this.networkManager.getLocalPlayerId() ||
      !detail.pickupName ||
      !Number.isFinite(detail.scoreBonus)
    ) {
      return;
    }
    this.gameStateManager.setPickupMessage(detail.pickupName);
  };

  private handleFurnaceDelivery = (event: Event): void => {
    const delivery = (event as CustomEvent<FurnaceDelivery>).detail;
    noteFurnacePipePulse(delivery.furnaceId);
    const reward = delivery.rewards.find(
      (item) => item.playerId === this.networkManager.getLocalPlayerId()
    );
    if (!reward) {
      // A crewmate fed the shared build order: say who, and sound it, so their haul is the crew's.
      const carrier = delivery.rewards[0];
      if (carrier !== undefined) {
        noteCrewHaul({
          name: carrier.playerName,
          color: crewCallsigns.colorOf(carrier.playerId, HUD_INK.teammate),
          material: delivery.material,
          points: delivery.rewards.reduce((sum, item) => sum + item.points, 0),
          position: delivery.position,
        });
        playCue('hud-crew-credit');
      }
      return;
    }
    // The band stops on the furnace's swallow; the HUD stages the payout as one beat and sounds
    // the reward, which brings the band back, when its figure lands.
    playDeliveryAccepted(delivery.position, performance.now());
    noteLocalDelivery(
      delivery.position,
      delivery.material,
      delivery.rewards.filter((share) => share !== reward)
    );
    playLocalHaptic(true, 'pickup');
  };

  private setupServerAsteroidListeners(): void {
    this.cleanupServerAsteroidListeners();
    bindAsteroidFieldApply({
      readBelt: () => this.currRoidBelt.getRoids(),
      onCreated: this.applyServerAsteroidCreated,
      onUpdated: this.applyServerAsteroidUpdated,
      onDestroyed: this.applyServerAsteroidDestroyed,
      onReconciled: this.applyServerAsteroidReconciled,
    });
    bindRockStrikes({
      onHit: this.applyServerAsteroidHit,
      onImpacts: presentRockImpacts,
    });
    window.addEventListener('satellitePickupCollected', this.handleSatellitePickupCollected);
    window.addEventListener('furnaceDelivery', this.handleFurnaceDelivery);
  }

  private cleanupServerAsteroidListeners(): void {
    unbindAsteroidFieldApply();
    unbindRockStrikes();
    window.removeEventListener('satellitePickupCollected', this.handleSatellitePickupCollected);
    window.removeEventListener('furnaceDelivery', this.handleFurnaceDelivery);
  }

  private resetSessionForNewGame(): void {
    this.gameStateManager.clearPickupMessage();
    canvasManager.clearPlayfield();
    this.stopIdlePoses();
    this.networkManager.disconnect({ newSession: true });
  }

  getCurrPlayer() {
    return this.playerManager.getLocalPlayer();
  }

  getCurrRoidBelt(): RoidBelt {
    return this.currRoidBelt;
  }

  getCurrRoidCount(): number {
    return this.currRoidBelt.size();
  }

  getLoot(): LootData[] {
    return LootField.getInstance().getAll();
  }

  getIsGameRunning(): boolean {
    return this.gameStateManager.getIsGameRunning();
  }

  /** Stop a broken frame from repeating while the visible restart notice is shown. */
  stopAfterFrameFailure(): void {
    this.gameStateManager.setIsGameRunning(false);
    this.stopIdlePoses();
    this.inputManager.releaseHeldInput();
    this.networkManager.disconnect();
    setPlayView(false);
  }

  getNetworkManager(): ConnectionManager {
    return this.networkManager;
  }

  private setupNetworkDisconnectionHandler(signal: AbortSignal): void {
    // ConnectionManager re-joins a reopened socket itself. A terminal join,
    // protocol or reconnect failure leaves play.
    window.addEventListener(
      'networkPermanentlyDisconnected',
      () => {
        // Only stop the game when reconnection has permanently failed
        this.gameStateManager.setIsGameRunning(false);
        this.stopIdlePoses();
        setPlayView(false);
      },
      { signal }
    );
  }

  /** Resume from current authoritative state instead of replaying hidden presentation time. */
  resetPresentationClock(): void {
    this.simulationAccumulatorMs = 0;
    this.networkManager.netClock.resync();
  }

  /**
   * How the local ship and the rocks near it were corrected since the last
   * reset, and how far the drawn hull strayed from its own velocity between
   * repaints (`src/network/prediction/motionDiagnostics.ts`). Pass `reset` to
   * start a new measurement after reading.
   */
  motionReport(reset = false): MotionReport {
    const diagnostics = this.networkManager.motionDiagnostics;
    const report = diagnostics.report();
    if (reset) {
      diagnostics.reset();
    }
    return report;
  }

  // Update game state (movement, physics, etc.)
  updateGame(dtMs: number = 1000 / GAME.FPS): void {
    const currPlayer = this.playerManager.getLocalPlayer();
    if (!currPlayer) {
      return;
    }

    const elapsed = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 1000 / GAME.FPS;
    this.simulationAccumulatorMs += elapsed;
    const { frames, remainingMs, discardedMs } = consumeTickAccumulator(
      this.simulationAccumulatorMs
    );
    this.simulationAccumulatorMs = remainingMs;
    this.networkManager.netClock.catchUp(frames, Math.round(discardedMs / GAME_TICK_MS));

    for (let frame = 0; frame < frames; frame++) {
      this.advanceSimulationFrame(currPlayer);
    }
  }

  /** Movement, timers, and swept collisions share one 60 Hz step. */
  private advanceSimulationFrame(currPlayer: Player): void {
    updateMovementLock();
    syncFurnaceTravelPrompt();
    syncCargoFullHint();
    if (currPlayer.ship.health <= 0 || currPlayer.ship.exploding) {
      resetDesktopMouse(currPlayer);
    }
    tickTouchControls(currPlayer);
    const network = this.networkManager;
    network.netClock.advanceFrame();
    advanceMeteors(network.netClock.predictionTick());
    const ship = currPlayer.ship;
    ship.serverOwnsMotion = network.serverMovesHull();
    ship.update();
    // Only free flight is measured: a wreck, a ride or a server-carried hull
    // is placed by snapshots, not flown.
    if (
      ship.health > 0 &&
      !ship.exploding &&
      !ship.furnaceTransit &&
      !ship.rescue &&
      !ship.serverOwnsMotion &&
      (ship.downedUntil === null || ship.downedUntil === 0)
    ) {
      network.motionDiagnostics.noteSimulatedStep(ship.velocity);
    } else {
      network.motionDiagnostics.noteOutOfFlight();
    }

    // Remote ships, projectiles and lifecycle share the local ship's
    // simulation clock; remotes are drawn on their snapshot timelines.
    const allPlayers = network.getAllPlayers();
    advanceRemotePlayerShips(allPlayers, network.netClock.interpolationTick());

    // Rocks near the local hull are predicted at its tick and meet it here;
    // every other rock is drawn from snapshots.
    const frame = this.rockFrame(currPlayer, allPlayers);
    network.rockMotion.step(frame);
    // The local cable's share of the load holds the hull back on its next step.
    network.rockMotion.takeHullPull(ship.towPull);
    const shattered = resolveLocalShipContacts(
      ship,
      currPlayer.serverSpawnProtectionTimer,
      network.rockMotion,
      network.motionDiagnostics
    );
    for (const roid of shattered) {
      this.showRockBreak(roid, true);
    }
    network.rockMotion.present();
    // Bolts fly on once the rocks they may strike stand where this step has them.
    network.boltMotion.step();
    ship.lasers = network.boltMotion.drawnFor(undefined);
    for (const player of allPlayers) {
      if (player !== currPlayer) {
        player.ship.lasers = network.boltMotion.drawnFor(player.id);
      }
    }
    network.localCorrection.decay();
    this.publishLiveHarpoonField();

    // Flash local wall contact. The server judges it, and every other contact, from the pose.
    this.collisionManager.checkBoundaryCollisions([ship]);
    // One pose for each step, from inside the step. A page that paints late flies several steps
    // in one go: each reaches the server, so no contact is skipped and none is reported twice,
    // and while the page flies nothing the server hears nothing and keeps the travel it owes.
    this.playerManager.updateNetworkState();
    this.flewSinceIdleCheck = true;

    // Update game state manager
    this.gameStateManager.updatePickupMessageTimer();
  }

  private rockFrame(local: Player, allPlayers: readonly Player[]): RockFrame {
    const ship = local.ship;
    this.remoteCargo.clear();
    const crew: CrewHull[] = [];
    for (const player of allPlayers) {
      const remote = player.ship;
      if (player !== local && remote.health > 0 && !remote.exploding) {
        const {
          position,
          velocity,
          r,
          kitId,
          loadout,
          contourDraftFrames,
          contourLock,
          thrusting,
        } = remote;
        const immune = player.serverSpawnProtectionTimer > 0 || isShipCollisionImmune(remote);
        crew.push({
          position,
          velocity,
          r,
          kitId,
          loadout,
          contourDraftFrames,
          contourLock,
          thrusting,
          immune,
        });
      }
      const target = remote.harpoonTargetId;
      if (player !== local && target != null && target !== '') {
        const hauls = isTowCableUtility(remote) && !remote.exploding && remote.health > 0;
        this.remoteCargo.set(target, (this.remoteCargo.get(target) ?? 0) + (hauls ? 1 : 0));
      }
    }
    const clock = this.networkManager.netClock;
    return {
      clock,
      crew,
      crewTick: clock.interpolationTick() ?? clock.predictionTick(),
      hull: ship.health > 0 && !ship.exploding && !ship.furnaceTransit ? ship : undefined,
      remoteCargo: this.remoteCargo,
    };
  }

  private publishLiveHarpoonField(): void {
    publishHarpoonField(this.harpoonBodies());
  }

  private playersWithLocal(local: Player, allPlayers: Player[]): Player[] {
    this.localFirstPlayers.length = 0;
    this.localFirstPlayers.push(local);
    for (const player of allPlayers) {
      this.localFirstPlayers.push(player);
    }
    return this.localFirstPlayers;
  }

  // Simple render method - no game logic, just rendering
  renderGame(): void {
    const currPlayer = this.playerManager.getLocalPlayer();
    if (!currPlayer) {
      return;
    }

    // Use ConnectionManager's player list which has the correct names from server
    const allPlayers = this.networkManager.getAllPlayers();
    const playersToRender = allPlayers.includes(currPlayer)
      ? allPlayers
      : this.playersWithLocal(currPlayer, allPlayers);

    const cargoId = currPlayer.ship.towCable?.targetId;
    updateShipLoops(
      currPlayer.ship,
      cargoId === undefined ? undefined : this.currRoidBelt.getById(cargoId),
      playersToRender.filter((player) => player !== currPlayer),
      this.currRoidBelt.getRoids()
    );
    // The hangar stands over the whole screen, and has the frame to itself.
    if (isGameOverlayOpen('hangar')) {
      return;
    }
    // Under the title's launch, play cuts the rocks the ship lands among a few a frame, paints
    // one frame once its renderer stands (which warms up) and then none until the launch's cloud
    // opens on it.
    if (isPlayCovered()) {
      const view = canvasManager.getViewportSize();
      const reach = Math.hypot(view.width, view.height) / 2 / canvasManager.getPlayfieldScale();
      const cut = cutRocksAhead(this.currRoidBelt.getRoids(), currPlayer.ship.position, reach);
      if (!cut || this.paintedUnderLaunch || !canvasManager.worldStands()) {
        return;
      }
      this.paintedUnderLaunch = true;
    } else {
      this.paintedUnderLaunch = false;
    }
    // A server correction of the local hull is drawn easing in; everything
    // else reads the simulated pose.
    const ship = currPlayer.ship;
    const simulated = ship.position;
    const drawn = this.drawnHull;
    this.networkManager.localCorrection.drawnInto(simulated, drawn);
    this.networkManager.motionDiagnostics.noteDrawn(drawn.x, drawn.y, simulated.x, simulated.y);
    if (drawn.x === simulated.x && drawn.y === simulated.y) {
      drawGame(currPlayer, this.currRoidBelt, playersToRender, this.networkManager.rockMotion);
      return;
    }
    ship.position = { x: drawn.x, y: drawn.y };
    try {
      drawGame(currPlayer, this.currRoidBelt, playersToRender, this.networkManager.rockMotion);
    } finally {
      ship.position = simulated;
    }
  }
}
