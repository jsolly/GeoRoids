import type { Player } from './Player';

/**
 * Advance remote player ships on the shared 60 Hz lifecycle clock.
 *
 * Hulls are drawn at `renderTick` on their snapshot timelines, about 100 ms
 * behind the newest snapshot, without applying local input. Explode / blink
 * must still tick or remotes freeze at the first death frame and stay
 * laser-immune after respawn.
 */
export function advanceRemotePlayerShips(players: Player[], renderTick: number | undefined): void {
  for (const player of players) {
    if (player.type === 'remote') {
      player.ship.updateLifecycle();
      player.advanceRemoteMotion(renderTick);
    }
  }
}
