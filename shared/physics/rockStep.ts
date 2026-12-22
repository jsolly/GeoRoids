import type { AsteroidBoost, AsteroidData, Position, Velocity } from '../../shared-types';
import { tickAsteroidBoost } from '../asteroidBoost';
import { stepAsteroidMotionInto } from '../asteroidMotion';
import { stepContourAsteroid } from '../contourAsteroid';
import type { FurnaceField } from '../furnaceField';
import { regainExcessMotion, shedExcessMotion } from './body';
import { settleFragment, unsettleFragment } from './fragments';

/** The parts of a rock free drift moves. */
export interface DriftingRock {
  position: Position;
  velocity: Velocity;
  angularVelocity: number;
  fragment?: AsteroidData['fragment'];
}

/** The parts of a rock one belt tick moves. */
interface SteppedRock extends DriftingRock {
  boost?: AsteroidBoost | null;
  contourRider?: AsteroidData['contourRider'];
}

/**
 * One 60 Hz tick of a rock's own motion: its furnace boost, a contour ride or
 * free drift inside the world, then the drag above the belt's natural
 * ceilings, and a break fragment's own settling drag. The server runs it on every rock each frame and the browser on
 * the rocks it predicts, so both move a knocked rock the same way. Heading is
 * the caller's: `angle += angularVelocity`. Returns the squared speed the rock
 * had coming into the tick.
 */
export function stepRockMotion(rock: SteppedRock, size: number, furnaces?: FurnaceField): number {
  tickAsteroidBoost(rock, size, furnaces);
  if (!stepContourAsteroid(rock)) {
    stepAsteroidMotionInto(rock.position, rock.velocity, 1, rock.position, rock.velocity);
  }
  const speedSq = shedExcessMotion(rock);
  if (rock.fragment) {
    settleFragment(rock);
  }
  return speedSq;
}

/**
 * Carry a rock's free drift `ticks` ticks on, or back when negative, drag
 * included: where it stands and how fast it goes on the tick a pose was flown
 * for, when nothing else touches it. A knocked rock slows every tick
 * (`shedExcessMotion`), so a late blow repeated against the speed it has now
 * would be softer than the one the pilot felt.
 */
export function driftRock(rock: DriftingRock, ticks: number): void {
  for (let tick = 0; tick < ticks; tick++) {
    rock.position.x += rock.velocity.x;
    rock.position.y += rock.velocity.y;
    shedExcessMotion(rock);
    if (rock.fragment) {
      settleFragment(rock);
    }
  }
  for (let tick = 0; tick > ticks; tick--) {
    if (rock.fragment) {
      unsettleFragment(rock);
    }
    regainExcessMotion(rock);
    rock.position.x -= rock.velocity.x;
    rock.position.y -= rock.velocity.y;
  }
}
