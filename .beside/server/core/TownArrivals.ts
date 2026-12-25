import { DOCK_ARM, TOWN_SPAWN_RADIUS, townDockArms } from '../../shared/furnaces';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { Position } from '../../shared-types';
import type { AsteroidSpatialIndex } from '../world/AsteroidSpatialIndex';
import type { GameEntity } from './EntityManager';

/**
 * Open floor a ship arrives with round its hull, in world units: enough of it to the nearest rock
 * to fly off, and to the nearest ship enough that both pilots' names and rings read apart.
 */
const ARRIVAL_GAP = { rock: 48, ship: 110 } as const;
/** How long a flying crewmate's course is followed, in frames: the launch's flight in. */
const COURSE_AHEAD = 252;
/**
 * How long a rock's drift is followed, in frames: the four seconds of the launch's flight in, and
 * the pilot's first look round before they touch the controls.
 */
const DRIFT_AHEAD = 720;
/** How far outside the ring a rock may start and still be followed, in world units. */
const DRIFT_REACH = 400;
/** Places tried around the town ring, about 12 units apart. */
const RING_PLACES = 96;

interface TownArrivalInputs {
  readonly actors: () => readonly GameEntity[];
  readonly rocks: () => Pick<AsteroidSpatialIndex, 'visitNear'>;
  /** The settlement's level, which sets how many docking arms cross the ring. */
  readonly level: () => number;
}

/**
 * Finds a ship arriving on the town ring a place clear of every other ship and of the rocks there,
 * at that moment and wherever they fly or drift while the pilot flies in and looks round, and beside
 * Town Square's docking arms, not on top of one. The search is fixed for a given world: the wanted
 * place, then outward along the ring to both sides in turn, so an arrival that is already clear
 * stays put, and no arrival draws from the world's random stream. Where the arms stand too close
 * for a hull between them, it takes the clear place farthest from any; with no clear place on the
 * ring, the roomiest one. It reads only the rocks around the ring, never the whole belt.
 */
export class TownArrivals {
  constructor(private readonly inputs: TownArrivalInputs) {}

  /** Moves `ship`, already standing on the town ring, to the nearest clear place on it. */
  settle(ship: GameEntity): void {
    const hull = hullRadiusForKit(ship.kitId);
    const obstacles = this.obstacles(ship, hull);
    const wanted = Math.atan2(ship.position.y, ship.position.x);
    const arms = townDockArms(this.inputs.level()).count;
    const merit = (at: Position) => {
      const room = Math.min(1, roomAt(at, hull, obstacles));
      return room < 1 ? room : 1 + besideArms(at, hull, arms);
    };
    let best = ship.position;
    let bestMerit = merit(best);
    for (let place = 1; place < RING_PLACES && bestMerit < 2; place++) {
      const steps = place % 2 === 1 ? (place + 1) / 2 : -place / 2;
      const angle = wanted + (steps * Math.PI * 2) / RING_PLACES;
      const candidate = {
        x: Math.cos(angle) * TOWN_SPAWN_RADIUS,
        y: Math.sin(angle) * TOWN_SPAWN_RADIUS,
      };
      const candidateMerit = merit(candidate);
      if (candidateMerit > bestMerit) {
        best = candidate;
        bestMerit = candidateMerit;
      }
    }
    ship.position = best;
  }

  private obstacles(ship: GameEntity, hull: number): Obstacle[] {
    const obstacles: Obstacle[] = [];
    for (const other of this.inputs.actors()) {
      if (other.id !== ship.id) {
        obstacles.push({
          at: other.position,
          drift: { x: other.velocity.x * COURSE_AHEAD, y: other.velocity.y * COURSE_AHEAD },
          radius: hullRadiusForKit(other.kitId),
          gap: ARRIVAL_GAP.ship,
        });
      }
    }
    const reach = TOWN_SPAWN_RADIUS + hull + ARRIVAL_GAP.rock + DRIFT_REACH;
    this.inputs
      .rocks()
      .visitNear({ minX: -reach, maxX: reach, minY: -reach, maxY: reach }, (rock) => {
        if (rock.health > 0) {
          obstacles.push({
            at: { ...rock.position },
            drift: { x: rock.velocity.x * DRIFT_AHEAD, y: rock.velocity.y * DRIFT_AHEAD },
            radius: rock.size,
            gap: ARRIVAL_GAP.rock,
          });
        }
      });
    return obstacles;
  }
}

interface Obstacle {
  readonly at: Position;
  /** Where it goes from there, in a straight line. */
  readonly drift: Position;
  readonly radius: number;
  readonly gap: number;
}

/**
 * The open floor between a hull at `at` and the obstacles round it, as a share of the gap each one
 * asks for, at its tightest and at the nearest each one comes: 1 or more is clear, 0 touches and less overlaps.
 */
function roomAt(at: Position, hull: number, obstacles: readonly Obstacle[]): number {
  let room = Number.POSITIVE_INFINITY;
  for (const obstacle of obstacles) {
    const { drift } = obstacle;
    const [x, y] = [at.x - obstacle.at.x, at.y - obstacle.at.y];
    const run = drift.x * drift.x + drift.y * drift.y;
    const nearest = run > 0 ? Math.max(0, Math.min(1, (x * drift.x + y * drift.y) / run)) : 0;
    const distance = Math.hypot(x - drift.x * nearest, y - drift.y * nearest);
    room = Math.min(room, (distance - obstacle.radius - hull) / obstacle.gap);
  }
  return room;
}

/** How far a hull on the ring stands off the nearest of `arms` docking arms: 1 clears it, 0 is square on it. */
function besideArms(at: Position, hull: number, arms: number): number {
  const spacing = (Math.PI * 2) / arms;
  const angle = Math.atan2(at.y, at.x);
  const off = Math.abs(angle - Math.round(angle / spacing) * spacing);
  const aside = off < Math.PI / 2 ? TOWN_SPAWN_RADIUS * Math.sin(off) : TOWN_SPAWN_RADIUS;
  return Math.min(1, aside / (hull + DOCK_ARM.width / 2));
}
