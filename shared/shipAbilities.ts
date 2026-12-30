import type {
  AsteroidBoost,
  AsteroidData,
  AsteroidMaterial,
  AsteroidPhenomenon,
  HaulerUtilityId,
  Position,
  ScoutUtilityId,
  ShipKitId,
  ToolTargetPose,
  TowCable,
  UtilityFlight,
  Velocity,
} from '../shared-types';
import {
  addBoostOwner,
  boostOwnerIds,
  furnaceHeading,
  igniteBoost,
  removeBoostOwner,
} from './asteroidBoost';
import { segmentCircleContact } from './asteroidPhenomena';
import { asteroidCrewNeeded, isColossalAsteroid } from './asteroidScale';
import type { FurnaceField } from './furnaceField';
import type { ShipLoadout } from './loadout';
import { loadoutScanCooldownFrames, loadoutTowPull, loadoutTowReach } from './loadoutStats';
import {
  attachTowCable,
  emptyTowStep,
  stepTowSpring,
  type TowCargo,
  type TowEnd,
  type TowStep,
  towCargoDrag,
  towCargoInvMass,
  towHullInvMass,
} from './physics/towSpring';
import { getShipKit, hullRadiusForKit, SHIP_ABILITY, type ShipAbilityId } from './shipKits';
import {
  haulerUtilityOf,
  isHaulerUtilityId,
  isResourceTapUtility,
  isScoutUtilityId,
  isTowCableUtility,
  scoutUtilityOf,
} from './shipUtilities';
import { SURVEY_PROBE } from './surveyProbe';
import {
  firstToolFlightContact,
  movingAsteroidContact,
  relativeFlightStart,
} from './toolFlightContact';
import { advanceUtilityFlight, launchUtilityFlight, missUtilityFlight } from './utilityFlight';

export interface AbilityHost {
  id?: string;
  kitId: ShipKitId;
  position: Position;
  velocity: Velocity;
  angle: number;
  exploding: boolean;
  health: number;
  abilityCooldownFrames: number;
  /** The whole length of the recharge `abilityCooldownFrames` is counting down. */
  abilityRechargeFrames: number;
  abilityActiveFrames: number;

  harpoonTargetId: string | null;
  harpoonLatchPos?: Position;
  /** The attached tow cable, on the row itself; see `shared/physics/towSpring.ts`. */
  towCable?: TowCable | null;
  utilityFlight?: UtilityFlight | null;
  haulerUtility?: HaulerUtilityId;
  scoutUtility?: ScoutUtilityId;
  tapExtractFrames?: number;
  tapExtractCompleted?: boolean;
  mass?: number;
  /** Mounted modules: the tow rig sets the line's reach, the scanner the scan's recharge. */
  loadout?: ShipLoadout | undefined;
}

/** Asteroid geometry shared by offline ability simulation and authoritative towing. */
export interface AbilityBody
  extends Partial<Pick<AsteroidData, 'rotation' | 'vertices' | 'offsets' | 'fragment'>> {
  kind?: 'spider' | 'asteroid';
  boost?: AsteroidBoost | null;
  id: string;
  position: Position;
  velocity: Velocity;
  exploding?: boolean;
  health?: number;
  r?: number;
  size?: number;
  /** A rock's mineral sets its mass and drag on a cable (`shared/physics/towSpring.ts`). */
  material?: AsteroidMaterial;
  phenomenon?: AsteroidPhenomenon | null;
}

export interface AbilityWorld {
  furnaces?: FurnaceField;
  asteroids: readonly AbilityBody[];
}

interface AbilityActivation {
  activated: boolean;
  abilityId?: ShipAbilityId;
}

export function canActivateAbility(host: AbilityHost): boolean {
  return (
    !host.exploding &&
    host.health > 0 &&
    (host.abilityCooldownFrames <= 0 ||
      (host.utilityFlight?.kind === 'tow' && host.utilityFlight.phase === 'outbound') ||
      (host.kitId === 'hauler' && Boolean(host.harpoonTargetId)))
  );
}

/**
 * Start the one recharge all of a ship's tools share, and note how long it is: the meters read
 * that length, because the pilot may wheel to another tool, or refit, while it runs.
 */
export function startAbilityRecharge(
  host: Pick<AbilityHost, 'abilityCooldownFrames' | 'abilityRechargeFrames'>,
  frames: number
): void {
  host.abilityCooldownFrames = frames;
  host.abilityRechargeFrames = frames;
}

