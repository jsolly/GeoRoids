/**
 * Ship headlights: a soft cone of light each hull lays on the floor ahead of it,
 * under every rock and ship. A wreck in the beam throws a short, soft shadow
 * that widens and fades behind it: the beam's own light goes first, then some of
 * the floor's. `HEADLIGHT_GLSL` is the light per pixel in the WebGL2 shader; the
 * Canvas 2D twin paints `headlightAt` as a small picture.
 */

import { GLOWTOY } from '../../../shared/glowtoy';
import { glslFloat, glslVec3, type Rgb } from './shading';

export const HEADLIGHT = {
  /** Beams one frame carries, the local pilot's first. */
  capacity: 8,
  color: [0.65, 0.84, 0.92] as Rgb,
  /** Light at the beam's root for your ship and, dimmer, a teammate's. */
  own: 0.12,
  teammate: 0.06,
  range: GLOWTOY.headlightRange,
  /** Tangents of the angles off the axis between which the light falls away. */
  full: 0.1,
  edge: 0.47,
  /** Wrecks that can stand in one beam, nearest first. */
  wrecks: 3,
  wreckRadius: 15,
  /** How far behind a wreck its shadow has faded out. */
  shadowLength: 150,
  /** The floor right behind a wreck darkens by this much of the beam's light (0.12 takes two thirds). */
  shade: 5.6,
  /** Half the shadow's soft edge, in wreck radii, at the wreck and where it ends. */
  softNear: 0.45,
  softFar: 1.5,
} as const;

/** x, y, axis x, y | light, then each wreck's distance along and across the beam (along 0: none). */
export const HEADLIGHT_ROW = 12;
const WRECKS_AT = 5;

/** Half the width of the square of floor a beam can light. */
export const HEADLIGHT_HALF_WIDTH = HEADLIGHT.range * HEADLIGHT.edge;

function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Write the beam of a ship at (x, y) heading `angle` into row `slot`, with the wrecks standing in it. */
export function writeHeadlight(
  rows: Float32Array,
  slot: number,
  ship: Readonly<{ x: number; y: number; angle: number; light: number }>,
  wrecks: readonly Readonly<{ x: number; y: number }>[]
): void {
  const o = slot * HEADLIGHT_ROW;
  const ax = Math.cos(ship.angle);
  const ay = -Math.sin(ship.angle);
  rows.fill(0, o, o + HEADLIGHT_ROW);
  rows[o] = ship.x;
  rows[o + 1] = ship.y;
  rows[o + 2] = ax;
  rows[o + 3] = ay;
  rows[o + 4] = ship.light;
  let count = 0;
  for (const wreck of wrecks) {
    const dx = wreck.x - ship.x;
    const dy = wreck.y - ship.y;
    let along = dx * ax + dy * ay;
    let across = dy * ax - dx * ay;
    const reach = along * HEADLIGHT.edge + HEADLIGHT.wreckRadius;
    if (along < HEADLIGHT.wreckRadius || along > HEADLIGHT.range || Math.abs(across) > reach) {
      continue;
    }
    // Keep the nearest, in order.
    for (let i = 0; i < HEADLIGHT.wrecks; i++) {
      const at = o + WRECKS_AT + i * 2;
      const held = i < count ? (rows[at] as number) : Number.POSITIVE_INFINITY;
      if (along < held) {
        const heldAcross = rows[at + 1] as number;
        rows[at] = along;
        rows[at + 1] = across;
        if (i >= count) {
          count += 1;
          break;
        }
        along = held;
        across = heldAcross;
      }
    }
  }
}

/**
 * The beam in row `slot` at a point `along` its axis and `across` it, in world units: the light it
 * adds to the floor, and how much of the floor's own light the wrecks in it take away.
 */
export function headlightAt(
  rows: Float32Array,
  slot: number,
  along: number,
  across: number,
  out: { light: number; shade: number }
): void {
  const h = HEADLIGHT;
  out.light = 0;
  out.shade = 0;
  if (along <= 0 || along >= h.range) {
    return;
  }
  const o = slot * HEADLIGHT_ROW;
  let open = 1;
  for (let i = 0; i < h.wrecks; i++) {
    const wx = rows[o + WRECKS_AT + i * 2] as number;
    const wy = rows[o + WRECKS_AT + i * 2 + 1] as number;
    if (wx <= 0) {
      break;
    }
    const far = Math.hypot(wx, wy);
    const behind = ((along - wx) * wx + (across - wy) * wy) / far;
    const beside = Math.abs((along - wx) * wy - (across - wy) * wx) / far;
    const t = Math.min(1, Math.max(0, behind / h.shadowLength));
    const half = h.wreckRadius * (1 + Math.max(0, behind) / far);
    const soft = h.wreckRadius * (h.softNear + (h.softFar - h.softNear) * t);
    const covered = 1 - smooth(half - soft, half + soft, beside);
    const from = smooth(-h.wreckRadius, h.wreckRadius * 0.5, behind);
    open *= 1 - covered * from * (1 - t) * (1 - t);
  }
  const beam = (1 - along / h.range) * (1 - smooth(h.full, h.edge, Math.abs(across) / along));
  const strength = rows[o + 4] as number;
  out.light = strength * beam * open;
  out.shade = Math.min(1, strength * h.shade) * beam * (1 - open);
}

/** GLSL twin of `headlightAt`: xyz the light added, w the shade. */
export const HEADLIGHT_GLSL = `
float headlightOpen(vec2 p, vec2 wreck) {
  if (wreck.x <= 0.0) { return 1.0; }
  float far = length(wreck);
  vec2 past = p - wreck;
  float behind = dot(past, wreck) / far;
  float beside = abs(past.x * wreck.y - past.y * wreck.x) / far;
  float t = clamp(behind / ${glslFloat(HEADLIGHT.shadowLength)}, 0.0, 1.0);
  float width = ${glslFloat(HEADLIGHT.wreckRadius)} * (1.0 + max(0.0, behind) / far);
  float soft = ${glslFloat(HEADLIGHT.wreckRadius)} * mix(${glslFloat(HEADLIGHT.softNear)}, ${glslFloat(HEADLIGHT.softFar)}, t);
  float covered = 1.0 - smoothstep(width - soft, width + soft, beside);
  float from = smoothstep(${glslFloat(-HEADLIGHT.wreckRadius)}, ${glslFloat(HEADLIGHT.wreckRadius * 0.5)}, behind);
  return 1.0 - covered * from * (1.0 - t) * (1.0 - t);
}
vec4 headlight(vec2 p, float strength, vec2 a, vec2 b, vec2 c) {
  float along = max(p.x, 1e-3);
  float beam = max(0.0, 1.0 - along / ${glslFloat(HEADLIGHT.range)})
    * (1.0 - smoothstep(${glslFloat(HEADLIGHT.full)}, ${glslFloat(HEADLIGHT.edge)}, abs(p.y) / along));
  float open = headlightOpen(p, a) * headlightOpen(p, b) * headlightOpen(p, c);
  return beam * vec4(${glslVec3(HEADLIGHT.color)} * strength * open,
                     min(1.0, strength * ${glslFloat(HEADLIGHT.shade)}) * (1.0 - open));
}`;
