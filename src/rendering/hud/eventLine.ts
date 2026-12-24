import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { eventIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import type { HudEvent, HudTone } from './hudModel';
import { drawValue, HUD_INK, type HudRect, paintPanel, valueFont } from './hudStyle';

const TONE_INK: Record<HudTone, string> = {
  info: HUD_INK.text,
  warning: HUD_INK.warning,
  danger: HUD_INK.danger,
};

/** The width `text` takes at `px`, up to `most`. */
function lineWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  px: number,
  weight: number,
  most: number
): number {
  ctx.save();
  ctx.font = valueFont(px, weight);
  const { width } = ctx.measureText(text);
  ctx.restore();
  return Math.min(width, most);
}

/** The event line's plate, once it has slid in; null while there is no event. */
export function eventLineRect(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent | undefined,
  drop: number
): HudRect | null {
  if (!event) {
    return null;
  }
  const { centerX, y, maxWidth } = layout.event;
  const height = layout.compact ? 24 : 30;
  const text = lineWidth(ctx, event.text, layout.compact ? 11 : 13, 600, maxWidth - height - 16);
  const width = Math.min(maxWidth, text + height + 18);
  return { x: Math.round(centerX - width / 2), y: y + drop - height / 2, width, height };
}

/** A notice's plate, once it has slid in; null while there is no notice. */
export function toastRect(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  text: string | null,
  drop: number,
  viewportWidth: number
): HudRect | null {
  if (text === null || text === '') {
    return null;
  }
  const height = layout.compact ? 24 : 28;
  const width = lineWidth(ctx, text, layout.compact ? 11 : 13, 700, viewportWidth - 48) + 28;
  return {
    x: Math.round(viewportWidth / 2 - width / 2),
    y: layout.notificationY + drop - height / 2,
    width,
    height,
  };
}

/**
 * The event line: the most urgent world event or warning in a small lit plate near the top,
 * with a strip that drains as its window runs out ("Meteor shower ends in 29s").
 */
export function drawEventLine(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent | undefined,
  /** Its plate (`eventLineRect`). */
  rect: HudRect | null,
  slideIn: number,
  /** 0..1 how much of it shows. */
  shown: number,
  now: number
): void {
  if (!event || !rect) {
    return;
  }
  const px = layout.compact ? 11 : 13;
  const { x, width, height } = rect;
  const ink = TONE_INK[event.tone];
  const textWidth = width - height - 16;
  ctx.save();
  const eased = 1 - (1 - slideIn) ** 3;
  const top = rect.y - (1 - eased) * 10;
  ctx.globalAlpha = eased * shown;
  const urgent = event.tone === 'danger' ? 0.5 + 0.5 * Math.sin(now / 180) : 0;
  paintPanel(
    ctx,
    { x, y: top, width, height },
    { rim: ink, cut: height * 0.3, alert: urgent * 0.35 }
  );
  eventIcon(ctx, event.icon, x + height / 2 + 2, top + height / 2, height * 0.24, ink);
  drawValue(ctx, event.text, x + height + 4, top + height / 2, px, ink, 'left', 600, textWidth);
  if (event.remaining !== null) {
    ctx.fillStyle = HUD_INK.track;
    ctx.fillRect(x + 6, top + height - 3, width - 12, 2);
    ctx.fillStyle = ink;
    ctx.fillRect(x + 6, top + height - 3, (width - 12) * event.remaining, 2);
  }
  ctx.restore();
}

/** Notices (satellite pickups, build results) in a quieter plate under the event line. */
export function drawToast(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  text: string | null,
  /** Its plate (`toastRect`). */
  rect: HudRect | null,
  fadeIn: number
): void {
  if (text === null || !rect) {
    return;
  }
  const px = layout.compact ? 11 : 13;
  const { x, width, height } = rect;
  const ink = WIRE_PALETTE.SATELLITE;
  ctx.save();
  const eased = 1 - (1 - fadeIn) ** 3;
  const top = rect.y + (1 - eased) * 6;
  ctx.globalAlpha = eased;
  paintPanel(ctx, { x, y: top, width, height }, { rim: ink, cut: height * 0.3, opacity: 0.74 });
  drawValue(ctx, text, x + width / 2, top + height / 2, px, ink, 'center', 700, width - 28);
  ctx.restore();
}
