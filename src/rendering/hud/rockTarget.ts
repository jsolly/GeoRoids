import type { AsteroidMaterial, Position } from '../../../shared-types';
import { playCue } from '../../audio/soundEngine';
import type { Roid } from '../../entities/roid/Roid';
import { hexToRgba } from '../../utils/colorUtils';
import { panelCovering } from './edgeMarkers';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import { drawFloatingValue, HUD_INK, type HudRect, segmentedBar, valueFont } from './hudStyle';
import { asteroidMapInk } from './resourceMapMark';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The readout stays on a rock this long after your last chip, then lets go. */
const HOLD_MS = 2400;
const LOCK_MS = 180;
const KICK_MS = 160;
const FADE_MS = 260;
const BURST_MS = 420;
/** The share a chip knocked off glows this long before it drains. */
const TRAIL_MS = 340;

/** The figure a chip throws off the rock; chips closer together than the merge add into one. */
const CHIP_MS = 700;
const CHIP_MERGE_MS = 200;

/** A rock broken this soon after the last keeps the chain going. */
const CHAIN_MS = 7000;
/** A crewmate's chip this recent counts as working the rock together. */
const SHARED_MS = 3500;
const BREAK_WORD_MS = 1300;
/** The chain bell climbs a major pentatonic and stays at its top. */
const CHAIN_STEPS = [0, 2, 4, 7, 9, 12] as const;

/** What the pilot panel shows of the rock under the pilot's laser. */
export interface MiningState {
  ink: string;
  material: AsteroidMaterial | null;
  /** 0..1 of the rock left. */
  left: number;
  /** 0..1 fading punch of the last chip. */
  kick: number;
}

interface LocalChip {
  rockId: string;
  material: AsteroidMaterial | undefined;
  wear: number;
}

let pendingChip: LocalChip | null = null;
const pendingCrewChips = new Map<string, string>();

/** A crewmate's laser chipped a rock: if it is yours too, you are breaking it together. */
export function noteCrewChip(rockId: string, pilotId: string): void {
  pendingCrewChips.set(rockId, pilotId);
}

/** The local pilot's laser chipped a durable rock: the HUD puts its readout on that rock. */
export function noteLocalChip(
  rockId: string,
  material: AsteroidMaterial | undefined,
  wear: number
): void {
  pendingChip = { rockId, material, wear };
}

const screen = { x: 0, y: 0 };

/**
 * The mining readout: four angular corner brackets close on the rock you are chipping, in its
 * mineral's color, with the mineral's name and a gauge of what is left of it above. Each chip
 * kicks the brackets and burns cells off the gauge; the break throws the brackets outward. Rocks
 * broken in quick succession count up as a chain, and a rock a crewmate is chipping too says so in
 * their color, so digging together feels like one job. Its square corners are the target's own shape, so it never reads as a crew mark, which is round.
 */
export class RockTarget {
  private rockId: string | null = null;
  private material: AsteroidMaterial | undefined;
  private left = 1;
  /** The share of the rock the last chip knocked off. */
  private chip = 0;
  private trail = 1;
  private lockedAt = Number.NEGATIVE_INFINITY;
  private chippedAt = Number.NEGATIVE_INFINITY;
  private burstAt = Number.NEGATIVE_INFINITY;
  private readonly at = { x: 0, y: 0 };
  private r = 0;
  private chain = 0;
  private brokeAt = Number.NEGATIVE_INFINITY;
  private readonly brokeWhere = { x: 0, y: 0 };
  private mateId: string | null = null;
  private mateAt = Number.NEGATIVE_INFINITY;
  private brokeTogether = false;

