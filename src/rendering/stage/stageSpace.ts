/**
 * Where hero models stand in the menu stage. The stage's world has play's axes
 * (x east, y south, z up); hero models have their own (x fore, y to port, z up,
 * the deck at `STAGE_FLOOR_Z`). A `StagePlace` lays one on the other, so the
 * shared hero pass can light a ship on the title exactly as in the hangar.
 */

import { STAGE_FLOOR_Z } from '../hangar/hangarModel';
import type { HeroCamera } from '../hangar/hero/heroPass';
import type { KeyView } from '../hangar/hero/heroRaster';
import type { Vec3 } from '../hangar/hero/solid';
import { KEY_LIGHT } from '../scene/shading';
import type { StageView } from './stageCamera';

/** A hero space laid on the stage: its deck's middle, its scale, and its turn about the vertical. */
export interface StagePlace {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Stage units to one hull radius. */
  readonly scale: number;
  /** The camera azimuth its models were lit for: hero space's -y faces that camera. */
  readonly azimuth: number;
}

const at = (m: Float32Array, i: number) => m[i] as number;

/** The rotation (and mirror, as the stage is left-handed) from hero space to the stage, column-major. */
function axes({ azimuth }: StagePlace): Float32Array {
  const c = Math.cos(azimuth);
  const s = -Math.sin(azimuth);
  return Float32Array.of(c, s, 0, s, -c, 0, 0, 0, 1);
}

/** A stage point in `place`'s hero space. */
export function toHero(place: StagePlace, x: number, y: number, z: number): Vec3 {
  const r = axes(place);
  const [dx, dy, dz] = [x - place.x, y - place.y, z - place.z];
  return [
    (at(r, 0) * dx + at(r, 1) * dy) / place.scale,
    (at(r, 3) * dx + at(r, 4) * dy) / place.scale,
    dz / place.scale + STAGE_FLOOR_Z,
  ];
}

/** `place`'s hero space seen by the stage camera, lit in the stage's `light` frame. */
export function heroCamera(
  view: StageView,
  light: Float32Array,
  place: StagePlace,
  dpr: number
): HeroCamera {
  const r = axes(place);
  const s = place.scale;
  const model = Float32Array.of(
    at(r, 0) * s,
    at(r, 1) * s,
    0,
    0,
    at(r, 3) * s,
    at(r, 4) * s,
    0,
    0,
    0,
    0,
    s,
    0,
    place.x,
    place.y,
    place.z - STAGE_FLOOR_Z * s,
    1
  );
  const viewProjection = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += at(view.viewProjection, k * 4 + row) * at(model, column * 4 + k);
      }
      viewProjection[column * 4 + row] = sum;
    }
  }
  const toShade = new Float32Array(9);
  for (let column = 0; column < 3; column++) {
    for (let row = 0; row < 3; row++) {
      toShade[column * 3 + row] =
        at(light, row) * at(r, column * 3) +
        at(light, 3 + row) * at(r, column * 3 + 1) +
        at(light, 6 + row) * at(r, column * 3 + 2);
    }
  }
  return {
    viewProjection,
    toShade,
    eye: toHero(place, ...view.eye),
    perPixel: 1 / (view.focalPx * dpr * s),
    shake: [0, 0],
  };
}

/** `v`, a direction in `place`'s hero space, as a stage direction. */
export function stageward(place: Pick<StagePlace, 'azimuth'>, v: Vec3): Vec3 {
  const c = Math.cos(place.azimuth);
  const s = -Math.sin(place.azimuth);
  return [c * v[0] + s * v[1], s * v[0] - c * v[1], v[2]];
}

