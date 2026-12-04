import { isColossalAsteroid } from '../../../shared/asteroidScale';
import { ROID } from '../../../shared/constants/gameplay';
import { isAsteroidLit } from '../../../shared/glowtoy';
import type { AsteroidMaterial } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../constants';
import type { Ship } from '../../entities/ship/Ship';
import { canvasManager } from '../../rendering/canvasSurface';
import type { DrawingContext } from '../../rendering/drawingContext';
import { drawingOffsets } from '../../rendering/playfieldCamera';
import {
  discardRasterSurface,
  prepareRasterSurface,
  type RasterSurface,
} from '../../rendering/rasterSurface';
import { resolveGlow } from '../../rendering/renderQuality';
import {
  driftSegment,
  easeOutCubic,
  polygonPoints,
  strokeBurstTicks,
  strokePhosphorPolyline,
  type Vec2,
} from '../../rendering/vectorJuice';
import { latchShudderOffset } from './latchShudder';
import { drawAsteroidMaterialDetails } from './materialArt';
import type { Roid } from './Roid';

const roidScreen = { x: 0, y: 0 };
const latchShudders = new Map<string, number>();

interface RoidSilhouetteSprite extends RasterSurface {
  radius: number;
  vertices: number;
  offsets: readonly number[];
  inner: boolean;
  origin: number;
  lastUsedFrame: number;
}

interface RoidSilhouetteSprites {
  dpr: number;
  scale: number;
  glow: number;
  entries: Map<string, RoidSilhouetteSprite>;
  pixels: number;
  frame: number;
}

const MAX_ROID_SILHOUETTE_SPRITES = 128;
const MAX_ROID_SILHOUETTE_PIXELS = 8_000_000;
let roidSilhouetteSprites: RoidSilhouetteSprites | null = null;
const idleSilhouetteSurfaces: RasterSurface[] = [];
let idleSilhouettePixels = 0;

function recycleSilhouetteSurface(sprite: RoidSilhouetteSprite): void {
  idleSilhouetteSurfaces.push({ canvas: sprite.canvas, context: sprite.context });
  idleSilhouettePixels += sprite.canvas.width * sprite.canvas.height;
}

function trimIdleSilhouettes(activeCount: number, activePixels: number): void {
  while (
    idleSilhouetteSurfaces.length &&
    (activeCount + idleSilhouetteSurfaces.length > MAX_ROID_SILHOUETTE_SPRITES ||
      activePixels + idleSilhouettePixels > MAX_ROID_SILHOUETTE_PIXELS)
  ) {
    const surface = idleSilhouetteSurfaces.pop();
    if (surface) {
      idleSilhouettePixels -= surface.canvas.width * surface.canvas.height;
      discardRasterSurface(surface);
    }
  }
}

export function recordAsteroidLatch(id: string, now = performance.now()): void {
  latchShudders.set(id, now);
}

type AsteroidShatterKind = 'break' | 'furnace';

const shatterBursts: Array<{ roid: Roid; startedAt: number; kind: AsteroidShatterKind }> = [];

/** Keep the approved break visible after the authoritative rock is removed. */
export function recordAsteroidShatter(
  roid: Roid,
  now = performance.now(),
  kind: AsteroidShatterKind = 'break'
): void {
  shatterBursts.push({ roid, startedAt: now, kind });
  if (shatterBursts.length > 48) {
    shatterBursts.shift();
  }
}

export function clearAsteroidShatters(): void {
  shatterBursts.length = 0;
  latchShudders.clear();
  for (const sprite of roidSilhouetteSprites?.entries.values() ?? []) {
    discardRasterSurface(sprite);
  }
  roidSilhouetteSprites = null;
  for (const surface of idleSilhouetteSurfaces) {
    discardRasterSurface(surface);
  }
  idleSilhouetteSurfaces.length = 0;
  idleSilhouettePixels = 0;
}