  observe(roids: readonly Roid[], now: number): void {
    const chip = pendingChip;
    pendingChip = null;
    if (now - this.brokeAt > CHAIN_MS) {
      this.chain = 0;
    }
    if (chip) {
      if (chip.rockId !== this.rockId) {
        this.rockId = chip.rockId;
        this.lockedAt = now;
        this.mateId = null;
        this.mateAt = Number.NEGATIVE_INFINITY;
        this.left = 1;
        this.trail = 1;
      }
      this.material = chip.material;
      this.burstAt = Number.NEGATIVE_INFINITY;
      this.trail = this.left;
      this.left = Math.max(0, Math.min(this.left, 1 - chip.wear));
      const share = this.trail - this.left;
      this.chip = now - this.chippedAt < CHIP_MERGE_MS ? this.chip + share : share;
      this.chippedAt = now;
    }
    const mate = this.rockId === null ? undefined : pendingCrewChips.get(this.rockId);
    pendingCrewChips.clear();
    if (mate !== undefined) {
      this.mateId = mate;
      this.mateAt = now;
    }
    if (this.rockId === null || this.burstAt !== Number.NEGATIVE_INFINITY) {
      return;
    }
    const rock = roids.find((candidate) => candidate.id === this.rockId);
    if (!rock) {
      // Gone right after a chip means it broke; a rock that merely left the view just lets go.
      if (now - this.chippedAt < HOLD_MS / 2) {
        this.burstAt = now;
        this.noteBreak(now);
      } else {
        this.rockId = null;
      }
      return;
    }
    this.at.x = rock.position.x;
    this.at.y = rock.position.y;
    this.r = rock.r;
    this.material ??= rock.material;
    if (now - this.chippedAt >= HOLD_MS + FADE_MS) {
      this.rockId = null;
    }
  }

  private noteBreak(now: number): void {
    this.chain += 1;
    this.brokeAt = now;
    // Over the burst, not on it: the fire rolls out a little over two radii from the middle.
    this.brokeWhere.x = this.at.x;
    this.brokeWhere.y = this.at.y - this.r * 2.5;
    this.brokeTogether = this.mateId !== null && now - this.mateAt < SHARED_MS;
    if (this.chain > 1) {
      playCue('hud-chain', {
        semitones: CHAIN_STEPS[Math.min(this.chain - 2, CHAIN_STEPS.length - 1)] ?? 0,
      });
    }
  }

  /** The rock under the pilot's laser, or null while nothing is being chipped. */
  mining(now: number): MiningState | null {
    const age = now - this.chippedAt;
    if (this.rockId === null || age >= HOLD_MS) {
      return null;
    }
    return {
      ink: asteroidMapInk(this.material),
      material: this.material ?? null,
      left: this.burstAt === Number.NEGATIVE_INFINITY ? this.left : 0,
      kick: age < KICK_MS ? 1 - age / KICK_MS : 0,
    };
  }

  /** Rocks broken in a row and 0..1 of the time left to break the next, once there are two. */
  streak(now: number): { count: number; left: number } | null {
    const left = 1 - (now - this.brokeAt) / CHAIN_MS;
    return this.chain > 1 && left > 0 ? { count: this.chain, left } : null;
  }

