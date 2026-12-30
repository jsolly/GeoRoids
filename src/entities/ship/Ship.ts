import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { CONTOUR_BRIDGE } from '../../../shared/contourBridge';
import {
  acceleratedContourVelocity,
  brakedContourVelocity,
  CONTOUR_LOCK,
  canReachContour,
  contourLockVelocity,
  contourRailVelocity,
} from '../../../shared/contourLock';
import { withinDarkFurnaceReach } from '../../../shared/furnaceField';
import { furnaceTravelPose } from '../../../shared/furnaceTravel';
import { type LoadoutSlot, type ShipLoadout, STOCK_LOADOUT } from '../../../shared/loadout';
import { loadoutCruise, loadoutThrust } from '../../../shared/loadoutStats';
import { navigationCaptureRadius } from '../../../shared/navigationSalvage';
import { PLAYER_MOTION } from '../../../shared/playerMotion';
import { rideEngine } from '../../../shared/rideWave';
import {
  type AbilityHost,
  type AbilityWorld,
  activateAbilityOnHost,
  canActivateAbility,
  clearHaulerLatch,
  predictAbilityOnHost,
  tickAbilityHost,
  tickTowLine,
} from '../../../shared/shipAbilities';
import { GROWTH } from '../../../shared/shipGrowth';
import {
  applyShipKitToShip,
  DEFAULT_SHIP_KIT_ID,
  hullRadiusForKit,
} from '../../../shared/shipKits';
import type {
  AsteroidBoost,
  ContourLockState,
  EquipmentId,
  FurnaceTransit,
  HaulerUtilityId,
  PlayerMotionState,
  Position,
  RescueState,
  ScoutUtilityId,
  ShipKitId,
  TowCable,
  UtilityFlight,
  Velocity,
} from '../../../shared-types';
import { playCue } from '../../audio/soundEngine';
import { playContourRelease, playShipDestroyed } from '../../audio/worldSounds';
import { PALETTE } from '../../constants';
import { playLocalHaptic } from '../../fx/haptics';
import { worldFurnaces } from '../../network/worldExploration';
import { findContourCapture, findContourHop } from '../../physics/terrain/contourCapture';
import { logger } from '../../utils/Logger';
import { addPositionAndVelocity } from '../../utils/mathUtils';
import type { Laser } from '../laser/Laser';
import { createLaser } from '../laser/laserUtils';
import { type FreeHull, flightLimit, stepFreeFlight } from './freeFlight';
import { getHarpoonField, syncHarpoonFieldFromPlay } from './harpoonField';
import type { RideEnd, ShipCombatNetwork } from './shipCombatNetwork';
import { applyShipSpawnProtection, tickShipImpactFlash } from './shipUtils';

/** How far off (world units) the nearest line is still shown to a pilot who cannot catch one. */
const CONTOUR_NEAR = CONTOUR_LOCK.captureRadius * 3;

/**
 * The nose of a riding hull points to where the ride will have carried it `ahead` frames on, turning
 * the short way by `turn` of what is left each frame. A fresh catch aims at one point `join` frames
 * down the line until it is that near, so a hull drawn in round a bend turns once, straight to the
 * way it is about to go, and not first along the line it happens to touch.
 */
const RIDE_HEADING = { ahead: 7, join: 30, turn: 0.24 } as const;

/** How long a look ahead lets the turn under way carry on. */
const TURN_ON_FRAMES = 10;

const wrapAngle = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

/** What a press leaves the next one to work with: the line and latch, and the rocks it armed or lit. */
interface UnansweredTools {
  harpoonTargetId: string | null;
  utilityFlight: UtilityFlight | null;
  boosts: ReadonlyMap<string, AsteroidBoost>;
}

class Ship {
  id: string = crypto.randomUUID(); // Unique identifier for event handling
  position: Position = { x: 0, y: 0 };
  velocity: Velocity = { x: 0, y: 0 };
  /** The speed a blow left the hull with, fading: above cruise, the hull flies its throw. */
  throwSpeed = 0;
  /** How fast a blow lets the hull fly past the terrain's own limit, fading with the throw. */
  overspeed = 0;
  /** The fastest its last step could have flown. */
  private stepLimit = 0;
  r: number = hullRadiusForKit(DEFAULT_SHIP_KIT_ID);
  mass: number = GROWTH.BASE_MASS;
  angle: number = (90 / 180) * Math.PI;
  weaponChargeStartedAt: number | null = null;
  weaponChargeFrames = 0;
  navigationAssistFrames = 0;

