/**
 * Every rock body in use, turned to the way it faces this frame. A body is a
 * few convex blocks and the bites out of them (`rockBodies.ts`); seen from
 * above, each plane of it is a slope over the view's (x, y), so at every pixel
 * a block spans from the highest of the planes that face away to the lowest of
 * those that face the viewer, and the rock's surface is the highest block
 * there. Where no block spans anything there is no rock.
 *
 * The WebGL2 rock shader keeps each body as one texture row, turns its planes
 * itself and finds the height, the face and the distance to its edges at every
 * pixel (`ROCK_FORM_GLSL`). It walks only the planes its grid cell lists
 * (`rockCells.ts`).
 * The Canvas 2D twin and the title stage draw the same planes as polygons
 * (`rockFacets.ts`).
 */

import {
  BITE_HEADER,
  BLOCK_HEADER,
  cutRock,
  mirrorBody,
  PLANE_FLOATS,
  type RockBody,
  type RockCut,
  rockBody,
  shardBody,
  type Turn,
  turnAbout,
  turnBoth,
  turned,
  type Vec3,
  wedgeBody,
} from './rockBodies';
import {
  listsHold,
  ROCK_CELLS_GLSL,
  ROCK_FORM_TEXELS,
  ROCK_LIST,
  SEAM_REACH,
  writeCells,
} from './rockCells';
import { ROCK_MINERAL } from './rockMinerals';
import { glslFloat } from './shading';

/** A plane nearer edge-on than this counts as this steep. */
const STEEPEST = 0.004;
/** One nearer edge-on than this may be the outline even where it stands clear of the pixel. */
const STEEP = 0.12;
/** No point of any body lies this far from its centre: a block no listed plane ends, ends here. */
const BODY_REACH = 1.2;
/** Past this share of the turn a row's cells hold for they may be written again, a few a frame. */
const EARLY_TURN = 0.8;
const EARLY_LISTS = 2;
/** A rolling rock's cells are written for the pose this share of that turn ahead, so they hold for nearly twice as long. */
const LEAD = 0.9;
/** A pose this far (radians) from the last one written was no roll, and says nothing of where the rock turns next. */
const ROLL = 0.2;
/** Damage stages: chunks lost. */
const ROCK_WEAR_STAGES = [0.24, 0.48, 0.78] as const;

/** Chunks a rock has lost at 0..1 `damage`. */
export function rockWearStage(damage: number): number {
  return ROCK_WEAR_STAGES.filter((from) => damage >= from).length;
}

/** A body turned to face the viewer one way: slopes x, y and height at the centre per row. */
export interface RockForm {
  readonly body: RockBody;
  readonly turn: Readonly<Turn>;
  /** Three floats per row; a header's are unused. */
  readonly slopes: Float32Array;
  /** 1 for a plane that faces the viewer, 0 for one that faces away, 2 for a header. */
  readonly facing: Uint8Array;
}

export function posed(body: RockBody, turn: Readonly<Turn>): RockForm {
  const { rows, count } = body;
  const slopes = new Float32Array(count * 3);
  const facing = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * PLANE_FLOATS;
    const d = rows[o + 3] as number;
    if (d >= BLOCK_HEADER) {
      facing[i] = 2;
      continue;
    }
    const n = turned(turn, rows[o] as number, rows[o + 1] as number, rows[o + 2] as number);
    const front = n[2] > 0;
    const z = front ? Math.max(n[2], STEEPEST) : Math.min(n[2], -STEEPEST);
    slopes[i * 3] = -n[0] / z;
    slopes[i * 3 + 1] = -n[1] / z;
    slopes[i * 3 + 2] = d / z;
    facing[i] = front ? 1 : 0;
  }
  return { body, turn: [...turn] as Turn, slopes, facing };
}

/** The angle between two turns, radians. */
function angleBetween(a: Readonly<Turn>, b: Readonly<Turn>): number {
  const cos = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, cos));
}

