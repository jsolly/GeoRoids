import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import { localHit } from '../localHit';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import { HUD_INK, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

const FIGURE_MS = 1900;
const SCATTER_MS = 1100;
/** A spill this large, in ore, draws at full size. */
const FULL_SPILL = 200;
const PIECES = { desktop: 18, phone: 12 } as const;
/** Each piece's turn round the hull from the one before, so they never clump. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const at = { x: 0, y: 0 };

/** 0..1 how large a spill of `ore` is told. */
export function spillForce(ore: number): number {
  return Math.min(1, 0.35 + (0.65 * ore) / FULL_SPILL);
}

/**
 * Ore knocked out of the hold, told at the ship as loudly as a hull hit: the loss as one large red
 * figure on the side away from the blow, and pieces of ore bursting out past it. The ship's red
 * ring and crescent (`ShipTags`, `HudDamage`) and the ore bar's falling cells (`HudMotion`) run on
 * the same hit.
 */
export function drawCargoSpill(
  ctx: CanvasRenderingContext2D,
  labels: HudLabels,
  project: WorldToScreen,
  ship: Position,
  ringR: number,
  /** Canvas bearing toward what hit the ship, or NaN. */
  bearing: number,
  /** Off with the Motion switch or the system's reduced motion: the figure alone tells it. */
  moves: boolean,
  compact: boolean,
  now: number
): void {
  const age = now - localHit.oreAt;
  if (!(age >= 0 && age < FIGURE_MS)) {
    return;
  }
  project(at, ship);
  const force = spillForce(localHit.ore);
  if (moves && age < SCATTER_MS) {
    scatter(ctx, ringR, force, age / SCATTER_MS, compact);
  }
  const t = age / FIGURE_MS;
  const pop = moves ? (t < 0.09 ? 0.6 + 8 * t : 1.32 - Math.min(0.32, (t - 0.09) * 1.8)) : 1;
  const px = (compact ? 30 : 38) * (0.55 + 0.45 * force) * pop;
  const unitPx = px * 0.56;
  const loss = `−${Math.round(localHit.ore)}`;
  ctx.font = valueFont(px, 900);
  const lossWidth = ctx.measureText(loss).width;
  ctx.font = valueFont(unitPx, 900);
  const width = lossWidth + px * 0.2 + ctx.measureText('ORE').width;
  const alpha = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32;
  const rise = 16 * t;
  // Over or under the hull, never beside it, so a hull figure thrown sideways has its own room.
  const up = Number.isNaN(bearing) || Math.sin(bearing) >= 0 ? -1 : 1;
  const reach = ringR + 14 + px / 2;
  labels.request({
    id: 'ore-loss',
    rank: LABEL_RANK.ownDamage + 1,
    width: width + 8,
    height: px,
    spots: [
      { x: at.x, y: at.y + up * reach - rise },
      { x: at.x, y: at.y - up * reach - rise },
      { x: at.x + ringR + width / 2 + 16, y: at.y - rise },
      { x: at.x - ringR - width / 2 - 16, y: at.y - rise },
    ],
    fixed: true,
    paint: (target, x, y) => {
      target.globalAlpha *= alpha;
      target.textAlign = 'left';
      target.textBaseline = 'middle';
      target.lineJoin = 'round';
      const left = x - width / 2;
      const word = (text: string, tx: number, ty: number, size: number, ink: string) => {
        target.font = valueFont(size, 900);
        target.lineWidth = Math.max(4, size * 0.3);
        target.strokeStyle = 'rgba(20, 0, 6, 0.92)';
        target.strokeText(text, tx, ty);
        target.lineWidth = Math.max(1.5, size * 0.09);
        target.strokeStyle = 'rgba(255, 240, 240, 0.95)';
        target.strokeText(text, tx, ty);
        target.fillStyle = ink;
        target.fillText(text, tx, ty);
      };
      word(loss, left, y, px, '#FF3B5C');
      word('ORE', left + lossWidth + px * 0.2, y + px * 0.12, unitPx, '#B8863B');
    },
  });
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
