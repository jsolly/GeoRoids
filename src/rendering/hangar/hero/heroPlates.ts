/**
 * What a hull plate is made of, close up. The model carries a machine's masses and its joints;
 * this cuts each plate it marks (`plated` in scripts/models/hero/kit.py) into the sheets it was
 * riveted together from, and fits them out: seams of three weights, some of them jogged, sheets
 * standing proud of the one beside, rows of fasteners, doors with hinges and latches, vents,
 * and patches of small equipment. All of it is height, given back as a lean of the surface, so
 * the bay's own lamps draw it and it turns with the ship; only what lies in shadow is darkened.
 *
 * Every sheet has a tone, a tint and a gloss of its own, and what runs off it goes aft: grime
 * behind seams and vents. Many sheets are left quiet, so the eye can rest.
 *
 * Nothing here is triangles: play's hull, baked from the same model, keeps its calm planes, and a
 * picture too small to hold a detail fades it out.
 *
 * `plated` and `HERO_PLATES_GLSL` are the same expression.
 */

import { glslFloat } from '../../scene/shading';
import { hash3, smooth } from './heroNoise';

const PLATES = {
  /** A sheet is cut again while its longer side is at least twice this. */
  least: 0.056,
  /** The sheets melt into their plate between these two pixel sizes. */
  nearPixel: 0.0042,
  farPixel: 0.011,
  /** Half a seam's width, and how much of it is left at each cut: a plate's first cut is its joint. */
  seamHalf: 0.00085,
  weights: [1, 0.72, 0.5, 0.42],
  /** How dark a joint lies; a finer seam is a crease, not a line. */
  seamDark: 0.66,
  /** The dark at the foot of what is fitted, in the ring round a fastener, and down a socket. */
  footDark: 0.34,
  ringDark: 0.3,
  socketDark: 0.7,
  /** How much of a fastener's head is rubbed bare. */
  rubbed: 0.6,
  /** A sheet's rim rolls over within this far of its seam where it stands proud, leaning this much. */
  rim: 0.0024,
  rimLean: 0.62,
  /** The shade a proud sheet drops on the lower one. */
  dropReach: 0.0052,
  dropDark: 0.24,
  /** This share of the sheets has been replaced, and stands this far off the rest in tone. */
  replaced: 0.11,
  replacedTone: 0.85,
  /** Seams that step aside do it by this much. */
  jog: 0.0135,
  jogShare: 0.42,
  /** Fasteners: how far in from the seam, how far apart, their size, and the share of seams with a row. */
  rivetIn: 0.0062,
  rivetPitch: 0.0106,
  rivet: 0.00125,
  rivetLean: 0.95,
  rivetShare: 0.46,
  /** The share of sheets with a door, and past it with vents, and past that with equipment. */
  door: 0.27,
  vents: 0.4,
  gear: 0.64,
  /** One cell of an equipment patch. */
  cell: 0.0135,
  /** Grime runs this far aft of a seam or a vent. */
  run: 0.045,
} as const;

/** What a point's place on its plate comes to. */
export interface Plated {
  /** -0.5..0.5 of the sheet's own tone, tint and gloss. */
  tone: number;
  tint: number;
  gloss: number;
  /** 0..1 how deep in shadow the point lies: a seam, a rivet's rim, a slot. */
  dark: number;
  /** How far the surface leans along and across the plate. */
  leanX: number;
  leanY: number;
  /** Distance to the nearest seam, and to the rim of the nearest thing fitted. */
  seam: number;
  rim: number;
  /** 0..1 grime carried aft. */
  grime: number;
  /** 0..1 bare metal: a fastener's head, a latch. */
  bare: number;
  /** 1 close up, 0 where the sheets have melted into their plate. */
  near: number;
}

const out: Plated = {
  tone: 0,
  tint: 0,
  gloss: 0,
  dark: 0,
  leanX: 0,
  leanY: 0,
  seam: 1,
  rim: 1,
  grime: 0,
  bare: 0,
  near: 0,
};

