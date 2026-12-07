import { CHARGED_WEAPON } from '../../../shared/chargedWeapon';
import { GAME, LASER, SHIP, WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { cargoCapacity } from '../../../shared/economy';
import { planFurnaceRoute } from '../../../shared/furnaceTravel';
import { NAVIGATION_SALVAGE } from '../../../shared/navigationSalvage';
import { SHIP_ABILITY } from '../../../shared/shipKits';
import { haulerUtilityOf, isResourceTapUtility } from '../../../shared/shipUtilities';
import { UTILITY_FLIGHT } from '../../../shared/utilityFlight';
import type { HaulerUtilityId, Position, ShipKitId, Velocity } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../constants';
import { readToolCycleNotice, TOOL_CYCLE_NOTICE_MS } from '../../input/toolCycleNotice';
import { readAbilityChrome } from '../../input/touchAbility';
import { canvasManager } from '../../rendering/canvasSurface';
import { drawContourSpeedLines } from '../../rendering/contourSpeedLines';
import type { DrawingContext } from '../../rendering/drawingContext';
import type { PlayfieldSize } from '../../rendering/playfieldCamera';
import {
  discardRasterSurface,
  prepareRasterSurface,
  type RasterSurface,
} from '../../rendering/rasterSurface';
import { resolveGlow } from '../../rendering/renderQuality';
import {
  driftSegment,
  easeOutCubic,
  strokeBurstTicks,
  strokePhosphorPolyline as strokeJuicePolyline,
  thrusterFlameGeometry,
} from '../../rendering/vectorJuice';
import { hexToRgba, laserBoltColor } from '../../utils/colorUtils';
import { contourSpeedStrength } from './cruiseMotion';
import { findHarpoonFieldBody } from './harpoonField';
import {
  getHaulerEquipment,
  getKitHullOutline,
  projectHullPoint,
  projectHullPolyline,
  projectKitHullEdges,
} from './hullOutlines';
import type { Ship } from './Ship';

/** Hauler cable. Cream line separates the cable from the hull. */
/** Latch tip / hook head. Game Director PASS: amber tip on the cream cable. */

const laserScreen = { x: 0, y: 0 };
const shipScreen = { x: 0, y: 0 };

export function strokeKitHullOutline(
  ctx: DrawingContext,
  centerX: number,
  centerY: number,
  radius: number,
  angle: number,
  color: string,
  kitId?: ShipKitId,
  utility: HaulerUtilityId = 'tow_cable'
): void {
  const outline = getKitHullOutline(kitId);
  strokeJuicePolyline(
    ctx,
    projectHullPolyline(centerX, centerY, radius, angle, outline.hull),
    color,
    VISUAL.SHIP_STROKE_WIDTH,
    VISUAL.SHIP_GLOW,
    outline.hull.closed
  );
  const details =
    outline.kitId === 'hauler'
      ? [...outline.extras, ...getHaulerEquipment(utility)]
      : outline.extras;
  for (const extra of details) {
    strokeJuicePolyline(
      ctx,
      projectHullPolyline(centerX, centerY, radius, angle, extra),
      color,
      VISUAL.SHIP_STROKE_WIDTH,
      VISUAL.SHIP_GLOW,
      extra.closed
    );
  }
}

/** Existing hull edges arrive separately, then meet at their normal ship-space coordinates. */
export function drawHullAssembly(
  ctx: DrawingContext,
  ship: Ship,
  x: number,
  y: number,
  radius: number,
  angle: number,
  color: string,
  now = performance.now()
): boolean {
  const progress = Math.max(0, (now - ship.hullAssemblyStartedAt) / 700);
  if (progress >= 1 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return false;
  }
  const outline = getKitHullOutline(ship.kitId);
  const parts = [
    outline.hull,
    ...outline.extras,
    ...(ship.kitId === 'hauler' ? getHaulerEquipment(haulerUtilityOf(ship)) : []),
  ];
  const separation = radius * 2.5 * (1 - progress) ** 3;
  for (const part of parts) {
    const points = projectHullPolyline(x, y, radius, angle, part);
    const count = points.length - (part.closed ? 0 : 1);
    for (let i = 0; i < count; i++) {
      const from = points[i];
      const to = points[(i + 1) % points.length];
      if (!from || !to) {
        continue;
      }
      const direction = Math.atan2((from.y + to.y) / 2 - y, (from.x + to.x) / 2 - x);
      const dx = Math.cos(direction) * separation;
      const dy = Math.sin(direction) * separation;
      strokeJuicePolyline(
        ctx,
        [
          { x: from.x + dx, y: from.y + dy },
          { x: to.x + dx, y: to.y + dy },
        ],
        color,
        VISUAL.SHIP_STROKE_WIDTH,
        VISUAL.SHIP_GLOW,
        false
      );
    }
  }
  return true;
}

export function strokePhosphorSegment(
  ctx: DrawingContext,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number,
  glow: number,
  alpha = 1
): void {
  const trace = (): void => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = width;
  ctx.shadowColor = color;
  ctx.shadowBlur = resolveGlow(glow);
  ctx.strokeStyle = hexToRgba(color, 0.5 * alpha);
  trace();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = hexToRgba(color, alpha);
  trace();
  ctx.stroke();
  ctx.restore();
}

export function drawGenericThruster(
  x: number,
  y: number,
  angle: number,
  radius: number,
  color: string = PALETTE.LOCAL,
  kitId?: ShipKitId
): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const outline = getKitHullOutline(kitId);
  const flicker = Math.floor(performance.now() / VISUAL.THRUSTER_FLICKER_MS) % 2 === 0;
  const lengthRatio = flicker ? VISUAL.THRUSTER_LENGTH_RATIO : VISUAL.THRUSTER_FLICKER_RATIO;
  for (const aft of outline.nozzles) {
    const rear = projectHullPoint(x, y, radius, angle, aft);
    const flame = thrusterFlameGeometry(
      x,
      y,
      angle,
      radius,
      lengthRatio,
      VISUAL.THRUSTER_CORE_RATIO,
      rear
    );

    strokeJuicePolyline(
      ctx,
      [flame.left, flame.tip, flame.right],
      color,
      VISUAL.THRUSTER_STROKE_WIDTH,
      VISUAL.THRUSTER_GLOW,
      false
    );
    strokeJuicePolyline(
      ctx,
      [flame.coreLeft, flame.coreTip, flame.coreRight],
      color,
      VISUAL.THRUSTER_STROKE_WIDTH * 0.75,
      VISUAL.THRUSTER_GLOW * 0.55,
      false,
      0.7
    );
  }
}

