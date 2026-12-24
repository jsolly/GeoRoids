import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import { localHit } from '../localHit';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import { HULL_CRITICAL } from './hudModel';
import { HUD_INK, valueFont } from './hudStyle';
import { ownHullPlate } from './shipTags';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** How long the figures stay at the ship. */
export const LOSS_FIGURE_MS = 1900;
/** The gauge's name, as a share of its figure's height. */
const UNIT_SHARE = 0.56;
/** A blow taking this share of the hull draws its figure at full size. */
const FULL_HULL_BLOW = 0.25;
const SCATTER_MS = 1100;
/** A spill this large, in ore, draws at full size. */
const FULL_SPILL = 200;
const PIECES = { desktop: 18, phone: 12 } as const;
/** Each piece's turn round the hull from the one before, so they never clump. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Where a figure goes with a ship on every near side: the corners, then further out along each axis. */
const FAR_SPOTS = [
  [1, -1],
  [-1, -1],
  [1, 1],
  [-1, 1],
  [0, -2],
  [0, 2],
  [2, 0],
  [-2, 0],
  [1.6, -2],
  [-1.6, -2],
  [1.6, 2],
  [-1.6, 2],
] as const;

const at = { x: 0, y: 0 };

/** 0..1 how large a spill of `ore` is told. */
export function spillForce(ore: number): number {
  return Math.min(1, 0.35 + (0.65 * ore) / FULL_SPILL);
}

/** One line of the figure: what went, and from which gauge. */
interface LossLine {
  text: string;
  unit: string;
  unitInk: string;
  px: number;
  width: number;
  lossWidth: number;
}

/**
 * What the last blow took, told at the ship: one large red line for the hull and one for the hold,
 * stacked on the side away from the blow, each naming its gauge, while pieces of ore burst out of
 * the hold. The ship's red ring and crescent (`ShipTags`, `HudDamage`) and the falling cells of
 * the two gauges (`HudMotion`) run on the same hit.
 */
export function drawLosses(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  project: WorldToScreen,
  ship: { position: Position; health: number; maxHealth: number },
  ringR: number,
  /** Canvas bearing toward what hit the ship, or NaN. */
  bearing: number,
  /** Off with the Motion switch or the system's reduced motion: the figures alone tell it. */
  moves: boolean,
  compact: boolean,
  now: number
): void {
  const oreAge = now - localHit.oreAt;
  const hullAge = now - localHit.hullAt;
  const lines: LossLine[] = [];
  const add = (age: number, amount: number, force: number, unit: string, unitInk: string) => {
    const t = age / LOSS_FIGURE_MS;
    if (!(t >= 0 && t < 1) || amount < 0.5) {
      return;
    }
    const pop = moves ? (t < 0.09 ? 0.6 + 8 * t : 1.32 - Math.min(0.32, (t - 0.09) * 1.8)) : 1;
    const px = (compact ? 30 : 38) * (0.55 + 0.45 * force) * pop;
    const text = `−${Math.round(amount)}`;
    ctx.font = valueFont(px, 900);
    const lossWidth = ctx.measureText(text).width;
    ctx.font = valueFont(px * UNIT_SHARE, 900);
    const width = lossWidth + px * 0.2 + ctx.measureText(unit).width;
    lines.push({ text, unit, unitInk, px, width, lossWidth });
  };
  const hullForce = Math.min(1, localHit.hull / ship.maxHealth / FULL_HULL_BLOW);
  add(hullAge, localHit.hull, hullForce, 'HULL', '#FFD5DC');
  add(oreAge, localHit.ore, spillForce(localHit.ore), 'ORE', HUD_INK.cargo);
  if (lines.length === 0) {
    return;
  }
  project(at, ship.position);
  if (moves && localHit.ore > 0 && oreAge < SCATTER_MS) {
    scatter(ctx, ringR, spillForce(localHit.ore), oreAge / SCATTER_MS, compact);
  }
  const t = Math.min(...[oreAge, hullAge].filter((age) => age >= 0)) / LOSS_FIGURE_MS;
  const alpha = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32;
  const width = Math.max(...lines.map((line) => line.width));
  const height = lines.reduce((sum, line) => sum + line.px, 0);
  const rise = 16 * t;
  // Over or under the hull, on the side away from the blow, so the figures never sit on the rock.
  const up = Number.isNaN(bearing) || Math.sin(bearing) >= 0 ? -1 : 1;
  const reach = ringR + 14 + height / 2;
  // Under a critical hull hangs its own plate (`ShipTags`).
  const { height: plateHeight, drop } = ownHullPlate(compact);
  const under =
    ship.health / ship.maxHealth < HULL_CRITICAL
      ? Math.max(reach, ringR + drop + plateHeight / 2 + 4 + height / 2 + rise)
      : reach;
  const upper = { x: at.x, y: at.y - reach - rise };
  const lower = { x: at.x, y: at.y + under - rise };
  labels.request({
    id: 'own-loss',
    rank: LABEL_RANK.ownDamage,
    width: width + 8,
    height,
    spots: [
      ...(up < 0 ? [upper, lower] : [lower, upper]),
      { x: at.x + ringR + width / 2 + 16, y: at.y - rise },
      { x: at.x - ringR - width / 2 - 16, y: at.y - rise },
      // In a crowd: out past the partners and the wrecks round the hull.
      ...FAR_SPOTS.map(([dx, dy]) => ({
        x: at.x + dx * (ringR + width / 2 + 30),
        y: at.y + dy * (reach + height * 0.7) - rise,
      })),
    ],
    fixed: true,
    paint: (target, x, y) => {
      target.globalAlpha *= alpha;
      target.textAlign = 'left';
      target.textBaseline = 'middle';
      target.lineJoin = 'round';
      let top = y - height / 2;
      for (const line of lines) {
        const left = x - line.width / 2;
        const lineY = top + line.px / 2;
        const unitX = left + line.lossWidth + line.px * 0.2;
        const unitPx = line.px * UNIT_SHARE;
        word(target, line.unit, unitX, lineY + line.px * 0.12, unitPx, line.unitInk, false);
        word(target, line.text, left, lineY, line.px, '#FF3B5C', true);
        top += line.px;
      }
    },
  });
}

