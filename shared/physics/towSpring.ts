import type {
  AsteroidMaterial,
  AsteroidPhenomenon,
  Position,
  ShipKitId,
  TowCable,
  TowEvent,
  Velocity,
} from '../../shared-types';
import type { LoadoutHost } from '../loadout';
import { loadoutMass } from '../loadoutStats';
import { hullRadiusForKit } from '../shipKits';
import { MATERIAL_BODIES } from './body';
import { rockIsAnchored } from './shipContact';

/**
 * The tow cable is a damped spring rope between a Hauler and its cargo. Units
 * follow the belt: px, px per 60 Hz tick, and tension as the impulse the cable
 * carries in one tick (mass·px per tick, the masses of `shared/physics/body.ts`).
 */
export const TOW_SPRING = {
  /** Relative pull per px of stretch, per tick: a taut cable rings about once a second. */
  STIFFNESS: 0.01,
  /** Relative pull per px per tick of separating speed: the cable's own damping. */
  DAMPING: 0.06,
  /**
   * Drag on hauled cargo, in px of hit radius: a rock sheds
   * `CARGO_DRAG / (density × size)` of its speed each tick, so drag grows with
   * its width while its mass grows with its area, and a heavy rock coasts
   * where a light one is checked. Behind a moving Hauler this drag hangs the
   * cargo off the stern the way weight hangs a pendulum, so cargo swung out of
   * line swings back, overshoots and settles; a light rock swings quick and
   * settles fast, a heavy one swings wide and slow.
   */
  CARGO_DRAG: 0.3,
  /** No cargo sheds more than this share of its speed in one tick. */
  MAX_CARGO_DRAG: 0.03,
  /**
   * The most tension the cable carries in one tick. It sits above the most a
   * Hauler's engines can pull (`towHullInvMass` mass times its strongest
   * acceleration, about 170 running a contour rail), so a steady pull never
   * reaches it: towing, and thrusting full away from a moored bumper, where
   * the line holds the hull still at the engines' own pull. Only a yank does:
   * the line running out of slack faster than the cap can stop the hull.
   */
  TENSION_CAP: 240,
  /**
   * Past the cap a cable stretches instead of pulling harder, and one already
   * over its cap that has stretched this far past its rest length snaps. A
   * slack line yanked at open-field cruise, even at the top speed of a run
   * along the contours, stops the hull within three quarters of this on a
   * moored bumper; one yanked by a hull sprinting a contour rail away from a
   * moored bumper runs past it and snaps.
   * The same bound breaks a line whose hull is reported running on against
   * it, as a browser that drops its share of the load would.
   */
  SNAP_STRETCH: 64,
  /** The hook bites this much slack out of the line, so a fresh cable starts with a tug. */
  ATTACH_TAKEUP: 10,
  /** Rest length never falls below hull and cargo touching plus this gap. */
  HULL_GAP: 16,
  /**
   * Cargo a cable lets go of while moving at least `SLING_MIN_SPEED` px per
   * tick stays its crew's for `SLING_FRAMES`: slung into an intake, it is
   * still their delivery (`FurnaceDeliveryManager`).
   */
  SLING_MIN_SPEED: 0.5,
  SLING_FRAMES: 180,
} as const;

/** One end of a cable: where it is, how it moves (written through), and how hard it is to move. */
export interface TowEnd {
  position: Position;
  velocity: Velocity;
  invMass: number;
  /**
   * The hull end's tow rig (`loadoutTowPull`): it scales the line's stiffness,
   * damping and tension cap together, so a heavier rig hauls harder without
   * snapping sooner. Absent, and on the cargo end, it is the stock 1.
   */
  pull?: number;
}

/** The cargo end also sheds a share of its speed each tick (`towCargoDrag`). */
export interface TowCargo extends TowEnd {
  drag: number;
}

/**
 * What one tick of the spring did. `tension` is what the cable carried this
 * tick (never above `TOW_SPRING.TENSION_CAP` times the rig's `pull`), `demand` what the stretch and
 * separating speed asked of it, and `nx`/`ny` the unit direction from the
 * cargo to the hull, along which the cargo was pulled and the hull held back.
 */
export interface TowStep {
  state: 'slack' | 'taut' | 'snapped';
  tension: number;
  demand: number;
  stretch: number;
  nx: number;
  ny: number;
}

export function emptyTowStep(): TowStep {
  return { state: 'slack', tension: 0, demand: 0, stretch: 0, nx: 0, ny: 0 };
}

/** A Hauler's inverse mass, from its kit and mounted modules (`loadoutMass`). */
export function towHullInvMass(host: LoadoutHost): number {
  return 1 / loadoutMass(host);
}

/** What a cable can hold: a rock, a spider or a hive body, by its hit radius. */
interface TowedBody {
  size?: number | undefined;
  r?: number | undefined;
  material?: AsteroidMaterial | undefined;
  phenomenon?: AsteroidPhenomenon | null | undefined;
}

function towedRadius(body: TowedBody): number {
  const value = body.size ?? body.r;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, value) : 20;
}

/**
 * The cargo's inverse mass, the same `density × size²` a contact gives it. A
 * pinball bumper is fixed in place, so a cable on it holds like a mooring.
 */
export function towCargoInvMass(body: TowedBody): number {
  if (rockIsAnchored(body)) {
    return 0;
  }
  const radius = towedRadius(body);
  return 1 / (MATERIAL_BODIES[body.material ?? 'rubble'].density * radius * radius);
}

