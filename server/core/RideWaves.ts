import {
  asteroidBodyInto,
  type ContactBody,
  emptyContactBody,
  PHYSICS,
} from '../../shared/physics/body';
import { rockThereAt } from '../../shared/physics/fragments';
import { carryBlow, restingRock } from '../../shared/physics/rockStep';
import { rockIsAnchored, SHIP_CONTACT } from '../../shared/physics/shipContact';
import {
  RIDE_WAVE,
  type RideCourse,
  rideCourse,
  rideEngine,
  WaveBeat,
  waveShove,
  waveSpares,
} from '../../shared/rideWave';
import { hullRadiusForKit } from '../../shared/shipKits';
import type { AsteroidData } from '../../shared-types';
import type { GameEntity } from './EntityManager';
import type { PoseKinematics } from './PlayerMotionService';
import { driftTo } from './RockPasts';
import type { RideWavesInputs } from './types';

/**
 * Gives the rocks ahead of a contour rider the shoves its wave deals them (`shared/rideWave.ts`), on
 * the poses the server accepts. A shove is worked out from the server's own rocks where they stood
 * on the tick the pose was flown for, and has been carrying them off ever since, as a ram's is. It
 * harms nothing, pays nothing and takes hold of nothing.
 */
export class RideWaves {
  /** The beat of every pilot who has ridden. */
  private readonly waves = new WeakMap<GameEntity, WaveBeat>();
  private readonly near: AsteroidData[] = [];
  private readonly body = emptyContactBody();
  private readonly shoved = restingRock();
  /** The same rock had the wave never reached it. */
  private readonly unshoved = restingRock();

  constructor(private readonly inputs: RideWavesInputs) {}

  /** `actor` flew an accepted `pose` for `tick`: when a beat goes out with it, shove the rocks ahead. */
  public follow(actor: GameEntity, pose: PoseKinematics, tick: number): void {
    const rail = pose.contourLock ?? null;
    let wave = this.waves.get(actor);
    if (!wave) {
      if (!rail) {
        return;
      }
      wave = new WaveBeat();
      this.waves.set(actor, wave);
    }
    const beat = wave.pose(rail !== null, tick);
    if (beat === null || !rail) {
      return;
    }
    const course = rideCourse(rail, pose, rideEngine(actor, !actor.thrusting), RIDE_WAVE.ticks);
    const entities = this.inputs.actors.getAllEntities();
    const held = new Set(entities.map((entity) => entity.harpoonTargetId));
    const others = entities.filter((entity) => entity !== actor && entity.health > 0);
    for (const rock of this.rocksAlong(course, hullRadiusForKit(actor.kitId))) {
      const lies = { position: rock.position, radius: rock.size, boost: rock.boost };
      if (
        rock.health > 0 &&
        rockThereAt(rock, tick) &&
        !waveSpares(lies, held.has(rock.id), this.inputs.furnaces, others)
      ) {
        this.shove(rock, course, beat, hullRadiusForKit(actor.kitId), tick);
      }
    }
  }

  /** The rocks that could drift into the way of `course` while a hull rides it. */
  private rocksAlong(course: RideCourse, hullRadius: number): readonly AsteroidData[] {
    const reach = hullRadius + RIDE_WAVE.room + PHYSICS.DRIFT_CEILING * RIDE_WAVE.ticks;
    const xs = course.places.map(({ x }) => x);
    const ys = course.places.map(({ y }) => y);
    this.near.length = 0;
    this.inputs.rocks.spatialIndex().visitNear(
      {
        minX: Math.min(...xs) - reach,
        minY: Math.min(...ys) - reach,
        maxX: Math.max(...xs) + reach,
        maxY: Math.max(...ys) + reach,
      },
      (rock) => {
        this.near.push(rock);
      }
    );
    return this.near;
  }

  private shove(
    rock: AsteroidData,
    course: RideCourse,
    beat: number,
    hullRadius: number,
    tick: number
  ): void {
    const { shoved, unshoved } = this;
    const on = this.inputs.rocks.courseOn(tick, rock);
    driftTo(shoved, on, tick);
    const body: ContactBody = asteroidBodyInto(this.body, rock, rockIsAnchored(rock));
    body.position = shoved.position;
    body.velocity = shoved.velocity;
    const change = waveShove(course, 0, beat, hullRadius, body);
    if (!change) {
      return;
    }
    const now = this.inputs.frame();
    const carried = (): boolean => {
      driftTo(unshoved, on, tick);
      shoved.velocity.x += change.x;
      shoved.velocity.y += change.y;
      carryBlow(rock, unshoved, shoved, Math.min(SHIP_CONTACT.MAX_REWIND_TICKS, now - tick));
      return true;
    };
    this.inputs.rocks.turn([rock], carried, Math.min(tick, now));
  }
}
