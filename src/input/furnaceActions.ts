import { CIVIC_LOTS, civicLot, TOWN_HEARTH, withinFurnaceReach } from '../../shared/furnaces';
import type { Position } from '../../shared-types';
import type { Player } from '../entities/player/Player';
import { worldFurnaces } from '../network/worldExploration';
import { canEnterTownStore, openTownStore } from '../runtime/townStore';
import { takeControls } from './movementLock';

type ActionTarget = {
  id: string;
  name: string;
  kind: 'furnace' | 'foundation';
  position: Position;
  radius: number;
  detail: string;
};
type FurnaceAction = 'enter' | 'build';
type FurnaceOffer = { action: FurnaceAction; label: string; disabled: boolean };

/** Furnace prompts use the local hearth index and fixed civic catalogue, never the asteroid field. */
export function nearbyFurnaceTarget(player: Player): ActionTarget | undefined {
  let nearest: { id: string; name: string; position: Position; radius: number } | undefined;
  let nearestDistance = Infinity;
  for (const sites of [
    CIVIC_LOTS,
    worldFurnaces.nearby(player.ship.position, TOWN_HEARTH.radius + 2 * player.ship.r),
  ]) {
    for (const site of sites) {
      const distance = Math.hypot(
        site.position.x - player.ship.position.x,
        site.position.y - player.ship.position.y
      );
      if (distance <= site.radius + 2 * player.ship.r && distance < nearestDistance) {
        nearest = site;
        nearestDistance = distance;
      }
    }
  }
  return nearest
    ? {
        ...nearest,
        kind: worldFurnaces.isLit(nearest.id) ? 'furnace' : 'foundation',
        detail: nearest.name,
      }
    : undefined;
}

/** Furnace actions need the ship on or within FURNACE_ACTION_MARGIN of the footprint. */
function withinReach(player: Player, target: ActionTarget): boolean {
  return withinFurnaceReach(
    player.ship.position,
    target.position,
    civicLot(target.id)?.radius ?? TOWN_HEARTH.radius
  );
}

export function actionsForTarget(player: Player, target: ActionTarget): FurnaceOffer[] {
  const actions: FurnaceOffer[] = [];
  if (target.kind === 'furnace') {
    const label = target.id === TOWN_HEARTH.id ? 'Enter' : 'Travel';
    const reachable = withinReach(player, target);
    actions.push({
      action: 'enter',
      label: reachable ? label : `${label} · fly closer`,
      disabled: !reachable,
    });
  }
  if (target.kind === 'foundation') {
    const lot = civicLot(target.id);
    const reason =
      player.ship.kitId !== 'scout'
        ? 'Scout required'
        : player.score < (lot?.cost ?? Infinity)
          ? 'More points required'
          : !withinReach(player, target)
            ? 'fly closer'
            : null;
    actions.push({
      action: 'build',
      label: reason ? `Build · ${reason}` : 'Build furnace',
      disabled: reason !== null,
    });
  }
  return actions;
}

export function chooseFurnaceAction(
  player: Player,
  target: ActionTarget,
  action: FurnaceAction
): string {
  const offered = actionsForTarget(player, target).find((item) => item.action === action);
  if (offered === undefined || offered.disabled) {
    return offered?.label ?? 'Action unavailable';
  }
  if (action === 'enter') {
    if (canEnterTownStore()) {
      openTownStore();
    }
    return '';
  }
  takeControls();
  player.ship.activateAbility();
  return '';
}