/** The share of its speed hauled cargo sheds each tick (`TOW_SPRING.CARGO_DRAG`). */
export function towCargoDrag(body: TowedBody): number {
  if (rockIsAnchored(body)) {
    return 0;
  }
  return Math.min(
    TOW_SPRING.MAX_CARGO_DRAG,
    TOW_SPRING.CARGO_DRAG / (MATERIAL_BODIES[body.material ?? 'rubble'].density * towedRadius(body))
  );
}

/**
 * Attach a cable from `host` to `cargo`. The cargo keeps its position and
 * momentum; the hook takes up `TOW_SPRING.ATTACH_TAKEUP` of slack, so a line
 * fired from range starts taut and tugs both ends. The cable is written to the
 * host's own row, so it travels in snapshots and survives a reconnect.
 */
export function attachTowCable(
  host: { kitId: ShipKitId; position: Position; towCable?: TowCable | null },
  cargo: TowedBody & { id: string; position: Position }
): void {
  const touching = hullRadiusForKit(host.kitId) + towedRadius(cargo) + TOW_SPRING.HULL_GAP;
  const distance = Math.hypot(
    cargo.position.x - host.position.x,
    cargo.position.y - host.position.y
  );
  host.towCable = {
    targetId: cargo.id,
    restLength: Math.max(touching, distance - TOW_SPRING.ATTACH_TAKEUP),
  };
}

/**
 * The pull a cable of `restLength` asks for between `hull` and `cargo` now:
 * nothing while slack, then `k·stretch + c·separatingSpeed` on the pair's
 * effective mass, so a light cargo is yanked and a heavy one barely moves
 * while the Hauler feels it. Fills `out` without moving either end.
 */
function measureTow(hull: TowEnd, cargo: TowEnd, restLength: number, out: TowStep): TowStep {
  out.state = 'slack';
  out.tension = 0;
  out.demand = 0;
  out.stretch = 0;
  out.nx = 0;
  out.ny = 0;
  const dx = hull.position.x - cargo.position.x;
  const dy = hull.position.y - cargo.position.y;
  const distance = Math.hypot(dx, dy);
  const stretch = distance - restLength;
  const invMassSum = hull.invMass + cargo.invMass;
  if (stretch <= 0 || distance < 1e-6 || invMassSum === 0) {
    return out;
  }
  const nx = dx / distance;
  const ny = dy / distance;
  out.stretch = stretch;
  out.nx = nx;
  out.ny = ny;
  const separating =
    (hull.velocity.x - cargo.velocity.x) * nx + (hull.velocity.y - cargo.velocity.y) * ny;
  const rig = hull.pull ?? 1;
  const cap = TOW_SPRING.TENSION_CAP * rig;
  out.demand = Math.max(
    0,
    (rig * (TOW_SPRING.STIFFNESS * stretch + TOW_SPRING.DAMPING * separating)) / invMassSum
  );
  if (out.demand > cap && stretch >= TOW_SPRING.SNAP_STRETCH) {
    out.state = 'snapped';
    return out;
  }
  out.state = 'taut';
  out.tension = Math.min(out.demand, cap);
  return out;
}

const measured = emptyTowStep();

/** The tension a cable carries between `hull` and `cargo` now, without moving either end. */
export function towTension(hull: TowEnd, cargo: TowEnd, restLength: number): number {
  return measureTow(hull, cargo, restLength, measured).tension;
}

/**
 * One tick of the cable between `hull` and `cargo`. The cargo first sheds its
 * `drag`; then the cable pulls as `measureTow` asks. The impulse is equal and
 * opposite, split by inverse mass: the cargo is pulled toward the hull and the
 * hull is held back toward the cargo. It is capped at `TENSION_CAP`; a cable
 * asked for more than that which has stretched `SNAP_STRETCH` past its rest
 * length snaps, pulling nothing that tick (`TOW_SPRING.SNAP_STRETCH` says
 * which yanks get there). Velocities are written through; positions are read
 * only. Pure and allocation-free, so the server and a
 * browser predicting its own tow arrive at the same cargo.
 */
export function stepTowSpring(
  hull: TowEnd,
  cargo: TowCargo,
  restLength: number,
  out: TowStep
): TowStep {
  cargo.velocity.x *= 1 - cargo.drag;
  cargo.velocity.y *= 1 - cargo.drag;
  measureTow(hull, cargo, restLength, out);
  const tension = out.tension;
  cargo.velocity.x += out.nx * tension * cargo.invMass;
  cargo.velocity.y += out.ny * tension * cargo.invMass;
  hull.velocity.x -= out.nx * tension * hull.invMass;
  hull.velocity.y -= out.ny * tension * hull.invMass;
  return out;
}

/** Validate one `towEvent` message body; undefined when it is malformed. */
export function readTowEvent(data: unknown): TowEvent | undefined {
  if (
    typeof data !== 'object' ||
    data === null ||
    !('kind' in data) ||
    !('hostId' in data) ||
    !('cargoId' in data) ||
    !('position' in data) ||
    !('tension' in data) ||
    (data.kind !== 'attach' && data.kind !== 'snap') ||
    typeof data.hostId !== 'string' ||
    typeof data.cargoId !== 'string' ||
    typeof data.tension !== 'number' ||
    !Number.isFinite(data.tension) ||
    typeof data.position !== 'object' ||
    data.position === null ||
    !('x' in data.position) ||
    !('y' in data.position) ||
    typeof data.position.x !== 'number' ||
    typeof data.position.y !== 'number' ||
    !Number.isFinite(data.position.x) ||
    !Number.isFinite(data.position.y)
  ) {
    return undefined;
  }
  return {
    kind: data.kind,
    hostId: data.hostId,
    cargoId: data.cargoId,
    position: { x: data.position.x, y: data.position.y },
    tension: data.tension,
  };
}
