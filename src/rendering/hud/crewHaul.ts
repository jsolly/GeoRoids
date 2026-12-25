import type { AsteroidMaterial, Position } from '../../../shared-types';
import { formatPoints } from '../../utils/formatPoints';
import { rewardTier } from './hudFx';
import { pointsIcon } from './hudIcons';
import type { HudLayout } from './hudLayout';
import { drawKeylined, HUD_INK, type HudRect, valueFont } from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The call-out's life, and how much of it is the stars' run into the build order. */
const SHOW_MS = 2400;
const POP_MS = 220;
const FLIGHT_MS = 620;
const STARS = { desktop: 9, phone: 6 } as const;

interface Haul {
  name: string;
  color: string;
  material: AsteroidMaterial;
  /** Everything the furnace paid out for the rock, over everyone it paid. */
  points: number;
  position: Position;
  at: number;
}

let haul: Haul | null = null;

/** A crewmate's rock went into a furnace: the whole crew's build order just grew. */
export function noteCrewHaul(next: Omit<Haul, 'at'>): void {
  haul = { ...next, position: { ...next.position }, at: performance.now() };
}

export function resetCrewHaul(): void {
  haul = null;
}

const from = { x: 0, y: 0 };

/**
 * A crewmate's delivery, for everybody else: one line under the top centre with their name in
 * their color, what the furnace paid as a gold figure that grows with the haul, and stars that run
 * from the furnace into the shared build order as it fills. It leaves no plate behind.
 */
export function drawCrewHaul(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  viewport: { width: number; height: number },
  order: HudRect,
  project: WorldToScreen,
  /** A blow is coming: the news waits until its course has cleared. */
  held: boolean,
  now: number
): void {
  if (haul === null) {
    return;
  }
  if (held) {
    haul.at = now;
    return;
  }
  const age = now - haul.at;
  if (age < 0 || age >= SHOW_MS) {
    haul = null;
    return;
  }
  const { compact } = layout;
  const tier = rewardTier(haul.points);
  const pop = age < POP_MS ? 0.6 + 0.5 * Math.sin((age / POP_MS) * Math.PI * 0.6) : 1;
  const fade = age > SHOW_MS - 400 ? (SHOW_MS - age) / 400 : 1;
  const px = (compact ? 24 : 32) * tier.size * pop;
  const x = viewport.width / 2;
  const y = layout.notificationY + px / 2 + (compact ? 14 : 18);
  const text = `+${formatPoints(haul.points)}`;
  ctx.save();
  ctx.globalAlpha = fade;
  drawKeylined(ctx, text, x, y, px, HUD_INK.points);
  ctx.font = valueFont(px, 900);
  pointsIcon(ctx, x - ctx.measureText(text).width / 2 - px * 0.5, y, px * 0.4);
  drawKeylined(
    ctx,
    `${haul.name.toUpperCase()}: ${tier.word ?? 'CREW HAUL'}`,
    x,
    y - px * 0.5 - (compact ? 9 : 11),
    compact ? 13 : 15,
    haul.color,
    800
  );
  drawKeylined(
    ctx,
    `${haul.material.toUpperCase()} IN THE BUILD ORDER`,
    x,
    y + px * 0.5 + (compact ? 8 : 10),
    compact ? 11 : 12.5,
    asteroidMapInk(haul.material),
    800
  );

  // From the furnace when it is in view, else from the call-out itself.
  project(from, haul.position);
  if (from.x < 0 || from.y < 0 || from.x > viewport.width || from.y > viewport.height) {
    from.x = x;
    from.y = y;
  }
  const toX = order.x + order.width / 2;
  const toY = order.y + order.height / 2;
  const stars = compact ? STARS.phone : STARS.desktop;
  ctx.globalAlpha = 1;
  for (let i = 0; i < stars; i++) {
    const t = (age - 120 - i * 45) / FLIGHT_MS;
    if (t <= 0 || t >= 1) {
      continue;
    }
    const eased = t * t;
    const swing = Math.sin(t * Math.PI) * (i % 2 === 0 ? 1 : -1) * (24 + (i % 4) * 14);
    const dx = toX - from.x;
    const dy = toY - from.y;
    const length = Math.hypot(dx, dy) || 1;
    pointsIcon(
      ctx,
      from.x + dx * eased - (dy / length) * swing,
      from.y + dy * eased + (dx / length) * swing,
      (compact ? 6 : 8) * (1 - 0.35 * eased)
    );
  }
  ctx.restore();
}
