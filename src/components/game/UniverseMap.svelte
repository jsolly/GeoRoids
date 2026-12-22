<script lang="ts">
  import ListIcon from '@lucide/svelte/icons/list';
  import LocateIcon from '@lucide/svelte/icons/locate-fixed';
  import MinusIcon from '@lucide/svelte/icons/minus';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import XIcon from '@lucide/svelte/icons/x';
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { focusReturnTarget, isExternalFocusTarget } from '../../ui/focusReturn';
  import {
    paintMapLegend,
    UNIVERSE_MAP_ZOOM,
    type UniverseMapChrome,
    type UniverseMapController,
  } from '../../ui/universeMap';
  import { MAP_LEGEND_KINDS } from '../../ui/universeMapPainter';
  import Button from '../ui/button/button.svelte';
  import Dialog from '../ui/dialog/dialog.svelte';
  import DialogContent from '../ui/dialog/dialog-content.svelte';
  import DialogDescription from '../ui/dialog/dialog-description.svelte';
  import DialogTitle from '../ui/dialog/dialog-title.svelte';

  const UNIVERSE_MAP_IDS = {
    dialog: 'universe-map-dialog',
    canvas: 'universe-map-canvas',
    close: 'universe-map-close',
    center: 'universe-map-center',
    locations: 'universe-map-locations',
  } as const;
  const UNIVERSE_MAP_LOCATE_LABEL = 'Center on you';

  let {
    open,
    touch,
    mountMap,
    onclose,
    closeFocusTarget,
    fallbackFocusTarget,
    restoreFocus = true,
  }: {
    open: boolean;
    touch: boolean;
    mountMap: (
      canvas: HTMLCanvasElement,
      onChrome: (chrome: UniverseMapChrome) => void
    ) => UniverseMapController;
    onclose: () => void;
    closeFocusTarget?: () => HTMLElement | null;
    fallbackFocusTarget?: () => HTMLElement | null;
    restoreFocus?: boolean;
  } = $props();

  let chrome = $state.raw<UniverseMapChrome | null>(null);
  let controller: UniverseMapController | undefined;
  let opener: HTMLElement | null = null;
  let closeButton = $state<HTMLButtonElement | null>(null);
  let stage: HTMLDivElement | null = null;
  let header: HTMLDivElement | null = null;
  let legend: HTMLDivElement | null = null;
  let tools: HTMLDivElement | null = null;
  let showLocations = $state(false);

  function openFocus(event: Event) {
    event.preventDefault();
    const active = document.activeElement;
    opener = active instanceof HTMLElement && isExternalFocusTarget(active) ? active : null;
    closeButton?.focus({ preventScroll: true });
  }

  function closeFocus(event: Event) {
    event.preventDefault();
    if (open || restoreFocus !== true) {
      return;
    }
    const target = focusReturnTarget(closeFocusTarget?.(), opener, fallbackFocusTarget?.());
    if (target) {
      target.focus({ preventScroll: true });
    }
  }

  function measureOcclusions() {
    if (!stage || !controller) {
      return;
    }
    const origin = stage.getBoundingClientRect();
    controller.setOcclusions(
      [header, legend, closeButton, tools].flatMap((element) => {
        if (!element) {
          return [];
        }
        const bounds = element.getBoundingClientRect();
        return [
          {
            x: bounds.left - origin.left,
            y: bounds.top - origin.top,
            width: bounds.width,
            height: bounds.height,
          },
        ];
      })
    );
  }

  const attachCanvas: Attachment<HTMLCanvasElement> = (canvas) => {
    let live = true;
    const mounted = mountMap(canvas, (next) => {
      if (!live) {
        return;
      }
      chrome = next;
      void tick().then(() => {
        if (live) {
          measureOcclusions();
        }
      });
    });
    controller = mounted;
    const observer = new ResizeObserver(measureOcclusions);
    if (legend) {
      observer.observe(legend);
    }
    return () => {
      live = false;
      observer.disconnect();
      mounted.dispose();
      if (controller === mounted) {
        controller = undefined;
      }
    };
  };

  function keydown(event: KeyboardEvent) {
    if (!open || event.defaultPrevented || event.code === 'Escape' || event.code === 'KeyM') {
      return;
    }
    controller?.keydown(event);
  }
</script>

<svelte:document onkeydown={keydown} />

<Dialog
  bind:open={
    () => open,
    (next) => {
      if (!next && open) onclose();
    }
  }
