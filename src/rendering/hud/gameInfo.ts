import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import {
  cargoCapacity,
  RESOURCES,
  settlementProgress,
  settlementRecipe,
} from '../../../shared/economy';
import type { SettlementState } from '../../../shared-types';
import { PALETTE } from '../../constants';
import { GameStateManager } from '../../core/services/GameStateManager';
import type { Player } from '../../entities/player/Player';
import { getSettlement } from '../../network/worldExploration';
import { hexToRgba } from '../../utils/colorUtils';
import type { PlayfieldSize } from '../playfieldCamera';
import type { HudLayout } from './hudLayout';
import { asteroidMapInk } from './resourceMapMark';

type Resource = (typeof RESOURCES)[number];
const ACCENT = WIRE_PALETTE.SATELLITE;
const POINTS_INK = '#FCD34D';
const TRACK = hexToRgba(PALETTE.HUD, 0.16);
const FONT = 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif';

/** A short count: 18,000 reads 18k and 2,500 reads 2.5k so a requirement chip stays one width. */
function shortCount(value: number): string {
  if (value < 1000) {
    return String(value);
  }
  const thousands = Math.floor(value / 100) / 10;
  return `${value >= 10_000 ? Math.floor(thousands) : thousands}k`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function bar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  ink: string
): void {
  ctx.fillStyle = TRACK;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  const filled = Math.max(0, Math.min(1, ratio)) * w;
  if (filled > 0) {
    ctx.fillStyle = ink;
    roundRect(ctx, x, y, Math.max(h, filled), h, h / 2);
    ctx.fill();
  }
}

/** A cargo crate: a box with a lid line. */
function crateIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.strokeStyle = POINTS_INK;
  ctx.lineWidth = 1.5;
  roundRect(ctx, cx - s, cy - s * 0.8, s * 2, s * 1.6, 1.5);
  ctx.moveTo(cx - s, cy - s * 0.25);
  ctx.lineTo(cx + s, cy - s * 0.25);
  ctx.moveTo(cx, cy - s * 0.8);
  ctx.lineTo(cx, cy + s * 0.8);
  ctx.stroke();
}

/** A four-point star for settlement points. */
function pointsIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? s : s * 0.38;
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fillStyle = POINTS_INK;
  ctx.fill();
}

/** Each ore gets its own silhouette in the colour the radar already uses for it. */
function oreIcon(
  ctx: CanvasRenderingContext2D,
  ore: Resource,
  cx: number,
  cy: number,
  s: number
): void {
  const ink = asteroidMapInk(ore);
  ctx.fillStyle = hexToRgba(ink, 0.28);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (ore === 'crystal') {
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s * 0.75, cy - s * 0.2);
    ctx.lineTo(cx, cy + s);
    ctx.lineTo(cx - s * 0.75, cy - s * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.moveTo(cx - s * 0.75, cy - s * 0.2);
    ctx.lineTo(cx + s * 0.75, cy - s * 0.2);
    ctx.stroke();
    return;
  }
  if (ore === 'ice') {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      const px = cx + Math.cos(a) * s;
      const py = cy + Math.sin(a) * s;
      if (i === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.moveTo(cx, cy - s * 0.55);
    ctx.lineTo(cx, cy + s * 0.55);
    ctx.moveTo(cx - s * 0.48, cy - s * 0.28);
    ctx.lineTo(cx + s * 0.48, cy + s * 0.28);
    ctx.moveTo(cx + s * 0.48, cy - s * 0.28);
    ctx.lineTo(cx - s * 0.48, cy + s * 0.28);
    ctx.stroke();
    return;
  }
  if (ore === 'metal') {
    // An ingot seen from the front.
    ctx.moveTo(cx - s * 0.6, cy - s * 0.55);
    ctx.lineTo(cx + s * 0.6, cy - s * 0.55);
    ctx.lineTo(cx + s, cy + s * 0.55);
    ctx.lineTo(cx - s, cy + s * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    return;
  }
  // Rubble: three loose stones.
  for (const [dx, dy, r] of [
    [-0.42, 0.3, 0.5],
    [0.45, 0.35, 0.45],
    [0.02, -0.4, 0.48],
  ] as const) {
    ctx.moveTo(cx + (dx + r) * s, cy + dy * s);
    ctx.arc(cx + dx * s, cy + dy * s, r * s, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
}

function checkMark(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - s, cy);
  ctx.lineTo(cx - s * 0.25, cy + s * 0.7);
  ctx.lineTo(cx + s, cy - s * 0.7);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function progressRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  width: number,
  ratio: number
): void {
  ctx.lineWidth = width;
  ctx.strokeStyle = TRACK;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  if (ratio > 0) {
    ctx.strokeStyle = ACCENT;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, ratio));
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
}

/** One requirement: icon, a small fill bar, and either what is still owed or a check. */
function requirementChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  icon: (cx: number, cy: number) => void,
  have: number,
  need: number,
  ink: string
): void {
  icon(x + 7, y + 7);
  const done = have >= need;
  bar(ctx, x + 18, y + 4, 26, 5, have / need, done ? ACCENT : ink);
  if (done) {
    checkMark(ctx, x + 51, y + 6.5, 3.5);
  }
  ctx.fillStyle = done ? hexToRgba(PALETTE.HUD, 0.55) : PALETTE.HUD;
  ctx.font = `10px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${shortCount(Math.min(have, need))}/${shortCount(need)}`, x + 18, y + 12);
}

function drawSettlementCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  settlement: SettlementState
): void {
  const recipe = settlementRecipe(settlement.level);
  const progress = settlementProgress(settlement);
  const cardWidth = 326;
  const cardHeight = 68;
  ctx.fillStyle = hexToRgba('#0B1220', 0.62);
  roundRect(ctx, x, y, cardWidth, cardHeight, 10);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(PALETTE.HUD, 0.1);
  ctx.lineWidth = 1;
  ctx.stroke();

  const ringX = x + 30;
  const ringY = y + cardHeight / 2;
  progressRing(ctx, ringX, ringY, 20, 4, progress);
  ctx.fillStyle = PALETTE.HUD;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold 12px ${FONT}`;
  ctx.fillText(`${Math.floor(progress * 100)}%`, ringX, ringY + 0.5);

  const textX = x + 60;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `600 12px ${FONT}`;
  ctx.fillText(`Settlement ${settlement.level}`, textX, y + 9);
  const titleWidth = ctx.measureText(`Settlement ${settlement.level}`).width;
  ctx.fillStyle = hexToRgba(PALETTE.HUD, 0.5);
  ctx.font = `11px ${FONT}`;
  ctx.fillText(`→ ${settlement.level + 1}`, textX + titleWidth + 6, y + 10);

  const chipY = y + 32;
  const chipStep = 52;
  requirementChip(
    ctx,
    textX,
    chipY,
    (cx, cy) => pointsIcon(ctx, cx, cy, 6),
    settlement.points,
    recipe.points,
    POINTS_INK
  );
  RESOURCES.forEach((ore, index) => {
    requirementChip(
      ctx,
      textX + chipStep * (index + 1),
      chipY,
      (cx, cy) => oreIcon(ctx, ore, cx, cy, 5.5),
      settlement.resources[ore],
      recipe.resources[ore],
      asteroidMapInk(ore)
    );
  });
}

export function drawScoreOverlay(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  viewport: PlayfieldSize,
  pilot: Player
): void {
  ctx.save();
  const { x, y } = layout.balance;
  const capacity = cargoCapacity(pilot.ship.kitId);
  const settlement = getSettlement();

  // Cargo: crate, count and a bar that fills toward a full hold.
  crateIcon(ctx, x + 6, y + 8, 5.5);
  ctx.fillStyle = PALETTE.HUD;
  ctx.font = `600 12px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const cargoText = `Cargo ${pilot.cargo}/${capacity}`;
  ctx.fillText(cargoText, x + 18, y + 8.5);
  const cargoTextWidth = ctx.measureText(cargoText).width;
  const cargoBarX = x + 18 + cargoTextWidth + 8;
  bar(ctx, cargoBarX, y + 6, layout.compact ? 40 : 70, 5, pilot.cargo / capacity, POINTS_INK);
  if (!layout.compact && pilot.cargo > 0) {
    ctx.fillStyle = hexToRgba(PALETTE.HUD, 0.55);
    ctx.font = `11px ${FONT}`;
    ctx.fillText('Deliver to a furnace', cargoBarX + 78, y + 8.5);
  }

  if (layout.compact) {
    const progress = settlementProgress(settlement);
    const ringX = x + 6;
    const ringY = layout.settlementY + 8;
    progressRing(ctx, ringX, ringY, 5.5, 2.5, progress);
    ctx.fillStyle = PALETTE.HUD;
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `Settlement ${settlement.level} · ${Math.floor(progress * 100)}%`,
      x + 18,
      ringY + 0.5,
      layout.leaderboard.x - x - 30
    );
  } else {
    drawSettlementCard(ctx, x, layout.settlementY, settlement);
  }

  const gameStateManager = GameStateManager.getInstance();
  if (gameStateManager.hasPickupMessage()) {
    ctx.fillStyle = WIRE_PALETTE.SATELLITE;
    ctx.font = 'bold 14px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(gameStateManager.getPickupMessage(), viewport.width / 2, layout.notificationY);
  }
  ctx.restore();
}
