import type { Position, Velocity } from '../../../shared-types';

/** Where a bolt ended: the rock it struck, and the point of the blow from that rock's centre. */
export interface BoltLanding {
  readonly rockId: string;
  readonly at: Position;
}

/** A bolt as it is drawn. `BoltMotion` (`src/network/prediction/boltMotion.ts`) flies it. */
export class Laser {
  bounceCount = 0;
  energy = 1;
  /** Set once the bolt struck a rock that swallows it: it is drawn no more. */
  landing: BoltLanding | null = null;

  constructor(
    readonly position: Position,
    readonly velocity: Velocity
  ) {}
}
