<script lang="ts">
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import {
    kitSlots,
    type LoadoutSlot,
    modulesForSlot,
    type ShipModuleId,
  } from '../../../shared/loadout';
  import type { HaulerUtilityId, ScoutUtilityId, ShipKitId } from '../../../shared-types';
  import { playCue } from '../../audio/soundEngine';
  import {
    HangarStageController,
    type HangarSubject,
  } from '../../rendering/hangar/hangarController';
  import type { PictureSubject } from '../../rendering/hangar/hangarPicture';
  import { expectPictures, showPicture } from '../../rendering/hangar/hangarThumbnail';
  import { loadHeroMeshes } from '../../rendering/hangar/hero/loadHeroMeshes';
  import { hexToRgb } from '../../rendering/scene/shading';
  import {
    HANGAR_TABS,
    type HangarItemView,
    type HangarModuleView,
    type HangarTab,
    type HangarView,
  } from '../../runtime/hangar';
  import { focusReturnTarget, isExternalFocusTarget } from '../../ui/focusReturn';
  import Button from '../ui/button/button.svelte';
  import Dialog from '../ui/dialog/dialog.svelte';
  import DialogContent from '../ui/dialog/dialog-content.svelte';
  import DialogDescription from '../ui/dialog/dialog-description.svelte';
  import DialogTitle from '../ui/dialog/dialog-title.svelte';
  import HangarStatBars from './HangarStatBars.svelte';

  let {
    open,
    view,
    touch,
    onclose,
    ontab,
    onfit,
    onequip,
    onselectship,
    fallbackFocusTarget,
    restoreFocus = true,
  }: {
    open: boolean;
    view: HangarView | null;
    touch: boolean;
    onclose: () => void;
    ontab: (tab: HangarTab) => void;
    onfit: (id: ShipModuleId) => void;
    onequip: (id: HaulerUtilityId | ScoutUtilityId) => void;
    onselectship: (kit: ShipKitId) => void;
    fallbackFocusTarget?: () => HTMLElement | null;
    restoreFocus?: boolean;
  } = $props();

  const TAB_LABEL: Record<HangarTab, string> = {
    ship: 'Ship',
    equipment: 'Equipment',
    satellites: 'Satellites',
    cargo: 'Cargo',
  };
  const ITEM_CUES = { foil: 'item-foil', metal: 'item-metal', ore: 'item-ore' } as const;
  const TONE = {
    ship: hexToRgb('#5EEAD4'),
    satellite: hexToRgb('#C4B5FD'),
    cargo: hexToRgb('#E8D5A3'),
  } as const;

  let controller = $state.raw<HangarStageController | null>(null);
  let exploded = $state(false);
  let selected = $state<LoadoutSlot | null>(null);
  let hovered = $state<LoadoutSlot | null>(null);
  /** The module card under the mouse, and the one last tapped or focused: the mouse's leads. */
  let pointedId = $state<HangarModuleView['id'] | null>(null);
  let triedId = $state<HangarModuleView['id'] | null>(null);
  /** The hero parts come down once, before the bay can show anything made of them. */
  let hardware = $state<'loading' | 'ready' | 'failed'>('loading');
  let snaps = $state(0);
  /** The bay doors part once the stage has its first picture. */
  let doorsOpen = $state(false);
  /** Behind shut doors nothing on the stage answers yet: its keys wait, and a mount or card pressed shows once they part. */
  const held = $derived(!doorsOpen || (view?.leaving ?? false));
  let backend = $state('');
  let preview = $state<Partial<Record<HangarTab, string>>>({});
  let opener: HTMLElement | null = null;
  let closeButton = $state<HTMLButtonElement | null>(null);

  const items = $derived.by((): readonly HangarItemView[] => {
    if (!view || view.tab === 'ship') {
      return [];
    }
    return view.tab === 'equipment'
      ? view.equipment
      : view.tab === 'satellites'
        ? view.satellites
        : view.cargo;
  });
  const item = $derived(
    view && view.tab !== 'ship'
      ? (items.find((entry) => entry.id === preview[view.tab]) ??
          // Open on something to weigh up: the first thing that differs from what the ship has.
          (view.tab === 'cargo'
            ? undefined
            : items.find((entry) => entry.compare.some((row) => row.verdict !== 'same'))) ??
          items[0] ??
          null)
      : null
  );
  const slotView = $derived(view?.slots.find((slot) => slot.slot === selected) ?? null);
  const focusSlot = $derived(hovered ?? selected);
  /** The card in hand, held up on its mount until it is fitted. */
  const ghost = $derived(
    slotView?.modules.find((module) => module.id === (pointedId ?? triedId) && !module.equipped) ??
      null
  );
  /** What the ship carries over a stock hull, under its name on the stage. */
  const refits = $derived(view?.slots.filter((slot) => !slot.stock).length ?? 0);
  const fitNote = $derived(
    refits === 0 ? 'Stock fit' : refits === 1 ? '1 refit fitted' : `${refits} refits fitted`
  );

  /** What stands on the stage: the module in hand while a slot is open, else the ship or item. */
  const plate = $derived.by((): { name: string; note: string } => {
    if (slotView) {
      return {
        name: ghost?.name ?? slotView.equippedName,
        note: `${slotView.label} · ${ghost ? 'preview' : 'fitted'}`,
      };
    }
    if (!view || view.tab === 'ship') {
      return { name: view?.kitName ?? '', note: fitNote };
    }
    return { name: item?.name ?? TAB_LABEL[view.tab], note: item?.state ?? '' };
  });

  const closer = $derived(touch ? 'pinch to move closer' : 'use the wheel to move closer');

  const subject = $derived.by((): HangarSubject | null => {
    if (!view) {
      return null;
    }
    if (view.tab === 'ship') {
      return { kind: 'ship', kitId: view.kitId, loadout: view.loadout, utility: view.utility };
    }
    return item ? { kind: 'item', model: item.model, identity: TONE[item.tone] } : null;
  });

  // The stage follows the subject: a swapped module pops in, a new item replaces the model.
  $effect(() => {
    const next = subject;
    const stage = controller;
    if (next && stage) {
      stage.show(next);
    }
  });
  $effect(() => {
    controller?.select(selected);
  });
  $effect(() => {
    controller?.compare(ghost?.id ?? null);
  });
  // On its own, so what else changes behind the closed doors does not shut them again.
  const leaving = $derived(view?.leaving ?? false);
  $effect(() => {
    if (leaving) {
      controller?.shutDoors();
      playCue('hangar-door');
    }
  });
  $effect(() => {
    if (!open) {
      selected = null;
      hovered = null;
      dropGhost();
      exploded = false;
      doorsOpen = false;
      preview = {};
    }
  });

  async function fetchHardware() {
    hardware = 'loading';
    try {
      await loadHeroMeshes();
      hardware = 'ready';
    } catch (error) {
      console.error('Hangar: the hero parts did not load', error);
      hardware = 'failed';
    }
  }
  $effect(() => {
    if (open && untrack(() => hardware) !== 'ready') {
      void fetchHardware();
    }
  });

  const attachStage: Attachment<HTMLDivElement> = (host) => {
    const [stageCanvas, labelCanvas] = host.querySelectorAll('canvas');
    if (!stageCanvas || !labelCanvas || hardware !== 'ready') {
      return;
    }
    const mounted = new HangarStageController(host, stageCanvas, labelCanvas, {
      select(slot) {
        if (slot !== null && slot !== selected) {
          playCue('hangar-select');
        }
        chooseSlot(slot);
      },
      hover(slot) {
        hovered = slot;
      },
      ready() {
        doorsOpen = true;
        playCue('hangar-door');
      },
      seated() {
        snaps += 1;
      },
    });
    mounted.setExploded(untrack(() => exploded));
    backend = mounted.backend;
    controller = mounted;
    return () => {
      mounted.dispose();
      if (controller === mounted) {
        controller = null;
      }
    };
  };

  const pictureOf = ({ model, tone }: HangarItemView): PictureSubject => ({
    kind: 'item',
    model,
    identity: TONE[tone],
  });

  /** A card's or row's lit render of what it stands for. */
  function thumbnail(shown: PictureSubject): Attachment<HTMLCanvasElement> {
    return (canvas) => (hardware === 'ready' ? showPicture(canvas, shown) : undefined);
  }

  // Behind the closed doors, the pictures of every mount and tab are painted ahead.
  $effect(() => {
    if (!view || hardware !== 'ready') {
      return;
    }
    const { kitId, inPlay, equipment, satellites, cargo } = view;
    const mounts = (kit: ShipKitId): PictureSubject[] =>
      kitSlots(kit).flatMap((slot) =>
        modulesForSlot(slot).map(({ id }) => ({ kind: 'module', kitId: kit, id, slot }))
      );
    return expectPictures([
      ...mounts(kitId),
      ...[...equipment, ...satellites, ...cargo].map(pictureOf),
      // The other ship is one press away until the pilot launches.
      ...(inPlay ? [] : mounts(kitId === 'scout' ? 'hauler' : 'scout')),
    ]);
  });

  /** Whether the phone's sheet holds more below what it shows. */
  let moreBelow = $state(false);
  let sheet: HTMLElement | null = null;
  const watchSheet: Attachment<HTMLElement> = (host) => {
    sheet = host;
    // Other panels stand in it once a mount is opened: watch those then.
    void slotView;
    const measure = () => {
      moreBelow = host.scrollHeight - host.clientHeight - host.scrollTop > 12;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    for (const panel of host.querySelectorAll('.panel')) {
      observer.observe(panel);
    }
    host.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      host.removeEventListener('scroll', measure);
    };
  };
  // Another mount's cards are read from the first one.
  $effect(() => {
    void selected;
    if (sheet) {
      sheet.scrollTop = 0;
    }
  });

  let shell = $state<HTMLDivElement | null>(null);

  /** How many times closer one press of a zoom key brings the camera. */
  const ZOOM_STEP = 1.5;

  /** Room kept under the model and its callouts when no panel stands there, CSS pixels. */
  const STAGE_FOOT_PX = 20;

  /** The stage rect the panels leave clear, so the model centres in it rather than under them. */
  function measureFocus() {
    const root = shell;
    const stage = controller;
    if (!root || !stage) {
      return;
    }
    const host = root.querySelector<HTMLElement>('.hangar-stage');
    if (!host) {
      return;
    }
    const frame = host.getBoundingClientRect();
    if (getComputedStyle(host).position !== 'absolute') {
      // The phone's own stage: nothing stands over it.
      stage.setFocus({ x: 0, y: 0, width: frame.width, height: Math.max(1, frame.height) });
      return;
    }
    let left = frame.left;
    let right = frame.right;
    let top = frame.top;
    let bottom = frame.bottom - STAGE_FOOT_PX;
    const mid = frame.left + frame.width / 2;
    for (const chrome of root.querySelectorAll('.hangar-bar, .turn')) {
      top = Math.max(top, chrome.getBoundingClientRect().bottom);
    }
    for (const panel of root.querySelectorAll<HTMLElement>('.panel')) {
      const rect = panel.getBoundingClientRect();
      if (panel.matches('.refit') || rect.width > frame.width * 0.6) {
        bottom = Math.min(bottom, rect.top);
      } else if (rect.left + rect.width / 2 < mid) {
        left = Math.max(left, rect.right);
      } else {
        right = Math.min(right, rect.left);
      }
    }
    stage.setFocus({
      x: left - frame.left,
      y: top - frame.top,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top),
    });
  }

  $effect(() => {
    const root = shell;
    void view?.tab;
    void slotView;
    if (!root || !controller) {
      return;
    }
    measureFocus();
    const observer = new ResizeObserver(measureFocus);
    observer.observe(root);
    for (const panel of root.querySelectorAll('.panel')) {
      observer.observe(panel);
    }
    return () => observer.disconnect();
  });

  function setExploded(next: boolean) {
    exploded = next;
    controller?.setExploded(next);
    if (!next) {
      selected = null;
      dropGhost();
    }
  }

  /** Choosing a part opens the refit: the ship flies apart along its mount axes. */
  function chooseSlot(slot: LoadoutSlot | null) {
    if (slot !== selected) {
      dropGhost();
    }
    selected = slot;
    if (slot !== null && !exploded) {
      setExploded(true);
    }
  }

  /** Escape steps back one level: from a part to the open ship, to the ship closed up, and then out. */
  function stepBack(event: KeyboardEvent) {
    if (!exploded) {
      return;
    }
    event.preventDefault();
    if (event.repeat) {
      return;
    }
    if (selected === null) {
      setExploded(false);
      return;
    }
    // The cards leave with the part; the keyboard stays with its mount.
    shell?.querySelector<HTMLElement>(`[data-hangar-slot="${selected}"]`)?.focus();
    chooseSlot(null);
  }

  function previewSlot(slot: LoadoutSlot | null) {
    if (slot !== null) {
      playCue('ui-hover');
    }
    controller?.preview(slot);
  }

  /** Plus and minus bring the camera closer and back, as the wheel and a pinch do. */
  function zoomByKey(event: KeyboardEvent) {
    const step = event.key === '+' || event.key === '=' ? 1 : event.key === '-' ? -1 : 0;
    if (step !== 0 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      controller?.zoom(ZOOM_STEP ** step);
    }
  }

  function dropGhost() {
    pointedId = null;
    triedId = null;
  }

  /**
   * The mouse moved over a card holds its module up, but not a card that comes up under a mouse at
   * rest. A finger's touch is a tap, and that is `tryModule`.
   */
  function pointAt(event: PointerEvent, module: HangarModuleView | null) {
    const id = module?.id ?? null;
    if (event.pointerType === 'touch' || pointedId === id) {
      return;
    }
    if (module && !module.equipped && triedId !== id) {
      playCue('ui-hover');
    }
    pointedId = id;
  }

  function tryModule(module: HangarModuleView) {
    if (triedId !== module.id && !module.equipped) {
      playCue('ui-tick');
    }
    triedId = module.id;
    // The latest choice leads, over a mouse left resting on another card.
    pointedId = null;
  }

  /** Fitting a module takes it in hand first, so the stage shows what was fitted and not what was last tried. */
  function fit(module: HangarModuleView) {
    triedId = module.id;
    pointedId = null;
    onfit(module.id);
  }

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
    const target = focusReturnTarget(undefined, opener, fallbackFocusTarget?.());
    target?.focus({ preventScroll: true });
  }
