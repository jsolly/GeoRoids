import { strict as assert } from 'node:assert';
import { performance as nodePerformance } from 'node:perf_hooks';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GAME, SHIP } from '../../../../shared/constants/gameplay';
import { GAME_TICK_MS } from '../../../../shared/gameClock';
import type {
  AsteroidData,
  Position,
  ServerGameSnapshot,
  ShipKitId,
  Velocity,
} from '../../../../shared-types';
import { Player } from '../../../../src/entities/player/Player';
import { Roid } from '../../../../src/entities/roid/Roid';
import {
  localHullRams,
  resolveLocalShipContacts,
} from '../../../../src/network/prediction/localShipContacts';
import { MotionDiagnostics } from '../../../../src/network/prediction/motionDiagnostics';
import { NetClock } from '../../../../src/network/prediction/netClock';
import { type RockFrame, RockMotion } from '../../../../src/network/prediction/rockMotion';
import { applyAsteroidRow } from '../../../../src/network/services/asteroidFieldSync';
import { GameServerWorld, type Pilot, useQuietServerConsole } from '../support/gameServerWorld';

useQuietServerConsole();

/** One way, in 60 Hz ticks: 150 ms each way, the worst latency the sync run plays at. */
const ONE_WAY_TICKS = 9;
/**
 * How far apart two pilots may draw the same rock, carried to the same server
 * tick, once its collision has reached every pilot. The same tolerance as the
 * sync run's `ROCK_AGREEMENT_PX` (`.gauntlet/aaa-2-5d/harness/sync.mjs`).
 */
const ROCK_AGREEMENT_PX = 8;

/**
 * One pilot's browser: its own hull, the rocks it is sent, and the game
 * loop's order for a frame. Snapshots and poses travel `ONE_WAY_TICKS`.
 */
class Browser {
  readonly clock = new NetClock();
  readonly diagnostics = new MotionDiagnostics();
  readonly rocks = new RockMotion(this.diagnostics);
  readonly player: Player;
  private readonly roids = new Map<string, Roid>();
  private readonly frame: RockFrame;
  private sequence: number;
  private epoch: number;
  /**
   * The furthest the local hull's own contacts ever moved a predicted rock's
   * position in one frame. The server never pushes a rock for a hull its
   * browser flies, so a browser that does draws the rock somewhere else.
   */
  contactPushPx = 0;

  constructor(
    readonly pilot: Pilot,
    crew: GameServerWorld,
    kitId: ShipKitId,
    position: Position
  ) {
    this.player = new Player({
      id: pilot.id,
      name: pilot.name,
      type: 'local',
      kitId,
    });
    const ship = this.player.ship;
    ship.kitId = kitId;
    ship.position = { ...position };
    ship.velocity = { x: 0, y: 0 };
    ship.health = 100;
    ship.blinkCount = 0;
    ship.spawnProtectionTimer = 0;
    const motion = crew.entity(pilot).playerMotion;
    assert.ok(motion);
    this.sequence = motion.ack;
    this.epoch = motion.epoch;
    this.frame = { clock: this.clock, hull: ship, remoteCargo: new Set() };
  }

  get ship() {
    return this.player.ship;
  }

  roid(id: string): Roid | undefined {
    return this.roids.get(id);
  }

  /** Whether this browser predicts `roid` this frame rather than drawing it from snapshots. */
  predicts(roid: Roid): boolean {
    return this.rocks.predicted().some((rock) => rock.roid === roid);
  }

  /** The tick this browser draws `roid` at: predicted rocks lead, the rest trail. */
  drawnTick(roid: Roid): number {
    return this.predicts(roid)
      ? this.clock.predictionTick()
      : (this.clock.interpolationTick() ?? 0);
  }

  /** A snapshot arrives: the clock hears its tick and acknowledgment, then its rocks. */
  receive(snapshot: ServerGameSnapshot): void {
    const own = snapshot.entities.find((entity) => entity.id === this.pilot.id);
    assert.ok(own?.playerMotion, `${this.pilot.name}'s snapshot omitted its motion`);
    expect(own.playerMotion.epoch).toBe(this.epoch);
    this.clock.noteSnapshot(snapshot.gameTime, own.playerMotion.ack);
    for (const row of snapshot.asteroids) {
      let roid = this.roids.get(row.id);
      if (roid) {
        applyAsteroidRow(roid, row);
      } else {
        roid = new Roid(row);
        this.roids.set(row.id, roid);
      }
      this.rocks.receive(roid, row, snapshot.gameTime);
    }
  }

