import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { METEOR } from '../../../shared/meteors';
import { asteroidBodyInto, coasts, emptyContactBody } from '../../../shared/physics/body';
import { emptyContactResult } from '../../../shared/physics/contact';
import { driftRock, restingRock } from '../../../shared/physics/rockStep';
import {
  ramOutcome,
  resolvePoseContact,
  rockIsAnchored,
  rockTakesRam,
  velocityAtRocks,
} from '../../../shared/physics/shipContact';
import { hullRadiusForKit } from '../../../shared/shipKits';
import type { Position, Velocity } from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import type { Ship } from '../../entities/ship/Ship';
import type { FallingMeteor } from '../meteorField';
import type { RailBlow } from './beltAhead';
import { railBlowsAhead } from './rideAhead';
import type { RockMotion } from './rockMotion';

/** How far ahead each kind of blow is looked for, in steps: a meteor is told in time to leave its line. */
const LOOK_STEPS = {
  rock: Math.round(1.5 * GAME.FPS),
  meteor: Math.round(3.2 * GAME.FPS),
} as const;

/** A ride is flown ahead in strides and its flight step by step: they may be this many steps apart. */
const STRIDE_STEPS = 4;

/** A blow the local hull will take if its pilot changes nothing. */
export interface BlowAhead {
  readonly id: string;
  readonly kind: 'meteor' | 'rock';
  /** The body as it is drawn now. */
  readonly body: { position: Position; velocity: Velocity; r: number };
  /** Steps until they touch. */
  readonly steps: number;
  /** What the server will charge for it, before the hold takes its share (`shareBlow`). */
  readonly damage: number;
  /** Where the hull will be then. */
  readonly meet: Position;
  /** The hull shoulders it aside on a rail and rides on. */
  readonly aside: boolean;
}

type Flight = ReturnType<Ship['flightAhead']>;

const hull = emptyContactBody();
const rock = emptyContactBody();
const contact = emptyContactResult();
const drift = restingRock();

