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
    paintOrderIcon,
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
  const UNIVERSE_MAP_LOCATE_LABEL = 'Fit the charted space';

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
  let order = $state<HTMLElement | null>(null);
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
      [header, legend, closeButton, tools, order].flatMap((element) => {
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
        class="hud-slab map-slab universe-map-close"
        aria-keyshortcuts={touch ? undefined : 'Escape'}
        onclick={onclose}
      >
        <XIcon aria-hidden="true" />Close{#if !touch}<kbd aria-hidden="true">Esc</kbd>{/if}
      </Button>
      <p id="universe-map-navigation" class="sr-only">
        {touch
          ? 'Drag to pan and pinch to zoom. Use Fit to return to the whole chart.'
          : 'Arrow keys pan, plus and minus zoom, and Home fits the charted space.'}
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
      <div class="hud-slab map-slab universe-map-header" bind:this={header} aria-hidden="true">
        <span class="map-north"><i></i>N</span>
        <span class="map-title">
          <strong>Universe map</strong>
          <small>{(chrome?.atlasSyncing ?? true) ? 'Chart syncing' : chrome?.span}</small>
        </span>
      </div>
      {#if chrome}
        <section
          class="hud-slab map-slab universe-map-order"
          aria-label="Build order"
          bind:this={order}
        >
          <p>
            <span>Build order</span><strong>{chrome.order.title} → {chrome.order.next}</strong>
          </p>
          <ul>
            {#each chrome.order.items as goal (goal.kind)}
              <li class={{ 'is-done': goal.share >= 1 }} style:--goal={goal.ink}>
                <canvas
                  class="map-key"
                  width="40"
                  height="40"
                  aria-hidden="true"
                  {@attach (canvas) => paintOrderIcon(canvas, goal.kind)}
                ></canvas>
                <span class="goal-name">{goal.name}</span>
                <span class="goal-count">{goal.count}</span>
                <span class="goal-gauge" aria-hidden="true">
                  <i style:width={`${goal.share * 100}%`}></i>
                </span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      <div class="hud-slab map-slab universe-map-tools" bind:this={tools}>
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
      <div class="hud-slab map-slab universe-map-legend" bind:this={legend}>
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
      class={showLocations ? 'hud-slab map-slab map-location-panel' : 'sr-only'}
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
  /* The dialog covers the whole window. A blurred veil behind it would never be seen, and the
     browser's first blur held the page for a quarter of a second as the dialog opened. */
  :global([data-slot='dialog-overlay']:has(~ .universe-map-dialog)) {
    display: none;
  }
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
  /* Every control over the chart is a slab. */
  :global(.universe-map-dialog .map-slab) {
    --map-edge: max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px));
    position: absolute;
    z-index: 2;
    font-family: var(--font-display);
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
  .universe-map-order {
    top: calc(max(16px, env(safe-area-inset-top, 0px)) + 58px);
    left: var(--map-edge);
    width: 232px;
    padding: 12px 16px 14px;
  }
  .universe-map-order p {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin: 0 0 8px;
    font-size: 13px;
  }
  .universe-map-order p span {
    color: #5eead4;
    font-weight: 700;
  }
  .universe-map-order ul {
    display: grid;
    gap: 9px;
  }
  .universe-map-order li {
    display: grid;
    grid-template-columns: 20px 1fr auto;
    align-items: center;
    column-gap: 8px;
    row-gap: 3px;
    font-size: 14px;
    font-weight: 700;
  }
  .goal-name {
    color: var(--goal);
    text-transform: capitalize;
  }
  .goal-count {
    color: #f1f5f9;
    font-variant-numeric: tabular-nums;
  }
  .goal-gauge {
    grid-column: 2 / -1;
    height: 5px;
    background: rgb(148 163 184 / 22%);
  }
  .goal-gauge i {
    display: block;
    height: 100%;
    background: var(--goal);
  }
  .universe-map-order li.is-done :is(.goal-name, .goal-count) {
    color: #5eead4;
  }
  /* A narrow or short window has no side to give up: the order is one strip under the title. */
  @media (width < 640px), (height < 560px) {
    .universe-map-order {
      right: var(--map-edge);
      width: auto;
      max-width: 460px;
      padding: 8px 10px 10px;
    }
    .universe-map-order p {
      display: none;
    }
    .universe-map-order ul {
      grid-template-columns: repeat(5, 1fr);
      gap: 8px;
    }
    .universe-map-order li {
      grid-template-columns: 16px 1fr;
      column-gap: 4px;
      font-size: 12.5px;
    }
    .universe-map-order .map-key {
      width: 16px;
      height: 16px;
    }
    .goal-name {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .goal-gauge {
      grid-column: 1 / -1;
    }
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
