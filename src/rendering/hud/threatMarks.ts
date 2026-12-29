import type { Position } from '../../../shared-types';
import { playCue } from '../../audio/soundEngine';
import type { Threat } from '../blowForecast';
import { localHit } from '../localHit';
import { holdEdge, panelCovering } from './edgeMarkers';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import { drawKeylined, HUD_INK, type HudRect, ringGauge, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** Tone pips come this far apart when a threat is first called and in its last instants, in ms. */
const TONE_SLOW_MS = 620;
const TONE_FAST_MS = 95;
/** How far the tone climbs from the first pip to the last, in semitones. */
const TONE_CLIMB = 14;
/** The pip sounds from this far off the hull, toward the threat: panned, never faint. */
const TONE_REACH = 160;
/** Marks shown at once: the soonest, so a storm reads as an order to dodge in. */
const MOST = { desktop: 3, phone: 2 } as const;
const LOOK = {
  desktop: { r: 25, ring: 6, px: 21, arrow: 11 },
  phone: { r: 21, ring: 5, px: 18, arrow: 9 },
} as const;
/** What the ring fills through as the time runs out: read by color before it is read as a number. */
const RAMP = [
  { at: 0, rgb: [103, 232, 249] },
  { at: 0.36, rgb: [253, 224, 71] },
  { at: 0.66, rgb: [251, 146, 60] },
  { at: 0.9, rgb: [244, 63, 94] },
] as const;
/** A mark keeps this far off a panel, off the screen's edge and off the body it rides beside. */
const CLEAR = 7;
/** A body larger than this, in HUD units, is met at its near face: beside it would be far away. */
const LARGE_BODY = 46;
/** The track is felt out in steps this long, in HUD units. */
const STRIDE = 6;
/** A mark closes on its place over this long, so a change of course is a slide and never a jump. */
const EASE_MS = 45;
const DODGE_MS = 800;
/** A blow this near a near miss, before it or after, and the miss is no news. */
const HURT_MS = 1000;
/** A new mark lands with a swell this long, so the eye goes to it wherever it opens. */
const OPEN_MS = 260;

const screen = { x: 0, y: 0 };
const ship = { x: 0, y: 0 };

interface Mark {
  /** Which side of the track it rides, as seen from the body: it never changes sides. */
  side: -1 | 1;
  x: number;
  y: number;
  /** Bearing from the mark to the body. */
  bearing: number;
  seen: boolean;
  openedAt: number;
}

/** The ring's color for how much of the warning is gone. */
function rampInk(urgency: number): string {
  const after = RAMP.findIndex(({ at }) => at > urgency);
  const to = RAMP[after] ?? RAMP[RAMP.length - 1];
  const from = RAMP[after - 1] ?? to;
  if (to === undefined || from === undefined || to === from) {
    return `rgb(${to?.rgb.join(', ')})`;
  }
  const t = (urgency - from.at) / (to.at - from.at);
  return `rgb(${to.rgb.map((c, i) => Math.round((from.rgb[i] ?? c) + (c - (from.rgb[i] ?? c)) * t)).join(', ')})`;
}

/**
 * The one mark of a blow that is coming (`BlowForecast`): the seconds left in a ring that
 * fills through cyan, yellow, orange and red, with an arrow at the body. It waits at the edge of the
 * screen or of the panel the body is behind, then rides in beside it, always off to one side of the
 * track, so it never covers the rock, its trail or its path. The tone climbs on the same clock.
 * What the blow would take blinks on the pilot panel's own bar, and how it ended is one word or one
 * figure at the ship. A course that clears turns its mark teal as it goes.
 */
export class ThreatMarks {
  private readonly marks = new Map<string, Mark>();
  private readonly shown: Threat[] = [];
  private tonedAt = Number.NEGATIVE_INFINITY;
  private clearedAt = Number.NEGATIVE_INFINITY;
  private lastNow = Number.NaN;

  /** Sound the pips for `threat`, the soonest crash on course, if any. */
  listen(threat: Threat | undefined, dodgedAt: number, origin: Position, now: number): void {
    if (dodgedAt > this.clearedAt) {
      this.clearedAt = dodgedAt;
      if (dodgedAt - localHit.at() >= HURT_MS) {
        playCue('threat-clear');
      }
    }
    if (threat === undefined || !threat.loud || threat.level < 0.5) {
      return;
    }
    const pace = threat.urgency ** 1.4;
    if (now - this.tonedAt < TONE_SLOW_MS + (TONE_FAST_MS - TONE_SLOW_MS) * pace) {
      return;
    }
    this.tonedAt = now;
    const dx = threat.position.x - origin.x;
    const dy = threat.position.y - origin.y;
    const away = Math.hypot(dx, dy) || 1;
    playCue('threat-tone', {
      at: {
        x: origin.x + (dx / away) * TONE_REACH,
        y: origin.y + (dy / away) * TONE_REACH,
      },
      semitones: Math.round(threat.urgency * TONE_CLIMB),
      intensity: 0.5 + 0.5 * threat.urgency,
    });
  }

  /**
   * Find each mark's place and keep its ground: first of everything on the playfield, so crew
   * markers and words settle round the marks and leave every track open.
   */
  place(
    labels: HudLabels,
    threats: readonly Threat[],
    project: WorldToScreen,
    origin: Position,
    /** HUD units per world unit. */
    worldScale: number,
    viewport: { width: number; height: number },
    panels: readonly HudRect[],
    /** The crew's ships on the screen: a mark takes the side of the track with fewer of them. */
    crew: readonly { x: number; y: number }[],
    ownRing: number,
    compact: boolean,
    now: number
  ): void {
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    for (const mark of this.marks.values()) {
      mark.seen = false;
    }
    this.shown.length = 0;
    project(ship, origin);
    const { r, arrow } = compact ? LOOK.phone : LOOK.desktop;
    const most = compact ? MOST.phone : MOST.desktop;
    const taken: { x: number; y: number }[] = [];
    for (const threat of threats) {
      if (this.shown.length >= most) {
        continue;
      }
      project(screen, threat.position);
      const body = threat.r * worldScale;
      const length = Math.hypot(ship.x - screen.x, ship.y - screen.y);
      const dx = (ship.x - screen.x) / Math.max(1, length);
      const dy = (ship.y - screen.y) / Math.max(1, length);
      this.keepTrackOpen(labels, body, length, dx, dy, viewport);
      const large = body > LARGE_BODY;
      const ahead = large ? body + r : 0;
      const aside = large ? ownRing + r + CLEAR : Math.max(body, ownRing) + r + CLEAR;

      const stand = (side: -1 | 1) => {
        const at = { x: 0, y: 0, along: ahead };
        for (let along = ahead; ; along += STRIDE) {
          at.x = screen.x + dx * along - dy * side * aside;
          at.y = screen.y + dy * along + dx * side * aside;
          at.along = along;
          const reach = r + arrow;
          const inside =
            at.x >= reach &&
            at.y >= reach &&
            at.x <= viewport.width - reach &&
            at.y <= viewport.height - reach;
          if (
            along >= length ||
            (inside &&
              panelCovering(at.x, at.y, reach, panels) === null &&
              taken.every(({ x, y }) => Math.hypot(x - at.x, y - at.y) > r * 2 + CLEAR))
          ) {
            return at;
          }
        }
      };
      let mark = this.marks.get(threat.id);
      const known = mark !== undefined;
      if (mark === undefined) {
        const crowd = (side: -1 | 1) => {
          const at = stand(side);
          const mates = crew.filter(({ x, y }) => {
            const across = (x - screen.x) * -dy * side + (y - screen.y) * dx * side;
            const along = (x - screen.x) * dx + (y - screen.y) * dy;
            return along > at.along && along < length && Math.abs(across - aside) < r + 30;
          });
          return at.along + mates.length * 200;
        };
        mark = {
          side: crowd(1) <= crowd(-1) ? 1 : -1,
          x: 0,
          y: 0,
          bearing: 0,
          seen: true,
          openedAt: now,
        };
        this.marks.set(threat.id, mark);
      }
      const at = stand(mark.side);
      const ease = known ? 1 - Math.exp(-elapsed / EASE_MS) : 1;
      mark.x += (at.x - mark.x) * ease;
      mark.y += (at.y - mark.y) * ease;
      mark.bearing = Math.atan2(screen.y - mark.y, screen.x - mark.x);
      mark.seen = true;
      taken.push(mark);
      this.shown.push(threat);
      const across = (r + CLEAR) * 2;
      labels.reserveThreat(mark.x, mark.y, across, across);
      labels.count(mark.x, mark.y, r * 2, r * 2);
      holdEdge(mark.x, mark.y, r);
    }
    for (const [id, mark] of this.marks) {
      if (!mark.seen) {
        this.marks.delete(id);
      }
    }
  }

  /** No word and no crew marker stands on the body, its trail or the way it still has to come. */
  private keepTrackOpen(
    labels: HudLabels,
    body: number,
    length: number,
    dx: number,
    dy: number,
    viewport: { width: number; height: number }
  ): void {
    const step = Math.max(24, body * 1.5);
    let entered = false;
    for (let along = -step * 3; along < length; along += step) {
      const x = screen.x + dx * along;
      const y = screen.y + dy * along;
      if (x < 0 || y < 0 || x > viewport.width || y > viewport.height) {
        continue;
      }
      labels.reserveThreat(x, y, body * 2, body * 2);
      if (!entered) {
        entered = true;
        holdEdge(x, y, body);
      }
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    ownRing: number,
    compact: boolean,
    now: number
  ): void {
    const look = compact ? LOOK.phone : LOOK.desktop;
    for (const [index, threat] of this.shown.entries()) {
      const mark = this.marks.get(threat.id);
      if (mark === undefined) {
        continue;
      }
      const ink = threat.cleared ? HUD_INK.local : rampInk(threat.urgency);
      // The soonest one beats with the tone.
      const beat = index === 0 ? Math.max(0, 1 - (now - this.tonedAt) / 200) : 0;
      ctx.save();
      ctx.globalAlpha = threat.level;
      ctx.translate(mark.x, mark.y);
      const opening = Math.max(0, 1 - (now - mark.openedAt) / OPEN_MS);
      const swell = 1 + 0.08 * beat + 0.7 * opening ** 2;
      ctx.scale(swell, swell);
      const { r, ring, px, arrow } = look;
      ctx.save();
      ctx.rotate(mark.bearing);
      ctx.beginPath();
      ctx.moveTo(r + arrow, 0);
      ctx.lineTo(r - 2, -arrow);
      ctx.lineTo(r - 2, arrow);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(3, 6, 16, 0.9)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(3, 6, 16, 0.94)';
      ctx.fill();
      // The whole ring is faintly lit in its color, so the mark reads before any of it has filled.
      ctx.beginPath();
      ctx.arc(0, 0, r - ring / 2, 0, Math.PI * 2);
      ctx.save();
      ctx.globalAlpha *= 0.42;
      ctx.strokeStyle = ink;
      ctx.lineWidth = ring;
      ctx.stroke();
      ctx.restore();
      ringGauge(ctx, 0, 0, r - ring / 2, ring, Math.max(0.04, threat.urgency), ink);
      ctx.font = valueFont(px, 900);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(threat.seconds.toFixed(1), 0, 1);
      ctx.restore();
    }
    this.dodge(ctx, labels, compact, ownRing, now);
  }

  /** The meteor went by: one small word at the ship, in the crew's teal, unless something else hit. */
  private dodge(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    compact: boolean,
    ringR: number,
    now: number
  ): void {
    const t = (now - this.clearedAt) / DODGE_MS;
    if (!(t >= 0 && t < 1) || localHit.at() > this.clearedAt - HURT_MS) {
      return;
    }
    const px = compact ? 16 : 19;
    ctx.font = valueFont(px, 900);
    const width = ctx.measureText('DODGED').width + 8;
    const up = ringR + 16 + 12 * t;
    labels.request({
      id: 'dodged',
      rank: LABEL_RANK.ownDamage - 1,
      width,
      height: px + 2,
      spots: [
        { x: ship.x, y: ship.y - up },
        { x: ship.x, y: ship.y + up },
      ],
      paint: (target, x, y) => {
        target.globalAlpha *= t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
        drawKeylined(target, 'DODGED', x, y, px, HUD_INK.local);
      },
    });
  }

  reset(): void {
    this.marks.clear();
    this.shown.length = 0;
    this.lastNow = Number.NaN;
    this.tonedAt = Number.NEGATIVE_INFINITY;
    this.clearedAt = Number.NEGATIVE_INFINITY;
  }
}