export function getRoidStrokeWidth(
  radius: number
):
  | typeof VISUAL.ROID_STROKE_COLOSSAL
  | typeof VISUAL.ROID_STROKE_LARGE
  | typeof VISUAL.ROID_STROKE_MEDIUM
  | typeof VISUAL.ROID_STROKE_SMALL {
  if (isColossalAsteroid(radius)) {
    return VISUAL.ROID_STROKE_COLOSSAL;
  }
  if (radius >= ROID.SIZE * 0.8) {
    return VISUAL.ROID_STROKE_LARGE;
  }
  if (radius >= ROID.SIZE * 0.4) {
    return VISUAL.ROID_STROKE_MEDIUM;
  }
  return VISUAL.ROID_STROKE_SMALL;
}

/** Classic Asteroids inner facet on large rocks only — medium/small stay one outline. */
function shouldDrawRoidInnerFacet(radius: number): boolean {
  return radius >= ROID.SIZE * 0.8;
}

/** Skip a pose that would throw during path construction and crash the frame. */
export function canDrawAsteroid(roid: {
  position: { x: number; y: number };
  r: number;
  angle: number;
  offsets: number[];
}): boolean {
  const offsets = drawingOffsets(roid.offsets);
  return (
    Number.isFinite(roid.position.x) &&
    Number.isFinite(roid.position.y) &&
    Number.isFinite(roid.r) &&
    Number.isFinite(roid.angle) &&
    Number.isFinite(offsets[0])
  );
}

function roidOutline(
  screen: Vec2,
  radius: number,
  angle: number,
  vertices: number,
  offsets: readonly number[],
  scale = 1
): Vec2[] {
  return polygonPoints(screen.x, screen.y, radius, angle, vertices, offsets, scale);
}

function drawRoidSilhouette(
  ctx: DrawingContext,
  points: readonly Vec2[],
  radius: number,
  inner: readonly Vec2[] | null
): void {
  const width = getRoidStrokeWidth(radius);
  strokePhosphorPolyline(ctx, points, PALETTE.ROID, width, VISUAL.ROID_GLOW, true);
  if (inner && inner.length > 2) {
    strokePhosphorPolyline(
      ctx,
      inner,
      PALETTE.ROID,
      VISUAL.ROID_STROKE_SMALL,
      VISUAL.ROID_GLOW * 0.45,
      true,
      0.62
    );
  }
}

/** Share backing resolution and glow state across this frame's asteroid sprites. */
function prepareRoidSilhouetteSprites(
  ctx: CanvasRenderingContext2D,
  scale: number
): RoidSilhouetteSprites {
  const glow = resolveGlow(VISUAL.ROID_GLOW);
  const dpr = canvasManager.getRasterPixelRatio(ctx, glow);
  if (
    !roidSilhouetteSprites ||
    roidSilhouetteSprites.dpr !== dpr ||
    roidSilhouetteSprites.scale !== scale ||
    roidSilhouetteSprites.glow !== glow
  ) {
    for (const sprite of roidSilhouetteSprites?.entries.values() ?? []) {
      recycleSilhouetteSurface(sprite);
    }
    roidSilhouetteSprites = { dpr, scale, glow, entries: new Map(), pixels: 0, frame: 0 };
    trimIdleSilhouettes(0, 0);
  }
  roidSilhouetteSprites.frame += 1;
  return roidSilhouetteSprites;
}