export function drawThruster(ship: Ship, color: string = ship.color): void {
  const cvs = canvasManager.getCanvas();
  if (!cvs) {
    return;
  }

  if (!ship.exploding && ship.thrusting) {
    const viewport = canvasManager.getViewportSize();
    const ctx = canvasManager.getContext();
    if (ctx) {
      drawContourSpeedLines(
        ctx,
        viewport.width / 2,
        viewport.height / 2,
        ship.angle,
        ship.r,
        contourSpeedStrength(ship),
        performance.now()
      );
    }
    drawGenericThruster(
      viewport.width / 2,
      viewport.height / 2,
      ship.angle,
      ship.r,
      color,
      ship.kitId
    );
  }
}

export function drawThrusterAtPosition(
  ship: Ship,
  shipPosition: { x: number; y: number },
  color: string = ship.color
): void {
  const cvs = canvasManager.getCanvas();
  if (!cvs) {
    return;
  }

  if (!ship.exploding && ship.thrusting) {
    const screen = canvasManager.worldToScreenInto(shipScreen, ship.position, shipPosition);
    const scale = canvasManager.getPlayfieldScale();
    const viewport = canvasManager.getViewportSize();
    const cull = ship.r * 3 * scale;
    if (
      screen.x < -cull ||
      screen.y < -cull ||
      screen.x > viewport.width + cull ||
      screen.y > viewport.height + cull
    ) {
      return;
    }
    drawGenericThruster(screen.x, screen.y, ship.angle, ship.r * scale, color, ship.kitId);
  }
}

// Helper function to draw player name under ship
export function drawPlayerName(
  name: string,
  x: number,
  y: number,
  shipRadius: number,
  color: string = PALETTE.HUD
): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const nameY = y + shipRadius + 14;

  ctx.save();
  ctx.fillStyle = hexToRgba(color, VISUAL.NAME_LABEL_ALPHA);
  ctx.font = VISUAL.NAME_LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(name, x, nameY);
  ctx.restore();
}

