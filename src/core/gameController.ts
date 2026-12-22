import { GAME } from '../../shared/constants/gameplay';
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
import { updateRouteMusic } from '../audio/routeMusic';
import { updateShipLoops } from '../audio/shipLoops';
import { playCue } from '../audio/soundEngine';
import { bindGameAudio, resetGameAudio } from '../audio/spatialAudio';
import { mountSpiderScore } from '../audio/spiderScore';
import { playRockDestroyed, resetWorldSounds } from '../audio/worldSounds';
import { clientPerformance } from '../diagnostics/performanceMetrics';
import { LootField } from '../entities/loot/LootField';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { advanceRemotePlayerShips } from '../entities/player/remoteLasers';
import { Roid, RoidBelt } from '../entities/roid/Roid';
import { bindHarpoonFieldSource, publishHarpoonField } from '../entities/ship/harpoonField';
import { noteFurnacePipePulse, resetFurnacePipePulses } from '../fx/furnacePipePulse';
import { playLocalHaptic } from '../fx/haptics';
import { resetDesktopMouse } from '../input/mouse';
import { tickTouchControls } from '../input/touchControls';
import { resolveLocalShipContacts } from '../network/prediction/localShipContacts';
import type { MotionReport } from '../network/prediction/motionDiagnostics';
import type { RockFrame } from '../network/prediction/rockMotion';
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
import { noteLocalDelivery } from '../rendering/hud/hudFx';
import { noteCrewChip, noteLocalChip } from '../rendering/hud/rockTarget';
import { getSelectedShipKitId } from '../runtime/shipSelection';
import { syncCargoFullHint } from '../ui/cargoFullHint';
import { mountFurnaceTravelPrompt, syncFurnaceTravelPrompt } from '../ui/furnaceTravelPrompt';
import { isPlayCovered, setPlayView } from '../ui/uiUtils';
import { bindUniverseMapField } from '../ui/universeMap';
import { logger } from '../utils/Logger';
import { GameStateManager } from './services/GameStateManager';
import { InputManager } from './services/InputManager';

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
  /** True once this contact run's overlapping pose has actually been sent. */
  private boundaryContactReported = false;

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
  private poseTimer: ReturnType<typeof setInterval> | null = null;

  private startPoseUpdates(): void {
    this.stopPoseUpdates();
    this.poseTimer = setInterval(() => this.playerManager.updateNetworkState(), GAME_TICK_MS);
  }

  private stopPoseUpdates(): void {
    if (this.poseTimer !== null) {
      clearInterval(this.poseTimer);
      this.poseTimer = null;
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
    this.stopPoseUpdates();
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
    this.boundaryContactReported = false;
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
      setPlayView(true);
      this.gameStateManager.setIsGameRunning(true);

      if (!this.playerManager.getLocalPlayer()) {
        throw new Error('Cannot initialize input listeners without a local player');
      }
      logger.debug('GAME_CONTROLLER', 'Initializing input listeners');
      this.inputManager.initializeListeners(canvasManager.requireCanvas());

      // Begin sending continuous local player updates to server
      this.startPoseUpdates();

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
    this.networkManager.rockMotion.forget(asteroidId);
    if (showDestructionVfx) {
      playRockDestroyed(
        {
          asteroidId,
          at: roid.position,
          ...(roid.material ? { material: roid.material } : {}),
          size: roid.r,
          ...(event.consumedBy ? { consumedBy: event.consumedBy } : {}),
          ...(event.cause === 'smash' ? { smash: true } : {}),
          ...(this.towedRockIds().includes(roid.id) ? { towed: true } : {}),
        },
        performance.now()
      );
      // The break's own report of the rock's drift and spin, so its debris flies where the crew saw it go.
      presentRockBreak(
        roid,
        event.debris ?? { velocity: roid.velocity, spin: roid.angularVelocity },
        event.consumedBy === 'furnace'
      );
    }
    this.currRoidBelt.remove(roid);
  };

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
      const carrier = delivery.rewards[0]?.playerName;
      if (carrier !== undefined) {
        this.gameStateManager.setPickupMessage(`${carrier} delivered ${delivery.material}`);
        playCue('hud-crew-credit');
      }
      return;
    }
    // The HUD stages the payout as one beat and sounds the reward when its figure lands.
    noteLocalDelivery(delivery.position, delivery.material);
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
    this.stopPoseUpdates();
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
    this.stopPoseUpdates();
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
        this.stopPoseUpdates();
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
    const { frames, remainingMs } = consumeTickAccumulator(this.simulationAccumulatorMs);
    this.simulationAccumulatorMs = remainingMs;

    for (let frame = 0; frame < frames; frame++) {
      this.advanceSimulationFrame(currPlayer);
    }
  }

  /** Movement, timers, and swept collisions share one 60 Hz step. */
  private advanceSimulationFrame(currPlayer: Player): void {
    InputManager.getInstance().updateMovementLock();
    syncFurnaceTravelPrompt();
    syncCargoFullHint();
    if (currPlayer.ship.health <= 0 || currPlayer.ship.exploding) {
      resetDesktopMouse(currPlayer);
    }
    tickTouchControls(currPlayer);
    const network = this.networkManager;
    network.netClock.advanceFrame();
    const ship = currPlayer.ship;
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
    resolveLocalShipContacts(
      ship,
      currPlayer.serverSpawnProtectionTimer,
      network.rockMotion,
      network.motionDiagnostics
    );
    network.rockMotion.present();
    network.localCorrection.decay();
    this.publishLiveHarpoonField();

    // Flash local wall contact, and report it before the frame ends
    this.reportBoundaryContact();

    // Update game state manager
    this.gameStateManager.updatePickupMessageTimer();
  }

  private rockFrame(local: Player, allPlayers: readonly Player[]): RockFrame {
    const ship = local.ship;
    this.remoteCargo.clear();
    for (const player of allPlayers) {
      const remote = player.ship;
      const target = remote.harpoonTargetId;
      if (player !== local && target != null && target !== '') {
        const hauls = isTowCableUtility(remote) && !remote.exploding && remote.health > 0;
        this.remoteCargo.set(target, (this.remoteCargo.get(target) ?? 0) + (hauls ? 1 : 0));
      }
    }
    return {
      clock: this.networkManager.netClock,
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

  /**
   * Flash the local hull on wall contact and make sure the server sees it.
   * The latch means one report per contact run, and it is set from the send's
   * own result so a refused pose is retried on the next overlapping frame.
   */
  private reportBoundaryContact(): void {
    const currPlayer = this.playerManager.getLocalPlayer();
    if (!currPlayer) {
      return;
    }

    // Only check the locally-controlled ship. The network player list holds
    // server-synced copies (which lag at 30 FPS) rather than the predicted
    // local ship, and the server kills each pilot from its own reading of
    // their reported pose, so nothing here needs the hold size.
    if (!this.collisionManager.checkBoundaryCollisions([currPlayer.ship])) {
      this.boundaryContactReported = false;
      return;
    }
    if (this.boundaryContactReported) {
      return;
    }
    // Report this frame's overlapping position from inside the simulation
    // frame. `updateGame` drains the tick accumulator in a synchronous loop, so
    // the 60 Hz pose timer can only ever sample the burst's final frame: on a
    // client advancing two frames per repaint, a contact lasting a single frame
    // would never reach the server and the wall would not be lethal there.
    // At most one *delivered* report per contact run. A refused attempt puts
    // nothing on the wire — `sendPlayerState` refuses before building a packet,
    // and a send that throws retires the socket — so retrying on later
    // overlapping frames costs no inbound budget:
    // `server/communication/messageBudget.ts` allows 120/s against roughly 90/s
    // of poses and snapshot acknowledgments, and exceeding it terminates the
    // socket rather than throttling it. `InputManager.updateMovementLock`
    // reports out of band the same way.
    this.boundaryContactReported = this.playerManager.updateNetworkState();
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

    updateRouteMusic(currPlayer.ship);
    const cargoId = currPlayer.ship.towCable?.targetId;
    updateShipLoops(
      currPlayer.ship,
      cargoId === undefined ? undefined : this.currRoidBelt.getById(cargoId),
      playersToRender.filter((player) => player !== currPlayer),
      this.currRoidBelt.getRoids()
    );
    // Under the title's launch, play paints one frame (its renderer warms up) and then none
    // until the launch's dissolve shows it.
    if (isPlayCovered()) {
      if (this.paintedUnderLaunch) {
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
      drawGame(currPlayer, this.currRoidBelt, playersToRender);
      return;
    }
    ship.position = { x: drawn.x, y: drawn.y };
    try {
      drawGame(currPlayer, this.currRoidBelt, playersToRender);
    } finally {
      ship.position = simulated;
    }
  }
}
