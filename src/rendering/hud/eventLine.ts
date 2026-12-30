import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { eventIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import type { HudEvent } from './hudModel';
import {
  backIcon,
  drawValue,
  fitText,
  type Glass,
  HUD_INK,
  type HudRect,
  paintPanel,
  valueFont,
  writeOn,
} from './hudStyle';

const EVENT_INK = HUD_INK.warning;
const CHIP = {
  desktop: { height: 32, icon: 8, name: 15, clock: 18, pad: 11 },
  phone: { height: 23, icon: 6.5, name: 0, clock: 15.5, pad: 8 },
} as const;
const TOAST_PX = { desktop: 16, phone: 13 } as const;

function measured(ctx: CanvasRenderingContext2D, text: string, px: number, weight: number): number {
  ctx.save();
  ctx.font = valueFont(px, weight);
  const { width } = ctx.measureText(text);
  ctx.restore();
  return width;
}

/**
 * Where the world event's chip stands, out of the way of anything falling on the ship: over the
 * radar on a desktop, and on a phone under the pilot panel, whatever its height.
 * Null while there is no event.
 */
export function eventChipRect(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent | undefined,
  pilot: HudRect
): HudRect | null {
  if (!event) {
    return null;
  }
  const { event: slot, compact } = layout;
  const look = compact ? CHIP.phone : CHIP.desktop;
  const words =
    measured(ctx, event.clock, look.clock, 800) +
    (look.name > 0 ? measured(ctx, event.name, look.name, 700) + 7 : 0);
  const width = Math.ceil(words + look.icon * 2 + look.pad * 2 + 6);
  return {
    x: compact ? pilot.x : slot.x + slot.width - width,
    y: compact ? pilot.y + pilot.height + 5 : slot.y,
    width,
    height: look.height,
  };
}

/** A notice's plate, once it has slid in; null while there is no notice. */
export function toastRect(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  text: string | null,
  viewportWidth: number
): HudRect | null {
  if (text === null || text === '') {
    return null;
  }
  const px = layout.compact ? TOAST_PX.phone : TOAST_PX.desktop;
  const height = px * 2;
  const width = Math.min(viewportWidth - 24, measured(ctx, text, px, 700) + 28);
  return {
    x: Math.round(viewportWidth / 2 - width / 2),
    y: layout.notificationY,
    width,
    height,
  };
}

/** The most urgent world event as a mark and its clock, with a strip that drains to its end. */
export function drawEventChip(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent | undefined,
  /** Its plate (`eventChipRect`). */
  rect: HudRect | null,
  slideIn: number,
  now: number,
  glass: Glass
): void {
  if (!event || !rect) {
    return;
  }
  const look = layout.compact ? CHIP.phone : CHIP.desktop;
  const { x, y, width, height } = rect;
  const cy = y + height / 2 - 1;
  ctx.save();
  ctx.globalAlpha = 1 - (1 - slideIn) ** 3;
  const beat = event.active ? 0.5 + 0.5 * Math.sin(now / 260) : 0;
  const face = paintPanel(ctx, rect, { rim: EVENT_INK, cut: height * 0.3, glass });
  writeOn(ctx, glass, face, () => {
    const iconX = x + look.pad + look.icon;
    backIcon(ctx, iconX, cy, look.icon * 1.35);
    eventIcon(ctx, event.icon, iconX, cy, look.icon * (1 + 0.1 * beat), EVENT_INK);
    if (look.name > 0) {
      const nameX = x + look.pad + look.icon * 2 + 6;
      drawValue(ctx, event.name, nameX, cy + 0.5, look.name, EVENT_INK, 'left', 700);
    }
    const right = x + width - look.pad;
    drawValue(ctx, event.clock, right, cy + 0.5, look.clock, '#FFF3E0', 'right', 800);
  });
  if (event.remaining !== null) {
    ctx.fillStyle = EVENT_INK;
    ctx.fillRect(x + 6, y + height - 3, (width - 12) * event.remaining, 2);
  }
  ctx.restore();
}

/** Notices (satellite pickups, build results), in a plate that is gone in a moment. */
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
  const px = layout.compact ? TOAST_PX.phone : TOAST_PX.desktop;
  const { x, width, height } = rect;
  const ink = WIRE_PALETTE.SATELLITE;
  ctx.save();
  const eased = 1 - (1 - fadeIn) ** 3;
  const top = rect.y + (1 - eased) * 6;
  ctx.globalAlpha = eased;
  paintPanel(ctx, { x, y: top, width, height }, { rim: ink, cut: height * 0.3 });
  ctx.font = valueFont(px, 700);
  const words = fitText(ctx, text, width - 24);
  drawValue(ctx, words, x + width / 2, top + height / 2 + 0.5, px, ink, 'center', 700);
  ctx.restore();
}