// Vector break-up: hull edges pop, then drift; ring + ticks — no filled fireball.
function drawVectorExplosion(
  ctx: DrawingContext,
  x: number,
  y: number,
  radius: number,
  angle: number,
  progress: number,
  color: string,
  kitId?: ShipKitId
): void {
  const t = clampExplosion(progress);
  const pop = easeOutCubic(t);
  const alpha = 1 - t * 0.85;
  const spread = radius * VISUAL.EXPLOSION_SPREAD_RATIO;
  const origin = { x, y };
  const edges = projectKitHullEdges(x, y, radius, angle, kitId);

  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha * 0.85);
  ctx.shadowColor = color;
  ctx.shadowBlur = resolveGlow(VISUAL.EXPLOSION_STROKE_WIDTH + 1);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, radius * (0.55 + pop * VISUAL.EXPLOSION_RING_RATIO), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.shadowColor = color;
  ctx.shadowBlur = resolveGlow(VISUAL.EXPLOSION_STROKE_WIDTH);
  ctx.lineWidth = VISUAL.EXPLOSION_STROKE_WIDTH;
  ctx.lineCap = 'round';

  for (const [a, b] of edges) {
    const edge = driftSegment(a, b, origin, t, spread, 0.7);
    ctx.beginPath();
    ctx.moveTo(edge.a.x, edge.a.y);
    ctx.lineTo(edge.b.x, edge.b.y);
    ctx.stroke();
  }
  ctx.restore();

  const sparkInner = radius * (0.35 + pop * 1.15);
  const sparkOuter = sparkInner + radius * (0.35 + (1 - t) * 0.2);
  strokeBurstTicks(
    ctx,
    x,
    y,
    VISUAL.EXPLOSION_SPARKS,
    angle + 0.35,
    sparkInner,
    sparkOuter,
    color,
    alpha,
    1,
    VISUAL.EXPLOSION_STROKE_WIDTH
  );
  strokeBurstTicks(
    ctx,
    x,
    y,
    VISUAL.EXPLOSION_HIT_TICKS,
    angle,
    radius * (0.2 + pop * 0.4),
    radius * (1.1 + pop * 1.1),
    color,
    alpha * 0.75,
    1,
    VISUAL.EXPLOSION_STROKE_WIDTH
  );
}

function clampExplosion(progress: number): number {
  return Math.min(Math.max(progress, 0), 1);
}

function explosionProgress(ship: Ship): number {
  return 1 - ship.explodeTime / SHIP.EXPLODE_DURATION_FRAMES;
}

export function drawShipExplosionAtPosition(
  ship: Ship,
  shipPosition: { x: number; y: number },
  color?: string
): void {
  const ctx = canvasManager.getContext();
  const cvs = canvasManager.getCanvas();
  if (!ctx || !cvs) {
    return;
  }

  const screen = canvasManager.worldToScreenInto(shipScreen, ship.position, shipPosition);
  const scale = canvasManager.getPlayfieldScale();
  drawVectorExplosion(
    ctx,
    screen.x,
    screen.y,
    ship.r * scale,
    ship.angle,
    explosionProgress(ship),
    color ?? ship.color ?? WIRE_PALETTE.REMOTE,
    ship.kitId
  );
}

interface LaserBoltSprite extends RasterSurface {
  originX: number;
  originY: number;
}

interface LaserBoltSprites {
  dpr: number;
  scale: number;
  glow: number;
  baseColor: string;
  // drawLaserBolts supplies only baseColor or the bounced-bolt danger color.
  // Replacing this cache on a baseColor change bounds it to two sprites.
  colors: Map<string, LaserBoltSprite>;
}

let laserBoltSprites: LaserBoltSprites | null = null;
const idleLaserBoltSurfaces: RasterSurface[] = [];

export function clearLaserBoltArtwork(): void {
  for (const sprite of laserBoltSprites?.colors.values() ?? []) {
    discardRasterSurface(sprite);
  }
  for (const surface of idleLaserBoltSurfaces) {
    discardRasterSurface(surface);
  }
  idleLaserBoltSurfaces.length = 0;
  laserBoltSprites = null;
}

/** Read once per drawLaserBolts batch, outside its projectile loop. */
function prepareLaserBoltSprites(
  ctx: CanvasRenderingContext2D,
  baseColor: string,
  scale: number
): LaserBoltSprites {
  const glow = resolveGlow(VISUAL.LASER_GLOW);
  const dpr = canvasManager.getRasterPixelRatio(ctx, glow);
  if (
    !laserBoltSprites ||
    laserBoltSprites.dpr !== dpr ||
    laserBoltSprites.scale !== scale ||
    laserBoltSprites.glow !== glow ||
    laserBoltSprites.baseColor !== baseColor
  ) {
    for (const sprite of laserBoltSprites?.colors.values() ?? []) {
      idleLaserBoltSurfaces.push({ canvas: sprite.canvas, context: sprite.context });
    }
    laserBoltSprites = { dpr, scale, glow, baseColor, colors: new Map() };
  }
  return laserBoltSprites;
}

/** A glowing ball with a bright core, painted once and centered on (x, y). */
function paintLaserBolt(
  ctx: DrawingContext,
  x: number,
  y: number,
  color: string,
  scale: number
): void {
  const trailLength = VISUAL.LASER_TRAIL_LENGTH * scale;
  const radius = VISUAL.LASER_LENGTH / 2;
  if (trailLength > 0) {
    strokePhosphorSegment(
      ctx,
      x - radius - trailLength,
      y,
      x - radius,
      y,
      color,
      VISUAL.LASER_STROKE_WIDTH * 0.7,
      VISUAL.LASER_GLOW * 0.55,
      0.38
    );
  }
  const disc = (r: number): void => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
  };
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = resolveGlow(VISUAL.LASER_GLOW);
  ctx.fillStyle = hexToRgba(color, 0.5);
  disc(radius);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = color;
  disc(radius - 0.5);
  ctx.fill();
  ctx.fillStyle = VISUAL.LASER_CORE_COLOR;
  disc(VISUAL.LASER_CORE_WIDTH / 2);
  ctx.fill();
  ctx.restore();
}