  /** One frame of the game loop; returns the pose it sends. */
  fly(steer: (velocity: Velocity) => void) {
    this.clock.advanceFrame();
    const ship = this.ship;
    steer(ship.velocity);
    ship.position = {
      x: ship.position.x + ship.velocity.x,
      y: ship.position.y + ship.velocity.y,
    };
    this.rocks.step(this.frame);
    const before = this.rocks.predicted().map((rock) => ({ ...rock.body.position }));
    resolveLocalShipContacts(ship, 0, this.rocks, this.diagnostics);
    this.rocks.predicted().forEach((rock, index) => {
      const was = before[index];
      assert.ok(was);
      this.contactPushPx = Math.max(
        this.contactPushPx,
        Math.hypot(rock.body.position.x - was.x, rock.body.position.y - was.y)
      );
    });
    this.rocks.present();
    this.sequence += 1;
    const tick = Math.round(this.clock.predictionTick());
    this.clock.notePoseSent(this.sequence);
    const pose = {
      epoch: this.epoch,
      sequence: this.sequence,
      tick,
      position: { ...ship.position },
      velocity: { ...ship.velocity },
      angle: 0,
      thrusting: true,
    };
    this.rocks.notePoseSent(this.sequence, tick, pose, localHullRams(ship, 0));
    return pose;
  }
}

let world: GameServerWorld | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.spyOn(nodePerformance, 'now').mockImplementation(() => performance.now());
});