  contourDraftFrames = 0;
  private contourHopCount = 0;
  /** Steps left to fly before the combo of hops is over. */
  private contourComboFrames = 0;

  beginWeaponCharge(): void {
    if (
      this.weaponChargeStartedAt !== null ||
      this.health <= 0 ||
      this.exploding ||
      this.furnaceTransit
    ) {
      return;
    }
    if (this.combatNetwork?.sendCharge('start') === true) {
      this.weaponChargeStartedAt = performance.now();
    }
  }

  finishWeaponCharge(release: boolean): void {
    const wasCharging = this.weaponChargeStartedAt !== null;
    this.weaponChargeStartedAt = null;
    this.weaponChargeFrames = 0;
    if (!wasCharging) {
      return;
    }
    this.combatNetwork?.sendCharge(
      release && this.health > 0 && !this.exploding ? 'release' : 'cancel'
    );
  }

  /** Presentation clock only; authoritative flight remains active during assembly. */
  hullAssemblyStartedAt = Number.NEGATIVE_INFINITY;

  beginHullAssembly(): void {
    this.hullAssemblyStartedAt = performance.now();
  }

  /** What the pilot has just fitted, and when they first saw it in flight: light runs over it once. */
  shownRefit: { readonly slots: readonly LoadoutSlot[]; readonly at: number } | null = null;

  showRefit(slots: readonly LoadoutSlot[]): void {
    this.shownRefit = slots.length > 0 ? { slots, at: performance.now() } : null;
  }

  blinkCount: number = 0;
  spawnProtectionTimer: number = 0;
  canShoot: boolean = true;
  /** The server moves this hull: a ride, or a lost connection. Its row places it. */
  serverOwnsMotion: boolean = false;
  playerMotion?: PlayerMotionState;

  exploding: boolean = false;
  lasers: Laser[] = [];
  explodeTime = 0;
  angularVelocity = 0;
  thrusting: boolean = false;
  private contourLockState: ContourLockState | null = null;

  get contourLock(): ContourLockState | null {
    return this.contourLockState;
  }

  set contourLock(state: ContourLockState | null) {
    const wasLocked = this.contourLockState !== null;
    this.contourLockState = state;
    if (state === null) {
      this.shoulderedTo = null;
    }
    // Predicted input and authoritative reconciliation share this transition.
    // Changing rails stays locked; repeated snapshots never replay the cue.
    if (wasLocked && state === null) {
      this.contourLockBroke = !this.lettingGo;
    }
    if (this.isLocalPlayer && wasLocked !== (state !== null)) {
      if (state === null && !this.contourLockBroke) {
        playContourRelease(this.contourRideFrames);
      } else {
        playCue(state ? 'contour-lock' : 'contour-break');
      }
    }
  }
  /**
   * Whether the last Contour Lock was lost (the rail ran out, or a blow or the server took the
   * hull off it) rather than let go by the pilot.
   */
  contourLockBroke = false;
  private lettingGo = false;
  /** When Contour Lock last had nothing to catch (`performance.now()`): the scene shows it. */
  lockRefusedAt: number = Number.NEGATIVE_INFINITY;
  /** Local input revision prevents lagging snapshots from undoing a new toggle. */
  contourLockInputVersion = 0;
  /** A Contour Lock press holding for the line ahead: frames left, and what to do once it catches. */
  private heldPress: { frames: number; caught: () => void } | null = null;
  /** Frames flown since the line held now was caught. */
  private contourRideFrames = 0;
  /** The speed the rocks shouldered this step left the ride, for its next step to build up from. */
  private shoulderedTo: number | null = null;

  get contourLocked(): boolean {
    return this.contourLock !== null;
  }
  health: number = SHIP.MAX_HEALTH;
  maxHealth: number = SHIP.MAX_HEALTH;