/** How much of a pixel a line `half` wide on either side covers, `off` from its middle. */
function inked(off: number, half: number, pixel: number): number {
  return (
    (1 - smooth(half - pixel * 0.6, half + pixel * 1.05, Math.abs(off))) *
    Math.min(1, (half * 2.5) / (half + pixel * 1.05))
  );
}

/** How far (x, y) lies outside a box of these half sizes with corners of `round`; inside is below 0. */
function outside(x: number, y: number, halfX: number, halfY: number, round: number): number {
  const dx = Math.abs(x) - halfX + round;
  const dy = Math.abs(y) - halfY + round;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - round;
}

/** A form `width` across leans less the more of it one pixel holds. */
function held(width: number, pixel: number): number {
  return Math.min(1, (width * 0.9) / Math.max(1e-6, pixel)) ** 2;
}

/**
 * How much of a place's measure along `run` one pixel spans on a surface facing `n`, seen from
 * `sight` with `pixel` to the unit: more where the plate is seen aslant that way. A seam is as thin
 * as it looks, so it fades there and never breaks into dashes.
 */
export function footprint(
  pixel: number,
  run: readonly [number, number, number],
  n: readonly [number, number, number],
  sight: readonly [number, number, number]
): number {
  const facing = Math.max(0.12, n[0] * sight[0] + n[1] * sight[1] + n[2] * sight[2]);
  const aslant = (run[0] * sight[0] + run[1] * sight[1] + run[2] * sight[2]) / facing;
  return pixel * Math.sqrt(1 + aslant * aslant);
}

/**
 * Stand a box proud of the sheet (`lift` 1) or sink it in (-1): its rim leans, and its foot is dark.
 * `foldX` and `foldY` are -1 where the place was mirrored to draw one form twice.
 */
function raised(
  x: number,
  y: number,
  halfX: number,
  halfY: number,
  round: number,
  roll: number,
  lift: number,
  pixelX: number,
  pixelY: number,
  foldX = 1,
  foldY = 1
): number {
  const off = outside(x, y, halfX, halfY, round);
  const dx = Math.abs(x) - halfX;
  const dy = Math.abs(y) - halfY;
  const pixel = dx > dy ? pixelX : pixelY;
  const over = off + roll;
  if (over > 0 && off < 0) {
    const lean = lift * PLATES.rimLean * (over / roll) * held(roll, pixel);
    if (dx > dy) {
      out.leanX += Math.sign(x) * lean * foldX;
    } else {
      out.leanY += Math.sign(y) * lean * foldY;
    }
  }
  out.rim = Math.min(out.rim, Math.abs(off));
  out.dark = Math.max(out.dark, inked(off, 0.0005, pixel) * PLATES.footDark);
  return off;
}

/** One fastener with its middle (x, y) away: a domed head in a dark countersink. */
function fastener(x: number, y: number, radius: number, pixel: number, foldX = 1, foldY = 1): void {
  const off = Math.hypot(x, y);
  if (off < radius) {
    const lean = (PLATES.rivetLean * held(radius, pixel)) / radius;
    out.leanX += x * lean * foldX;
    out.leanY += y * lean * foldY;
  }
  out.bare = Math.max(out.bare, inked(off, radius * 0.7, pixel) * PLATES.rubbed);
  out.dark = Math.max(out.dark, inked(off - radius * 1.12, radius * 0.3, pixel) * PLATES.ringDark);
}

/**
 * Cut the plate of `length` by `width` a point lies on (`along`, `across`) into sheets. `aftX` and
 * `aftY` say how far a step along and across the plate goes aft; `worn` how hard the piece is used;
 * `pixelX` and `pixelY` how much of it one pixel spans each way (`footprint`).
 */