  /** True while the readout is on a rock. */
  active(): boolean {
    return this.rockId !== null;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    crew: readonly { id: string; name: string; color: string }[],
    project: WorldToScreen,
    /** HUD units per world unit. */
    worldScale: number,
    panels: readonly HudRect[],
    /** The top of the playfield under the HUD's top panels. */
    top: number,
    compact: boolean,
    now: number
  ): void {
    this.breakWord(ctx, labels, project, compact, now);
    if (this.rockId === null) {
      return;
    }
    project(screen, this.at);
    const { x, y } = screen;
    const ink = asteroidMapInk(this.material);
    const breaking = this.burstAt !== Number.NEGATIVE_INFINITY;
    const burst = breaking ? (now - this.burstAt) / BURST_MS : 0;
    if (burst >= 1) {
      this.rockId = null;
      this.burstAt = Number.NEGATIVE_INFINITY;
      return;
    }
    if (panelCovering(x, y, 0, panels)) {
      return;
    }
    const age = now - this.chippedAt;
    const lock = Math.min(1, (now - this.lockedAt) / LOCK_MS);
    const kick = age < KICK_MS ? 1 - age / KICK_MS : 0;
    const alpha = breaking ? 1 - burst : Math.min(1, Math.max(0, 1 - (age - HOLD_MS) / FADE_MS));
    const base = Math.max(this.r * worldScale * 1.08, 16) + 5;
    const half = base * (1 + 0.55 * (1 - lock) ** 2) + kick * 5 + (breaking ? burst * 26 : 0);
    const arm = Math.max(7, half * 0.32);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
    ctx.beginPath();
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      ctx.moveTo(x + sx * half, y + sy * (half - arm));
      ctx.lineTo(x + sx * half, y + sy * (half - arm * 0.35));
      ctx.lineTo(x + sx * (half - arm * 0.35), y + sy * half);
      ctx.lineTo(x + sx * (half - arm), y + sy * half);
    }
    ctx.strokeStyle = 'rgba(0, 0, 10, 0.7)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = kick > 0.5 || (breaking && burst < 0.25) ? '#FFFFFF' : ink;
    ctx.lineWidth = 2.25;
    ctx.stroke();

