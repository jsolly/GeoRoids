import type { Position } from '../../../shared-types';
import { hexToRgba } from '../../utils/colorUtils';
import { drawFurnaceMapMark } from './furnaceMapMark';
import { HUD_INK, RESCUE_INK } from './hudStyle';
import { drawHullWreck, drawPilotMark, drawRescueMark, drawThreatMark } from './mapGlyphs';

/**
 * The radar's first tier: the crew, where one of them was just lost, the one place to go and the
 * nearest dangers. These marks are large, each stands in a dark clearing no rock's dot enters, except
 * a crewmate at your side, who wears a thin ring the rocks round them show through. They never overlap each other or the pilot's own arrow, and they ride the bezel in the right direction
 * when their target is out of range.
 */
export interface PriorityMark {
  kind: 'partner' | 'fallen' | 'objective' | 'threat';
  position: Position;
  /** Half-size of the glyph, and of the dark clearing it stands in, in radar pixels. */
  size: number;
  ground: number;
  ink: string;
  /** Canvas bearing a partner's arrow points along; ignored by the others. */
  heading: number;
  /** A partner in trouble, a furnace a load is bound for, or a body on course for you: it breathes. */
  urgent: boolean;
  /** So close that a clearing would blot out what is round you both: a thin ring in its place. */
  open?: boolean;
  /** A partner whose hull is out: the medic's cross stands in for their arrow. */
  downed?: boolean;
  /** The rocks a danger mark stands for, which then need no dot of their own. */
  rocks?: readonly string[];
  /** Dropped when the dial has no free place left for it. */
  optional: boolean;
}

export interface PlacedMark extends PriorityMark {
  x: number;
  y: number;
  r: number;
  pinned: boolean;
  /** Direction from the dial's center toward the target. */
  bearing: number;
}

interface Dial {
  cx: number;
  cy: number;
  radius: number;
  center: Position;
  worldRadius: number;
  /** How far out the marks beyond the dial's range stand, so a whole one stays on the screen. */
  rim: number;
  /** Radius of the pilot's own arrow, which every mark keeps off. */
  own: number;
  /** Half the angle of the tabs at the head and foot of the bezel, which no pinned mark covers. */
  tabs: { north: number; range: number };
}

/** The clearing a mark stands in: a hole in the field, as deep on the bezel as on the glass. */
const CLEARING_INK = 'rgba(2, 6, 16, 0.92)';
/** Clear space between two marks. */
const GAP = 1.5;
/** Your own arrow keeps this much more, so a partner at your wing never reads as part of it. */
const OWN_GAP = 4;

/**
 * Places the marks in the order given, most important first. A mark that would overlap an earlier
 * one moves to the nearest free place: around the bezel when it is pinned there.
 */
export function placePriorityMarks(marks: readonly PriorityMark[], dial: Dial): PlacedMark[] {
  const placed: PlacedMark[] = [];
  const scale = dial.radius / dial.worldRadius;
  for (const mark of marks) {
    const dx = mark.position.x - dial.center.x;
    const dy = mark.position.y - dial.center.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      continue;
    }
    const bearing = Math.atan2(dy, dx);
    const range = Math.hypot(dx, dy) * scale;
    const pinned = range >= dial.rim;
    // Your own arrow keeps the center: a mark almost on top of you waits beside it.
    const reach = pinned ? dial.rim : Math.max(dial.own + mark.ground + OWN_GAP, range);
    const next: PlacedMark = {
      ...mark,
      x: dial.cx + Math.cos(bearing) * reach,
      y: dial.cy + Math.sin(bearing) * reach,
      r: mark.ground,
      pinned,
      bearing,
    };
    if (separate(next, placed, dial, reach) || !mark.optional) {
      placed.push(next);
    }
  }
  return placed;
}

/** Whether a mark at the rim sits over the N at its head or the dial's range at its foot. */
function onTab(mark: PlacedMark, dial: Dial): boolean {
  if (Math.hypot(mark.x - dial.cx, mark.y - dial.cy) + mark.r + GAP < dial.radius) {
    return false;
  }
  const bearing = Math.atan2(mark.y - dial.cy, mark.x - dial.cx);
  const own = Math.asin(Math.min(1, mark.r / dial.radius));
  return (
    Math.abs(bearing - Math.PI / 2) < dial.tabs.range + own ||
    Math.abs(bearing + Math.PI / 2) < dial.tabs.north + own
  );
}

