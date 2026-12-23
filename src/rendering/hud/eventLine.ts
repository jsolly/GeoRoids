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

const line: HudRect = { x: 0, y: 0, width: 0, height: 0 };

/** The event line's plate this frame, `drop` lower while the call-out holds the top centre. */
export function placeEventLine(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent,
  drop: number
): HudRect {
  const { centerX, y, maxWidth } = layout.event;
  const height = layout.compact ? 24 : 30;
  ctx.font = valueFont(layout.compact ? 11 : 13, 600);
  const width = Math.min(maxWidth, ctx.measureText(event.text).width + height + 18);
  line.x = Math.round(centerX - width / 2);
  line.y = y + drop - height / 2;
  line.width = width;
  line.height = height;
  return line;
}

/**
 * The event line: the most urgent world event or warning in a small lit plate near the top,
 * with a strip that drains as its window runs out ("Meteor shower ends in 29s").
 */
export function drawEventLine(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent,
  slideIn: number,
  /** Where `placeEventLine` put it. */
  { x, y, width, height }: HudRect,
  /** 0..1 how much of it shows. */
  shown: number,
  now: number
): void {
  const px = layout.compact ? 11 : 13;
  const ink = TONE_INK[event.tone];
  const textWidth = width - height - 16;
  ctx.save();
  const eased = 1 - (1 - slideIn) ** 3;
  const top = y - (1 - eased) * 10;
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
