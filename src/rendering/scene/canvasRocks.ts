/**
 * Rocks in the Canvas 2D twin: the faces a turned body shows (`rockFacets`)
 * filled with the light the WebGL2 shader gives them, then the seams that burn
 * along their edges, the cracks and bites of damage, the rim, the crystal's
 * core, a hit's flash and scorch, and the shadows. Stone and metal wear the light and dark of
 * their carved skin as a pattern; the shader's per-pixel light over it is its own alone.
 */

import { burstLightOn, rockBurstLight } from './burstLights';
import { colorStyle, type SceneCanvasContext } from './canvasStyle';
import {
  ROCK_BITE_TAG,
  ROCK_MATRIX_TAG,
  rockHash,
  type Turn,
  turned,
  unturned,
  type Vec3,
} from './rockBodies';
import { ROCK_EDGE, type RockFacet, rockFacets } from './rockFacets';
import { posed, type RockForm, rockForms } from './rockForms';
import { rockFaceLight, rockFootShade, rockRim, rockSeam, rockTowardKey } from './rockLight';
import {
  ROCK_LIGHT,
  ROCK_MINERAL,
  ROCK_SHADOW,
  rockRimWidth,
  rockShadowDepth,
  rockSurface,
} from './rockMinerals';
import { hasSkin, RELIEF, type SkinShades, skinShades, skinSpan, skinTile } from './rockRelief';
import { rockFault, rockRiftLines, rockWearAt } from './rockRifts';
import { ROCK_ROW, type SceneFrame } from './sceneFrame';
import { KEY_LIGHT, type Rgb, SHADING } from './shading';

const L = ROCK_LIGHT;

/** The row being painted, unpacked. */
interface PlacedRock {
  x: number;
  y: number;
  size: number;
  lift: number;
  alpha: number;
  /** Where the last blow landed, in view axes, and its unit direction from the centre. */
  hit: Vec3;
  mineral: number;
  seed: number;
  damage: number;
  heat: number;
  /** How dim: harmless litter, which casts no shadow. */
  dim: number;
  /** How far (radii) the light of a blow has run through the body from `hit`; under zero, none does. */
  front: number;
  turn: Turn;
  /** Body direction damage spreads from. */
  fault: Readonly<Vec3>;
}

const rock: PlacedRock = {
  x: 0,
  y: 0,
  size: 1,
  lift: 0,
  alpha: 1,
  hit: [1, 0, 0],
  mineral: 0,
  seed: 0,
  damage: 0,
  heat: 0,
  dim: 0,
  front: -1,
  turn: [0, 0, 0, 1],
  fault: [1, 0, 0],
};
const color: Rgb = [0, 0, 0];
const burst: Rgb = [0, 0, 0];
const seam = { burn: 0, hair: 0 };
const BLACK: Readonly<Rgb> = [0, 0, 0];
/** Rocks over this radius (device pixels) show the smaller facets their faces are chipped into. */
const CHIPPED_FROM = 18;
const CHIP_CONTRAST = 0.75;
/** The mineral each tile of skin is lit as, the way in the body its grain runs, and the salt that slides it from face to face. */
const SKIN_WEARERS = [ROCK_MINERAL.metal, ROCK_MINERAL.rubble] as const;
const SKIN_GRAIN: Readonly<Vec3> = [0.36, 0.48, 0.8];
const SKIN_SALT = 420;
/** Fissures are laid over a ball this wide, and show light in them from this many device pixels across. */
const RIFT_SURFACE = 0.86;
const RIFT_LIT_FROM = 2.5;
/** Ice gone white with cracks. */
const FROSTED: Readonly<Rgb> = [0.36, 0.72, 0.92];

function read(d: Float32Array, o: number): void {
  const at = (k: number): number => d[o + k] as number;
  rock.x = at(0);
  rock.y = at(1);
  rock.size = at(2);
  rock.lift = at(3);
  rock.seed = at(5);
  rock.alpha = at(7);
  rock.hit = [at(8), at(9), at(10)];
  rock.mineral = at(12);
  rock.damage = at(14);
  rock.heat = Math.min(1, Math.max(0, at(15)));
  rock.dim = Math.max(0, -at(15));
  rock.front = at(19) > 0 ? (1 - at(19)) * L.crackSpeed : -1;
  const struck: Vec3 = [at(16), at(17), at(18)];
  rock.fault = rockFault(rock.seed, Math.hypot(...struck) > 0 ? struck : undefined);
  rock.turn = [at(20), at(21), at(22), at(23)];
}

