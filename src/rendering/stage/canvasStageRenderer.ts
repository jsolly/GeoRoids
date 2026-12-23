/**
 * Canvas 2D twin of the menu stage. It projects the same facets through the
 * same matrix as the WebGL2 stage, shades each with `shadeFacet`, and paints
 * them back to front, so the title looks the same with or without WebGL2 (art
 * canon, "Renderers"). Rocks are lit by play's `shadeRockFacet` and the floor
 * by play's contour ink and floor lights, as in the WebGL2 stage.
 */

import type { ShipKitId } from '../../../shared-types';
import { CONTOUR_INK, type ContourInkStyle } from '../scene/floorLook';
import { shadeRockFacet } from '../scene/rockLight';
import {
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  shadeFacet,
  tonemapShoulder,
} from '../scene/shading';
import { type Projected, projectPoint, type StageView } from './stageCamera';
import { STAGE_FLOATS_PER_VERTEX, type StageMesh } from './stageGeometry';
import {
  CHANNELS,
  FLASH_COLOR,
  FLOOR_INK_FLOATS,
  floorInk,
  GRID_COLOR,
  GRID_WEIGHTS,
  isHull,
  type StageDecal,
  type StageFloor,
  type StageFrame,
  type StageGrids,
  type StageMeshInstance,
  type StageMeshKey,
  type StageReflection,
  type StageStreak,
  stageRimEdge,
} from './stageScene';
import { addStageSheen, mirrorFade, undersideShade } from './stageSurface';

function channel(value: number): number {
  return Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * 255);
}

