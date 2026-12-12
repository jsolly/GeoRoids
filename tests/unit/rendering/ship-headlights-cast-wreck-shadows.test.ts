import { expect, test, vi } from 'vitest';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { validateAsteroidDto } from '../../../shared/snapshotDto';
import { Roid } from '../../../src/entities/roid/Roid';
import { applyAsteroidKinematics } from '../../../src/network/services/asteroidFieldSync';
import { drawHeadlight } from '../../../src/rendering/shipLighting';
import { snapshotFixture } from '../network/snapshotFixture';

test('only wrecks in the forward cone cast clipped shadows', () => {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) {
    throw new Error('Canvas required');
  }
  const fill = vi.spyOn(ctx, 'fill');
  const clip = vi.spyOn(ctx, 'clip');
  const moves = vi.spyOn(ctx, 'moveTo');
  drawHeadlight(ctx, { x: 0, y: 0 }, 0, 1, [
    { x: 100, y: 0 },
    { x: -200, y: 0 },
    { x: 100, y: 400 },
  ]);
  expect(clip).toHaveBeenCalledOnce();
  expect(fill).toHaveBeenCalledOnce();
  expect(moves.mock.calls).toEqual([
    [0, 0],
    [100, -20],
  ]);
  vi.restoreAllMocks();
});

test('authoritative glow metadata survives DTO and client application', () => {
  const row = snapshotFixture().asteroids[0];
  if (!row) {
    throw new Error('Missing fixture asteroid');
  }
  row.glowtoy = { charge: 0, cachePosition: { x: 600, y: 0 }, cacheRevealed: false };
  validateAsteroidDto(row);
  const client = new Roid(row);
  applyAsteroidKinematics(client, row);
  expect(isAsteroidLit(client)).toBe(false);
  applyAsteroidKinematics(client, { ...row, glowtoy: { ...row.glowtoy, charge: 0.8 } });
  expect(client.glowtoy?.cachePosition).toEqual({ x: 600, y: 0 });
  expect(isAsteroidLit(client)).toBe(true);
  expect(() =>
    validateAsteroidDto({ ...row, glowtoy: { ...row.glowtoy, charge: Infinity } })
  ).toThrow();
});
