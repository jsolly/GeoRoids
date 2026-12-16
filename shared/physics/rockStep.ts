import type { AsteroidBoost, AsteroidData, Position, Velocity } from '../../shared-types';
import { tickAsteroidBoost } from '../asteroidBoost';
import { stepAsteroidMotionInto } from '../asteroidMotion';
import { stepContourAsteroid } from '../contourAsteroid';
import type { FurnaceField } from '../furnaceField';
import { shedExcessMotion } from './body';
import { settleFragment } from './fragments';

/** The parts of a rock one belt tick moves. */
interface SteppedRock {
  position: Position;
  velocity: Velocity;
  angularVelocity: number;
  boost?: AsteroidBoost | null;
  contourRider?: AsteroidData['contourRider'];
  fragment?: AsteroidData['fragment'];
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
