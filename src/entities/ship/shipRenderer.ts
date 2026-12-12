import { CHARGED_WEAPON } from '../../../shared/chargedWeapon';
import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { cargoCapacity } from '../../../shared/economy';
import { planFurnaceRoute } from '../../../shared/furnaceTravel';
import { NAVIGATION_SALVAGE } from '../../../shared/navigationSalvage';
import { SHIP_ABILITY } from '../../../shared/shipKits';
import { haulerUtilityOf } from '../../../shared/shipUtilities';
import { UTILITY_FLIGHT } from '../../../shared/utilityFlight';
import type { Position } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../constants';
import { readToolCycleNotice, TOOL_CYCLE_NOTICE_MS } from '../../input/toolCycleNotice';
import { readAbilityChrome } from '../../input/touchAbility';
import { canvasManager } from '../../rendering/canvasSurface';
import type { DrawingContext } from '../../rendering/drawingContext';
import type { PlayfieldSize } from '../../rendering/playfieldCamera';
import {
  strokeBurstTicks,
  strokePhosphorPolyline as strokeJuicePolyline,
} from '../../rendering/vectorJuice';
import { hexToRgba } from '../../utils/colorUtils';
import { getHaulerEquipment, getKitHullOutline, projectHullPolyline } from './hullOutlines';
import type { Ship } from './Ship';

/** Hauler cable. Cream line separates the cable from the hull. */
/** Latch tip / hook head. Game Director PASS: amber tip on the cream cable. */

const shipScreen = { x: 0, y: 0 };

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
        false
      );
    }
  }
  return true;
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
    return;
  }
  if (drawHullAssembly(ctx, ship, screenX, screenY, shipR, ship.angle, color ?? ship.color)) {
    return;
  }
  if (ship.blinkCount > 0 && !ship.blinkOn) {
    return;
  }

  const shipColor = color ?? ship.color;

  // The lit hull itself is a scene mesh; this pass paints only its floating chrome.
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

/** Tether geometry is already in screen space, so its width stays fixed at every zoom. */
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

/** A launched tool in flight. The latched tow cable itself is a lit scene row. */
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
    try {
      ctx.lineCap = 'round';
      ctx.lineWidth = VISUAL.SHIP_STROKE_WIDTH;
      ctx.strokeStyle = hexToRgba(PALETTE.LOCAL, pulse.alpha);
      ctx.beginPath();
      ctx.arc(screenX, screenY, pulse.radius, 0, Math.PI * 2, false);
      ctx.stroke();
    } finally {
      ctx.restore();
    }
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
    1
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
