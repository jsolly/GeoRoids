/**
 * The hangar: the ship on a lit stage with its systems, a refit of each
 * module, and the pilot's inventory. From the title it edits the loadout the
 * next launch flies with; in flight it shows the ship and refits only while
 * docked at Town Square, where the server accepts a `setLoadout`.
 */

import { cargoCapacity } from '../../shared/economy';
import { SATELLITE_PROFILES } from '../../shared/eoSatellites';
import { canEquipUtility } from '../../shared/equipment';
import {
  kitSlots,
  LOADOUT_REFIT,
  type LoadoutSlot,
  modulesForSlot,
  type ShipLoadout,
  type ShipModuleId,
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
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { SatellitePickupManager } from '../entities/satellitePickup/SatellitePickupManager';
import { HAULER_UTILITY } from '../entities/ship/haulerUtility';
import { SCOUT_UTILITY } from '../entities/ship/scoutUtility';
import { ConnectionManager } from '../network/services/ConnectionManager';
import { SLOT_LABEL } from '../rendering/hangar/hangarController';
import type { HangarItemModel } from '../rendering/hangar/hangarModel';
import { eoMeshId } from '../rendering/scene/meshes';
import { type HangarStatRow, hangarStatRows, toolStatRows } from '../ui/hangarStats';
import { isPlayViewOn } from '../ui/uiUtils';
import {
  closeGameOverlay,
  getOpenGameOverlay,
  isGameOverlayOpen,
  openGameOverlay,
  subscribeGameOverlay,
} from './overlayState';
import { preferredOrStockLoadout, setPreferredLoadout } from './shipLoadout';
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
  /** Every system with this module fitted, against the ship as it flies: the systems panel's ghost. */
  readonly systems: readonly HangarStatRow[];
}

interface HangarSlotView {
  readonly slot: LoadoutSlot;
  readonly label: string;
  readonly equippedName: string;
  readonly modules: readonly HangarModuleView[];
}

export interface HangarItemView {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  /** Equipped, orbiting or loaded. */
  readonly state: string;
  readonly model: HangarItemModel;
  /** Lilac for observation hardware, the ship's own teal otherwise. */
  readonly tone: 'ship' | 'satellite' | 'cargo';
  readonly equipped: boolean;
  /** A tool the ship can switch to right now. */
  readonly available: boolean;
  readonly compare: readonly HangarStatRow[];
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
  readonly loadout: ShipLoadout;
  readonly utility: HaulerUtilityId | null;
  readonly systems: readonly HangarStatRow[];
  readonly slots: readonly HangarSlotView[];
  readonly equipment: readonly HangarItemView[];
  readonly satellites: readonly HangarItemView[];
  readonly cargo: readonly HangarItemView[];
  /** Shown on the stage while the pilot carries no satellite yet. */
  readonly satellitePreview: HangarItemModel;
}

let tab: HangarTab = 'ship';
let status = '';
let pending: ShipLoadout | null = null;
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
      equipped: id === equipped,
      available:
        ship !== undefined &&
        id !== equipped &&
        owned &&
        ship.health > 0 &&
        !ship.exploding &&
        !ship.furnaceTransit,
      compare: freezeRows(toolStatRows(kitId, loadout, equipped, id)),
    });
  });
}

function readSatellites(player: Player | null): HangarItemView[] {
  if (!player) {
    return [];
  }
  // Bounded: the world holds a fixed handful of pickups near the pilot.
  return SatellitePickupManager.getInstance()
    .getAll()
    .filter(
      (pickup) =>
        pickup.ownerId === player.id && (pickup.state === 'stored' || pickup.state === 'orbiting')
    )
    .map((pickup) => {
      const profile = SATELLITE_PROFILES.find((entry) => entry.typeId === pickup.typeId);
      const integrity = pickup.maxHealth > 0 ? pickup.health / pickup.maxHealth : 0;
      return Object.freeze({
        id: pickup.id,
        name: pickup.name,
        detail: `${profile?.displayName ?? pickup.typeId} observation hardware.`,
        state: pickup.state === 'orbiting' ? 'Orbiting' : 'Stored',
        model: eoMeshId(pickup.typeId),
        tone: 'satellite' as const,
        equipped: pickup.state === 'orbiting',
        available: false,
        compare: freezeRows([
          {
            id: 'integrity',
            label: 'Integrity',
            unit: 'HP',
            current: pickup.health,
            next: pickup.health,
            currentText: String(Math.round(pickup.health)),
            nextText: String(Math.round(pickup.health)),
            percent: 0,
            verdict: 'same',
            currentFill: integrity,
            nextFill: integrity,
          },
        ]),
      });
    });
}

function holdRow(id: string, label: string, unit: string, amount: number, scale: number) {
  const fill = scale > 0 ? Math.min(1, amount / scale) : 0;
  return {
    id,
    label,
    unit,
    current: amount,
    next: amount,
    currentText: String(Math.round(amount)),
    nextText: String(Math.round(amount)),
    percent: 0,
    verdict: 'same' as const,
    currentFill: fill,
    nextFill: fill,
  };
}

function readCargo(kitId: ShipKitId, player: Player | null): HangarItemView[] {
  const capacity = cargoCapacity(kitId);
  const cargo = player?.cargo ?? 0;
  const silk = player?.silk ?? 0;
  return [
    Object.freeze({
      id: 'ore',
      name: 'Ore hold',
      detail: 'Mined ore rides here until a furnace takes it.',
      state: `${Math.round(cargo)} / ${capacity}`,
      model: 'ore-pod',
      tone: 'cargo' as const,
      equipped: cargo > 0,
      available: false,
      compare: freezeRows([holdRow('ore', 'Load', 'u', cargo, capacity)]),
    }),
    Object.freeze({
      id: 'silk',
      name: 'Spider silk',
      detail: 'Tapped from spiders and kept in the pilot ledger.',
      state: String(Math.round(silk)),
      model: 'silk-spool',
      tone: 'cargo' as const,
      equipped: silk > 0,
      available: false,
      compare: freezeRows([holdRow('silk', 'Stored', 'u', silk, Math.max(10, silk))]),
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
            systems: freezeRows(
              hangarStatRows(kitId, loadout, withModule(loadout, module.id), null)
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
    loadout,
    utility: kitId === 'hauler' && player ? haulerUtilityOf(player.ship) : null,
    systems: freezeRows(hangarStatRows(kitId, loadout, loadout, null)),
    slots: Object.freeze(slots),
    equipment: Object.freeze(readEquipment(kitId, loadout, player)),
    satellites: Object.freeze(readSatellites(player)),
    cargo: Object.freeze(readCargo(kitId, player)),
    satellitePreview: eoMeshId('landsat-7'),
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
  openGameOverlay('hangar');
  publish();
  return true;
}

export function closeHangar(): void {
  if (!isGameOverlayOpen('hangar')) {
    return;
  }
  closeGameOverlay('hangar');
  reset();
  publish();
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
    status = '';
  } else if ('message' in data && typeof data.message === 'string') {
    status = data.message.slice(0, 200);
  }
  pending = null;
  publish();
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
    window.addEventListener('loadoutChanged', publish, { signal: scope.signal });
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}
