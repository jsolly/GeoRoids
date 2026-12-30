/**
 * The hangar: the ship on a lit stage with its systems, a refit of each
 * module, and the pilot's inventory. From the title it edits the loadout the
 * next launch flies with; in flight it shows the ship and refits only while
 * docked at Town Square, where the server accepts a `setLoadout`.
 */

import { GAME, SATELLITE_PICKUP } from '../../shared/constants/gameplay';
import { cargoCapacity } from '../../shared/economy';
import { SATELLITE_PROFILES, type SatelliteTypeId } from '../../shared/eoSatellites';
import { canEquipUtility } from '../../shared/equipment';
import {
  kitSlots,
  LOADOUT_REFIT,
  type LoadoutSlot,
  modulesForSlot,
  type ShipLoadout,
  type ShipModuleId,
  STOCK_LOADOUT,
  sameLoadout,
  shipModule,
  withModule,
} from '../../shared/loadout';
import { getShipKit } from '../../shared/shipKits';
import {
  HAULER_UTILITY_IDS,
  haulerUtilityOf,
  SCOUT_UTILITY_IDS,
  scoutUtilityOf,
} from '../../shared/shipUtilities';
import { insideTownStore } from '../../shared/townStore';
import type { HaulerUtilityId, ScoutUtilityId, ShipKitId } from '../../shared-types';
import { playCue } from '../audio/soundEngine';
import { GameStateManager } from '../core/services/GameStateManager';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { SatellitePickupManager } from '../entities/satellitePickup/SatellitePickupManager';
import { HAULER_UTILITY } from '../entities/ship/haulerUtility';
import { SCOUT_UTILITY } from '../entities/ship/scoutUtility';
import { isShortcut } from '../input/shortcut';
import { ConnectionManager } from '../network/services/ConnectionManager';
import { SLOT_LABEL } from '../rendering/hangar/hangarController';
import type { HangarItemModel } from '../rendering/hangar/hangarModel';
import { podModel } from '../rendering/hangar/hero/items';
import { fitOf, isHullReady, ownHullReady, requestOwnShip } from '../rendering/scene/shipHulls';
import {
  type HangarStatRow,
  hangarStatRows,
  holdStatRows,
  type SatelliteShape,
  satelliteStatRows,
  silkStatRows,
  toolStatRows,
} from '../ui/hangarStats';
import { isPlayViewOn } from '../ui/uiUtils';
import {
  closeGameOverlay,
  getOpenGameOverlay,
  isGameOverlayOpen,
  openGameOverlay,
  subscribeGameOverlay,
} from './overlayState';
import { changedSlots, preferredOrStockLoadout, setPreferredLoadout } from './shipLoadout';
import { getSelectedShipKitId } from './shipSelection';

export type HangarTab = 'ship' | 'equipment' | 'satellites' | 'cargo';
export const HANGAR_TABS: readonly HangarTab[] = ['ship', 'equipment', 'satellites', 'cargo'];

export interface HangarModuleView {
  readonly id: ShipModuleId;
  readonly name: string;
  readonly role: string;
  readonly equipped: boolean;
  /** Against the equipped module: the stats this slot moves. */
  readonly compare: readonly HangarStatRow[];
}

interface HangarSlotView {
  readonly slot: LoadoutSlot;
  readonly label: string;
  readonly equippedName: string;
  /** Whether the mount still carries what the hull shipped with. */
  readonly stock: boolean;
  readonly modules: readonly HangarModuleView[];
}

export interface HangarItemView {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  /** Equipped, orbiting, loaded or still in the field. */
  readonly state: string;
  readonly model: HangarItemModel;
  /** Lilac for observation hardware, the ship's own teal otherwise. */
  readonly tone: 'ship' | 'satellite' | 'cargo';
  /** What it is to the hand, for the sound it makes. */
  readonly feel: 'foil' | 'metal' | 'ore';
  readonly equipped: boolean;
  /** Aboard this ship or owned by its pilot, rather than still to be found. */
  readonly held: boolean;
  /** A tool the ship can switch to right now. */
  readonly available: boolean;
  readonly compare: readonly HangarStatRow[];
  /** What `compare` is against, or null when it is the item's own figures. */
  readonly against: string | null;
  /** How to come by one, for what the pilot does not have. */
  readonly earn: { readonly title: string; readonly steps: readonly string[] } | null;
}

