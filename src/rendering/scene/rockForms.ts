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
 * pixel (`ROCK_FORM_GLSL`). It walks only the planes its grid cell lists: those
 * lists hold for a small turn either way (`LIST_TURN`), then are written again.
 * The Canvas 2D twin and the title stage draw the same planes as polygons
 * (`rockFacets.ts`).
 */

import {
  BITE_HEADER,
  BLOCK_HEADER,
  cutRock,
  MAX_PLANES,
  mirrorBody,
  PLANE_FLOATS,
  type RockBody,
  type RockCut,
  rockBody,
  shardBody,
  type Turn,
  turned,
  type Vec3,
} from './rockBodies';
import { ROCK_MINERAL } from './rockMinerals';
import { glslFloat } from './shading';

/**
 * For each cell of a grid laid over the view of the rock, a list of the rows
 * that can show or meet another within it: a pixel tests about ten planes, not
 * a hundred. A list holds row numbers, three to a float, up to `END_MARK`; each
 * bite's and block's header comes before its own planes.
 */
const GRID = 12;
/** The grid covers this far out from the centre; beyond it the border cells serve. */
const GRID_REACH = 1.1;
const LIST_TEXELS = 6;
const LIST_ENTRIES = LIST_TEXELS * 12 - 1;
const END_MARK = 255;
/**
 * Beside the lists lies a map, `MAP` cells a side over the same view, of how far
 * inside the outline (or, under zero, outside) each cell's middle lies: a
 * shadow asks the planes only near its edge. Three cells to a float, in
 * `DEPTH_STEP`s from `DEPTH_ZERO`.
 */
const MAP = GRID * 2;
const DEPTH_STEP = 1 / 200;
const DEPTH_ZERO = 100;
/** A plane nearer edge-on than this counts as this steep. */
const STEEPEST = 0.004;
/** Lists hold while a rock turns up to this far (radians) from where they were written. */
const LIST_TURN = 0.075;
/** Past this share of it they may be written again, a few a frame. */
const EARLY_TURN = 0.6;
const EARLY_LISTS = 2;
/**
 * No point of any body lies this far from its centre. A list may leave out a
 * plane that a turn brings face on, or whose place another takes: a block that
 * no listed plane ends, ends here, not in the endless.
 */
const BODY_REACH = 1.2;
/** An edge farther than this from a pixel adds nothing to it: past every seam, cleft and soft shadow edge. */
const EDGE_REACH = 0.17;
/** A body of one block this small is listed whole in every cell: it may turn any way. */
const WHOLE_ROWS = 24;
/**
 * Bites and blocks a pixel keeps while it looks for the edges round it: one over more keeps the
 * last place for the rest. A GPU holds them all in registers, and the more of those a pixel takes
 * the fewer pixels run at once, so each is packed into two floats.
 */
const SPANS = 12;
/** Texels per form: the body's rows, then the grid's lists, then the map. */
/** The outline may lie this much nearer than the map says: between two middles, or turned since. */
const MAP_SLACK = (GRID_REACH / MAP) * Math.SQRT2 + LIST_TURN / 2;
const MAP_AT = MAX_PLANES + GRID * GRID * LIST_TEXELS;
export const ROCK_FORM_TEXELS = MAP_AT + (MAP * MAP) / 12;
/** Damage stages: chunks lost. */
const ROCK_WEAR_STAGES = [0.26, 0.56, 0.8] as const;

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

/** What one block or bite spans at a point: the rows of its lowest near and highest far plane. */
interface Span {
  header: number;
  end: number;
  top: number;
  topRow: number;
  low: number;
  lowRow: number;
  /** Signed distance to the line those two share, positive inside; `measure` finds the pair that bounds it. */
  rim: number;
  rimNear: number;
  rimFar: number;
  measured: boolean;
}

const spans: Span[] = Array.from({ length: 40 }, () => ({
  header: 0,
  end: 0,
  top: 0,
  topRow: 0,
  low: 0,
  lowRow: 0,
  rim: 0,
  rimNear: 0,
  rimFar: 0,
  measured: false,
}));
/** Height of every row of the form `spanAt` was last asked about, at its point. */
const heights = new Float64Array(MAX_PLANES);

