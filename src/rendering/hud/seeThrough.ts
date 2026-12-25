import type { Position, Velocity } from '../../../shared-types';
import { coverTouches } from './edgeMarkers';
import type { HudCover } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The glass the HUD can see through: its canvas slabs, the radar and the page's own keys. */
type Pane = 'pilot' | 'objective' | 'roster' | 'event' | 'radar' | 'controls';

/** Something no plate may hide: a body about to strike, or the furnace a load is bound for. */
interface MustSee {
  position: Position;
  /** World units per tick. */
  velocity?: Velocity;
  r: number;
}

/** A plate clears for a body that will be behind it within this many ticks: about half a second. */
const AHEAD_TICKS = [0, 15, 30] as const;
/** Room round the body, in HUD units, so its glow and trail show as well. */
const MARGIN = 14;
const CLEAR_MS = 120;
const CLOSE_MS = 320;

const at = { x: 0, y: 0 };

/**
 * Which plates stand in front of a danger or a goal. A plate is solid until one is behind it or about
 * to be; then its glass clears, what is written on it stays, and it closes again once the body is out.
 */
export class SeeThrough {
  private readonly clear = new Map<Pane, number>();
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
      const hides =
        cover !== null && bodies.some((body) => this.passes(cover, body, project, worldScale));
      const step = hides ? elapsed / CLEAR_MS : -elapsed / CLOSE_MS;
      this.clear.set(pane, Math.max(0, Math.min(1, this.of(pane) + step)));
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

  /** 0 (solid) to 1 (clear). */
  of(pane: Pane): number {
    return this.clear.get(pane) ?? 0;
  }

  reset(): void {
    this.clear.clear();
    this.lastNow = Number.NaN;
  }
}