/** The share of the running recharge still to come: 1 as it starts, 0 once the tools are ready. */
export function abilityRechargeLeft(
  host: Pick<AbilityHost, 'abilityCooldownFrames' | 'abilityRechargeFrames'>
): number {
  return host.abilityCooldownFrames > 0 && host.abilityRechargeFrames > 0
    ? Math.min(1, host.abilityCooldownFrames / host.abilityRechargeFrames)
    : 0;
}

/** How long a recharge the equipped tool starts when it is used. */
export function abilityCooldownFramesFor(host: {
  kitId: unknown;
  scoutUtility?: unknown;
  loadout?: ShipLoadout | undefined;
}): number {
  const kitId = getShipKit(host.kitId).id;
  if (kitId === 'scout') {
    return scoutUtilityOf({ kitId, scoutUtility: host.scoutUtility }) === 'survey_probe'
      ? SURVEY_PROBE.COOLDOWN_FRAMES
      : loadoutScanCooldownFrames({ kitId, loadout: host.loadout });
  }
  return SHIP_ABILITY.COOLDOWN_FRAMES[kitId];
}

export function clearHaulerLatch(
  host: Pick<
    AbilityHost,
    'harpoonTargetId' | 'harpoonLatchPos' | 'towCable' | 'tapExtractFrames' | 'tapExtractCompleted'
  >
): void {
  host.harpoonTargetId = null;
  delete host.harpoonLatchPos;
  host.towCable = null;
  delete host.tapExtractFrames;
  delete host.tapExtractCompleted;
}

export function setHaulerUtilityOnHost(
  host: Pick<
    AbilityHost,
    | 'kitId'
    | 'haulerUtility'
    | 'harpoonTargetId'
    | 'harpoonLatchPos'
    | 'towCable'
    | 'tapExtractFrames'
    | 'tapExtractCompleted'
    | 'utilityFlight'
  >,
  utilityId: unknown
): boolean {
  if (host.kitId !== 'hauler' || !isHaulerUtilityId(utilityId)) {
    return false;
  }
  const changed = haulerUtilityOf(host) !== utilityId;
  host.haulerUtility = utilityId;
  if (changed) {
    host.utilityFlight = null;
    clearHaulerLatch(host);
  }
  return true;
}

export function setScoutUtilityOnHost(
  host: Pick<AbilityHost, 'kitId' | 'scoutUtility' | 'abilityActiveFrames' | 'utilityFlight'>,
  utilityId: unknown
): boolean {
  if (host.kitId !== 'scout' || !isScoutUtilityId(utilityId)) {
    return false;
  }
  const changed = scoutUtilityOf(host) !== utilityId;
  host.scoutUtility = utilityId;
  if (changed) {
    // A tool swap cannot leave a predicted Mineral Scan pulse running while
    // another tool is equipped. The authoritative cooldown is preserved.
    host.abilityActiveFrames = 0;
    host.utilityFlight = null;
  }
  return true;
}

/** A break fragment is debris on its way out: no tow line or coupling takes hold of it. */
function isHarpoonableBody(body: AbilityBody): boolean {
  return (
    body.exploding !== true &&
    (body.health === undefined || body.health > 0) &&
    body.fragment === undefined
  );
}

export function tickAbilityHost(host: AbilityHost): void {
  if (host.abilityCooldownFrames > 0) {
    host.abilityCooldownFrames -= 1;
  }
  if (host.abilityActiveFrames > 0) {
    host.abilityActiveFrames -= 1;
  }
  if (host.exploding || host.health <= 0) {
    host.utilityFlight = null;
  }
  if (host.kitId !== 'hauler' || host.exploding || host.health <= 0) {
    clearHaulerLatch(host);
  }
}

