/**
 * Canvas 2D twin of the hangar stage. It projects the same facets through the
 * same matrices as `GlHangarRenderer`, lights each with play's `shadeFacet`
 * and the stage's `stageLight`, and paints them back to front, so the hangar
 * looks the same without WebGL2: the pad's deck, the model mirrored in it,
 * the grid, lip, lights, contact shadow and shockwave, the model, then the
 * additive light of engine cores, tethers, flashes and sparks.
 */

import {
  type ResolvedSurface,
  type Rgb,
  resolveSurface,
  shadeFacet,
  tonemapShoulder,
} from '../scene/shading';
import { HANGAR_FLOOR, type HangarLook } from './hangarFloor';
import { STAGE_LIGHT, stageLight } from './hangarLight';
import { STAGE_FLOATS, STAGE_FLOOR_Z, type StagePart } from './hangarModel';
import {
  type HangarFrame,
  type PartPose,
  projectWorldPoint,
  type StageGlow,
  type StageView,
} from './hangarStage';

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

interface Point {
  x: number;
  y: number;
  depth: number;
}

function channel(value: number): number {
  return Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * 255);
}

function rgba(color: Readonly<Rgb>, alpha: number): string {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgba(${c(color[0])},${c(color[1])},${c(color[2])},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

const CIRCLE_STEPS = 64;

export class CanvasHangarRenderer {
  private parts: readonly StagePart[] = [];
  private readonly facets: Facet[] = [];
  private readonly surface: ResolvedSurface = { base: [0, 0, 0], gloss: 0, emissive: [0, 0, 0] };
  private readonly lit: Rgb = [0, 0, 0];
  private readonly a: Point = { x: 0, y: 0, depth: 0 };
  private readonly b: Point = { x: 0, y: 0, depth: 0 };
  private readonly c: Point = { x: 0, y: 0, depth: 0 };
  private readonly world = [0, 0, 0];

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private look: HangarLook
  ) {}

  setLook(look: HangarLook): void {
    this.look = look;
  }

  setParts(parts: readonly StagePart[]): void {
    this.parts = parts;
  }

  /** Paint one frame; `floor` false paints the model and its light alone (the compare cards). */
  draw(frame: HangarFrame, dpr: number, spacing: number, now: number, floor = true): void {
    const ctx = this.ctx;
    const { view } = frame;
    const width = Math.round(view.width * dpr);
    const height = Math.round(view.height * dpr);
    if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
      ctx.canvas.width = width;
      ctx.canvas.height = height;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (floor) {
      this.drawDeck(view);
      ctx.save();
      this.padPath(view, HANGAR_FLOOR.padRadius);
      ctx.clip();
      ctx.globalAlpha = STAGE_LIGHT.reflection * (1 - HANGAR_FLOOR.deckAlpha * 0.5);
      this.drawFacets(frame, true);
      ctx.restore();
      this.drawOverlay(frame, spacing, now);
    }
    this.drawFacets(frame, false);
    this.drawGlows(frame);
  }

  /** A floor point in model axes, turned with the model. */
  private floorPoint(view: StageView, x: number, y: number, out: Point): boolean {
    const cy = Math.cos(view.yaw);
    const sy = Math.sin(view.yaw);
    return projectWorldPoint(view, cy * x - sy * y, sy * x + cy * y, STAGE_FLOOR_Z, out);
  }

  private padPath(view: StageView, radius: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= CIRCLE_STEPS; i++) {
      const angle = (i / CIRCLE_STEPS) * Math.PI * 2;
      if (this.floorPoint(view, Math.cos(angle) * radius, Math.sin(angle) * radius, this.a)) {
        if (started) {
          ctx.lineTo(this.a.x, this.a.y);
        } else {
          ctx.moveTo(this.a.x, this.a.y);
          started = true;
        }
      }
    }
    ctx.closePath();
  }

  /** The centre and screen radii of a floor circle, for gradients. */
  private floorEllipse(
    view: StageView,
    radius: number
  ): { x: number; y: number; rx: number; ry: number } | null {
    const centre = this.a;
    const across = this.b;
    const deep = this.c;
    if (
      !projectWorldPoint(view, 0, 0, STAGE_FLOOR_Z, centre) ||
      !projectWorldPoint(view, radius, 0, STAGE_FLOOR_Z, across) ||
      !projectWorldPoint(view, 0, radius, STAGE_FLOOR_Z, deep)
    ) {
      return null;
    }
    return {
      x: centre.x,
      y: centre.y,
      rx: Math.max(1, Math.hypot(across.x - centre.x, across.y - centre.y)),
      ry: Math.max(1, Math.hypot(deep.x - centre.x, deep.y - centre.y)),
    };
  }

  private drawDeck(view: StageView): void {
    const ctx = this.ctx;
    const bay = this.floorEllipse(view, HANGAR_FLOOR.reach);
    if (bay) {
      ctx.save();
      ctx.translate(bay.x, bay.y);
      ctx.scale(1, bay.ry / bay.rx);
      const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, bay.rx);
      gradient.addColorStop(0, rgba(HANGAR_FLOOR.deck, 0.35));
      gradient.addColorStop(0.3, rgba(HANGAR_FLOOR.deck, 0.35));
      gradient.addColorStop(1, rgba(HANGAR_FLOOR.deckEdge, 0));
      ctx.fillStyle = gradient;
      ctx.fillRect(-bay.rx, -bay.rx, bay.rx * 2, bay.rx * 2);
      ctx.restore();
    }
    const pad = this.floorEllipse(view, HANGAR_FLOOR.padRadius);
    if (!pad) {
      return;
    }
    ctx.save();
    this.padPath(view, HANGAR_FLOOR.padRadius);
    ctx.clip();
    ctx.translate(pad.x, pad.y);
    ctx.scale(1, pad.ry / pad.rx);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, pad.rx);
    gradient.addColorStop(0, rgba(HANGAR_FLOOR.deck, HANGAR_FLOOR.deckAlpha));
    gradient.addColorStop(1, rgba(HANGAR_FLOOR.deckEdge, HANGAR_FLOOR.deckAlpha));
    ctx.fillStyle = gradient;
    ctx.fillRect(-pad.rx * 1.2, -pad.rx * 1.2, pad.rx * 2.4, pad.rx * 2.4);
    ctx.globalCompositeOperation = 'lighter';
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, pad.rx);
    pool.addColorStop(0, rgba(HANGAR_FLOOR.pool, 0.9));
    pool.addColorStop(1, rgba(HANGAR_FLOOR.pool, 0));
    ctx.fillStyle = pool;
    ctx.fillRect(-pad.rx, -pad.rx, pad.rx * 2, pad.rx * 2);
    ctx.restore();
  }

  private drawOverlay(frame: HangarFrame, spacing: number, now: number): void {
    const ctx = this.ctx;
    const { view, floor } = frame;
    const reach = HANGAR_FLOOR.reach;
    const p = this.a;
    const q = this.b;
    // Contact shadow: a soft dark ellipse under the hull, turned with it.
    const shadow = floor.shadow;
    if (
      shadow.strength > 0 &&
      this.floorPoint(view, 0, 0, p) &&
      this.floorPoint(view, shadow.length, 0, q) &&
      this.floorPoint(view, 0, shadow.width, this.c)
    ) {
      const ux = q.x - p.x;
      const uy = q.y - p.y;
      const vx = this.c.x - p.x;
      const vy = this.c.y - p.y;
      ctx.save();
      ctx.transform(ux, uy, vx, vy, p.x, p.y);
      const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.6);
      gradient.addColorStop(0, `rgba(0,0,0,${shadow.strength.toFixed(3)})`);
      gradient.addColorStop(0.45, `rgba(0,0,0,${(shadow.strength * 0.45).toFixed(3)})`);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(-1.6, -1.6, 3.2, 3.2);
      ctx.restore();
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const segment = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      color: Rgb,
      alpha: number,
      width: number
    ) => {
      const steps = 8;
      ctx.lineWidth = width;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const ax = x0 + (x1 - x0) * t0;
        const ay = y0 + (y1 - y0) * t0;
        const bx = x0 + (x1 - x0) * t1;
        const by = y0 + (y1 - y0) * t1;
        const r = Math.hypot((ax + bx) / 2, (ay + by) / 2);
        const bayFade = 1 - Math.min(1, Math.max(0, (r / reach - 0.3) / 0.7));
        const inner = r < HANGAR_FLOOR.padRadius ? 1 : 0.55;
        const fade = bayFade * inner;
        if (
          fade <= 0.01 ||
          !this.floorPoint(view, ax, ay, p) ||
          !this.floorPoint(view, bx, by, q)
        ) {
          continue;
        }
        ctx.strokeStyle = rgba(color, alpha * fade);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      }
    };
    const count = Math.floor(reach / spacing);
    for (let i = -count; i <= count; i++) {
      const major = i % 4 === 0;
      const color = major ? HANGAR_FLOOR.major : HANGAR_FLOOR.minor;
      const alpha = major ? HANGAR_FLOOR.majorAlpha : HANGAR_FLOOR.minorAlpha;
      const at = i * spacing;
      segment(at, -reach, at, reach, color, alpha, major ? 1 : 0.6);
      segment(-reach, at, reach, at, color, alpha, major ? 1 : 0.6);
    }
    segment(0, 0, reach, 0, HANGAR_FLOOR.fore, 0.85, 1.4);
    segment(0, 0, 0, reach, HANGAR_FLOOR.port, 0.85, 1.4);
    // The steel lip, and the ring of lights chasing round inside it.
    this.padPath(view, HANGAR_FLOOR.padRadius);
    ctx.strokeStyle = rgba(HANGAR_FLOOR.lip, HANGAR_FLOOR.lipAlpha);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineCap = 'round';
    for (let i = 0; i < HANGAR_FLOOR.lightCount; i++) {
      const angle0 = ((i + 0.3) / HANGAR_FLOOR.lightCount - 0.5) * Math.PI * 2;
      const angle1 = ((i + 0.7) / HANGAR_FLOOR.lightCount - 0.5) * Math.PI * 2;
      const r = HANGAR_FLOOR.lightsRadius;
      if (
        !this.floorPoint(view, Math.cos(angle0) * r, Math.sin(angle0) * r, p) ||
        !this.floorPoint(view, Math.cos(angle1) * r, Math.sin(angle1) * r, q)
      ) {
        continue;
      }
      const turn = (i + 0.5) / HANGAR_FLOOR.lightCount;
      const chase = 0.65 + 0.35 * Math.sin(turn * Math.PI * 2 * 3 - (now % 100_000) * 0.0015);
      ctx.strokeStyle = rgba(HANGAR_FLOOR.lights, chase);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    // The snap's shockwave.
    if (floor.ring.strength > 0.01) {
      this.padPath(view, floor.ring.radius);
      ctx.strokeStyle = rgba(HANGAR_FLOOR.ring, floor.ring.strength);
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFacets(frame: HangarFrame, reflect: boolean): void {
    const ctx = this.ctx;
    const { view } = frame;
    const n = view.normalToShade;
    const look = this.look;
    const world = this.world;
    const corners = [this.a, this.b, this.c] as const;
    let count = 0;
    for (const [index, part] of this.parts.entries()) {
      const pose: PartPose | undefined = frame.poses[index];
      if (!pose) {
        continue;
      }
      const m = pose.model;
      const v = part.vertices;
      const glow = look.glow * (1 + 0.6 * pose.highlight);
      for (let i = 0; i < v.length; i += STAGE_FLOATS * 3) {
        let visible = true;
        let worldX = 0;
        let below = 0;
        for (const k of [0, 1, 2] as const) {
          const o = i + k * STAGE_FLOATS;
          const x = v[o] as number;
          const y = v[o + 1] as number;
          const z = v[o + 2] as number;
          world[0] =
            (m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number);
          world[1] =
            (m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number);
          world[2] =
            (m[2] as number) * x + (m[6] as number) * y + (m[10] as number) * z + (m[14] as number);
          worldX += (world[0] as number) / 3;
          if (reflect) {
            below += ((world[2] as number) - STAGE_FLOOR_Z) / 3;
            world[2] = 2 * STAGE_FLOOR_Z - (world[2] as number);
          }
          if (
            !projectWorldPoint(
              view,
              world[0] as number,
              world[1] as number,
              world[2] as number,
              corners[k]
            )
          ) {
            visible = false;
            break;
          }
        }
        if (!visible) {
          continue;
        }
        const nx0 = v[i + 3] as number;
        const ny0 = v[i + 4] as number;
        const nz0 = v[i + 5] as number;
        let nx = (n[0] as number) * nx0 + (n[3] as number) * ny0 + (n[6] as number) * nz0;
        let ny = (n[1] as number) * nx0 + (n[4] as number) * ny0 + (n[7] as number) * nz0;
        let nz = (n[2] as number) * nx0 + (n[5] as number) * ny0 + (n[8] as number) * nz0;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
        const tone = v[i + 6] as number;
        const material = Math.floor(tone + 0.001);
        resolveSurface(
          material,
          tone - material,
          look.identity,
          look.albedo,
          look.gloss,
          glow,
          this.surface
        );
        const edge = Math.max(
          ((v[i + 7] as number) + (v[i + 15] as number) + (v[i + 23] as number)) / 3,
          Math.min(1, Math.max(0, 1 - nz * 0.9))
        );
        shadeFacet(
          {
            nx,
            ny,
            nz,
            base: this.surface.base,
            gloss: this.surface.gloss,
            edge,
            identity: look.identity,
            rimStrength: look.rim,
            flash: 0,
            emissive: this.surface.emissive,
            metal: 0,
          },
          this.lit
        );
        stageLight(
          {
            nx,
            ny,
            nz,
            worldX,
            sweep: frame.floor.sweep,
            gloss: this.surface.gloss,
            identity: look.identity,
            highlight: pose.highlight,
            flash: pose.flash,
          },
          this.lit
        );
        const fade = reflect ? Math.exp(-Math.max(0, below) * STAGE_LIGHT.reflectionFalloff) : 1;
        const r = Math.round(channel(this.lit[0]) * fade);
        const g = Math.round(channel(this.lit[1]) * fade);
        const b = Math.round(channel(this.lit[2]) * fade);
        let facet = this.facets[count];
        if (!facet) {
          facet = { depth: 0, x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, style: '' };
          this.facets.push(facet);
        }
        facet.depth = (this.a.depth + this.b.depth + this.c.depth) / 3;
        facet.x0 = this.a.x;
        facet.y0 = this.a.y;
        facet.x1 = this.b.x;
        facet.y1 = this.b.y;
        facet.x2 = this.c.x;
        facet.y2 = this.c.y;
        facet.style = `rgb(${r},${g},${b})`;
        count++;
      }
    }
    const live = this.facets.slice(0, count).sort((p, q) => q.depth - p.depth);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.6;
    for (const facet of live) {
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

  private drawGlows(frame: HangarFrame): void {
    const ctx = this.ctx;
    const { view } = frame;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < frame.glowCount; i++) {
      const glow = frame.glows[i] as StageGlow;
      if (
        !projectWorldPoint(view, glow.a[0], glow.a[1], glow.a[2], this.a) ||
        !projectWorldPoint(view, glow.b[0], glow.b[1], glow.b[2], this.b)
      ) {
        continue;
      }
      const radius = Math.max(
        1,
        (glow.radius * view.focalPx) / ((this.a.depth + this.b.depth) / 2)
      );
      const length = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y);
      if (length < radius * 0.5) {
        const gradient = ctx.createRadialGradient(
          this.a.x,
          this.a.y,
          0,
          this.a.x,
          this.a.y,
          radius * 1.6
        );
        gradient.addColorStop(0, rgba(glow.color, glow.intensity));
        gradient.addColorStop(0.45, rgba(glow.color, glow.intensity * 0.35));
        gradient.addColorStop(1, rgba(glow.color, 0));
        ctx.fillStyle = gradient;
        ctx.fillRect(this.a.x - radius * 1.6, this.a.y - radius * 1.6, radius * 3.2, radius * 3.2);
        continue;
      }
      // A streak: a soft wide stroke under a bright core.
      ctx.beginPath();
      ctx.moveTo(this.a.x, this.a.y);
      ctx.lineTo(this.b.x, this.b.y);
      ctx.strokeStyle = rgba(glow.color, glow.intensity * 0.3);
      ctx.lineWidth = radius * 2.4;
      ctx.stroke();
      ctx.strokeStyle = rgba(glow.color, glow.intensity);
      ctx.lineWidth = Math.max(1, radius * 0.9);
      ctx.stroke();
    }
    ctx.restore();
  }
}
