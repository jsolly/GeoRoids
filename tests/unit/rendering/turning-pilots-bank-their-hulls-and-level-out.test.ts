import { beforeAll, expect, test } from 'vitest';
import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { ensureTerrain } from '../../../shared/terrainField';
import type { ShipKitId } from '../../../shared-types';
import { Player } from '../../../src/entities/player/Player';
import { CanvasSceneRenderer } from '../../../src/rendering/scene/canvasSceneRenderer';
import type { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { buildTestScene } from '../../support/sceneRows';

// feel.md "Ship tilt": a hull banks toward the turn by 10–25 degrees of visual
// roll and its lighting follows, while the heading itself is never smoothed.
const DEGREE = Math.PI / 180;
const FRAME_MS = 1000 / GAME.FPS;
/** One frame of a full-rate turn, radians. */
const FULL_TURN = (SHIP.TURN_SPEED * DEGREE) / GAME.FPS;

beforeAll(() => {
  ensureTerrain();
});

function pilot(kit: ShipKitId): Player {
  const player = new Player({ id: `pilot-${kit}`, name: 'Vega', type: 'local', kitId: kit });
  player.ship.health = 100;
  player.ship.exploding = false;
  player.ship.angle = 0.4;
  player.ship.hullAssemblyStartedAt = Number.NEGATIVE_INFINITY;
  return player;
}

interface Flight {
  frame: SceneFrame;
  /** Fly `frames` frames turning by `turn` radians a frame; returns the bank after each. */
  steer(turn: number, frames: number): number[];
}

function fly(player: Player): Flight {
  const scene = buildTestScene(player, { dtMs: FRAME_MS });
  let time = 0;
  return {
    frame: scene.frame,
    steer(turn, frames) {
      const banks: number[] = [];
      for (let step = 0; step < frames; step++) {
        player.ship.angle += turn;
        time += FRAME_MS / 1000;
        buildTestScene(player, {
          builder: scene.builder,
          frame: scene.frame,
          dtMs: FRAME_MS,
          time,
          nowMs: time * 1000,
        });
        // The drawn heading is the simulated heading, every frame: steering stays instant.
        expect(scene.frame.meshes[3]).toBe(Math.fround(-player.ship.angle));
        banks.push(scene.frame.meshes[6] as number);
      }
      return banks;
    },
  };
}

test.each(['scout', 'hauler'] as const)(
  'a %s carving a full-rate left turn rolls into it within a few frames, holds 10-25 degrees and levels out on release',
  (kit) => {
    const flight = fly(pilot(kit));
    const into = flight.steer(FULL_TURN, 30);
    // Visible roll within 50 ms of the stick, so the bank reads as a response, not a lag.
    expect(into[2]).toBeGreaterThan(5 * DEGREE);
    const held = into.at(-1) as number;
    expect(held).toBeGreaterThanOrEqual(10 * DEGREE);
    expect(held).toBeLessThanOrEqual(25 * DEGREE);
    // A left turn raises the right wing; the bank never overshoots its hold.
    expect(Math.max(...into)).toBeLessThanOrEqual(held + 1e-9);

    const level = flight.steer(0, 18);
    expect(Math.abs(level.at(-1) as number)).toBeLessThan(1.5 * DEGREE);

    const right = flight.steer(-FULL_TURN, 30);
    expect(right.at(-1)).toBeCloseTo(-held, 3);
  }
);

test('a gentle correction banks only a little', () => {
  const flight = fly(pilot('scout'));
  const banks = flight.steer(FULL_TURN * 0.15, 30);
  const held = banks.at(-1) as number;
  expect(held).toBeGreaterThan(2 * DEGREE);
  expect(held).toBeLessThan(10 * DEGREE);
});

test('a heading snap from a respawn or correction does not throw the hull into a roll', () => {
  const flight = fly(pilot('hauler'));
  flight.steer(0, 4);
  const banks = flight.steer(Math.PI * 0.8, 1);
  expect(banks[0]).toBe(0);
});

/** Every facet colour the 2D twin fills for the lit models of a frame. */
function hullFills(frame: SceneFrame): string[] {
  const canvas = document.createElement('canvas');
  canvas.width = frame.view.width;
  canvas.height = frame.view.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Missing twin canvas');
  }
  const twin = new CanvasSceneRenderer();
  const painters = twin as unknown as Record<'paintMeshes', (...args: unknown[]) => void>;
  const paint = painters.paintMeshes.bind(twin);
  const fills: string[] = [];
  let recording = false;
  painters.paintMeshes = (...args: unknown[]) => {
    recording = true;
    try {
      paint(...args);
    } finally {
      recording = false;
    }
  };
  const fill = ctx.fill.bind(ctx);
  ctx.fill = ((...args: Parameters<CanvasRenderingContext2D['fill']>) => {
    if (recording) {
      fills.push(String(ctx.fillStyle));
    }
    fill(...args);
  }) as CanvasRenderingContext2D['fill'];
  twin.render(ctx, frame, 1);
  return fills;
}

test('the hull lighting follows the roll: at one heading, a banked hull shades its facets differently', () => {
  const turning = pilot('hauler');
  const banked = fly(turning);
  banked.steer(FULL_TURN, 30);
  const level = pilot('hauler');
  level.ship.angle = turning.ship.angle;
  const steady = fly(level);
  steady.steer(0, 3);
  // Same heading and pose; only the roll differs.
  expect(banked.frame.meshes[3]).toBe(steady.frame.meshes[3]);
  expect(steady.frame.meshes[6]).toBe(0);
  expect(banked.frame.meshes[6] as number).toBeGreaterThan(10 * DEGREE);

  const bankedFills = hullFills(banked.frame);
  const levelFills = hullFills(steady.frame);
  expect(bankedFills).toHaveLength(levelFills.length);
  const changed = bankedFills.filter((style, index) => style !== levelFills[index]).length;
  // Most faces turn toward or away from the key light when the hull rolls.
  expect(changed / levelFills.length).toBeGreaterThan(0.5);
});
