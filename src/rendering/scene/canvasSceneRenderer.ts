/**
 * The Canvas 2D twin of the WebGL2 world renderer. It paints the same
 * `SceneFrame` rows with the same shading functions, facet by facet, so a
 * browser without WebGL2, a lost GL context and the Node (Cairo) Wiki media
 * recorder all show the same lit scene. It is deterministic: it reads no clock
 * and no random source beyond the frame it is given.
 */

import { type MeshEntry, meshAtlas } from './meshes';
import { MESH_FLOATS_PER_VERTEX } from './meshGeometry';
import { PARTICLE_FLOATS, PARTICLE_KIND, particlePositionAt, particleSizeAt } from './particles';
import { ROCK_FACETS_PER_VERTEX, rockCorner } from './rockGeometry';
import {
  CONTOUR_INDEX_EVERY,
  CONTOUR_INK,
  LINE_ROW,
  MESH_ROW,
  ROCK_ROW,
  type SceneFrame,
} from './sceneFrame';
import {
  facetJitter,
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  SHADING,
  SHADOW_DIRECTION,
  shadeFacet,
  tonemapShoulder,
} from './shading';

export type SceneCanvasContext = Pick<
  CanvasRenderingContext2D,
  | 'arc'
  | 'beginPath'
  | 'closePath'
  | 'createRadialGradient'
  | 'fillRect'
  | 'fillStyle'
  | 'globalAlpha'
  | 'globalCompositeOperation'
  | 'lineCap'
  | 'lineJoin'
  | 'lineTo'
  | 'lineWidth'
  | 'moveTo'
  | 'restore'
  | 'save'
  | 'setTransform'
  | 'strokeStyle'
> & {
  fill(): void;
  stroke(): void;
};

const VOID_STYLE = '#000011';
const colorStyles = new Map<number, string>();

/** Display color (0..1+, tonemapped) as a cached CSS color string. */
function colorStyle(r: number, g: number, b: number, alpha = 1): string {
  const ri = Math.round(Math.min(1, Math.max(0, tonemapShoulder(r))) * 255);
  const gi = Math.round(Math.min(1, Math.max(0, tonemapShoulder(g))) * 255);
  const bi = Math.round(Math.min(1, Math.max(0, tonemapShoulder(b))) * 255);
  const ai = Math.round(Math.min(1, Math.max(0, alpha)) * 100);
  const key = ((ri * 256 + gi) * 256 + bi) * 101 + ai;
  let style = colorStyles.get(key);
  if (!style) {
    if (colorStyles.size > 8192) {
      colorStyles.clear();
    }
    style = ai === 100 ? `rgb(${ri},${gi},${bi})` : `rgba(${ri},${gi},${bi},${ai / 100})`;
    colorStyles.set(key, style);
  }
  return style;
}

const corner0: [number, number, number, number] = [0, 0, 0, 0];
const corner1: [number, number, number, number] = [0, 0, 0, 0];
const corner2: [number, number, number, number] = [0, 0, 0, 0];
const surface: ResolvedSurface = { base: [0, 0, 0], gloss: 0, emissive: [0, 0, 0] };
const shaded: Rgb = [0, 0, 0];
const identity: Rgb = [0, 0, 0];

export class CanvasSceneRenderer {
  /**
   * Paint `frame` into `ctx`, whose backing store is `pixelRatio` device pixels per
   * CSS pixel. Leaves the context transform at identity.
   */
  render(ctx: SceneCanvasContext, frame: SceneFrame, pixelRatio: number): void {
    const view = frame.view;
    ctx.save();
    try {
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = VOID_STYLE;
      ctx.fillRect(0, 0, view.width, view.height);
      const scale = pixelRatio * view.zoom;
      ctx.setTransform(
        scale,
        0,
        0,
        scale,
        pixelRatio * (view.width / 2 - view.centerX * view.zoom),
        pixelRatio * (view.height / 2 - view.centerY * view.zoom)
      );
      const pixel = 1 / scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      this.paintContours(ctx, frame, pixel);
      this.paintLines(ctx, frame.floorLines, frame.floorLineCount, pixel);
      this.paintShadows(ctx, frame);
      this.paintRocks(ctx, frame, pixel);
      this.paintMeshes(ctx, frame, pixel);
      this.paintLines(ctx, frame.lines, frame.lineCount, pixel);
      this.paintParticles(ctx, frame, pixel);
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      this.paintVignette(ctx, frame);
    } finally {
      ctx.restore();
    }
  }

