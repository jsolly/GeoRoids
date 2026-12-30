import type { ShipLoadout, ShipModuleId } from '../../shared/loadout';
import type {
  CrewAction,
  DebugDiagnosticSnapshot,
  HaulerUtilityId,
  ScoutUtilityId,
  ShipKitId,
} from '../../shared-types';
import type { PhoneCollectorDownload, PhoneCollectorView } from '../diagnostics/phoneCollector';
import type { ActionControlsView, TouchActionElements } from '../input/touchControls';
import type { FieldHintId, FieldHintView } from '../ui/fieldHint';
import type { FurnaceTravelView } from '../ui/furnaceTravelMap';
import type { NetworkStatusView } from '../ui/networkStatus';
import type { UniverseMapChrome, UniverseMapController } from '../ui/universeMap';
import type { DebugView } from './debugPresentation';
import type { HangarTab, HangarView } from './hangar';
import type { GameOverlayId } from './overlayState';
import type { TownStoreView, TownView } from './townStore';

export type GamePreference = 'sound' | 'music' | 'haptics' | 'motion';

export interface GameMenuView {
  readonly initialName: string;
  readonly fallbackName: string;
  readonly selectedKit: ShipKitId;
  /** The modules the next launch flies with. */
  readonly loadout: ShipLoadout;
  readonly preferences: {
    readonly sound: boolean;
    readonly music: boolean;
    readonly haptics: boolean;
    readonly motion: boolean;
    readonly hapticsAvailable: boolean;
    /** False while the operating system asks for less motion, which overrides the setting. */
    readonly motionAvailable: boolean;
  };
  /** Lit renders of each hull from the menu stage, as image URLs; empty until they exist. */
  readonly portraits: Readonly<Partial<Record<ShipKitId, string>>>;
  /** Pilots flying right now; null until the server answers. */
  readonly pilotsOnline: number | null;
  /** The browser holds the title's music back until the player first touches the page. */
  readonly soundWaits: boolean;
}

export interface GamePresentation {
  readonly crew?: import('./crewRescue').CrewRescueView;
  /** The HUD's crew roster and world event in words; null outside play. */
  readonly hud: import('./hudReadout').HudReadoutView | null;
  readonly menu: GameMenuView;
  readonly inPlay: boolean;
  /** Play has begun, and the title stays up until its ship can lift off. */
  readonly launchWaits: boolean;
  readonly joining: boolean;
  readonly joinError: string | null;
  /** The join was refused for its pilot name, so `joinError` is about that field. */
  readonly nameRefused: boolean;
  readonly failureNotice: string | null;
  readonly overlay: GameOverlayId | null;
  readonly shipTools: ShipToolsView | null;
  readonly hangar: HangarView | null;
  readonly townStore: TownStoreView | null;
  readonly townTravel: FurnaceTravelView | null;
  readonly debug: DebugView | null;
  readonly network: NetworkStatusView | null;
  readonly hints: readonly FieldHintView[];
  readonly controls: ActionControlsView;
  readonly phone: PhoneCollectorView | null;
}

export interface GameCommands {
  crewAction(action: CrewAction): void;
  join(name: string): void;
  selectShip(kit: ShipKitId): void;
  setPreference(kind: GamePreference, enabled: boolean): void;
  closeTownStore(): void;
  selectTownView(mode: TownView): void;
  purchaseTownOffer(id: string): void;
  requestFurnaceTravel(id: string): void;
  openUniverseMap(): void;
  closeUniverseMap(): void;
  mountUniverseMap(
    canvas: HTMLCanvasElement,
    onChrome: (chrome: UniverseMapChrome) => void
  ): UniverseMapController;
  mountTouchActions(elements: TouchActionElements): () => void;
  activateHint(id: FieldHintId): void;
  toggleDebugHud(): void;
  readDiagnostics(): string;
  captureDiagnostics(): DebugDiagnosticSnapshot;
  startPhoneCollection(device: string, conditions: string): void;
  stopPhoneCollection(): void;
  recoverPhoneCollection(): void;
  downloadPhoneCollection(): Promise<PhoneCollectorDownload | null>;
  openShipTools(): void;
  closeShipTools(): void;
  openHangar(): void;
  closeHangar(): void;
  selectHangarTab(tab: HangarTab): void;
  fitModule(id: ShipModuleId): void;
  /** Equip a tool from the phone's tool picker or the hangar. */
  equipShipTool(id: HaulerUtilityId | ScoutUtilityId): void;
}

export interface ShipToolsView {
  readonly kitName: string;
  readonly tools: readonly {
    readonly id: HaulerUtilityId | ScoutUtilityId;
    readonly name: string;
    readonly copy: string;
    readonly selected: boolean;
    /** Salvaged or standard: a locked tool is still found in spider nests. */
    readonly owned: boolean;
    /** Owned and the ship can change tools right now. */
    readonly available: boolean;
  }[];
}
