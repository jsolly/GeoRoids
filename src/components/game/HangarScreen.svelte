<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import type { LoadoutSlot, ShipModuleId } from '../../../shared/loadout';
  import type { HaulerUtilityId, ScoutUtilityId, ShipKitId } from '../../../shared-types';
  import { playCue } from '../../audio/soundEngine';
  import {
    HangarStageController,
    type HangarSubject,
  } from '../../rendering/hangar/hangarController';
  import { paintItemThumbnail, paintModuleThumbnail } from '../../rendering/hangar/hangarThumbnail';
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
  const TONE = {
    ship: hexToRgb('#5EEAD4'),
    satellite: hexToRgb('#C4B5FD'),
    cargo: hexToRgb('#E8D5A3'),
  } as const;

  let controller = $state.raw<HangarStageController | null>(null);
  let exploded = $state(false);
  let selected = $state<LoadoutSlot | null>(null);
  let hovered = $state<LoadoutSlot | null>(null);
  /** The module card under the pointer. */
  let ghostId = $state<HangarModuleView['id'] | null>(null);
  let snaps = $state(0);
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
          // Open on something to weigh up: the first tool the ship is not already using.
          (view.tab === 'equipment' ? items.find((entry) => !entry.equipped) : undefined) ??
          items[0] ??
          null)
      : null
  );
  const equippedItem = $derived(items.find((entry) => entry.equipped) ?? null);
  const comparesItem = $derived(item !== null && !item.equipped && view?.tab !== 'ship');
  const slotView = $derived(view?.slots.find((slot) => slot.slot === selected) ?? null);
  const focusSlot = $derived(hovered ?? selected);
  /** Until it is fitted, that module's deltas ghost onto the systems bars. */
  const ghost = $derived(
    slotView?.modules.find((module) => module.id === ghostId && !module.equipped) ?? null
  );
  const systemsRows = $derived(ghost?.systems ?? view?.systems ?? []);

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
    if (!open) {
      selected = null;
      hovered = null;
      ghostId = null;
      exploded = false;
      preview = {};
    }
  });

  const attachStage: Attachment<HTMLDivElement> = (host) => {
    const [stageCanvas, labelCanvas] = host.querySelectorAll('canvas');
    if (!stageCanvas || !labelCanvas) {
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
      seated() {
        snaps += 1;
      },
    });
    backend = mounted.backend;
    controller = mounted;
    return () => {
      mounted.dispose();
      if (controller === mounted) {
        controller = null;
      }
    };
  };

  /** A compare card's lit render of its module, painted by the stage's Canvas 2D twin. */
  function thumbnail(
    kitId: ShipKitId,
    id: ShipModuleId,
    slot: LoadoutSlot
  ): Attachment<HTMLCanvasElement> {
    return (canvas) => {
      paintModuleThumbnail(canvas, kitId, id, slot);
    };
  }

  /** An inventory row's lit render of its item. */
  function itemThumbnail(entry: HangarItemView): Attachment<HTMLCanvasElement> {
    const { model, tone } = entry;
    return (canvas) => {
      paintItemThumbnail(canvas, model, TONE[tone]);
    };
  }

  let shell = $state<HTMLDivElement | null>(null);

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
    if (!host || getComputedStyle(host).position !== 'absolute') {
      stage.setFocus(null);
      return;
    }
    const frame = host.getBoundingClientRect();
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
      if (rect.width > frame.width * 0.6) {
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
      ghostId = null;
    }
  }

  /** Choosing a part opens the refit: the ship flies apart along its mount axes. */
  function chooseSlot(slot: LoadoutSlot | null) {
    selected = slot;
    ghostId = null;
    if (slot !== null && !exploded) {
      setExploded(true);
    }
  }

  function previewSlot(slot: LoadoutSlot | null) {
    if (slot !== null) {
      playCue('ui-hover');
    }
    controller?.preview(slot);
  }

  function ghostModule(module: HangarModuleView | null) {
    if (module && !module.equipped) {
      playCue('ui-hover');
    }
    ghostId = module?.id ?? null;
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
        data-backend={backend}
        data-kit={view.kitId}
        data-loadout={JSON.stringify(view.loadout)}
      >
        <header class="hangar-bar">
          <div class="hangar-title">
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
            aria-keyshortcuts={touch ? undefined : 'Escape'}
            onclick={onclose}
          >
            Close{#if !touch}{' '}<kbd aria-hidden="true">Esc</kbd>{/if}
          </Button>
        </header>

        <div
          class="hangar-stage"
          role="img"
          aria-label={view.tab === 'ship'
            ? `${view.kitName} on the hangar stage. Drag to turn it; select a module to refit it.`
            : `${item?.name ?? 'Item'} preview. Drag to turn it.`}
          {@attach attachStage}
        >
          <canvas class="stage-gl" aria-hidden="true"></canvas>
          <canvas class="stage-labels" aria-hidden="true"></canvas>
        </div>
        <div class="turn" role="group" aria-label="Turn the model">
          <button type="button" aria-label="Turn left" onclick={() => controller?.turn(-0.4)}>
            ⟲
          </button>
          <button type="button" aria-label="Turn right" onclick={() => controller?.turn(0.4)}>
            ⟳
          </button>
        </div>

        <div class="hangar-sheet">
          {#if view.tab === 'ship'}
            <section
              class={['panel', 'systems', slotView && 'is-behind']}
              aria-labelledby="hangar-systems"
            >
              <h2 id="hangar-systems" class="panel-label">
                Systems{#if ghost}<span class="ghost-note">
                    with {ghost.name}
                  </span>{/if}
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
                rows={systemsRows}
                compare={ghost !== null}
                label={`${view.kitName} systems`}
              />
            </section>

            <section
              class={['panel', 'refit', exploded && 'is-open']}
              aria-labelledby="hangar-refit"
            >
              <div class="refit-head">
                <h2 id="hangar-refit" class="panel-label">Modules</h2>
                <button
                  type="button"
                  class="action"
                  data-hangar-action={exploded ? 'assemble' : 'explode'}
                  aria-pressed={exploded}
                  onclick={() => setExploded(!exploded)}
                >
                  {exploded ? 'Seat modules' : 'Open refit'}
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
                        chooseSlot(selected === slot.slot ? null : slot.slot);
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
              <section class="panel modules" aria-labelledby="hangar-modules">
                <h2 id="hangar-modules" class="panel-label">{slotView.label}</h2>
                <ul class="module-cards">
                  {#each slotView.modules as module (module.id)}
                    <li>
                      <button
                        type="button"
                        class={['module-card', module.equipped && 'is-equipped']}
                        aria-pressed={module.equipped}
                        data-hangar-module={module.id}
                        disabled={view.pending || (!module.equipped && !view.canRefit)}
                        onclick={() => onfit(module.id)}
                        onpointerenter={() => ghostModule(module)}
                        onpointerleave={() => ghostModule(null)}
                        onfocus={() => ghostModule(module)}
                        onblur={() => ghostModule(null)}
                      >
                        <canvas
                          class="module-render"
                          aria-hidden="true"
                          {@attach thumbnail(view.kitId, module.id, slotView.slot)}
                        ></canvas>
                        <span class="module-text">
                          <span class="module-head">
                            <span class="module-name">{module.name}</span>
                            <span class="module-tag">{module.equipped ? 'Fitted' : 'Fit'}</span>
                          </span>
                          <span class="module-role">{module.role}</span>
                        </span>
                        <span class="module-stats">
                          <HangarStatBars
                            rows={module.compare}
                            compare={!module.equipped}
                            label={module.equipped
                              ? `${module.name} stats`
                              : `${module.name} against ${slotView.equippedName}`}
                          />
                        </span>
                      </button>
                    </li>
                  {/each}
                </ul>
              </section>
            {/if}
          {:else}
            <section class="panel items" aria-labelledby="hangar-items">
              <h2 id="hangar-items" class="panel-label">{TAB_LABEL[view.tab]}</h2>
              {#if view.tab === 'satellites' && !items.some((entry) => entry.held)}
                <div class="empty" data-hangar-empty>
                  <p class="empty-title">No satellites aboard</p>
                  <ol class="empty-steps">
                    <li>
                      {view.inPlay
                        ? 'Look for a lilac glow in the field.'
                        : 'Launch, then look for a lilac glow in the field.'}
                    </li>
                    <li>Fly close: it joins your ship by itself.</li>
                    <li>It orbits you and marks ore for the crew.</li>
                  </ol>
                </div>
              {/if}
              <ul class="item-list">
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
                        playCue('ui-tick');
                      }}
                    >
                      <canvas class="item-render" aria-hidden="true" {@attach itemThumbnail(entry)}
                      ></canvas>
                      <span class="item-text">
                        <span class="item-name">{entry.name}</span>
                        <span class={['item-state', entry.equipped && 'is-on']}>{entry.state}</span>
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
                {#if comparesItem}
                  <p class="versus">
                    {equippedItem
                      ? `Against ${equippedItem.name}`
                      : view.tab === 'satellites'
                        ? 'Against an empty orbit'
                        : 'As it stands'}
                  </p>
                {/if}
                <HangarStatBars
                  rows={item.compare}
                  compare={comparesItem}
                  label={comparesItem && equippedItem
                    ? `${item.name} against ${equippedItem.name}`
                    : `${item.name} stats`}
                />
                {#if view.tab === 'equipment' && view.inPlay}
                  {@const toolId = item.id as HaulerUtilityId | ScoutUtilityId}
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
      </div>
    {/if}
  </DialogContent>
</Dialog>

<style>
  :global(.hangar-dialog) {
    z-index: 1600;
    display: block;
    color: #e2e8f0;
    font-family:
      Inter,
      system-ui,
      -apple-system,
      'Segoe UI',
      Roboto,
      sans-serif;
    background: radial-gradient(120% 90% at 50% 58%, #0f1a2e 0%, #050816 62%, #000011 100%);
  }
  .hangar {
    position: relative;
    display: grid;
    height: 100%;
    grid-template-columns: minmax(16rem, 20rem) 1fr minmax(18rem, 24rem);
    grid-template-rows: auto 1fr auto;
    /* The systems panel runs the full height, so the compare drawer never clips it. */
    grid-template-areas:
      'bar bar bar'
      'systems stage refit'
      'systems modules modules';
    gap: 0.9rem;
    padding: max(0.9rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
      max(0.9rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
    overflow: hidden;
  }
  .hangar[data-tab='equipment'],
  .hangar[data-tab='satellites'],
  .hangar[data-tab='cargo'] {
    grid-template-areas:
      'bar bar bar'
      'items stage detail'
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
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.32em;
    text-transform: uppercase;
    color: #e2e8f0;
  }
  :global(.hangar-note) {
    margin: 0;
    color: #8ea0b8;
    font-size: 0.8rem;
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
    color: #8ea0b8;
    font-size: 0.74rem;
    font-weight: 650;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    cursor: pointer;
  }
  .tab:hover {
    color: #e2e8f0;
  }
  .tab[aria-current='page'] {
    color: #e2e8f0;
    border-bottom-color: #a78bfa;
  }
  :global(.hangar-close) {
    margin-left: auto;
  }
  :global(.hangar-close kbd) {
    font-size: 0.7rem;
    color: #64748b;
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
    box-shadow: inset 0 0 0 2px rgb(167 139 250 / 60%);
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
  /* The tabs and title read over whatever part of the ship flies up behind them. */
  .hangar-stage::after {
    content: '';
    position: absolute;
    inset: 0 0 auto;
    height: 7.5rem;
    background: linear-gradient(rgb(4 8 20 / 88%) 30%, transparent);
    pointer-events: none;
  }
  .turn {
    position: absolute;
    z-index: 1;
    left: 50%;
    top: 4.75rem;
    display: flex;
    gap: 0.4rem;
    translate: -50% 0;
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
  .turn button:hover {
    border-color: #a78bfa;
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
      linear-gradient(180deg, rgb(23 36 58 / 88%), rgb(6 10 22 / 90%));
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
    color: #8ea0b8;
    font-size: 0.68rem;
    font-weight: 650;
    letter-spacing: 0.2em;
    text-transform: uppercase;
  }
  .systems {
    grid-area: systems;
  }
  .refit {
    grid-area: refit;
  }
  .modules {
    grid-area: modules;
    align-self: end;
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
    border-color: rgb(167 139 250 / 65%);
    background: linear-gradient(180deg, rgb(167 139 250 / 22%), rgb(167 139 250 / 8%));
  }
  .action[aria-pressed='true'] {
    border-color: #5eead4;
    background: linear-gradient(180deg, rgb(94 234 212 / 22%), rgb(94 234 212 / 6%));
  }
  .action:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .action.wide {
    width: 100%;
  }
  .refit-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .slots {
    display: grid;
    gap: 0.3rem;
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
    color: #8ea0b8;
    font-size: 0.68rem;
    font-weight: 650;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .item-state.is-on {
    color: #5eead4;
  }
  .slot-module,
  .item-name {
    font-size: 0.88rem;
    font-weight: 600;
  }
  .status {
    margin: 0;
    color: #fdba74;
    font-size: 0.8rem;
  }
  .module-cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: 0.7rem;
  }
  .module-card {
    display: grid;
    width: 100%;
    height: 100%;
    align-content: start;
    grid-template-columns: 8.5rem 1fr;
    grid-template-areas:
      'render text'
      'stats stats';
    gap: 0.55rem 0.75rem;
    padding: 0.8rem 0.9rem;
    border: 1px solid rgb(148 163 184 / 25%);
    background: rgb(2 6 23 / 55%);
    color: #e2e8f0;
    text-align: left;
    cursor: pointer;
    transition:
      border-color 120ms ease,
      transform 120ms ease,
      background-color 120ms ease;
  }
  .module-card:hover:not(:disabled) {
    border-color: #a78bfa;
    background: rgb(167 139 250 / 10%);
    transform: translateY(-2px);
  }
  .module-card.is-equipped {
    border-color: #5eead4;
    box-shadow: inset 0 0 0 1px rgb(94 234 212 / 30%);
    cursor: default;
  }
  .module-card:disabled:not(.is-equipped) {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .module-render {
    grid-area: render;
    display: block;
    width: 8.5rem;
    height: 6rem;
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
  .ghost-note {
    margin-left: 0.5rem;
    color: #a78bfa;
    letter-spacing: 0.08em;
    text-transform: none;
  }
  .item-state-line {
    margin: 0;
  }
  .module-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .module-name {
    font-weight: 650;
  }
  .module-tag {
    color: #a78bfa;
    font-size: 0.66rem;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }
  .is-equipped .module-tag {
    color: #5eead4;
  }
  .item-row {
    justify-content: flex-start;
  }
  .item-render {
    flex: 0 0 auto;
    display: block;
    width: 5.5rem;
    height: 3.9rem;
    background: radial-gradient(70% 70% at 50% 55%, rgb(36 70 90 / 45%), transparent 75%);
  }
  .item-text {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
  }
  .item-row.is-away .item-render {
    opacity: 0.55;
  }
  .empty {
    padding: 0.8rem 0.9rem;
    border-left: 2px solid #c4b5fd;
    background: linear-gradient(90deg, rgb(196 181 253 / 14%), transparent);
  }
  .empty-title {
    margin: 0 0 0.4rem;
    color: #ddd6fe;
    font-size: 0.95rem;
    font-weight: 650;
  }
  .empty-steps {
    padding-left: 1.2rem;
    list-style: decimal;
  }
  .empty-steps li + li {
    margin-top: 0.3rem;
  }
  .versus {
    margin: 0;
    color: #8ea0b8;
    font-size: 0.68rem;
    font-weight: 650;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .module-role,
  .item-detail,
  .empty-steps {
    margin: 0;
    color: #94a3b8;
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .item-title {
    margin: 0;
    font-size: 1.1rem;
    font-weight: 650;
  }
  .item-list {
    display: grid;
    gap: 0.3rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .module-card {
      transition: none;
    }
    .module-card:hover:not(:disabled) {
      transform: none;
    }
  }

  /*
   * Phone: the stage is pinned in the top of the screen and the panels scroll
   * in a sheet beneath it, so refitting never scrolls the ship away.
   */
  @media (max-width: 760px), (max-height: 520px) {
    .hangar,
    .hangar[data-tab='equipment'],
    .hangar[data-tab='satellites'],
    .hangar[data-tab='cargo'] {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto auto minmax(0, 1fr);
      grid-template-areas: none;
      gap: 0.5rem;
      overflow: hidden;
    }
    /* Named areas are a desktop grid: here every row is placed in order. */
    .hangar-stage::after {
      content: none;
    }
    .hangar-bar {
      grid-area: auto;
      gap: 0.5rem;
    }
    .hangar-tabs {
      order: 3;
      width: 100%;
      margin: 0;
      overflow-x: auto;
    }
    .tab {
      flex: 1;
      padding: 0 0.5rem;
      letter-spacing: 0.08em;
    }
    .turn {
      display: none;
    }
    .hangar-stage {
      position: relative;
      inset: auto;
      height: min(43dvh, 23rem);
      margin-inline: calc(-1 * max(1rem, env(safe-area-inset-left)));
    }
    .hangar-sheet {
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding-bottom: 0.5rem;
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
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: stretch;
    }
    .refit-head {
      grid-column: 2;
      grid-row: 1;
    }
    .refit-head .panel-label {
      display: none;
    }
    .refit-head .action {
      height: 100%;
      width: 5rem;
      padding: 0 0.4rem;
      font-size: 0.62rem;
      letter-spacing: 0.08em;
      white-space: normal;
    }
    .slots {
      grid-column: 1;
      grid-row: 1;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 0.25rem;
    }
    .slots li {
      display: grid;
    }
    .slot {
      flex-direction: column;
      justify-content: center;
      gap: 0.15rem;
      min-height: 3.1rem;
      padding: 0.3rem 0.2rem;
      border-left: 0;
      border-bottom: 2px solid rgb(148 163 184 / 30%);
      text-align: center;
    }
    .slot .slot-label {
      font-size: 0.55rem;
      letter-spacing: 0.04em;
    }
    .slot .slot-module {
      overflow: hidden;
      max-width: 100%;
      font-size: 0.68rem;
      line-height: 1.15;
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
    .systems.is-behind {
      display: none;
    }
    .module-cards {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.35rem;
    }
    .module-cards li {
      display: grid;
    }
    .module-card {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'render' 'text' 'stats';
      gap: 0.35rem;
      padding: 0.4rem 0.45rem 0.5rem;
    }
    .module-render {
      width: 100%;
      height: 3.9rem;
    }
    .module-head {
      flex-direction: column-reverse;
      gap: 0.1rem;
    }
    .module-name {
      font-size: 0.74rem;
      line-height: 1.15;
    }
    .module-tag {
      font-size: 0.56rem;
    }
    /* Inventory: the chosen item reads first, right under its model; the rows become a rail. */
    .detail {
      order: -1;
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
      font-size: 0.76rem;
    }
    .item-row .item-state {
      font-size: 0.56rem;
      letter-spacing: 0.06em;
    }
  }
</style>
