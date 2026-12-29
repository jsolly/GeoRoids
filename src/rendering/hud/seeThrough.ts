import type { Position, ShipKitId, Velocity } from '../../../shared-types';
import { getKitHullOutline, projectHullPoint } from '../../entities/ship/hullOutlines';
import { coverTouches } from './edgeMarkers';
import type { Glass, HudCover, Silhouette } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The glass the HUD can see through: its canvas slabs, the radar and the page's own keys. */
type Pane = 'pilot' | 'objective' | 'roster' | 'event' | 'radar' | 'controls';

/** Something no plate may hide: a body about to strike, a crewmate, or the furnace a load is bound for. */
export interface MustSee {
  position: Position;
  /** World units per tick. */
  velocity?: Velocity;
  r: number;
  ink: string;
  /** A ship is outlined by its own hull; every other body by its disc. */
  hull?: { kitId: ShipKitId; angle: number };
  /** On course for the pilot: the one thing worth drawing over the radar's glass too. */
  danger?: boolean;
}

/** A plate clears for a body that will be behind it within this many ticks: about half a second. */
const AHEAD_TICKS = [0, 15, 30] as const;
/** Room round the body, in HUD units, so its glow and trail show as well. */
const MARGIN = 14;
const CLEAR_MS = 120;
const CLOSE_MS = 320;

const at = { x: 0, y: 0 };

/**
 * Which plates stand in front of a danger, a goal or a crewmate. A plate is solid until one is behind
 * it or about to be; then its glass goes to half strength and shows the body's outline, what is
 * written on it keeps a dark ground of its own, and it closes again once the body is out. The radar
 * never clears: only a danger's outline is drawn over its glass.
 */
export class SeeThrough {
  private readonly panes = new Map<Pane, { clear: number; behind: Silhouette[] }>();
  private lastNow = Number.NaN;

  observe(
    panes: Record<Pane, HudCover | null>,
    bodies: readonly MustSee[],
    project: WorldToScreen,
    /** HUD units per world unit. */
    worldScale: number,
    now: number
  ): void {
    const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    for (const [pane, cover] of Object.entries(panes) as Array<[Pane, HudCover | null]>) {
      const glass = this.panes.get(pane) ?? { clear: 0, behind: [] };
      this.panes.set(pane, glass);
      glass.behind.length = 0;
      for (const body of bodies) {
        if (
          cover !== null &&
          (pane !== 'radar' || body.danger === true) &&
          this.passes(cover, body, project, worldScale)
        ) {
          glass.behind.push(silhouette(body, project, worldScale));
        }
      }
      const step = glass.behind.length > 0 ? elapsed / CLEAR_MS : -elapsed / CLOSE_MS;
      glass.clear = Math.max(0, Math.min(1, glass.clear + step));
    }
  }

  private passes(
    cover: HudCover,
    { position, velocity, r }: MustSee,
    project: WorldToScreen,
    worldScale: number
  ): boolean {
    const reach = r * worldScale + MARGIN;
    return (velocity ? AHEAD_TICKS : [0]).some((ticks) => {
      project(at, {
        x: position.x + (velocity?.x ?? 0) * ticks,
        y: position.y + (velocity?.y ?? 0) * ticks,
      });
      return coverTouches(cover, at.x, at.y, reach);
    });
  }

  of(pane: Pane): Glass {
    return this.panes.get(pane) ?? { clear: 0, behind: [] };
  }

  reset(): void {
    this.panes.clear();
    this.lastNow = Number.NaN;
  }
}

/** The body's outline where it stands this frame. */
function silhouette(
  { position, r, ink, hull }: MustSee,
  project: WorldToScreen,
  worldScale: number
): Silhouette {
  project(at, position);
  const { x, y } = at;
  const radius = r * worldScale;
  if (hull === undefined) {
    return { ink, trace: (ctx) => ctx.arc(x, y, radius, 0, Math.PI * 2) };
  }
  const { points } = getKitHullOutline(hull.kitId).hull;
  return {
    ink,
    trace: (ctx) => {
      for (const [index, point] of points.entries()) {
        const corner = projectHullPoint(x, y, radius, hull.angle, point);
        if (index === 0) {
          ctx.moveTo(corner.x, corner.y);
        } else {
          ctx.lineTo(corner.x, corner.y);
        }
      }
      ctx.closePath();
    },
  };
}
