import { hexToRgba } from '../../utils/colorUtils';
import type { HudFx } from './hudFx';
import { checkMark, oreIcon, pointsIcon } from './hudIcons';
import type { HudObjective, HudRequirement } from './hudModel';
import {
  drawLabel,
  drawValue,
  HUD_INK,
  type HudRect,
  paintPanel,
  ringGauge,
  segmentedBar,
  shortCount,
} from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

const ACCENT = HUD_INK.local;

function requirementInk(requirement: HudRequirement) {
  return requirement.kind === 'points' ? HUD_INK.points : asteroidMapInk(requirement.kind);
}

function requirementIcon(
  ctx: CanvasRenderingContext2D,
  requirement: HudRequirement,
  cx: number,
  cy: number,
  s: number
): void {
  if (requirement.kind === 'points') {
    pointsIcon(ctx, cx, cy, s * 1.1);
  } else {
    oreIcon(ctx, requirement.kind, cx, cy, s);
  }
}

/** A chip a payout just fed fills with its mineral's light and fades back. */
function chipGlow(
  ctx: CanvasRenderingContext2D,
  ink: string,
  x: number,
  y: number,
  w: number,
  h: number,
  glow: number
): void {
  if (glow <= 0) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = 0.55 * glow;
  ctx.fillStyle = ink;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 0.9 * glow;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x - 1, y - 1, w + 2, h + 2);
  ctx.restore();
}

/**
 * The crew's shared build order: what the pair is building next and what it still needs. Desktop
 * shows every requirement with a gauge and count; a phone keeps one line with a ring, the level
 * being built and an icon per requirement that lights as it is met. A chip a payout just fed
 * glows in its mineral's color.
 */
export function drawObjectiveCard(
  ctx: CanvasRenderingContext2D,
  rect: HudRect,
  objective: HudObjective,
  fx: Pick<HudFx, 'chipGlow'>,
  compact: boolean,
  now: number,
  clear = 0
): void {
  const { x, y, width: w, height: h } = rect;
  ctx.save();
  paintPanel(ctx, rect, {
    rim: ACCENT,
    now,
    cut: compact ? 7 : 10,
    opacity: compact ? 0.78 : 0.84,
    clear,
  });
  if (compact) {
    const cy = y + h / 2;
    // The ring carries the build's percentage, so even a fresh build order reads as a goal.
    ringGauge(ctx, x + 15, cy, 9.5, 2.5, objective.progress, ACCENT);
    drawValue(
      ctx,
      `${Math.floor(objective.progress * 100)}`,
      x + 15,
      cy + 0.5,
      9,
      HUD_INK.text,
      'center',
      700
    );
    const chips = objective.requirements.length;
    const chipStep = 16;
    const chipX = x + w - 6 - chipStep * chips;
    // The strip shares the band with the partner rows, so it names only the level being built.
    drawValue(
      ctx,
      `Lv ${objective.next}`,
      x + 30,
      cy,
      11.5,
      HUD_INK.text,
      'left',
      600,
      Math.max(10, chipX - 6 - (x + 30))
    );
    objective.requirements.forEach((requirement, index) => {
      const cx = chipX + index * chipStep + chipStep / 2;
      const ratio = Math.min(1, requirement.have / Math.max(1, requirement.need));
      chipGlow(
        ctx,
        requirementInk(requirement),
        cx - chipStep / 2 + 1,
        y + 3,
        chipStep - 2,
        h - 6,
        fx.chipGlow(requirement.kind, now)
      );
      // Icons stay lit in their mineral color; the bar under each shows how much is in.
      ctx.globalAlpha = ratio >= 1 ? 1 : 0.8;
      requirementIcon(ctx, requirement, cx, cy - 2, 4.2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = HUD_INK.track;
      ctx.fillRect(cx - 5, cy + 5, 10, 2);
      ctx.fillStyle = ratio >= 1 ? ACCENT : requirementInk(requirement);
      ctx.fillRect(cx - 5, cy + 5, 10 * ratio, 2);
    });
    ctx.restore();
    return;
  }

  const ringX = x + 30;
  const ringY = y + h / 2;
  ringGauge(ctx, ringX, ringY, 19, 4, objective.progress, ACCENT);
  drawValue(
    ctx,
    `${Math.floor(objective.progress * 100)}%`,
    ringX,
    ringY + 0.5,
    12,
    HUD_INK.text,
    'center',
    700
  );

  const textX = x + 60;
  drawLabel(ctx, objective.label, textX, y + 15, 9, ACCENT);
  const titleRight = x + w - 14;
  const nextWidth = drawValue(
    ctx,
    `→ ${objective.next}`,
    titleRight,
    y + 15,
    11,
    HUD_INK.muted,
    'right',
    500
  );
  drawValue(
    ctx,
    objective.title,
    titleRight - nextWidth - 6,
    y + 15,
    12,
    HUD_INK.text,
    'right',
    700
  );

  const chipY = y + 37;
  const chipStep = (w - 60 - 12) / Math.max(1, objective.requirements.length);
  objective.requirements.forEach((requirement, index) => {
    const chipX = textX + chipStep * index;
    const done = requirement.have >= requirement.need;
    const ink = requirementInk(requirement);
    chipGlow(ctx, ink, chipX - 2, chipY - 9, chipStep - 6, 28, fx.chipGlow(requirement.kind, now));
    requirementIcon(ctx, requirement, chipX + 6, chipY, 5.5);
    const barWidth = chipStep - (done ? 30 : 22);
    segmentedBar(
      ctx,
      chipX + 15,
      chipY - 2.5,
      barWidth,
      5,
      requirement.have / Math.max(1, requirement.need),
      done ? ACCENT : ink,
      {
        segments: 4,
        gap: 1.5,
      }
    );
    if (done) {
      checkMark(ctx, chipX + 15 + barWidth + 6, chipY, 3, ACCENT);
    }
    drawValue(
      ctx,
      `${shortCount(Math.min(requirement.have, requirement.need))}/${shortCount(requirement.need)}`,
      chipX + 15,
      chipY + 12,
      9.5,
      done ? hexToRgba(HUD_INK.text, 0.55) : HUD_INK.text,
      'left',
      500
    );
  });
  ctx.restore();
}