export function plated(
  along: number,
  across: number,
  length: number,
  width: number,
  aftX: number,
  aftY: number,
  worn: number,
  pixel: number,
  pixelX: number,
  pixelY: number
): Plated {
  const P = PLATES;
  Object.assign(out, { tone: 0, tint: 0, gloss: 0, dark: 0, leanX: 0, leanY: 0 });
  Object.assign(out, { seam: 1, rim: 1, grime: 0, bare: 0, near: 0 });
  if (length <= 0 || pixel >= P.farPixel) {
    return out;
  }
  out.near = 1 - smooth(P.nearPixel, P.farPixel, pixel);
  const plateX = Math.floor(length * 400 + 0.5);
  const plateY = Math.floor(width * 400 + 0.5);
  const at = [along, across] as const;
  const low: [number, number] = [0, 0];
  const high: [number, number] = [length, width];
  let id = 1;
  let beside = 1;
  let way: 0 | 1 = 0;
  let weight: number = P.weights[0];
  let pick = 0;
  for (let level = 0; level < 4; level++) {
    const [w, h] = [high[0] - low[0], high[1] - low[1]];
    const axis = w > h * 1.25 ? 0 : 1;
    const other = axis === 0 ? 1 : 0;
    const size = axis === 0 ? w : h;
    const beam = axis === 0 ? h : w;
    if (size < P.least * 2 || (level > 1 && hash3(plateX + id * 7, plateY, level) < level * 0.16)) {
      break;
    }
    let cut = low[axis] + size * (0.32 + 0.36 * hash3(plateX, plateY + id * 13, level + 40));
    const odd = hash3(plateX + id * 5, plateY, level + 60);
    let slant = 1;
    if (odd < P.jogShare && beam > P.jog * 4) {
      // The seam steps aside on a slant, part way across.
      const from = low[other] + beam * (0.3 + odd * 0.7);
      const climb = Math.min(1, Math.max(0, (at[other] - from) / P.jog));
      slant = climb > 0 && climb < 1 ? Math.SQRT1_2 : 1;
      cut += P.jog * climb * (hash3(plateX, id, level + 61) < 0.5 ? -1 : 1);
    }
    const off = (at[axis] - cut) * slant;
    if (Math.abs(off) < Math.abs(beside)) {
      beside = off;
      way = axis;
      weight = P.weights[level as 0 | 1 | 2 | 3];
      pick = hash3(plateX + id, plateY + level, 62);
    }
    if (off > 0) {
      low[axis] = cut;
      id = id * 2 + 1;
    } else {
      high[axis] = cut;
      id *= 2;
    }
  }
  out.seam = Math.abs(beside);
  out.tone = hash3(plateX + id, plateY, 77) - 0.5;
  out.gloss = hash3(plateX, plateY + id, 78) - 0.5;
  out.tint = hash3(plateX + id, plateY + id, 83) - 0.5;
  if (hash3(plateY + id, plateX, 85) < P.replaced) {
    // A sheet off another ship, or fresh from the paint shop.
    out.tone = out.tone < 0 ? -P.replacedTone : P.replacedTone * 0.7;
  }
  const half = P.seamHalf * weight;
  const thin = way === 0 ? pixelX : pixelY;
  const wide = Math.max(pixelX, pixelY);
  out.dark = inked(beside, half, thin) * P.seamDark * weight;
  // One sheet of the two stands proud: its rim rolls over, and the lower one lies in its shade.
  const proud = pick < 0.5 ? -beside : beside;
  const lean = (amount: number) => {
    if (way === 0) {
      out.leanX += amount;
    } else {
      out.leanY += amount;
    }
  };
  const down = pick < 0.5 ? 1 : -1;
  if (proud > 0 && proud < P.rim) {
    lean(down * P.rimLean * weight * (1 - proud / P.rim) * held(P.rim, thin));
  } else if (proud <= 0) {
    out.dark = Math.max(out.dark, P.dropDark * weight * (1 - smooth(0, P.dropReach, -proud)));
  }
  const aft = way === 0 ? aftX : aftY;
  const cross = way === 0 ? across : along;
  const behind = beside * Math.sign(aft);
  if (behind > 0 && Math.abs(aft) > 0.5) {
    out.grime = Math.exp(-behind / P.run) * weight * smooth(0.35, 0.95, pick * 1.3);
  }
  if ((pick * 7) % 1 < P.rivetShare + worn * 0.35 && weight > 0.45) {
    const row = (Math.floor(cross / P.rivetPitch) + 0.5) * P.rivetPitch;
    const [u, v] = [Math.sign(beside) * (Math.abs(beside) - P.rivetIn), cross - row];
    fastener(way === 0 ? u : v, way === 0 ? v : u, P.rivet, wide);
  }
  const halfX = (high[0] - low[0]) / 2;
  const halfY = (high[1] - low[1]) / 2;
  const x = along - low[0] - halfX;
  const y = across - low[1] - halfY;
  const narrow = Math.min(halfX, halfY);
  const fitted = hash3(plateX + id * 3, plateY + id, 79);
  const [slideX, slideY] = [hash3(plateX, id, 80) - 0.5, hash3(plateY, id, 81) - 0.5];
  if (narrow > 0.024 && fitted < P.door) {
    const doorX = Math.min(halfX * 0.55, 0.036);
    const doorY = Math.min(halfY * 0.52, 0.024);
    const u = x - (halfX - doorX - 0.01) * slideX * 1.2;
    const v = y - (halfY - doorY - 0.01) * slideY * 1.2;
    const rim = raised(
      u,
      v,
      doorX,
      doorY,
      0.005,
      0.0016,
      fitted < P.door * 0.5 ? 1 : -1,
      pixelX,
      pixelY
    );
    if (rim < 0) {
      out.tone = hash3(plateX + id, plateY, 82) - 0.5;
      out.tint = -out.tint;
      // Two quarter-turn latches down one side, a slot in each, and a hinge's barrels down the other.
      const [foldX, foldY] = [slideX < 0 ? -1 : 1, Math.sign(v)];
      const side = u * foldX;
      if (side > 0) {
        const [a, b] = [side - doorX + 0.0052, Math.abs(v) - doorY * 0.55];
        fastener(a, b, 0.0021, wide, foldX, foldY);
      } else {
        const [a, b] = [side + doorX - 0.0032, Math.abs(v) - doorY * 0.5];
        raised(a, b, 0.0013, 0.0042, 0.0012, 0.0011, 1, pixelX, pixelY, foldX, foldY);
      }
    }
  } else if (narrow > 0.02 && fitted < P.vents) {
    const pitch = 0.0068;
    const u = x + halfX * 0.3 * Math.sign(slideX);
    const reach = Math.min(0.0125, halfY * 0.55);
    const row = Math.min(2, Math.max(-2, Math.round(u / pitch)));
    const slot = outside(u - row * pitch, y, 0.00165, reach, 0.00165);
    out.dark = Math.max(out.dark, (1 - smooth(-pixelX * 0.5, pixelX * 0.7, slot)) * 1.25);
    out.rim = Math.min(out.rim, Math.max(0, slot));
    if (slot > 0 && slot < 0.0012) {
      out.leanX -= Math.sign(u - row * pitch) * 0.4 * held(0.0012, pixelX);
    }
    const past = u * Math.sign(aftX) - pitch * 2.4;
    if (past > 0 && Math.abs(aftX) > 0.5) {
      out.grime = Math.max(
        out.grime,
        Math.exp(-past / P.run) * (1 - smooth(reach * 0.7, reach * 1.25, Math.abs(y)))
      );
    }
  } else if (narrow > 0.018 && fitted < P.gear) {
    // Small equipment gathers in one corner of the sheet: covers, ports and a pair of slots.
    const [cornerX, cornerY] = [slideX < 0 ? -1 : 1, slideY < 0 ? -1 : 1];
    const cells = [
      Math.min(4, Math.floor((halfX * 1.1) / P.cell)),
      Math.min(2, Math.floor((halfY * 1.1) / P.cell)),
    ] as const;
    const u = halfX - 0.0085 - x * cornerX;
    const v = halfY - 0.0085 - y * cornerY;
    const [i, j] = [Math.floor(u / P.cell), Math.floor(v / P.cell)];
    if (i >= 0 && j >= 0 && i < cells[0] && j < cells[1]) {
      const a = (u - (i + 0.5) * P.cell) * -cornerX;
      const b = (v - (j + 0.5) * P.cell) * -cornerY;
      const kind = hash3(plateX + id * 11 + i, plateY + j, 84);
      if (kind < 0.34) {
        const rim = raised(a, b, 0.0054, 0.0046, 0.0012, 0.0013, 1, pixelX, pixelY);
        if (rim < 0) {
          out.tone = kind * 2.9 - 0.5;
          fastener(
            Math.abs(a) - 0.0036,
            Math.abs(b) - 0.0028,
            0.0008,
            wide,
            Math.sign(a),
            Math.sign(b)
          );
        }
      } else if (kind < 0.52) {
        const off = raised(a, b, 0.0036, 0.0036, 0.0036, 0.0012, -1, pixelX, pixelY);
        out.dark = Math.max(out.dark, inked(off + 0.0036, 0.0016, wide) * P.socketDark);
      } else if (kind < 0.68) {
        const slot = outside(a, Math.abs(b) - 0.0021, 0.0046, 0.0009, 0.0009);
        out.dark = Math.max(out.dark, 1 - smooth(-pixelY * 0.5, pixelY * 0.7, slot));
        out.rim = Math.min(out.rim, Math.max(0, slot));
      }
    }
  }
  out.dark = Math.min(1, out.dark);
  return out;
}