function laserBoltSprite(cache: LaserBoltSprites, color: string): LaserBoltSprite | undefined {
  const existing = cache.colors.get(color);
  if (existing) {
    return existing;
  }

  const halfLength = (VISUAL.LASER_LENGTH / 2) * cache.scale;
  const trailLength = VISUAL.LASER_TRAIL_LENGTH * cache.scale;
  // Match the main context's DPR transform and the painter's existing blur values.
  // Keep room for the thick body and the complete soft halo in backing pixels.
  const padding = Math.ceil(VISUAL.LASER_STROKE_WIDTH / 2 + (3 * cache.glow + 2) / cache.dpr);
  const surface = prepareRasterSurface(
    Math.ceil((halfLength * 2 + trailLength + padding * 2) * cache.dpr),
    Math.ceil(padding * 2 * cache.dpr),
    idleLaserBoltSurfaces.pop(),
    'Laser bolt canvas context unavailable'
  );
  if (!surface) {
    return undefined;
  }
  const { canvas, context: ctx } = surface;
  const sprite = {
    canvas,
    context: ctx,
    originX: padding + halfLength + trailLength,
    originY: padding,
  };
  try {
    ctx.setTransform(cache.dpr, 0, 0, cache.dpr, 0, 0);
    paintLaserBolt(ctx, sprite.originX, sprite.originY, color, cache.scale);
  } catch (error) {
    discardRasterSurface(surface);
    throw error;
  }
  cache.colors.set(color, sprite);
  return sprite;
}

function drawCachedLaserBolt(
  ctx: CanvasRenderingContext2D,
  cache: LaserBoltSprites,
  color: string,
  x: number,
  y: number,
  velocityX: number,
  velocityY: number,
  energy = 1
): void {
  const sprite = laserBoltSprite(cache, color);
  // A stationary bolt faces screen-right.
  const angle = Math.hypot(velocityX, velocityY) > 0 ? Math.atan2(velocityY, velocityX) : 0;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(Math.sqrt(energy), energy);
  ctx.shadowBlur = 0;
  if (!sprite) {
    paintLaserBolt(ctx, 0, 0, color, cache.scale);
    ctx.restore();
    return;
  }
  ctx.drawImage(
    sprite.canvas,
    -sprite.originX,
    -sprite.originY,
    sprite.canvas.width / cache.dpr,
    sprite.canvas.height / cache.dpr
  );
  ctx.restore();
}

export function drawLaserBolts(
  lasers: Array<{
    position: Position;
    velocity: Velocity;
    explodeTime: number;
    bounceCount?: number;
    energy?: number;
  }>,
  color: string,
  viewerPosition: Position
): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }

  const cvs = canvasManager.getCanvas();
  const viewport = cvs ? canvasManager.getViewportSize() : undefined;
  const viewW = viewport?.width ?? Number.POSITIVE_INFINITY;
  const viewH = viewport?.height ?? Number.POSITIVE_INFINITY;
  const cullPad =
    (VISUAL.LASER_LENGTH + VISUAL.LASER_EXPLODE_RADIUS) * canvasManager.getPlayfieldScale();

  const scale = canvasManager.getPlayfieldScale();
  const sprites = prepareLaserBoltSprites(ctx, color, scale);

  for (const laser of lasers) {
    const screenPos = canvasManager.worldToScreenInto(laserScreen, laser.position, viewerPosition);
    if (
      screenPos.x < -cullPad ||
      screenPos.y < -cullPad ||
      screenPos.x > viewW + cullPad ||
      screenPos.y > viewH + cullPad
    ) {
      continue;
    }

    const boltColor = laserBoltColor(color, laser.bounceCount);
    if (laser.explodeTime === 0) {
      const velocity = laser.velocity;
      drawCachedLaserBolt(
        ctx,
        sprites,
        boltColor,
        screenPos.x,
        screenPos.y,
        velocity.x,
        velocity.y,
        laser.energy ?? 1
      );
    } else {
      const t = 1 - laser.explodeTime / Math.ceil(LASER.EXPLODE_DURATION * GAME.FPS);
      const ringRadius = VISUAL.LASER_EXPLODE_RADIUS * (0.55 + t * 1.15);
      const alpha = 1 - t * 0.7;
      ctx.save();
      ctx.shadowColor = boltColor;
      ctx.shadowBlur = resolveGlow(VISUAL.LASER_GLOW);
      ctx.strokeStyle = hexToRgba(boltColor, alpha);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(screenPos.x, screenPos.y, ringRadius, 0, Math.PI * 2, false);
      ctx.stroke();
      ctx.restore();
      strokeBurstTicks(
        ctx,
        screenPos.x,
        screenPos.y,
        VISUAL.LASER_HIT_TICKS,
        t * 0.5,
        ringRadius * 0.35,
        ringRadius * 1.35,
        boltColor,
        alpha,
        1,
        VISUAL.LASER_GLOW
      );
    }
  }
}

