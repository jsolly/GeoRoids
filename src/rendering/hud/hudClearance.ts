import type { Position } from '../../../shared-types';
import type { HudRect } from './hudStyle';

/** A world body the HUD must never hide: where it is, and how it is moving when it drifts. */
export interface HudThreat {
  position: Position;
  /** A rock's own radius; bodies without one use their set's radius. */
  r?: number;
  velocity?: { x: number; y: number };
}

/** One kind of threat: spiders, meteors or rocks, with the radius bodies of that kind share. */
export interface HudThreatSet {
  bodies: readonly HudThreat[];
  radius: number;
}

/** A rock counts as incoming once it closes on the ship faster than this (world units a frame). */
const CLOSING_SPEED = 0.6;
/** Glass clears this fast when a threat slides under it, and settles back more slowly. */
const CLEAR_MS = 90;
const SETTLE_MS = 420;

const screen = { x: 0, y: 0 };

type ProjectToHud = (out: { x: number; y: number }, world: Position) => void;

function overlaps(rect: HudRect, x: number, y: number, r: number): boolean {
  const nearestX = Math.max(rect.x, Math.min(x, rect.x + rect.width));
  const nearestY = Math.max(rect.y, Math.min(y, rect.y + rect.height));
  const dx = x - nearestX;
  const dy = y - nearestY;
  return dx * dx + dy * dy <= r * r;
}

/** Whether a rock drifts toward the ship, so it is a danger rather than scenery. */
function closing(threat: HudThreat, ship: Position, shipVelocity: { x: number; y: number }) {
  if (!threat.velocity) {
    return true;
  }
  const rx = ship.x - threat.position.x;
  const ry = ship.y - threat.position.y;
  const length = Math.hypot(rx, ry) || 1;
  const vx = threat.velocity.x - shipVelocity.x;
  const vy = threat.velocity.y - shipVelocity.y;
  return (vx * rx + vy * ry) / length > CLOSING_SPEED;
}

/**
 * Keeps the HUD's glass from hiding danger. Each frame it asks which panels sit over a live
 * threat (a spider, a meteor or a rock closing on the ship) and eases those panels toward clear
 * glass, so the threat shows through while the numbers stay legible; the slab settles back once
 * the threat has passed.
 */
export class PanelClearance {
  private levels: number[] = [];
  private lastNow = Number.NaN;

  update(
    panels: readonly HudRect[],
    project: ProjectToHud,
    worldScale: number,
    ship: Position,
    shipVelocity: { x: number; y: number },
    threatSets: readonly HudThreatSet[],
    now: number
  ): void {
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, Math.min(100, now - this.lastNow));
    this.lastNow = now;
    while (this.levels.length < panels.length) {
      this.levels.push(0);
    }
    this.levels.length = panels.length;
    for (let index = 0; index < panels.length; index++) {
      const panel = panels[index];
      let threatened = false;
      if (panel) {
        for (const set of threatSets) {
          for (const threat of set.bodies) {
            project(screen, threat.position);
            if (
              overlaps(panel, screen.x, screen.y, (threat.r ?? set.radius) * worldScale) &&
              closing(threat, ship, shipVelocity)
            ) {
              threatened = true;
              break;
            }
          }
          if (threatened) {
            break;
          }
        }
      }
      const level = this.levels[index] ?? 0;
      this.levels[index] = threatened
        ? Math.min(1, level + elapsed / CLEAR_MS)
        : Math.max(0, level - elapsed / SETTLE_MS);
    }
  }

  /** 0 for a solid slab, 1 for glass cleared over a threat. */
  level(index: number): number {
    return this.levels[index] ?? 0;
  }

  reset(): void {
    this.levels.length = 0;
    this.lastNow = Number.NaN;
  }
}