/** Cache only the unchanging outline; health and interaction overlays stay live. */
function drawCachedRoidSilhouette(
  ctx: CanvasRenderingContext2D,
  cache: RoidSilhouetteSprites,
  roid: Roid,
  screen: Vec2,
  offsets: readonly number[],
  vertices: number
): void {
  const inner = !roid.material && shouldDrawRoidInnerFacet(roid.r);
  let sprite = cache.entries.get(roid.id);
  if (
    !sprite ||
    sprite.radius !== roid.r ||
    sprite.vertices !== vertices ||
    sprite.inner !== inner ||
    sprite.offsets.length !== offsets.length ||
    !offsets.every((offset, index) => offset === sprite?.offsets[index])
  ) {
    const radius = roid.r * cache.scale;
    const extent = Math.abs(radius) * Math.max(1, ...offsets.map(Math.abs));
    // Shadow blur is measured in backing pixels, independently of the DPR transform.
    const padding = getRoidStrokeWidth(roid.r) / 2 + (3 * cache.glow + 2) / cache.dpr;
    const side = Math.ceil((extent + padding) * 2 * cache.dpr);
    if (sprite) {
      cache.pixels -= sprite.canvas.width * sprite.canvas.height;
      cache.entries.delete(roid.id);
      recycleSilhouetteSurface(sprite);
    }
    if (side * side <= MAX_ROID_SILHOUETTE_PIXELS) {
      while (
        cache.entries.size >= MAX_ROID_SILHOUETTE_SPRITES ||
        cache.pixels + side * side > MAX_ROID_SILHOUETTE_PIXELS
      ) {
        let evicted = false;
        for (const [id, candidate] of cache.entries) {
          if (candidate.lastUsedFrame === cache.frame) {
            continue;
          }
          cache.pixels -= candidate.canvas.width * candidate.canvas.height;
          cache.entries.delete(id);
          recycleSilhouetteSurface(candidate);
          evicted = true;
          break;
        }
        if (!evicted) {
          break;
        }
      }
    }
    if (
      cache.entries.size >= MAX_ROID_SILHOUETTE_SPRITES ||
      cache.pixels + side * side > MAX_ROID_SILHOUETTE_PIXELS
    ) {
      // Keep full-size artwork when the bitmap is too large or all retained art
      // is already in use this frame. Crowded scenes must not repaint the cache.
      drawRoidSilhouette(
        ctx,
        roidOutline(screen, radius, roid.angle, vertices, offsets),
        roid.r,
        inner
          ? roidOutline(screen, radius, roid.angle, vertices, offsets, VISUAL.ROID_INNER_SCALE)
          : null
      );
      return;
    }
    const recycled = idleSilhouetteSurfaces.pop();
    if (recycled) {
      idleSilhouettePixels -= recycled.canvas.width * recycled.canvas.height;
    }
    trimIdleSilhouettes(cache.entries.size + 1, cache.pixels + side * side);
    const surface = prepareRasterSurface(
      side,
      side,
      recycled,
      'Asteroid silhouette canvas context unavailable'
    );
    if (!surface) {
      drawRoidSilhouette(
        ctx,
        roidOutline(screen, radius, roid.angle, vertices, offsets),
        roid.r,
        inner
          ? roidOutline(screen, radius, roid.angle, vertices, offsets, VISUAL.ROID_INNER_SCALE)
          : null
      );
      return;
    }
    const { canvas, context: paint } = surface;
    const origin = canvas.width / (2 * cache.dpr);
    try {
      paint.setTransform(cache.dpr, 0, 0, cache.dpr, 0, 0);
      const center = { x: origin, y: origin };
      drawRoidSilhouette(
        paint,
        roidOutline(center, radius, 0, vertices, offsets),
        roid.r,
        inner ? roidOutline(center, radius, 0, vertices, offsets, VISUAL.ROID_INNER_SCALE) : null
      );
      sprite = {
        radius: roid.r,
        vertices,
        offsets: [...offsets],
        inner,
        canvas,
        context: paint,
        origin,
        lastUsedFrame: cache.frame,
      };
      // Numeric comparison survives snapshot array replacement. Retained canvases
      // use at most 8 million backing pixels (~32 MiB RGBA) across 128 IDs.
      cache.entries.set(roid.id, sprite);
      cache.pixels += side * side;
    } catch (error) {
      discardRasterSurface(surface);
      throw error;
    }
  }
  sprite.lastUsedFrame = cache.frame;
  ctx.save();
  ctx.translate(screen.x, screen.y);
  ctx.rotate(roid.angle);
  ctx.shadowBlur = 0;
  ctx.drawImage(
    sprite.canvas,
    -sprite.origin,
    -sprite.origin,
    sprite.canvas.width / cache.dpr,
    sprite.canvas.height / cache.dpr
  );
  ctx.restore();
}

