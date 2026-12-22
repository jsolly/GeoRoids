/**
 * Rocks in the Canvas 2D twin: the faces their planes cut (`rockFaces`) filled
 * with the light the WebGL2 shader gives them, then the seams that burn along
 * their edges, the cracks and bites of damage, the rim, the crystal's core, a
 * hit's flash and scorch, and the shadows. The per-pixel grain, veils and pits
 * are the shader's alone.
 */

import { burstLightOn } from './burstLights';
import { colorStyle, type SceneCanvasContext } from './canvasStyle';
import { rockCrackSegments, rockFaultAngle, rockFaultSpread } from './rockCracks';
import {
  ROCK_BITE_TAG,
  ROCK_MATRIX_TAG,
  type RockFace,
  type RockForm,
  rockFaces,
  rockForms,
  rockPlaneTag,
  rockValley,
} from './rockForms';
import { rockFaceLight, rockFootShade, rockRim, rockSeam } from './rockLight';
import { ROCK_LIGHT, ROCK_SHADOW, rockRimWidth, rockSurface } from './rockMinerals';
import { ROCK_ROW, type SceneFrame } from './sceneFrame';
import { type Rgb, SHADING } from './shading';

const L = ROCK_LIGHT;

/** The row being painted, unpacked, with the turn and squash that place a rock-local point. */
interface PlacedRock {
  x: number;
  y: number;
  size: number;
  cos: number;
  sin: number;
  alpha: number;
  hitX: number;
  hitY: number;
  squash: number;
  mineral: number;
  seed: number;
  damage: number;
  heat: number;
  /** Direction damage spreads from (radians). */
  fault: number;
}

const rock: PlacedRock = {
  x: 0,
  y: 0,
  size: 1,
  cos: 1,
  sin: 0,
  alpha: 1,
  hitX: 1,
  hitY: 0,
  squash: 0,
  mineral: 0,
  seed: 0,
  damage: 0,
  heat: 0,
  fault: 0,
};
const color: Rgb = [0, 0, 0];
const burst: Rgb = [0, 0, 0];
const seam = { burn: 0, hair: 0 };

function read(d: Float32Array, o: number): void {
  const angle = d[o + 3] as number;
  rock.x = d[o] as number;
  rock.y = d[o + 1] as number;
  rock.size = d[o + 2] as number;
  rock.cos = Math.cos(angle);
  rock.sin = Math.sin(angle);
  rock.seed = d[o + 5] as number;
  rock.alpha = d[o + 7] as number;
  rock.damage = d[o + 8] as number;
  rock.hitX = d[o + 9] as number;
  rock.hitY = d[o + 10] as number;
  rock.squash = d[o + 11] as number;
  rock.mineral = d[o + 12] as number;
  rock.heat = Math.min(1, Math.max(0, d[o + 15] as number));
  rock.fault = rockFaultAngle(rock.seed, d[o + 16] as number, d[o + 17] as number);
}

function worldX(lx: number, ly: number): number {
  const along = (lx * rock.hitX + ly * rock.hitY) * rock.squash;
  const x = lx - rock.hitX * along;
  const y = ly - rock.hitY * along;
  return rock.x + (rock.cos * x - rock.sin * y) * rock.size;
}

function worldY(lx: number, ly: number): number {
  const along = (lx * rock.hitX + ly * rock.hitY) * rock.squash;
  const x = lx - rock.hitX * along;
  const y = ly - rock.hitY * along;
  return rock.y + (rock.sin * x + rock.cos * y) * rock.size;
}