/** A dark keyline, a white-hot outline on the figure itself, then the face: legible on fire. */
function word(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  ink: string,
  hot: boolean
): void {
  ctx.font = valueFont(size, 900);
  ctx.lineWidth = Math.max(4, size * 0.3);
  ctx.strokeStyle = 'rgba(20, 0, 6, 0.92)';
  ctx.strokeText(text, x, y);
  if (hot) {
    ctx.lineWidth = Math.max(1.5, size * 0.09);
    ctx.strokeStyle = 'rgba(255, 240, 240, 0.95)';
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

/** Faceted pieces of ore thrown out of the hull, tumbling and dimming as they slow. */
function scatter(
  ctx: CanvasRenderingContext2D,
  ringR: number,
  force: number,
  t: number,
  compact: boolean
): void {
  const count = Math.round((compact ? PIECES.phone : PIECES.desktop) * force);
  const out = 1 - (1 - t) ** 3;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const angle = i * GOLDEN_ANGLE;
    const far = ringR * (1.5 + 2.6 * ((i * 0.618) % 1)) * (0.7 + 0.3 * force);
    const r = ringR * 0.5 + far * out;
    const size = (compact ? 3.6 : 4.6) * (0.75 + 0.5 * ((i * 0.37) % 1)) * (1 - 0.35 * t);
    const spin = angle + t * (i % 2 === 0 ? 6 : -5);
    const x = at.x + Math.cos(angle) * r;
    const y = at.y + Math.sin(angle) * r;
    ctx.globalAlpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
    ctx.beginPath();
    for (let corner = 0; corner < 5; corner++) {
      const a = spin + (corner / 5) * Math.PI * 2;
      const reach = size * (corner % 2 === 0 ? 1.15 : 0.85);
      ctx.lineTo(x + Math.cos(a) * reach, y + Math.sin(a) * reach);
    }
    ctx.closePath();
    ctx.fillStyle = HUD_INK.cargo;
    ctx.fill();
    ctx.strokeStyle = hexToRgba('#1C1206', 0.85);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // The lit facet, toward the world's upper-left key light.
    ctx.fillStyle = 'rgba(255, 252, 240, 0.85)';
    ctx.fillRect(x - size * 0.5, y - size * 0.55, size * 0.6, size * 0.45);
  }
  ctx.restore();
}