const g = glslFloat;
const P = PLATES;

/** GLSL twin of `plated`; needs `HERO_NOISE_GLSL` before it. */
export const HERO_PLATES_GLSL = `
struct Plated { float tone; float tint; float gloss; float dark; vec2 lean; float seam; float rim; float grime; float bare; float near; };
float inked(float off, float half_, float pixel) {
  return (1.0 - smoothstep(half_ - pixel * 0.6, half_ + pixel * 1.05, abs(off))) * min(1.0, half_ * 2.5 / (half_ + pixel * 1.05));
}
float outside(vec2 at, vec2 half_, float round_) {
  vec2 d = abs(at) - half_ + round_;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - round_;
}
float held(float width, float pixel) {
  float share = min(1.0, width * 0.9 / max(1e-6, pixel));
  return share * share;
}
float footprint(float pixel, vec3 run, vec3 n, vec3 sight) {
  float aslant = dot(run, sight) / max(0.12, dot(n, sight));
  return pixel * sqrt(1.0 + aslant * aslant);
}
float raised(inout Plated made, vec2 at, vec2 half_, float round_, float roll, float lift, vec2 span, vec2 fold) {
  float off = outside(at, half_, round_);
  vec2 d = abs(at) - half_;
  float pixel = d.x > d.y ? span.x : span.y;
  float over = off + roll;
  if (over > 0.0 && off < 0.0) {
    float lean = lift * ${g(P.rimLean)} * (over / roll) * held(roll, pixel);
    made.lean += fold * (d.x > d.y ? vec2(sign(at.x) * lean, 0.0) : vec2(0.0, sign(at.y) * lean));
  }
  made.rim = min(made.rim, abs(off));
  made.dark = max(made.dark, inked(off, 0.0005, pixel) * ${g(P.footDark)});
  return off;
}
void fastener(inout Plated made, vec2 at, float radius, float pixel, vec2 fold) {
  float off = length(at);
  if (off < radius) {
    made.lean += fold * at * ${g(P.rivetLean)} * held(radius, pixel) / radius;
  }
  made.bare = max(made.bare, inked(off, radius * 0.7, pixel) * ${g(P.rubbed)});
  made.dark = max(made.dark, inked(off - radius * 1.12, radius * 0.3, pixel) * ${g(P.ringDark)});
}
/** at: along and across the plate; plate: its length and width, and how worn it is; aft: how far a step each way goes aft; span: how much of the plate one pixel covers each way. */
Plated plated(vec2 at, vec3 plate_, vec2 aft, float pixel, vec2 span) {
  Plated made = Plated(0.0, 0.0, 0.0, 0.0, vec2(0.0), 1.0, 1.0, 0.0, 0.0, 0.0);
  if (plate_.x <= 0.0 || pixel >= ${g(P.farPixel)}) {
    return made;
  }
  made.near = 1.0 - smoothstep(${g(P.nearPixel)}, ${g(P.farPixel)}, pixel);
  const float WEIGHTS[4] = float[4](${P.weights.map(g).join(', ')});
  ivec2 plate = ivec2(floor(plate_.xy * 400.0 + 0.5));
  vec2 low = vec2(0.0);
  vec2 high = plate_.xy;
  int id = 1;
  float beside = 1.0;
  int way = 0;
  float weight = WEIGHTS[0];
  float pick = 0.0;
  for (int level = 0; level < 4; level++) {
    vec2 room = high - low;
    int axis = room.x > room.y * 1.25 ? 0 : 1;
    int other = 1 - axis;
    if (room[axis] < ${g(P.least * 2)}
        || (level > 1 && hash3(ivec3(plate.x + id * 7, plate.y, level)) < float(level) * 0.16)) {
      break;
    }
    float cut = low[axis] + room[axis] * (0.32 + 0.36 * hash3(ivec3(plate.x, plate.y + id * 13, level + 40)));
    float odd = hash3(ivec3(plate.x + id * 5, plate.y, level + 60));
    float slant = 1.0;
    if (odd < ${g(P.jogShare)} && room[other] > ${g(P.jog * 4)}) {
      float from = low[other] + room[other] * (0.3 + odd * 0.7);
      float climb = clamp((at[other] - from) / ${g(P.jog)}, 0.0, 1.0);
      slant = climb > 0.0 && climb < 1.0 ? ${g(Math.SQRT1_2)} : 1.0;
      cut += ${g(P.jog)} * climb * (hash3(ivec3(plate.x, id, level + 61)) < 0.5 ? -1.0 : 1.0);
    }
    float off = (at[axis] - cut) * slant;
    if (abs(off) < abs(beside)) {
      beside = off;
      way = axis;
      weight = WEIGHTS[level];
      pick = hash3(ivec3(plate.x + id, plate.y + level, 62));
    }
    if (off > 0.0) {
      low[axis] = cut;
      id = id * 2 + 1;
    } else {
      high[axis] = cut;
      id *= 2;
    }
  }
  made.seam = abs(beside);
  made.tone = hash3(ivec3(plate.x + id, plate.y, 77)) - 0.5;
  made.gloss = hash3(ivec3(plate.x, plate.y + id, 78)) - 0.5;
  made.tint = hash3(ivec3(plate.x + id, plate.y + id, 83)) - 0.5;
  if (hash3(ivec3(plate.y + id, plate.x, 85)) < ${g(P.replaced)}) {
    made.tone = made.tone < 0.0 ? ${g(-P.replacedTone)} : ${g(P.replacedTone * 0.7)};
  }
  float thin = span[way];
  float wide = max(span.x, span.y);
  made.dark = inked(beside, ${g(P.seamHalf)} * weight, thin) * ${g(P.seamDark)} * weight;
  float proud = pick < 0.5 ? -beside : beside;
  vec2 wayward = way == 0 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  if (proud > 0.0 && proud < ${g(P.rim)}) {
    made.lean += wayward * (pick < 0.5 ? 1.0 : -1.0) * ${g(P.rimLean)} * weight * (1.0 - proud / ${g(P.rim)}) * held(${g(P.rim)}, thin);
  } else if (proud <= 0.0) {
    made.dark = max(made.dark, ${g(P.dropDark)} * weight * (1.0 - smoothstep(0.0, ${g(P.dropReach)}, -proud)));
  }
  float rearward = dot(aft, wayward);
  float cross_ = at[1 - way];
  float behind = beside * sign(rearward);
  if (behind > 0.0 && abs(rearward) > 0.5) {
    made.grime = exp(-behind / ${g(P.run)}) * weight * smoothstep(0.35, 0.95, pick * 1.3);
  }
  if (fract(pick * 7.0) < ${g(P.rivetShare)} + plate_.z * 0.35 && weight > 0.45) {
    float row = (floor(cross_ / ${g(P.rivetPitch)}) + 0.5) * ${g(P.rivetPitch)};
    vec2 from = vec2(sign(beside) * (abs(beside) - ${g(P.rivetIn)}), cross_ - row);
    fastener(made, way == 0 ? from : from.yx, ${g(P.rivet)}, wide, vec2(1.0));
  }
  vec2 half_ = (high - low) * 0.5;
  vec2 from = at - low - half_;
  float narrow = min(half_.x, half_.y);
  float fitted = hash3(ivec3(plate.x + id * 3, plate.y + id, 79));
  vec2 slide = vec2(hash3(ivec3(plate.x, id, 80)), hash3(ivec3(plate.y, id, 81))) - 0.5;
  if (narrow > 0.024 && fitted < ${g(P.door)}) {
    vec2 door = min(half_ * vec2(0.55, 0.52), vec2(0.036, 0.024));
    vec2 q = from - (half_ - door - 0.01) * slide * 1.2;
    float rim = raised(made, q, door, 0.005, 0.0016, fitted < ${g(P.door * 0.5)} ? 1.0 : -1.0, span, vec2(1.0));
    if (rim < 0.0) {
      made.tone = hash3(ivec3(plate.x + id, plate.y, 82)) - 0.5;
      made.tint = -made.tint;
      vec2 fold = vec2(slide.x < 0.0 ? -1.0 : 1.0, sign(q.y));
      float side = q.x * fold.x;
      if (side > 0.0) {
        fastener(made, vec2(side - door.x + 0.0052, abs(q.y) - door.y * 0.55), 0.0021, wide, fold);
      } else {
        raised(made, vec2(side + door.x - 0.0032, abs(q.y) - door.y * 0.5), vec2(0.0013, 0.0042), 0.0012, 0.0011, 1.0, span, fold);
      }
    }
  } else if (narrow > 0.02 && fitted < ${g(P.vents)}) {
    const float pitch = 0.0068;
    float u = from.x + half_.x * 0.3 * sign(slide.x);
    float reach = min(0.0125, half_.y * 0.55);
    float row = clamp(floor(u / pitch + 0.5), -2.0, 2.0);
    float slot = outside(vec2(u - row * pitch, from.y), vec2(0.00165, reach), 0.00165);
    made.dark = max(made.dark, (1.0 - smoothstep(-span.x * 0.5, span.x * 0.7, slot)) * 1.25);
    made.rim = min(made.rim, max(0.0, slot));
    if (slot > 0.0 && slot < 0.0012) {
      made.lean.x -= sign(u - row * pitch) * 0.4 * held(0.0012, span.x);
    }
    float past = u * sign(aft.x) - pitch * 2.4;
    if (past > 0.0 && abs(aft.x) > 0.5) {
      made.grime = max(made.grime, exp(-past / ${g(P.run)}) * (1.0 - smoothstep(reach * 0.7, reach * 1.25, abs(from.y))));
    }
  } else if (narrow > 0.018 && fitted < ${g(P.gear)}) {
    vec2 corner = vec2(slide.x < 0.0 ? -1.0 : 1.0, slide.y < 0.0 ? -1.0 : 1.0);
    vec2 cells = min(vec2(4.0, 2.0), floor(half_ * 1.1 / ${g(P.cell)}));
    vec2 q = half_ - 0.0085 - from * corner;
    vec2 cell = floor(q / ${g(P.cell)});
    if (q.x >= 0.0 && q.y >= 0.0 && cell.x < cells.x && cell.y < cells.y) {
      vec2 a = (q - (cell + 0.5) * ${g(P.cell)}) * -corner;
      float kind = hash3(ivec3(plate.x + id * 11 + int(cell.x), plate.y + int(cell.y), 84));
      if (kind < 0.34) {
        float rim = raised(made, a, vec2(0.0054, 0.0046), 0.0012, 0.0013, 1.0, span, vec2(1.0));
        if (rim < 0.0) {
          made.tone = kind * 2.9 - 0.5;
          fastener(made, abs(a) - vec2(0.0036, 0.0028), 0.0008, wide, sign(a));
        }
      } else if (kind < 0.52) {
        float off = raised(made, a, vec2(0.0036), 0.0036, 0.0012, -1.0, span, vec2(1.0));
        made.dark = max(made.dark, inked(off + 0.0036, 0.0016, wide) * ${g(P.socketDark)});
      } else if (kind < 0.68) {
        float slot = outside(vec2(a.x, abs(a.y) - 0.0021), vec2(0.0046, 0.0009), 0.0009);
        made.dark = max(made.dark, 1.0 - smoothstep(-span.y * 0.5, span.y * 0.7, slot));
        made.rim = min(made.rim, max(0.0, slot));
      }
    }
  }
  made.dark = min(1.0, made.dark);
  return made;
}`;