</script>

<Dialog
  bind:open={
    () => open,
    (next) => {
      if (!next && open) onclose();
    }
  }
>
  <DialogContent
    id="hangar-dialog"
    showCloseButton={false}
    onOpenAutoFocus={openFocus}
    onCloseAutoFocus={closeFocus}
    onkeydown={zoomByKey}
    onEscapeKeydown={stepBack}
    class={`hangar-dialog dark !fixed !inset-0 !left-0 !top-0 !m-0 !h-dvh !w-screen !max-w-none !translate-x-0 !translate-y-0 !gap-0 !rounded-none !border-0 !p-0 ${touch ? 'is-touch' : ''}`}
  >
    {#if view}
      <div
        class="hangar"
        bind:this={shell}
        data-hangar
        data-tab={view.tab}
        data-exploded={exploded}
        data-selected={selected ?? ''}
        data-snaps={snaps}
        data-backend={doorsOpen ? backend : ''}
        data-kit={view.kitId}
        data-loadout={JSON.stringify(view.loadout)}
      >
        <header class="hangar-bar">
          <div class={['hangar-title', view.inPlay && !view.canRefit && 'is-needed']}>
            <DialogTitle class="hangar-heading">Hangar</DialogTitle>
            <DialogDescription class="hangar-note">
              {view.kitName} · {view.note}
            </DialogDescription>
          </div>
          <nav class="hangar-tabs" aria-label="Hangar sections">
            {#each HANGAR_TABS as tab (tab)}
              <button
                type="button"
                class="tab"
                aria-current={view.tab === tab ? 'page' : undefined}
                data-hangar-tab={tab}
                onclick={() => {
                  ontab(tab);
                  if (tab !== 'ship') {
                    setExploded(false);
                  }
                }}
              >
                {TAB_LABEL[tab]}
              </button>
            {/each}
          </nav>
          <Button
            id="hangar-close"
            bind:ref={closeButton}
            variant="outline"
            class="hangar-close min-h-11"
            aria-keyshortcuts={touch || exploded ? undefined : 'Escape'}
            onclick={onclose}
          >
            Close{#if !touch}{' '}<kbd class={exploded ? 'is-elsewhere' : ''} aria-hidden="true">
                Esc
              </kbd>{/if}
          </Button>
        </header>

        <div
          class="hangar-stage"
          role="img"
          aria-label={view.tab === 'ship'
            ? `${view.kitName} on the hangar stage. Drag to turn it, ${closer}; select a module to refit it.`
            : `${item?.name ?? 'Item'} preview. Drag to turn it, ${closer}.`}
          {@attach attachStage}
        >
          <canvas class="stage-gl" aria-hidden="true"></canvas>
          <canvas class="stage-labels" aria-hidden="true"></canvas>
          <div class={['doors', doorsOpen && !leaving && 'is-open']} aria-hidden="true">
            <span class="door"><b>BAY</b></span>
            <span class="door"><b>07</b></span>
          </div>
          {#if hardware === 'failed'}
            <div class="bay-note" role="alert">
              <p>The ship's parts did not load. Check your connection.</p>
              <button type="button" class="action" onclick={fetchHardware}>Try again</button>
            </div>
          {:else if leaving}
            <p class="bay-note on-door" role="status">Rolling out…</p>
          {:else if !doorsOpen}
            <p class="bay-note on-door is-late">Rolling out…</p>
          {/if}
        </div>
        <div class="turn">
          <button
            type="button"
            aria-label="Turn left"
            disabled={held}
            onclick={() => controller?.turn(-0.4)}
          >
            ⟲
          </button>
          <button
            type="button"
            aria-label="Move back"
            disabled={held}
            onclick={() => controller?.zoom(1 / ZOOM_STEP)}
          >
            −
          </button>
          <p class="nameplate" data-hangar-plate data-preview={ghost !== null}>
            <strong>{plate.name}</strong>
            <span>{plate.note}</span>
          </p>
          <button
            type="button"
            aria-label="Move closer"
            disabled={held}
            onclick={() => controller?.zoom(ZOOM_STEP)}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Turn right"
            disabled={held}
            onclick={() => controller?.turn(0.4)}
          >
            ⟳
          </button>
        </div>

        <!-- Each tab has a sheet of its own, so it starts at its first item. -->
        {#key view.tab}
          <div class={['hangar-sheet', moreBelow && 'has-more']} {@attach watchSheet}>
            {#if view.tab === 'ship'}
              {#if !slotView}
                <section class="panel systems" aria-labelledby="hangar-systems">
                  <h2 id="hangar-systems" class="panel-label">
                    Systems{#if refits > 0}<span class="against">against stock</span>{/if}
                  </h2>
                  {#if !view.inPlay}
                    <div class="kit-switch" role="group" aria-label="Ship">
                      {#each ['scout', 'hauler'] as const as kit (kit)}
                        <button
                          type="button"
                          aria-pressed={view.kitId === kit}
                          onclick={() => onselectship(kit)}
                        >
                          {kit === 'scout' ? 'Scout' : 'Hauler'}
                        </button>
                      {/each}
                    </div>
                  {/if}
                  <HangarStatBars
                    rows={view.systems}
                    compare
                    label={`${view.kitName} systems against the stock ship's`}
                  />
                </section>
              {/if}

              <section
                class={['panel', 'refit', exploded && 'is-open', held && 'is-held']}
                aria-labelledby="hangar-refit"
              >
                <div class="refit-head">
                  <h2 id="hangar-refit" class="sr-only">Modules</h2>
                  <button
                    type="button"
                    class={['action', !view.canRefit && 'is-away']}
                    data-hangar-action={exploded ? 'assemble' : 'explode'}
                    aria-pressed={exploded}
                    disabled={(!view.canRefit || held) && !exploded}
                    onclick={() => setExploded(!exploded)}
                  >
                    {#if exploded}
                      Seat modules
                    {:else if view.canRefit}
                      Open refit
                    {:else}
                      Dock at Town Square to refit
                    {/if}
                  </button>
                </div>
                <ul class="slots">
                  {#each view.slots as slot (slot.slot)}
                    <li>
                      <button
                        type="button"
                        class={['slot', focusSlot === slot.slot && 'is-lit']}
                        aria-pressed={selected === slot.slot}
                        data-hangar-slot={slot.slot}
                        onclick={() => {
                          playCue('hangar-select');
                          chooseSlot(slot.slot);
                        }}
                        onpointerenter={() => previewSlot(slot.slot)}
                        onpointerleave={() => previewSlot(null)}
                      >
                        <span class="slot-label">{slot.label}</span>
                        <span class="slot-module">{slot.equippedName}</span>
                      </button>
                    </li>
                  {/each}
                </ul>
                {#if view.status}<p class="status" role="status">{view.status}</p>{/if}
              </section>

              {#if slotView}
                <section
                  class={['panel', 'modules', held && 'is-held']}
                  aria-labelledby="hangar-modules"
                >
                  <h2 id="hangar-modules" class="panel-label">{slotView.label}</h2>
                  <ul class="module-cards">
                    {#each slotView.modules as module (module.id)}
                      <li
                        class={[
                          'module-card',
                          module.equipped && 'is-equipped',
                          ghost?.id === module.id && 'is-tried',
                          module.compare.length > 3 && 'is-full',
                        ]}
                        data-hangar-card={module.id}
                        onpointermove={(event) => pointAt(event, module)}
                        onpointerleave={(event) => pointAt(event, null)}
                      >
                        <button
                          type="button"
                          class="module-look"
                          aria-label={module.equipped
                            ? `Look at the fitted ${module.name}`
                            : `Hold up ${module.name} to compare`}
                          aria-pressed={ghost?.id === module.id}
                          onclick={() => tryModule(module)}
                          onfocus={() => tryModule(module)}
                        ></button>
                        <canvas
                          class="module-render"
                          aria-hidden="true"
                          {@attach thumbnail({
                            kind: 'module',
                            kitId: view.kitId,
                            id: module.id,
                            slot: slotView.slot,
                          })}
                        ></canvas>
                        <div class="module-text">
                          <h3 class="module-name">{module.name}</h3>
                          <p class="module-role">{module.role}</p>
                        </div>
                        <div class="module-stats">
                          <HangarStatBars
                            rows={module.compare}
                            compare={!module.equipped}
                            label={module.equipped
                              ? `${module.name} stats`
                              : `${module.name} against ${slotView.equippedName}`}
                          />
                        </div>
                        <button
                          type="button"
                          class="module-tag"
                          aria-label={module.equipped
                            ? `${module.name} is fitted`
                            : view.canRefit
                              ? `Fit ${module.name}`
                              : `Dock to fit ${module.name}`}
                          aria-pressed={module.equipped}
                          data-hangar-module={module.id}
                          disabled={view.pending || (!module.equipped && !view.canRefit)}
                          onclick={() => fit(module)}
                        >
                          {module.equipped ? 'Fitted' : view.canRefit ? 'Fit' : 'Dock to fit'}
                        </button>
                      </li>
                    {/each}
                  </ul>
                </section>
              {/if}
            {:else}
              <section class="panel items" aria-labelledby="hangar-items">
                <h2 id="hangar-items" class="panel-label">{TAB_LABEL[view.tab]}</h2>
                <ul class={['item-list', items.length < 4 && 'is-few']}>
                  {#each items as entry (entry.id)}
                    <li>
                      <button
                        type="button"
                        class={['item-row', !entry.held && 'is-away']}
                        aria-pressed={item?.id === entry.id}
                        data-hangar-item={entry.id}
                        onpointerenter={() => playCue('ui-hover')}
                        onclick={() => {
                          preview = { ...preview, [view.tab]: entry.id };
                          playCue(ITEM_CUES[entry.feel]);
                        }}
                      >
                        <canvas
                          class="item-render"
                          aria-hidden="true"
                          {@attach thumbnail(pictureOf(entry))}
                        ></canvas>
                        <span class="item-text">
                          <span class="item-name">{entry.name}</span>
                          <span class={['item-state', entry.equipped && 'is-on']}>
                            {entry.state}
                          </span>
                        </span>
                      </button>
                    </li>
                  {/each}
                </ul>
              </section>

              {#if item}
                <section class="panel detail" aria-labelledby="hangar-detail">
                  <h2 id="hangar-detail" class="item-title">{item.name}</h2>
                  <p class="item-state-line">
                    <span class={['item-state', item.equipped && 'is-on']}>{item.state}</span>
                  </p>
                  <p class="item-detail">{item.detail}</p>
                  {#if item.against}
                    <p class="versus">Against {item.against}</p>
                  {/if}
                  <HangarStatBars
                    rows={item.compare}
                    compare={item.against !== null}
                    label={item.against
                      ? `${item.name} against ${item.against}`
                      : `${item.name} stats`}
                  />
                  {#if item.earn}
                    <div class="earn" data-hangar-earn>
                      <h3 class="earn-title">{item.earn.title}</h3>
                      <ol class="earn-steps">
                        {#each item.earn.steps as step (step)}
                          <li>{step}</li>
                        {/each}
                      </ol>
                    </div>
                  {/if}
                  {#if view.tab === 'equipment' && view.inPlay}
                    {const toolId = $derived(item.id as HaulerUtilityId | ScoutUtilityId)}
                    <button
                      type="button"
                      class="action wide"
                      disabled={!item.available}
                      onclick={() => onequip(toolId)}
                    >
                      {item.equipped ? 'Equipped' : item.available ? 'Equip' : item.state}
                    </button>
                  {/if}
                </section>
              {/if}
            {/if}
          </div>
        {/key}
      </div>
    {/if}
  </DialogContent>
</Dialog>

<style>
  /* The dialog covers the whole window. A blurred veil behind it would never be seen, and the
     browser's first blur held the page for a quarter of a second as the dialog opened. */
  :global([data-slot='dialog-overlay']:has(~ .hangar-dialog)) {
    display: none;
  }
  /* The title's gold is the choice and the act; teal is what the ship carries. */
  :global(.hangar-dialog) {
    --hangar-gold-hi: #fef3c7;
    --hangar-gold: #fcd34d;
    --hangar-gold-deep: #b45309;
    z-index: 1600;
    display: block;
    color: #e2e8f0;
    font-family: 'Chakra Petch', var(--font-sans);
    background: radial-gradient(120% 90% at 50% 58%, #0f1a2e 0%, #050816 62%, #000011 100%);
  }
  .hangar {
    position: relative;
    display: grid;
    height: 100%;
    grid-template-columns: minmax(16rem, 19rem) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto;
    /* One column of figures and one strip of mounts; the ship has the rest. */
    grid-template-areas:
      'bar bar'
      'side stage'
      'side refit';
    gap: 0.7rem;
    padding: max(0.9rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
      max(0.9rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
    overflow: hidden;
  }
  /* An open slot's cards take that column, wider: nothing stands under the module in hand. */
  .hangar:has(.modules) {
    grid-template-columns: 28rem minmax(0, 1fr);
  }
  .hangar[data-tab='equipment'],
  .hangar[data-tab='satellites'],
  .hangar[data-tab='cargo'] {
    grid-template-columns: minmax(16rem, 19rem) minmax(0, 1fr) minmax(17rem, 21rem);
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-areas:
      'bar bar bar'
      'items stage detail';
  }
  .hangar-sheet {
    display: contents;
  }
  .hangar-bar {
    grid-area: bar;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.5rem;
    z-index: 2;
  }
  .hangar-title {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
  }
  :global(.hangar-heading) {
    margin: 0;
    font-size: 1.3rem;
    font-weight: 700;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: #e2e8f0;
  }
  :global(.hangar-note) {
    margin: 0;
    color: #a9b8cc;
    font-family: var(--font-sans);
    font-size: 0.92rem;
  }
  .hangar-tabs {
    display: flex;
    gap: 0.25rem;
    margin-inline: auto;
  }
  .tab {
    min-height: 2.75rem;
    padding: 0 1rem;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: #a9b8cc;
    font-size: 0.86rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    cursor: pointer;
  }
  .tab:hover {
    color: #e2e8f0;
  }
  .tab[aria-current='page'] {
    color: #e2e8f0;
    border-bottom-color: var(--hangar-gold);
  }
  /* The way out is a quiet plate in the panels' own cut, not a floating web button. */
  .hangar-bar :global(.hangar-close) {
    margin-left: auto;
    padding-inline: 0.95rem;
    border: 1px solid rgb(148 163 184 / 40%);
    border-radius: 0;
    background: linear-gradient(180deg, rgb(23 36 58 / 88%), rgb(6 10 22 / 90%));
    color: #e2e8f0;
    font-size: 0.8rem;
    font-weight: 650;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    box-shadow: none;
  }
  .hangar-bar :global(.hangar-close:hover) {
    border-color: var(--hangar-gold);
    background: linear-gradient(180deg, rgb(252 211 77 / 18%), rgb(6 10 22 / 90%));
  }
  .hangar-bar :global(.hangar-close:focus-visible) {
    border-color: var(--hangar-gold);
    outline: 2px solid rgb(252 211 77 / 70%);
    outline-offset: 2px;
  }
  .hangar-bar :global(.hangar-close kbd) {
    font-family: inherit;
    font-size: 0.78rem;
    color: #a9b8cc;
  }
  /* With the ship open Escape steps back instead of leaving; the key keeps its width. */
  .hangar-bar :global(.hangar-close kbd.is-elsewhere) {
    visibility: hidden;
  }

  /* The cursor is the controller's: a hand over a module, grab off it, grabbing in a drag. */
  .hangar-stage {
    position: absolute;
    inset: 0;
    z-index: 0;
    touch-action: none;
    outline: none;
  }
  .hangar-stage:focus-visible {
    box-shadow: inset 0 0 0 2px rgb(252 211 77 / 60%);
  }
  .hangar-stage canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }
  .stage-labels {
    pointer-events: none;
  }
  /*
   * The bay doors: they part as the camera pushes in, so the hangar opens rather than cuts. Each
   * is painted once, on a layer of its own, and that picture slides; once clear it is not drawn at
   * all. Painted again as the slide ended, their gradients held the page for half a second.
   */
  .doors {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    overflow: hidden;
    pointer-events: none;
  }
  .door {
    position: relative;
    display: grid;
    align-items: center;
    will-change: transform;
    background:
      linear-gradient(var(--seam), rgb(0 0 8 / 62%) 1.5rem, transparent 3.6rem),
      repeating-linear-gradient(90deg, transparent 0 11.8rem, rgb(0 0 8 / 55%) 11.8rem 12rem),
      repeating-linear-gradient(
        180deg,
        rgb(226 232 240 / 7%) 0 1px,
        transparent 1px 8.8rem,
        rgb(0 0 8 / 60%) 8.8rem 9rem
      ),
      linear-gradient(180deg, #243245, #141d2c 55%, #0a101c);
  }
  .door b {
    padding-inline: 2.6rem;
    color: rgb(226 232 240 / 34%);
    font-size: clamp(3rem, 11vw, 9rem);
    font-weight: 700;
    letter-spacing: 0.06em;
  }
  .door:first-child {
    --seam: to left;
    justify-items: end;
    border-right: 3px solid #5eead4;
  }
  .door:last-child {
    --seam: to right;
  }
  .door::after {
    content: '';
    position: absolute;
    inset-block: 0;
    width: 1.5rem;
    background: repeating-linear-gradient(-45deg, #e08a2c 0 1.1rem, #10151f 1.1rem 2.2rem);
  }
  .door:first-child::after {
    right: 0;
  }
  .door:last-child::after {
    left: 0;
  }
  /* Shutting again, on the way back into play. */
  .doors .door {
    transition: transform 320ms cubic-bezier(0.4, 0, 0.2, 1);
  }
  .doors.is-open .door {
    visibility: hidden;
    transition:
      transform 620ms cubic-bezier(0.62, 0, 0.18, 1),
      visibility 0s 620ms;
  }
  .doors.is-open .door:first-child {
    transform: translateX(-102%);
  }
  .doors.is-open .door:last-child {
    transform: translateX(102%);
  }
  /* The tabs and title read over whatever part of the ship flies up behind them. */
  /* What the closed doors say while the ship's parts come down, or if they never do. */
  .bay-note {
    position: absolute;
    inset: auto 0 18%;
    z-index: 1;
    display: grid;
    justify-items: center;
    gap: 0.75rem;
    margin: 0;
    padding-inline: 1rem;
    color: #e2e8f0;
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-align: center;
  }
  .bay-note p {
    margin: 0;
  }
  /* On the right door, clear of the striped seam. */
  .bay-note.on-door {
    left: calc(50% + 1.5rem);
  }
  .bay-note.is-late {
    animation: bay-note-in 200ms 700ms both;
  }
  @keyframes bay-note-in {
    from {
      opacity: 0;
    }
  }
  .hangar-stage::after {
    content: '';
    position: absolute;
    inset: 0 0 auto;
    height: 9rem;
    background: linear-gradient(rgb(4 8 20 / 94%) 42%, transparent);
    pointer-events: none;
  }
  .turn {
    position: absolute;
    z-index: 1;
    /* Centred on the stage the left column leaves clear. */
    left: calc(50% + 9.5rem);
    top: 4.4rem;
    display: flex;
    /* As wide as the longest name needs on one line, not what the page has left of its middle. */
    width: max-content;
    align-items: center;
    gap: 0.4rem;
    translate: -50% 0;
  }
  .hangar:has(.modules) .turn {
    left: calc(50% + 14rem);
  }
  .hangar:not([data-tab='ship']) .turn {
    left: 50%;
  }
  /* The name of what stands on the stage, between the two turn keys. */
  .nameplate {
    display: grid;
    justify-items: center;
    align-content: center;
    min-width: 14rem;
    min-height: 3.4rem;
    margin: 0;
    padding: 0.3rem 1.3rem 0.4rem;
    background:
      linear-gradient(90deg, transparent, rgb(94 234 212 / 55%), transparent) bottom / 100% 1px
        no-repeat,
      linear-gradient(180deg, rgb(20 32 52 / 90%), rgb(6 10 22 / 92%));
    line-height: 1.05;
    text-align: center;
    clip-path: polygon(10px 0, calc(100% - 10px) 0, 100% 100%, 0 100%);
  }
  .nameplate strong,
  .nameplate span {
    white-space: nowrap;
  }
  .nameplate strong {
    color: #f8fafc;
    font-size: clamp(1rem, 1.9vw, 1.7rem);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .nameplate span {
    color: #5eead4;
    font-size: 0.95rem;
    font-weight: 600;
    letter-spacing: 0.08em;
  }
  .nameplate[data-preview='true'] span {
    color: var(--hangar-gold);
  }
  .turn button {
    width: 2.75rem;
    height: 2.75rem;
    border: 1px solid rgb(148 163 184 / 35%);
    border-radius: 50%;
    background: rgb(6 10 22 / 70%);
    color: #e2e8f0;
    font-size: 1.1rem;
    cursor: pointer;
  }
  .turn button:hover:not(:disabled) {
    border-color: var(--hangar-gold);
  }
  /* Waiting on the bay doors. */
  .turn button:disabled,
  .is-held .slots,
  .is-held .module-tag {
    opacity: 0.45;
    cursor: progress;
  }
  .is-held .slot,
  .is-held .action:disabled {
    cursor: progress;
  }

  /* Lit slab: the HUD's faceted plate with an upper-left bevel and a teal rim low right. */
  .panel {
    position: relative;
    z-index: 1;
    align-self: start;
    display: grid;
    gap: 0.85rem;
    max-height: 100%;
    min-height: 0;
    overflow: auto;
    padding: 1rem 1.1rem 1.1rem;
    background:
      linear-gradient(135deg, rgb(226 232 240 / 9%) 0, transparent 30%),
      linear-gradient(180deg, rgb(23 36 58 / 96%), rgb(6 10 22 / 97%));
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 22%),
      inset -1px -1px 0 rgb(94 234 212 / 45%),
      6px 8px 0 rgb(0 0 8 / 45%);
    clip-path: polygon(
      12px 0,
      100% 0,
      100% calc(100% - 12px),
      calc(100% - 12px) 100%,
      0 100%,
      0 12px
    );
  }
  .panel-label {
    margin: 0;
    color: #a9b8cc;
    font-size: 0.78rem;
    font-weight: 650;
    letter-spacing: 0.2em;
    text-transform: uppercase;
  }
  .against {
    margin-left: 0.6em;
    color: #5eead4;
    letter-spacing: 0.06em;
    text-transform: none;
  }
  .systems,
  .modules {
    grid-area: side;
  }
  .refit {
    grid-area: refit;
  }
  .items {
    grid-area: items;
  }
  .detail {
    grid-area: detail;
  }
  .kit-switch {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.35rem;
  }
  .kit-switch button,
  .action {
    min-height: 2.75rem;
    padding: 0 0.9rem;
    border: 1px solid rgb(148 163 184 / 35%);
    background: rgb(15 23 42 / 70%);
    color: #e2e8f0;
    font-size: 0.74rem;
    font-weight: 650;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    cursor: pointer;
  }
  .kit-switch button[aria-pressed='true'] {
    border-color: #5eead4;
    box-shadow: inset 0 -2px 0 #5eead4;
  }
  .action {
    border: 0;
    background:
      linear-gradient(180deg, rgb(255 255 255 / 45%), transparent 46%),
      linear-gradient(
        180deg,
        var(--hangar-gold-hi),
        var(--hangar-gold) 38%,
        #f59e0b 74%,
        var(--hangar-gold-deep)
      );
    color: #1c1204;
    font-weight: 700;
    clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px);
  }
  .action:hover:not(:disabled) {
    filter: brightness(1.1);
  }
  .action:focus-visible {
    outline: 2px solid #0f766e;
    outline-offset: -5px;
  }
  .action:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .action.wide {
    width: 100%;
  }
  /* Out of dock the key says where refits happen, and the gold waits for them. */
  .action.is-away {
    background: rgb(148 163 184 / 18%);
    color: #cbd5e1;
    letter-spacing: 0.06em;
    line-height: 1.2;
    opacity: 1;
    text-transform: none;
  }
  .refit-head .action.is-away {
    max-width: 11.5rem;
  }
  /* One strip of mounts with the refit key at its end; the cards for a mount open above it. */
  .refit {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: stretch;
    padding: 0.6rem 0.7rem 0.7rem;
  }
  .refit-head {
    grid-row: 1;
    grid-column: 2;
    display: grid;
  }
  .refit-head .action {
    min-width: 10rem;
    font-size: 0.86rem;
  }
  .refit .status {
    grid-column: 1 / -1;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .slots {
    grid-row: 1;
    grid-column: 1;
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    gap: 0.35rem;
  }
  .slots li {
    display: grid;
  }
  .slot,
  .item-row {
    display: flex;
    width: 100%;
    min-height: 2.75rem;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.45rem 0.75rem;
    border: 0;
    border-left: 2px solid rgb(148 163 184 / 30%);
    background: rgb(148 163 184 / 6%);
    color: #e2e8f0;
    text-align: left;
    cursor: pointer;
  }
  .slot {
    flex-direction: column;
    justify-content: center;
    align-items: flex-start;
    gap: 0.1rem;
  }
  .slot:hover,
  .slot.is-lit,
  .item-row:hover {
    background: rgb(94 234 212 / 10%);
    border-left-color: #5eead4;
  }
  .slot[aria-pressed='true'],
  .item-row[aria-pressed='true'] {
    background: rgb(94 234 212 / 16%);
    border-left-color: #5eead4;
    box-shadow: inset 0 0 0 1px rgb(94 234 212 / 35%);
  }
  .slot-label,
  .item-state {
    color: #a9b8cc;
    font-size: 0.78rem;
    font-weight: 650;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .item-state.is-on {
    color: #5eead4;
  }
  .slot-module,
  .item-name {
    font-size: 1rem;
    font-weight: 600;
  }
  .status {
    margin: 0;
    color: #fdba74;
    font-size: 0.8rem;
  }
  .module-cards {
    display: grid;
    gap: 0.6rem;
  }
  .module-card {
    position: relative;
    display: grid;
    grid-template-columns: 10.5rem minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto;
    grid-template-areas:
      'render text'
      'render stats'
      'tag stats';
    gap: 0.4rem 0.9rem;
    padding: 0.6rem 0.8rem 0.65rem 0.6rem;
    border: 1px solid rgb(148 163 184 / 25%);
    background: rgb(2 6 23 / 55%);
    color: #e2e8f0;
    transition:
      border-color 120ms ease,
      transform 120ms ease,
      background-color 120ms ease;
  }
  .module-card.is-tried {
    border-color: var(--hangar-gold);
    background: rgb(252 211 77 / 12%);
    transform: translateY(-2px);
  }
  .module-card.is-equipped {
    border-color: #5eead4;
    background: rgb(94 234 212 / 9%);
    box-shadow: inset 0 0 0 1px rgb(94 234 212 / 45%);
  }
  /* The whole card holds its module up; only the key across its foot fits it. */
  .module-look {
    position: absolute;
    z-index: 1;
    inset: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .module-look:focus-visible {
    outline: 2px solid rgb(252 211 77 / 80%);
    outline-offset: 2px;
  }
  .module-render {
    grid-area: render;
    display: block;
    width: 10.5rem;
    height: 100%;
    min-height: 8rem;
    background: radial-gradient(70% 70% at 50% 55%, rgb(36 70 90 / 55%), transparent 75%);
  }
  .module-text {
    grid-area: text;
    display: grid;
    align-content: center;
    gap: 0.3rem;
    min-width: 0;
  }
  .module-stats {
    grid-area: stats;
    display: block;
    /* The stat rows fold to one narrow column when the card is narrow. */
    container-type: inline-size;
  }
  .item-state-line {
    margin: 0;
  }
  .module-name {
    margin: 0;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.1;
  }
  /* The key that fits the part, across the card's foot; the fitted one is a lamp, not a key. */
  .module-tag {
    grid-area: tag;
    position: relative;
    z-index: 2;
    display: grid;
    place-items: center;
    min-height: 2.25rem;
    border: 0;
    background:
      linear-gradient(180deg, rgb(255 255 255 / 45%), transparent 46%),
      linear-gradient(180deg, var(--hangar-gold-hi), var(--hangar-gold) 38%, #f59e0b);
    color: #1c1204;
    font-size: 0.86rem;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    cursor: pointer;
    clip-path: polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px);
  }
  .module-tag:hover {
    filter: brightness(1.1);
  }
  .module-tag:focus-visible {
    outline: 2px solid #f8fafc;
    outline-offset: -4px;
  }
  .module-tag:disabled {
    background: rgb(148 163 184 / 22%);
    color: #cbd5e1;
    cursor: not-allowed;
  }
  .module-tag:disabled {
    filter: none;
  }
  .is-equipped .module-tag {
    background: rgb(94 234 212 / 16%);
    color: #5eead4;
    cursor: default;
  }
  .item-row {
    justify-content: flex-start;
  }
  .item-render {
    flex: 0 0 auto;
    display: block;
    width: 5.5rem;
    height: 3.9rem;
    background: radial-gradient(75% 75% at 50% 52%, rgb(86 132 156 / 62%), transparent 78%);
  }
  .item-text {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
  }
  .item-row.is-away .item-render {
    opacity: 0.88;
  }
  /* A short list has room to show what it holds: each picture takes the column's width. */
  /* Plating moves four figures: a smaller picture and closer rows keep its three cards in one column. */
  @media (min-width: 761px) and (min-height: 521px) {
    .module-card.is-full {
      grid-template-columns: 8.5rem minmax(0, 1fr);
      row-gap: 0.3rem;
    }
    .is-full .module-render {
      width: 100%;
    }
    .is-full .module-stats :global(.stat-bars) {
      gap: 0.08rem;
    }
  }
  /* A laptop's screen is just too short for them: the pictures give the last few lines. */
  @media (min-width: 761px) and (min-height: 521px) and (max-height: 960px) {
    .module-card.is-full {
      row-gap: 0.15rem;
      padding-block: 0.4rem;
    }
    .is-full .module-render {
      align-self: center;
      height: 7rem;
      min-height: 0;
    }
    .is-full .module-text {
      gap: 0.1rem;
    }
    .is-full .module-stats :global(.stat) {
      row-gap: 0.05rem;
    }
  }
  /* On a short screen the figures speak for the parts, so all three stand in view. */
  @media (min-width: 761px) and (min-height: 521px) and (max-height: 820px) {
    .modules {
      gap: 0.35rem;
    }
    .module-cards {
      gap: 0.4rem;
    }
    .module-card {
      row-gap: 0.25rem;
      padding-block: 0.4rem;
    }
    .module-card .module-render {
      align-self: center;
      height: 5.6rem;
      min-height: 0;
    }
    .module-role {
      display: none;
    }
    .module-stats :global(.stat-bars) {
      gap: 0.2rem;
    }
    .is-full .module-stats :global(.stat-bars) {
      gap: 0;
    }
  }
  @media (min-width: 761px) and (min-height: 521px) {
    .is-few .item-row {
      flex-direction: column;
      align-items: stretch;
      gap: 0.5rem;
      padding: 0.6rem;
    }
    .is-few .item-render {
      width: 100%;
      height: clamp(6.5rem, 17dvh, 10rem);
    }
  }
  .module-render,
  .item-render {
    transition: opacity 160ms ease;
  }
  /* Until its picture lands a card says so, in place of an empty plate. */
  .module-render:not([data-painted]),
  .item-render:not([data-painted]) {
    background:
      linear-gradient(100deg, transparent 30%, rgb(94 234 212 / 20%) 50%, transparent 70%) 0 0 /
        300% 100%,
      repeating-linear-gradient(135deg, rgb(94 234 212 / 9%) 0 6px, transparent 6px 12px),
      radial-gradient(70% 70% at 50% 55%, rgb(36 70 90 / 45%), transparent 75%);
    animation: picture-coming 1200ms linear infinite;
  }
  @keyframes picture-coming {
    from {
      background-position-x: 100%, 0, 0;
    }
    to {
      background-position-x: 0, 0, 0;
    }
  }
  .earn {
    padding: 0.8rem 0.9rem;
    border-left: 2px solid #c4b5fd;
    background: linear-gradient(90deg, rgb(196 181 253 / 14%), transparent);
  }
  .earn-title {
    margin: 0 0 0.4rem;
    color: #ddd6fe;
    font-size: 0.95rem;
    font-weight: 650;
  }
  .earn-steps {
    padding-left: 1.2rem;
    list-style: decimal;
  }
  .earn-steps li + li {
    margin-top: 0.3rem;
  }
  .versus {
    margin: 0;
    color: #a9b8cc;
    font-size: 0.78rem;
    font-weight: 650;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .module-role,
  .item-detail,
  .earn-steps {
    margin: 0;
    color: #a9b8cc;
    font-family: var(--font-sans);
    font-size: 0.92rem;
    line-height: 1.4;
  }
  .item-title {
    margin: 0;
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.1;
  }
  .item-list {
    display: grid;
    gap: 0.3rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .doors {
      display: none;
    }
    .module-card {
      transition: none;
    }
    .module-render,
    .item-render {
      animation: none !important;
    }
    .bay-note.is-late {
      animation: none;
    }
    .module-card.is-tried {
      transform: none;
    }
  }

  /*
   * Phone: the stage is pinned in the top of the screen and the panels scroll
   * in a sheet beneath it, so refitting never scrolls the ship away.
   */
  @media (max-width: 760px), (max-height: 520px) {
    .hangar,
    .hangar:has(.modules),
    .hangar[data-tab='equipment'],
    .hangar[data-tab='satellites'],
    .hangar[data-tab='cargo'] {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      /*
       * The name of what stands on the stage has a strip of its own over it. The panels take what
       * they need, to half the screen; the ship has every pixel left.
       */
      grid-template-rows: auto auto minmax(36dvh, 1fr) fit-content(50dvh);
      grid-template-areas: none;
      gap: 0.5rem;
      overflow: hidden;
    }
    /* Four figures a card, and their keys under them, stand in view together. */
    .hangar:has(.is-full) {
      grid-template-rows: auto auto minmax(29dvh, 1fr) fit-content(57dvh);
    }
    @media (max-height: 760px) {
      .hangar:has(.modules) {
        grid-template-rows: auto auto minmax(25dvh, 1fr) fit-content(61dvh);
      }
    }
    /* Named areas are a desktop grid: here every row is placed in order. */
    .hangar-stage::after {
      content: none;
    }
    /* The tabs and Close share one row; a refusal to refit takes a line under them. */
    .hangar-bar {
      grid-area: auto;
      gap: 0.2rem 0.5rem;
    }
    .hangar-title:not(.is-needed),
    .hangar-title :global(.hangar-heading) {
      position: absolute;
      overflow: hidden;
      width: 1px;
      height: 1px;
      clip-path: inset(50%);
    }
    .hangar-title.is-needed {
      order: 3;
      flex: 1 0 100%;
    }
    :global(.hangar-note) {
      font-size: 0.8rem;
      line-height: 1.2;
    }
    .hangar-tabs {
      flex: 1;
      margin: 0;
    }
    .tab {
      flex: 1 1 auto;
      padding: 0 0.15rem;
      font-size: 0.78rem;
      letter-spacing: 0.02em;
    }
    .hangar-bar :global(.hangar-close) {
      padding-inline: 0.6rem;
      font-size: 0.74rem;
      letter-spacing: 0.04em;
    }
    /* A finger turns the ship, so the strip holds only its name. */
    .turn,
    .hangar:has(.modules) .turn,
    .hangar:not([data-tab='ship']) .turn {
      position: static;
      grid-area: 2 / 1;
      display: block;
      translate: none;
    }
    .turn button {
      display: none;
    }
    .nameplate {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.75rem;
      min-width: 0;
      min-height: 0;
      padding: 0 0.1rem 0.35rem;
      border-bottom: 1px solid rgb(148 163 184 / 22%);
      background: none;
      clip-path: none;
    }
    .nameplate strong {
      overflow: hidden;
      font-size: 1.25rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nameplate span {
      flex: 0 0 auto;
      font-size: 0.84rem;
      letter-spacing: 0.02em;
    }
    .hangar-stage {
      position: relative;
      inset: auto;
      grid-area: 3 / 1;
      min-height: 0;
      margin-inline: calc(-1 * max(1rem, env(safe-area-inset-left)));
    }
    .hangar-sheet {
      grid-area: 4 / 1;
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding-bottom: 0.5rem;
    }
    /* More to read below: the last line in view fades under an arrow instead of being cut. */
    .hangar-sheet::after {
      content: '⌄';
      position: sticky;
      z-index: 2;
      bottom: -0.5rem;
      flex: 0 0 auto;
      height: 3.4rem;
      margin-top: -4.1rem;
      background: linear-gradient(transparent, rgb(6 10 22 / 92%) 55%, #060a16);
      color: #5eead4;
      font-size: 1.6rem;
      font-weight: 700;
      line-height: 4.1rem;
      text-align: center;
      opacity: 0;
      pointer-events: none;
      transition: opacity 160ms ease;
    }
    .hangar-sheet.has-more::after {
      opacity: 1;
    }
    .panel {
      flex: 0 0 auto;
      align-self: stretch;
      max-height: none;
      overflow: visible;
    }
    .panel {
      padding: 0.6rem 0.7rem 0.7rem;
      gap: 0.5rem;
    }
    /*
     * A strip of the mounts docks under the ship with its cards right beneath, so a tap on
     * one shows every option side by side, the fitted module among them, with no scrolling.
     */
    .refit {
      order: -2;
    }
    /* The key is as narrow as its longest word, so the longest part name fits its quarter of the rest. */
    .refit {
      gap: 0.35rem;
      padding-inline: 0.45rem;
    }
    .refit-head .action {
      height: 100%;
      width: 3.6rem;
      min-width: 0;
      padding: 0 0.1rem;
      font-size: 0.64rem;
      letter-spacing: 0;
      line-height: 1.15;
      white-space: normal;
    }
    /* Away from the dock it is no key but a line to read, so it takes the whole row over the mounts. */
    .refit:has(.is-away) {
      grid-template-columns: minmax(0, 1fr);
    }
    .refit:has(.is-away) .refit-head {
      grid-column: 1;
    }
    .refit:has(.is-away) .slots {
      grid-row: 2;
    }
    .refit-head .action.is-away {
      width: 100%;
      max-width: none;
      min-height: 2.25rem;
      font-size: 0.86rem;
      letter-spacing: 0.02em;
      white-space: nowrap;
    }
    .slots {
      gap: 0.2rem;
    }
    .slots li {
      min-width: 0;
    }
    .slot {
      align-items: center;
      gap: 0.15rem;
      min-width: 0;
      min-height: 3.1rem;
      padding: 0.3rem 0.05rem;
      border-left: 0;
      border-bottom: 2px solid rgb(148 163 184 / 30%);
      text-align: center;
    }
    .slot .slot-label {
      font-size: 0.69rem;
      letter-spacing: 0;
      line-height: 1.1;
      text-transform: none;
    }
    .slot .slot-module {
      max-width: 100%;
      font-size: clamp(0.69rem, 3.2vw, 0.78rem);
      letter-spacing: -0.01em;
      line-height: 1.1;
    }
    .slot.is-lit,
    .slot[aria-pressed='true'] {
      border-bottom-color: #5eead4;
    }
    .status {
      grid-column: 1 / -1;
    }
    .modules {
      order: -1;
    }
    .modules .panel-label,
    .module-card .module-role {
      display: none;
    }
    /*
     * Every system on one phone screen, under the ship: the bars name themselves, so the
     * heading goes, and each figure stands beside its name.
     */
    .systems .panel-label,
    .items .panel-label {
      display: none;
    }
    .systems :global(:is(.is-better .unit, .is-worse .unit, .is-trade .unit)) {
      display: none;
    }
    .systems :global(.stat-bars) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem 0.65rem;
    }
    /* Old value, arrow, new value and the name share half of the narrowest phone. */
    .systems :global(.stat .value) {
      gap: 0.12rem;
      font-size: 0.7rem;
    }
    .systems :global(.stat .was) {
      font-size: 0.72rem;
    }
    .systems :global(.stat .delta) {
      font-size: 0.74rem;
    }
    /* An odd count gives the hull the first row, so no row is left half empty. */
    .systems :global(.stat:first-child:nth-last-child(odd)) {
      grid-column: 1 / -1;
    }
    .panel:not(.modules) :global(.stat) {
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: 0.25rem;
      align-items: baseline;
    }
    .panel:not(.modules) :global(.stat dt) {
      font-size: 0.75rem;
      letter-spacing: 0;
      text-transform: none;
    }
    .panel:not(.modules) :global(.stat dd) {
      display: contents;
    }
    .panel:not(.modules) :global(.stat .value strong) {
      font-size: 1rem;
    }
    .panel:not(.modules) :global(.stat .unit) {
      font-size: 0.75rem;
    }
    .panel:not(.modules) :global(.stat .gauge) {
      grid-column: 1 / -1;
    }
    .module-cards {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.35rem;
    }
    .module-card {
      position: relative;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto auto minmax(0, 1fr) auto;
      grid-template-areas: 'render' 'text' 'stats' 'tag';
      gap: 0.35rem;
      padding: 0.4rem 0.45rem 0.5rem;
    }
    .module-render {
      width: 100%;
      height: 2.8rem;
      min-height: 0;
    }
    /* Four figures stack in a third of a phone, so the picture gives them the height. */
    .is-full .module-render {
      height: 2.2rem;
    }
    /* Two lines for every name, so the stats under them line up from card to card. */
    .module-name {
      min-height: 2.2em;
      font-size: 0.84rem;
      line-height: 1.1;
    }
    .module-tag {
      min-height: 2.75rem;
      font-size: 0.78rem;
      letter-spacing: 0.1em;
    }
    /* Inventory: the rows become a rail under the model, and the strip already names the choice. */
    .detail :is(.item-title, .item-state-line) {
      display: none;
    }
    .item-list {
      display: flex;
      overflow-x: auto;
      gap: 0.35rem;
      scroll-snap-type: x proximity;
    }
    .item-list li {
      flex: 0 0 7.2rem;
      display: grid;
      scroll-snap-align: start;
    }
    .item-row {
      flex-direction: column;
      align-items: stretch;
      gap: 0.3rem;
      padding: 0.4rem;
    }
    .item-render {
      width: 100%;
      height: 3.6rem;
    }
    .item-row .item-name {
      font-size: 0.86rem;
    }
    .item-row .item-state {
      font-size: 0.69rem;
      letter-spacing: 0.02em;
    }
  }

  /* A phone on its side: the ship keeps one half and the sheet scrolls beside it. */
  @media (max-height: 520px) and (min-width: 600px) {
    .hangar,
    .hangar:has(.modules),
    .hangar[data-tab='equipment'],
    .hangar[data-tab='satellites'],
    .hangar[data-tab='cargo'] {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
      grid-template-rows: auto auto minmax(0, 1fr);
    }
    .hangar-bar {
      grid-column: 1 / -1;
      flex-wrap: nowrap;
    }
    .hangar-title.is-needed {
      order: 0;
      flex: 0 1 14rem;
    }
    .hangar-stage {
      height: auto;
      margin-inline: calc(-1 * max(1rem, env(safe-area-inset-left))) 0;
    }
    .door b {
      font-size: 5.5vw;
    }
    .hangar-sheet {
      grid-area: 2 / 2 / 4 / 3;
      gap: 0.4rem;
    }
    .panel {
      padding: 0.4rem 0.5rem 0.5rem;
    }
    /* The mounts stay up while the cards scroll beneath them. */
    .refit {
      position: sticky;
      z-index: 3;
      top: 0;
      gap: 0.3rem;
      background: linear-gradient(180deg, #17243a, #0a1020);
    }
    .refit:not(:has(.is-away)) {
      grid-template-columns: minmax(0, 1fr) 5.4rem;
    }
    .refit-head .action:not(.is-away) {
      width: 5.4rem;
      font-size: 0.72rem;
    }
    .refit-head .action.is-away {
      min-height: 1.9rem;
    }
    .slot {
      min-height: 2.75rem;
      padding-block: 0.15rem;
    }
    /* Each module is one row, its picture, its figures and its key, so all three stand at once. */
    .modules {
      padding: 0.3rem 0.4rem 0.4rem;
    }
    .module-cards {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.25rem;
    }
    .module-card {
      grid-template-columns: 3.5rem minmax(0, 1fr) 3.7rem;
      grid-template-rows: auto auto;
      grid-template-areas: 'render text tag' 'render stats tag';
      align-content: center;
      gap: 0.1rem 0.5rem;
      min-height: 4.2rem;
      padding: 0.2rem 0.3rem;
    }
    .module-render {
      align-self: center;
      height: 3.3rem;
      min-height: 0;
    }
    .module-name {
      min-height: 0;
      font-size: 0.86rem;
    }
    .module-card .module-stats :global(.stat-bars) {
      grid-template-columns: none;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      gap: 0.4rem;
    }
    /* Plating moves four figures, and the third has the longest name. */
    .is-full.module-card .module-stats :global(.stat-bars) {
      grid-template-columns: 1fr 1fr 1.25fr 1fr;
    }
    .module-card .module-stats :global(.stat) {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.1rem;
    }
    .module-card .module-stats :global(dt) {
      font-size: 0.69rem;
      line-height: 1.15;
    }
    .module-card .module-stats :global(.value) {
      justify-content: start;
      gap: 0.2rem;
      line-height: 1.05;
    }
    .module-card .module-stats :global(.value .was) {
      font-size: 0.76rem;
    }
    .is-full.module-card .module-stats :global(.value) {
      gap: 0.08rem;
      font-size: 0.7rem;
      letter-spacing: -0.02em;
    }
    .is-full.module-card .module-stats :global(.value .was) {
      font-size: 0.7rem;
    }
    .is-full.module-card .module-stats :global(.value strong) {
      font-size: 0.86rem;
    }
    .module-card .module-stats :global(.value strong) {
      font-size: 0.95rem;
    }
    .module-card .module-stats :global(.delta) {
      font-size: 0.7rem;
    }
    .module-card .module-stats :global(.track) {
      height: 5px;
    }
    .module-tag {
      letter-spacing: 0.04em;
    }
  }
</style>