  impactFlashFrames: number = 0;
  blinkOn: boolean; // Will be set in constructor based on blinkCount
  private lastShotTime: number = 0;
  shotCooldown: number = 250;
  color: string = PALETTE.LOCAL;
  private frictionCoefficient: number = GAME.FRICTION; // Player-specific friction coefficient
  /** In-flight menus hold the ship without pausing combat or lifecycle timers. */
  movementLocked = false;
  /** Automatic cargo stop, released by steering; grants no damage immunity. */
  cargoHover = false;
  cargo = 0;
  downedUntil: number | null = null;
  rescue: RescueState | null = null;
  isLocalPlayer: boolean = false; // Track if this is the local player
  kitId: ShipKitId = DEFAULT_SHIP_KIT_ID;
  /** Mounted modules, from this pilot's snapshot row (`shared/loadout.ts`). */
  loadout: ShipLoadout = STOCK_LOADOUT;
  abilityCooldownFrames: number = 0;
  abilityRechargeFrames: number = 0;
  abilityActiveFrames: number = 0;

  utilityFlight: UtilityFlight | null = null;
  harpoonTargetId: string | null = null;
  /**
   * The tools as the presses sent since the server's last answer leave them, which the next press
   * is played on; null once every press is answered (`ToolReconciliation`) or the tool is changed.
   */
  unansweredTools: UnansweredTools | null = null;
  harpoonLatchPos?: Position;
  /** The tow cable on this hull's authoritative row, or a local offline latch. */
  towCable: TowCable | null = null;
  /**
   * The local tow cable's pull on the hull, spent on the next `update`: flown
   * when the hull flies itself, dropped when it does not
   * (`RockMotion.takeHullPull`, `shared/physics/towSpring.ts`).
   */
  readonly towPull: Velocity = { x: 0, y: 0 };
  /** When this hull's cable last took hold (`performance.now()`): the line flashes taut. */
  cablePulseAt: number = Number.NEGATIVE_INFINITY;
  furnaceTransit: FurnaceTransit | null = null;
  furnaceClockOffsetMs = 0;
  equipment: EquipmentId[] = [];
  haulerUtility?: HaulerUtilityId;
  scoutUtility?: ScoutUtilityId;
  tapExtractFrames?: number;
  tapExtractCompleted?: boolean;

  private readonly combatNetwork: ShipCombatNetwork | undefined;

  constructor(options?: {
    combatNetwork?: ShipCombatNetwork;
    position?: Position;
    color?: string;
    isLocalPlayer?: boolean;
    frictionCoefficient?: number;
    kitId?: ShipKitId;
  }) {
    this.combatNetwork = options?.combatNetwork;
    // Set initial spawn protection for local players to prevent immediate collisions
    if (options?.isLocalPlayer === true) {
      applyShipSpawnProtection(this);

      logger.debug('SPAWN_PROTECTION', 'Initial spawn protection set for local player', {
        shipId: this.id,
        blinkCount: this.blinkCount,
        spawnProtectionTimer: this.spawnProtectionTimer,
        position: this.position,
      });
    }

    // Initialize blinkOn based on initial blinkCount
    this.blinkOn = this.blinkCount % 2 === 0;

    // Apply optional overrides
    if (options?.position) {
      this.position = options.position;
    }
    if (options?.isLocalPlayer !== undefined) {
      this.isLocalPlayer = options.isLocalPlayer;
    }
    if (options?.frictionCoefficient !== undefined) {
      this.frictionCoefficient = options.frictionCoefficient;
    }

    applyShipKitToShip(this, options?.kitId ?? DEFAULT_SHIP_KIT_ID);
    if (options?.color != null && options?.color !== '') {
      this.color = options.color;
    }
  }

  setBlinkOn(): void {
    this.blinkOn = this.blinkCount % 2 === 0;
  }

  explode(): void {
    this.finishWeaponCharge(false);

    this.utilityFlight = null;
    if (this.exploding) {
      return;
    }

    this.explodeTime = SHIP.EXPLODE_DURATION_FRAMES;
    this.exploding = true; // Set exploding flag when explosion starts
    this.thrusting = false;
    this.releaseContourLock();
    this.angularVelocity = 0;
    playShipDestroyed(this.position, this.isLocalPlayer);
    playLocalHaptic(this.isLocalPlayer, 'boom');
  }

  private canShootAgain(): boolean {
    this.updateShootCooldown();
    if (this.canShoot && this.lasers.length < SHIP.MAX_LASERS) {
      return true;
    }
    this.canShoot = false;
    return false;
  }

