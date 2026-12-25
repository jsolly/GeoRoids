import type { Position } from '../../../shared-types';
import type { HudRect } from './hudStyle';

/** A world body the HUD must never hide, a danger or a crewmate: where it is, and how it is moving when it drifts. */
interface HudThreat {
  position: Position;
  /** A rock's own radius; bodies without one use their set's radius. */
  r?: number;
  velocity?: { x: number; y: number };
}

/** One kind of body: spiders, meteors, rocks or the crew's ships, with the radius bodies of that kind share. */
export interface HudThreatSet {
  bodies: readonly HudThreat[];
  radius: number;
  /** The crew's ships: no danger, so a panel receiving a payout stays solid over them. */
  crew?: true;
}

/** A drifting body is incoming when its path passes this close to the hull, past its own radius. */
const NEAR_MISS = 50;
/** It is incoming only this close to contact, in frames: two seconds is time enough to turn away. */
const CONTACT_FRAMES = 120;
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

/**
 * Whether a body is on course to hit the ship soon. In a dense field some rock always lies ahead
 * of a moving ship, so closing in is not enough: the paths must meet, or the glass would stay
 * clear for the whole flight and the numbers on it would be lost in the rocks.
 */
function incoming(
  threat: HudThreat,
  radius: number,
  ship: Position,
  shipVelocity: { x: number; y: number }
): boolean {
  if (!threat.velocity) {
    return true;
  }
  const dx = threat.position.x - ship.x;
  const dy = threat.position.y - ship.y;
  const vx = threat.velocity.x - shipVelocity.x;
  const vy = threat.velocity.y - shipVelocity.y;
  const speedSquared = vx * vx + vy * vy;
  const approach = -(dx * vx + dy * vy);
  if (approach <= 0 || approach > CONTACT_FRAMES * speedSquared) {
    return false;
  }
  return Math.abs(dx * vy - dy * vx) <= (radius + NEAR_MISS) * Math.sqrt(speedSquared);
}

/**
 * Keeps the HUD's glass from hiding danger. Each frame it asks which panels sit over a live
 * body that matters (a spider, a crewmate, or a meteor or rock about to hit the ship) and eases those panels toward clear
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
    /** The panel a payout is flying into, or -1: only danger clears its glass, never a crewmate. */
    paying: number,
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
          if (set.crew && index === paying) {
            continue;
          }
          for (const threat of set.bodies) {
            const radius = threat.r ?? set.radius;
            project(screen, threat.position);
            if (
              overlaps(panel, screen.x, screen.y, radius * worldScale) &&
              incoming(threat, radius, ship, shipVelocity)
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