function bodyRadius(body: Pick<AbilityBody, 'r' | 'size'>): number {
  const value = body.r ?? body.size;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function hostHullRadius(host: Pick<AbilityHost, 'kitId'>): number {
  return hullRadiusForKit(host.kitId);
}

/** Gap from hull to hull. Negative means the ship is inside the target. */
export function harpoonSurfaceGap(
  host: Pick<AbilityHost, 'position' | 'kitId'>,
  body: AbilityBody
): number {
  const dist = Math.hypot(body.position.x - host.position.x, body.position.y - host.position.y);
  return dist - hostHullRadius(host) - bodyRadius(body);
}

const NEAREST_GAP_TIE_WU = 24;

function pickNearestHarpoonBody(
  host: Pick<AbilityHost, 'position' | 'angle' | 'kitId'>,
  bodies: readonly AbilityBody[],
  range: number
): AbilityBody | undefined {
  const hx = Math.cos(host.angle);
  const hy = -Math.sin(host.angle);
  let best: { body: AbilityBody; gap: number; facing: number } | undefined;

  for (const body of bodies) {
    const dx = body.position.x - host.position.x;
    const dy = body.position.y - host.position.y;
    const dist = Math.hypot(dx, dy);
    const gap = dist - hostHullRadius(host) - bodyRadius(body);
    if (gap > range) {
      continue;
    }
    const facing = dist < 1 ? 1 : (dx * hx + dy * hy) / dist;
    // Prefer the closest hull gap, using facing to choose between neighboring rocks.
    if (
      !best ||
      gap < best.gap - NEAREST_GAP_TIE_WU ||
      (Math.abs(gap - best.gap) <= NEAREST_GAP_TIE_WU && facing > best.facing) ||
      (Math.abs(gap - best.gap) <= NEAREST_GAP_TIE_WU && facing === best.facing && gap < best.gap)
    ) {
      best = { body, gap, facing };
    }
  }

  return best?.body;
}

function findHarpoonTarget(
  host: Pick<AbilityHost, 'position' | 'angle' | 'kitId'>,
  bodies: readonly AbilityBody[],
  range: number = SHIP_ABILITY.HARPOON_RANGE
): AbilityBody | undefined {
  const valid = bodies.filter(isHarpoonableBody);
  return pickNearestHarpoonBody(host, valid, range);
}

function latchStillValid(
  host: AbilityHost,
  target: AbilityBody,
  range: number = SHIP_ABILITY.HARPOON_RANGE
): boolean {
  if (!isHarpoonableBody(target)) {
    return false;
  }
  return harpoonSurfaceGap(host, target) <= range * SHIP_ABILITY.HARPOON_SLACK;
}

function abilityBodySize(body: Pick<AbilityBody, 'r' | 'size'>): number {
  const value = body.size ?? body.r;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function canLatchBoostedBody(host: AbilityHost, body: AbilityBody): boolean {
  if (body.kind === 'spider' && haulerUtilityOf(host) === 'boost_coupling') {
    return false;
  }
  if (!body.boost) {
    return true;
  }
  if (haulerUtilityOf(host) !== 'boost_coupling' || !isColossalAsteroid(abilityBodySize(body))) {
    return false;
  }
  const owners = boostOwnerIds(body.boost);
  if (host.id != null && host.id !== '' && owners.includes(host.id)) {
    return false;
  }
  return owners.length < asteroidCrewNeeded(abilityBodySize(body));
}

/**
 * Whether `host`'s cable still holds `target`: the cable names the latch, the
 * hull is alive, and the cargo is there and unbroken.
 */
function towCableHolds(host: AbilityHost, target: AbilityBody | undefined): boolean {
  const cable = host.towCable;
  return (
    cable != null &&
    target !== undefined &&
    host.harpoonTargetId != null &&
    host.harpoonTargetId !== '' &&
    host.harpoonTargetId === cable.targetId &&
    target.id === cable.targetId &&
    !host.exploding &&
    host.health > 0 &&
    target.health !== 0
  );
}

/** Scratch ends for `pullHarpoonTarget`; it runs one cable at a time. */
const hostEnd: TowEnd = { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, invMass: 0 };
const cargoEnd: TowCargo = {
  position: { x: 0, y: 0 },
  velocity: { x: 0, y: 0 },
  invMass: 0,
  drag: 0,
};
const scratchStep = emptyTowStep();

/**
 * Hauler-only: advance the authoritative tow cable one tick. A cable that no
 * longer holds its cargo drops. While the crew can haul it, the cable runs
 * the shared spring (`stepTowSpring`) between the hull and the cargo and
 * returns what it did; a cable that snaps drops its latch. `hull` is the end
 * the cable pulls on: by default the host itself, whose velocity takes the
 * hull's share; a caller that does not move the hull passes a copy.
 * Resource Tap holds without hauling.
 */
export function pullHarpoonTarget(
  host: AbilityHost,
  bodies: readonly AbilityBody[],
  canHaul = true,
  hull?: TowEnd,
  out: TowStep = scratchStep
): TowStep | undefined {
  if (host.kitId !== 'hauler') {
    clearHaulerLatch(host);
    return undefined;
  }
  if (host.harpoonTargetId == null || host.harpoonTargetId === '') {
    host.towCable = null;
    return undefined;
  }

  const targetId = host.harpoonTargetId;
  const target = bodies.find((body) => body.id === targetId);
  // A missing authoritative target detaches the cable.
  if (!target || !latchStillValid(host, target, SHIP_ABILITY.HARPOON_RANGE * 3)) {
    clearHaulerLatch(host);
    return undefined;
  }

  if (!isTowCableUtility(host)) {
    host.towCable = null;
    host.harpoonLatchPos = { x: target.position.x, y: target.position.y };
    return undefined;
  }

  if (!towCableHolds(host, target)) {
    host.towCable = null;
    host.harpoonLatchPos = { ...target.position };
    return undefined;
  }
  host.harpoonLatchPos = { ...target.position };
  const cable = host.towCable;
  if (!canHaul || !cable) {
    return undefined;
  }
  let end = hull;
  if (!end) {
    hostEnd.position = host.position;
    hostEnd.velocity = host.velocity;
    hostEnd.invMass = towHullInvMass(host);
    hostEnd.pull = loadoutTowPull(host);
    end = hostEnd;
  }
  cargoEnd.position = target.position;
  cargoEnd.velocity = target.velocity;
  cargoEnd.invMass = towCargoInvMass(target);
  cargoEnd.drag = towCargoDrag(target);
  stepTowSpring(end, cargoEnd, cable.restLength, out);
  if (out.state === 'snapped') {
    clearHaulerLatch(host);
  }
  return out;
}

export function tickTapExtract(
  host: AbilityHost,
  target?: AbilityBody
): 'complete' | 'burst' | 'latched' | 'idle' {
  if (
    !isResourceTapUtility(host) ||
    host.harpoonTargetId == null ||
    host.harpoonTargetId === '' ||
    !target
  ) {
    return 'idle';
  }
  if (host.tapExtractCompleted === true) {
    return 'latched';
  }
  host.tapExtractFrames = (host.tapExtractFrames ?? 0) + 1;
  if (host.tapExtractFrames >= SHIP_ABILITY.TAP_EXTRACT_FRAMES) {
    host.tapExtractCompleted = true;
    return 'complete';
  }
  const interval = SHIP_ABILITY.TAP_EXTRACT_FRAMES / SHIP_ABILITY.TAP_EXTRACT_BURSTS;
  return Math.floor(host.tapExtractFrames / interval) >
    Math.floor((host.tapExtractFrames - 1) / interval)
    ? 'burst'
    : 'latched';
}

/**
 * Authoritative activation. World effects (boost coupling, tow attachment)
 * apply to the supplied world.
 */
export function activateAbilityOnHost(host: AbilityHost, world: AbilityWorld): AbilityActivation {
  return activateAbility(host, world.asteroids, world);
}

/**
 * Offline prediction against a client's asteroid field. It changes only the
 * host: no boost ownership, ignition, or tow attachment.
 */
export function predictAbilityOnHost(
  host: AbilityHost,
  asteroids: readonly AbilityBody[]
): AbilityActivation {
  return activateAbility(host, asteroids);
}

function activateAbility(
  host: AbilityHost,
  candidates: readonly AbilityBody[],
  world?: AbilityWorld
): AbilityActivation {
  if (!canActivateAbility(host)) {
    return { activated: false };
  }
  if (host.kitId === 'hauler' && host.harpoonTargetId != null && host.harpoonTargetId !== '') {
    if (haulerUtilityOf(host) === 'boost_coupling') {
      const target = world?.asteroids.find((body) => body.id === host.harpoonTargetId);
      const armed = target?.boost?.phase === 'armed' ? target.boost : null;
      const ownsArmedBoost = Boolean(
        host.id != null && host.id !== '' && armed && boostOwnerIds(armed).includes(host.id)
      );
      if (
        ownsArmedBoost &&
        target &&
        armed &&
        latchStillValid(host, target, SHIP_ABILITY.HARPOON_RANGE * 3)
      ) {
        target.boost = igniteBoost(armed, furnaceHeading(target.position, world?.furnaces));
        startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES.hauler);
      } else if (world) {
        if (ownsArmedBoost && host.id != null && host.id !== '' && armed && target) {
          target.boost = removeBoostOwner(armed, host.id);
        }
        clearHaulerLatch(host);
        return { activated: false };
      }
    }
    clearHaulerLatch(host);
    return { activated: true, abilityId: 'harpoon' };
  }

  if (host.utilityFlight?.kind === 'tow' && host.utilityFlight.phase === 'outbound') {
    missUtilityFlight(host);
    return { activated: true, abilityId: 'harpoon' };
  }
  if (host.utilityFlight) {
    return { activated: false };
  }
  const kit = getShipKit(host.kitId);
  if (kit.abilityId === 'surveyScan') {
    startAbilityRecharge(host, abilityCooldownFramesFor(host));
    host.abilityActiveFrames =
      scoutUtilityOf(host) === 'mineral_scan' ? SHIP_ABILITY.SCAN_FRAMES : 0;
    return { activated: true, abilityId: kit.abilityId };
  }
  if (kit.abilityId === 'harpoon') {
    if (host.kitId !== 'hauler') {
      return { activated: false };
    }
    if (isTowCableUtility(host)) {
      host.utilityFlight = launchUtilityFlight(
        host,
        'tow',
        hostHullRadius(host),
        loadoutTowReach(host)
      );
      startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES.hauler);
      return { activated: true, abilityId: 'harpoon' };
    }
    const latchRange = loadoutTowReach(host);
    const target = findHarpoonTarget(
      host,
      candidates.filter((body) => canLatchBoostedBody(host, body)),
      latchRange
    );
    if (!target) {
      return { activated: false };
    }
    if (world && haulerUtilityOf(host) === 'boost_coupling') {
      if (host.id == null || host.id === '') {
        return { activated: false };
      }
      if (target.boost?.phase === 'burning') {
        // A late coupling joins the burn instead of holding a latch.
        target.boost = addBoostOwner(target.boost, host.id);
        startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES[kit.id]);
        return { activated: true, abilityId: 'harpoon' };
      }
      target.boost = target.boost
        ? addBoostOwner(target.boost, host.id)
        : {
            phase: 'armed',
            ownerId: host.id,
            angle: furnaceHeading(target.position, world?.furnaces),
          };
    }
    startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES[kit.id]);
    host.harpoonTargetId = target.id;
    host.tapExtractFrames = 0;
    host.tapExtractCompleted = false;

    host.harpoonLatchPos = { x: target.position.x, y: target.position.y };
    return { activated: true, abilityId: 'harpoon' };
  }

  return { activated: false };
}