export function drawLasers(
  ship: Ship,
  color?: string,
  viewerShipPosition?: { x: number; y: number }
): void {
  drawLaserBolts(ship.lasers, color ?? PALETTE.LASER_LOCAL, viewerShipPosition ?? ship.position);
}

/** Fast travel adds a flame behind the equipped hull. */
function drawFurnaceTravelFlame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  angle: number
): void {
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const flame = reducedMotion ? 2 : 2.2 + Math.sin(performance.now() / 45) * 0.35;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = PALETTE.LASER_LOCAL;
  ctx.shadowColor = PALETTE.LASER_LOCAL;
  ctx.shadowBlur = resolveGlow(18);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-radius * 0.65, -radius * 0.3);
  ctx.lineTo(-radius * flame, 0);
  ctx.lineTo(-radius * 0.65, radius * 0.3);
  ctx.stroke();
  ctx.restore();
}

// Ship rendering with world coordinates (for other players)
export function drawShipAtPosition(
  ship: Ship,
  shipPosition: { x: number; y: number },
  color?: string,
  playerName?: string
): void {
  const ctx = canvasManager.getContext();
  const cvs = canvasManager.getCanvas();

  if (!ctx || !cvs || ship.exploding || ship.health <= 0) {
    return;
  }

  const screen = canvasManager.worldToScreenInto(shipScreen, ship.position, shipPosition);
  const scale = canvasManager.getPlayfieldScale();
  const viewport = canvasManager.getViewportSize();
  const screenX = screen.x;
  const screenY = screen.y;
  const shipR = ship.r * scale;
  const cull = shipR * 3;
  if (
    screenX < -cull ||
    screenY < -cull ||
    screenX > viewport.width + cull ||
    screenY > viewport.height + cull
  ) {
    return;
  }

  if (ship.navigationAssistFrames > 0) {
    ctx.save();
    ctx.strokeStyle = '#a4eeff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(
      screenX,
      screenY,
      shipR * 1.25,
      -Math.PI / 2,
      -Math.PI / 2 +
        Math.PI * 2 * Math.min(1, ship.navigationAssistFrames / NAVIGATION_SALVAGE.frames)
    );
    ctx.stroke();
    ctx.restore();
  }
  const charge =
    ship.weaponChargeStartedAt === null
      ? ship.weaponChargeFrames
      : ((performance.now() - ship.weaponChargeStartedAt) * GAME.FPS) / 1000;
  if (charge > 0) {
    const fraction = Math.min(1, charge / CHARGED_WEAPON.fullFrames);
    ctx.save();
    ctx.strokeStyle = PALETTE.LASER_LOCAL;
    ctx.shadowColor = PALETTE.LASER_LOCAL;
    ctx.shadowBlur = resolveGlow(18);
    ctx.lineWidth = 2 + fraction * 4;
    ctx.beginPath();
    ctx.arc(
      screenX,
      screenY,
      shipR * (1.5 + fraction),
      -Math.PI / 2,
      -Math.PI / 2 + fraction * Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();
  }
  drawFloatingHealthCapsule(ctx, ship, screenX, screenY, shipR);
  drawFloatingCargoCapsule(ctx, ship, screenX, screenY, shipR);
  drawAbilityRecharge(ctx, ship, screenX, screenY, shipR);

  if (ship.furnaceTransit) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(PALETTE.LASER_LOCAL, 0.55);
    ctx.lineWidth = 3;
    ctx.shadowColor = PALETTE.LASER_LOCAL;
    ctx.shadowBlur = resolveGlow(8);
    ctx.beginPath();
    const route = planFurnaceRoute(ship.furnaceTransit.sourceId, ship.furnaceTransit.destinationId);
    for (let index = 0; index < route.length; index++) {
      const point = route[index];
      if (!point) {
        continue;
      }
      const projected = canvasManager.worldToScreen(point, shipPosition);
      if (index === 0) {
        ctx.moveTo(projected.x, projected.y);
      } else {
        ctx.lineTo(projected.x, projected.y);
      }
    }
    ctx.stroke();
    ctx.restore();
    drawFurnaceTravelFlame(ctx, screenX, screenY, shipR, -ship.angle);
    strokeKitHullOutline(
      ctx,
      screenX,
      screenY,
      shipR,
      ship.angle,
      color ?? ship.color,
      ship.kitId,
      haulerUtilityOf(ship)
    );
    return;
  }
  if (drawHullAssembly(ctx, ship, screenX, screenY, shipR, ship.angle, color ?? ship.color)) {
    return;
  }
  if (ship.blinkCount > 0 && !ship.blinkOn) {
    return;
  }

  const shipColor = color ?? ship.color;

  strokeKitHullOutline(
    ctx,
    screenX,
    screenY,
    shipR,
    ship.angle,
    shipColor,
    ship.kitId,
    haulerUtilityOf(ship)
  );
  drawScoutScanFx(ctx, ship, screenX, screenY, shipR, canvasManager.getViewportSize());

  drawShipImpactFlash(ctx, ship, screenX, screenY, shipR);

  // Draw player name under ship if provided
  if (playerName != null && playerName !== '') {
    drawPlayerName(playerName, screenX, screenY, shipR, shipColor);
  }
  drawToolCycleNotice(ctx, ship, screenX, screenY, shipR);
}