  private updateShootCooldown(): void {
    if (!this.canShoot && Date.now() - this.lastShotTime >= this.shotCooldown) {
      this.canShoot = true;
    }
  }

  shoot(): void {
    if (this.furnaceTransit || this.weaponChargeStartedAt !== null) {
      return;
    }

    if (this.canShootAgain()) {
      this.fireLaser();
    }
  }

  private fireLaser(): void {
    if (this.furnaceTransit) {
      return;
    }
    const laser = this.generateLaser();
    this.lasers.push(laser);
    playCue('shot', { at: laser.position, kit: this.kitId });
    playLocalHaptic(this.isLocalPlayer, 'shot');

    // Set canShoot to false to prevent rapid firing
    this.canShoot = false;
    this.lastShotTime = Date.now();

    // Send shooting event to network system
    this.sendShootEvent(laser);
  }

  /** Leave the rail: by the pilot's choice, or `lost` when it ran out or something threw the hull off. */
  releaseContourLock(lost = false): void {
    if (this.contourLock === null) {
      return;
    }
    this.lettingGo = !lost;
    this.contourLock = null;
    this.lettingGo = false;
    this.contourLockInputVersion++;
  }

  /**
   * What keeps this ship off a contour: it is destroyed, something else moves or holds it (a pipe
   * ride, a rescue, an unloading stop, a knock that outlasts a held press), no contour is in reach or
   * about to be, or a rock or a crewmate would end every ride in reach within a second
   * (`CONTOUR_LOCK.shortestRideFrames`). Null when a press would catch one and hold it. Play holding
   * the ship still is no reason: a parked pilot's Contour Lock lets the ship go first
   * (`togglePlayerContourLock`).
   */
  contourLockObstacle(): 'destroyed' | 'not-free' | 'out-of-reach' | 'rock' | null {
    if (this.exploding || this.health <= 0) {
      return 'destroyed';
    }
    if (
      this.furnaceTransit ||
      this.serverOwnsMotion ||
      this.rescue ||
      this.cargoHover ||
      this.throwSpeed * PLAYER_MOTION.knockbackRetention ** CONTOUR_LOCK.pressHoldFrames >
        loadoutCruise(this)
    ) {
      return 'not-free';
    }
    const capture = this.contourInReach();
    if (capture === null) {
      return this.contourAhead() === null ? 'out-of-reach' : null;
    }
    // Where a knock leaves the ship is not known yet, so its rocks are judged once it has faded.
    const end = this.thrown ? null : this.rideEnd(capture);
    return end?.blocker && end.frames < CONTOUR_LOCK.shortestRideFrames ? 'rock' : null;
  }

  /** Whether a knock still carries this ship faster than its engines fly it: it has no line then. */
  private get thrown(): boolean {
    return this.throwSpeed > loadoutCruise(this);
  }

  /** The line a press of Contour Lock would catch now, or while it holds; null when none. */
  contourToCatch(): ContourLockState | null {
    return this.contourInReach() ?? this.contourAhead();
  }

  /** The nearest line the ship could ride if it were closer, for a pilot no line is in reach of; null when none is near. */
  nearestContour(): ContourLockState | null {
    return findContourCapture(this.position, this.angle, CONTOUR_NEAR);
  }

  /** The line this ship will be in reach of by the end of a held press, flying on as it does now. */
  private contourAhead(): ContourLockState | null {
    const flown = CONTOUR_LOCK.pressHoldFrames;
    const { x, y } = this.velocity;
    if (Math.hypot(x, y) * flown < 1) {
      return null;
    }
    const position = { x: this.position.x + x * flown, y: this.position.y + y * flown };
    return findContourCapture(
      position,
      this.angle,
      navigationCaptureRadius(this.navigationAssistFrames - flown),
      (rail) => this.rideRun(rail, { position, velocity: this.velocity }, flown),
      this.position
    );
  }

  /** The line Contour Lock would catch, and the way it would ride it. */
  private contourInReach(): ContourLockState | null {
    return findContourCapture(
      this.position,
      this.angle,
      navigationCaptureRadius(this.navigationAssistFrames),
      (rail) => this.rideRun(rail)
    );
  }

