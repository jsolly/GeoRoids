import type { Player } from '../../entities/player/Player';
import { towIcon } from './hudIcons';

/** What a partner is busy with, as far as it matters to the pilot reading it. */
export type CrewWork = 'help' | 'towing' | 'mining' | 'riding';

/** A partner's last chip off a rock keeps them mining this long: longer than the pause between shots. */
const MINING_MS = 2500;
const chippedAt = new Map<string, number>();

/** A crewmate's laser chipped a rock. */
export function noteCrewMining(pilotId: string): void {
  chippedAt.set(pilotId, performance.now());
}

/** What `player` is doing, most pressing first; null while they only fly. */
export function crewWork({ id, ship }: Player, inNeed: boolean, now: number): CrewWork | null {
  if (inNeed) {
    return 'help';
  }
  if (ship.harpoonTargetId !== null && ship.harpoonTargetId !== '') {
    return 'towing';
  }
  if (now - (chippedAt.get(id) ?? Number.NEGATIVE_INFINITY) < MINING_MS) {
    return 'mining';
  }
  return ship.contourLock === null ? null : 'riding';
}

/** Their work in words, for the screen-reader readout. */
export const CREW_WORK_WORDS: Record<CrewWork, string> = {
  help: 'needs help',
  towing: 'towing',
  mining: 'mining',
  riding: 'riding a contour',
};

/** One small mark for each kind of work, `s` across from its middle. */
export function crewWorkIcon(
  ctx: CanvasRenderingContext2D,
  work: CrewWork,
  x: number,
  y: number,
  s: number,
  ink: string
): void {
  if (work === 'towing') {
    towIcon(ctx, x, y, s, ink);
    return;
  }
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1.6, s * 0.27);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (work === 'mining') {
    // A pick: the haft, and the head bent over its end.
    ctx.moveTo(x - s * 0.75, y + s * 0.85);
    ctx.lineTo(x + s * 0.35, y - s * 0.35);
    ctx.moveTo(x - s * 0.55, y - s * 0.8);
    ctx.quadraticCurveTo(x + s * 0.55, y - s * 0.9, x + s * 0.85, y + s * 0.6);
  } else if (work === 'riding') {
    // Two contour lines running on side by side.
    for (const lift of [-0.42, 0.42]) {
      ctx.moveTo(x - s, y + s * (lift + 0.2));
      ctx.bezierCurveTo(
        x - s * 0.35,
        y + s * (lift - 0.75),
        x + s * 0.3,
        y + s * (lift + 0.8),
        x + s,
        y + s * (lift - 0.2)
      );
    }
  } else {
    ctx.lineWidth = Math.max(2, s * 0.42);
    ctx.moveTo(x, y - s * 0.85);
    ctx.lineTo(x, y + s * 0.2);
    ctx.moveTo(x, y + s * 0.82);
    ctx.lineTo(x, y + s * 0.84);
  }
  ctx.stroke();
  ctx.restore();
}