/** Where a body that rolled from `before` to `now` is once it has rolled `angle` farther. */
function rolledOn(before: Readonly<Turn>, now: Readonly<Turn>, angle: number): Readonly<Turn> {
  const rolled = angleBetween(before, now);
  if (rolled < 1e-4 || rolled > ROLL) {
    return now;
  }
  const [x, y, z, w] = turnBoth(now, [-before[0], -before[1], -before[2], before[3]]);
  const way = Math.hypot(x, y, z) * (w < 0 ? -1 : 1);
  return turnBoth(turnAbout([x / way, y / way, z / way], angle), now);
}

/** What one block or bite spans at a point: from its highest far plane to its lowest near one. */
interface Span {
  header: number;
  top: number;
  low: number;
}

const spans: Span[] = Array.from({ length: 40 }, () => ({ header: 0, top: 0, low: 0 }));

/** Fill `spans` with every bite and block at view point (x, y); returns how many. */
function spanAt(form: RockForm, x: number, y: number) {
  const { slopes, facing, body } = form;
  let count = 0;
  let span = spans[0] as Span;
  for (let i = 0; i <= body.count; i++) {
    const side = i === body.count ? 2 : (facing[i] as number);
    if (side === 2) {
      if (i > 0) {
        count += 1;
      }
      span = spans[count] as Span;
      span.header = i;
      span.top = 1e6;
      span.low = -1e6;
      continue;
    }
    const h =
      (slopes[i * 3] as number) * x +
      (slopes[i * 3 + 1] as number) * y +
      (slopes[i * 3 + 2] as number);
    if (side === 1) {
      span.top = Math.min(span.top, h);
    } else {
      span.low = Math.max(span.low, h);
    }
  }
  return count;
}

function isBite(form: RockForm, span: Span): boolean {
  return (form.body.rows[span.header * PLANE_FLOATS + 3] as number) >= BITE_HEADER;
}

/** The surface at a view point; `inside` is false where there is no rock. */
interface RockSample {
  height: number;
  inside: boolean;
}

/** Height of the surface at view point (x, y): the TypeScript twin of `rockShape`. */
export function sampleRock(form: RockForm, x: number, y: number): RockSample {
  const count = spanAt(form, x, y);
  let height = Number.NEGATIVE_INFINITY;
  for (let k = 0; k < count; k++) {
    const span = spans[k] as Span;
    if (isBite(form, span)) {
      continue;
    }
    let top = span.top;
    for (let b = 0; b < k; b++) {
      const bite = spans[b] as Span;
      if (!isBite(form, bite)) {
        break;
      }
      if (top < bite.top && top > bite.low) {
        top = bite.low;
      }
    }
    if (top > span.low && top > height) {
      height = top;
    }
  }
  return { height, inside: height > Number.NEGATIVE_INFINITY };
}

/** Radius of a form's outline along the view direction (cos, sin): the farthest rock that way. */
function outlineRadius(form: RockForm, cos: number, sin: number) {
  let reach = 1;
  while (reach > 0.3 && !sampleRock(form, cos * reach, sin * reach).inside) {
    reach -= 0.02;
  }
  return reach;
}

/** Distinct shapes of broken piece per mineral: big wedges first, then splinters. */
export const ROCK_SHARD_VARIANTS = 10;
export const ROCK_WEDGE_VARIANTS = 4;
const FORM_SLOTS = 512;
/** Struck directions are kept to this many steps each way, so a fight never recuts a rock per hit. */
const STRUCK_STEPS = 6;
const NO_TURN: Turn = [0, 0, 0, 1];

/**
 * Every rock form in use, one texture row each. A rock is cut when it is first
 * drawn and again when damage bites a chunk out of it; the row least recently
 * drawn makes room. `version` tells the GL backend which rows changed.
 */