>
  <DialogContent
    id={UNIVERSE_MAP_IDS.dialog}
    showCloseButton={false}
    onOpenAutoFocus={openFocus}
    onCloseAutoFocus={closeFocus}
    class={`universe-map-dialog !fixed !inset-0 !left-0 !top-0 !m-0 !h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 !gap-0 !rounded-none !p-0 ${touch ? 'universe-map-touch' : ''}`}
  >
    <div class="universe-map-stage" bind:this={stage}>
      <DialogTitle id="universe-map-title" class="sr-only">Universe map</DialogTitle>
      <DialogDescription class="sr-only">
        Your nearby discoveries.{#if !touch}{' '}Press Esc to close.{/if}
      </DialogDescription>
      <Button
        id={UNIVERSE_MAP_IDS.close}
        bind:ref={closeButton}
        class="map-slab universe-map-close"
        aria-keyshortcuts={touch ? undefined : 'Escape'}
        onclick={onclose}
      >
        <XIcon aria-hidden="true" />Close{#if !touch}<kbd aria-hidden="true">Esc</kbd>{/if}
      </Button>
      <p id="universe-map-navigation" class="sr-only">
        {touch
          ? 'Drag to pan and pinch to zoom. Use Center on you to return to your ship.'
          : 'Arrow keys pan, plus and minus zoom, and Home centers on your ship.'}
      </p>
      <p id="universe-map-sync-status" class="sr-only" role="status" aria-atomic="true">
        {(chrome?.atlasSyncing ?? true)
          ? 'Chart syncing. Revealed locations may be incomplete.'
          : 'Chart synced. Revealed locations are up to date.'}
      </p>
      <canvas
        id={UNIVERSE_MAP_IDS.canvas}
        tabindex="0"
        aria-label="Shared universe map"
        aria-describedby="universe-map-navigation"
        aria-details={UNIVERSE_MAP_IDS.locations}
        {@attach attachCanvas}
      ></canvas>
      <div class="map-slab universe-map-header" bind:this={header} aria-hidden="true">
        <span class="map-north"><i></i>N</span>
        <span class="map-title">
          <strong>Universe map</strong>
          <small>{(chrome?.atlasSyncing ?? true) ? 'Chart syncing' : chrome?.span}</small>
        </span>
      </div>
      <div class="map-slab universe-map-tools" bind:this={tools}>
        <Button
          variant="ghost"
          aria-label="Zoom in"
          onclick={() => controller?.zoomBy(UNIVERSE_MAP_ZOOM.step)}
        >
          <PlusIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          aria-label="Zoom out"
          onclick={() => controller?.zoomBy(1 / UNIVERSE_MAP_ZOOM.step)}
        >
          <MinusIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          aria-label="Locations"
          title="Locations"
          aria-expanded={showLocations}
          aria-controls={UNIVERSE_MAP_IDS.locations}
          onclick={() => {
            showLocations = !showLocations;
          }}
        >
          <ListIcon aria-hidden="true" />
        </Button>
        <Button
          id={UNIVERSE_MAP_IDS.center}
          variant="ghost"
          aria-label={UNIVERSE_MAP_LOCATE_LABEL}
          title={UNIVERSE_MAP_LOCATE_LABEL}
          aria-keyshortcuts={touch ? undefined : 'Home'}
          aria-pressed={chrome?.centered ?? true}
          onclick={() => controller?.center()}
        >
          <LocateIcon aria-hidden="true" />
        </Button>
      </div>
      <div class="map-slab universe-map-legend" bind:this={legend}>
        {#each MAP_LEGEND_KINDS as kind (kind)}
          <span>
            <canvas
              class="map-key"
              width="40"
              height="40"
              aria-hidden="true"
              {@attach (canvas) => paintMapLegend(canvas, kind)}
            ></canvas>{kind}
          </span>
        {/each}
      </div>
    </div>
    <section
      class={showLocations ? 'map-slab map-location-panel' : 'sr-only'}
      aria-label="Revealed landmarks and crew coordinates"
      onfocusin={() => {
        showLocations = true;
      }}
    >
      <ul id={UNIVERSE_MAP_IDS.locations}>
        {#each chrome?.locations ?? [] as location, index (`${chrome?.locationPage}:${index}:${location}`)}<li>
            {location}
          </li>{/each}
      </ul>
      <nav aria-label="Location pages">
        <Button
          variant="outline"
          disabled={!chrome || chrome.locationPage === 0}
          onclick={() => controller?.setLocationPage((chrome?.locationPage ?? 0) - 1)}
        >
          Previous locations
        </Button>
        <span role="status">
          Page {(chrome?.locationPage ?? 0) + 1} of {chrome?.locationPages ?? 1} · {chrome?.locationCount ??
            0} locations
        </span>
        <Button
          variant="outline"
          disabled={!chrome || chrome.locationPage + 1 >= chrome.locationPages}
          onclick={() => controller?.setLocationPage((chrome?.locationPage ?? 0) + 1)}
        >
          Next locations
        </Button>
      </nav>
    </section>
  </DialogContent>
</Dialog>

<style>
  :global(.universe-map-dialog) {
    display: flex;
    flex-direction: column;
    background: #04070f;
  }
  .universe-map-stage {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  canvas {
    touch-action: none;
  }
  #universe-map-canvas {
    width: 100%;
    height: 100%;
    display: block;
  }
  #universe-map-canvas:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  /*
   * Every control over the chart is one of the HUD's lit slabs (src/rendering/hud/hudStyle.ts):
   * navy glass, cut corners, a pale bevel on the lit edges and a crew-teal rim on the others.
   */
  :global(.universe-map-dialog .map-slab) {
    --map-edge: max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px));
    --hud-cut: 10px;
    position: absolute;
    z-index: 2;
    border: 0;
    border-radius: 0;
    clip-path: polygon(
      var(--hud-cut) 0,
      100% 0,
      100% calc(100% - var(--hud-cut)),
      calc(100% - var(--hud-cut)) 100%,
      0 100%,
      0 var(--hud-cut)
    );
    background:
      linear-gradient(180deg, rgb(203 213 225 / 12%), rgb(203 213 225 / 0%) 55%),
      linear-gradient(160deg, rgb(23 36 58 / 94%), rgb(6 10 22 / 94%));
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 24%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 60%);
    color: #e2e8f0;
    font-family: var(--font-sans, system-ui, sans-serif);
  }
  :global(.universe-map-dialog .universe-map-close) {
    top: max(16px, env(safe-area-inset-top, 0px));
    right: var(--map-edge);
    height: 48px;
    padding: 0 16px;
    font-size: 14px;
    font-weight: 700;
  }
  :global(.universe-map-dialog .universe-map-close:hover) {
    color: #5eead4;
  }
  :global(.universe-map-close kbd) {
    margin-left: 6px;
    padding: 1px 6px;
    border: 1px solid rgb(148 163 184 / 40%);
    border-radius: 4px;
    font-family: inherit;
    font-size: 11px;
  }
  .universe-map-header {
    top: max(16px, env(safe-area-inset-top, 0px));
    left: var(--map-edge);
    display: flex;
    align-items: center;
    gap: 12px;
    height: 48px;
    padding: 0 18px 0 14px;
  }
  .map-north {
    display: grid;
    justify-items: center;
    color: #5eead4;
    font-size: 12px;
    font-weight: 800;
    line-height: 1.1;
  }
  .map-north i {
    width: 12px;
    height: 11px;
    background: currentColor;
    clip-path: polygon(50% 0, 100% 100%, 50% 74%, 0 100%);
  }
  .map-title {
    display: grid;
    line-height: 1.25;
  }
  .map-title strong {
    font-size: 14px;
    font-weight: 700;
  }
  .map-title small {
    color: #b6c4d6;
    font-size: 12px;
  }
  .universe-map-tools {
    right: var(--map-edge);
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-direction: column;
    padding: 4px;
  }
  .universe-map-tools :global(button) {
    width: 44px;
    height: 44px;
    color: #e2e8f0;
  }
  .universe-map-tools :global(svg) {
    width: 20px;
    height: 20px;
  }
  .universe-map-tools :global(button[aria-pressed='true']),
  .universe-map-tools :global(button[aria-expanded='true']) {
    color: #5eead4;
  }
  .universe-map-legend {
    left: var(--map-edge);
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    max-width: calc(100% - 2 * var(--map-edge) - 64px);
    padding: 10px 16px;
    font-size: 13px;
    font-weight: 600;
  }
  .universe-map-legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .map-key {
    width: 20px;
    height: 20px;
  }
  :global(.universe-map-touch) .universe-map-legend {
    display: grid;
    grid-template-columns: repeat(3, auto);
    gap: 4px 12px;
    padding: 8px 12px;
    font-size: 12px;
  }
  :global(.universe-map-dialog .map-location-panel) {
    left: var(--map-edge);
    bottom: 84px;
    max-height: 60dvh;
    max-width: min(420px, calc(100vw - 104px));
    overflow: auto;
    padding: 14px 16px;
    font-size: 13px;
  }
  .map-location-panel nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    margin-top: 0.5rem;
  }
  .map-location-panel li {
    margin-bottom: 0.35rem;
  }
</style>
