import { sanitizeDebugDiagnostics } from '../../shared/debugReports';
import { TOWN_DECK_RADIUS } from '../../shared/furnaces';
import { sanitizePlayerName } from '../../shared/player';
import { boundedDiagnosticError } from '../../shared/stateDiagnostics';
import type { ShipKitId } from '../../shared-types';
import {
  activateAudio,
  disposeAudioRuntime,
  setSound,
  soundAwaitsTouch,
  subscribeSoundUnlocked,
} from '../audio/audioRuntime';
import { mountMenuSounds } from '../audio/menuSounds';
import {
  cancelLaunchMusic,
  disposeMusic,
  landScore,
  mountMusic,
  playStinger,
  setMusic,
} from '../audio/music';
import { noteLaunch } from '../audio/scoreState';
import { stopShipLoops } from '../audio/shipLoops';
import { playCue, soundEngine } from '../audio/soundEngine';
import {
  cameraMotionAllowed,
  musicIsOn,
  REDUCED_MOTION_QUERY,
  setMotionPreference,
  soundIsOn,
  systemReducesMotion,
} from '../constants/user-preferences';
import { EventLoop } from '../core/eventLoop';
import { GameController } from '../core/gameController';
import { clientPerformance, mountPerformanceMetrics } from '../diagnostics/performanceMetrics';
import { createPhoneCollector } from '../diagnostics/phoneCollector';
import { PlayerManager } from '../entities/player/PlayerManager';
import { hapticsApiAvailable, hapticsPreferenceOn, setHaptics } from '../fx/haptics';
import { isShortcut } from '../input/shortcut';
import {
  disposeTouchControls,
  initializeTouchControls,
  mountTouchActionControls,
  readActionControls,
} from '../input/touchControls';
import { ConnectionManager } from '../network/services/ConnectionManager';
import { readStoredResumeName } from '../network/services/resumeCredential';
import { prepareTerrain } from '../physics/terrain/terrainSession';
import { canvasManager, type PlayfieldGeometry } from '../rendering/canvasSurface';
import { crewCallsigns } from '../rendering/crewCallsigns';
import { warmHud } from '../rendering/hud/hudWarmUp';
import { fitOf, requestOwnShip, ShipHullError } from '../rendering/scene/shipHulls';
import { drawnHull } from '../rendering/scene/shipScene';
import type { StageArrival } from '../rendering/stage/stageScene';
import { mountTitleStage } from '../rendering/stage/titleStage';
import { resetCargoFullHint } from '../ui/cargoFullHint';
import {
  activateFieldHint,
  hideFieldHints,
  readFieldHints,
  subscribeFieldHints,
} from '../ui/fieldHint';
import type { FurnaceSite, FurnaceTravelView } from '../ui/furnaceTravelMap';
import {
  joinRefusedText,
  mountNetworkStatus,
  readNetworkStatus,
  subscribeNetworkStatus,
} from '../ui/networkStatus';
import { isPlayViewOn, launchFlying, resetPlayView, setLaunchArrival } from '../ui/uiUtils';
import { mountUniverseMap, type UniverseMapController } from '../ui/universeMap';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { installGlobalErrorLogging } from '../utils/globalErrorLogging';
import { logger } from '../utils/Logger';
import { generatePilotNickname } from '../utils/pilotNickname';
import { readCrewRescue, sendCrewAction } from './crewRescue';
import { createDebugPresentation } from './debugPresentation';
import {
  closeHangar,
  fitModule,
  mountHangar,
  openHangar,
  readHangarView,
  selectHangarTab,
  subscribeHangar,
} from './hangar';
import { readHudReadout } from './hudReadout';
import {
  closeGameOverlay,
  getOpenGameOverlay,
  isGameOverlayOpen,
  openGameOverlay,
  subscribeGameOverlay,
} from './overlayState';
import { watchPilotsOnline } from './pilotsOnline';
import { createPresentation, type PresentationSubscription } from './presentation';
import { changedSlots, preferredOrStockLoadout } from './shipLoadout';
import { getSelectedShipKitId, setSelectedShipKitId } from './shipSelection';
import { equipShipTool, openShipTools, readShipToolsView } from './shipTools';
import {
  closeTownStore,
  mountTownStore,
  purchaseTownOffer,
  readTownStoreView,
  readTownTravelMap,
  requestFurnaceTravel,
  selectTownView,
  subscribeTownStore,
} from './townStore';
import type { GameCommands, GamePresentation } from './uiTypes';