  /**
   * What will end an unsteered ride of `rail` from `pose`, `after` frames from now, or null while
   * nothing does as far as a pilot looks ahead (`rideAhead`): what a press chooses its line and way
   * by, and what the floor warns of.
   */
  rideEnd(
    rail: ContourLockState,
    pose: { position: Position; velocity: Velocity } = this,
    after = 0
  ): RideEnd | null {
    return this.combatNetwork?.rideAhead(this, rail, pose, after) ?? null;
  }

  /** Frames an unsteered ride of `rail` will last, without end while nothing in sight ends it. */
  private rideRun(
    rail: ContourLockState,
    pose?: { position: Position; velocity: Velocity },
    after?: number
  ): number {
    return this.rideEnd(rail, pose, after)?.frames ?? Number.POSITIVE_INFINITY;
  }

  /** Contour Lock was pressed and could not hold: said at the ship, in sight and sound. */
  refuseContourLock(): void {
    this.lockRefusedAt = performance.now();
    playCue('contour-blocked');
  }

  /**
   * Contour Lock was pressed with its line still ahead, or with a knock yet to fade: hold the press
   * until the ship can take the line, then lock on and report `caught`, or refuse it if that never
   * comes.
   */
  holdContourPress(caught: () => void): void {
    this.heldPress = { frames: CONTOUR_LOCK.pressHoldFrames, caught };
  }

  private stepHeldPress(): void {
    const press = this.heldPress;
    if (press === null) {
      return;
    }
    if (this.exploding || this.health <= 0 || this.contourLocked) {
      this.heldPress = null;
    } else if (this.toggleContourLock()) {
      this.heldPress = null;
      press.caught();
    } else {
      const obstacle = this.contourLockObstacle();
      if (press.frames <= 0 || obstacle === 'destroyed' || obstacle === 'not-free') {
        this.heldPress = null;
        this.refuseContourLock();
      }
      press.frames -= 1;
    }
  }

  toggleContourLock(): boolean {
    if (this.contourLocked) {
      this.releaseContourLock();
      return false;
    }
    if (this.movementLocked || this.thrown || this.contourLockObstacle() !== null) {
      return false;
    }
    const capture = this.contourInReach();
    return capture ? this.acquireContour(capture) : false;
  }

  hopContour(flick: Position, preserveDirection = false): boolean {
    if (!this.contourLock || this.movementLocked) {
      return false;
    }
    // A hop may be what carries the ship clear of a rock ahead on its rail.
    const obstacle = this.contourLockObstacle();
    if (obstacle !== null && obstacle !== 'rock') {
      return false;
    }
    const capture = findContourHop(this.position, this.contourLock, flick);
    if (capture && preserveDirection) {
      capture.direction = this.contourLock.direction;
    }
    if (
      capture?.height !== this.contourLock.height &&
      this.contourComboFrames > 0 &&
      this.contourHopCount >= CONTOUR_BRIDGE.hopLimit
    ) {
      return false;
    }
    const cruise = loadoutCruise(this);
    const acceleration = loadoutThrust(this) / GAME.FPS;
    if (
      !capture ||
      !canReachContour(
        this.position,
        capture,
        cruise,
        Math.hypot(this.velocity.x, this.velocity.y),
        acceleration
      )
    ) {
      return false;
    }
    const changedRail = capture.height !== this.contourLock.height;
    const accepted = this.acquireContour(capture);
    if (accepted && changedRail) {
      this.contourHopCount = this.contourComboFrames > 0 ? this.contourHopCount + 1 : 1;
      this.contourComboFrames = CONTOUR_BRIDGE.comboFrames;
    }
    return accepted;
  }

  private acquireContour(capture: ContourLockState): boolean {
    if (!contourLockVelocity(this.position, capture, loadoutCruise(this))) {
      return false;
    }
    this.contourLock = capture;
    this.contourLockInputVersion++;
    this.contourRideFrames = 0;
    this.turnAlongRail(capture);
    this.angularVelocity = 0;
    return this.contourLocked;
  }

