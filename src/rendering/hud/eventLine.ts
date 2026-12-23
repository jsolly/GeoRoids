import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { eventIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import type { HudEvent, HudTone } from './hudModel';
import { drawValue, HUD_INK, paintPanel, valueFont } from './hudStyle';

const TONE_INK: Record<HudTone, string> = {
  info: HUD_INK.text,
  warning: HUD_INK.warning,
  danger: HUD_INK.danger,
};

/**
 * The event line: the most urgent world event or warning in a small lit plate near the top,
 * with a strip that drains as its window runs out ("Meteor shower ends in 29s").
 */
export function drawEventLine(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent | undefined,
  slideIn: number,
  /** Pushed down by this much while the hull call-out holds the top centre. */
  drop: number,
  now: number
): void {
  if (!event) {
    return;
  }
  const { centerX, y, maxWidth } = layout.event;
  const px = layout.compact ? 11 : 13;
  const height = layout.compact ? 24 : 30;
  const ink = TONE_INK[event.tone];
  ctx.save();
  ctx.font = valueFont(px, 600);
  const textWidth = Math.min(ctx.measureText(event.text).width, maxWidth - height - 16);
  const width = Math.min(maxWidth, textWidth + height + 18);
  const eased = 1 - (1 - slideIn) ** 3;
  const top = y + drop - height / 2 - (1 - eased) * 10;
  const x = Math.round(centerX - width / 2);
  ctx.globalAlpha = eased;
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
  fadeIn: number,
  drop: number,
  viewportWidth: number
): void {
  if (text === null || text === '') {
    return;
  }
  const px = layout.compact ? 11 : 13;
  const height = layout.compact ? 24 : 28;
  const ink = WIRE_PALETTE.SATELLITE;
  ctx.save();
  ctx.font = valueFont(px, 700);
  const maxWidth = viewportWidth - 24;
  const textWidth = Math.min(ctx.measureText(text).width, maxWidth - 24);
  const width = textWidth + 28;
  const x = Math.round(viewportWidth / 2 - width / 2);
  const eased = 1 - (1 - fadeIn) ** 3;
  const top = layout.notificationY + drop - height / 2 + (1 - eased) * 6;
  ctx.globalAlpha = eased;
  paintPanel(ctx, { x, y: top, width, height }, { rim: ink, cut: height * 0.3, opacity: 0.74 });
  drawValue(ctx, text, viewportWidth / 2, top + height / 2, px, ink, 'center', 700, textWidth);
  ctx.restore();
}