/** Fade the note over its last stretch so it leaves without a pop. */
const TOOL_CYCLE_NOTICE_FADE_MS = 400;

/**
 * A short note under the local ship's name answering each scroll: which tool
 * is now equipped, or that there is nothing else to switch to.
 */
function drawToolCycleNotice(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  shipR: number
): void {
  if (!ship.isLocalPlayer) {
    return;
  }
  const notice = readToolCycleNotice();
  const age = performance.now() - notice.at;
  if (notice.count === 0 || age < 0 || age >= TOOL_CYCLE_NOTICE_MS) {
    return;
  }
  const alpha = Math.min(1, (TOOL_CYCLE_NOTICE_MS - age) / TOOL_CYCLE_NOTICE_FADE_MS);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = notice.changed ? PALETTE.LOCAL : PALETTE.HUD_MUTED;
  ctx.font = VISUAL.NAME_LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(notice.message, screenX, screenY + shipR + 30);
  ctx.restore();
}

/** Tether geometry is already in screen space; keep it hairline at every zoom. */
export function harpoonTetherStyle(): { dash: number[]; lineWidth: number; tipRadius: number } {
  return {
    // Solid cream — dashes ate the GD lock pixels on zoomed 1:1 samples.
    dash: [],
    lineWidth: 1.5,
    tipRadius: 3.5,
  };
}

/** World-space cable. Drawn even when the hull is exploding or culled. */
export function drawHaulerHarpoonRelative(
  ship: Ship,
  cameraShipPosition: { x: number; y: number }
): void {
  const ctx = canvasManager.getContext();
  const cvs = canvasManager.getCanvas();
  if (!ctx || !cvs) {
    return;
  }
  const screen = canvasManager.worldToScreenInto(shipScreen, ship.position, cameraShipPosition);
  drawHaulerHarpoonVfx(ctx, ship, screen.x, screen.y, cameraShipPosition);
}

