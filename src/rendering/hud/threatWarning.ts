import type { Position } from '../../../shared-types';
import { playCue } from '../../audio/soundEngine';
import { hexToRgba } from '../../utils/colorUtils';
import { type CollisionThreat, HEAVY_THREAT } from '../collisionCourse';
import { localHit } from '../localHit';
import { type EdgePoint, threatEdgePoint } from './edgeMarkers';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import { chevron, drawKeylined, HUD_INK, type HudRect, valueFont } from './hudStyle';
import { drawThreatMark } from './mapGlyphs';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** Tone pips come this far apart when a threat is first called and in its last instants, in ms. */
const TONE_SLOW_MS = 620;
const TONE_FAST_MS = 95;
/** How far the tone climbs from the first pip to the last, in semitones. */
const TONE_CLIMB = 14;
/** The pip sounds from this far off the hull, toward the threat: panned, never faint. */
const TONE_REACH = 160;
/** Triangles shown at once: the soonest, so a storm reads as an order to dodge in. */
const MARKS = { desktop: 4, phone: 3 } as const;
/** The darts closing on the hull: half as wide as this, and this many when the warning opens. */
const DART = { desktop: 10.5, phone: 9 } as const;
const DARTS = 3;
const DODGE_MS = 950;

const screen = { x: 0, y: 0 };
const ship = { x: 0, y: 0 };

/**
 * The warning before a blow. For every crash on course a file of red darts closes on the hull from
 * the side the blow will come: close in, so it never reaches a wingman, and never an arc, which is
 * what a hull wears. A called one (`CollisionThreat.called`) also wears the danger triangle the
 * radar shows, with the seconds left: beside it while it is in view, at the screen's edge, with an
 * arrow, while it is not; the screen's own edge warms on that side, by the same clock, and a tone
 * climbs and quickens until it lands or the course clears.
 */
export class ThreatWarning {
  private tonedAt = Number.NEGATIVE_INFINITY;
  private clearedAt = Number.NEGATIVE_INFINITY;

