import { METEOR } from '../../shared/meteors';
import type { MeteorState, Position, Velocity } from '../../shared-types';

/** A meteor where the local hull's own tick puts it, which is where the server will land it. */
export interface FallingMeteor {
  readonly id: string;
  readonly position: Position;
  readonly velocity: Velocity;
  readonly r: number;
}

/** The meteors' clock closes on the local hull's tick by at most this much a frame. */
const CLOCK_SLEW = 0.25;
/** Further off than this it jumps: a new world, or a page that was hidden. */
const CLOCK_JUMP = 60;
/** A meteor this close to where one burst is the one that burst. */
const LANDED_REACH = METEOR.radius * 4;

let heard: readonly MeteorState[] = [];
let heardTick = 0;
let clock = Number.NaN;
let falling: FallingMeteor[] = [];
/** Where the last meteor burst near this pilot, and when on the page's clock. */
const landing = { x: 0, y: 0, at: Number.NEGATIVE_INFINITY };

function place(): void {
  const ahead = Number.isNaN(clock) ? 0 : clock - heardTick;
  falling = heard.map((meteor) => ({
    id: meteor.id,
    position: {
      x: meteor.position.x + meteor.velocity.x * ahead,
      y: meteor.position.y + meteor.velocity.y * ahead,
    },
    velocity: meteor.velocity,
    r: METEOR.radius,
  }));
}

/** The server's ticks have started over: the clock starts from the next one flown. */
export function resetMeteorClock(): void {
  clock = Number.NaN;
}

/** The meteors a snapshot of `tick` lists near this pilot. */
export function hearMeteors(meteors: readonly MeteorState[], tick: number): void {
  heard = meteors;
  heardTick = tick;
  place();
}

/**
 * One local frame passed. A meteor never turns or slows, so its path carries it from the
 * snapshot to `localTick`, the server tick the local hull is flying: what the pilot dodges on
 * screen is what the server tests their pose against.
 */
export function advanceMeteors(localTick: number): void {
  if (heard.length === 0) {
    clock = localTick;
    return;
  }
  const error = localTick - (clock + 1);
  clock =
    Number.isNaN(clock) || Math.abs(error) > CLOCK_JUMP
      ? localTick
      : clock + 1 + Math.max(-CLOCK_SLEW, Math.min(CLOCK_SLEW, error * 0.1));
  place();
}

/** One burst at `at`: it is gone now, not when the next snapshot leaves it out. */
export function landMeteor(at: Position, now: number): void {
  landing.x = at.x;
  landing.y = at.y;
  landing.at = now;
  let nearest = LANDED_REACH;
  let landed: string | undefined;
  for (const meteor of falling) {
    const distance = Math.hypot(meteor.position.x - at.x, meteor.position.y - at.y);
    if (distance < nearest) {
      nearest = distance;
      landed = meteor.id;
    }
  }
  if (landed !== undefined) {
    heard = heard.filter((meteor) => meteor.id !== landed);
    place();
  }
}

/** The last burst near this pilot: what a blow landing on the same frame came from. */
export function lastMeteorLanding(): Readonly<{ x: number; y: number; at: number }> {
  return landing;
}

export function fallingMeteors(): readonly FallingMeteor[] {
  return falling;
}
