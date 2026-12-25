import { isAsteroidLit } from '../../../shared/glowtoy';
import type { Position } from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import { hexToRgba } from '../../utils/colorUtils';
import { collisionCourse } from '../collisionCourse';
import { HUD_INK } from './hudStyle';

/** Which rocks show is settled a few times a second; the discs themselves move every frame. */
const REFRESH_MS = 240;
/** A pebble still shows as a point, and the biggest rock never outgrows a mark. */
const LEAST_PX = 1;
const MOST_PX = 9;
const TAU = Math.PI * 2;

interface RockView {
  center: Position;
  worldRadius: number;
  /** Radar pixels per world unit. */
  scale: number;
  cx: number;
  cy: number;
  explored: (position: Position) => boolean;
}

/**
 * The radar's field: every charted rock as a faint disc at its own size, all in one path, so the
 * dial shows the gaps a ship fits through and matches the belt on screen without a countable
 * mark. A rock the HUD is calling burns red.
 */
export class RadarRocks {
  private shown: Roid[] = [];
  private chosenAt = Number.NEGATIVE_INFINITY;

  reset(): void {
    this.shown = [];
    this.chosenAt = Number.NEGATIVE_INFINITY;
  }

  draw(ctx: CanvasRenderingContext2D, roids: readonly Roid[], view: RockView, now: number): void {
    if (now - this.chosenAt > REFRESH_MS || now < this.chosenAt) {
      this.chosenAt = now;
      this.shown = roids.filter(
        (roid) =>
          Math.hypot(roid.position.x - view.center.x, roid.position.y - view.center.y) <
            view.worldRadius + roid.r &&
          isAsteroidLit(roid) &&
          view.explored(roid.position)
      );
    }
    ctx.beginPath();
    for (const roid of this.shown) {
      if (roid.health > 0) {
        this.disc(ctx, roid, view, 0);
      }
    }
    ctx.fillStyle = 'rgba(160, 188, 220, 0.27)';
    ctx.fill();
    let closing = false;
    ctx.beginPath();
    for (const threat of collisionCourse.threats()) {
      if (threat.kind === 'rock' && threat.called) {
        this.disc(ctx, threat, view, 1);
        closing = true;
      }
    }
    if (closing) {
      ctx.fillStyle = hexToRgba(HUD_INK.danger, 0.85);
      ctx.fill();
    }
  }

  private disc(
    ctx: CanvasRenderingContext2D,
    rock: { position: Position; r: number },
    view: RockView,
    swell: number
  ): void {
    const x = view.cx + (rock.position.x - view.center.x) * view.scale;
    const y = view.cy + (rock.position.y - view.center.y) * view.scale;
    const r = Math.max(LEAST_PX, Math.min(MOST_PX, rock.r * view.scale)) + swell;
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, TAU);
  }
}