  /**
   * Plays a press with the rule the server will apply, on copies of this ship and the rocks around
   * it as the presses the server has yet to answer leave them: a press that recalls a line, lets
   * cargo go or finds no rock in reach starts no recharge here either.
   */
  private playPress(host: AbilityHost, pilotId: string): UnansweredTools {
    const boosts = new Map(this.unansweredTools?.boosts);
    const asteroids = syncHarpoonFieldFromPlay().map((body) => {
      const boost = boosts.get(body.id) ?? body.boost;
      return boost === undefined ? { ...body } : { ...body, boost };
    });
    const before = asteroids.map((body) => body.boost);
    host.id = pilotId;
    activateAbilityOnHost(host, { asteroids, furnaces: worldFurnaces });
    for (const [index, { id, boost }] of asteroids.entries()) {
      if (boost && boost !== before[index]) {
        boosts.set(id, boost);
      }
    }
    return {
      harpoonTargetId: host.harpoonTargetId,
      utilityFlight: host.utilityFlight ?? null,
      boosts,
    };
  }

  /**
   * Sends a press, and shows at once the recharge it starts and the cargo it lets go. What it takes
   * hold of is the server's to say.
   */
  private sendPress(network: ShipCombatNetwork, host: AbilityHost): boolean {
    const held = host.harpoonTargetId;
    const tools = this.playPress(host, network.pilotId);
    const letsGo = held !== null && tools.harpoonTargetId === null;
    if (!network.sendAbility(letsGo)) {
      return false;
    }
    this.unansweredTools = tools;
    if (letsGo) {
      clearHaulerLatch(this);
    }
    this.abilityCooldownFrames = host.abilityCooldownFrames;
    this.abilityRechargeFrames = host.abilityRechargeFrames;
    this.abilityActiveFrames = host.abilityActiveFrames;
    return true;
  }

  /** Returns request submission when connected, or activation in offline play. */
  activateAbility(world?: AbilityWorld): boolean {
    const building =
      this.kitId === 'scout' &&
      withinDarkFurnaceReach(this.position, (id) => worldFurnaces.isLit(id));
    const network =
      this.isLocalPlayer && this.combatNetwork?.isConnected === true ? this.combatNetwork : null;
    const host: AbilityHost = network ? { ...this, ...this.unansweredTools } : this;
    if (
      this.furnaceTransit ||
      this.exploding ||
      this.health <= 0 ||
      (!building && !canActivateAbility(host))
    ) {
      return false;
    }
    if (network) {
      // Near a dark furnace a Scout's press builds, and starts no recharge.
      return building ? network.sendAbility(false) : this.sendPress(network, host);
    }
    return (
      world
        ? activateAbilityOnHost(this, world)
        : predictAbilityOnHost(this, syncHarpoonFieldFromPlay())
    ).activated;
  }

  private generateLaser(): Laser {
    return createLaser(this);
  }

  private sendShootEvent(laser: Laser): void {
    this.combatNetwork?.sendShoot(laser);
  }

  private updateExplosion(): void {
    if (this.exploding && this.explodeTime > 0) {
      this.explodeTime--;
      // Stay exploding at t=0 so a late exploding=true snapshot cannot
      // restart the FX, and the dead hull does not resume movement.
    }
  }

  private updateInvincibility(): void {
    if (this.blinkCount > 0) {
      this.spawnProtectionTimer--;
      if (this.spawnProtectionTimer <= 0) {
        this.blinkCount--;
        this.spawnProtectionTimer = SHIP.INVINCIBILITY_BLINK_DURATION_FRAMES;
        this.setBlinkOn();
      }
    }
  }

  /**
   * 60 Hz explode / blink / regen. Shared by local and remote ships.
   * Movement is not applied here so remotes can tick death FX without predicting pose.
   */
  updateLifecycle(lifecycleFrames = 1): void {
    const steps = Math.max(0, Math.floor(lifecycleFrames));
    if (this.exploding) {
      this.utilityFlight = null;
      for (let i = 0; i < steps; i++) {
        this.updateExplosion();
      }
      return;
    }
    if (this.health <= 0) {
      this.utilityFlight = null;
      return;
    }

    for (let i = 0; i < steps; i++) {
      this.updateInvincibility();
      tickShipImpactFlash(this);
      tickAbilityHost(this);
      if (this.combatNetwork?.isConnected !== true) {
        tickTowLine(this, getHarpoonField());
      }
    }
  }

