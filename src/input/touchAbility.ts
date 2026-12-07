import { withinDarkFurnaceReach } from '../../shared/furnaceField';
import { abilityCooldownFramesFor } from '../../shared/shipAbilities';
import { getShipKit, SHIP_ABILITY } from '../../shared/shipKits';
import { haulerUtilityOf, scoutUtilityOf } from '../../shared/shipUtilities';
import type { HaulerUtilityId, ScoutUtilityId, ShipKitId, UtilityFlight } from '../../shared-types';
import { worldFurnaces } from '../network/worldExploration';

const SCOUT_ABILITY_NAME: Record<ScoutUtilityId, string> = {
  mineral_scan: 'Mineral scan',
  survey_probe: 'Survey probe',
};
const HAULER_ABILITY_NAME: Record<HaulerUtilityId, string> = {
  tow_cable: 'Tow cable',
  resource_tap: 'Resource tap',
  boost_coupling: 'Arm asteroid boost',
};
type AbilityChromeHost = {
  kitId: ShipKitId | string;
  exploding: boolean;
  health: number;
  abilityCooldownFrames: number;
  abilityActiveFrames: number;
  harpoonTargetId?: string | null;
  utilityFlight?: UtilityFlight | null;
  haulerUtility?: HaulerUtilityId | null;
  scoutUtility?: ScoutUtilityId | null;
  furnaceTransit?: unknown;
  position?: { x: number; y: number };
};

type AbilityChromeState = {
  name: string;
  ready: boolean;
  active: boolean;
  cooling: boolean;
  unavailable: boolean;
  /** A tow, recall or furnace build replaces the tool's own action for now. */
  contextual: boolean;
  /**
   * Charge for the recharge rings: 1 when ready, the remaining share of an
   * active window while one runs, then the share of the cooldown that has passed.
   */
  energy: number;
};

function scoutOffersBuild(host: AbilityChromeHost): boolean {
  return (
    getShipKit(host.kitId).id === 'scout' &&
    host.position !== undefined &&
    withinDarkFurnaceReach(host.position, (id) => worldFurnaces.isLit(id))
  );
}

/** What E does with the equipped tool; the desktop dock shows it as the button text. */
export function touchAbilityName(kitId: unknown, utilityId?: unknown): string {
  const kit = getShipKit(kitId);
  if (kit.id === 'scout') {
    return SCOUT_ABILITY_NAME[scoutUtilityOf({ kitId: kit.id, scoutUtility: utilityId })];
  }
  return HAULER_ABILITY_NAME[haulerUtilityOf({ kitId: kit.id, haulerUtility: utilityId })];
}

/** Presentation only: the cooldown and active frames the ship already keeps. */
function abilityEnergy(
  host: AbilityChromeHost,
  kitId: ShipKitId,
  contextual: boolean,
  cooling: boolean
): number {
  if (contextual) {
    return 1;
  }
  const scanning = kitId === 'scout' && scoutUtilityOf(host) === 'mineral_scan';
  const activeWindow = scanning ? SHIP_ABILITY.SCAN_FRAMES : 0;
  if (
    activeWindow > 0 &&
    Number.isFinite(host.abilityActiveFrames) &&
    host.abilityActiveFrames > 0
  ) {
    return Math.min(1, Math.max(0, host.abilityActiveFrames / activeWindow));
  }
  if (!cooling) {
    return 1;
  }
  const refillFrames =
    (kitId === 'scout' ? abilityCooldownFramesFor(host) : SHIP_ABILITY.COOLDOWN_FRAMES[kitId]) -
    activeWindow;
  if (refillFrames <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, 1 - host.abilityCooldownFrames / refillFrames));
}

export function readAbilityChrome(host: AbilityChromeHost): AbilityChromeState {
  const kit = getShipKit(host.kitId);
  const alive =
    Boolean(host.furnaceTransit) === false &&
    !host.exploding &&
    Number.isFinite(host.health) &&
    host.health > 0;
  const cooling = Number.isFinite(host.abilityCooldownFrames) && host.abilityCooldownFrames > 0;
  const unavailable = !alive;
  const towing = kit.id === 'hauler' && Boolean(host.harpoonTargetId);
  const recalling =
    kit.id === 'hauler' &&
    !towing &&
    host.utilityFlight?.kind === 'tow' &&
    host.utilityFlight.phase === 'outbound';
  const offeringBuild = scoutOffersBuild(host);
  const active =
    towing ||
    recalling ||
    (Number.isFinite(host.abilityActiveFrames) && host.abilityActiveFrames > 0);
  const contextual = towing || recalling || offeringBuild;
  return {
    name: recalling
      ? 'Recall tow line'
      : towing
        ? haulerUtilityOf(host) === 'boost_coupling'
          ? 'Ignite asteroid boost'
          : 'Release asteroid'
        : offeringBuild
          ? 'Build furnace'
          : touchAbilityName(kit.id, kit.id === 'scout' ? host.scoutUtility : host.haulerUtility),
    ready: alive && (towing || recalling || offeringBuild || !cooling),
    active,
    cooling: offeringBuild ? false : cooling,
    unavailable,
    contextual,
    energy: abilityEnergy(host, kit.id, contextual, cooling),
  };
}