class RockForms {
  readonly slots = FORM_SLOTS;
  private readonly texels = new Float32Array(ROCK_FORM_TEXELS * 4);
  private readonly forms: (RockForm | undefined)[] = new Array(FORM_SLOTS);
  private readonly keys = new Float64Array(FORM_SLOTS).fill(-1);
  private readonly used = new Float64Array(FORM_SLOTS);
  private readonly slotOf = new Map<number, number>();
  private readonly changes = new Float64Array(FORM_SLOTS);
  /** How far each row may turn before its cells must be written again. */
  private readonly holds = new Float64Array(FORM_SLOTS);
  /** How far it should be able to, by the size it is drawn at. */
  private readonly wanted = new Float64Array(FORM_SLOTS).fill(listsHold(0));
  /** How each row's body was turned when its cells were last written, and the turn they are written for. */
  private readonly written: Readonly<Turn>[] = new Array(FORM_SLOTS).fill(NO_TURN);
  private readonly listed: Readonly<Turn>[] = new Array(FORM_SLOTS).fill(NO_TURN);
  /** Intact cuts of the rocks in play, so damage works on the rock that was there. */
  private readonly cuts = new Map<number, RockCut>();
  private clock = 0;
  private warmed = 0;
  private early = 0;
  private ahead = 0;
  version = 0;

  /**
   * The row of a rock's body. `struck` is the body direction of its first
   * blow, where the first chunk leaves.
   */
  rock(seed: number, mineral: number, stage: number, struck: Readonly<Vec3>): number {
    const rock = seed * 8 + mineral;
    const steps = struck.map((v) => Math.round(v * STRUCK_STEPS));
    const side = STRUCK_STEPS * 2 + 1;
    const step = stage === 0 ? 0 : steps.reduce((sum, v) => sum * side + v + STRUCK_STEPS, 0) + 1;
    return this.slot((rock * 4 + stage) * (side ** 3 + 1) + step, () => {
      const length = Math.hypot(...steps) || 1;
      const way = steps.map((v) => v / length) as Vec3;
      return rockBody(this.cut(seed, mineral), seed, mineral, stage, way);
    });
  }

  /** A rock near the view will soon be drawn: cut it now, one a frame, so a field coming into sight costs nothing. */
  prepare(seed: number, mineral: number): void {
    if (this.ahead > 0 && !this.cuts.has(seed * 8 + mineral)) {
      this.ahead -= 1;
      this.cut(seed, mineral);
    }
  }

  /**
   * Cut rocks before anything draws them, until `until` (a `performance.now()` time); true once
   * none is left. The title's launch spends its covered frames on the rocks it lands among.
   */
  cutUntil(rocks: Iterable<{ seed: number; mineral: number }>, until: number): boolean {
    for (const { seed, mineral } of rocks) {
      if (this.cuts.has(seed * 8 + mineral)) {
        continue;
      }
      if (performance.now() >= until) {
        return false;
      }
      this.cut(seed, mineral);
    }
    return true;
  }

  private cut(seed: number, mineral: number): RockCut {
    const rock = seed * 8 + mineral;
    let cut = this.cuts.get(rock);
    if (!cut) {
      cut = cutRock(seed, mineral);
      if (this.cuts.size >= FORM_SLOTS) {
        this.cuts.delete(this.cuts.keys().next().value as number);
      }
      this.cuts.set(rock, cut);
    }
    return cut;
  }

  /** The row of a mirror rock's body, whose outline is the polygon bolts bounce off. */
  mirror(seed: number, offsets: readonly number[]): number {
    return this.slot(-1000 - seed, () => mirrorBody(seed, offsets));
  }

  /** The row of one of a mineral's broken pieces, which may turn any way without a call to `face`. */
  shard(mineral: number, variant: number): number {
    const key = -2 - (mineral * ROCK_SHARD_VARIANTS + variant);
    const cut = variant < ROCK_WEDGE_VARIANTS ? wedgeBody : shardBody;
    return this.slot(key, () => cut(9001 - key, mineral));
  }