/** Number of reflective facets to show at the current energy level. */
export function reflectiveFacetCueCount(energy: number, maxEnergy: number): number {
  if (!Number.isFinite(energy) || !Number.isFinite(maxEnergy) || maxEnergy <= 0) {
    return 1;
  }
  return Math.max(1, Math.min(3, Math.ceil((Math.max(0, energy) / maxEnergy) * 3)));
}

function drawReflectiveCue(
  ctx: DrawingContext,
  radius: number,
  energy: number,
  maxEnergy: number
): void {
  const count = reflectiveFacetCueCount(energy, maxEnergy);
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = PALETTE.ROID;
  ctx.lineWidth = Math.max(0.7, Math.min(1.1, radius * 0.055));
  ctx.lineCap = 'round';
  for (let index = 0; index < count; index += 1) {
    const angle = -Math.PI * 0.72 + index * Math.PI * 0.72;
    const inner = radius * 0.22;
    const outer = radius * (0.5 + index * 0.06);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    ctx.stroke();
  }
}

/** Three tight contour lines hug a surge rock: the ring it will release. */
function drawSurgeCue(ctx: DrawingContext, radius: number): void {
  ctx.strokeStyle = PALETTE.SURGE;
  ctx.lineWidth = Math.max(0.7, Math.min(1.1, radius * 0.05));
  for (let index = 0; index < 3; index += 1) {
    ctx.globalAlpha = 0.62 - index * 0.16;
    ctx.beginPath();
    ctx.arc(0, 0, radius * (1.18 + index * 0.14), 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Draw only sparse, screen-readable metadata cues; the rock remains an outline. */
export function drawRoidInteractionCues(
  ctx: DrawingContext,
  roid: Pick<Roid, 'phenomenon' | 'surge'>,
  radius: number,
  centerX = 0,
  centerY = 0
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) {
    return;
  }
  const phenomenon = roid.phenomenon;
  if (!phenomenon && roid.surge !== true) {
    return;
  }
  ctx.save();
  // Cue geometry is authored around the origin so each marker stays aligned
  // with its rock after the world-to-screen projection.
  ctx.translate(centerX, centerY);
  if (phenomenon?.kind === 'reflective') {
    drawReflectiveCue(ctx, radius, phenomenon.energy, phenomenon.maxEnergy);
  }
  if (roid.surge === true) {
    drawSurgeCue(ctx, radius);
  }
  ctx.restore();
}

/** Guidance heading is independent of the asteroid silhouette's spin. */
function drawAsteroidBoost(
  ctx: DrawingContext,
  roid: Roid,
  x: number,
  y: number,
  radius: number
): void {
  const boost = roid.boost;
  if (!boost) {
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-boost.angle);
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = PALETTE.LOOT;
  ctx.shadowColor = PALETTE.LOOT;
  ctx.shadowBlur = resolveGlow(VISUAL.ROID_GLOW);
  ctx.beginPath();
  ctx.moveTo(-radius - 5, -4);
  ctx.lineTo(-radius + 2, -4);
  ctx.lineTo(-radius + 2, 4);
  ctx.lineTo(-radius - 5, 4);
  ctx.stroke();
  if (boost.phase === 'armed') {
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(radius + 5, 0);
    ctx.lineTo(radius + 38, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(radius + 31, -5);
    ctx.lineTo(radius + 38, 0);
    ctx.lineTo(radius + 31, 5);
    ctx.stroke();
  } else {
    const length = 24 + Math.sin(performance.now() / 65) * 5;
    ctx.beginPath();
    ctx.moveTo(-radius - 5, -4);
    ctx.lineTo(-radius - length, 0);
    ctx.lineTo(-radius - 5, 4);
    ctx.stroke();
    ctx.strokeStyle = PALETTE.LASER_LOCAL;
    ctx.beginPath();
    ctx.moveTo(-radius - 5, 0);
    ctx.lineTo(-radius - length * 0.6, 0);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFurnaceSmokePoof(ctx: DrawingContext, origin: Vec2, radius: number, t: number): void {
  const pop = easeOutCubic(t);
  const alpha = Math.max(0, 1 - t) * 0.62;
  ctx.save();
  ctx.strokeStyle = PALETTE.HUD_MUTED;
  ctx.shadowColor = PALETTE.HUD_MUTED;
  ctx.shadowBlur = resolveGlow(VISUAL.ROID_GLOW * 0.55);
  ctx.lineWidth = VISUAL.ROID_STROKE_SMALL;
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  const wisps = VISUAL.ROID_FURNACE_SMOKE_WISPS;
  for (let i = 0; i < wisps; i++) {
    const spread = (i - (wisps - 1) / 2) * 0.38;
    const heading = -Math.PI / 2 + spread;
    const lift = radius * (0.2 + pop * 1.15);
    const x = origin.x + Math.cos(heading) * lift * 0.72;
    const y = origin.y + Math.sin(heading) * lift;
    const size = radius * (0.14 + pop * 0.22 + Math.abs(spread) * 0.08);
    ctx.beginPath();
    ctx.arc(x, y, size, heading - 0.85, heading + 2.05);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoidShatter(
  ctx: DrawingContext,
  origin: Vec2,
  points: readonly Vec2[],
  radius: number,
  t: number,
  material: AsteroidMaterial | undefined,
  kind: AsteroidShatterKind
): void {
  const furnace = kind === 'furnace';
  const ink = furnace ? PALETTE.DANGER : PALETTE.ROID;
  const alpha = 1 - t * 0.85;
  const spread =
    radius *
    VISUAL.ROID_SHATTER_SPREAD *
    (material === 'ice' ? 1.2 : material === 'metal' ? 0.55 : 1);
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.shadowColor = ink;
  ctx.shadowBlur = resolveGlow(VISUAL.ROID_GLOW);
  ctx.lineWidth = VISUAL.ROID_STROKE_SMALL;
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';

  // Open edges share one halo; overlapping endpoints composite once per burst.
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a === undefined || b === undefined) {
      continue;
    }
    const edge = driftSegment(a, b, origin, t, spread);
    const wobble = material === 'rubble' ? Math.sin(i * 2.4 + t * 8) * radius * t * 0.3 : 0;
    ctx.moveTo(edge.a.x + wobble, edge.a.y - wobble);
    ctx.lineTo(edge.b.x - wobble, edge.b.y + wobble);
  }
  ctx.stroke();
  ctx.restore();

  if (furnace) {
    drawFurnaceSmokePoof(ctx, origin, radius, t);
    return;
  }

  strokeBurstTicks(
    ctx,
    origin.x,
    origin.y,
    VISUAL.LASER_HIT_TICKS,
    t * 0.4,
    radius * (0.25 + t * 0.35),
    radius * (0.55 + t * 0.85),
    PALETTE.ROID,
    alpha,
    1,
    VISUAL.ROID_GLOW
  );
}

export function drawRoidsRelative(ship: Ship, roids: readonly Roid[]): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const scale = canvasManager.getPlayfieldScale();
  const silhouettes = prepareRoidSilhouetteSprites(ctx, scale);
  const viewport = canvasManager.getViewportSize();
  const viewW = viewport.width;
  const viewH = viewport.height;

  const now = performance.now();
  for (const [id, startedAt] of latchShudders) {
    if (now - startedAt >= 240) {
      latchShudders.delete(id);
    }
  }
  for (const roid of roids) {
    if (!canDrawAsteroid(roid)) {
      continue;
    }

    const screenPos = canvasManager.worldToScreenInto(roidScreen, roid.position, ship.position);
    const latchStart = latchShudders.get(roid.id);
    if (latchStart !== undefined) {
      const kick = latchShudderOffset(now - latchStart);
      screenPos.x += kick;
      screenPos.y += kick * 0.35;
    }
    const r = roid.r * scale;
    if (
      screenPos.x < -r ||
      screenPos.y < -r ||
      screenPos.x > viewW + r ||
      screenPos.y > viewH + r
    ) {
      continue;
    }
    if (!isAsteroidLit(roid)) {
      continue;
    }
    ctx.save();
    if (roid.glowtoy) {
      ctx.globalAlpha = Math.min(1, roid.glowtoy.charge * 2);
      ctx.strokeStyle = '#a2ffcf';
      ctx.lineWidth = 1 + roid.glowtoy.charge * 2;
      ctx.beginPath();
      ctx.arc(screenPos.x, screenPos.y, r + 5 + roid.glowtoy.charge * 8, 0, Math.PI * 2);
      ctx.stroke();
      if (!roid.glowtoy.cacheRevealed && roid.glowtoy.charge >= 0.7) {
        const cache = canvasManager.worldToScreen(roid.glowtoy.cachePosition, ship.position);
        ctx.setLineDash([2, 12]);
        ctx.beginPath();
        ctx.moveTo(screenPos.x, screenPos.y);
        ctx.lineTo(cache.x, cache.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    const offsets = drawingOffsets(roid.offsets);
    const vertices = Math.max(roid.vertices, 1);
    drawCachedRoidSilhouette(ctx, silhouettes, roid, screenPos, offsets, vertices);
    if (roid.material) {
      drawAsteroidMaterialDetails(
        ctx,
        roid.material,
        screenPos.x,
        screenPos.y,
        r,
        roid.angle,
        roid.health / roid.maxHealth
      );
    }
    if (roid.supply) {
      ctx.save();
      ctx.fillStyle = '#78dddc';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Supply · ${roid.supply.value} ore`, screenPos.x, screenPos.y - r - 16);
      ctx.restore();
    }
    if (roid.contourRider) {
      ctx.save();
      ctx.strokeStyle = '#a4eeff';
      ctx.lineWidth = 1.5;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(
          screenPos.x,
          screenPos.y,
          r + 5,
          side > 0 ? -0.6 : Math.PI - 0.6,
          side > 0 ? 0.6 : Math.PI + 0.6
        );
        ctx.stroke();
      }

      ctx.restore();
    }
    drawRoidInteractionCues(ctx, roid, r, screenPos.x, screenPos.y);
    drawAsteroidBoost(ctx, roid, screenPos.x, screenPos.y, r);
    ctx.restore();
  }
  ctx.shadowBlur = 0;
}

/** Paint in-flight breaks after hearths so a last-rock furnace poof stays readable. */
export function drawAsteroidShatterBursts(ship: Ship): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const scale = canvasManager.getPlayfieldScale();
  const viewport = canvasManager.getViewportSize();
  const viewW = viewport.width;
  const viewH = viewport.height;
  const now = performance.now();

  for (let i = shatterBursts.length - 1; i >= 0; i--) {
    const burst = shatterBursts[i];
    if (!burst) {
      continue;
    }
    const elapsed = now - burst.startedAt;
    if (elapsed >= VISUAL.ROID_SHATTER_MS) {
      shatterBursts.splice(i, 1);
      continue;
    }
    const rock = burst.roid;
    if (!canDrawAsteroid(rock)) {
      continue;
    }
    const screen = canvasManager.worldToScreenInto(roidScreen, rock.position, ship.position);
    const radius = rock.r * scale;
    if (
      screen.x < -radius * 3 ||
      screen.y < -radius * 3 ||
      screen.x > viewW + radius * 3 ||
      screen.y > viewH + radius * 3
    ) {
      continue;
    }
    const outline = roidOutline(
      screen,
      radius,
      rock.angle,
      rock.vertices,
      drawingOffsets(rock.offsets)
    );
    drawRoidShatter(
      ctx,
      screen,
      outline,
      radius,
      elapsed / VISUAL.ROID_SHATTER_MS,
      rock.material,
      burst.kind
    );
  }
  ctx.shadowBlur = 0;
}