export interface HangarView {
  readonly tab: HangarTab;
  readonly kitId: ShipKitId;
  readonly kitName: string;
  readonly inPlay: boolean;
  readonly canRefit: boolean;
  /** Where a refit happens, or why it cannot right now. */
  readonly note: string;
  readonly status: string;
  readonly pending: boolean;
  /** On the way back into play, behind closed doors until the refitted hull is ready to fly. */
  readonly leaving: boolean;
  readonly loadout: ShipLoadout;
  readonly utility: HaulerUtilityId | null;
  /** The ship as fitted, against the hull as it was built. */
  readonly systems: readonly HangarStatRow[];
  readonly slots: readonly HangarSlotView[];
  readonly equipment: readonly HangarItemView[];
  readonly satellites: readonly HangarItemView[];
  readonly cargo: readonly HangarItemView[];
}

let tab: HangarTab = 'ship';
let status = '';
let pending: ShipLoadout | null = null;
/** A refit the server took that the flying ship does not wear yet. */
let coming: ShipLoadout | null = null;
let leaving = false;
/** What the ship in flight wore as the hangar opened. */
let arrivedIn: ShipLoadout | null = null;
let mounted = false;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) {
    listener();
  }
}

function reset(): void {
  tab = 'ship';
  status = '';
  pending = null;
  coming = null;
  leaving = false;
  arrivedIn = null;
}