/** Tether + amber tip. Hauler only — other kits never draw this. */
export function drawHaulerHarpoonVfx(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  cameraShipPosition: { x: number; y: number }
): void {
  if (ship.utilityFlight) {
    drawUtilityFlight(ctx, ship, screenX, screenY, cameraShipPosition);
  }
  if (ship.kitId !== 'hauler' || ship.harpoonTargetId === null) {
    return;
  }
  const target = findHarpoonFieldBody(ship.harpoonTargetId);
  const latchWorld = target?.position ?? ship.harpoonLatchPos;
  if (!latchWorld) {
    return;
  }
  if (target) {
    ship.harpoonLatchPos = { x: target.position.x, y: target.position.y };
  } else {
    ship.harpoonLatchPos ??= { x: latchWorld.x, y: latchWorld.y };
  }

  const latch = canvasManager.worldToScreen(latchWorld, cameraShipPosition);
  const style = harpoonTetherStyle();
  ctx.save();
  ctx.strokeStyle = PALETTE.LOOT;
  ctx.lineWidth = style.lineWidth;
  ctx.setLineDash(style.dash);
  ctx.beginPath();
  ctx.moveTo(screenX, screenY);
  ctx.lineTo(latch.x, latch.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = PALETTE.LASER_LOCAL;
  ctx.strokeStyle = PALETTE.LASER_LOCAL;
  ctx.beginPath();
  ctx.arc(latch.x, latch.y, style.tipRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (isResourceTapUtility(ship)) {
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const cycle = (now / 1000) % 1;
    for (let i = 0; i < 5; i++) {
      const u = (cycle + i / 5) % 1;
      const x = latch.x + (screenX - latch.x) * u;
      const y = latch.y + (screenY - latch.y) * u;
      ctx.fillStyle = i === 4 ? PALETTE.LASER_LOCAL : PALETTE.LOOT;
      ctx.beginPath();
      ctx.arc(x, y, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const SCOUT_SCAN_PULSE_COUNT = SHIP_ABILITY.SCAN_PULSES;
const SCOUT_SCAN_PULSE_FRAMES = SHIP_ABILITY.SCAN_FRAMES / SCOUT_SCAN_PULSE_COUNT;
const SCOUT_SCAN_EDGE_OVERSHOOT = 1.1;
const SCOUT_SCAN_FADE_START = 0.75;
const SCOUT_SCAN_MAX_ALPHA = 0.28;

export interface ScoutScanVisualHost {
  kitId: Ship['kitId'];
  abilityActiveFrames: number;
  health: number;
  exploding: boolean;
}

interface ScoutScanPulse {
  readonly radius: number;
  readonly alpha: number;
}

/** The single expanding radar pulse, measured in viewport pixels. */
export function scoutScanPulseGeometry(
  pulseIndex: number,
  screenX: number,
  screenY: number,
  shipR: number,
  abilityActiveFrames: number,
  viewport: Readonly<PlayfieldSize>
): ScoutScanPulse | undefined {
  if (
    !Number.isInteger(pulseIndex) ||
    pulseIndex < 0 ||
    pulseIndex >= SCOUT_SCAN_PULSE_COUNT ||
    !Number.isFinite(abilityActiveFrames) ||
    abilityActiveFrames <= 0
  ) {
    return undefined;
  }

  const elapsedFrames = Math.min(
    SHIP_ABILITY.SCAN_FRAMES,
    Math.max(0, SHIP_ABILITY.SCAN_FRAMES - abilityActiveFrames)
  );
  const pulseElapsed = elapsedFrames - pulseIndex * SCOUT_SCAN_PULSE_FRAMES;
  if (pulseElapsed < 0 || pulseElapsed >= SCOUT_SCAN_PULSE_FRAMES) {
    return undefined;
  }

  const farthestCornerX = Math.max(screenX, viewport.width - screenX);
  const farthestCornerY = Math.max(screenY, viewport.height - screenY);
  const edgeRadius = Math.max(
    shipR,
    Math.hypot(farthestCornerX, farthestCornerY) * SCOUT_SCAN_EDGE_OVERSHOOT
  );
  const progress = pulseElapsed / SCOUT_SCAN_PULSE_FRAMES;
  const fade = progress <= SCOUT_SCAN_FADE_START ? 1 : (1 - progress) / (1 - SCOUT_SCAN_FADE_START);
  return {
    radius: shipR + (edgeRadius - shipR) * progress,
    alpha: SCOUT_SCAN_MAX_ALPHA * fade,
  };
}

/** Draw the Scout radar sweep in viewport space; it never changes scan gameplay. */
export function drawScoutScanFx(
  ctx: DrawingContext,
  host: ScoutScanVisualHost,
  screenX: number,
  screenY: number,
  shipR: number,
  viewport: Readonly<PlayfieldSize>
): void {
  if (
    host.kitId !== 'scout' ||
    host.exploding ||
    host.health <= 0 ||
    host.abilityActiveFrames <= 0
  ) {
    return;
  }

  for (let pulseIndex = 0; pulseIndex < SCOUT_SCAN_PULSE_COUNT; pulseIndex += 1) {
    const pulse = scoutScanPulseGeometry(
      pulseIndex,
      screenX,
      screenY,
      shipR,
      host.abilityActiveFrames,
      viewport
    );
    if (!pulse) {
      continue;
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = VISUAL.SHIP_STROKE_WIDTH;
    ctx.shadowColor = PALETTE.LOCAL;
    ctx.shadowBlur = resolveGlow(VISUAL.SHIP_GLOW);
    ctx.strokeStyle = hexToRgba(PALETTE.LOCAL, pulse.alpha);
    ctx.beginPath();
    ctx.arc(screenX, screenY, pulse.radius, 0, Math.PI * 2, false);
    ctx.stroke();
    ctx.restore();
  }
}

function drawShipImpactFlash(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  shipR: number
): void {
  if (ship.impactFlashFrames <= 0) {
    return;
  }

  const t = 1 - ship.impactFlashFrames / SHIP.IMPACT_FLASH_FRAMES;
  const alpha = 1 - t * 0.7;
  const ring = shipR * (1.15 + t * 0.55);
  ctx.save();
  ctx.strokeStyle = hexToRgba(PALETTE.DANGER, alpha);
  ctx.lineWidth = 1.15;
  ctx.shadowColor = PALETTE.DANGER;
  ctx.shadowBlur = resolveGlow(VISUAL.SHIP_GLOW + 1);
  ctx.beginPath();
  ctx.arc(screenX, screenY, ring, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  strokeBurstTicks(
    ctx,
    screenX,
    screenY,
    VISUAL.EXPLOSION_HIT_TICKS,
    t,
    shipR * 0.85,
    ring * 1.25,
    PALETTE.DANGER,
    alpha,
    1,
    VISUAL.SHIP_GLOW
  );
}

function drawFloatingHealthCapsule(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  shipR: number
): void {
  const damaged = ship.health < ship.maxHealth;
  if (ship.isLocalPlayer && !damaged && ship.impactFlashFrames <= 0) {
    return;
  }

  const barWidth = shipR * 2.4;
  const barY = screenY - shipR - 10;
  const barX = screenX - barWidth / 2;
  const healthPercent = Math.max(0, ship.health / ship.maxHealth);
  const currentWidth = barWidth * healthPercent;

  // Two hairline strokes: a muted track and the remaining-health segment on top.
  ctx.save();
  ctx.lineWidth = VISUAL.HEALTH_CAPSULE_HEIGHT;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = hexToRgba(PALETTE.HUD_MUTED, 0.45);
  ctx.beginPath();
  ctx.moveTo(barX, barY);
  ctx.lineTo(barX + barWidth, barY);
  ctx.stroke();
  if (currentWidth > 0) {
    ctx.strokeStyle = PALETTE.HEALTH;
    ctx.beginPath();
    ctx.moveTo(barX, barY);
    ctx.lineTo(barX + currentWidth, barY);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * The local pilot's hold, as a hairline just above the health line, filling
 * toward a full hold. Hidden while the hold is empty.
 */
function drawFloatingCargoCapsule(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  shipR: number
): void {
  if (!ship.isLocalPlayer || ship.cargo <= 0) {
    return;
  }
  const capacity = cargoCapacity(ship.kitId);
  const barWidth = shipR * 2.4;
  const barY = screenY - shipR - 14;
  const barX = screenX - barWidth / 2;
  const fill = barWidth * Math.min(1, ship.cargo / capacity);

  ctx.save();
  ctx.lineWidth = VISUAL.HEALTH_CAPSULE_HEIGHT;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = hexToRgba(PALETTE.HUD_MUTED, 0.35);
  ctx.beginPath();
  ctx.moveTo(barX, barY);
  ctx.lineTo(barX + barWidth, barY);
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(PALETTE.LOOT, 0.85);
  ctx.beginPath();
  ctx.moveTo(barX, barY);
  ctx.lineTo(barX + fill, barY);
  ctx.stroke();
  ctx.restore();
}

/**
 * The local pilot's ship ability refilling, as a hairline ring around the hull
 * that closes clockwise from the top. Shown only while it recharges, and only
 * with phone controls, which have no Use Ability button to ring.
 */
function drawAbilityRecharge(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  shipR: number
): void {
  // Desktop shows the recharge on the Use Ability button instead.
  if (!ship.isLocalPlayer || !canvasManager.usesTouchControls()) {
    return;
  }
  const chrome = readAbilityChrome(ship);
  if (!chrome.cooling || chrome.active || chrome.unavailable) {
    return;
  }
  const radius = shipR * 1.3;
  const start = -Math.PI / 2;
  ctx.save();
  ctx.lineWidth = VISUAL.HEALTH_CAPSULE_HEIGHT;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = hexToRgba(PALETTE.HUD_MUTED, 0.3);
  ctx.beginPath();
  ctx.arc(screenX, screenY, radius, 0, Math.PI * 2);
  ctx.stroke();
  if (chrome.energy > 0) {
    ctx.strokeStyle = hexToRgba(PALETTE.LOCAL, 0.85);
    ctx.beginPath();
    ctx.arc(screenX, screenY, radius, start, start + chrome.energy * Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawUtilityFlight(
  ctx: DrawingContext,
  ship: Ship,
  screenX: number,
  screenY: number,
  camera: Position
): void {
  const flight = ship.utilityFlight;
  if (!flight) {
    return;
  }
  const tip = canvasManager.worldToScreen(flight.position, camera);
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  if (flight.kind === 'tow') {
    ctx.strokeStyle = PALETTE.LOOT;
    ctx.beginPath();
    ctx.moveTo(screenX, screenY);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.fillStyle = PALETTE.LASER_LOCAL;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = '#67E8F9';
    ctx.fillStyle = '#E0F2FE';
    if (flight.phase === 'disintegrating') {
      const age = 1 - flight.framesLeft / UTILITY_FLIGHT.DISINTEGRATE_FRAMES;
      ctx.globalAlpha = 1 - age;
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const radius = 3 + age * 22;
        ctx.beginPath();
        ctx.arc(
          tip.x + Math.cos(angle) * radius,
          tip.y + Math.sin(angle) * radius,
          1.5,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y - 5);
      ctx.lineTo(tip.x + 5, tip.y);
      ctx.lineTo(tip.x, tip.y + 5);
      ctx.lineTo(tip.x - 5, tip.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}