  /** The body in row `slot` is drawn turned this way at radius `size`: write its cells again once it has turned past them. */
  face(slot: number, turn: Readonly<Turn>, size: number): void {
    const form = this.form(slot);
    this.wanted[slot] = listsHold(size);
    const holds = this.holds[slot] as number;
    if (holds === Number.POSITIVE_INFINITY) {
      return;
    }
    const written = this.written[slot] as Readonly<Turn>;
    const listed = this.listed[slot] as Readonly<Turn>;
    if (angleBetween(listed, turn) < holds) {
      const span = holds + angleBetween(written, listed);
      if (angleBetween(written, turn) < span * EARLY_TURN || this.early <= 0) {
        if (angleBetween(form.turn, turn) >= listsHold(size)) {
          this.forms[slot] = posed(form.body, turn);
        }
        return;
      }
      this.early -= 1;
    }
    this.write(slot, posed(form.body, turn), rolledOn(written, turn, holds * LEAD));
  }

  /**
   * Once a frame: cut one more splinter shape, so a mineral's first break need not cut them all. A
   * meteor bursts into fire, never into splinters.
   */
  beginFrame(): void {
    this.early = EARLY_LISTS;
    this.ahead = 1;
    if (this.warmed < ROCK_SHARD_VARIANTS * ROCK_MINERAL.slag) {
      this.shard(Math.floor(this.warmed / ROCK_SHARD_VARIANTS), this.warmed % ROCK_SHARD_VARIANTS);
      this.warmed += 1;
    }
  }

  /** How far the outline of row `slot`, as last faced, lies from its centre along `angle` (view radians). */
  reach(slot: number, angle: number): number {
    return outlineRadius(this.form(slot), Math.cos(angle), Math.sin(angle));
  }

  form(slot: number): RockForm {
    const form = this.forms[slot];
    if (!form) {
      throw new Error(`Rock form row ${slot} is empty`);
    }
    return form;
  }

  /** What is in use of the texture row the shader reads form `slot` from, good until the next call. */
  row(slot: number): Float32Array {
    const { body } = this.form(slot);
    const written = this.written[slot] as Readonly<Turn>;
    const wanted = this.wanted[slot] as number;
    this.texels.set(body.rows);
    let { holds, texels } = writeCells(body, this.listed[slot] as Turn, wanted, this.texels);
    if (holds < angleBetween(written, this.listed[slot] as Turn)) {
      // Too crowded there for cells that reach back to how it is drawn now.
      this.listed[slot] = written;
      ({ holds, texels } = writeCells(body, written, wanted, this.texels));
    }
    this.holds[slot] = holds;
    return this.texels.subarray(0, texels * 4);
  }

  /** Whether row `slot` changed after `version`. */
  changedSince(slot: number, version: number): boolean {
    return (this.changes[slot] as number) > version;
  }

  private slot(key: number, cut: () => RockBody): number {
    this.clock += 1;
    let slot = this.slotOf.get(key);
    if (slot === undefined) {
      slot = this.oldest();
      const previous = this.keys[slot] as number;
      if (previous !== -1) {
        this.slotOf.delete(previous);
      }
      this.write(slot, posed(cut(), NO_TURN), NO_TURN);
      this.keys[slot] = key;
      this.slotOf.set(key, slot);
    }
    this.used[slot] = this.clock;
    return slot;
  }

  private oldest(): number {
    let oldest = 0;
    for (let i = 1; i < FORM_SLOTS; i++) {
      if ((this.used[i] as number) < (this.used[oldest] as number)) {
        oldest = i;
      }
    }
    return oldest;
  }

  private write(slot: number, form: RockForm, listed: Readonly<Turn>): void {
    this.forms[slot] = form;
    this.written[slot] = form.turn;
    this.listed[slot] = listed;
    // Until its cells are written; the Canvas renderer never writes them.
    this.holds[slot] = this.wanted[slot] as number;
    this.version += 1;
    this.changes[slot] = this.version;
  }
}

export const rockForms = new RockForms();

/**
 * The same surface per pixel. A plane is kept as its body row, scaled as it is
 * there, with how far it faces the viewer: a `side`. The view ray through the
 * pixel is turned into body axes once, so no plane is turned.
 *
 * `rockShape` fills `RockHit` at view point `p` (unit radius): the side that
 * shows, the height, the row it came from and its block's, and `rim`, the signed
 * distance to the rock's outline, positive inside. `rockEdges` then walks every
 * plane the winner can meet for the distance to the line they share, a symmetric
 * 0..1 id of that seam, whether it is a valley, and the side across it. Expects
 * `uniform highp sampler2D u_forms`; call `rockTurn` first.
 */