export interface GameRuntime extends PresentationSubscription<GamePresentation> {
  readonly commands: GameCommands;
  dispose(): void;
}

interface GameRuntimeHosts {
  readonly canvas: HTMLCanvasElement;
  /** WebGL2 world canvas under the HUD canvas; absent, the 2D twin paints the world. */
  readonly worldCanvas?: HTMLCanvasElement;
  readonly titleCanvas: HTMLCanvasElement;
  readonly placeChrome: (geometry: PlayfieldGeometry) => void;
}

let activeRuntime: (() => void) | undefined;

/** Every new pilot arrives round the middle of the world. */
const TOWN_SQUARE = { x: 0, y: 0 } as const;
/** Town Square's whole deck, for the camera to show beside a pilot who arrives there. */
const TOWN_DECK = { ...TOWN_SQUARE, radius: TOWN_DECK_RADIUS } as const;

/** How long the HUD takes to arrive with the launch's landing (`index.css`, `body[data-launch]`). */
const HUD_ARRIVAL_MS = 1500;

/** Where play draws the local pilot, for the title launch to land on; null before it exists. */
function readLaunchArrival(): StageArrival | null {
  const ship = PlayerManager.getInstance().getLocalPlayer()?.ship;
  const view = canvasManager.localShipView();
  if (!ship || !view || window.innerWidth <= 0 || window.innerHeight <= 0) {
    return null;
  }
  return {
    x: ship.position.x,
    y: ship.position.y,
    heading: -ship.angle,
    scale: view.scale,
    anchorX: view.x / window.innerWidth,
    anchorY: view.y / window.innerHeight,
    hull: drawnHull(ship)?.scale ?? null,
  };
}