  private paintContours(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const ink = CONTOUR_INK;
    const [r, g, b] = ink.color;
    ctx.lineWidth = Math.max(ink.halfWidth * 2, pixel);
    for (const layer of frame.contours) {
      if (layer.segments.length === 0) {
        continue;
      }
      const alpha = layer.index % CONTOUR_INDEX_EVERY === 0 ? ink.indexAlpha : ink.alpha;
      ctx.strokeStyle = colorStyle(r, g, b, alpha);
      ctx.beginPath();
      for (const segment of layer.segments) {
        ctx.moveTo(segment.ax, segment.ay);
        ctx.lineTo(segment.bx, segment.by);
      }
      ctx.stroke();
    }
    const focus = frame.contourFocus;
    if (focus.strength <= 0) {
      return;
    }
    // Contour lock: the same gaussian brightening as the GL line shader, in three bands.
    const radius2 = ink.lockRadius * ink.lockRadius;
    ctx.globalCompositeOperation = 'lighter';
    for (const band of [0.25, 0.55, 0.85]) {
      const reach2 = -Math.log(band) * radius2;
      const lock = band * focus.strength;
      const mix = lock * ink.lockColorMix;
      ctx.strokeStyle = colorStyle(
        r + (focus.color[0] - r) * mix,
        g + (focus.color[1] - g) * mix,
        b + (focus.color[2] - b) * mix,
        ink.alpha * ink.lockGain * lock * 0.6
      );
      ctx.beginPath();
      for (const layer of frame.contours) {
        for (const segment of layer.segments) {
          const mx = (segment.ax + segment.bx) / 2 - focus.x;
          const my = (segment.ay + segment.by) / 2 - focus.y;
          if (mx * mx + my * my <= reach2) {
            ctx.moveTo(segment.ax, segment.ay);
            ctx.lineTo(segment.bx, segment.by);
          }
        }
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private paintLines(
    ctx: SceneCanvasContext,
    rows: Float32Array,
    count: number,
    pixel: number
  ): void {
    for (let i = 0; i < count; i++) {
      const o = i * LINE_ROW;
      const halfWidth = rows[o + 4] as number;
      const glow = rows[o + 5] as number;
      const r = rows[o + 6] as number;
      const g = rows[o + 7] as number;
      const b = rows[o + 8] as number;
      const alpha = rows[o + 9] as number;
      const occlusion = rows[o + 10] as number;
      const ax = rows[o] as number;
      const ay = rows[o + 1] as number;
      const bx = rows[o + 2] as number;
      const by = rows[o + 3] as number;
      if (glow > 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineWidth = Math.max((halfWidth + glow) * 2, pixel);
        ctx.strokeStyle = colorStyle(r, g, b, alpha * CONTOUR_INK.glowAlpha);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx + (ax === bx && ay === by ? pixel * 0.01 : 0), by);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = occlusion > 0.5 ? 'source-over' : 'lighter';
      ctx.lineWidth = Math.max(halfWidth * 2, pixel);
      ctx.strokeStyle = colorStyle(r, g, b, Math.min(1, alpha));
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx + (ax === bx && ay === by ? pixel * 0.01 : 0), by);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private paintShadows(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const [sx, sy] = SHADOW_DIRECTION;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      const d = frame.rocks;
      const size = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const count = d[o + 4] as number;
      const lift = d[o + 14] as number;
      const x = (d[o] as number) + sx * lift * size;
      const y = (d[o + 1] as number) + sy * lift * size;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * (d[o + 7] as number));
      ctx.beginPath();
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2;
        const radius = (d[o + 16 + k] as number) * size;
        const lx = Math.cos(a) * radius;
        const ly = Math.sin(a) * radius;
        const px = x + cos * lx - sin * ly;
        const py = y + sin * lx + cos * ly;
        if (k === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.closePath();
      ctx.fill();
    }
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      const d = frame.meshes;
      const base = d[o + 4] as number;
      const entry = entryAt(base);
      const scale = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const lift = d[o + 7] as number;
      const x = (d[o] as number) + sx * lift * scale;
      const y = (d[o + 1] as number) + sy * lift * scale;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const outline = entry.silhouette;
      ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * (d[o + 15] as number));
      ctx.beginPath();
      for (let k = 0; k < outline.length; k += 2) {
        const lx = (outline[k] as number) * scale;
        const ly = (outline[k + 1] as number) * scale;
        const px = x + cos * lx - sin * ly;
        const py = y + sin * lx + cos * ly;
        if (k === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.closePath();
      ctx.fill();
    }
  }

  private paintRocks(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const d = frame.rocks;
    ctx.lineWidth = pixel * 0.8;
    for (let i = 0; i < frame.rockCount; i++) {
      const o = i * ROCK_ROW;
      const x = d[o] as number;
      const y = d[o + 1] as number;
      const size = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const count = d[o + 4] as number;
      const seed = d[o + 5] as number;
      const flash = d[o + 6] as number;
      const alpha = d[o + 7] as number;
      identity[0] = d[o + 8] as number;
      identity[1] = d[o + 9] as number;
      identity[2] = d[o + 10] as number;
      const gloss = d[o + 11] as number;
      const albedo = d[o + 12] as number;
      const glow = d[o + 13] as number;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const facets = count * ROCK_FACETS_PER_VERTEX;
      for (let facet = 0; facet < facets; facet++) {
        rockCorner(d, o + 16, count, facet, 0, corner0);
        rockCorner(d, o + 16, count, facet, 1, corner1);
        rockCorner(d, o + 16, count, facet, 2, corner2);
        const jitter = facetJitter(seed, facet);
        resolveSurface(0, jitter, identity, albedo, gloss, glow, surface);
        this.fillFacet(ctx, x, y, size, cos, sin, 0, 0, surface, flash, alpha);
      }
    }
  }

  private paintMeshes(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const atlas = meshAtlas();
    const vertices = atlas.vertices;
    const d = frame.meshes;
    ctx.lineWidth = pixel * 0.8;
    // Painter's order by draw height, like the GL depth test: lower bodies first.
    for (let i = 0; i < frame.meshCount; i++) {
      const o = i * MESH_ROW;
      const x = d[o] as number;
      const y = d[o + 1] as number;
      const scale = d[o + 2] as number;
      const angle = d[o + 3] as number;
      const base = d[o + 4] as number;
      const count = d[o + 5] as number;
      const bank = d[o + 6] as number;
      identity[0] = d[o + 8] as number;
      identity[1] = d[o + 9] as number;
      identity[2] = d[o + 10] as number;
      const gloss = d[o + 11] as number;
      const albedo = d[o + 12] as number;
      const flash = d[o + 13] as number;
      const glow = d[o + 14] as number;
      const alpha = d[o + 15] as number;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);
      for (let v = 0; v < count; v += 3) {
        const at = (base + v) * MESH_FLOATS_PER_VERTEX;
        readMeshCorner(vertices, at, cb, sb, corner0);
        readMeshCorner(vertices, at + MESH_FLOATS_PER_VERTEX, cb, sb, corner1);
        readMeshCorner(vertices, at + MESH_FLOATS_PER_VERTEX * 2, cb, sb, corner2);
        const tone = vertices[at + 7] as number;
        const material = Math.floor(tone + 0.001);
        resolveSurface(material, tone - material, identity, albedo, gloss, glow, surface);
        this.fillFacet(ctx, x, y, scale, cos, sin, cb, sb, surface, flash, alpha, vertices, at);
      }
    }
  }

  /** Shade and fill one triangle held in corner0..2 (local units, banked). */
  private fillFacet(
    ctx: SceneCanvasContext,
    x: number,
    y: number,
    scale: number,
    cos: number,
    sin: number,
    cb: number,
    sb: number,
    look: ResolvedSurface,
    flash: number,
    alpha: number,
    meshVertices?: Float32Array,
    at = 0
  ): void {
    let nx: number;
    let ny: number;
    let nz: number;
    if (meshVertices) {
      // Static meshes carry their face normal; bank it like the corners.
      const lx = meshVertices[at + 4] as number;
      const ly = meshVertices[at + 5] as number;
      const lz = meshVertices[at + 6] as number;
      nx = lx;
      ny = cb * ly - sb * lz;
      nz = sb * ly + cb * lz;
    } else {
      const ux = corner1[0] - corner0[0];
      const uy = corner1[1] - corner0[1];
      const uz = corner1[2] - corner0[2];
      const vx = corner2[0] - corner0[0];
      const vy = corner2[1] - corner0[1];
      const vz = corner2[2] - corner0[2];
      nx = uy * vz - uz * vy;
      ny = uz * vx - ux * vz;
      nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      const sign = nz < 0 ? -1 : 1;
      nx = (nx / length) * sign;
      ny = (ny / length) * sign;
      nz = (nz / length) * sign;
    }
    const wx = cos * nx - sin * ny;
    const wy = sin * nx + cos * ny;
    const edge = (corner0[3] + corner1[3] + corner2[3]) / 3;
    shadeFacet(
      {
        nx: wx,
        ny: wy,
        nz,
        base: look.base,
        gloss: look.gloss,
        edge,
        identity,
        rimStrength: 1,
        flash,
        emissive: look.emissive,
      },
      shaded
    );
    const style = colorStyle(shaded[0] * alpha, shaded[1] * alpha, shaded[2] * alpha, alpha);
    ctx.fillStyle = style;
    ctx.strokeStyle = style;
    ctx.beginPath();
    ctx.moveTo(
      x + (cos * corner0[0] - sin * corner0[1]) * scale,
      y + (sin * corner0[0] + cos * corner0[1]) * scale
    );
    ctx.lineTo(
      x + (cos * corner1[0] - sin * corner1[1]) * scale,
      y + (sin * corner1[0] + cos * corner1[1]) * scale
    );
    ctx.lineTo(
      x + (cos * corner2[0] - sin * corner2[1]) * scale,
      y + (sin * corner2[0] + cos * corner2[1]) * scale
    );
    ctx.closePath();
    ctx.fill();
    // A hairline in the same color closes antialiasing seams between facets.
    ctx.stroke();
  }

  private paintParticles(ctx: SceneCanvasContext, frame: SceneFrame, pixel: number): void {
    const ring = frame.particles;
    const d = ring.data;
    const time = frame.time;
    for (let i = ring.tail; i !== ring.head; i = (i + 1) % ring.capacity) {
      const o = i * PARTICLE_FLOATS;
      const t0 = d[o + 4] as number;
      const life = d[o + 5] as number;
      const age = time - t0;
      if (age < 0 || age > life || life <= 0) {
        continue;
      }
      const progress = age / life;
      const drag = d[o + 13] as number;
      const vx = d[o + 2] as number;
      const vy = d[o + 3] as number;
      const x = particlePositionAt(d[o] as number, vx, drag, age);
      const y = particlePositionAt(d[o + 1] as number, vy, drag, age);
      const size = Math.max(
        pixel,
        particleSizeAt(d[o + 6] as number, d[o + 7] as number, progress)
      );
      const kind = d[o + 12] as number;
      const r = d[o + 8] as number;
      const g = d[o + 9] as number;
      const b = d[o + 10] as number;
      const a = d[o + 11] as number;
      const fade = 1 - progress;
      if (kind === PARTICLE_KIND.smoke) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = colorStyle(r, g, b, a * fade * Math.min(1, progress / 0.12) * 0.7);
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.globalCompositeOperation = 'lighter';
      if (kind === PARTICLE_KIND.spark) {
        const decay = Math.exp(-drag * age);
        const sx = vx * decay * 0.035;
        const sy = vy * decay * 0.035;
        ctx.lineWidth = size;
        ctx.strokeStyle = colorStyle(r, g, b, a * fade);
        ctx.beginPath();
        ctx.moveTo(x - sx, y - sy);
        ctx.lineTo(x + sx, y + sy);
        ctx.stroke();
      } else if (kind === PARTICLE_KIND.ring) {
        ctx.lineWidth = Math.max(pixel, size * 0.12);
        ctx.strokeStyle = colorStyle(r, g, b, a * fade * fade);
        ctx.beginPath();
        ctx.arc(x, y, size * 0.85, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const heat = kind === PARTICLE_KIND.fire ? 1 + (1 - Math.min(1, progress / 0.3)) * 1.2 : 1;
        ctx.fillStyle = colorStyle(r * heat, g * heat, b * heat, a * fade * 0.8);
        ctx.beginPath();
        ctx.arc(x, y, size * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private paintVignette(ctx: SceneCanvasContext, frame: SceneFrame): void {
    const { width, height } = frame.view;
    const radius = Math.hypot(width, height) / 2;
    const gradient = ctx.createRadialGradient(
      width / 2,
      height / 2,
      radius * 0.45,
      width / 2,
      height / 2,
      radius
    );
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    if (frame.damagePulse > 0) {
      const pulse = ctx.createRadialGradient(
        width / 2,
        height / 2,
        radius * 0.5,
        width / 2,
        height / 2,
        radius
      );
      pulse.addColorStop(0, 'rgba(242,41,56,0)');
      pulse.addColorStop(1, `rgba(242,41,56,${(0.45 * frame.damagePulse).toFixed(3)})`);
      ctx.fillStyle = pulse;
      ctx.fillRect(0, 0, width, height);
    }
  }
}

function readMeshCorner(
  vertices: Float32Array,
  at: number,
  cb: number,
  sb: number,
  out: [number, number, number, number]
): void {
  const y = vertices[at + 1] as number;
  const z = vertices[at + 2] as number;
  out[0] = vertices[at] as number;
  out[1] = cb * y - sb * z;
  out[2] = sb * y + cb * z;
  out[3] = vertices[at + 3] as number;
}

function entryAt(base: number): MeshEntry {
  if (!entriesByBase) {
    entriesByBase = new Map();
    for (const entry of Object.values(meshAtlas().entries)) {
      entriesByBase.set(entry.base, entry);
    }
  }
  const entry = entriesByBase.get(base);
  if (entry === undefined) {
    throw new Error(`No mesh starts at atlas vertex ${base}`);
  }
  return entry;
}

let entriesByBase: Map<number, MeshEntry> | null = null;
