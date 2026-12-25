import { TOWN_SPAWN_RADIUS } from '../../shared/furnaces';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { Position } from '../../shared-types';
import type { AsteroidSpatialIndex } from '../world/AsteroidSpatialIndex';
import type { GameEntity } from './EntityManager';

/**
 * Open floor a ship arrives with round its hull, in world units: enough of it to the nearest rock
 * to fly off, and to the nearest ship enough that both pilots' names and rings read apart.
 */
const ARRIVAL_GAP = { rock: 24, ship: 110 } as const;
/** Places tried around the town ring, about 12 units apart. */
const RING_PLACES = 96;

interface TownArrivalInputs {
  readonly actors: () => readonly GameEntity[];
  readonly rocks: () => Pick<AsteroidSpatialIndex, 'visitNear'>;
}

/**
 * Finds a ship arriving on the town ring a place clear of every other ship and of the rocks there
 * at that moment. The search is fixed for a given world: the wanted place, then outward along the
 * ring to both sides in turn, so an arrival that is already clear stays put, and no arrival draws
 * from the world's random stream. With no clear place on the ring it takes the roomiest one. It
 * reads only the rocks around the ring, never the whole belt.
 */
export class TownArrivals {
  constructor(private readonly inputs: TownArrivalInputs) {}

  /** Moves `ship`, already standing on the town ring, to the nearest clear place on it. */
  settle(ship: GameEntity): void {
    const hull = hullRadiusForKit(ship.kitId);
    const obstacles = this.obstacles(ship, hull);
    const wanted = Math.atan2(ship.position.y, ship.position.x);
    let best = ship.position;
    let bestRoom = roomAt(best, hull, obstacles);
    for (let place = 1; place < RING_PLACES && bestRoom < 1; place++) {
      const steps = place % 2 === 1 ? (place + 1) / 2 : -place / 2;
      const angle = wanted + (steps * Math.PI * 2) / RING_PLACES;
      const candidate = {
        x: Math.cos(angle) * TOWN_SPAWN_RADIUS,
        y: Math.sin(angle) * TOWN_SPAWN_RADIUS,
      };
      const room = roomAt(candidate, hull, obstacles);
      if (room > bestRoom) {
        best = candidate;
        bestRoom = room;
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
          radius: hullRadiusForKit(other.kitId),
          gap: ARRIVAL_GAP.ship,
        });
      }
    }
    const reach = TOWN_SPAWN_RADIUS + hull + ARRIVAL_GAP.rock;
    this.inputs
      .rocks()
      .visitNear({ minX: -reach, maxX: reach, minY: -reach, maxY: reach }, (rock) => {
        if (rock.health > 0) {
          obstacles.push({
            at: { ...rock.position },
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
  readonly radius: number;
  readonly gap: number;
}

/**
 * The open floor between a hull at `at` and the obstacles round it, as a share of the gap each one
 * asks for, at its tightest: 1 or more is clear, 0 touches and less overlaps.
 */
function roomAt(at: Position, hull: number, obstacles: readonly Obstacle[]): number {
  let room = Number.POSITIVE_INFINITY;
  for (const obstacle of obstacles) {
    const distance = Math.hypot(at.x - obstacle.at.x, at.y - obstacle.at.y);
    room = Math.min(room, (distance - obstacle.radius - hull) / obstacle.gap);
  }
  return room;
}