/** Import only after the shell mounts. Production managers retain one object graph. */
// ts-prune-ignore-next GameShell.svelte imports this lazily, and ts-prune cannot read Svelte.
export function createGameRuntime(hosts: GameRuntimeHosts, signal: AbortSignal): GameRuntime {
  signal.throwIfAborted();
  if (activeRuntime) {
    throw new Error('A game shell is already mounted.');
  }
  let disposed = false;
  const cleanup: (() => void)[] = [resetPlayView];
  const mapControllers = new Set<UniverseMapController>();
  const actionBindings = new Set<() => void>();
  let notifyPresentation = () => {};
  cleanup.push(() => {
    for (const map of mapControllers) {
      map.dispose();
    }
    mapControllers.clear();
    for (const stop of actionBindings) {
      stop();
    }
    actionBindings.clear();
  });
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    const closeOverlay = () => {
      const overlay = getOpenGameOverlay();
      if (overlay !== null) {
        closeGameOverlay(overlay);
      }
    };
    for (const stop of [closeOverlay, ...cleanup.reverse()]) {
      try {
        stop();
      } catch (error) {
        logger.error(
          'STATE',
          'Game runtime cleanup failed',
          boundedDiagnosticError(error, 'Unknown game runtime failure')
        );
      }
    }
    cleanup.length = 0;
    if (activeRuntime === dispose) {
      activeRuntime = undefined;
    }
  };
  activeRuntime = dispose;
  try {
    signal.addEventListener('abort', dispose, { once: true });
    cleanup.push(() => signal.removeEventListener('abort', dispose));
    cleanup.push(logger.attachForwarding());
    cleanup.push(hideFieldHints, resetCargoFullHint);
    cleanup.push(installGlobalErrorLogging());
    cleanup.push(disposeAudioRuntime, disposeMusic);
    // Opening the sound device can take most of a second: a step of its own, once the menu is up.
    const musicStart = window.setTimeout(mountMusic);
    cleanup.push(() => window.clearTimeout(musicStart));
    cleanup.push(mountMenuSounds());
    window.addEventListener('playViewOff', stopShipLoops);
    cleanup.push(() => window.removeEventListener('playViewOff', stopShipLoops));
    clientPerformance.observeServerRelease(() =>
      ConnectionManager.getInstance().getServerReleaseId()
    );
    cleanup.push(() => clientPerformance.observeServerRelease(undefined));
    cleanup.push(mountPerformanceMetrics());
    cleanup.push(mountNetworkStatus());
    // The ship cards show each hull as it is fitted, lit as the stage lights it.
    let portraits: Readonly<Partial<Record<ShipKitId, string>>> = Object.freeze({});
    const titleStage = mountTitleStage(
      hosts.titleCanvas,
      getSelectedShipKitId(),
      preferredOrStockLoadout(),
      cameraMotionAllowed(),
      {
        cards(urls) {
          portraits = Object.freeze(urls);
          notifyPresentation();
        },
        clear: () => canvasManager.buildWorld(),
      }
    );
    cleanup.push(() => titleStage.dispose());
    cleanup.push(() => canvasManager.destroy());
    canvasManager.initialize(hosts.canvas, hosts.placeChrome, hosts.worldCanvas ?? null);
    const controller = GameController.getInstance();
    cleanup.push(() => controller.detachRuntime());
    controller.attachRuntime();
    prepareTerrain(TOWN_SQUARE);
    const hud = canvasManager.getContext();
    if (hud) {
      warmHud(hud);
    }

    const fallbackName = generatePilotNickname();
    const initialName = readStoredResumeName() ?? '';
    let joining = false;
    let launchWaits = false;
    let joinError: string | null = null;
    let nameRefused = false;
    let failureNotice: string | null = null;
    let pilotsOnline: number | null = null;

    const debug = createDebugPresentation(() => notifyPresentation());
    cleanup.push(() => debug.dispose());
    const phone =
      clientPerformance.enabled &&
      new URLSearchParams(window.location.search).get('performance') === 'collect'
        ? createPhoneCollector(clientPerformance, () => notifyPresentation())
        : null;
    cleanup.push(() => phone?.dispose());
    const freezeSite = (site: FurnaceSite): FurnaceSite =>
      Object.freeze({
        id: site.id,
        name: site.name,
        position: Object.freeze({ x: site.position.x, y: site.position.y }),
      });
    const projectTravel = (): FurnaceTravelView | null => {
      const travel = readTownTravelMap();
      if (!travel.source) {
        return null;
      }
      // This list is bounded by the world's fixed civic-lot catalog.
      return Object.freeze({
        source: freezeSite(travel.source),
        destinations: Object.freeze(travel.destinations.map(freezeSite)),
        pilots: Object.freeze(
          ConnectionManager.getInstance()
            .getAllPlayers()
            // The docked pilot is the source marker, so the chart places only the crew.
            .filter(
              (pilot) =>
                pilot.type !== 'local' &&
                pilot.botRole === undefined &&
                pilot.ship.health > 0 &&
                !pilot.ship.exploding
            )
            .map((pilot) =>
              Object.freeze({
                id: pilot.id,
                name: pilot.name,
                position: Object.freeze({ ...pilot.ship.position }),
                ink: crewCallsigns.colorOf(pilot.id, pilot.color),
              })
            )
        ),
      });
    };
    const project = (): GamePresentation => {
      const townStore = isGameOverlayOpen('town-store') ? readTownStoreView() : null;
      const controls = readActionControls(PlayerManager.getInstance().getLocalPlayer());
      return Object.freeze({
        menu: Object.freeze({
          initialName,
          fallbackName,
          selectedKit: getSelectedShipKitId(),
          loadout: preferredOrStockLoadout(),
          preferences: Object.freeze({
            sound: soundIsOn(),
            music: musicIsOn(),
            haptics: hapticsPreferenceOn(),
            motion: cameraMotionAllowed(),
            motionAvailable: !systemReducesMotion(),
            hapticsAvailable: hapticsApiAvailable(),
          }),
          portraits,
          pilotsOnline,
          soundWaits: soundAwaitsTouch(),
        }),
        inPlay: isPlayViewOn(),
        launchWaits,
        crew: readCrewRescue(),
        hud: isPlayViewOn() ? readHudReadout() : null,

        joining,
        joinError,
        nameRefused,
        failureNotice,
        overlay: getOpenGameOverlay(),
        shipTools: isGameOverlayOpen('ship-tools') ? readShipToolsView() : null,
        hangar: isGameOverlayOpen('hangar') ? readHangarView() : null,
        townStore,
        townTravel: townStore?.mode === 'travel' ? projectTravel() : null,
        debug: debug.read(isPlayViewOn()),
        // A message waits for the launch to land: nothing covers the flight in.
        network: joining || launchFlying() ? null : readNetworkStatus(),
        hints: isPlayViewOn() ? readFieldHints() : Object.freeze([]),
        controls: Object.freeze({
          ...controls,
          ability: Object.freeze(controls.ability),
          contourLock: Object.freeze(controls.contourLock),
          toolCycle: Object.freeze(controls.toolCycle),
          tools: Object.freeze(controls.tools),
        }),
        phone: phone?.read() ?? null,
      });
    };
    const presentation = createPresentation(project);
    notifyPresentation = () => {
      if (!disposed) {
        presentation.transition();
      }
    };
    cleanup.push(() => presentation.dispose());
    cleanup.push(
      watchPilotsOnline(
        () => !(isPlayViewOn() || joining),
        (pilots) => {
          pilotsOnline = pilots;
          titleStage.setCrew(pilots !== null && pilots > 0);
          notifyPresentation();
        }
      )
    );
    cleanup.push(
      subscribeSoundUnlocked(notifyPresentation),
      subscribeNetworkStatus(notifyPresentation),
      subscribeFieldHints(notifyPresentation)
    );
    cleanup.push(
      subscribeGameOverlay((next, previous) => {
        playCue('ui-tick');
        soundEngine.settleScore(next !== null);
        titleStage.setCovered(next === 'hangar');
        if (previous === 'universe-map' && next !== 'universe-map') {
          for (const map of mapControllers) {
            map.dispose();
          }
          mapControllers.clear();
        }
        presentation.transition();
      })
    );
    cleanup.push(subscribeTownStore(() => presentation.transition()));
    cleanup.push(mountTownStore());
    cleanup.push(
      subscribeHangar(() => {
        // A refit is on the title's ships and cards before the hangar closes on them.
        if (!isPlayViewOn()) {
          titleStage.refit(preferredOrStockLoadout());
        }
        presentation.transition();
      })
    );
    cleanup.push(mountHangar());
    const events = new AbortController();
    cleanup.push(() => events.abort());
    window.addEventListener(
      'playViewOn',
      () => {
        presentation.transition();
      },
      { signal: events.signal }
    );
    window.addEventListener(
      'gameStart',
      () => {
        setLaunchArrival('flying');
        soundEngine.holdWorld(true);
        canvasManager.camera.arriveBeside(TOWN_DECK);
        titleStage.arrive(readLaunchArrival, {
          waits(on) {
            launchWaits = on;
            presentation.transition();
          },
          steer: (view) => canvasManager.setLaunchView(view),
          landed: (flown) => {
            const ship = PlayerManager.getInstance().getLocalPlayer()?.ship;
            ship?.showRefit(changedSlots(ship.kitId, ship.loadout));
            setLaunchArrival('landed');
            soundEngine.holdWorld(false);
            presentation.transition();
            // The HUD's arrival transition runs once; later chrome changes take their own.
            window.setTimeout(() => {
              if (document.body.dataset['launch'] === 'landed') {
                setLaunchArrival(null);
              }
            }, HUD_ARRIVAL_MS);
            landScore();
            if (flown) {
              playCue('launch-landing');
            }
          },
        });
      },
      { signal: events.signal }
    );
    window.addEventListener(
      'playViewOff',
      () => {
        const overlay = getOpenGameOverlay();
        if (overlay !== null) {
          closeGameOverlay(overlay);
        }
        setLaunchArrival(null);
        soundEngine.holdWorld(false);
        titleStage.refit(preferredOrStockLoadout());
        titleStage.resume(getSelectedShipKitId());
        presentation.transition();
      },
      { signal: events.signal }
    );
    const applyMotion = () => {
      canvasManager.camera.setMotionAllowed(cameraMotionAllowed());
      titleStage.setMotion(cameraMotionAllowed());
      presentation.transition();
    };
    // The device's own request can change while the page is open.
    window
      .matchMedia(REDUCED_MOTION_QUERY)
      .addEventListener('change', applyMotion, { signal: events.signal });
    cleanup.push(disposeTouchControls);
    initializeTouchControls({
      canvas: hosts.canvas,
      readInPlay: () => isPlayViewOn(),
      readTouchMode: shouldUseTouchControls,
      onActionState: notifyPresentation,
    });
    const openMap = () => {
      if (!disposed && isPlayViewOn()) {
        openGameOverlay('universe-map');
      }
    };
    document.addEventListener(
      'keydown',
      (event) => {
        if (
          event.code !== 'KeyM' ||
          isShortcut(event) ||
          !isPlayViewOn() ||
          (event.target instanceof Element &&
            event.target.closest('input, textarea, select, [contenteditable]'))
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) {
          return;
        }
        if (isGameOverlayOpen('universe-map')) {
          closeGameOverlay('universe-map');
        } else {
          openMap();
        }
      },
      { capture: true, signal: events.signal }
    );
    let shownLock = false;
    const eventLoop = new EventLoop(controller, {
      window,
      document,
      requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
      cancelAnimationFrame: (id) => window.cancelAnimationFrame(id),
      now: () => performance.now(),
      observeRenderer: () =>
        clientPerformance.recordRendererFrame(canvasManager.getRendererBackend()),
      present: (now) => {
        // The Contour Lock button turns with the frame that lights or drops the rail.
        const locked = PlayerManager.getInstance().getLocalPlayer()?.ship.contourLocked === true;
        if (locked !== shownLock) {
          shownLock = locked;
          presentation.transition();
        }
        presentation.sample(now);
        titleStage.playPainted();
      },
      reportFailure(error) {
        logger.error(
          'STATE',
          'game_loop_failed',
          boundedDiagnosticError(error, 'Unknown game runtime failure'),
          { observedAt: Date.now() }
        );
        failureNotice = 'An unexpected error occurred. Enter the game again to restart.';

        const overlay = getOpenGameOverlay();
        if (overlay !== null) {
          closeGameOverlay(overlay);
        }
        presentation.transition();
      },
    });
    cleanup.push(() => eventLoop.dispose());
    const commands: GameCommands = {
      crewAction(action) {
        if (!disposed) {
          sendCrewAction(action);
        }
      },
      closeTownStore() {
        if (!disposed) {
          closeTownStore();
        }
      },
      selectTownView(mode) {
        if (!disposed) {
          selectTownView(mode);
        }
      },
      purchaseTownOffer(id) {
        if (!disposed) {
          purchaseTownOffer(id);
        }
      },
      requestFurnaceTravel(id) {
        if (!disposed && isPlayViewOn()) {
          requestFurnaceTravel(id);
        }
      },
      openUniverseMap: openMap,
      closeUniverseMap() {
        if (!disposed) {
          closeGameOverlay('universe-map');
        }
      },
      mountUniverseMap(canvas, onChrome) {
        if (disposed || !isGameOverlayOpen('universe-map')) {
          return {
            center() {},
            zoomBy() {},
            keydown() {},
            setLocationPage() {},
            setOcclusions() {},
            dispose() {},
          };
        }
        const map = mountUniverseMap(canvas, onChrome);
        mapControllers.add(map);
        return {
          center: map.center,
          zoomBy: map.zoomBy,
          keydown: map.keydown,
          setLocationPage: map.setLocationPage,
          setOcclusions: map.setOcclusions,
          dispose() {
            map.dispose();
            mapControllers.delete(map);
          },
        };
      },
      mountTouchActions(elements) {
        if (disposed) {
          return () => {};
        }
        const stop = mountTouchActionControls(elements);
        const retire = () => {
          stop();
          actionBindings.delete(retire);
        };
        actionBindings.add(retire);
        return retire;
      },
      activateHint(id) {
        if (!disposed && isPlayViewOn() && getOpenGameOverlay() === null) {
          activateFieldHint(id);
        }
      },
      toggleDebugHud() {
        if (!disposed) {
          debug.toggleHud();
        }
      },
      readDiagnostics() {
        return disposed ? '' : debug.diagnostics();
      },
      captureDiagnostics() {
        const snapshot = debug.captureDiagnostics();
        if (!phone) {
          return snapshot;
        }
        const metrics = snapshot.state['metrics'];
        const performance = sanitizeDebugDiagnostics(
          { state: phone.readDiagnostics(), recentLogs: [] },
          [readStoredResumeName(), ...ConnectionManager.getInstance().guestKeySecrets()].filter(
            (value): value is string => Boolean(value)
          )
        ).state;
        snapshot.state['metrics'] = {
          ...(metrics !== null && typeof metrics === 'object' && !Array.isArray(metrics)
            ? metrics
            : {}),
          performance,
        };
        return snapshot;
      },
      startPhoneCollection(device, conditions) {
        if (!disposed) {
          void phone?.start(device, conditions);
        }
      },
      stopPhoneCollection() {
        if (!disposed) {
          phone?.stop();
        }
      },
      recoverPhoneCollection() {
        if (!disposed) {
          void phone?.recover();
        }
      },
      downloadPhoneCollection() {
        return disposed || !phone ? Promise.resolve(null) : phone.download();
      },
      openShipTools() {
        if (!disposed) {
          openShipTools(isPlayViewOn());
        }
      },
      closeShipTools() {
        if (!disposed) {
          closeGameOverlay('ship-tools');
        }
      },
      openHangar() {
        if (disposed || joining) {
          return;
        }
        // From the title or the dock: the click is the gesture that unlocks audio.
        activateAudio();
        if (isGameOverlayOpen('town-store')) {
          closeTownStore();
        }
        openHangar();
      },
      closeHangar() {
        if (!disposed) {
          closeHangar();
        }
      },
      selectHangarTab(tab) {
        if (!disposed) {
          selectHangarTab(tab);
        }
      },
      fitModule(id) {
        if (!disposed) {
          fitModule(id);
        }
      },
      equipShipTool(id) {
        const overlay = getOpenGameOverlay();
        if (disposed || (overlay !== 'ship-tools' && overlay !== 'hangar')) {
          return;
        }
        equipShipTool(id);
        // The pads name the new tool with the HUD's meter, not at their next redraw.
        notifyPresentation();
        if (overlay === 'ship-tools') {
          closeGameOverlay('ship-tools');
        }
      },
      join(name) {
        if (disposed || joining) {
          return;
        }
        // No await or import before this call: preserve the accepted user gesture.
        activateAudio();
        joining = true;
        joinError = null;
        nameRefused = false;
        failureNotice = null;
        presentation.transition();
        titleStage.launch(() => {
          playCue('launch-ignition');
          playStinger('launch');
          noteLaunch();
        });
        const pilotName = sanitizePlayerName(name.trim()) || fallbackName;
        void controller
          .startGame(pilotName, getSelectedShipKitId())
          .then(
            (outcome) => {
              // Another tab took the pilot: a banner says so, so no generic
              // error is added beside it.
              if (disposed || outcome === 'elsewhere' || controller.getIsGameRunning()) {
                return;
              }
              if (typeof outcome === 'object') {
                joinError = joinRefusedText(outcome);
                nameRefused =
                  outcome.refusal === 'name-taken' || outcome.refusal === 'name-invalid';
              } else {
                joinError = 'The game could not join the server. Please try again.';
              }
            },
            (error: unknown) => {
              if (!disposed) {
                joinError =
                  error instanceof ShipHullError
                    ? 'Your ship could not be built. Check your connection and enter again.'
                    : 'Cannot connect to the game server. Please try again.';
              }
            }
          )
          .finally(() => {
            if (!disposed) {
              joining = false;
              if (!controller.getIsGameRunning()) {
                titleStage.resetLaunch();
                cancelLaunchMusic();
              }
              presentation.transition();
            }
          });
      },
      selectShip(kit) {
        if (disposed || joining) {
          return;
        }
        activateAudio();
        const changed = getSelectedShipKitId() !== kit;
        setSelectedShipKitId(kit);
        requestOwnShip(fitOf({ kitId: kit, loadout: preferredOrStockLoadout() }));
        titleStage.select(kit);
        if (changed) {
          playCue(kit === 'scout' ? 'select-scout' : 'select-hauler');
        }
        presentation.transition();
      },
      setPreference(kind, enabled) {
        if (disposed || joining) {
          return;
        }
        if (kind === 'sound') {
          setSound(enabled);
        } else if (kind === 'music') {
          setMusic(enabled);
        } else if (kind === 'motion') {
          setMotionPreference(enabled);
          applyMotion();
        } else {
          setHaptics(enabled);
        }
        presentation.transition();
      },
    };
    return { commands, subscribe: presentation.subscribe, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

import.meta.hot?.dispose(() => activeRuntime?.());