/** Moves `mark` to the nearest place clear of every placed mark; false when there is none. */
function separate(
  mark: PlacedMark,
  placed: readonly PlacedMark[],
  dial: Dial,
  reach: number
): boolean {
  const free = () =>
    !placed.some(
      (other) => Math.hypot(mark.x - other.x, mark.y - other.y) < mark.r + other.r + GAP
    ) && !onTab(mark, dial);
  if (free()) {
    return true;
  }
  if (mark.pinned) {
    // Turn a little at a time to either side, so the mark ends on the nearest free bearing.
    for (let step = 1; step <= 70; step++) {
      const turn = Math.ceil(step / 2) * 0.09 * (step % 2 === 0 ? -1 : 1);
      mark.x = dial.cx + Math.cos(mark.bearing + turn) * reach;
      mark.y = dial.cy + Math.sin(mark.bearing + turn) * reach;
      if (free()) {
        return true;
      }
    }
    return false;
  }
  // Search outward in rings, so the mark still sits as near its true place as the crowd allows.
  const { x, y } = mark;
  for (let away = 2; away <= dial.radius; away += 2) {
    for (let step = 0; step < 24; step++) {
      const angle = mark.bearing + (Math.ceil(step / 2) * (step % 2 === 0 ? -1 : 1) * Math.PI) / 12;
      mark.x = x + Math.cos(angle) * away;
      mark.y = y + Math.sin(angle) * away;
      const range = Math.hypot(mark.x - dial.cx, mark.y - dial.cy);
      if (range <= dial.rim && range >= dial.own + mark.ground + OWN_GAP && free()) {
        return true;
      }
    }
  }
  return false;
}

export function drawPriorityMarks(
  ctx: CanvasRenderingContext2D,
  placed: readonly PlacedMark[],
  now: number
): void {
  ctx.beginPath();
  for (const { x, y, ground, open } of placed) {
    if (open === true) {
      continue;
    }
    ctx.moveTo(x + ground, y);
    ctx.arc(x, y, ground, 0, Math.PI * 2);
  }
  ctx.fillStyle = CLEARING_INK;
  ctx.fill();
  // Least important first, so if the dial is ever full a partner still paints on top.
  for (let index = placed.length - 1; index >= 0; index--) {
    const mark = placed[index];
    if (!mark) {
      continue;
    }
    const breath = mark.urgent ? 0.5 + 0.5 * Math.sin(now / 190) : 0;
    if (mark.kind === 'partner') {
      if (mark.open === true) {
        ctx.beginPath();
        ctx.arc(mark.x, mark.y, mark.ground, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(mark.urgent ? HUD_INK.danger : mark.ink, 0.8);
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      if (mark.downed === true) {
        drawBreath(ctx, mark, RESCUE_INK, breath);
        drawRescueMark(ctx, mark.x, mark.y, mark.size, RESCUE_INK);
      } else {
        if (mark.urgent && mark.open === true) {
          drawBreath(ctx, mark, HUD_INK.danger, breath);
        } else if (mark.urgent) {
          drawDistress(ctx, mark, breath);
        }
        drawPilotMark(ctx, mark.x, mark.y, mark.size, mark.heading, mark.ink, false);
      }
    } else if (mark.kind === 'fallen') {
      drawHullWreck(ctx, mark.x, mark.y, mark.size, mark.ink);
    } else if (mark.kind === 'objective') {
      drawObjective(ctx, mark, breath);
    } else {
      if (mark.urgent) {
        drawBreath(ctx, mark, HUD_INK.danger, breath);
      }
      drawThreatMark(ctx, mark.x, mark.y, mark.size, mark.ink);
    }
    if (mark.pinned) {
      drawOutboundTick(ctx, mark);
    }
  }
}

/** A partner about to go down: their arrow on a red ground in a red ring that beats. */
function drawDistress(ctx: CanvasRenderingContext2D, mark: PlacedMark, breath: number): void {
  ctx.beginPath();
  ctx.arc(mark.x, mark.y, mark.ground - 1, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${Math.round(70 + 70 * breath)}, 4, 20, 0.94)`;
  ctx.fill();
  ctx.strokeStyle = HUD_INK.danger;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawBreath(ctx, mark, HUD_INK.danger, breath);
}

function drawBreath(
  ctx: CanvasRenderingContext2D,
  mark: PlacedMark,
  ink: string,
  breath: number
): void {
  ctx.beginPath();
  ctx.arc(mark.x, mark.y, mark.ground - 1 + breath * 4, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(ink, 0.9 - 0.6 * breath);
  ctx.lineWidth = 2;
  ctx.stroke();
}

/** Where to go: a furnace fire on a dark, gold-ringed ground. */
function drawObjective(ctx: CanvasRenderingContext2D, mark: PlacedMark, breath: number): void {
  if (mark.urgent) {
    drawBreath(ctx, mark, mark.ink, breath);
  }
  ctx.beginPath();
  ctx.arc(mark.x, mark.y, mark.size + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20, 12, 4, 0.94)';
  ctx.fill();
  ctx.strokeStyle = mark.ink;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  drawFurnaceMapMark(ctx, mark.x, mark.y - 0.3, mark.size * 0.92);
}

/** A mark on the bezel points on outward, so it never reads as a target at the rim. */
function drawOutboundTick(ctx: CanvasRenderingContext2D, mark: PlacedMark): void {
  const cos = Math.cos(mark.bearing);
  const sin = Math.sin(mark.bearing);
  const base = mark.ground - 2;
  const tip = mark.ground + 3;
  ctx.beginPath();
  ctx.moveTo(mark.x + cos * tip, mark.y + sin * tip);
  ctx.lineTo(mark.x + cos * base - sin * 4, mark.y + sin * base + cos * 4);
  ctx.lineTo(mark.x + cos * base + sin * 4, mark.y + sin * base - cos * 4);
  ctx.closePath();
  ctx.fillStyle = mark.ink;
  ctx.fill();
}