/** Swept contact latches the first live hull struck, never a nearby off-axis body. */
export function tickTowLine(
  host: AbilityHost,
  bodies: readonly AbilityBody[],
  canLatch: (body: AbilityBody) => boolean = () => true,
  previousPositions: ReadonlyMap<string, ToolTargetPose> = new Map()
): void {
  if (host.utilityFlight?.kind !== 'tow') {
    return;
  }
  if (!isTowCableUtility(host) || host.exploding || host.health <= 0) {
    host.utilityFlight = null;
    return;
  }
  const segment = advanceUtilityFlight(host);
  if (!segment) {
    return;
  }
  const hit = firstToolFlightContact(
    segment.start,
    segment.end,
    bodies.filter(isHarpoonableBody),
    (body) => {
      const previous = previousPositions.get(body.id) ?? body.position;
      return body.size !== undefined &&
        body.rotation !== undefined &&
        body.vertices !== undefined &&
        body.offsets !== undefined
        ? movingAsteroidContact(
            segment.start,
            segment.end,
            {
              id: body.id,
              position: body.position,
              size: body.size,
              rotation: body.rotation,
              vertices: body.vertices,
              offsets: body.offsets,
              ...(body.phenomenon ? { phenomenon: body.phenomenon } : {}),
            },
            previous
          )
        : segmentCircleContact(
            relativeFlightStart(segment.start, body.position, previous),
            segment.end,
            body.position,
            bodyRadius(body)
          );
    }
  );
  if (hit && host.utilityFlight) {
    host.utilityFlight.position = { ...hit.point };
  }
  if (hit?.kind === 'boundary') {
    missUtilityFlight(host);
    return;
  }
  if (hit) {
    if (!canLatch(hit.body) || !canLatchBoostedBody(host, hit.body)) {
      missUtilityFlight(host);
      return;
    }
    host.harpoonTargetId = hit.body.id;
    host.harpoonLatchPos = { ...hit.body.position };
    host.utilityFlight = null;
    attachTowCable(host, hit.body);
  } else if (
    host.utilityFlight?.phase === 'outbound' &&
    host.utilityFlight.remainingDistance <= 0
  ) {
    missUtilityFlight(host);
  }
}