export function subscribeHangar(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function flyingPlayer(): Player | null {
  if (!isPlayViewOn()) {
    return null;
  }
  return PlayerManager.getInstance().getLocalPlayer();
}

function canRefitNow(player: Player | null): boolean {
  if (!isPlayViewOn()) {
    return true;
  }
  const ship = player?.ship;
  return (
    ship !== undefined &&
    ship.health > 0 &&
    !ship.exploding &&
    !ship.furnaceTransit &&
    insideTownStore(ship.position) &&
    ConnectionManager.getInstance().isConnected
  );
}

function toolName(id: HaulerUtilityId | ScoutUtilityId): { name: string; copy: string } {
  return id === 'mineral_scan' || id === 'survey_probe' ? SCOUT_UTILITY[id] : HAULER_UTILITY[id];
}

function freezeRows(rows: readonly HangarStatRow[]): readonly HangarStatRow[] {
  return Object.freeze(rows.map((row) => Object.freeze({ ...row })));
}

const NEST_STEPS: readonly string[] = [
  'Find a spider nest: a red triangle marks each one you have seen on the map.',
  'Shoot its guards from outside their bite: one laser hit kills.',
  'Fly over the bright, labeled hardware in the salvage. Two nests in three hold a tool.',
];

function readEquipment(
  kitId: ShipKitId,
  loadout: ShipLoadout,
  player: Player | null
): HangarItemView[] {
  const ship = player?.ship;
  const equipped =
    kitId === 'hauler'
      ? ship
        ? haulerUtilityOf(ship)
        : 'tow_cable'
      : ship
        ? scoutUtilityOf(ship)
        : 'mineral_scan';
  const ids: readonly (HaulerUtilityId | ScoutUtilityId)[] =
    kitId === 'hauler' ? HAULER_UTILITY_IDS : SCOUT_UTILITY_IDS;
  return ids.map((id) => {
    const owned = ship ? canEquipUtility(ship, id) : canEquipUtility({ kitId }, id);
    const tool = toolName(id);
    return Object.freeze({
      id,
      name: tool.name,
      detail: tool.copy,
      state: id === equipped ? 'Equipped' : owned ? 'Stowed' : 'Salvage in spider nests',
      model: `tool-${id}` as const,
      tone: 'ship' as const,
      feel: 'metal' as const,
      equipped: id === equipped,
      held: owned,
      available:
        ship !== undefined &&
        id !== equipped &&
        owned &&
        ship.health > 0 &&
        !ship.exploding &&
        !ship.furnaceTransit,
      compare: freezeRows(toolStatRows(kitId, loadout, equipped, id)),
      against: id === equipped ? null : toolName(equipped).name,
      earn: owned ? null : { title: `Win the ${tool.name}`, steps: NEST_STEPS },
    });
  });
}

/** What each bird does up there, for its inventory card. */
const SATELLITE_NOTE: Readonly<Record<SatelliteTypeId, string>> = {
  'landsat-7': 'Mapped land cover at 30 m for two decades.',
  terra: 'The morning-pass flagship, with MODIS and ASTER aboard.',
  aqua: 'The afternoon pass: clouds, oceans and the water cycle.',
  'goes-16': 'A geostationary weather sentinel with a lightning mapper.',
  envisat: 'An eight-tonne radar and ozone observatory.',
  'worldview-3': 'A commercial imager that resolves 31 cm on the ground.',
};

/** The pilot's own satellites, then every type still loose in the field. */
function readSatellites(player: Player | null): HangarItemView[] {
  // Bounded: the world holds a fixed handful of pickups near the pilot.
  const mine = player
    ? SatellitePickupManager.getInstance()
        .getAll()
        .filter(
          (pickup) =>
            pickup.ownerId === player.id &&
            (pickup.state === 'stored' || pickup.state === 'orbiting')
        )
    : [];
  const shape = (pickup: (typeof mine)[number]): SatelliteShape => ({
    typeId: pickup.typeId,
    health: pickup.maxHealth > 0 ? pickup.health / pickup.maxHealth : 0,
  });
  const inOrbit = mine.find((pickup) => pickup.state === 'orbiting');
  // With nothing in orbit the types are weighed against each other, from the first.
  const yardstick: { name: string; shape: SatelliteShape } =
    inOrbit !== undefined
      ? { name: `${inOrbit.name} in orbit`, shape: shape(inOrbit) }
      : {
          name: SATELLITE_PROFILES[0].displayName,
          shape: { typeId: SATELLITE_PROFILES[0].typeId, health: 1 },
        };
  const aboard = mine
    .toSorted((a, b) => Number(b.state === 'orbiting') - Number(a.state === 'orbiting'))
    .map((pickup) =>
      Object.freeze({
        id: pickup.id,
        name: pickup.name,
        detail: SATELLITE_NOTE[pickup.typeId],
        state: pickup.state === 'orbiting' ? 'Orbiting' : 'Spare',
        model: `eo-${pickup.typeId}` as const,
        tone: 'satellite' as const,
        feel: 'foil' as const,
        equipped: pickup.state === 'orbiting',
        held: true,
        available: false,
        compare: freezeRows(satelliteStatRows(yardstick.shape, shape(pickup))),
        against: pickup === inOrbit ? null : yardstick.name,
        earn: null,
      })
    );
  const loose = SATELLITE_PROFILES.filter(
    (profile) => !mine.some((pickup) => pickup.typeId === profile.typeId)
  ).map((profile) =>
    Object.freeze({
      id: `field-${profile.typeId}`,
      name: profile.displayName,
      detail: SATELLITE_NOTE[profile.typeId],
      state: 'In the field',
      model: `eo-${profile.typeId}` as const,
      tone: 'satellite' as const,
      feel: 'foil' as const,
      equipped: false,
      held: false,
      available: false,
      compare: freezeRows(
        satelliteStatRows(yardstick.shape, { typeId: profile.typeId, health: 1 })
      ),
      against:
        inOrbit === undefined && profile.typeId === yardstick.shape.typeId ? null : yardstick.name,
      earn: {
        title: 'Find one in the field',
        steps: [
          player ? 'Look for a lilac glow in the field.' : 'Launch, then look for a lilac glow.',
          'Fly close: it joins your ship by itself.',
          `It orbits you for ${SATELLITE_PICKUP.LIFETIME_FRAMES / GAME.FPS} s and marks ore within ${SATELLITE_PICKUP.SCAN_RANGE} m for the crew.`,
        ],
      },
    })
  );
  return [...aboard, ...loose];
}

function readCargo(kitId: ShipKitId, player: Player | null): HangarItemView[] {
  const cargo = Math.round(player?.cargo ?? 0);
  const silk = Math.round(player?.silk ?? 0);
  const other: ShipKitId = kitId === 'scout' ? 'hauler' : 'scout';
  const flown = (id: ShipKitId) => player !== null && id === kitId;
  const pod = (id: ShipKitId) =>
    Object.freeze({
      id: `ore-${id}`,
      name: `${getShipKit(id).name} ore pod`,
      detail:
        id === kitId
          ? 'Mined ore rides here until a furnace takes it. A hit spills some of it.'
          : `What the hold becomes if you fly the ${getShipKit(id).name}.`,
      state: flown(id) ? `${cargo} / ${cargoCapacity(id)}` : `Holds ${cargoCapacity(id)}`,
      // A hold in flight is drawn as full as it is; any other shows what it takes.
      model: podModel(id, flown(id) ? cargo : cargoCapacity(id), cargoCapacity(id)),
      tone: 'cargo' as const,
      feel: 'ore' as const,
      equipped: id === kitId,
      held: id === kitId,
      available: false,
      compare: freezeRows(holdStatRows(kitId, id, player ? cargo : null)),
      against: id === kitId ? null : `${getShipKit(kitId).name} ore pod`,
      earn: null,
    });
  return [
    pod(kitId),
    pod(other),
    Object.freeze({
      id: 'silk',
      name: 'Spider silk',
      detail: 'Tapped from spiders and kept in the pilot ledger, safe through a death.',
      state: String(silk),
      model: 'silk-spool' as const,
      tone: 'cargo' as const,
      feel: 'foil' as const,
      equipped: silk > 0,
      held: silk > 0,
      available: false,
      compare: freezeRows(silkStatRows(silk)),
      against: null,
      earn:
        silk > 0
          ? null
          : {
              title: 'Tap a spider for it',
              steps: [
                'Fly a Hauler with a Resource Tap, won in spider nests.',
                'Tap a spider: the silk goes straight to your ledger.',
              ],
            },
    }),
  ];
}

export function readHangarView(): HangarView {
  const player = flyingPlayer();
  const kitId = player ? player.ship.kitId : getSelectedShipKitId();
  const loadout = player ? player.ship.loadout : preferredOrStockLoadout();
  const canRefit = canRefitNow(player);
  const slots = kitSlots(kitId).map((slot) => {
    const equipped = shipModule(loadout[slot]);
    return Object.freeze({
      slot,
      label: SLOT_LABEL[slot],
      equippedName: equipped.name,
      stock: loadout[slot] === STOCK_LOADOUT[slot],
      modules: Object.freeze(
        modulesForSlot(slot).map((module) =>
          Object.freeze({
            id: module.id,
            name: module.name,
            role: module.role,
            equipped: module.id === loadout[slot],
            compare: freezeRows(
              hangarStatRows(kitId, loadout, withModule(loadout, module.id), slot)
            ),
          })
        )
      ),
    });
  });
  return Object.freeze({
    tab,
    kitId,
    kitName: getShipKit(kitId).name,
    inPlay: player !== null,
    canRefit,
    note: !player
      ? 'Refits fly with you when you launch.'
      : canRefit
        ? 'Docked at Town Square: refits apply now.'
        : LOADOUT_REFIT.AWAY,
    status,
    pending: pending !== null,
    leaving,
    loadout,
    utility: kitId === 'hauler' && player ? haulerUtilityOf(player.ship) : null,
    systems: freezeRows(hangarStatRows(kitId, STOCK_LOADOUT, loadout, null)),
    slots: Object.freeze(slots),
    equipment: Object.freeze(readEquipment(kitId, loadout, player)),
    satellites: Object.freeze(readSatellites(player)),
    cargo: Object.freeze(readCargo(kitId, player)),
  });
}

/** Open from the title, the Town Square dock or the H key in flight. */
export function openHangar(): boolean {
  if (isGameOverlayOpen('hangar')) {
    return false;
  }
  const player = flyingPlayer();
  if (isPlayViewOn() && (!player || player.ship.health <= 0 || player.ship.exploding)) {
    return false;
  }
  reset();
  arrivedIn = player?.ship.loadout ?? null;
  openGameOverlay('hangar');
  publish();
  return true;
}

/**
 * Close it. In flight a refit goes with the pilot: the doors shut and stay shut until the server has
 * answered and the hull can be drawn as it is now fitted. Closing again leaves at once.
 */
export function closeHangar(): void {
  if (!isGameOverlayOpen('hangar')) {
    return;
  }
  const player = flyingPlayer();
  const flown = coming ?? player?.ship.loadout;
  const ready =
    !player ||
    !flown ||
    (pending === null && coming === null && isHullReady(fitOf({ ...player.ship, loadout: flown })));
  if (leaving || ready || !ConnectionManager.getInstance().isConnected) {
    shutHangar();
    return;
  }
  leaving = true;
  publish();
  leaveOnceBuilt();
}

/** Go back to play, showing the pilot what they fitted. */
function shutHangar(): void {
  const ship = flyingPlayer()?.ship;
  if (ship && arrivedIn) {
    const fitted = changedSlots(ship.kitId, ship.loadout, arrivedIn);
    ship.showRefit(fitted);
    if (fitted.length > 0) {
      playCue('hangar-ignite');
    }
  }
  closeGameOverlay('hangar');
  reset();
  publish();
}

/** Asked again whenever one of the things the way out waits for has come. */
function leaveOnceBuilt(): void {
  const ship = flyingPlayer()?.ship;
  if (!leaving || pending !== null || coming !== null || !ship) {
    return;
  }
  ownHullReady(fitOf(ship)).then(
    () => leaving && shutHangar(),
    () => {
      if (!leaving) {
        return;
      }
      GameStateManager.getInstance().setNotice(
        'Your refit is fitted, but its hull could not be built: it looks as it did before.'
      );
      shutHangar();
    }
  );
}

export function selectHangarTab(next: HangarTab): void {
  if (!isGameOverlayOpen('hangar') || tab === next) {
    return;
  }
  tab = next;
  playCue('ui-tick');
  publish();
}

/**
 * Fit a module. From the title this is the loadout the next launch asks for;
 * in flight the server decides, and its answer updates that preference.
 */
export function fitModule(id: ShipModuleId): boolean {
  if (!isGameOverlayOpen('hangar') || pending !== null) {
    return false;
  }
  const player = flyingPlayer();
  if (!player) {
    const current = preferredOrStockLoadout();
    const next = withModule(current, id);
    if (sameLoadout(current, next)) {
      return false;
    }
    setPreferredLoadout(next);
    requestOwnShip(fitOf({ kitId: getSelectedShipKitId(), loadout: next }));
    status = '';
    publish();
    return true;
  }
  const next = withModule(player.ship.loadout, id);
  if (sameLoadout(player.ship.loadout, next) || !canRefitNow(player)) {
    if (!canRefitNow(player)) {
      status = LOADOUT_REFIT.AWAY;
      publish();
    }
    return false;
  }
  const network = ConnectionManager.getInstance();
  pending = next;
  // Baked while the pilot still looks at it here.
  requestOwnShip(fitOf({ ...player.ship, loadout: next }));
  status = 'Refitting…';
  network.sendMessage({
    type: 'setLoadout',
    id: network.getLocalPlayerId() || player.id,
    data: { loadout: next },
  });
  publish();
  return true;
}

function applyLoadoutResult(data: unknown): void {
  if (data === null || typeof data !== 'object') {
    return;
  }
  if ('loadout' in data && pending !== null) {
    setPreferredLoadout(pending);
    coming = pending;
    status = '';
  } else if ('message' in data && typeof data.message === 'string') {
    status = data.message.slice(0, 200);
  }
  pending = null;
  settleRefit();
}

/** The ship in flight may have taken the refit the server answered. */
function settleRefit(): void {
  const worn = flyingPlayer()?.ship.loadout;
  if (coming && worn && sameLoadout(coming, worn)) {
    coming = null;
  }
  publish();
  leaveOnceBuilt();
}

function editable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

/** H opens and closes the hangar in flight; gameplay input already pauses under any overlay. */
function handleKeydown(event: KeyboardEvent): void {
  const open = isGameOverlayOpen('hangar');
  if (
    event.code !== 'KeyH' ||
    isShortcut(event) ||
    !isPlayViewOn() ||
    editable(event.target) ||
    (!open && getOpenGameOverlay() !== null)
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) {
    return;
  }
  if (open) {
    closeHangar();
  } else {
    openHangar();
  }
}

export function mountHangar(): () => void {
  if (mounted) {
    throw new Error('Hangar already mounted');
  }
  mounted = true;
  reset();
  const scope = new AbortController();
  const unsubscribeOverlay = subscribeGameOverlay((next, previous) => {
    if (previous === 'hangar' && next !== 'hangar') {
      reset();
      publish();
    }
  });
  const dispose = () => {
    if (scope.signal.aborted) {
      return;
    }
    scope.abort();
    unsubscribeOverlay();
    closeHangar();
    reset();
    mounted = false;
  };
  try {
    document.addEventListener('keydown', handleKeydown, { capture: true, signal: scope.signal });
    window.addEventListener(
      'loadoutResult',
      (event) => {
        if (event instanceof CustomEvent) {
          applyLoadoutResult(event.detail);
        }
      },
      { signal: scope.signal }
    );
    window.addEventListener('loadoutChanged', settleRefit, { signal: scope.signal });
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}