function rgba(color: Readonly<Rgb>, alpha: number): string {
  return `rgba(${channel(color[0])},${channel(color[1])},${channel(color[2])},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

interface Facet {
  depth: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  style: string;
}

/** Floor strokes are batched by quantized color and alpha, per line weight. */
const ALPHA_STEPS = 14;
const COLOR_STEPS = 12;

interface FloorBucket {
  readonly points: number[];
  readonly color: Rgb;
  alpha: number;
  halfWidth: number;
  glow: number;
}

export class CanvasStageRenderer {
  private readonly facets: Facet[] = [];
  private facetCount = 0;
  private readonly surface: ResolvedSurface = { base: [0, 0, 0], gloss: 0, emissive: [0, 0, 0] };
  private readonly shaded: Rgb = [0, 0, 0];
  private readonly facing: Rgb = [0, 0, 0];
  private readonly toEye: Rgb = [0, 0, 0];
  private readonly line: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  private readonly lit: ContourInkStyle = { color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
  private readonly p0: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p1: Projected = { x: 0, y: 0, depth: 0 };
  private readonly p2: Projected = { x: 0, y: 0, depth: 0 };
  /** Floor segment endpoints per ink bucket, reused across frames. */
  private readonly buckets = new Map<number, FloorBucket>();

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private meshes: Readonly<Record<StageMeshKey, StageMesh>>,
    private readonly floor: StageFloor,
    private readonly grids: StageGrids,
    private readonly stars: readonly StageStreak[]
  ) {}

  /** Swap both hulls for newly fitted ones. */
  setShips(ships: Readonly<Record<ShipKitId, StageMesh>>): void {
    this.meshes = { ...this.meshes, ...ships };
  }

  draw(frame: StageFrame, dpr: number): void {
    const ctx = this.ctx;
    const { view } = frame;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.globalCompositeOperation = 'lighter';
    if (frame.starGain > 0) {
      for (const star of this.stars) {
        this.streak(view, star, frame.starGain);
      }
    }
    for (const glow of frame.backdrop) {
      this.streak(view, glow, 1);
    }
    ctx.globalCompositeOperation = 'source-over';
    this.floorLines(frame);
    ctx.globalCompositeOperation = 'lighter';
    for (const decal of frame.decals) {
      if (decal.z < 1 && decal.shadow !== true) {
        this.decal(view, decal);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    this.paintMeshes(view, frame.base, frame.fresnel);
    this.gridLines(frame);
    ctx.globalCompositeOperation = 'lighter';
    for (const decal of frame.decals) {
      if (decal.z >= 1 && decal.shadow !== true) {
        this.decal(view, decal);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    // The pads and everything else, then the hulls' contact shadows on what is already
    // painted, then the hulls standing over them.
    this.paintMeshes(
      view,
      frame.bodies.filter((body) => !isHull(body)),
      frame.fresnel
    );
    for (const { body, deck } of frame.reflections) {
      ctx.save();
      this.clipToDeck(view, deck);
      this.paintMeshes(view, [body], frame.fresnel, deck);
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-atop';
    for (const decal of frame.decals) {
      if (decal.shadow === true) {
        this.decal(view, decal);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    this.paintMeshes(view, frame.bodies.filter(isHull), frame.fresnel);
    ctx.globalCompositeOperation = 'lighter';
    for (const streak of frame.streaks) {
      this.streak(view, streak, 1);
    }
    ctx.globalCompositeOperation = 'source-over';
    if (frame.flash > 0.002) {
      ctx.fillStyle = rgba(FLASH_COLOR, Math.min(1, frame.flash));
      ctx.fillRect(0, 0, view.width, view.height);
    }
  }

  private floorLines(frame: StageFrame): void {
    const { view, ink } = frame;
    const ctx = this.ctx;
    const segments = this.floor.segments;
    const styles = this.floor.ink;
    const line = this.line;
    const lit = this.lit;
    const ox = frame.floor.x;
    const oy = frame.floor.y;
    const p0 = this.p0;
    const p1 = this.p1;
    for (const bucket of this.buckets.values()) {
      bucket.points.length = 0;
    }
    const margin = 40;
    const count = segments.length / 4;
    for (let i = 0; i < count; i++) {
      const ax = (segments[i * 4] as number) + ox;
      const ay = (segments[i * 4 + 1] as number) + oy;
      const bx = (segments[i * 4 + 2] as number) + ox;
      const by = (segments[i * 4 + 3] as number) + oy;
      projectPoint(view, ax, ay, 0, p0);
      projectPoint(view, bx, by, 0, p1);
      if (p0.depth <= 1 || p1.depth <= 1) {
        continue;
      }
      if (
        (p0.x < -margin && p1.x < -margin) ||
        (p0.y < -margin && p1.y < -margin) ||
        (p0.x > view.width + margin && p1.x > view.width + margin) ||
        (p0.y > view.height + margin && p1.y > view.height + margin)
      ) {
        continue;
      }
      const o = i * FLOOR_INK_FLOATS;
      line.color[0] = styles[o] as number;
      line.color[1] = styles[o + 1] as number;
      line.color[2] = styles[o + 2] as number;
      line.alpha = styles[o + 3] as number;
      line.halfWidth = styles[o + 4] as number;
      line.glow = styles[o + 5] as number;
      floorInk(ink, (ax + bx) / 2, (ay + by) / 2, line, lit);
      if (lit.alpha < 0.01) {
        continue;
      }
      const a = Math.min(ALPHA_STEPS - 1, Math.round(Math.min(1, lit.alpha) * (ALPHA_STEPS - 1)));
      if (a === 0) {
        continue;
      }
      let key = lit.halfWidth >= CONTOUR_INK.indexHalfWidth ? 1 : 0;
      for (const c of CHANNELS) {
        const step = Math.round(Math.min(1, Math.max(0, lit.color[c])) * (COLOR_STEPS - 1));
        key = key * COLOR_STEPS + step;
      }
      key = key * ALPHA_STEPS + a;
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = { points: [], color: [0, 0, 0], alpha: 0, halfWidth: 0, glow: 0 };
        this.buckets.set(key, bucket);
      }
      if (bucket.points.length === 0) {
        bucket.color[0] = lit.color[0];
        bucket.color[1] = lit.color[1];
        bucket.color[2] = lit.color[2];
        bucket.alpha = a / (ALPHA_STEPS - 1);
        bucket.halfWidth = lit.halfWidth;
        bucket.glow = lit.glow;
      }
      bucket.points.push(p0.x, p0.y, p1.x, p1.y);
    }
    ctx.lineCap = 'round';
    for (const bucket of this.buckets.values()) {
      const points = bucket.points;
      if (points.length === 0) {
        continue;
      }
      ctx.beginPath();
      for (let k = 0; k < points.length; k += 4) {
        ctx.moveTo(points[k] as number, points[k + 1] as number);
        ctx.lineTo(points[k + 2] as number, points[k + 3] as number);
      }
      if (bucket.glow > 0) {
        ctx.strokeStyle = rgba(bucket.color, bucket.alpha * CONTOUR_INK.glowAlpha);
        ctx.lineWidth = bucket.glow * 1.6;
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(bucket.color, bucket.alpha);
      ctx.lineWidth = bucket.halfWidth * 2;
      ctx.stroke();
    }
  }

  private gridLines(frame: StageFrame): void {
    const { view } = frame;
    const ctx = this.ctx;
    const p0 = this.p0;
    const p1 = this.p1;
    for (const grid of frame.grids) {
      const { segments, index } = this.grids[grid.lines];
      const ca = Math.cos(grid.angle);
      const sa = Math.sin(grid.angle);
      const scale = grid.radius;
      for (const [weight, look] of GRID_WEIGHTS.entries()) {
        ctx.beginPath();
        for (let i = 0; i < index.length; i++) {
          if (index[i] !== weight) {
            continue;
          }
          const ax = (segments[i * 4] as number) * scale;
          const ay = (segments[i * 4 + 1] as number) * scale;
          const bx = (segments[i * 4 + 2] as number) * scale;
          const by = (segments[i * 4 + 3] as number) * scale;
          projectPoint(view, grid.x + ca * ax - sa * ay, grid.y + sa * ax + ca * ay, grid.z, p0);
          projectPoint(view, grid.x + ca * bx - sa * by, grid.y + sa * bx + ca * by, grid.z, p1);
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
        }
        ctx.strokeStyle = rgba(GRID_COLOR, grid.alpha * look.alpha);
        ctx.lineWidth = look.halfWidth * 2;
        ctx.stroke();
      }
    }
  }

  private clipToDeck(view: StageView, deck: StageReflection['deck']): void {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < 48; i++) {
      const angle = (i / 48) * Math.PI * 2;
      const p = projectPoint(
        view,
        deck[0] + Math.cos(angle) * deck[3],
        deck[1] + Math.sin(angle) * deck[3],
        deck[2],
        this.p0
      );
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.clip();
  }

  private paintMeshes(
    view: StageView,
    instances: readonly StageMeshInstance[],
    fresnel: number,
    deck?: StageReflection['deck']
  ): void {
    this.facetCount = 0;
    for (const instance of instances) {
      if ((instance.alpha ?? 1) > 0.01) {
        this.collect(view, instance, fresnel, deck);
      }
    }
    const list = this.facets;
    const used = list.slice(0, this.facetCount).sort((a, b) => b.depth - a.depth);
    const ctx = this.ctx;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.6;
    for (const facet of used) {
      ctx.fillStyle = facet.style;
      ctx.strokeStyle = facet.style;
      ctx.beginPath();
      ctx.moveTo(facet.x0, facet.y0);
      ctx.lineTo(facet.x1, facet.y1);
      ctx.lineTo(facet.x2, facet.y2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  private collect(
    view: StageView,
    instance: StageMeshInstance,
    fresnel: number,
    deck?: StageReflection['deck']
  ): void {
    const light = view.lightFrame;
    const mesh = this.meshes[instance.mesh];
    const v = mesh.vertices;
    const m = instance.model;
    const r = instance.normal;
    const stride = STAGE_FLOATS_PER_VERTEX;
    const points = [this.p0, this.p1, this.p2];
    for (let i = 0; i < mesh.count; i += 3) {
      let depth = 0;
      let edge = 0;
      let mx = 0;
      let my = 0;
      let mz = 0;
      let modelZ = 0;
      for (let k = 0; k < 3; k++) {
        const at = (i + k) * stride;
        const x = v[at] as number;
        const y = v[at + 1] as number;
        const z = v[at + 2] as number;
        const wx =
          (m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number);
        const wy =
          (m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number);
        const wz =
          (m[2] as number) * x + (m[6] as number) * y + (m[10] as number) * z + (m[14] as number);
        const p = projectPoint(view, wx, wy, wz, points[k] as Projected);
        depth += p.depth;
        mx += wx / 3;
        my += wy / 3;
        mz += wz / 3;
        modelZ += z / 3;
        edge += v[at + 7] as number;
      }
      if (this.p0.depth <= 1 || this.p1.depth <= 1 || this.p2.depth <= 1) {
        continue;
      }
      const at = i * stride;
      const nx = v[at + 3] as number;
      const ny = v[at + 4] as number;
      const nz = v[at + 5] as number;
      const wnx = (r[0] as number) * nx + (r[3] as number) * ny + (r[6] as number) * nz;
      const wny = (r[1] as number) * nx + (r[4] as number) * ny + (r[7] as number) * nz;
      const wnz = (r[2] as number) * nx + (r[5] as number) * ny + (r[8] as number) * nz;
      // Into the light frame, where the key, fill and rim are fixed as in play.
      const lnx =
        (light[0] as number) * wnx + (light[3] as number) * wny + (light[6] as number) * wnz;
      const lny =
        (light[1] as number) * wnx + (light[4] as number) * wny + (light[7] as number) * wnz;
      const lnz =
        (light[2] as number) * wnx + (light[5] as number) * wny + (light[8] as number) * wnz;
      if (deck) {
        // The mirror image is translucent: only the faces turned to the eye may show.
        const seen = wnx * (view.eye[0] - mx) - wnz * (view.eye[2] - mz) + wny * (view.eye[1] - my);
        if (seen <= 0) {
          continue;
        }
      }
      const tone = v[at + 6] as number;
      const material = Math.floor(tone + 0.001);
      if (instance.mineral === undefined) {
        resolveSurface(
          material,
          tone - material,
          instance.identity,
          instance.albedo,
          instance.gloss,
          instance.glow,
          this.surface
        );
        shadeFacet(
          {
            nx: lnx,
            ny: lny,
            nz: lnz,
            base: this.surface.base,
            gloss: this.surface.gloss,
            edge: stageRimEdge(edge / 3, lnz, fresnel),
            identity: instance.identity,
            rimStrength: instance.rim,
            flash: 0,
            emissive: this.surface.emissive,
            // Play lights its meshes with white specular; only minerals tint theirs.
            metal: 0,
          },
          this.shaded
        );
        // The close camera's own terms, at the facet's middle, as the WebGL2 stage adds per pixel.
        const shade = 1 - fresnel * (1 - undersideShade(modelZ));
        for (const c of CHANNELS) {
          const glow = this.surface.emissive[c];
          this.shaded[c] = (this.shaded[c] - glow) * shade + glow;
        }
        const ex = view.eye[0] - mx;
        const ey = view.eye[1] - my;
        const ez = view.eye[2] - mz;
        const away = Math.hypot(ex, ey, ez);
        for (const row of CHANNELS) {
          this.toEye[row] =
            ((light[row] as number) * ex +
              (light[row + 3] as number) * ey +
              (light[row + 6] as number) * ez) /
            away;
        }
        this.facing[0] = lnx;
        this.facing[1] = lny;
        this.facing[2] = lnz;
        addStageSheen(this.shaded, this.facing, this.toEye, this.surface.gloss * fresnel);
      } else {
        shadeRockFacet(
          {
            nx: lnx,
            ny: lny,
            nz: lnz,
            cx: 0,
            cy: 0,
            edge: stageRimEdge(edge / 3, lnz, fresnel),
            jitter: tone - material,
            mineral: instance.mineral,
            identity: instance.identity,
            gloss: instance.gloss,
            albedo: instance.albedo,
            damage: 0,
            glow: instance.glow,
            flash: 0,
            hitX: 1,
            hitY: 0,
          },
          this.shaded
        );
      }
      let facet = this.facets[this.facetCount];
      if (!facet) {
        facet = { depth: 0, x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, style: '' };
        this.facets.push(facet);
      }
      this.facetCount += 1;
      facet.depth = depth;
      facet.x0 = this.p0.x;
      facet.y0 = this.p0.y;
      facet.x1 = this.p1.x;
      facet.y1 = this.p1.y;
      facet.x2 = this.p2.x;
      facet.y2 = this.p2.y;
      const alpha =
        Math.min(1, instance.alpha ?? 1) * (deck ? mirrorFade(deck[2] - mz, deck[3]) : 1);
      facet.style =
        alpha < 1
          ? `rgba(${channel(this.shaded[0])},${channel(this.shaded[1])},${channel(this.shaded[2])},${alpha.toFixed(3)})`
          : `rgb(${channel(this.shaded[0])},${channel(this.shaded[1])},${channel(this.shaded[2])})`;
    }
  }

  /** A floor decal: the local affine of the perspective around its centre carries a radial fill. */
  private decal(view: StageView, decal: StageDecal): void {
    const ctx = this.ctx;
    const reach = decal.ring + decal.width * 1.8;
    const c = projectPoint(view, decal.x, decal.y, decal.z, this.p0);
    if (c.depth <= 1) {
      return;
    }
    // Measured close in: a wide decal's rim can lie behind the launch's close camera.
    const step = reach * 0.1;
    const ex = projectPoint(view, decal.x + step, decal.y, decal.z, this.p1);
    const ey = projectPoint(view, decal.x, decal.y + step, decal.z, this.p2);
    if (ex.depth <= 1 || ey.depth <= 1) {
      return;
    }
    const ax = (ex.x - c.x) * 10;
    const ay = (ex.y - c.y) * 10;
    const bx = (ey.x - c.x) * 10;
    const by = (ey.y - c.y) * 10;
    ctx.save();
    ctx.transform(ax, ay, bx, by, c.x, c.y);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    const color = decal.color;
    const inner = decal.ring / reach;
    const width = decal.width / reach;
    if (decal.ring <= 0) {
      gradient.addColorStop(0, rgba(color, decal.intensity));
      gradient.addColorStop(Math.min(1, width * 0.5), rgba(color, decal.intensity * 0.55));
      gradient.addColorStop(Math.min(1, width), rgba(color, decal.intensity * 0.14));
      gradient.addColorStop(1, rgba(color, 0));
    } else {
      gradient.addColorStop(Math.max(0, inner - width), rgba(color, 0));
      gradient.addColorStop(Math.max(0, Math.min(1, inner)), rgba(color, decal.intensity));
      gradient.addColorStop(Math.min(1, inner + width), rgba(color, 0));
      gradient.addColorStop(1, rgba(color, 0));
    }
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private streak(view: StageView, streak: StageStreak, gain: number): void {
    const a = projectPoint(view, streak.a[0], streak.a[1], streak.a[2], this.p0);
    const b = projectPoint(view, streak.b[0], streak.b[1], streak.b[2], this.p1);
    if (a.depth <= 1 || b.depth <= 1) {
      return;
    }
    const radius = (streak.radius * view.focalPx) / ((a.depth + b.depth) / 2);
    if (radius < 0.3) {
      return;
    }
    const ctx = this.ctx;
    const intensity = streak.intensity * gain;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < radius * 0.25) {
      const gradient = ctx.createRadialGradient(a.x, a.y, 0, a.x, a.y, radius * 2);
      gradient.addColorStop(0, rgba(streak.color, intensity));
      gradient.addColorStop(0.3, rgba(streak.color, intensity * 0.45));
      gradient.addColorStop(1, rgba(streak.color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(a.x, a.y, radius * 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.lineCap = 'round';
    for (const [width, share] of STREAK_LAYERS) {
      ctx.strokeStyle = rgba(streak.color, intensity * share);
      ctx.lineWidth = radius * width;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
}

/** Width (in glow radii) and strength of the strokes that approximate a streak's falloff. */
const STREAK_LAYERS: readonly (readonly [number, number])[] = [
  [3.4, 0.05],
  [2.7, 0.08],
  [2.1, 0.12],
  [1.5, 0.18],
  [1, 0.28],
  [0.55, 0.42],
];