  /** Advance one 60 Hz simulation step, including movement and combat timers. */
  update(): void {
    this.stepHeldPress();
    // The cable's pull from the last rock step lands only on a frame this hull flies itself: a
    // hull the server carries, or one downed, riding or wrecked, drops it, so a pull never
    // piles up while the hull is not flown and lands all at once when flight resumes.
    const pullX = this.towPull.x;
    const pullY = this.towPull.y;
    this.towPull.x = 0;
    this.towPull.y = 0;
    if (
      (this.downedUntil != null && this.downedUntil !== 0 && !Number.isNaN(this.downedUntil)) ||
      this.rescue
    ) {
      this.velocity = { x: 0, y: 0 };
      this.thrusting = false;
      this.releaseContourLock();
      return;
    }
    if (this.furnaceTransit) {
      this.releaseContourLock();
      const pose = furnaceTravelPose(this.furnaceTransit, Date.now() + this.furnaceClockOffsetMs);
      this.position = { ...pose.position };
      this.angle = pose.angle;
      this.velocity = { x: 0, y: 0 };
      this.angularVelocity = 0;
      this.thrusting = false;
      this.updateShootCooldown();
      return;
    }
    if (this.furnaceTransit || this.exploding || this.health <= 0 || this.movementLocked) {
      this.releaseContourLock();
    }
    this.updateLifecycle();
    if (this.exploding || this.health <= 0) {
      return;
    }

    if (!this.serverOwnsMotion) {
      this.updateMovement(pullX, pullY);
    }
    this.updateShootCooldown();
  }

  // Update ship movement (position, velocity, rotation)
  private updateMovement(pullX: number, pullY: number): void {
    this.contourComboFrames = Math.max(0, this.contourComboFrames - 1);
    if (this.cargoHover && !this.movementLocked) {
      this.releaseContourLock();
      this.velocity = { x: 0, y: 0 };
      this.thrusting = false;
      return;
    }
    if (this.movementLocked) {
      this.velocity = { x: 0, y: 0 };
      this.angularVelocity = 0;
      this.thrusting = false;
      this.throwSpeed = 0;
      this.overspeed = 0;
      return;
    }
    this.navigationAssistFrames = Math.max(0, this.navigationAssistFrames - 1);
    this.contourDraftFrames = Math.max(0, this.contourDraftFrames - 1);
    this.angle += this.angularVelocity;
    const speed = loadoutCruise(this);
    this.stepLimit = flightLimit(this);
    if (this.throwSpeed > speed) {
      this.releaseContourLock(true);
    }
    if (this.contourLock) {
      const target = this.railVelocity(this.contourLock, pullX, pullY);
      if (target) {
        this.velocity = target;
        this.position = addPositionAndVelocity(this.position, this.velocity);
        this.turnAlongRail(this.contourLock);
        return;
      }
      this.releaseContourLock(true);
    }
    stepFreeFlight(this, this.stepLimit, this.frictionCoefficient, pullX, pullY);
  }

  /**
   * Where this ship flies over its next `frames` steps if its pilot changes nothing and no blow
   * lands: the same steps `update` will take, on a copy. A turn under way carries on for
   * `TURN_ON_FRAMES`, since the nose stops where the pilot points. Each pose is a step's end; the
   * first is where the ship is now. `contourLock` is the rail a step was flown on, if any.
   */
  flightAhead(
    frames: number
  ): { position: Position; velocity: Velocity; contourLock: ContourLockState | null }[] {
    const hull: FreeHull = {
      position: { ...this.position },
      velocity: { ...this.velocity },
      angle: this.angle,
      thrusting: this.thrusting,
      throwSpeed: this.throwSpeed,
      overspeed: this.overspeed,
      kitId: this.kitId,
      loadout: this.loadout,
    };
    const held = this.cargoHover || this.movementLocked;
    let rail = held || this.throwSpeed > loadoutCruise(this) ? null : this.contourLock;
    const poses = [
      { position: hull.position, velocity: { ...hull.velocity }, contourLock: rail && { ...rail } },
    ];
    for (let frame = 1; frame <= frames; frame++) {
      const speed = frame === 1 ? this.shoulderedTo : null;
      const step = rail && this.railFlight(rail, hull, speed ?? undefined);
      if (held) {
        hull.velocity = { x: 0, y: 0 };
      } else if (step) {
        hull.velocity = step;
        hull.position = addPositionAndVelocity(hull.position, step);
      } else {
        rail = null;
        hull.angle += frame <= TURN_ON_FRAMES ? this.angularVelocity : 0;
        stepFreeFlight(
          hull,
          flightLimit(hull),
          this.frictionCoefficient,
          this.towPull.x,
          this.towPull.y
        );
      }
      poses.push({ position: hull.position, velocity: { ...hull.velocity }, contourLock: rail });
    }
    return poses;
  }

