import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import { localHit } from '../localHit';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import { HUD_INK, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** How long the figures stay at the ship. */
export const LOSS_FIGURE_MS = 1500;
/** The gauge's name, as a share of its figure's height. */
export const UNIT_SHARE = 0.64;
/** What was lost, as a figure. */
export const LOSS_INK = '#FF3B5C';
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

/** One word of the line, and where it starts from the line's left end. */
interface LossWord {
  text: string;
  px: number;
  ink: string;
  hot: boolean;
  left: number;
}

/**
 * What the last blow took, told at the ship in one line: `−39 HULL −110 ORE`, small enough never to
 * cover a ship, on the side away from the blow, while pieces of ore burst out of the hold. A critical
 * hull's own plate (`ShipTags`) waits until the line has gone. The ship's red ring and crescent (`ShipTags`, `HudDamage`) and the falling cells of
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
  const age = now - localHit.at();
  const t = age / LOSS_FIGURE_MS;
  if (!(t >= 0 && t < 1)) {
    return;
  }
  const hullForce = Math.min(1, localHit.hull / ship.maxHealth / FULL_HULL_BLOW);
  const force = Math.max(hullForce, localHit.ore > 0 ? spillForce(localHit.ore) : 0);
  const pop = moves ? (t < 0.09 ? 0.6 + 8 * t : 1.32 - Math.min(0.32, (t - 0.09) * 1.8)) : 1;
  const px = (compact ? 22 : 28) * (0.8 + 0.2 * force) * pop;
  const line: LossWord[] = [];
  let width = 0;
  const add = (text: string, size: number, ink: string, hot: boolean, gap: number) => {
    ctx.font = valueFont(size, 900);
    width += line.length === 0 ? 0 : gap;
    line.push({ text, px: size, ink, hot, left: width });
    width += ctx.measureText(text).width;
  };
  for (const [lost, unit, ink] of [
    [localHit.hull, 'HULL', '#FFD5DC'],
    [localHit.ore, 'ORE', HUD_INK.cargo],
  ] as const) {
    if (lost >= 0.5) {
      add(`−${Math.round(lost)}`, px, LOSS_INK, true, px * 0.5);
      add(unit, px * UNIT_SHARE, ink, false, px * 0.18);
    }
  }
  if (line.length === 0) {
    return;
  }
  project(at, ship.position);
  if (moves && localHit.ore > 0 && oreAge < SCATTER_MS) {
    scatter(ctx, ringR, spillForce(localHit.ore), oreAge / SCATTER_MS, compact);
  }
  const alpha = t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32;
  const height = px;
  const rise = 12 * t;
  // Over or under the hull, on the side away from the blow, so the figures never sit on the rock.
  const up = Number.isNaN(bearing) || Math.sin(bearing) >= 0 ? -1 : 1;
  const reach = ringR + 12 + height / 2;
  const upper = { x: at.x, y: at.y - reach - rise };
  const lower = { x: at.x, y: at.y + reach + 12 - rise };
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
      // The gauges' names first, so a figure's hot outline is never cut by its neighbor's keyline.
      for (const { text, px: size, ink, hot, left } of [...line].reverse()) {
        const drop = hot ? 0 : px * 0.12;
        lossWord(target, text, x - width / 2 + left, y + drop, size, ink, hot);
      }
    },
  });
}

/** A dark keyline, a white-hot outline on the figure itself, then the face: legible on fire. */
export function lossWord(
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