/** Squared difference of two rows' slopes. */
function apart(slopes: Float32Array, a: number, b: number): number {
  const dx = (slopes[a * 3] as number) - (slopes[b * 3] as number);
  const dy = (slopes[a * 3 + 1] as number) - (slopes[b * 3 + 1] as number);
  return dx * dx + dy * dy;
}

/** Fill `spans` with every bite and block at view point (x, y); returns how many. */
function spanAt(form: RockForm, x: number, y: number) {
  const { slopes, facing, body } = form;
  let count = 0;
  let span = spans[0] as Span;
  for (let i = 0; i <= body.count; i++) {
    const side = i === body.count ? 2 : (facing[i] as number);
    if (side === 2) {
      if (i > 0) {
        span.end = i;
        span.rim =
          (span.top - span.low) /
          Math.max(Math.sqrt(apart(slopes, span.topRow, span.lowRow)), 0.05);
        count += 1;
      }
      span = spans[count] as Span;
      span.header = i;
      span.top = 1e6;
      span.low = -1e6;
      span.topRow = i + 1;
      span.lowRow = i + 1;
      span.measured = false;
      continue;
    }
    const h =
      (slopes[i * 3] as number) * x +
      (slopes[i * 3 + 1] as number) * y +
      (slopes[i * 3 + 2] as number);
    heights[i] = h;
    if (side === 1) {
      if (h < span.top) {
        span.top = h;
        span.topRow = i;
      }
    } else if (h > span.low) {
      span.low = h;
      span.lowRow = i;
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

/** No point of a cell lies farther than this from its middle. */
const CELL_REACH = (GRID_REACH / GRID) * Math.SQRT2;
/** Neither the rock nor its soft shadow edge needs a list this far out. */
const LIST_REACH = 1.2;
/** A crowded cell tries again with this share of the margin, this often; then its last rows go. */
const TIGHTER = 0.7;
const TIGHTER_TRIES = 10;

const list: number[] = [];
/** The map of the form being written: how many cells its outline lies away, over zero inside; 0 all over where unknown. */
const map = new Float64Array(MAP * MAP);

/** What a block shows at the point `spans` was filled for, once the bites are out of it. */
interface Shown {
  span: Span;
  height: number;
  /** The row that shows: the block's own near plane, or the far wall of a bite. */
  row: number;
}

function bittenTop(form: RockForm, count: number, span: Span): Shown {
  const shown: Shown = { span, height: span.top, row: span.topRow };
  for (let b = 0; b < count; b++) {
    const bite = spans[b] as Span;
    if (!isBite(form, bite)) {
      break;
    }
    if (shown.height < bite.top && shown.height > bite.low) {
      shown.height = bite.low;
      shown.row = bite.lowRow;
    }
  }
  return shown;
}

/**
 * Find the near and far plane of a block or bite whose shared line lies
 * farthest out from the point of `spanAt`, or least far in: `rim` is then the true
 * distance to its outline from inside, and no more than it from outside.
 */
function measure(form: RockForm, span: Span): void {
  if (span.measured) {
    return;
  }
  span.measured = true;
  const { slopes, facing } = form;
  // Compared as signed squares, so only the winner needs a root.
  let least = Number.POSITIVE_INFINITY;
  for (let i = span.header + 1; i < span.end; i++) {
    if (facing[i] !== 1) {
      continue;
    }
    const sx = slopes[i * 3] as number;
    const sy = slopes[i * 3 + 1] as number;
    const h = heights[i] as number;
    for (let j = span.header + 1; j < span.end; j++) {
      if (facing[j] !== 0) {
        continue;
      }
      const fx = slopes[j * 3] as number;
      const fy = slopes[j * 3 + 1] as number;
      const gap = h - (heights[j] as number);
      const dx = sx - fx;
      const dy = sy - fy;
      const square = (gap * Math.abs(gap)) / Math.max(dx * dx + dy * dy, 0.0025);
      if (square < least) {
        least = square;
        span.rimNear = i;
        span.rimFar = j;
      }
    }
  }
  span.rim = Math.sign(least) * Math.sqrt(Math.abs(least));
}

/**
 * List, into `list`, every row that bounds its block within `near` of view
 * point (x, y), of the blocks that show or meet what shows within `margin`. Of
 * a block that shows, the faces that meet its own within `margin` count too:
 * only those have ridges to draw.
 */
function listNear(form: RockForm, x: number, y: number, near: number, margin: number): void {
  const { slopes, facing } = form;
  const count = spanAt(form, x, y);
  const meets = (a: number, b: number, rise: number, reach: number): boolean =>
    rise * rise < reach * reach * Math.max(apart(slopes, a, b), 4e-4);
  const bounds = (span: Span, i: number, ridges: number): boolean => {
    if (i === span.topRow || i === span.lowRow) {
      return true;
    }
    const h = heights[i] as number;
    return facing[i] === 1
      ? meets(i, span.topRow, h - span.top, ridges)
      : meets(i, span.lowRow, h - span.low, near);
  };
  list.length = 0;
  // The top block here with the bites filled in, and with them taken out.
  let whole: Shown | null = null;
  let torn: Shown | null = null;
  let bitten = false;
  let deep = false;
  for (let k = 0; k < count; k++) {
    const span = spans[k] as Span;
    if (isBite(form, span)) {
      measure(form, span);
      bitten ||= span.rim > -margin;
      deep ||= span.rim > margin;
      if (span.rim > -margin) {
        list.push(span.header);
        for (let i = span.header + 1; i < span.end; i++) {
          if (bounds(span, i, near)) {
            list.push(i);
          }
        }
      }
    } else if (span.rim > 0) {
      const own = { span, height: span.top, row: span.topRow };
      const cut = bittenTop(form, count, span);
      whole = !whole || own.height > whole.height ? own : whole;
      torn = !torn || cut.height > torn.height ? cut : torn;
    }
  }
  if (whole) {
    measure(form, whole.span);
  }
  if (torn && torn.span !== whole?.span) {
    measure(form, torn.span);
  }
  const under = (own: Shown, top: Shown | null, reach: number): boolean =>
    top !== null &&
    own.span !== top.span &&
    top.span.rim > reach &&
    (own.row === top.row ||
      (own.height < top.height && !meets(own.row, top.row, top.height - own.height, reach)));
  const hidden = (span: Span, reach: number): boolean =>
    (deep || under({ span, height: span.top, row: span.topRow }, whole, reach)) &&
    (!bitten || under(bittenTop(form, count, span), torn, reach));
  for (let k = 0; k < count; k++) {
    const span = spans[k] as Span;
    if (isBite(form, span) || span.rim < -margin) {
      continue;
    }
    if (hidden(span, margin)) {
      continue;
    }
    measure(form, span);
    if (span.rim < -margin) {
      continue;
    }
    // The pair that bounds the outline goes first, where `rockOutline` meets it.
    list.push(span.header, span.rimNear, span.rimFar);
    const ridges = hidden(span, near) ? near : margin;
    for (let i = span.header + 1; i < span.end; i++) {
      const kept = i !== span.rimNear && i !== span.rimFar;
      if (kept && (facing[i] === 1 || span.rim < margin) && bounds(span, i, ridges)) {
        list.push(i);
      }
    }
  }
}

/** Write the lists of every grid cell of `form` into `out` from float `offset`. */
function writeLists(form: RockForm, out: Float32Array, offset: number): void {
  for (let cell = 0; cell < GRID * GRID; cell++) {
    const x = (((cell % GRID) + 0.5) * 2 * GRID_REACH) / GRID - GRID_REACH;
    const y = ((Math.floor(cell / GRID) + 0.5) * 2 * GRID_REACH) / GRID - GRID_REACH;
    list.length = 0;
    if (Math.hypot(x, y) < LIST_REACH + CELL_REACH) {
      let share = 1;
      for (let k = 0; k <= TIGHTER_TRIES && (k === 0 || list.length >= LIST_ENTRIES); k++) {
        const near = LIST_TURN * share + CELL_REACH;
        listNear(form, x, y, near, near + EDGE_REACH * share);
        share *= TIGHTER;
      }
      list.length = Math.min(list.length, LIST_ENTRIES - 1);
    }
    writeList(out, offset + cell * LIST_TEXELS * 4);
    for (let quarter = 0; quarter < 4; quarter++) {
      const right = quarter % 2;
      const down = quarter >> 1;
      const half = GRID_REACH / GRID / 2;
      map[(Math.floor(cell / GRID) * 2 + down) * MAP + (cell % GRID) * 2 + right] = listedAt(
        form,
        x + (right * 2 - 1) * half,
        y + (down * 2 - 1) * half
      )
        ? 1
        : -1;
    }
  }
  spreadMap();
}

/** Whether the rock covers view point (x, y), by the planes in `list`. */
function listedAt(form: RockForm, x: number, y: number): boolean {
  const { slopes, facing } = form;
  let top = Number.POSITIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  let bite = false;
  for (const i of list) {
    if (facing[i] === 2) {
      if (!bite && top > low) {
        return true;
      }
      bite = (form.body.rows[i * PLANE_FLOATS + 3] as number) >= BITE_HEADER;
      top = Number.POSITIVE_INFINITY;
      low = Number.NEGATIVE_INFINITY;
      continue;
    }
    const h =
      (slopes[i * 3] as number) * x +
      (slopes[i * 3 + 1] as number) * y +
      (slopes[i * 3 + 2] as number);
    if (facing[i] === 1) {
      top = Math.min(top, h);
    } else {
      low = Math.max(low, h);
    }
  }
  return !bite && top > low;
}

/** Turn a `map` of 1 inside and -1 outside into how many cells away the nearest cell of the other kind lies. */
function spreadMap(): void {
  const far = MAP;
  for (let k = 0; k < map.length; k++) {
    map[k] = (map[k] as number) * far;
  }
  const reach = (k: number, from: number, step: number): void => {
    const own = map[k] as number;
    const other = map[from] as number;
    const away = own > 0 === other > 0 ? Math.abs(other) + step : step;
    if (away < Math.abs(own)) {
      map[k] = own > 0 ? away : -away;
    }
  };
  for (const way of [1, -1]) {
    for (let n = 0; n < map.length; n++) {
      const k = way > 0 ? n : map.length - 1 - n;
      const column = k % MAP;
      const row = Math.floor(k / MAP);
      const before = way > 0 ? column > 0 : column < MAP - 1;
      const after = way > 0 ? column < MAP - 1 : column > 0;
      if (before) {
        reach(k, k - way, 1);
      }
      if (way > 0 ? row > 0 : row < MAP - 1) {
        reach(k, k - way * MAP, 1);
        if (before) {
          reach(k, k - way * (MAP + 1), Math.SQRT2);
        }
        if (after) {
          reach(k, k - way * (MAP - 1), Math.SQRT2);
        }
      }
    }
  }
}

function writeMap(out: Float32Array): void {
  const cell = (2 * GRID_REACH) / MAP;
  const byte = (k: number): number =>
    Math.min(254, Math.max(0, Math.round(((map[k] as number) * cell) / DEPTH_STEP) + DEPTH_ZERO));
  for (let k = 0; k < map.length; k += 3) {
    out[MAP_AT * 4 + k / 3] = byte(k) + byte(k + 1) * 256 + byte(k + 2) * 65_536;
  }
}

function writeList(out: Float32Array, offset: number): void {
  for (let k = 0; k < LIST_TEXELS * 4; k++) {
    const at = k * 3;
    out[offset + k] =
      (list[at] ?? END_MARK) +
      (list[at + 1] ?? END_MARK) * 256 +
      (list[at + 2] ?? END_MARK) * 65_536;
  }
}

/** Distinct splinter shapes per mineral. */
export const ROCK_SHARD_VARIANTS = 8;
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

  /** The row of one of a mineral's splinter shapes, which may turn any way without a call to `face`. */
  shard(mineral: number, variant: number): number {
    const key = -2 - (mineral * ROCK_SHARD_VARIANTS + (variant % ROCK_SHARD_VARIANTS));
    return this.slot(key, () => shardBody(9001 - key, mineral));
  }

  /** The body in row `slot` is drawn turned this way: write its lists again once it has turned past them. */
  face(slot: number, turn: Readonly<Turn>): void {
    const form = this.form(slot);
    const q = form.turn;
    const cos = Math.abs(q[0] * turn[0] + q[1] * turn[1] + q[2] * turn[2] + q[3] * turn[3]);
    const off = 2 * Math.acos(Math.min(1, cos));
    if (off < LIST_TURN) {
      if (off < LIST_TURN * EARLY_TURN || this.early <= 0) {
        return;
      }
      this.early -= 1;
    }
    this.write(slot, posed(form.body, turn));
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

  /** The texture row the shader reads form `slot` from, good until the next call. */
  row(slot: number): Float32Array {
    const form = this.form(slot);
    const { rows, count } = form.body;
    this.texels.fill(0);
    this.texels.set(rows);
    if (count <= WHOLE_ROWS) {
      list.length = 0;
      map.fill(0);
      for (let i = 0; i < count; i++) {
        list.push(i);
      }
      for (let cell = 0; cell < GRID * GRID; cell++) {
        writeList(this.texels, (MAX_PLANES + cell * LIST_TEXELS) * 4);
      }
    } else {
      writeLists(form, this.texels, MAX_PLANES * 4);
    }
    writeMap(this.texels);
    return this.texels;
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
      this.write(slot, posed(cut(), NO_TURN));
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

  private write(slot: number, form: RockForm): void {
    this.forms[slot] = form;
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
 * shows, the height, the row it came from and its block's, that block's own rim
 * and `rim`, the signed distance to the rock's outline, positive inside. It
 * keeps what every bite and block spans there in `g_spans`, so `rockEdges` need
 * walk only the planes of the block that shows. That calls
 * `rockEdge(distance, pair, valley, across)` for each side the surface meets: the distance to the line
 * they share, a symmetric 0..1 id of that seam, whether it is a valley, and the
 * side across it. Expects `uniform highp sampler2D u_forms`; call `rockTurn`
 * first.
 */
export const ROCK_FORM_GLSL = `
struct RockHit {
  vec4 side;
  float height;
  float rim;
  float own;  // rim of its block alone
  int row;    // under zero in the wall of a bite
  int block;  // row of its block's header
  int span;   // its block's place in g_spans
  int entry;  // and its header's in the list
};
struct RockSpan {
  vec4 top;
  vec4 low;
  float topH;
  float lowH;
  int topRow;
  int lowRow;
};
// Bites first: where each begins, then the row of its far wall and where it ends in one. Then blocks:
// height, then top row and rim in one.
vec2 g_spans[${SPANS}];
int g_bites;
int g_spanCount;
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
ivec2 rockCell(vec2 p) {
  return clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(GRID / (2 * GRID_REACH))}), 0, ${GRID - 1});
}
// Look at point p of the view: the first texel of the list of rows near it.
int rockLook(vec2 p) {
  g_eye = vec3(p, 0.0) * g_turn;
  g_view = vec3(0.0, 0.0, 1.0) * g_turn;
  ivec2 cell = rockCell(p);
  return ${MAX_PLANES} + (cell.y * ${GRID} + cell.x) * ${LIST_TEXELS};
}
// Entry k of a list, asked for in order: 'words' holds what is left of its texel.
int rockEntry(int form, int list, int k, inout uvec4 words) {
  int third = k / 3;
  if (k == third * 3) {
    words = third == (third / 4) * 4 ? uvec4(rockRow(form, list + third / 4)) : words.yzww;
  }
  int i = int(words.x & 255u);
  words.x >>= 8u;
  return i;
}
// A span no plane has cut yet: as deep as any body reaches, square to the view.
RockSpan rockSpan() {
  return RockSpan(vec4(g_view, 1.0), vec4(g_view, 1.0), ${glslFloat(BODY_REACH)}, ${glslFloat(-BODY_REACH)}, -1, -1);
}
// How far a plane in body axes faces the viewer, never quite edge-on.
float rockFacing(vec4 q) {
  float z = dot(q.xyz, g_view);
  return z > 0.0 ? max(z, ${glslFloat(STEEPEST)}) : min(z, ${glslFloat(-STEEPEST)});
}
// Lower the span to one more plane; q is the plane in body axes, scaled by 1 + tag. True where it does.
bool rockCut(inout RockSpan span, vec4 q, int row) {
  float z = rockFacing(q);
  float h = (q.w - dot(q.xyz, g_eye)) / z;
  if (z > 0.0) {
    if (h >= span.topH) { return false; }
    span.top = vec4(q.xyz, z);
    span.topH = h;
    span.topRow = row;
    return true;
  }
  if (h <= span.lowH) { return false; }
  span.low = vec4(q.xyz, z);
  span.lowH = h;
  span.lowRow = row;
  return true;
}
// The way out of a side, as long as makes it one unit toward the viewer.
vec3 rockOut(vec4 side) {
  return side.xyz / side.w;
}
float rockTag(vec4 side) {
  return length(side.xyz) - 1.0;
}
float rockRimOf(RockSpan span) {
  return (span.topH - span.lowH) / max(length(rockOut(span.top) - rockOut(span.low)), 0.05);
}
// A row and a short length in one float, and the length back out of it.
float rockPack(int row, float far) {
  return float(row) + 0.5 + clamp(far, -1.9, 1.9) * 0.25;
}
float rockFar(float pack) {
  return (fract(pack) - 0.5) * 4.0;
}
RockHit rockShape(int form, vec2 p) {
  RockHit hit = RockHit(vec4(0.0, 0.0, 0.0, 1.0), -1e6, -1e6, -1e6, -1, -1, -1, 0);
  float best = -1e6;
  RockSpan span;
  int header = -1;
  int entry = 0;
  bool bite = false;
  g_bites = 0;
  g_spanCount = 0;
  int list = rockLook(p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    int i = rockEntry(form, list, k, words);
    vec4 q = i == ${END_MARK} ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    if (q.w < ${glslFloat(BLOCK_HEADER)}) { rockCut(span, q, i); continue; }
    if (header >= 0) {
      int at = min(g_spanCount, ${SPANS - 1});
      if (bite) {
        g_spans[at] = vec2(span.lowH, rockPack(span.lowRow, span.topH));
        g_spanCount = at + 1;
        g_bites = g_spanCount;
      } else {
        float rim = rockRimOf(span);
        // A block that ends farther off than this has no edge here.
        if (rim > ${glslFloat(-EDGE_REACH)}) {
          g_spans[at] = vec2(span.topH, rockPack(span.topRow, rim));
          g_spanCount = at + 1;
        }
        int torn = -1;
        for (int b = 0; b < g_bites; b++) {
          if (span.topH < rockFar(g_spans[b].y) && span.topH > g_spans[b].x) {
            span.topH = g_spans[b].x;
            torn = int(floor(g_spans[b].y));
          }
        }
        if (torn >= 0) {
          vec4 far = rockRow(form, torn);
          span.top = vec4(far.xyz, rockFacing(far));
          rim = rockRimOf(span);
        }
        // A pixel just outside every block still takes the look of the nearest.
        float score = rim > 0.0 ? span.topH : rim - 100.0;
        if (score > best) {
          best = score;
          hit.side = span.top;
          hit.height = span.topH;
          hit.own = rim;
          hit.row = torn >= 0 ? -2 : span.topRow;
          hit.block = header;
          hit.span = at;
          hit.entry = entry;
        }
        hit.rim = max(hit.rim, rim);
      }
    }
    if (i == ${END_MARK}) { break; }
    header = i;
    entry = k;
    bite = q.w >= ${glslFloat(BITE_HEADER)};
    span = rockSpan();
  }
  return hit;
}`;

/**
 * `rockOutline`, the signed distance to the rock's outline alone, positive
 * inside. Far outside, `rim` of `rockShape` reads too near past a corner: here
 * every pair of planes on the way to the span is asked, and the farthest
 * stands; it stops once that is over `enough`. `rockDepth` reads the map: how far
 * inside the outline the point lies at least, under zero outside, and 0 where
 * the map cannot tell. Expects `ROCK_FORM_GLSL`.
 */
export const ROCK_OUTLINE_GLSL = `
float rockDepth(int form, vec2 p) {
  ivec2 cell = clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(MAP / (2 * GRID_REACH))}), 0, ${MAP - 1});
  int k = cell.y * ${MAP} + cell.x;
  uint three = uint(rockRow(form, ${MAP_AT} + k / 12)[(k / 3) % 4]);
  float depth = (float((three >> uint(8 * (k % 3))) & 255u) - ${glslFloat(DEPTH_ZERO)}) * ${glslFloat(DEPTH_STEP)};
  vec2 middle = (vec2(cell) + 0.5) * ${glslFloat((2 * GRID_REACH) / MAP)} - ${glslFloat(GRID_REACH)};
  return sign(depth) * max(0.0, abs(depth) - ${glslFloat(MAP_SLACK)} - distance(p, middle));
}
float rockOutline(int form, vec2 p, float enough) {
  float outline = -1e6;
  float own = 1e6;
  RockSpan span;
  int list = rockLook(p);
  uvec4 words = uvec4(0u);
  bool block = false;
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    int i = rockEntry(form, list, k, words);
    vec4 q = i == ${END_MARK} ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    if (q.w < ${glslFloat(BLOCK_HEADER)}) {
      if (rockCut(span, q, i)) { own = min(own, rockRimOf(span)); }
      continue;
    }
    if (block) { outline = max(outline, own); }
    if (i == ${END_MARK} || outline > enough) { break; }
    block = q.w < ${glslFloat(BITE_HEADER)};
    span = rockSpan();
    own = 1e6;
  }
  return outline;
}`;

/** Expects `ROCK_FORM_GLSL` and a `void rockEdge(float, float, float, vec4)` before inclusion. */
export const ROCK_EDGE_GLSL = `
// One edge at most per step, met in one place: a software renderer runs every copy of rockEdge.
// Right after rockShape, whose 'hit' and spans it reads: first the other bites and blocks there,
// then the step down to the block under this one, then the ridges with this block's other faces.
void rockEdges(int form, vec2 p, RockHit hit) {
  float tag = rockTag(hit.side);
  vec3 way = rockOut(hit.side);
  bool torn = hit.row < 0;
  float underH = -1e6;
  int under = -1;
  int list = rockLook(p);
  int k = hit.entry;
  uvec4 words = uvec4(rockRow(form, list + k / 12));
  int skip = (k / 3) - (k / 12) * 4;
  words = skip == 0 ? words : skip == 1 ? words.yzww : skip == 2 ? words.zwww : words.wwww;
  words.x >>= uint(8 * (k - (k / 3) * 3 + 1));
  for (int step = 0; step < ${SPANS + LIST_ENTRIES}; step++) {
    int i = -1;
    float otherH = 0.0;
    float d = -1.0; // under zero: where this one and the other meet
    float valley = 0.0;
    bool own = step > g_spanCount;
    if (own) {
      k++;
      i = torn ? ${END_MARK} : rockEntry(form, list, k, words);
      if (i == ${END_MARK}) { break; }
    } else if (step == g_spanCount) {
      if (torn) { break; }
      i = under;
      d = hit.own;
    } else {
      vec2 span = g_spans[step];
      int row = int(floor(span.y));
      float far = rockFar(span.y);
      otherH = span.x;
      if (step < g_bites) {
        // The lip of a bite, from outside it.
        if (!torn && far > hit.height) { i = row; }
      } else if (step == hit.span) {
        if (torn) { i = row; }
      } else if (far > 0.0) {
        // Another block under this one: they meet in a valley where it comes up through.
        i = row;
        valley = 1.0;
        if (otherH > underH) { underH = otherH; under = row; }
      } else if (otherH > hit.height) {
        // One that stands over this face, past its foot.
        i = row;
        valley = 1.0;
        d = -far;
      }
    }
    if (i < 0 || i == hit.row) { continue; }
    vec4 q = rockRow(form, i);
    if (q.w >= ${glslFloat(BLOCK_HEADER)}) { break; }
    vec4 other = vec4(q.xyz, rockFacing(q));
    if (own) {
      if (other.w < 0.0) { continue; }
      otherH = (q.w - dot(q.xyz, g_eye)) / other.w;
    }
    if (d < 0.0) {
      vec3 apart = rockOut(other) - way;
      d = abs(otherH - hit.height) * inversesqrt(max(dot(apart, apart), 0.0004));
    }
    if (d < ${glslFloat(EDGE_REACH)}) {
      float past = rockTag(other);
      rockEdge(d, fract((tag + past) * 7.31 + tag * past * 53.7), valley, other);
    }
  }
}`;
