<script lang="ts">
  import { injectSpeedInsights } from '@vercel/speed-insights';
  import { onMount, untrack } from 'svelte';
  import { STOCK_LOADOUT } from '../../../shared/loadout';
  import type { DebugDiagnosticSnapshot, ShipKitId } from '../../../shared-types';
  import { debugIsOn } from '../../constants/user-preferences';
  import {
    createDebugReportClient,
    type DebugReportClientView,
  } from '../../diagnostics/debugReportClient';
  import type { PlayfieldGeometry } from '../../rendering/canvasSurface';
  import { hudHintsQuiet } from '../../rendering/hud/hudFx';
  import type { GameRuntime } from '../../runtime/gameRuntime';
  import { closeGameOverlay, openGameOverlay } from '../../runtime/overlayState';
  import { mountRuntime, type RuntimeMountState } from '../../runtime/runtimeMount';
  import type { GamePreference, GamePresentation } from '../../runtime/uiTypes';
  import { setRadarTip } from '../../ui/radarTip';
  import UpdateNotice from '../UpdateNotice.svelte';
  import Button from '../ui/button/button.svelte';
  import ActionControls from './ActionControls.svelte';
  import CrewControls from './CrewControls.svelte';
  import DebugPanel from './DebugPanel.svelte';
  import DebugReportForm from './DebugReportForm.svelte';
  import FieldHints from './FieldHints.svelte';
  import GameOverlay from './GameOverlay.svelte';
  import HangarScreen from './HangarScreen.svelte';
  import HudReadout from './HudReadout.svelte';
  import PhoneCollector from './PhoneCollector.svelte';
  import ShipToolsPanel from './ShipToolsPanel.svelte';
  import StartScreen from './StartScreen.svelte';
  import TownPanel from './TownPanel.svelte';
  import UniverseMap from './UniverseMap.svelte';

  let view = $state.raw<GamePresentation>({
    menu: {
      initialName: '',
      fallbackName: 'Pilot',
      selectedKit: 'scout',
      loadout: STOCK_LOADOUT,
      preferences: {
        sound: false,
        music: false,
        haptics: false,
        motion: true,
        hapticsAvailable: false,
        motionAvailable: true,
      },
      portraits: {},
      pilotsOnline: null,
      soundWaits: false,
    },
    inPlay: false,
    launchWaits: false,
    hud: null,
    joining: false,
    joinError: null,
    nameRefused: false,
    failureNotice: null,
    overlay: null,
    shipTools: null,
    hangar: null,
    townStore: null,
    townTravel: null,
    debug: null,
    network: null,
    hints: [],
    phone: null,
    controls: {
      inPlay: false,
      touchMode: false,
      braking: false,
      seenThrough: false,
      toolCycle: { count: 0, changed: false },
      tools: [],
      fitted: '',
      ability: {
        name: 'Ability',
        ready: false,
        active: false,
        cooling: false,
        unavailable: true,
        contextual: false,
        energy: 0,
        pressed: false,
        disabled: true,
      },
      contourLock: {
        name: 'Contour Lock',
        blocked: false,
        lit: false,
        active: false,
        disabled: true,
        pressed: false,
      },
    },
  });
  let startup = $state.raw<RuntimeMountState<GameRuntime>>({ kind: 'loading' });
  let reportDescription = $state('');
  let reportSnapshot = $state.raw<DebugDiagnosticSnapshot | null>(null);
  let reportView = $state.raw<DebugReportClientView>({
    state: 'idle',
    message: 'Checking saved reports…',
    submission: null,
    reportId: null,
    canSend: false,
  });
  let reports: ReturnType<typeof createDebugReportClient> | null = null;
  let openingReport = false;
  async function openReport() {
    if (startup.kind !== 'ready' || openingReport) {
      return;
    }
    const runtime = startup.runtime;
    const client = reports;
    const previousOverlay = view.overlay;
    const delivered = reportView.state === 'delivered';
    const snapshot =
      reportView.reportId === null || delivered ? runtime.commands.captureDiagnostics() : null;
    openingReport = true;
    try {
      if (delivered && (await client?.newReport()) === true) {
        reportDescription = '';
      }
      if (
        reports !== client ||
        startup.kind !== 'ready' ||
        startup.runtime !== runtime ||
        view.overlay !== previousOverlay
      ) {
        return;
      }
      if (reportView.reportId === null) {
        reportSnapshot = snapshot;
      }
      openGameOverlay('debug-report');
    } finally {
      openingReport = false;
    }
  }
  async function startNewReport() {
    if (startup.kind !== 'ready') {
      return false;
    }
    const client = reports;
    const snapshot = startup.runtime.commands.captureDiagnostics();
    if ((await client?.newReport()) !== true || reports !== client) {
      return false;
    }
    reportDescription = '';
    reportSnapshot = snapshot;
    return true;
  }
  let playerName = $state('');
  let playerNameInitialized = false;
  let touchControls = $state(false);
  let radarHintVisible = $state(false);
  let radarHintRetired = false;
  /** Hold a finger on the phone radar this long, without sliding off, to open the map. */
  const RADAR_HOLD_MS = 500;
  const RADAR_HOLD_SLOP_PX = 12;
  let radarPress: {
    id: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  /**
   * Whether a pointer is on the radar now (a mouse over it, or a finger while it is down) or the
   * keyboard has walked to it. The dial lights and says what it opens for just that long.
   */
  let radarLit = $state(false);
  /** The finger on the radar has just opened the map by holding, and is still down. */
  let radarHeld = false;
  function leaveRadar(): void {
    cancelRadarPress();
    radarLit = false;
  }
  /**
   * A click or a tap leaves the page's focus on the dial, which would keep it lit for the rest of the
   * flight, and the fire key would press it. It goes back to the playfield; the keyboard's own stays.
   */
  function releaseRadar(event: PointerEvent): void {
    cancelRadarPress();
    if (event.pointerType === 'touch') {
      radarLit = false;
    }
    canvas.focus({ preventScroll: true });
  }
  function openMapFromRadar(): void {
    radarLit = false;
    radarHintRetired = true;
    radarHintVisible = false;
    if (startup.kind === 'ready') {
      startup.runtime.commands.openUniverseMap();
    }
  }
  function cancelRadarPress(): void {
    if (radarPress) {
      clearTimeout(radarPress.timer);
      radarPress = null;
    }
  }
  function pressRadar(event: PointerEvent): void {
    radarLit = true;
    if (!touchControls || event.pointerType !== 'touch') {
      return;
    }
    cancelRadarPress();
    radarHeld = false;
    const id = event.pointerId;
    radarPress = {
      id,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        if (radarPress?.id === id && view.inPlay) {
          radarPress = null;
          radarHeld = true;
          openMapFromRadar();
        }
      }, RADAR_HOLD_MS),
    };
  }
  /** Lifting the finger that opened the map must not click whatever the map has put under it. */
  function liftFromRadar(event: TouchEvent): void {
    if (radarHeld && event.cancelable) {
      event.preventDefault();
    }
    radarHeld = false;
  }
  // Leaving play, or unmounting the shell, drops a hold in progress. The derived value changes
  // only when play starts or ends, so ordinary view updates leave a hold alone.
  const radarInPlay = $derived(view.inPlay);
  /**
   * Enter Universe's panels peel away (`StartScreen.svelte`), and say so when they are gone: a join
   * answered sooner keeps the menu up, inert, until then, however long the page stalls on the way
   * into play. Without motion nothing leaves, so play simply replaces the menu.
   */
  let menuLeaving = $state(false);
  const menuUp = $derived(menuLeaving || view.launchWaits);
  const joining = $derived(view.joining);
  $effect(() => {
    const { motion, motionAvailable } = untrack(() => view.menu.preferences);
    if (joining && motion && motionAvailable) {
      menuLeaving = true;
    }
  });
  $effect(() => {
    if (!radarInPlay) {
      cancelRadarPress();
    }
    return cancelRadarPress;
  });
  function moveRadarPress(event: PointerEvent): void {
    if (
      radarPress?.id === event.pointerId &&
      Math.hypot(event.clientX - radarPress.x, event.clientY - radarPress.y) > RADAR_HOLD_SLOP_PX
    ) {
      cancelRadarPress();
    }
  }
  /**
   * Pilots see a brief reminder that the radar opens the map (a click on desktop, a press and hold
   * on a phone): once per flight, in free flight only (never while they tow, mine, are hurt or are paid), and never again once they have used it.
   */
  const RADAR_HINT = { firstMs: 20_000, everyMs: 240_000, times: 1 } as const;
  /** A phone's reminder stands on a small screen, over more of the sky, so it goes sooner. */
  const RADAR_HINT_SHOW_MS = { desktop: 5_000, phone: 3_000 } as const;
  /** A reminder due while the pilot is busy waits this long and tries again. */
  const RADAR_HINT_DEFER_MS = 3_000;
  /** How often a reminder on screen checks that the pilot is still free to read it. */
  const RADAR_HINT_WATCH_MS = 100;
  // Keyed to the derived value, so the steady stream of view updates in flight cannot restart
  // the countdown before the first reminder.
  $effect(() => {
    if (!radarInPlay) {
      radarHintVisible = false;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A fixed number of chances, shown or skipped behind an open overlay, so the reminder ends.
    let chances: number = RADAR_HINT.times;
    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        chances -= 1;
        const next = () => {
          if (chances > 0) {
            schedule(RADAR_HINT.everyMs);
          }
        };
        if (radarHintRetired) {
          return;
        }
        if (untrack(() => view.overlay) !== null) {
          next();
          return;
        }
        if (hudHintsQuiet()) {
          chances += 1;
          schedule(RADAR_HINT_DEFER_MS);
          return;
        }
        radarHintVisible = true;
        // Up only while they stay free to read it: a hit, a tow or a rock takes the screen back.
        const hideAt = performance.now() + RADAR_HINT_SHOW_MS[touchControls ? 'phone' : 'desktop'];
        const watch = () => {
          if (performance.now() < hideAt && !hudHintsQuiet()) {
            timer = setTimeout(watch, RADAR_HINT_WATCH_MS);
            return;
          }
          radarHintVisible = false;
          next();
        };
        timer = setTimeout(watch, RADAR_HINT_WATCH_MS);
      }, delay);
    };
    schedule(RADAR_HINT.firstMs);
    return () => {
      clearTimeout(timer);
      radarHintVisible = false;
    };
  });
  const radarTipShown = $derived(radarHintVisible && view.overlay === null);
  $effect(() => {
    setRadarTip(radarTipShown);
    return () => setRadarTip(false);
  });
  let returnToFlight = false;
  let canvas: HTMLCanvasElement;
  let worldCanvas: HTMLCanvasElement;
  let titleCanvas: HTMLCanvasElement;
  let wrapper: HTMLElement;
  let gameArea: HTMLDivElement;
  let retry = () => {};

  function join(name: string) {
    if (startup.kind === 'ready') {
      startup.runtime.commands.join(name);
    }
  }
  function selectShip(kit: ShipKitId) {
    if (startup.kind === 'ready') {
      startup.runtime.commands.selectShip(kit);
    }
  }
  function setPreference(kind: GamePreference, enabled: boolean) {
    if (startup.kind === 'ready') {
      startup.runtime.commands.setPreference(kind, enabled);
    }
  }
  function openHangar() {
    if (startup.kind === 'ready') {
      startup.runtime.commands.openHangar();
    }
  }
  function closeShipTools() {
    if (startup.kind === 'ready') {
      startup.runtime.commands.closeShipTools();
    }
  }
  function closeTownStore(returning = false) {
    returnToFlight = returning;
    if (startup.kind === 'ready') {
      startup.runtime.commands.closeTownStore();
    }
  }

  onMount(() => {
    injectSpeedInsights({ framework: 'svelte', route: window.location.pathname });
    let live = true;
    if (debugIsOn()) {
      reports = createDebugReportClient((next) => {
        reportView = next;
      });
      void reports.restore();
    }
    let unsubscribe: (() => void) | undefined;
    const wasInPlay = document.body.classList.contains('in-play');
    const wasTouchPlay = document.body.classList.contains('touch-play');
    const wasOverlayOpen = document.body.classList.contains('game-overlay-open');
    const syncBody = () => {
      document.body.classList.toggle('in-play', view.inPlay);
      document.body.classList.toggle('touch-play', view.inPlay && touchControls);
      document.body.classList.toggle('game-overlay-open', view.overlay !== null);
    };
    syncBody();
    const lifetime = mountRuntime<GameRuntime>(
      async (signal) => {
        const { createGameRuntime } = await import('../../runtime/gameRuntime');
        signal.throwIfAborted();
        return createGameRuntime(
          {
            canvas,
            worldCanvas,
            titleCanvas,
            placeChrome(geometry: PlayfieldGeometry) {
              if (!live) {
                return;
              }
              touchControls = geometry.touchControls;
              gameArea.style.width = `${geometry.width}px`;
              gameArea.style.height = `${geometry.height}px`;
              wrapper.style.setProperty('--mobile-controls-top', `${geometry.mobileControlsTop}px`);
              wrapper.style.setProperty('--notice-x', `${geometry.noticeX}px`);
              wrapper.style.setProperty('--notice-y', `${geometry.noticeY}px`);
              wrapper.style.setProperty('--hud-scale', `${geometry.hudScale}`);
              wrapper.style.setProperty('--radar-tip-y', `${geometry.tipY}px`);
              wrapper.style.setProperty('--map-toggle-x', `${geometry.mapX}px`);
              wrapper.style.setProperty('--radar-y', `${geometry.radarY}px`);
              wrapper.style.setProperty('--radar-size', `${geometry.radarSize}px`);
              wrapper.style.setProperty('--collector-left', `${geometry.collectorLeft}px`);
              wrapper.style.setProperty('--collector-room', `${geometry.collectorRoom}px`);
              syncBody();
            },
          },
          signal
        );
      },
      (state) => {
        if (!live) {
          return;
        }
        startup = state;
        if (state.kind === 'ready') {
          unsubscribe = state.runtime.subscribe((next) => {
            if (!live) {
              return;
            }
            if (next.overlay !== null && next.overlay !== view.overlay) {
              returnToFlight = false;
            }
            view = next;
            if (!playerNameInitialized) {
              playerName = next.menu.initialName;
              playerNameInitialized = true;
            }
            syncBody();
          });
        }
      }
    );
    retry = lifetime.retry;
    return () => {
      live = false;
      reports?.dispose();
      reports = null;
      unsubscribe?.();
      lifetime.dispose();
      document.body.classList.toggle('in-play', wasInPlay);
      document.body.classList.toggle('touch-play', wasTouchPlay);
      document.body.classList.toggle('game-overlay-open', wasOverlayOpen);
    };
  });