  /** Sound the pips for `threat`, the soonest crash on course, if any. */
  listen(
    threat: CollisionThreat | undefined,
    dodgedAt: number,
    origin: Position,
    now: number
  ): void {
    if (dodgedAt > this.clearedAt) {
      this.clearedAt = dodgedAt;
      playCue('threat-clear');
    }
    if (threat === undefined || threat.level < 0.5) {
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

  /** 0..1 as each pip sounds and fades, so everything that flashes does it on the beat. */
  private beat(now: number): number {
    return Math.max(0, 1 - (now - this.tonedAt) / 260);
  }

  /** The screen's edge warming on the side a crash will come from. */
  drawFrame(
    ctx: CanvasRenderingContext2D,
    viewport: { width: number; height: number },
    threat: CollisionThreat | undefined,
    origin: Position,
    now: number
  ): void {
    if (threat === undefined) {
      return;
    }
    const { width: w, height: h } = viewport;
    const bearing = Math.atan2(threat.position.y - origin.y, threat.position.x - origin.x);
    const strength = threat.level * (0.1 + 0.34 * threat.urgency + 0.22 * this.beat(now));
    const depth = Math.min(w, h) * (0.05 + 0.055 * threat.urgency);
    for (const [x, y, ew, eh, x0, y0, x1, y1, normal] of [
      [0, 0, w, depth, 0, 0, 0, depth, -Math.PI / 2],
      [0, h - depth, w, depth, 0, h, 0, h - depth, Math.PI / 2],
      [0, 0, depth, h, 0, 0, depth, 0, Math.PI],
      [w - depth, 0, depth, h, w, 0, w - depth, 0, 0],
    ] as const) {
      const alpha = strength * Math.max(0, Math.cos(bearing - normal));
      if (alpha < 0.02) {
        continue;
      }
      const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
      gradient.addColorStop(0, hexToRgba(HUD_INK.danger, alpha));
      gradient.addColorStop(1, hexToRgba(HUD_INK.danger, 0));
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, ew, eh);
    }
  }

  /** The triangles and their counts, and the darts closing on the ship. */
  drawThreats(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    threats: readonly CollisionThreat[],
    project: WorldToScreen,
    origin: Position,
    /** HUD units per world unit. */
    worldScale: number,
    viewport: { width: number; height: number },
    panels: readonly HudRect[],
    shipRing: number,
    /** The threat the call-out plate counts down, if any: its mark never repeats the seconds. */
    counted: string | null,
    compact: boolean,
    now: number
  ): void {
    project(ship, origin);
    const beat = this.beat(now);
    let shown = 0;
    for (const threat of threats) {
      if (threat.cost < HEAVY_THREAT || shown >= (compact ? MARKS.phone : MARKS.desktop)) {
        continue;
      }
      shown += 1;
      const lead = shown === 1;
      project(screen, threat.position);
      const reach = threat.r * worldScale;
      this.closingDarts(ctx, threat, shipRing, compact, lead ? beat : 0);
      if (!threat.called) {
        // An ordinary rock: the darts say when and from where, the glow on the rock says which.
        continue;
      }
      const edge = threatEdgePoint(ship, screen, reach, viewport, panels);
      this.mark(
        ctx,
        labels,
        threat,
        edge,
        reach,
        compact,
        lead ? beat : 0,
        // A course that has cleared counts nothing either.
        threat.id === counted || !threat.live
      );
    }
    this.dodge(ctx, labels, compact, shipRing, now);
  }

  private closingDarts(
    ctx: CanvasRenderingContext2D,
    threat: CollisionThreat,
    ringR: number,
    compact: boolean,
    beat: number
  ): void {
    const bearing = Math.atan2(screen.y - ship.y, screen.x - ship.x);
    const cos = Math.cos(bearing);
    const sin = Math.sin(bearing);
    const size =
      (compact ? DART.phone : DART.desktop) *
      (threat.called ? 1.25 : 1) *
      (1 + 0.3 * threat.urgency);
    const left = (1 - threat.urgency) * DARTS;
    ctx.save();
    ctx.lineJoin = 'round';
    // They file in on the clock: each one that reaches the hull is a third of the time gone.
    for (let index = Math.ceil(left) - 1; index >= 0; index--) {
      const from = ringR + 3 + (left - (Math.ceil(left) - 1 - index)) * size * 0.95;
      ctx.globalAlpha = threat.level * (1 - 0.22 * index);
      ctx.beginPath();
      for (const [along, across] of [
        [0, 0],
        [size * 0.95, size],
        [size * 0.62, 0],
        [size * 0.95, -size],
      ] as const) {
        const out = from + along;
        ctx.lineTo(ship.x + cos * out - sin * across, ship.y + sin * out + cos * across);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(20, 0, 6, 0.85)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = beat > 0.6 && threat.called ? '#FFD9DF' : HUD_INK.danger;
      ctx.fill();
    }
    ctx.restore();
  }

  private mark(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    threat: CollisionThreat,
    edge: EdgePoint | null,
    reach: number,
    compact: boolean,
    beat: number,
    spoken: boolean
  ): void {
    if (spoken && edge === null) {
      // In view the body itself, its glow and the red line to it are the mark.
      return;
    }
    const size = (compact ? 10 : 12) * (1 + 0.22 * beat);
    const px = compact ? 16 : 19;
    const text = threat.seconds.toFixed(1);
    ctx.font = valueFont(px, 900);
    const count = ctx.measureText('0.0').width;
    ctx.save();
    ctx.globalAlpha = threat.level;
    if (edge) {
      // Out of view: the triangle rides the edge on a dark ground, with an arrow on toward it.
      const bearing = Math.atan2(screen.y - ship.y, screen.x - ship.x);
      const ground = size + 7;
      ctx.beginPath();
      ctx.arc(edge.x, edge.y, ground, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(28, 2, 10, 0.86)';
      ctx.fill();
      ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.7 + 0.3 * beat);
      ctx.lineWidth = 2 + 1.5 * beat;
      ctx.stroke();
      drawThreatMark(ctx, edge.x, edge.y - 1, size * 0.82);
      chevron(
        ctx,
        edge.x + Math.cos(bearing) * (ground + 7),
        edge.y + Math.sin(bearing) * (ground + 7),
        6,
        bearing,
        HUD_INK.danger
      );
      ctx.restore();
      labels.reserve(edge.x, edge.y, ground * 2, ground * 2);
      if (spoken) {
        return;
      }
      const side = ground + 6 + count / 2;
      this.count(labels, threat, text, px, count, [
        { x: edge.x + (edge.edge === 'right' ? -side : side), y: edge.y },
        { x: edge.x, y: edge.y + (edge.edge === 'bottom' ? -1 : 1) * (ground + px * 0.7) },
        { x: edge.x + (edge.edge === 'right' ? side : -side), y: edge.y },
      ]);
      return;
    }
    // In view: over the body, never on it.
    const x = screen.x;
    const above = screen.y - reach - size - 8 > 6;
    const y = above ? screen.y - reach - size - 4 : screen.y + reach + size + 6;
    drawThreatMark(ctx, x, y, size);
    ctx.restore();
    labels.reserve(x, y, size * 2, size * 2);
    const side = size + 5 + count / 2;
    this.count(labels, threat, text, px, count, [
      { x: x + side, y },
      { x: x - side, y },
    ]);
  }

  private count(
    labels: HudLabels,
    threat: CollisionThreat,
    text: string,
    px: number,
    width: number,
    spots: { x: number; y: number }[]
  ): void {
    labels.request({
      id: `threat:${threat.id}`,
      rank: LABEL_RANK.threat,
      width: width + 4,
      height: px,
      spots,
      paint: (target, x, y) => {
        target.globalAlpha *= threat.level;
        drawKeylined(target, text, x, y, px, '#FFE1E6');
      },
    });
  }

  /** The meteor went by: one word at the ship, in the crew's teal. */
  private dodge(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    compact: boolean,
    ringR: number,
    now: number
  ): void {
    const t = (now - this.clearedAt) / DODGE_MS;
    if (!(t >= 0 && t < 1) || localHit.at() > this.clearedAt - DODGE_MS) {
      return;
    }
    const pop = t < 0.14 ? 0.5 + 4.3 * t : 1.1 - Math.min(0.1, (t - 0.14) * 0.6);
    const px = (compact ? 18 : 23) * pop;
    ctx.font = valueFont(px, 900);
    const width = ctx.measureText('DODGED').width + 8;
    const up = ringR + 20 + 16 * t;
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
    this.tonedAt = Number.NEGATIVE_INFINITY;
    this.clearedAt = Number.NEGATIVE_INFINITY;
  }
}
