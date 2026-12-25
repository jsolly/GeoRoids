import { withinDarkFurnaceReach } from '../../shared/furnaceField';
import { civicLotAt } from '../../shared/furnaces';
import { PlayerManager } from '../entities/player/PlayerManager';
import {
  actionsForTarget,
  chooseFurnaceAction,
  nearbyFurnaceTarget,
} from '../input/furnaceActions';
import { worldFurnaces } from '../network/worldExploration';
import { hudPayoffQuiet } from '../rendering/hud/hudFx';
import { getOpenGameOverlay } from '../runtime/overlayState';
import { canEnterTownStore, isAtTownSquare, openTownStore } from '../runtime/townStore';
import { formatPoints } from '../utils/formatPoints';
import { SCOUT_ONLY_BUILD_HINT } from './constants';
import { hideFieldHints, setFieldHint } from './fieldHint';
import { isLaunchHoldOn, isPlayViewOn } from './uiUtils';
import { shouldUseTouchControls } from './viewportChrome';

/** Explain who can build, or the Scout's missing points, on a dark foundation. */
function darkLotBuildHint() {
  if (!isPlayViewOn()) {
    return undefined;
  }
  const player = PlayerManager.getInstance().getLocalPlayer();
  const ship = player?.ship;
  if (!player || !ship || ship.exploding || ship.health <= 0 || ship.furnaceTransit) {
    return undefined;
  }
  if (!withinDarkFurnaceReach(ship.position, (id) => worldFurnaces.isLit(id))) {
    return undefined;
  }
  if (ship.kitId === 'hauler') {
    return SCOUT_ONLY_BUILD_HINT;
  }
  const lot = civicLotAt(ship.position);
  if (ship.kitId === 'scout' && lot && player.score < lot.cost) {
    const remaining = lot.cost - Math.max(0, player.score);
    return `${formatPoints(remaining)} more ${remaining === 1 ? 'point' : 'points'} to build here`;
  }
  return undefined;
}

function boardFromTap(): void {
  // Open after the click/tap completes so it cannot land on a new modal control,
  // and only while the ship is still on the footprint that offered it.
  if (canEnterTownStore() && getOpenGameOverlay() === null) {
    openTownStore();
    syncFurnaceTravelPrompt();
  }
}

/** Furnace footprint prompts: clickable boarding/build prompts on both desktop and touch. */
export function syncFurnaceTravelPrompt(): void {
  if (typeof document === 'undefined') {
    return;
  }
  // A payout at the intake owns the moment: the prompt steps aside until it has landed. So does an
  // arrival: the new pilot sees their own ship and the crew's before anything is laid over them.
  const overlaysClosed = getOpenGameOverlay() === null && !hudPayoffQuiet() && !isLaunchHoldOn();
  const player = PlayerManager.getInstance().getLocalPlayer();
  const candidate =
    player &&
    player.ship.health > 0 &&
    !player.ship.exploding &&
    !player.ship.furnaceTransit &&
    isPlayViewOn()
      ? nearbyFurnaceTarget(player)
      : undefined;
  // A pilot with a rock on the cable is here to deliver it: the way in is offered once it is free.
  const towing = Boolean(player?.ship.harpoonTargetId);
  const canBoard = canEnterTownStore() && !towing;
  const action = candidate?.kind === 'foundation' ? 'build' : 'enter';
  const offer =
    candidate && player && !(towing && action === 'enter')
      ? actionsForTarget(player, candidate).find((a) => a.action === action)
      : undefined;
  const unavailableBuild = offer?.action === 'build' && offer.disabled;
  // Actions need the ship within FURNACE_ACTION_MARGIN of the footprint; farther away the furnace offers nothing.
  const travel = overlaysClosed && (canBoard || (offer !== undefined && !offer.disabled));
  const touchMode =
    overlaysClosed && (travel || unavailableBuild) ? shouldUseTouchControls() : false;
  if (travel) {
    const town = isAtTownSquare();
    const baseLabel = offer?.label ?? (town ? 'Enter' : 'Travel');
    const withinBuildReach =
      offer?.action === 'build' &&
      player !== null &&
      withinDarkFurnaceReach(player.ship.position, (id) => worldFurnaces.isLit(id));
    const shortcut =
      !touchMode && withinBuildReach
        ? 'middle-click'
        : !touchMode && offer?.action !== 'build' && canBoard
          ? 'F'
          : null;
    const actionLabel = shortcut === null ? baseLabel : `${baseLabel} (${shortcut})`;
    setFieldHint('furnace-travel-prompt', true, {
      action: {
        label: actionLabel,
        run: () => {
          if (candidate && player) {
            chooseFurnaceAction(player, candidate, action);
            syncFurnaceTravelPrompt();
          } else {
            boardFromTap();
          }
        },
      },
    });
  } else {
    // Hidden hints ignore content; skip viewport/media queries until boarding is available.
    setFieldHint('furnace-travel-prompt', false);
  }
  const buildHint =
    overlaysClosed && !travel
      ? (darkLotBuildHint() ??
        (touchMode && unavailableBuild && offer !== undefined ? offer.label : undefined))
      : undefined;
  setFieldHint(
    'furnace-build-hint',
    buildHint !== undefined,
    buildHint === undefined ? {} : { text: buildHint }
  );
}

export function mountFurnaceTravelPrompt(signal: AbortSignal): void {
  window.addEventListener('playViewOff', hideFieldHints, { signal });
}