function unit(v: Vec3): Vec3 {
  const length = Math.max(1e-6, Math.hypot(...v));
  return [v[0] / length, v[1] / length, v[2] / length];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** `z` square to `toward`, and their cross product: the three rows of a frame. */
function square(toward: Vec3, z: Vec3): readonly [Vec3, Vec3, Vec3] {
  const along = toward[0] * z[0] + toward[1] * z[1] + toward[2] * z[2];
  const up = unit([z[0] - toward[0] * along, z[1] - toward[1] * along, z[2] - toward[2] * along]);
  return [toward, up, cross(toward, up)];
}

/**
 * Stage normals into shading axes with the key coming from `from`, a stage direction, for `share`
 * of the way there from play's own light (`view.lightFrame`, where it follows the camera).
 */
export function keyFrame(view: StageView, from: Vec3, share: number): Float32Array {
  const f = view.lightFrame;
  const [kx, ky, kz] = KEY_LIGHT;
  const own = [0, 1, 2].map(
    (axis) => at(f, axis * 3) * kx + at(f, axis * 3 + 1) * ky + at(f, axis * 3 + 2) * kz
  ) as unknown as Vec3;
  const toward = unit([
    own[0] + (from[0] - own[0]) * share,
    own[1] + (from[1] - own[1]) * share,
    own[2] + (from[2] - own[2]) * share,
  ]);
  const stage = square(toward, [at(f, 2), at(f, 5), at(f, 8)]);
  const shade = square([kx, ky, kz], [0, 0, 1]);
  const out = new Float32Array(9);
  for (const axis of [0, 1, 2] as const) {
    for (const row of [0, 1, 2] as const) {
      out[axis * 3 + row] =
        stage[0][axis] * shade[0][row] +
        stage[1][axis] * shade[1][row] +
        stage[2][axis] * shade[2][row];
    }
  }
  return out;
}

/** The key light's box over a model of `reach` hull radii centred on `centre`, in hero space. */
export function heroKey(toShade: Float32Array, centre: Vec3, reach: number): KeyView {
  const toward = [0, 1, 2].map(
    (c) =>
      at(toShade, c * 3) * KEY_LIGHT[0] +
      at(toShade, c * 3 + 1) * KEY_LIGHT[1] +
      at(toShade, c * 3 + 2) * KEY_LIGHT[2]
  ) as unknown as Vec3;
  return lightBox(toward, centre, reach);
}

/** The height, in hero space, a lamp's shadows are aimed at: low enough that they fall on the deck. */
const LAMP_AIM = -0.05;

/** The box a lamp at `from` casts the shadow of a model round `centre` through, in hero space. */
export function lampKey(from: Vec3, centre: Vec3, reach: number): KeyView {
  const away: Vec3 = [from[0] - centre[0], from[1] - centre[1], from[2] - LAMP_AIM];
  const far = Math.max(1e-6, Math.hypot(...away));
  return lightBox([away[0] / far, away[1] / far, away[2] / far], centre, reach);
}

function lightBox(toward: Vec3, centre: Vec3, reach: number): KeyView {
  const flat = Math.max(1e-6, Math.hypot(toward[0], toward[1]));
  const right: Vec3 = [-toward[1] / flat, toward[0] / flat, 0];
  const up: Vec3 = [-toward[2] * right[1], toward[2] * right[0], flat];
  return { toward, right, up, centre, reach };
}

/** How a hull stands on the stage: its middle, heading and lean, and its size. */
export interface HullPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** World heading of the nose, as play measures it: y runs south. */
  readonly heading: number;
  readonly roll: number;
  /** Nose up is positive. */
  readonly pitch: number;
  /** Stage units to one hull radius. */
  readonly scale: number;
}

/** `pose` as a model matrix in `place`'s hero space. */
export function heroModel(place: StagePlace, pose: HullPose): Float32Array {
  const yaw = -place.azimuth - pose.heading;
  const [ch, sh] = [Math.cos(yaw), Math.sin(yaw)];
  const [cr, sr] = [Math.cos(pose.roll), Math.sin(pose.roll)];
  const [cp, sp] = [Math.cos(pose.pitch), Math.sin(pose.pitch)];
  const s = pose.scale / place.scale;
  const m = new Float32Array(16);
  const columns = [
    [cp, 0, sp],
    [0, 1, 0],
    [-sp, 0, cp],
  ] as const;
  for (const [c, [x, y0, z0]] of columns.entries()) {
    const y = cr * y0 - sr * z0;
    const z = sr * y0 + cr * z0;
    m[c * 4] = (ch * x - sh * y) * s;
    m[c * 4 + 1] = (sh * x + ch * y) * s;
    m[c * 4 + 2] = z * s;
  }
  m.set(toHero(place, pose.x, pose.y, pose.z), 12);
  m[15] = 1;
  return m;
}

/** Hero space back into a posed model's own; `heroModel` only turns, moves and scales evenly. */
export function toModel(model: Float32Array): Float32Array {
  const size = at(model, 0) ** 2 + at(model, 1) ** 2 + at(model, 2) ** 2;
  const m = new Float32Array(16);
  for (let row = 0; row < 3; row++) {
    let moved = 0;
    for (let column = 0; column < 3; column++) {
      const value = at(model, row * 4 + column) / size;
      m[column * 4 + row] = value;
      moved -= value * at(model, 12 + column);
    }
    m[12 + row] = moved;
  }
  m[15] = 1;
  return m;
}

/** A point of a posed model back in the stage's world. */
export function toStage(place: StagePlace, model: Float32Array, p: Vec3): [number, number, number] {
  const h = [0, 1, 2].map(
    (row) =>
      at(model, row) * p[0] +
      at(model, 4 + row) * p[1] +
      at(model, 8 + row) * p[2] +
      at(model, 12 + row)
  ) as [number, number, number];
  const r = axes(place);
  const s = place.scale;
  return [
    place.x + (at(r, 0) * h[0] + at(r, 3) * h[1]) * s,
    place.y + (at(r, 1) * h[0] + at(r, 4) * h[1]) * s,
    place.z + (h[2] - STAGE_FLOOR_Z) * s,
  ];
}