/** Steps until nothing but its own armour stands between this hull and a blow; without end for one no blow reaches. */
function openIn(ship: Ship, spawnProtectionFrames: number): number {
  if (
    ship.health <= 0 ||
    ship.exploding ||
    ship.furnaceTransit ||
    ship.rescue ||
    ship.serverOwnsMotion ||
    ship.movementLocked ||
    (ship.downedUntil !== null && ship.downedUntil !== 0)
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const blinking =
    ship.blinkCount > 0
      ? (ship.blinkCount - 1) * SHIP.INVINCIBILITY_BLINK_DURATION_FRAMES + ship.spawnProtectionTimer
      : 0;
  return Math.max(0, spawnProtectionFrames, blinking);
}

/**
 * The first ram of `roid` that will cost the hull something along `flight` after step `from`: the pose
 * and the rock, which stands as `body` does on step `at` of it, are run on step by step, and where
 * they meet the blow is resolved and priced as the server does both, by `resolvePoseContact` from the
 * velocity the pose met it with (`velocityAtRocks`) and by `ramOutcome`.
 */
function ramAhead(
  ship: Ship,
  flight: Flight,
  from: number,
  { roid, body, at }: { roid: Roid; body: RailBlow['body']; at: number },
  rocks: RockMotion
): BlowAhead | null {
  const reach = hullRadiusForKit(ship.kitId) + roid.r;
  drift.position.x = body.position.x;
  drift.position.y = body.position.y;
  drift.velocity.x = body.velocity.x;
  drift.velocity.y = body.velocity.y;
  drift.angularVelocity = body.angularVelocity;
  drift.fragment = roid.fragment;
  driftRock(drift, Math.max(0, -at));
  const straight = !roid.fragment && coasts(drift);
  for (let step = Math.max(0, at) + 1; step < flight.length; step++) {
    if (straight) {
      drift.position.x += drift.velocity.x;
      drift.position.y += drift.velocity.y;
    } else {
      driftRock(drift, 1);
    }
    const pose = flight[step];
    const before = flight[step - 1];
    if (!pose || !before || step <= from) {
      continue;
    }
    const dx = drift.position.x - pose.position.x;
    const dy = drift.position.y - pose.position.y;
    if (dx * dx + dy * dy >= reach * reach || !rocks.isThere(roid, step)) {
      continue;
    }
    if (rocks.sameRam(roid.id, step)) {
      // Leaning on a rock it has rammed: that contact goes on, and past it nothing is known.
      return null;
    }
    asteroidBodyInto(
      rock,
      {
        position: { ...drift.position },
        velocity: { ...drift.velocity },
        angularVelocity: drift.angularVelocity,
        size: roid.r,
        ...(roid.material ? { material: roid.material } : {}),
      },
      rockIsAnchored(roid)
    );
    const velocity = { ...velocityAtRocks(pose, before.velocity) };
    const met = resolvePoseContact(hull, pose, velocity, ship, rock, false, contact);
    if (met === 'none') {
      continue;
    }
    const { damage } = ramOutcome(hull, rock, roid, pose.contourLock !== null, contact);
    // The ram opens a meeting whatever it cost: the server charges for its first touch alone.
    return damage > 0
      ? {
          id: roid.id,
          kind: 'rock',
          body: roid,
          steps: step,
          damage,
          meet: pose.position,
          aside: false,
        }
      : null;
  }
  return null;
}

/**
 * What `met`, a rock that strikes the hull on the ride it is on, costs it along its `flight` after step
 * `from`, or null for nothing: a rock the hull shoulders aside costs it less than one that ends the
 * ride, and a light enough touch costs neither way.
 */
function railRam(
  ship: Ship,
  flight: Flight,
  from: number,
  { roid, body, tick, ends }: RailBlow,
  rocks: RockMotion
): BlowAhead | null {
  const at = Math.max(0, Math.floor(tick) - STRIDE_STEPS);
  const back = tick - at;
  const position = {
    x: body.position.x - body.velocity.x * back,
    y: body.position.y - body.velocity.y * back,
  };
  const blow = ramAhead(ship, flight, from, { roid, body: { ...body, position }, at }, rocks);
  return blow && { ...blow, aside: !ends };
}

/** When `meteor` will burst on the hull, by the server's own test of the two circles (`WorldHazards`). */
function burstAhead(
  meteor: FallingMeteor,
  flight: Flight,
  from: number,
  radius: number
): BlowAhead | null {
  const reach = METEOR.radius + radius;
  for (let step = Math.max(1, Math.ceil(from)); step < flight.length; step++) {
    const pose = flight[step];
    if (!pose) {
      continue;
    }
    const dx = meteor.position.x + meteor.velocity.x * step - pose.position.x;
    const dy = meteor.position.y + meteor.velocity.y * step - pose.position.y;
    if (dx * dx + dy * dy <= reach * reach) {
      return {
        id: meteor.id,
        kind: 'meteor',
        body: meteor,
        steps: step,
        damage: METEOR.damage,
        meet: pose.position,
        aside: false,
      };
    }
  }
  return null;
}

/**
 * Every blow that will cost the local hull something if its pilot changes nothing: its own flight is
 * run ahead (`Ship.flightAhead`) against every rock and meteor in reach, by the rules the server will
 * charge it by. Blows it will not feel, a nudge or a rock it is meeting already, are left out, and so
 * is every rock the wave of the ride it is on will have cleared from the line (`railBlowsAhead`).
 */
export function blowsAhead(
  ship: Ship,
  spawnProtectionFrames: number,
  rocks: RockMotion,
  meteors: readonly FallingMeteor[]
): BlowAhead[] {
  const from = openIn(ship, spawnProtectionFrames);
  const look = meteors.length > 0 ? LOOK_STEPS.meteor : LOOK_STEPS.rock;
  if (from >= look) {
    return [];
  }
  const { x, y } = ship.position;
  const radius = hullRadiusForKit(ship.kitId);
  const flight = ship.flightAhead(look);
  let travel = 0;
  for (let step = 1; step <= LOOK_STEPS.rock; step++) {
    const at = flight[step]?.position;
    travel = at ? Math.max(travel, Math.hypot(at.x - x, at.y - y)) : travel;
  }
  const near = flight.slice(0, LOOK_STEPS.rock + 1);
  const blows: BlowAhead[] = [];
  // While a rail carries the hull it meets rocks as a rider does, and past its end as any hull.
  const line = near[1]?.contourLock ?? null;
  const left = near.findIndex((pose, step) => step > 0 && pose.contourLock === null);
  const steps = !line ? 0 : left < 0 ? LOOK_STEPS.rock : left - 1;
  const met = (line ? railBlowsAhead(ship, line, steps, rocks) : []).filter(
    ({ tick }) => tick >= from
  );
  for (const strike of met) {
    const blow = railRam(ship, near, from, strike, rocks);
    if (blow) {
      blows.push(blow);
    }
  }
  for (const { roid, body, ago } of steps < LOOK_STEPS.rock ? rocks.courses() : []) {
    const gap = Math.hypot(body.position.x - x, body.position.y - y) - roid.r - radius;
    const drifts = Math.hypot(body.velocity.x, body.velocity.y) * (LOOK_STEPS.rock + ago);
    if (
      gap > travel + drifts ||
      !rockTakesRam(ship, roid) ||
      met.some((strike) => strike.roid === roid)
    ) {
      continue;
    }
    const at = -Math.round(ago);
    const blow = ramAhead(ship, near, Math.max(from, steps), { roid, body, at }, rocks);
    if (blow) {
      blows.push(blow);
    }
  }
  for (const meteor of meteors) {
    const blow = burstAhead(meteor, flight, from, radius);
    if (blow) {
      blows.push(blow);
    }
  }
  return blows;
}