  /**
   * A blow left the hull at its present velocity: it flies that until it fades,
   * off any rail. It may outrun the terrain's limit only when the blow made it
   * faster than its own flight could: the server grants that much and no more, so
   * a hull that leaves a rock slower than it came flies under the limit of
   * wherever it goes next, as it would have without the rock.
   */
  takeBlow(): void {
    const speed = Math.hypot(this.velocity.x, this.velocity.y);
    this.throwSpeed = Math.max(this.throwSpeed, speed);
    if (speed > this.stepLimit) {
      this.overspeed = Math.max(this.overspeed, speed);
    }
    this.releaseContourLock(true);
  }

  /**
   * The rocks this rider just shouldered aside left it `speed` along its rail. This step has been
   * flown; the next goes on from there and builds the ride's speed up again.
   */
  slowRide(speed: number): void {
    this.shoulderedTo = speed;
  }

  /** The server put the hull here at its present velocity, thrown unless it rides a rail. */
  placeThrown(thrown: boolean): void {
    this.throwSpeed = thrown ? Math.hypot(this.velocity.x, this.velocity.y) : 0;
    this.overspeed = this.throwSpeed;
  }

  /**
   * This tick's flight along `rail`. A rail keeps the hull on its contour, so
   * a cable only slows it along the rail, and so does a held brake. The rail's guidance turns a slow hull
   * in more sharply than a fast one, so once the cable has decided how fast
   * the hull goes, the rail decides where, as the server checks it.
   */
  private railVelocity(rail: ContourLockState, pullX: number, pullY: number): Velocity | null {
    const target = this.railFlight(rail, this, this.shoulderedTo ?? undefined);
    this.shoulderedTo = null;
    if (!target) {
      return null;
    }
    const along = Math.hypot(target.x, target.y);
    const held = along > 0 ? (pullX * target.x + pullY * target.y) / along : 0;
    return held < 0 ? contourRailVelocity(this.position, rail, Math.max(0, along + held)) : target;
  }

  /** Turns the nose one frame closer to the way the ride goes next (`RIDE_HEADING`). */
  private turnAlongRail(rail: ContourLockState): void {
    const pose = { position: this.position, velocity: this.velocity };
    const frames = Math.max(RIDE_HEADING.ahead, RIDE_HEADING.join - this.contourRideFrames++);
    for (let frame = 0; frame < frames; frame++) {
      const step = this.railStep(rail, pose);
      if (!step) {
        break;
      }
      pose.velocity = step;
      pose.position = addPositionAndVelocity(pose.position, step);
    }
    const dx = pose.position.x - this.position.x;
    const dy = pose.position.y - this.position.y;
    if (Math.hypot(dx, dy) > 1) {
      const left = wrapAngle(Math.atan2(-dy, dx) - this.angle);
      this.angle = wrapAngle(this.angle + left * RIDE_HEADING.turn);
    }
  }

  /** One tick along `rail` from `pose` and `speed`: under this ship's engine, or its brake while that is held. */
  private railFlight(
    rail: ContourLockState,
    pose: { position: Position; velocity: Velocity },
    speed = Math.hypot(pose.velocity.x, pose.velocity.y)
  ): Velocity | null {
    return this.thrusting
      ? this.railStep(rail, pose, speed)
      : brakedContourVelocity(pose.position, rail, rideEngine(this).cruise, speed);
  }

  /** One tick along `rail` from `pose`, at the speed this ship's engine brings `speed` to. */
  private railStep(
    rail: ContourLockState,
    pose: { position: Position; velocity: Velocity },
    speed = Math.hypot(pose.velocity.x, pose.velocity.y)
  ): Velocity | null {
    const { cruise, thrust } = rideEngine(this);
    return acceleratedContourVelocity(pose.position, rail, cruise, speed, thrust);
  }
}

export { Ship };