export const ROCK_FORM_GLSL = `
struct RockHit {
  vec4 side;
  float height;
  float rim;
  float own;  // rim of its block alone
  int row;    // under zero in the wall of a bite
  int block;  // row of its block's header
};
struct RockSpan {
  vec4 top;
  vec4 low;
  float topH;
  float lowH;
  int topRow;
  int lowRow;
};
mat3 g_turn; // body to view
vec3 g_eye;  // the pixel's point of the view plane, in body axes
vec3 g_view; // the way to the viewer, in body axes
void rockTurn(vec4 q) {
  vec3 a = q.xyz + q.xyz;
  vec3 w = a * q.w;
  vec3 d = q.xyz * a;
  float xy = q.x * a.y;
  float xz = q.x * a.z;
  float yz = q.y * a.z;
  g_turn = mat3(1.0 - d.y - d.z, xy + w.z, xz - w.y,
                xy - w.z, 1.0 - d.x - d.z, yz + w.x,
                xz + w.y, yz - w.x, 1.0 - d.x - d.y);
}
vec4 rockRow(int form, int i) {
  return texelFetch(u_forms, ivec2(i, form), 0);
}
${ROCK_CELLS_GLSL}
// Look at point p of the view: the first texel of the list of rows near it.
int rockLook(int form, vec2 p) {
  g_eye = vec3(p, 0.0) * g_turn;
  g_view = vec3(0.0, 0.0, 1.0) * g_turn;
  return rockList(form, p);
}
// A span no plane has cut yet: as deep as any body reaches, square to the view.
RockSpan rockSpan() {
  return RockSpan(vec4(g_view, 1.0), vec4(g_view, 1.0), ${glslFloat(BODY_REACH)}, ${glslFloat(-BODY_REACH)}, -1, -1);
}
// A row as a side: with how far it faces the viewer, never quite edge-on.
vec4 rockSide(vec4 q) {
  float z = dot(q.xyz, g_view);
  return vec4(q.xyz, z > 0.0 ? max(z, ${glslFloat(STEEPEST)}) : min(z, ${glslFloat(-STEEPEST)}));
}
// How high it stands at the pixel.
float rockHeight(vec4 q, vec4 side) {
  return (q.w - dot(q.xyz, g_eye)) / side.w;
}
// The way out of a side, as long as makes it one unit toward the viewer.
vec3 rockOut(vec4 side) {
  return side.xyz / side.w;
}
float rockTag(vec4 side) {
  return length(side.xyz) - 1.0;
}
// How steeply two sides part, across the view.
float rockApart(vec4 a, vec4 b) {
  return length(rockOut(a) - rockOut(b));
}
// Cut the span down by one more side, h high here; true where it does.
bool rockCut(inout RockSpan span, vec4 side, float h, int row) {
  if (side.w > 0.0) {
    if (h >= span.topH) { return false; }
    span.top = side;
    span.topH = h;
    span.topRow = row;
    return true;
  }
  if (h <= span.lowH) { return false; }
  span.low = side;
  span.lowH = h;
  span.lowRow = row;
  return true;
}
float rockRimOf(RockSpan span) {
  return (span.topH - span.lowH) / max(rockApart(span.top, span.low), 0.05);
}
// Cut the span down and keep 'own', how far inside its block's outline the pixel lies. Past a corner
// the last pair of planes alone would read too near: every pair met on the way bounds it as well (the
// flattest come first), and the farthest stands. A wall seen nearly edge-on bounds it even where it
// cuts nothing, high over its foot.
void rockBound(inout RockSpan span, inout float own, vec4 side, float h, int row) {
  if (rockCut(span, side, h, row)) {
    own = min(own, rockRimOf(span));
  } else if (abs(side.w) < ${glslFloat(STEEP)}) {
    own = min(own, side.w > 0.0 ? (h - span.lowH) / rockApart(side, span.low) : (span.topH - h) / rockApart(side, span.top));
  }
}
RockHit rockShape(int form, vec2 p) {
  RockHit hit = RockHit(vec4(0.0, 0.0, 0.0, 1.0), -1e6, -1e6, -1e6, -1, -1);
  float best = -1e6;
  RockSpan span;
  vec3 bites[3]; // where each ends and begins, and the row of its far wall
  int bitten = 0;
  int header = -1;
  bool bite = false;
  float own = 1e6;
  int list = rockLook(form, p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${ROCK_LIST.entries}; k++) {
    int i = rockEntry(form, list, k, words);
    vec4 q = i == ${ROCK_LIST.end} ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    if (q.w < ${glslFloat(BLOCK_HEADER)}) {
      vec4 side = rockSide(q);
      rockBound(span, own, side, rockHeight(q, side), i);
      continue;
    }
    if (header >= 0) {
      if (bite) {
        bites[min(bitten, 2)] = vec3(span.topH, span.lowH, float(span.lowRow));
        bitten = min(bitten + 1, 3);
      } else {
        float rim = own;
        for (int b = 0; b < bitten; b++) {
          if (span.topH < bites[b].x && span.topH > bites[b].y) {
            int wall = int(bites[b].z);
            span.topH = bites[b].y;
            span.topRow = -2;
            if (wall < 0) { rim = -1.0; break; } // with no far wall it goes right through
            span.top = rockSide(rockRow(form, wall));
            rim = min(rim, rockRimOf(span));
          }
        }
        // A pixel just outside every block still takes the look of the nearest.
        float score = rim > 0.0 ? span.topH : rim - 100.0;
        if (score > best) {
          best = score;
          hit.side = span.top;
          hit.height = span.topH;
          hit.own = rim;
          hit.row = span.topRow;
          hit.block = header;
        }
        hit.rim = max(hit.rim, rim);
      }
    }
    if (i == ${ROCK_LIST.end}) { break; }
    header = i;
    bite = q.w >= ${glslFloat(BITE_HEADER)};
    span = rockSpan();
    own = 1e6;
  }
  return hit;
}`;

