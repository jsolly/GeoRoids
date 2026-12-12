import type { LootData } from '../../shared-types';
import type { Player } from '../../src/entities/player/Player';
import type { Roid } from '../../src/entities/roid/Roid';
import type { SatellitePickup } from '../../src/entities/satellitePickup/SatellitePickup';
import { emitFurnaces } from '../../src/rendering/scene/furnaceScene';
import { type MeshId, meshAtlas } from '../../src/rendering/scene/meshes';
import { PARTICLE_FLOATS } from '../../src/rendering/scene/particles';
import { SceneBuilder, type SceneInputs } from '../../src/rendering/scene/sceneBuilder';
import {
  LINE_ROW,
  MESH_ROW,
  ROCK_OFFSETS,
  ROCK_ROW,
  SceneFrame,
} from '../../src/rendering/scene/sceneFrame';

interface TestScene {
  frame: SceneFrame;
  builder: SceneBuilder;
}

/** A frame centred on the local ship, as the camera frames it at rest. */
export function buildTestScene(
  local: Player,
  options: {
    players?: readonly Player[];
    roids?: readonly Roid[];
    loot?: readonly LootData[];
    pickups?: readonly SatellitePickup[];
    contourFocus?: SceneInputs['contourFocus'];
    width?: number;
    height?: number;
    zoom?: number;
    time?: number;
    dtMs?: number;
    nowMs?: number;
    builder?: SceneBuilder;
    frame?: SceneFrame;
  } = {}
): TestScene {
  const frame =
    options.frame ??
    new SceneFrame({ meshes: 256, rocks: 256, floorLines: 4096, lines: 256, particles: 600 });
  const builder = options.builder ?? new SceneBuilder();
  frame.begin(
    {
      centerX: local.ship.position.x,
      centerY: local.ship.position.y,
      zoom: options.zoom ?? 1,
      width: options.width ?? 1440,
      height: options.height ?? 900,
    },
    options.time ?? 0
  );
  builder.build(frame, {
    localPlayer: local,
    players: options.players ?? [local],
    roids: options.roids ?? [],
    loot: options.loot ?? [],
    pickups: options.pickups ?? [],
    contourFocus: options.contourFocus ?? null,
    dtMs: options.dtMs ?? 16,
    nowMs: options.nowMs ?? 0,
  });
  return { frame, builder };
}

interface MeshRow {
  id: MeshId;
  x: number;
  y: number;
  /** World radius of the drawn model: the farthest solid point from its centre. */
  radius: number;
  angle: number;
  identity: [number, number, number];
  flash: number;
  alpha: number;
}

export function meshRows(frame: SceneFrame): MeshRow[] {
  const entries = Object.values(meshAtlas().entries);
  const rows: MeshRow[] = [];
  for (let i = 0; i < frame.meshCount; i++) {
    const o = i * MESH_ROW;
    const d = frame.meshes;
    const entry = entries.find((candidate) => candidate.base === d[o + 4]);
    if (!entry) {
      throw new Error(`Mesh row ${i} names no atlas entry`);
    }
    rows.push({
      id: entry.id,
      x: d[o] as number,
      y: d[o + 1] as number,
      radius: (d[o + 2] as number) * entry.extent,
      angle: d[o + 3] as number,
      identity: [d[o + 8] as number, d[o + 9] as number, d[o + 10] as number],
      flash: d[o + 13] as number,
      alpha: d[o + 15] as number,
    });
  }
  return rows;
}

interface RockRow {
  x: number;
  y: number;
  size: number;
  angle: number;
  vertices: number;
  seed: number;
  identity: [number, number, number];
  gloss: number;
  albedo: number;
  glow: number;
  mineral: number;
  damage: number;
  flash: number;
  hitX: number;
  hitY: number;
  squash: number;
  offsets: number[];
}

export function rockRows(frame: SceneFrame): RockRow[] {
  const rows: RockRow[] = [];
  for (let i = 0; i < frame.rockCount; i++) {
    const o = i * ROCK_ROW;
    const d = frame.rocks;
    const vertices = d[o + 4] as number;
    rows.push({
      x: d[o] as number,
      y: d[o + 1] as number,
      size: d[o + 2] as number,
      angle: d[o + 3] as number,
      vertices,
      seed: d[o + 5] as number,
      identity: [d[o + 8] as number, d[o + 9] as number, d[o + 10] as number],
      gloss: d[o + 11] as number,
      albedo: d[o + 12] as number,
      glow: d[o + 13] as number,
      mineral: d[o + 15] as number,
      damage: d[o + 16] as number,
      flash: d[o + 6] as number,
      hitX: d[o + 17] as number,
      hitY: d[o + 18] as number,
      squash: d[o + 19] as number,
      offsets: Array.from(d.subarray(o + ROCK_OFFSETS, o + ROCK_OFFSETS + vertices)),
    });
  }
  return rows;
}

export interface LineRow {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  halfWidth: number;
  color: [number, number, number];
  alpha: number;
}

export function lineRows(frame: SceneFrame, layer: 'floor' | 'air'): LineRow[] {
  const data = layer === 'floor' ? frame.floorLines : frame.lines;
  const count = layer === 'floor' ? frame.floorLineCount : frame.lineCount;
  const rows: LineRow[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * LINE_ROW;
    rows.push({
      ax: data[o] as number,
      ay: data[o + 1] as number,
      bx: data[o + 2] as number,
      by: data[o + 3] as number,
      halfWidth: data[o + 4] as number,
      color: [data[o + 6] as number, data[o + 7] as number, data[o + 8] as number],
      alpha: data[o + 9] as number,
    });
  }
  return rows;
}

export interface ParticleRow {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t0: number;
  life: number;
  color: [number, number, number];
  kind: number;
  drag: number;
}

/** Live particle rows between the ring's tail and head. */
export function particleRows(frame: SceneFrame): ParticleRow[] {
  const ring = frame.particles;
  const rows: ParticleRow[] = [];
  for (let i = ring.tail; i !== ring.head; i = (i + 1) % ring.capacity) {
    const o = i * PARTICLE_FLOATS;
    const d = ring.data;
    rows.push({
      x: d[o] as number,
      y: d[o + 1] as number,
      vx: d[o + 2] as number,
      vy: d[o + 3] as number,
      t0: d[o + 4] as number,
      life: d[o + 5] as number,
      color: [d[o + 8] as number, d[o + 9] as number, d[o + 10] as number],
      kind: d[o + 12] as number,
      drag: d[o + 13] as number,
    });
  }
  return rows;
}

/** Furnaces, conduits and foundations alone, emitted into a frame centred on `center`. */
export function buildFurnaceScene(
  center: { x: number; y: number },
  options: {
    nowMs?: number;
    emit?: number;
    width?: number;
    height?: number;
    random?: () => number;
  } = {}
): SceneFrame {
  const frame = new SceneFrame({
    meshes: 256,
    rocks: 16,
    floorLines: 8192,
    lines: 16,
    particles: 2000,
  });
  const nowMs = options.nowMs ?? 0;
  frame.begin(
    {
      centerX: center.x,
      centerY: center.y,
      zoom: 1,
      width: options.width ?? 800,
      height: options.height ?? 600,
    },
    nowMs / 1000
  );
  emitFurnaces(frame, nowMs, options.emit ?? 0, options.random ?? (() => 0.5));
  return frame;
}

/** Whether two linear colours match within float rounding. */
export function sameColor(a: readonly number[], b: readonly number[]): boolean {
  return (
    a.length === b.length && a.every((value, index) => Math.abs(value - (b[index] ?? 0)) < 1e-5)
  );
}
