<script lang="ts">
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { focusReturnTarget, isExternalFocusTarget } from '../../ui/focusReturn';
  import {
    MAP_LEGEND_KINDS,
    paintMapLegend,
    UNIVERSE_MAP_ZOOM,
    type UniverseMapChrome,
    type UniverseMapController,
  } from '../../ui/universeMap';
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
  let compass: HTMLDivElement | null = null;
  let legend: HTMLDivElement | null = null;
  let locate = $state<HTMLButtonElement | null>(null);
  let tools: HTMLDivElement | null = null;
  let showLocations = $state(false);
  const frame = $derived(chrome?.frame ?? { x: 0, y: 0, size: 180 });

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
      [compass, legend, locate, tools].flatMap((element) => {
        if (!element) {
          return [];
        }
        const bounds = element.getBoundingClientRect();
        return [
          {
            left: bounds.left - origin.left,
            right: bounds.right - origin.left,
            top: bounds.top - origin.top,
            bottom: bounds.bottom - origin.top,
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
      <DialogDescription class="sr-only"
        >Your nearby discoveries.{#if !touch}{' '}Press Esc to close.{/if}</DialogDescription
      >
      <Button
        id={UNIVERSE_MAP_IDS.close}
        bind:ref={closeButton}
        class="universe-map-close"
        aria-keyshortcuts={touch ? undefined : 'Escape'}
        onclick={onclose}
        >Close{#if !touch}{' '}<kbd aria-hidden="true">Esc</kbd>{/if}</Button
      >
      <p id="universe-map-navigation" class="sr-only">
        {touch
          ? 'Drag to pan and pinch to zoom. Use Center on you to return to your ship.'
          : 'Arrow keys pan, plus and minus zoom, and Home centers on your ship. Shift+Enter places a help signal at the chart center, within nearby crew range.'}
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
        aria-keyshortcuts="Shift+Enter"
        aria-describedby="universe-map-navigation"
        aria-details={UNIVERSE_MAP_IDS.locations}
        {@attach attachCanvas}
      ></canvas>
      <div
        class="universe-map-compass"
        bind:this={compass}
        style:left={`${frame.x + 12}px`}
        style:top={`${frame.y + 12}px`}
        aria-hidden="true"
      >
        <span>N</span><i></i>
      </div>
      <Button
        id={UNIVERSE_MAP_IDS.center}
        bind:ref={locate}
        class="universe-map-locate"
        style={`left:${frame.x + frame.size - 56}px;top:${frame.y + frame.size - 56}px;right:auto;bottom:auto`}
        aria-label={UNIVERSE_MAP_LOCATE_LABEL}
        title={UNIVERSE_MAP_LOCATE_LABEL}
        aria-keyshortcuts={touch ? undefined : 'Home'}
        aria-pressed={chrome?.centered ?? true}
        onclick={() => controller?.center()}
      >
        <svg
          class="universe-map-locate-icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
          ><title>{UNIVERSE_MAP_LOCATE_LABEL}</title><circle
            class="universe-map-locate-dot"
            cx="12"
            cy="12"
            r="3"
          /><circle class="universe-map-locate-ring" cx="12" cy="12" r="7" /><path
            class="universe-map-locate-cross"
            d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2"
          /></svg
        >
      </Button>
      <div
        class="universe-map-tools"
        bind:this={tools}
        style:left={`${frame.x + frame.size - 56}px`}
        style:top={`${frame.y + frame.size / 2}px`}
        style:transform="translateY(-50%)"
      >
        <Button
          variant="outline"
          aria-label="Zoom in"
          onclick={() => controller?.zoomBy(UNIVERSE_MAP_ZOOM.step)}>+</Button
        >
        <Button
          variant="outline"
          aria-label="Zoom out"
          onclick={() => controller?.zoomBy(1 / UNIVERSE_MAP_ZOOM.step)}>−</Button
        >
        <Button
          variant="outline"
          aria-label="Locations"
          title="Locations"
          aria-expanded={showLocations}
          aria-controls={UNIVERSE_MAP_IDS.locations}
          onclick={() => {
            showLocations = !showLocations;
          }}
          ><svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            focusable="false"
            class="universe-map-list-icon"
            ><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg
          ></Button
        >
      </div>
      <div
        class="universe-map-legend"
        bind:this={legend}
        style:left={`${frame.x + 12}px`}
        style:top={`${frame.y + frame.size - 12}px`}
        style:max-width={`${Math.max(0, frame.size - 80)}px`}
        style:transform="translateY(-100%)"
      >
        {#each MAP_LEGEND_KINDS as kind (kind)}
          <span
            ><canvas
              class="map-key"
              width="32"
              height="32"
              aria-hidden="true"
              {@attach (canvas) => paintMapLegend(canvas, kind)}
            ></canvas>{kind}</span
          >
        {/each}
      </div>
    </div>
    <section
      class={showLocations ? 'map-location-panel' : 'sr-only'}
      aria-label="Revealed landmarks and crew coordinates"
      onfocusin={() => {
        showLocations = true;
      }}
    >
      <ul id={UNIVERSE_MAP_IDS.locations}>
        {#each chrome?.locations ?? [] as location, index (`${chrome?.locationPage}:${index}:${location}`)}<li
          >
            {location}
          </li>{/each}
      </ul>
      <nav aria-label="Location pages">
        <Button
          variant="outline"
          disabled={!chrome || chrome.locationPage === 0}
          onclick={() => controller?.setLocationPage((chrome?.locationPage ?? 0) - 1)}
          >Previous locations</Button
        >
        <span role="status"
          >Page {(chrome?.locationPage ?? 0) + 1} of {chrome?.locationPages ?? 1} · {chrome?.locationCount ??
            0} locations</span
        >
        <Button
          variant="outline"
          disabled={!chrome || chrome.locationPage + 1 >= chrome.locationPages}
          onclick={() => controller?.setLocationPage((chrome?.locationPage ?? 0) + 1)}
          >Next locations</Button
        >
      </nav>
    </section>
  </DialogContent>
</Dialog>

<style>
  :global(.universe-map-dialog) {
    display: flex;
    flex-direction: column;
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
  :global(.universe-map-close) {
    position: absolute;
    z-index: 3;
    top: 0;
    right: 0;
  }
  .universe-map-tools {
    position: absolute;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .universe-map-list-icon {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  .map-location-panel {
    position: absolute;
    z-index: 2;
    left: 0.75rem;
    bottom: 4rem;
    max-height: 60dvh;
    max-width: calc(100vw - 1.5rem);
    overflow: auto;
    padding: 1rem;
    background: var(--card);
    color: var(--card-foreground);
    font-family: var(--font-sans, system-ui, sans-serif);
    border: 1px solid var(--border);
  }
  .map-location-panel nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  .map-location-panel li {
    margin-bottom: 0.25rem;
  }
</style>
