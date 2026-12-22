import type { AsteroidMaterial, Position } from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import { hexToRgba } from '../../utils/colorUtils';
import { panelCovering } from './edgeMarkers';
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

interface LocalChip {
  rockId: string;
  material: AsteroidMaterial | undefined;
  wear: number;
}

let pendingChip: LocalChip | null = null;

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
 * kicks the brackets and burns cells off the gauge; the break throws the brackets outward. Its
 * square corners are the target's own shape, so it never reads as a crew mark, which is round.
 */
export class RockTarget {
  private rockId: string | null = null;
  private material: AsteroidMaterial | undefined;
  private left = 1;
  private trail = 1;
  private lockedAt = Number.NEGATIVE_INFINITY;
  private chippedAt = Number.NEGATIVE_INFINITY;
  private burstAt = Number.NEGATIVE_INFINITY;
  private readonly at = { x: 0, y: 0 };
  private r = 0;

  observe(roids: readonly Roid[], now: number): void {
    const chip = pendingChip;
    pendingChip = null;
    if (chip) {
      if (chip.rockId !== this.rockId) {
        this.rockId = chip.rockId;
        this.lockedAt = now;
        this.left = 1;
        this.trail = 1;
      }
      this.material = chip.material;
      this.burstAt = Number.NEGATIVE_INFINITY;
      this.trail = this.left;
      this.left = Math.max(0, Math.min(this.left, 1 - chip.wear));
      this.chippedAt = now;
    }
    if (this.rockId === null || this.burstAt !== Number.NEGATIVE_INFINITY) {
      return;
    }
    const rock = roids.find((candidate) => candidate.id === this.rockId);
    if (!rock) {
      // Gone right after a chip means it broke; a rock that merely left the view just lets go.
      if (now - this.chippedAt < HOLD_MS / 2) {
        this.burstAt = now;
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

  /** True while the readout is on a rock. */
  active(): boolean {
    return this.rockId !== null;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    /** HUD units per world unit. */
    worldScale: number,
    panels: readonly HudRect[],
    /** The top of the playfield under the HUD's top panels. */
    top: number,
    compact: boolean,
    now: number
  ): void {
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

    if (!breaking) {
      const barH = compact ? 5 : 6;
      // Above the rock, or below it when the top panels would sit over the readout.
      const above = y - half - 12 - barH > top + 16;
      const barY = above ? y - half - 8 - barH : y + half + 22;
      const labelY = barY - (compact ? 9 : 10);
      const px = compact ? 11 : 12;
      const name = (this.material ?? 'rock').toUpperCase();
      ctx.font = valueFont(px, 800);
      // Never narrower than its own label, however small the rock.
      const label = ctx.measureText(`${name}100%`).width + 8;
      const width = Math.max(label, Math.min(120, half * 1.5));
      drawFloatingValue(ctx, name, x - width / 2, labelY, px, ink, 'left', 800);
      drawFloatingValue(
        ctx,
        `${Math.ceil(this.left * 100)}%`,
        x + width / 2,
        labelY,
        px,
        HUD_INK.text,
        'right',
        800
      );
      ctx.fillStyle = 'rgba(3, 8, 20, 0.75)';
      ctx.fillRect(x - width / 2 - 2, barY - 2, width + 4, barH + 4);
      const drained = age < TRAIL_MS ? 0 : Math.min(1, (age - TRAIL_MS) / 260);
      segmentedBar(ctx, x - width / 2, barY, width, barH, this.left, ink, {
        segments: 12,
        trail: this.left + (this.trail - this.left) * (1 - drained),
        trailInk: '#FFFFFF',
        flash: kick * 0.8,
        gap: 1.5,
      });
      ctx.strokeStyle = hexToRgba(ink, 0.35);
      ctx.lineWidth = 1;
      ctx.strokeRect(x - width / 2 - 2.5, barY - 2.5, width + 5, barH + 5);
    }
    ctx.restore();
  }

  reset(): void {
    this.rockId = null;
    this.burstAt = Number.NEGATIVE_INFINITY;
    this.chippedAt = Number.NEGATIVE_INFINITY;
    pendingChip = null;
  }
}