/**
 * `rockOutline`, the signed distance to the rock's outline alone, positive
 * inside, for a soft shadow edge: like `rockShape`, every pair of planes met on
 * the way bounds a block, and the farthest line stands; it stops once that is
 * over `enough`. `rockDepth` (`rockCells.ts`) is a quick bound of it. Expects
 * `ROCK_FORM_GLSL`.
 */
export const ROCK_OUTLINE_GLSL = `
float rockOutline(int form, vec2 p, float enough) {
  float outline = -1e6;
  RockSpan span;
  int list = rockLook(form, p);
  uvec4 words = uvec4(0u);
  bool block = false;
  float own = 1e6;
  for (int k = 0; k < ${ROCK_LIST.entries}; k++) {
    int i = rockEntry(form, list, k, words);
    vec4 q = i == ${ROCK_LIST.end} ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    if (q.w < ${glslFloat(BLOCK_HEADER)}) {
      vec4 side = rockSide(q);
      rockBound(span, own, side, rockHeight(q, side), i);
      continue;
    }
    if (block) { outline = max(outline, own); }
    if (i == ${ROCK_LIST.end} || outline > enough) { break; }
    block = q.w < ${glslFloat(BITE_HEADER)};
    span = rockSpan();
    own = 1e6;
  }
  return outline;
}`;

/**
 * Another block, or a bite, takes the view over from the face at `p` inside a
 * convex patch: where all its near planes lie above that face, within its own
 * outline. The farthest of those planes is how far off the patch is, so a seam
 * is drawn only where two blocks do meet, never where their planes would cross
 * somewhere under a third. `shares` are how many seams burn, how many valleys
 * do and how many seams show faintly. Expects `ROCK_FORM_GLSL` before inclusion.
 */