/** The faces of the rock just read, as it is turned this very frame. */
const drawn = new Map<number, RockForm>();
/** Faces cut for a turn this near (cosine of half of it) are drawn again. */
const SAME_TURN = Math.cos(0.012 / 2);

function facetsOf(slot: number): readonly RockFacet[] {
  const { body } = rockForms.form(slot);
  let form = drawn.get(slot);
  const q = rock.turn;
  if (
    form?.body !== body ||
    Math.abs(
      form.turn[0] * q[0] + form.turn[1] * q[1] + form.turn[2] * q[2] + form.turn[3] * q[3]
    ) < SAME_TURN
  ) {
    form = posed(body, q);
    drawn.set(slot, form);
  }
  return rockFacets(form);
}

function worldX(lx: number): number {
  return rock.x + lx * rock.size;
}

function worldY(ly: number): number {
  return rock.y + ly * rock.size;
}

/** Add one polygon (corners in view axes, unit radius) to the current path, offset by (dx, dy) world units. */
function trace(ctx: SceneCanvasContext, at: readonly number[], dx: number, dy: number): void {
  for (let k = 0; k < at.length; k += 2) {
    const x = worldX(at[k] as number) + dx;
    const y = worldY(at[k + 1] as number) + dy;
    if (k === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
}

/** A light style: `c` scaled by `gain` and the rock's alpha, for additive strokes and fills. */
function light(c: Readonly<Rgb>, gain: number): string {
  const k = gain * rock.alpha * (1 - rock.dim);
  return colorStyle(c[0] * k, c[1] * k, c[2] * k);
}

/** Brightness steps the edges of a rock are stroked in: one path a step, however many edges it has. */
const EDGE_STEPS = [0.2, 0.5, 1] as const;

/** Edges of one kind waiting to be stroked, grouped by `EDGE_STEPS`; each step shines at its mean. */
class EdgeBatch {
  private readonly steps = [0, ...EDGE_STEPS].map(() => ({ at: [] as number[], total: 0 }));

  add(gain: number, ax: number, ay: number, bx: number, by: number): void {
    const step = this.steps[EDGE_STEPS.filter((from) => gain >= from).length];
    if (gain > 0 && step) {
      step.at.push(worldX(ax), worldY(ay), worldX(bx), worldY(by));
      step.total += gain;
    }
  }

  /** Stroke every step with each `[share of its gain, width]`, then empty the batch. */
  stroke(
    ctx: SceneCanvasContext,
    c: Readonly<Rgb>,
    passes: readonly (readonly [number, number])[]
  ): void {
    for (const step of this.steps) {
      const { at } = step;
      if (at.length === 0) {
        continue;
      }
      ctx.beginPath();
      for (let k = 0; k < at.length; k += 4) {
        ctx.moveTo(at[k] as number, at[k + 1] as number);
        ctx.lineTo(at[k + 2] as number, at[k + 3] as number);
      }
      const gain = step.total / (at.length / 4);
      for (const [share, width] of passes) {
        ctx.strokeStyle = light(c, gain * share);
        ctx.lineWidth = width;
        ctx.stroke();
      }
      at.length = 0;
      step.total = 0;
    }
  }
}

export class CanvasRocks {
  private readonly rims = new EdgeBatch();
  private readonly burns = new EdgeBatch();
  private readonly hairs = new EdgeBatch();
  private readonly webs = new EdgeBatch();

  private skins: readonly SkinShades[] = [];
  private readonly patterns = new Map<HTMLCanvasElement, CanvasPattern>();

  takeRelief(texels: Uint8Array): void {
    this.patterns.clear();
    this.skins = skinShades(texels, (tile) => rockSurface(SKIN_WEARERS[tile] as number).lit);
  }

  /** The soft contact shadow round each foot and the outline cast along (sx, sy). */
  paintShadows(ctx: SceneCanvasContext, frame: SceneFrame, sx: number, sy: number): void {
    const d = frame.rocks;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      read(d, o);
      if (rock.dim > 0) {
        continue;
      }
      const depth = rock.alpha * rockShadowDepth(rock.size);
      const reach = (rock.lift + ROCK_SHADOW.reach) * rock.size;
      const cx = rock.x + sx * reach * 0.3;
      const cy = rock.y + sy * reach * 0.3;
      const spread = ROCK_SHADOW.spread * rock.size;
      const contact = ctx.createRadialGradient(cx, cy, 0, cx, cy, spread);
      contact.addColorStop(0, colorStyle(0, 0, 0, ROCK_SHADOW.contact * depth));
      contact.addColorStop(ROCK_SHADOW.core, colorStyle(0, 0, 0, ROCK_SHADOW.contact * depth));
      contact.addColorStop(1, colorStyle(0, 0, 0, 0));
      ctx.fillStyle = contact;
      ctx.beginPath();
      ctx.arc(cx, cy, spread, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * depth);
      ctx.beginPath();
      for (const { points } of facetsOf(d[o + 4] as number)) {
        trace(ctx, points, sx * reach, sy * reach);
      }
      ctx.fill();
    }
  }

  paint(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const d = frame.rocks;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      read(d, o);
      const facets = facetsOf(d[o + 4] as number);
      const flash = d[o + 6] as number;
      const a = rock.alpha;
      ctx.globalCompositeOperation = 'source-over';
      for (const facet of facets) {
        this.lightFacet(frame, facet, flash);
        ctx.fillStyle = colorStyle(color[0] * a, color[1] * a, color[2] * a, a);
        ctx.beginPath();
        trace(ctx, facet.points, 0, 0);
        ctx.fill();
        // Its own color over its edge, so the floor never shows through the joins.
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = pixel * 0.6;
        ctx.stroke();
        if (rock.size / pixel > CHIPPED_FROM) {
          if (hasSkin(rock.mineral)) {
            this.wear(ctx, facet, pixel);
          } else {
            this.chip(ctx, facet);
          }
        }
      }
      ctx.save();
      ctx.beginPath();
      for (const { points } of facets) {
        trace(ctx, points, 0, 0);
      }
      ctx.clip();
      this.round(ctx);
      ctx.globalCompositeOperation = 'lighter';
      this.webs.stroke(ctx, rockSurface(rock.mineral).veinColor, [
        [0.7 + 0.5 * rock.damage, Math.max(pixel, rock.size * 0.012)],
      ]);
      this.strokeSeams(ctx, facets, pixel);
      this.strokeRifts(ctx, pixel);
      this.spot(
        ctx,
        0,
        0,
        Math.sqrt(0.07) * 1.6,
        rockSurface(rock.mineral).veinColor,
        (d[o + 13] as number) * 0.5 * (1 - 0.85 * rock.damage)
      );
      const [pitX, pitY] = rock.hit;
      const scorch = d[o + 19] as number;
      if (scorch < 0) {
        // The dent of a knock: a dark ring round crushed, pale mineral.
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = colorStyle(0, 0, 0, -scorch * 0.55 * rock.alpha);
        ctx.beginPath();
        ctx.arc(worldX(pitX), worldY(pitY), L.scarReach * 0.8 * rock.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = 'lighter';
        const { identity } = rockSurface(rock.mineral);
        this.spot(ctx, pitX, pitY, L.scarReach * 0.6, identity, -scorch * 0.8);
      }
      if (scorch > 0) {
        const reach = Math.sqrt(L.scorchSize) * 1.6;
        const { veinColor } = rockSurface(rock.mineral);
        this.spot(ctx, pitX, pitY, reach, veinColor, scorch * scorch * L.scorchGain * 0.6);
      }
      if (flash > 0) {
        const wide = Math.max(1, rock.size / L.spotFullSize);
        const bloom = (Math.sqrt(L.spotBloom) * 1.6) / wide;
        this.spot(ctx, pitX, pitY, bloom, SHADING.flashColor, flash * 0.8);
        this.spot(
          ctx,
          pitX,
          pitY,
          (Math.sqrt(L.spotCore) * 1.6) / wide,
          [1, 0.95, 0.86],
          flash * L.spotGain
        );
      }
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Lay the carved skin of stone or metal over a face, in body axes, so it rolls with the rock. */
  private wear(ctx: SceneCanvasContext, facet: RockFacet, pixel: number): void {
    const shades = this.skins[skinTile(rock.mineral)];
    if (!shades) {
      return;
    }
    const span = skinSpan(rock.size) * rock.size;
    const wanted = Math.floor(Math.log2(RELIEF.size / (span / pixel)));
    const level = Math.min(shades.length - 1, Math.max(0, wanted));
    const tile = shades[level] as HTMLCanvasElement;
    const pattern = this.patterns.get(tile) ?? ctx.createPattern(tile, 'repeat');
    if (!pattern) {
      throw new Error('No pattern for the skin of a rock');
    }
    this.patterns.set(tile, pattern);
    const length = Math.hypot(facet.gx, facet.gy, 1);
    const out: Vec3 = [-facet.gx / length, -facet.gy / length, 1 / length];
    const off = facet.c / length;
    const grain = turned(rock.turn, ...SKIN_GRAIN);
    const lean = grain[0] * out[0] + grain[1] * out[1] + grain[2] * out[2];
    const flat = grain.map((g, k) => g - (out[k] as number) * lean) as Vec3;
    const long = Math.hypot(...flat) || 1;
    const [ax, ay, az] = flat.map((c) => c / long) as Vec3;
    const step = span / tile.width;
    const slide = rockHash(rock.seed + facet.row, SKIN_SALT) * span;
    // Down the face runs `a`, across it the way square to `a` and to the way out.
    pattern.setTransform(
      new DOMMatrix([
        (out[1] * az - out[2] * ay) * step,
        (out[2] * ax - out[0] * az) * step,
        ax * step,
        ay * step,
        rock.x + out[0] * off * rock.size + ax * slide,
        rock.y + out[1] * off * rock.size + ay * slide,
      ])
    );
    ctx.globalAlpha = rock.alpha;
    ctx.fillStyle = pattern;
    ctx.beginPath();
    trace(ctx, facet.points, 0, 0);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** Break a big face into wedges round an off-centre point, each a shade lighter or darker than it. */
  private chip(ctx: SceneCanvasContext, facet: RockFacet): void {
    const { points, row } = facet;
    const count = points.length / 2;
    let cx = 0;
    let cy = 0;
    let share = 0;
    for (let k = 0; k < count; k++) {
      const weight = 0.25 + rockHash(rock.seed + row, 300 + k);
      cx += (points[k * 2] as number) * weight;
      cy += (points[k * 2 + 1] as number) * weight;
      share += weight;
    }
    cx /= share;
    cy /= share;
    for (let k = 0; k < count; k++) {
      const next = (k + 1) % count;
      const tone = rockHash(rock.seed + row, 340 + k) - 0.55;
      const c = tone > 0 ? rockSurface(rock.mineral).lit : BLACK;
      const alpha = Math.abs(tone) * CHIP_CONTRAST * rock.alpha;
      ctx.fillStyle = colorStyle(c[0] * alpha, c[1] * alpha, c[2] * alpha, alpha);
      ctx.beginPath();
      trace(
        ctx,
        [
          cx,
          cy,
          points[k * 2] as number,
          points[k * 2 + 1] as number,
          points[next * 2] as number,
          points[next * 2 + 1] as number,
        ],
        0,
        0
      );
      ctx.fill();
      if (rock.mineral === ROCK_MINERAL.ice) {
        // The web in ice runs from facet to facet.
        this.webs.add(
          0.2 + 0.5 * rockHash(rock.seed + row, 380 + k),
          cx,
          cy,
          points[k * 2] as number,
          points[k * 2 + 1] as number
        );
      }
    }
  }

  /** One mass, not a plate: lit toward the key, falling dark across to the far side. */
  private round(ctx: SceneCanvasContext): void {
    const flat = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
    const dx = (KEY_LIGHT[0] / flat) * rock.size;
    const dy = (KEY_LIGHT[1] / flat) * rock.size;
    const { lit } = rockSurface(rock.mineral);
    const across = ctx.createLinearGradient(rock.x + dx, rock.y + dy, rock.x - dx, rock.y - dy);
    const a = 0.3 * rock.alpha;
    across.addColorStop(0, colorStyle(lit[0] * a, lit[1] * a, lit[2] * a, a));
    across.addColorStop(0.4, colorStyle(0, 0, 0, 0));
    across.addColorStop(1, colorStyle(0, 0, 0, 0.5 * rock.alpha));
    ctx.fillStyle = across;
    ctx.fillRect(rock.x - rock.size, rock.y - rock.size, rock.size * 2, rock.size * 2);
  }

  /** The color of one whole facet, as the shader lights its middle. */
  private lightFacet(frame: SceneFrame, face: RockFacet, flash: number): void {
    const surface = rockSurface(rock.mineral);
    const length = Math.hypot(face.gx, face.gy, 1);
    const nx = -face.gx / length;
    const ny = -face.gy / length;
    const nz = 1 / length;
    const { x: cx, y: cy } = face;
    const height = face.gx * cx + face.gy * cy + face.c;
    const bite = face.tag >= ROCK_BITE_TAG;
    const tone = face.tag - Math.floor(face.tag);
    rockFaceLight(rock.mineral, nx, ny, nz, tone, color);
    if (!bite && face.tag >= ROCK_MATRIX_TAG) {
      for (const c of [0, 1, 2] as const) {
        color[c] = surface.deep[c] * (0.7 + 0.8 * tone) + color[c] * 0.12;
      }
    }
    const ice = rock.mineral === ROCK_MINERAL.ice;
    if (ice) {
      // It frosts a little as it fails.
      const frost = 0.25 * rock.damage * (0.4 + 0.6 * tone);
      for (const c of [0, 1, 2] as const) {
        color[c] += (FROSTED[c] - color[c]) * frost;
      }
    }
    // The floor throws a little of the mineral's own light back on the faces turned from the key.
    const back = 0.25 + 1.1 * Math.max(0, -rockTowardKey(nx, ny));
    for (const c of [0, 1, 2] as const) {
      color[c] += surface.fill[c] * back;
    }
    const shade =
      rockFootShade(height) *
      (1 - (ice ? 0 : L.damageDim) * rock.damage) *
      (1 - surface.grit * 0.5);
    const depth = Math.hypot(cx, cy, height);
    const deep = bite ? Math.min(1, Math.max(0, (0.86 - depth) / 0.44)) * L.biteGlow * 0.6 : 0;
    burstLightOn(
      frame.burstLights,
      frame.burstLightCount,
      worldX(cx),
      worldY(cy),
      nx,
      ny,
      nz,
      burst
    );
    rockBurstLight(burst, surface.lit);
    // The blow lights the faces near it that turn its way.
    const dx = rock.hit[0] * L.spillOut - cx;
    const dy = rock.hit[1] * L.spillOut - cy;
    const dz = rock.hit[2] + L.spillHeight - height;
    const far = Math.hypot(dx, dy, dz);
    const facing = Math.max(0, (-face.gx * dx - face.gy * dy + dz) / (length * far));
    const spill =
      flash * L.spillGain * facing * Math.exp(-(far * far) / (L.spillReach * L.spillReach));
    let before = 0;
    for (const c of [0, 1, 2] as const) {
      const own = Math.min(1.2, bite ? surface.deep[c] * 0.8 + color[c] * 0.3 : color[c] * shade);
      const blaze = SHADING.flashColor[c] + (surface.identity[c] - SHADING.flashColor[c]) * 0.75;
      const self = (own + surface.veinColor[c] * deep) * (1 + L.heatLift * rock.heat);
      before = Math.max(before, self);
      color[c] = self + (blaze * spill + burst[c] * L.burstGain) * (1 + L.heatLift * rock.heat);
    }
    // Thrown light fills a face up to its cap in its own hue, as the shader does.
    const peak = Math.max(color[0], color[1], color[2]);
    const most = Math.min(L.thrownPeak, before * L.thrownLift + L.thrownFloor);
    const kept = Math.min(1, Math.max(before, most) / Math.max(peak, 1e-4));
    for (const c of [0, 1, 2] as const) {
      color[c] *= kept * (1 - rock.dim);
    }
  }

  /** The burning seams, the faint ones, and the rim along the outline. */
  private strokeSeams(ctx: SceneCanvasContext, facets: readonly RockFacet[], pixel: number): void {
    const surface = rockSurface(rock.mineral);
    const sizePx = rock.size / pixel;
    const fine = Math.min(
      1,
      Math.max(0, (sizePx - L.hairFromPixels) / (L.hairFullPixels - L.hairFromPixels))
    );
    const rimWide = rockRimWidth(sizePx) * pixel;
    for (const { points, across, tag, gx, gy, c } of facets) {
      const count = across.length;
      for (let k = 0; k < count; k++) {
        const other = across[k] as number;
        // Each inner seam belongs to two faces; the one with the lower tag strokes it.
        if (other === ROCK_EDGE.hidden || (other >= 0 && other < tag)) {
          continue;
        }
        const ax = points[k * 2] as number;
        const ay = points[k * 2 + 1] as number;
        const bx = points[((k + 1) % count) * 2] as number;
        const by = points[((k + 1) % count) * 2 + 1] as number;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if (other === ROCK_EDGE.outline) {
          const r = Math.hypot(mx, my) || 1;
          this.rims.add(rockRim(rock.mineral, mx / r, my / r), ax, ay, bx, by);
          continue;
        }
        const wear = rockWearAt(
          rock.fault,
          unturned(rock.turn, mx, my, gx * mx + gy * my + c),
          rock.damage
        );
        const valley = other === ROCK_EDGE.valley;
        rockSeam(rock.mineral, tag, valley ? 0.5 : other, valley, wear + rock.heat, seam);
        if (rock.front >= 0) {
          // The light of a blow runs through the body along its seams.
          const behind = rock.front - Math.hypot(mx - rock.hit[0], my - rock.hit[1]);
          const lit =
            behind < 0
              ? Math.exp(-((behind / 0.15) ** 2))
              : Math.exp(-behind / 0.7) * Math.exp(-Math.max(0, rock.front - 2.2) / 1.5);
          seam.burn = Math.max(seam.burn, lit);
        }
        if (rock.mineral === ROCK_MINERAL.crystal) {
          // A crystal's light goes out as it fails.
          seam.burn *= 1 - 0.7 * Math.min(1, wear);
          seam.hair *= 1 - 0.7 * Math.min(1, wear);
        }
        if (seam.burn > 0) {
          this.burns.add(seam.burn * (1 + L.heatVein * rock.heat) * 0.8, ax, ay, bx, by);
        } else {
          this.hairs.add(seam.hair * fine * 0.5, ax, ay, bx, by);
        }
      }
    }
    const width = Math.max(pixel, surface.veinWidth * (0.8 + 0.4 * rock.damage) * rock.size);
    this.rims.stroke(ctx, surface.identity, [
      [0.08, rimWide * 5],
      [0.14, rimWide * 2.6],
      [0.5, rimWide],
    ]);
    this.burns.stroke(ctx, surface.veinColor, [
      [0.2, width * L.veinGlow],
      [1, width],
    ]);
    this.hairs.stroke(ctx, surface.veinColor, [[1, pixel]]);
  }

  /** The fissures damage opens: a dark cut with the light of the rock's heart along its bottom. */
  private strokeRifts(ctx: SceneCanvasContext, pixel: number): void {
    if (rock.damage <= 0) {
      return;
    }
    const { depth, deep } = rockSurface(rock.mineral);
    const wide = 2 * rock.size;
    const cuts = rockRiftLines(rock.seed, rock.fault, rock.damage, RIFT_SURFACE)
      .map((line) => {
        const a = turned(rock.turn, ...line.a);
        const b = turned(rock.turn, ...line.b);
        // Squeezed thin toward the outline, where the rock turns away.
        return {
          a,
          b,
          half: line.half * Math.min(1, (a[2] + b[2]) / (2 * RIFT_SURFACE)),
        };
      })
      .filter((cut) => cut.a[2] > 0.1 && cut.b[2] > 0.1);
    const stroke = (cut: (typeof cuts)[number], width: number): void => {
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(worldX(cut.a[0]), worldY(cut.a[1]));
      ctx.lineTo(worldX(cut.b[0]), worldY(cut.b[1]));
      ctx.stroke();
    };
    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'source-over';
    const a = rock.alpha;
    ctx.strokeStyle = colorStyle(deep[0] * 0.3 * a, deep[1] * 0.3 * a, deep[2] * 0.3 * a, a);
    for (const cut of cuts) {
      stroke(cut, Math.max(pixel, cut.half * wide));
    }
    // Square ends: round ones would lie over each other and shine as beads.
    ctx.lineCap = 'butt';
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = light(depth, (0.25 + 0.4 * rock.damage) * (1 + rock.heat));
    for (const cut of cuts) {
      if (cut.half * wide > RIFT_LIT_FROM * pixel) {
        stroke(cut, cut.half * wide * 0.3);
      }
    }
  }

  /** A soft round light at view point (lx, ly), `reach` radii wide. */
  private spot(
    ctx: SceneCanvasContext,
    lx: number,
    ly: number,
    reach: number,
    c: Readonly<Rgb>,
    gain: number
  ): void {
    if (gain <= 0) {
      return;
    }
    const x = worldX(lx);
    const y = worldY(ly);
    const radius = reach * rock.size;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, light(c, gain));
    glow.addColorStop(0.4, light(c, gain * 0.45));
    glow.addColorStop(1, light(c, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}