</script>

<UpdateNotice activeGame={view.inPlay || view.joining} />

{#snippet networkNotice()}
  {#if view.network}<div
      id="network-status-banner"
      role="alert"
      class={['network-banner hud-slab', { 'is-in-play': view.inPlay }]}
    >
      <span>{view.network.message}</span>
      {#if view.network.action === 'play-here'}<Button
          id="play-here"
          type="button"
          size="sm"
          disabled={startup.kind !== 'ready' || view.joining}
          onclick={() => join(playerName)}
        >
          Play here
        </Button>{/if}
    </div>{/if}
{/snippet}

<div id="safe-area-probe" aria-hidden="true"></div>
<canvas id="title-stage" bind:this={titleCanvas} aria-hidden="true"></canvas>
<main id="gameWrapper" bind:this={wrapper}>
  <div id="start-screen" hidden={view.inPlay && !menuUp} inert={view.inPlay}>
    <StartScreen
      view={view.menu}
      bind:playerName={
        () => playerName,
        (name) => {
          playerName = name;
          playerNameInitialized = true;
        }
      }
      ready={startup.kind === 'ready'}
      leaving={joining || menuUp}
      onleft={() => {
        menuLeaving = false;
      }}
      initializationError={startup.kind === 'error' ? startup.message : null}
      joinError={view.joinError ?? view.failureNotice}
      nameRefused={view.nameRefused}
      onjoin={join}
      onretry={() => retry()}
      onselectship={selectShip}
      onpreference={setPreference}
      onhangar={openHangar}
      notice={view.inPlay ? null : networkNotice}
    >
      {#if view.debug && startup.kind === 'ready'}
        <DebugPanel
          view={view.debug}
          inPlay={false}
          ontoggle={startup.runtime.commands.toggleDebugHud}
          diagnostics={startup.runtime.commands.readDiagnostics}
          onreport={openReport}
        />
      {/if}
    </StartScreen>
  </div>
  <div id="gameArea" bind:this={gameArea} hidden={!view.inPlay}>
    <canvas id="worldCanvas" bind:this={worldCanvas} aria-hidden="true"></canvas>
    <canvas id="gameCanvas" bind:this={canvas} tabindex="-1" aria-label="GeoRoids playfield"
    ></canvas>
    {#if startup.kind === 'ready'}
      {#if view.inPlay && view.hud}<HudReadout view={view.hud} />{/if}
      {#if view.inPlay && view.overlay === null && view.crew?.active}
        <CrewControls view={view.crew} act={startup.runtime.commands.crewAction} />
      {/if}
      <ActionControls
        view={view.controls}
        mountActions={startup.runtime.commands.mountTouchActions}
        ontools={startup.runtime.commands.openShipTools}
        onhangar={openHangar}
      />
      <!-- The radar itself opens the universe map: a click on desktop, a press and hold on a phone. -->
      <button
        id="universe-map-toggle"
        type="button"
        class={['radar-map-toggle', { 'is-touch': touchControls, 'is-lit': radarLit }]}
        aria-label={touchControls
          ? 'Open universe map: press and hold the radar'
          : 'Open universe map, M'}
        aria-keyshortcuts={touchControls ? undefined : 'M'}
        aria-expanded={view.overlay === 'universe-map'}
        onpointerdown={pressRadar}
        onpointerenter={(event) => {
          radarLit = event.pointerType !== 'touch';
        }}
        onpointermove={moveRadarPress}
        onpointerup={releaseRadar}
        ontouchend={liftFromRadar}
        onpointercancel={leaveRadar}
        onpointerleave={leaveRadar}
        onfocus={(event) => {
          radarLit ||= event.currentTarget.matches(':focus-visible');
        }}
        onblur={() => {
          radarLit = false;
        }}
        oncontextmenu={(event) => event.preventDefault()}
        onclick={(event) => {
          // A touch opens the map only by holding; keyboard and assistive clicks always open it.
          if (!touchControls || event.detail === 0) {
            openMapFromRadar();
          }
        }}
      >
        {#if radarLit}<span class="radar-map-label hud-slab">Open map</span>{/if}
      </button>
      <!-- The hint draws above the performance collector, so it steps aside for any overlay. -->
      <p class={['radar-map-hint hud-slab', { 'is-visible': radarTipShown }]} aria-hidden="true">
        {touchControls
          ? 'Press and hold the radar to open the map'
          : 'Click the radar to open the map'}
      </p>
      {#if view.debug}<DebugPanel
          view={view.debug}
          inPlay={true}
          ontoggle={startup.runtime.commands.toggleDebugHud}
          diagnostics={startup.runtime.commands.readDiagnostics}
          onreport={openReport}
        />{/if}
    {/if}
  </div>
  <GameOverlay
    open={view.overlay === 'ship-tools'}
    title="Ship tools"
    description="Choose the tool your ability uses."
    onclose={closeShipTools}
    fallbackFocusTarget={() => (view.inPlay ? canvas : null)}
    restoreFocus={view.overlay === null && view.inPlay}
  >
    {#if view.overlay === 'ship-tools' && view.shipTools && startup.kind === 'ready'}
      <ShipToolsPanel view={view.shipTools} onselect={startup.runtime.commands.equipShipTool} />
    {/if}
  </GameOverlay>
  <GameOverlay
    open={view.overlay === 'town-store'}
    title={view.townStore?.title ?? 'Town Square'}
    description="Shop at Town Square or travel between lit furnaces."
    onclose={() => closeTownStore()}
    closeFocusTarget={() => (returnToFlight ? canvas : null)}
    fallbackFocusTarget={() => (view.inPlay ? canvas : null)}
    restoreFocus={view.overlay === null && view.inPlay}
  >
    {#if view.overlay === 'town-store' && view.townStore && startup.kind === 'ready'}
      <TownPanel
        view={view.townStore}
        onmode={startup.runtime.commands.selectTownView}
        onpurchase={startup.runtime.commands.purchaseTownOffer}
        travel={view.townTravel}
        ontravel={startup.runtime.commands.requestFurnaceTravel}
        onclose={() => closeTownStore(true)}
        onhangar={openHangar}
      />
    {/if}
  </GameOverlay>
  <GameOverlay
    open={view.overlay === 'debug-report'}
    title="Report a problem"
    description="Send your description and captured diagnostics to the GeoRoids project team."
    onclose={() => closeGameOverlay('debug-report')}
    fallbackFocusTarget={() => (view.inPlay ? canvas : null)}
    restoreFocus={view.overlay === null}
  >
    <DebugReportForm
      bind:description={reportDescription}
      snapshot={reportSnapshot}
      view={reportView}
      onsend={(description, diagnostics) => {
        void reports?.send(description, diagnostics);
      }}
      onretry={() => {
        void reports?.retry();
      }}
      onnew={startNewReport}
      onclose={() => closeGameOverlay('debug-report')}
    />
  </GameOverlay>
  {#if startup.kind === 'ready'}
    <UniverseMap
      open={view.overlay === 'universe-map'}
      touch={touchControls}
      mountMap={startup.runtime.commands.mountUniverseMap}
      onclose={startup.runtime.commands.closeUniverseMap}
      fallbackFocusTarget={() => (view.inPlay ? canvas : null)}
      restoreFocus={view.overlay === null && view.inPlay}
    />
    <HangarScreen
      open={view.overlay === 'hangar'}
      view={view.hangar}
      touch={touchControls}
      onclose={startup.runtime.commands.closeHangar}
      ontab={startup.runtime.commands.selectHangarTab}
      onfit={startup.runtime.commands.fitModule}
      onequip={startup.runtime.commands.equipShipTool}
      onselectship={selectShip}
      fallbackFocusTarget={() => (view.inPlay ? canvas : null)}
      restoreFocus={view.overlay === null}
    />
    <FieldHints
      hints={view.hints}
      touch={touchControls}
      onactivate={startup.runtime.commands.activateHint}
    />
    {#if view.phone}<div hidden={view.overlay !== null}>
        <PhoneCollector
          view={view.phone}
          inPlay={view.inPlay}
          onstart={startup.runtime.commands.startPhoneCollection}
          onstop={startup.runtime.commands.stopPhoneCollection}
          onrecover={startup.runtime.commands.recoverPhoneCollection}
          ondownload={startup.runtime.commands.downloadPhoneCollection}
        />
      </div>{/if}
  {/if}
  {#if view.inPlay}{@render networkNotice()}{/if}
</main>

<style>
  main {
    --mobile-diagnostic-max-height: calc(
      (
          100dvh - var(--mobile-controls-top, 80px) - 56px -
            max(100px, calc(env(safe-area-inset-bottom) + 88px)) - 12px
        ) /
        2
    );
  }
  .radar-map-toggle {
    position: fixed;
    z-index: 24;
    left: var(--map-toggle-x);
    top: var(--radar-y);
    width: var(--radar-size);
    height: var(--radar-size);
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    outline: none;
    cursor: pointer;
    transition:
      box-shadow 160ms ease,
      background-color 160ms ease;
  }
  .radar-map-toggle.is-touch {
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
  }
  /* Lit in crew teal while a pointer is on it, never by `:hover`, which a phone keeps after a touch.
     Two flat rings: a blurred one would hold play while the browser builds its shader. */
  .radar-map-toggle.is-lit {
    background: rgb(94 234 212 / 7%);
    box-shadow:
      0 0 0 2px rgb(94 234 212 / 80%),
      0 0 0 5px rgb(94 234 212 / 22%);
  }
  .radar-map-label {
    --hud-cut: 6px;
    position: absolute;
    left: 50%;
    bottom: calc(var(--hud-scale, 1) * 10px);
    transform: translateX(-50%);
    padding: calc(var(--hud-scale, 1) * 2px) calc(var(--hud-scale, 1) * 8px);
    color: var(--foreground);
    font: 600 calc(var(--hud-scale, 1) * 12px) var(--font-display);
    white-space: nowrap;
    pointer-events: none;
  }
  .radar-map-hint {
    --hud-cut: 7px;
    position: fixed;
    /* Above the in-play performance collector (10000), which a phone's hint would otherwise
       run under to its left. */
    z-index: 10001;
    left: calc(var(--map-toggle-x) + var(--radar-size));
    top: var(--radar-tip-y);
    transform: translate(-100%, 6px);
    margin: 0;
    padding: 6px 12px;
    color: var(--foreground);
    font: 600 13px var(--font-display);
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition:
      opacity 300ms ease,
      transform 300ms ease;
  }
  .radar-map-hint.is-visible {
    opacity: 1;
    transform: translate(-100%, 0);
  }
  @media (prefers-reduced-motion: reduce) {
    .radar-map-hint {
      transition: none;
    }
  }
  /* On the title it heads the stage, beside the logo or, on a phone, under it. */
  .network-banner {
    z-index: 2;
    grid-area: stage;
    place-self: start center;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 4px 12px;
    max-width: min(32rem, 100%);
    padding: 10px 20px;
    --hud-rim: rgb(251 191 36 / 90%);
    color: #fde68a;
    font-family: var(--font-display);
    font-size: 14px;
    font-weight: 700;
  }
  /* In flight it stands under the place of the HUD's own passing notices. */
  .network-banner.is-in-play {
    position: fixed;
    z-index: 100;
    left: var(--notice-x, 50%);
    top: var(--notice-y, 132px);
    width: max-content;
    max-width: min(32rem, 90vw);
    transform: translateX(-50%);
  }
</style>