    ctx.restore();
    if (!breaking) {
      const mate =
        this.mateId !== null && now - this.mateAt < SHARED_MS
          ? (crew.find((member) => member.id === this.mateId) ?? null)
          : null;
      this.chipFigure(ctx, labels, half, age, ink, compact);
      this.readout(ctx, labels, { half, top, alpha, kick, age, ink, mate, compact });
    }
  }

  /** What each chip was worth, thrown off the rock's side in its mineral's color. */
  private chipFigure(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    half: number,
    age: number,
    ink: string,
    compact: boolean
  ): void {
    const percent = Math.round(this.chip * 100);
    if (percent < 1 || age >= CHIP_MS) {
      return;
    }
    const t = age / CHIP_MS;
    const px = (compact ? 16 : 19) * (t < 0.15 ? 1.35 - 2.3 * t : 1);
    const text = `−${percent}%`;
    ctx.font = valueFont(px, 900);
    const width = ctx.measureText(text).width + 4;
    const out = half + 7 + width / 2 + 10 * t;
    const { x, y } = screen;
    labels.request({
      id: 'rock-chip',
      rank: LABEL_RANK.rockReadout - 1,
      width,
      height: px,
      spots: [
        { x: x + out, y: y - 12 * t },
        { x: x - out, y: y - 12 * t },
      ],
      paint: (target, cx, cy) => {
        target.globalAlpha *= t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
        drawFloatingValue(target, text, cx, cy, px, t < 0.12 ? '#FFFFFF' : ink, 'center', 900);
      },
    });
  }

  /** The mineral, what is left of it as a gauge, and who is digging it with you. */
  private readout(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    look: {
      half: number;
      top: number;
      alpha: number;
      kick: number;
      age: number;
      ink: string;
      mate: { name: string; color: string } | null;
      compact: boolean;
    }
  ): void {
    const { half, alpha, kick, ink, mate, compact } = look;
    const { x, y } = screen;
    const barH = compact ? 6 : 7;
    const px = compact ? 13.5 : 14;
    const name = (this.material ?? 'rock').toUpperCase();
    ctx.font = valueFont(px, 800);
    // Never narrower than its own words, however small the rock.
    const words = ctx.measureText(`${name}100%`).width + 10;
    const together = mate === null ? '' : `WITH ${mate.name.toUpperCase()}`;
    ctx.font = valueFont(px - 1, 800);
    const mateWidth = together === '' ? 0 : ctx.measureText(together).width;
    const width = Math.max(words, mateWidth, Math.min(120, half * 1.5));
    const height = barH + 6 + px + 3 + (together === '' ? 0 : px + 2);
    const above = { x, y: y - half - 6 - height / 2 };
    const below = { x, y: y + half + 6 + height / 2 };
    const drained = look.age < TRAIL_MS ? 0 : Math.min(1, (look.age - TRAIL_MS) / 260);
    const trail = this.left + (this.trail - this.left) * (1 - drained);
    const { left } = this;
    labels.request({
      id: 'rock-readout',
      rank: LABEL_RANK.rockReadout,
      width: width + 6,
      height,
      // Above the rock, unless the top panels would sit over it.
      spots: above.y - height / 2 > look.top ? [above, below] : [below, above],
      paint: (target, cx, cy) => {
        target.globalAlpha *= alpha;
        let line = cy - height / 2 + px / 2 + 1;
        if (mate !== null) {
          drawFloatingValue(target, together, cx, line, px - 1, mate.color, 'center', 800);
          line += px + 2;
        }
        drawFloatingValue(target, name, cx - width / 2, line, px, ink, 'left', 800);
        const share = `${Math.ceil(left * 100)}%`;
        drawFloatingValue(target, share, cx + width / 2, line, px, HUD_INK.text, 'right', 800);
        const barY = line + px / 2 + 4;
        target.fillStyle = 'rgba(3, 8, 20, 0.75)';
        target.fillRect(cx - width / 2 - 2, barY - 2, width + 4, barH + 4);
        segmentedBar(target, cx - width / 2, barY, width, barH, left, ink, {
          segments: 12,
          trail,
          trailInk: '#FFFFFF',
          flash: kick * 0.8,
          gap: 1.5,
        });
        target.strokeStyle = hexToRgba(ink, 0.35);
        target.lineWidth = 1;
        target.strokeRect(cx - width / 2 - 2.5, barY - 2.5, width + 5, barH + 5);
      },
    });
  }

  /** What the break was worth saying: a chain, or a rock two pilots took apart together. */
  private breakWord(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    project: WorldToScreen,
    compact: boolean,
    now: number
  ): void {
    const t = (now - this.brokeAt) / BREAK_WORD_MS;
    if (!(t >= 0 && t < 1) || (this.chain < 2 && !this.brokeTogether)) {
      return;
    }
    const text = [
      this.brokeTogether ? 'CREW BREAK' : 'CHAIN',
      ...(this.chain > 1 ? [`×${this.chain}`] : []),
    ].join(' ');
    project(screen, this.brokeWhere);
    const pop = t < 0.12 ? 0.6 + 4 * t : 1.08 - Math.min(0.08, (t - 0.12) * 0.5);
    const px = (compact ? 17 : 21) * pop;
    ctx.font = valueFont(px, 900);
    const width = ctx.measureText(text).width + 8;
    const ink = this.brokeTogether ? HUD_INK.local : HUD_INK.points;
    const rise = 16 * t;
    labels.request({
      id: 'break-word',
      rank: LABEL_RANK.oreGain + 1,
      width,
      height: px + 4,
      spots: [
        { x: screen.x, y: screen.y - rise },
        { x: screen.x, y: screen.y - 40 - rise },
        { x: screen.x, y: screen.y + 40 - rise },
      ],
      paint: (target, x, y) => {
        target.globalAlpha *= t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        target.font = valueFont(px, 900);
        target.textAlign = 'center';
        target.textBaseline = 'middle';
        target.lineJoin = 'round';
        target.lineWidth = 5;
        target.strokeStyle = 'rgba(6, 10, 20, 0.92)';
        target.strokeText(text, x, y);
        target.fillStyle = ink;
        target.fillText(text, x, y);
      },
    });
  }

  reset(): void {
    this.rockId = null;
    this.burstAt = Number.NEGATIVE_INFINITY;
    this.chippedAt = Number.NEGATIVE_INFINITY;
    this.brokeAt = Number.NEGATIVE_INFINITY;
    this.chain = 0;
    this.mateId = null;
    pendingChip = null;
    pendingCrewChips.clear();
  }
}