afterEach(() => {
  world?.dispose();
  world = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function metalRock(id: string, position: Position, size: number): AsteroidData {
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size,
    material: 'metal',
    jaggedness: 0.4,
    rotation: 0,
    angularVelocity: 0,
    health: 40_000,
    maxHealth: 40_000,
    vertices: 8,
    offsets: [1, 1, 1, 1, 1, 1, 1, 1],
  };
}

test('a rock one pilot shoves into another rock and a parked crewmate is drawn where the server puts it, and every pilot then draws both rocks in one place', () => {
  const crew = new GameServerWorld();
  world = crew;
  const alice = crew.join('Alice', { x: 0, y: 0 }, { kitId: 'hauler' });
  const bob = crew.join('Bob', { x: 300, y: 6 }, { kitId: 'scout' });
  const carol = crew.join('Carol', { x: 120, y: 760 }, { kitId: 'hauler' });
  crew.wearOffJoinInvulnerability();
  crew.clearAsteroids();
  // Alice shoves the boulder; on its way it clips the cobble, then runs into
  // Bob, who holds his ship still and lets the boulder shove it aside.
  const boulder = metalRock('boulder', { x: 130, y: 6 }, 30);
  const cobble = metalRock('cobble', { x: 215, y: 40 }, 22);
  crew.engine.asteroidLifecycle.insert(boulder);
  crew.engine.asteroidLifecycle.insert(cobble);
  const rocks = [boulder, cobble];

  // Alice and Bob are close enough to predict both rocks; Carol, far off,
  // draws them from snapshots.
  const rammer = new Browser(alice, crew, 'hauler', { x: 0, y: 0 });
  const parked = new Browser(bob, crew, 'scout', { x: 300, y: 6 });
  const far = new Browser(carol, crew, 'hauler', { x: 120, y: 760 });
  const browsers = [rammer, parked, far];
  const poses: {
    due: number;
    pilot: Pilot;
    pose: ReturnType<Browser['fly']>;
  }[] = [];
  const snapshots: {
    due: number;
    browser: Browser;
    snapshot: ServerGameSnapshot;
  }[] = [];
  /** Each rock as the server stepped it, by tick. */
  const serverRocks = new Map<string, Map<number, Position>>(
    rocks.map((rock) => [rock.id, new Map()])
  );
  /** Each rock as Alice drew it while she predicted it, by the tick she flew. */
  const rammerRocks = new Map<string, Map<number, Position>>(
    rocks.map((rock) => [rock.id, new Map()])
  );

  const SHOVE_FRAMES = 150;
  /**
   * Alice's last contact reaches the server one trip later and the others a
   * snapshot and a second trip after that; they draw it 100 ms behind, and a
   * correction eases over about 150 ms. A second and a half covers all of it.
   */
  const SETTLE_FRAMES = 90;
  const FRAMES = SHOVE_FRAMES + SETTLE_FRAMES + 90;
  const thrust = SHIP.THRUST / GAME.FPS;
  const cruise = 0.8 * SHIP.MAX_VELOCITY;
  const hold = (velocity: Velocity) => {
    velocity.x = 0;
    velocity.y = 0;
  };
  // Thrust at the boulder and keep thrusting: a ram, then a shove.
  const shove = (velocity: Velocity) => {
    velocity.x = Math.min(cruise, velocity.x + thrust);
    velocity.y *= 0.9;
  };
  // Then brake to a stop and leave it be.
  const brake = (velocity: Velocity) => {
    velocity.x = Math.max(0, velocity.x - thrust);
    velocity.y *= 0.9;
  };
  let settledSpread = 0;
  let settledSamples = 0;
  for (let frame = 0; frame < FRAMES; frame++) {
    for (const browser of browsers) {
      const steer = browser !== rammer ? hold : frame < SHOVE_FRAMES ? shove : brake;
      poses.push({
        due: frame + ONE_WAY_TICKS,
        pilot: browser.pilot,
        pose: browser.fly(steer),
      });
    }
    for (const rock of rocks) {
      const roid = rammer.roid(rock.id);
      if (roid && rammer.predicts(roid)) {
        rammerRocks.get(rock.id)?.set(Math.round(rammer.clock.predictionTick()), {
          ...roid.position,
        });
      }
    }
    if (frame >= SHOVE_FRAMES + SETTLE_FRAMES) {
      for (const rock of rocks) {
        settledSpread = Math.max(settledSpread, spread(browsers, rock.id));
      }
      settledSamples += 1;
    }

    while (poses.length > 0 && (poses[0]?.due ?? Number.POSITIVE_INFINITY) <= frame) {
      const sent = poses.shift();
      assert.ok(sent);
      const outcome = crew.engine.playerMotion.acceptFreePose(
        sent.pilot.socket,
        sent.pose,
        crew.engine.getServerTime()
      );
      expect(outcome, `${sent.pilot.name}'s pose ${sent.pose.sequence}`).toMatchObject({
        ok: true,
      });
    }
    crew.engine.advanceOneFrame();
    vi.advanceTimersByTime(GAME_TICK_MS);
    for (const rock of rocks) {
      serverRocks.get(rock.id)?.set(crew.gameTime(), { ...rock.position });
    }
    if (frame % 2 === 1) {
      crew.broadcastGameState();
      for (const browser of browsers) {
        snapshots.push({
          due: frame + ONE_WAY_TICKS,
          browser,
          snapshot: crew.snapshot(browser.pilot),
        });
      }
    }
    while (snapshots.length > 0 && (snapshots[0]?.due ?? Number.POSITIVE_INFINITY) <= frame) {
      const arrived = snapshots.shift();
      assert.ok(arrived);
      arrived.browser.receive(arrived.snapshot);
    }
  }

  // The boulder really was shoved by many contacts, it knocked the cobble on
  // its way, and Bob's hull met it too.
  expect(crew.engine.asteroidManager.getAsteroid('boulder')).toBe(boulder);
  expect(crew.engine.asteroidManager.getAsteroid('cobble')).toBe(cobble);
  expect(boulder.position.x).toBeGreaterThan(200);
  expect(Math.hypot(cobble.position.x - 215, cobble.position.y - 40)).toBeGreaterThan(20);
  expect(rammer.diagnostics.report().localContacts).toBeGreaterThan(5);
  expect(parked.diagnostics.report().localContacts).toBeGreaterThan(5);

  // Throughout, Alice draws both rocks where the server puts them on the
  // tick she flies, though her own contacts reach the server a trip later,
  // the rocks' contact with each other is the server's, and Bob's hull meets
  // the boulder on the server before any snapshot tells her.
  for (const rock of rocks) {
    let worst = 0;
    let compared = 0;
    for (const [tick, drawn] of rammerRocks.get(rock.id) ?? []) {
      const truth = serverRocks.get(rock.id)?.get(tick);
      if (truth) {
        worst = Math.max(worst, Math.hypot(drawn.x - truth.x, drawn.y - truth.y));
        compared += 1;
      }
    }
    expect(compared, rock.id).toBeGreaterThan(SHOVE_FRAMES);
    expect(worst, rock.id).toBeLessThan(ROCK_AGREEMENT_PX);
  }

  // A hull's own contact changes a rock's velocity and spin, never its
  // position: the server repeats the contact without pushing the rock.
  for (const browser of browsers) {
    expect(browser.contactPushPx, browser.pilot.name).toBe(0);
  }

  // Once the shove has reached everyone, all three draw both rocks in one
  // place: Alice and Bob predicting them, Carol from snapshots.
  expect(settledSamples).toBe(FRAMES - SHOVE_FRAMES - SETTLE_FRAMES);
  expect(settledSpread).toBeLessThan(ROCK_AGREEMENT_PX);
  for (const rock of rocks) {
    const views = browsers.map((browser) => {
      const roid = browser.roid(rock.id);
      return roid !== undefined && browser.predicts(roid);
    });
    expect(views, rock.id).toEqual([true, true, false]);
  }
  for (const browser of browsers) {
    expect(browser.diagnostics.report().rockSnaps, browser.pilot.name).toBe(0);
  }
});

/** The widest gap between two browsers' drawn rock `id`, each carried to the latest tick drawn. */
function spread(browsers: readonly Browser[], id: string): number {
  const seen = browsers.map((browser) => {
    const roid = browser.roid(id);
    assert.ok(roid, `${browser.pilot.name} was never sent ${id}`);
    return { roid, tick: browser.drawnTick(roid) };
  });
  const common = Math.max(...seen.map((view) => view.tick));
  let widest = 0;
  for (const a of seen) {
    for (const b of seen) {
      widest = Math.max(
        widest,
        Math.hypot(
          a.roid.position.x +
            a.roid.velocity.x * (common - a.tick) -
            (b.roid.position.x + b.roid.velocity.x * (common - b.tick)),
          a.roid.position.y +
            a.roid.velocity.y * (common - a.tick) -
            (b.roid.position.y + b.roid.velocity.y * (common - b.tick))
        )
      );
    }
  }
  return widest;
}
