import { strict as assert } from 'node:assert';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SHIP } from '../../../../shared/constants/gameplay';
import { GAME_TICK_MS } from '../../../../shared/gameClock';
import { asteroidBodyInto, emptyContactBody, shipBodyInto } from '../../../../shared/physics/body';
import { emptyContactResult, resolveContact } from '../../../../shared/physics/contact';
import { FLOWN_HULL_SEPARATION } from '../../../../shared/physics/shipContact';
import { PLAYER_MOTION } from '../../../../shared/playerMotion';
import { hullRadiusForKit } from '../../../../shared/shipKits';
import type { AsteroidData, Position, Velocity } from '../../../../shared-types';
import { rammingRock } from '../../../support/ram';
import { GameServerWorld, type Pilot, useQuietServerConsole } from '../support/gameServerWorld';

useQuietServerConsole();

const BOUNCE = 2.5 * SHIP.MAX_VELOCITY;

function metalRock(): AsteroidData {
  return {
    id: 'oncoming',
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    size: 30,
    material: 'metal',
    jaggedness: 0.4,
    rotation: 0,
    angularVelocity: 0,
    health: 4000,
    maxHealth: 4000,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

/**
 * A parked Hauler and a heavy rock already touching its nose and closing
 * fast: the blow throws the hull back well past its own top speed. The
 * browser resolves it with the shared contact, as the game loop does.
 */
function oncomingRam(world: GameServerWorld, pilot: Pilot) {
  const ship = world.entity(pilot);
  const { rock } = rammingRock(
    { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, kitId: 'hauler' },
    metalRock(),
    BOUNCE
  );
  const browserHull = { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 } };
  const browserRock = { ...rock, position: { ...rock.position }, velocity: { ...rock.velocity } };
  const contact = emptyContactResult();
  assert.ok(
    resolveContact(
      shipBodyInto(emptyContactBody(), browserHull, 'hauler', hullRadiusForKit('hauler')),
      asteroidBodyInto(emptyContactBody(), browserRock),
      FLOWN_HULL_SEPARATION,
      contact
    )
  );
  expect(ship.velocity).toEqual({ x: 0, y: 0 });
  return { rock, browserHull };
}

describe('A ram widens the pose envelope only for a contact the server itself repeats', () => {
  let world: GameServerWorld;
  let alice: Pilot;
  let sequence: number;

  beforeEach(() => {
    world = new GameServerWorld();
    alice = world.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
    world.wearOffJoinInvulnerability();
    world.clearAsteroids();
    sequence = world.entity(alice).playerMotion?.ack ?? 0;
  });

  afterEach(() => {
    world.dispose();
  });

  /** One pose as the browser sends it, flown for server tick `tick` and read at `now`. */
  function pose(
    position: Position,
    velocity: Velocity,
    tick = world.gameTime(),
    now = world.engine.getServerTime()
  ) {
    const motion = world.entity(alice).playerMotion;
    assert.ok(motion);
    sequence += 1;
    return world.engine.playerMotion.acceptFreePose(
      alice.socket,
      {
        epoch: motion.epoch,
        sequence,
        tick,
        position: { ...position },
        velocity: { ...velocity },
        angle: Math.PI,
        thrusting: true,
      },
      now
    );
  }

  test('the bounce the browser flew off a real rock is accepted without a new epoch', () => {
    const { rock, browserHull } = oncomingRam(world, alice);
    world.engine.asteroidLifecycle.insert(rock);
    const epoch = world.entity(alice).playerMotion?.epoch;
    // Well past what the Hauler can fly under its own power.
    expect(Math.hypot(browserHull.velocity.x, browserHull.velocity.y)).toBeGreaterThan(
      2 * SHIP.MAX_VELOCITY
    );

    expect(pose(browserHull.position, browserHull.velocity)).toMatchObject({ ok: true });
    expect(world.entity(alice).playerMotion?.epoch).toBe(epoch);
    expect(world.entity(alice).velocity).toEqual(browserHull.velocity);
    // The rock took the other half of the blow.
    expect(rock.velocity.x).toBeGreaterThan(-BOUNCE);

    // The pilot keeps flying the bounce on the next pose, still on the same epoch.
    const next = {
      x: browserHull.position.x + browserHull.velocity.x,
      y: browserHull.position.y + browserHull.velocity.y,
    };
    expect(pose(next, browserHull.velocity)).toMatchObject({ ok: true });
    expect(world.entity(alice).playerMotion?.epoch).toBe(epoch);
  });

  test('the same bounce claimed with no rock there is refused as over-speed', () => {
    const { browserHull } = oncomingRam(world, alice);
    const epoch = world.entity(alice).playerMotion?.epoch;
    assert.ok(epoch !== undefined);

    expect(pose(browserHull.position, browserHull.velocity)).toMatchObject({
      ok: false,
      error: 'Enhanced movement exceeds its server-time envelope',
      envelope: { check: 'velocity' },
    });
    // The server takes the hull back on a new epoch and keeps its own speed.
    expect(world.entity(alice).playerMotion?.epoch).toBe(epoch + 1);
    expect(Math.hypot(world.entity(alice).velocity.x, world.entity(alice).velocity.y)).toBeLessThan(
      SHIP.MAX_VELOCITY + 1e-9
    );
  });

  test('a pose that overstates a real bounce is refused, not widened to the claim', () => {
    const { rock, browserHull } = oncomingRam(world, alice);
    world.engine.asteroidLifecycle.insert(rock);
    const epoch = world.entity(alice).playerMotion?.epoch;
    assert.ok(epoch !== undefined);

    const boasted = { x: browserHull.velocity.x * 1.5, y: browserHull.velocity.y * 1.5 };
    expect(pose(browserHull.position, boasted)).toMatchObject({
      ok: false,
      envelope: { check: 'velocity' },
    });
    expect(world.entity(alice).playerMotion?.epoch).toBe(epoch + 1);
    // A refused pose moves no rock.
    expect(rock.velocity).toEqual(
      rammingRock(
        { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, kitId: 'hauler' },
        metalRock(),
        BOUNCE
      ).rock.velocity
    );
  });

  test('a bounce held behind a lost segment is read at the ticks it was flown', () => {
    const { rock, browserHull } = oncomingRam(world, alice);
    world.engine.asteroidLifecycle.insert(rock);
    const epoch = world.entity(alice).playerMotion?.epoch;
    const flownFrom = world.gameTime();
    const sentAt = world.engine.getServerTime();
    expect(pose(browserHull.position, browserHull.velocity, flownFrom, sentAt)).toMatchObject({
      ok: true,
    });

    // The browser keeps flying the bounce down at its knockback rate, but a
    // lost segment holds the next 27 poses; they all reach the server at once,
    // 450 ms later, each stamped with the tick it was flown for.
    const held = 27;
    world.tick(held);
    const arrivedAt = sentAt + held * GAME_TICK_MS;
    const position = { ...browserHull.position };
    for (let frame = 1; frame <= held; frame++) {
      const decay = PLAYER_MOTION.knockbackRetention ** frame;
      const velocity = { x: browserHull.velocity.x * decay, y: browserHull.velocity.y * decay };
      position.x += velocity.x;
      position.y += velocity.y;
      expect(pose(position, velocity, flownFrom + frame, arrivedAt)).toMatchObject({ ok: true });
    }
    expect(world.entity(alice).playerMotion?.epoch).toBe(epoch);
  });
});