export const ROCK_EDGE_GLSL = `
// The edges round a pixel: only the nearest of each sort shows, so a walk keeps distances.
struct RockSeams {
  float near;    // the nearest edge
  float joint;   // the next nearest
  float valley;  // the nearest valley, ridge, burning seam and faint one
  float ridge;
  float burning;
  float faint;
  vec4 beyond;   // the side past the nearest
  bool dim;      // which does not burn
};
// One edge at most per entry, met in one place: a software renderer runs every copy of what it does.
RockSeams rockEdges(int form, vec2 p, RockHit hit, vec3 shares) {
  RockSeams seams = RockSeams(1e6, 1e6, 1e6, 1e6, 1e6, 1e6, hit.side, false);
  RockSpan span;
  int header = -1;
  bool bite = false;
  float tag = rockTag(hit.side);
  vec3 way = rockOut(hit.side);
  vec4 under = hit.side;
  float underH = -1e6;
  float lip = -1e6;     // how far inside its edge a point of a bite's wall lies
  float off = -1e6;     // how far off the patch of this block or bite is
  vec4 foot = hit.side; // and its side there
  int list = rockLook(form, p);
  uvec4 words = uvec4(0u);
  bool torn = hit.row < 0;
  bool last = false;
  for (int k = 0; k < ${ROCK_LIST.entries}; k++) {
    int i = last ? ${ROCK_LIST.end} : rockEntry(form, list, k, words);
    bool end = i == ${ROCK_LIST.end};
    vec4 q = end ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    vec4 other = vec4(0.0);
    float d = 0.0;
    float valley = -1.0; // under zero: nothing meets here
    if (q.w < ${glslFloat(BLOCK_HEADER)}) {
      vec4 side = rockSide(q);
      bool front = side.w > 0.0;
      bool mine = header == hit.block;
      if (mine && !front) { continue; }
      float h = rockHeight(q, side);
      rockCut(span, side, h, i);
      vec3 apart = rockOut(side) - way;
      float gap = (hit.height - h) * inversesqrt(max(dot(apart, apart), 0.0004));
      if (!mine || torn) {
        if (front && gap > off) { off = gap; if (!bite) { foot = side; } }
        if (bite && !front) { off = max(off, -gap); }
      } else if (front && i != hit.row) {
        // A ridge with the next face of its own block.
        other = side;
        d = abs(gap);
        valley = 0.0;
      }
    } else {
      if (header >= 0) {
        if (torn) {
          // The wall of a bite runs on from block to block: it ends where the last of them does.
          if (!bite && -off > lip) { lip = -off; under = foot; }
        } else if (bite) {
          // The lip of a bite, from outside it.
          if (off > 0.0) {
            other = span.low;
            d = off;
            valley = 0.0;
          }
        } else if (header != hit.block) {
          float rim = rockRimOf(span);
          // Another block: they meet in a valley where it comes up through this one, or it stands
          // over this face, past its foot.
          other = -rim > off ? span.top : foot;
          d = max(off, -rim);
          valley = d > 0.0 ? 1.0 : -1.0;
          if (rim > 0.0 && span.topH > underH) { underH = span.topH; under = span.top; }
        }
      }
      header = i;
      bite = q.w >= ${glslFloat(BITE_HEADER)};
      span = rockSpan();
      off = -1e6;
    }
    if (last && (torn || underH > -1e5)) { other = under; d = torn ? max(lip, 0.0) : hit.own; valley = 0.0; }
    if (valley >= 0.0 && d < ${glslFloat(SEAM_REACH)}) {
      float past = rockTag(other);
      float pair = fract((tag + past) * 7.31 + tag * past * 53.7);
      bool dim = pair >= (valley > 0.5 ? shares.y : shares.x);
      if (valley > 0.5) { seams.valley = min(seams.valley, d); } else { seams.ridge = min(seams.ridge, d); }
      if (d < seams.near) { seams.joint = seams.near; seams.near = d; seams.beyond = other; seams.dim = dim; }
      else if (d < seams.joint) { seams.joint = d; }
      if (!dim) { seams.burning = min(seams.burning, d); }
      else if (pair < shares.z) { seams.faint = min(seams.faint, d); }
    }
    if (last) { break; }
    // Once more past the end, for the step down to the block under this one.
    if (end) { last = true; header = -1; k--; }
  }
  return seams;
}`;