/** Add one face to the current path, offset by (dx, dy) world units. */
function trace(ctx: SceneCanvasContext, face: RockFace, dx: number, dy: number): void {
  const at = face.points;
  for (let k = 0; k < at.length; k += 2) {
    const x = worldX(at[k] as number, at[k + 1] as number) + dx;
    const y = worldY(at[k] as number, at[k + 1] as number) + dy;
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
  const k = gain * rock.alpha;
  return colorStyle(c[0] * k, c[1] * k, c[2] * k);
}

export class CanvasRocks {
  /** The soft contact shadow round each foot and the outline cast along (sx, sy). */
  paintShadows(ctx: SceneCanvasContext, frame: SceneFrame, sx: number, sy: number): void {
    const d = frame.rocks;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      read(d, o);
      const reach = ((d[o + 14] as number) + ROCK_SHADOW.reach) * rock.size;
      const cx = rock.x + sx * reach * 0.3;
      const cy = rock.y + sy * reach * 0.3;
      const spread = ROCK_SHADOW.spread * rock.size;
      const contact = ctx.createRadialGradient(cx, cy, 0, cx, cy, spread);
      contact.addColorStop(0, colorStyle(0, 0, 0, ROCK_SHADOW.contact * rock.alpha));
      contact.addColorStop(0.45, colorStyle(0, 0, 0, ROCK_SHADOW.contact * rock.alpha));
      contact.addColorStop(1, colorStyle(0, 0, 0, 0));
      ctx.fillStyle = contact;
      ctx.beginPath();
      ctx.arc(cx, cy, spread, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * rock.alpha);
      ctx.beginPath();
      for (const face of rockFaces(rockForms.form(d[o + 4] as number))) {
        trace(ctx, face, sx * reach, sy * reach);
      }
      ctx.fill();
    }
  }

  paint(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const d = frame.rocks;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      read(d, o);
      const form = rockForms.form(d[o + 4] as number);
      const faces = rockFaces(form);
      const flash = d[o + 6] as number;
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = pixel * 0.8;
      for (const face of faces) {
        this.lightFace(frame, face, flash);
        const a = rock.alpha;
        const style = colorStyle(color[0] * a, color[1] * a, color[2] * a, a);
        ctx.fillStyle = style;
        ctx.strokeStyle = style;
        ctx.beginPath();
        trace(ctx, face, 0, 0);
        ctx.fill();
        // A hairline in the same color closes antialiasing seams between faces.
        ctx.stroke();
      }
      ctx.save();
      ctx.beginPath();
      for (const face of faces) {
        trace(ctx, face, 0, 0);
      }
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      this.strokeSeams(ctx, form, faces, pixel);
      this.strokeCracks(ctx, pixel);
      this.spot(
        ctx,
        0,
        0,
        Math.sqrt(0.07) * 1.6,
        rockSurface(rock.mineral).veinColor,
        (d[o + 13] as number) * 0.5
      );
      const inset = (d[o + 19] as number) - 0.05;
      const pitX = rock.hitX * inset;
      const pitY = rock.hitY * inset;
      const scorch = d[o + 18] as number;
      if (scorch > 0) {
        const reach = Math.sqrt(L.scorchSize) * 1.6;
        this.spot(ctx, pitX, pitY, reach, SHADING.flashColor, scorch * scorch * L.scorchGain * 0.6);
      }
      if (flash > 0) {
        this.spot(ctx, pitX, pitY, Math.sqrt(L.spotBloom) * 1.6, SHADING.flashColor, flash * 0.8);
        this.spot(
          ctx,
          pitX,
          pitY,
          Math.sqrt(L.spotCore) * 1.6,
          [1, 0.95, 0.86],
          flash * L.spotGain
        );
      }
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** The color of one whole face, as the shader lights its middle. */
  private lightFace(frame: SceneFrame, face: RockFace, flash: number): void {
    const surface = rockSurface(rock.mineral);
    const length = Math.hypot(face.gx, face.gy, 1);
    const nx = (-rock.cos * face.gx + rock.sin * face.gy) / length;
    const ny = (-rock.sin * face.gx - rock.cos * face.gy) / length;
    const nz = 1 / length;
    let cx = 0;
    let cy = 0;
    const count = face.points.length / 2;
    for (let k = 0; k < count; k++) {
      cx += (face.points[k * 2] as number) / count;
      cy += (face.points[k * 2 + 1] as number) / count;
    }
    const height = face.gx * cx + face.gy * cy + face.c;
    const bite = face.tag >= ROCK_BITE_TAG;
    const tone = face.tag - Math.floor(face.tag);
    rockFaceLight(rock.mineral, nx, ny, nz, tone, color);
    if (!bite && face.tag >= ROCK_MATRIX_TAG) {
      for (const c of [0, 1, 2] as const) {
        color[c] = surface.deep[c] * (0.7 + 0.8 * tone) + color[c] * 0.12;
      }
    }
    const shade =
      rockFootShade(height) * (1 - L.damageDim * rock.damage) * (1 - surface.grit * 0.5);
    const deep = bite ? Math.max(0, 1 - height / L.biteDepth) ** 2 * L.biteGlow * 0.6 : 0;
    burstLightOn(
      frame.burstLights,
      frame.burstLightCount,
      worldX(cx, cy),
      worldY(cx, cy),
      nx,
      ny,
      nz,
      burst
    );
    // The blow lights the faces near it that turn its way.
    const dx = rock.hitX * L.spillOut - cx;
    const dy = rock.hitY * L.spillOut - cy;
    const dz = L.spillHeight - height * 0.5;
    const far = Math.hypot(dx, dy, dz);
    const facing = Math.max(0, (-face.gx * dx - face.gy * dy + dz) / (length * far));
    const spill =
      flash * L.spillGain * facing * Math.exp(-(far * far) / (L.spillReach * L.spillReach));
    for (const c of [0, 1, 2] as const) {
      const own = Math.min(1.12, bite ? surface.deep[c] * 0.8 + color[c] * 0.3 : color[c] * shade);
      const blaze = SHADING.flashColor[c] + (surface.identity[c] - SHADING.flashColor[c]) * 0.75;
      color[c] =
        (own +
          surface.veinColor[c] * deep +
          blaze * spill +
          burst[c] * (surface.lit[c] * 0.88 + 0.12) * L.burstGain) *
        (1 + L.heatLift * rock.heat);
    }
  }

  /** The burning seams, the faint ones, and the rim along the outline. */
  private strokeSeams(
    ctx: SceneCanvasContext,
    form: RockForm,
    faces: readonly RockFace[],
    pixel: number
  ): void {
    const surface = rockSurface(rock.mineral);
    const sizePx = rock.size / pixel;
    const fine = Math.min(
      1,
      Math.max(0, (sizePx - L.hairFromPixels) / (L.hairFullPixels - L.hairFromPixels))
    );
    const rimWide = rockRimWidth(sizePx) * pixel;
    for (const face of faces) {
      const count = face.across.length;
      for (let k = 0; k < count; k++) {
        const other = face.across[k] as number;
        // Each inner seam belongs to two faces; the lower plane strokes it.
        if (other === face.plane || (other >= 0 && other < face.plane)) {
          continue;
        }
        const ax = face.points[k * 2] as number;
        const ay = face.points[k * 2 + 1] as number;
        const bx = face.points[((k + 1) % count) * 2] as number;
        const by = face.points[((k + 1) % count) * 2 + 1] as number;
        ctx.beginPath();
        ctx.moveTo(worldX(ax, ay), worldY(ax, ay));
        ctx.lineTo(worldX(bx, by), worldY(bx, by));
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if (other < 0) {
          const r = Math.hypot(mx, my) || 1;
          const rim = rockRim(
            rock.mineral,
            (rock.cos * mx - rock.sin * my) / r,
            (rock.sin * mx + rock.cos * my) / r
          );
          this.strokeLight(ctx, surface.identity, rim * 0.2, rimWide * 3);
          this.strokeLight(ctx, surface.identity, rim * 0.5, rimWide);
          continue;
        }
        const wear = rock.damage * rockFaultSpread(rock.fault, mx, my, rock.damage);
        rockSeam(
          rock.mineral,
          rockPlaneTag(form, face.plane),
          rockPlaneTag(form, other),
          rockValley(form, face.plane, other),
          wear + rock.heat,
          seam
        );
        if (seam.burn > 0) {
          const width = Math.max(pixel, surface.veinWidth * (0.8 + 0.4 * wear) * rock.size);
          const burn = seam.burn * (1 + L.heatVein * rock.heat) * 0.8;
          this.strokeLight(ctx, surface.veinColor, burn * 0.2, width * L.veinGlow);
          this.strokeLight(ctx, surface.veinColor, burn, width);
        } else if (seam.hair * fine > 0) {
          this.strokeLight(ctx, surface.veinColor, seam.hair * fine * 0.5, pixel);
        }
      }
    }
  }

  private strokeCracks(ctx: SceneCanvasContext, pixel: number): void {
    if (rock.damage <= 0 && rock.heat <= 0) {
      return;
    }
    const hot = rockSurface(rock.mineral).veinColor;
    const segments = rockCrackSegments(rock.seed);
    for (let i = 0; i < segments.length; i += 4) {
      const ax = segments[i] as number;
      const ay = segments[i + 1] as number;
      const bx = segments[i + 2] as number;
      const by = segments[i + 3] as number;
      const spread = rockFaultSpread(rock.fault, (ax + bx) / 2, (ay + by) / 2, rock.damage);
      const open = Math.min(1, rock.damage * spread * 1.1 + rock.heat);
      if (open <= 0.05) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(worldX(ax, ay), worldY(ax, ay));
      ctx.lineTo(worldX(bx, by), worldY(bx, by));
      const width = Math.max(pixel, L.crackWidth * (0.25 + 1.3 * open) * rock.size);
      this.strokeLight(ctx, hot, L.crackGain * open * 0.8, width);
    }
  }

  private strokeLight(
    ctx: SceneCanvasContext,
    c: Readonly<Rgb>,
    gain: number,
    width: number
  ): void {
    ctx.strokeStyle = light(c, gain);
    ctx.lineWidth = width;
    ctx.stroke();
  }

  /** A soft round light at rock-local (lx, ly), `reach` radii wide. */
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
    const x = worldX(lx, ly);
    const y = worldY(lx, ly);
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
