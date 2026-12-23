<script lang="ts">
  import { untrack } from 'svelte';
  import type { HaulerUtilityId, ScoutUtilityId } from '../../../shared-types';
  import type { ActionControlsView, TouchActionElements } from '../../input/touchControls';
  import Button from '../ui/button/button.svelte';

  let {
    view,
    mountActions,
    onequip,
    onhangar,
  }: {
    view: ActionControlsView;
    mountActions: (elements: TouchActionElements) => () => void;
    onequip: (toolId: HaulerUtilityId | ScoutUtilityId) => void;
    onhangar: () => void;
  } = $props();
  let ability = $state<HTMLButtonElement | null>(null);
  let contourLock = $state<HTMLButtonElement | null>(null);
  let brake = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    const elements = ability && contourLock && brake ? { ability, contourLock, brake } : null;
    const mount = mountActions;
    if (elements) {
      return untrack(() => mount(elements));
    }
    return undefined;
  });
  let equippedIndex = $derived(view.tools.findIndex((tool) => tool.selected));
  let equipped = $derived(view.tools[equippedIndex] ?? view.tools[0]);
  /** The next owned tool after the equipped one, wrapping; null when there is nothing to switch to. */
  let nextTool = $derived.by(() => {
    const count = view.tools.length;
    for (let step = 1; step < count; step++) {
      const tool = view.tools[(Math.max(0, equippedIndex) + step) % count];
      if (tool?.available && !tool.selected) {
        return tool;
      }
    }
    return null;
  });
  function cycleTool(): void {
    // The chip keeps naming the equipped tool until the ship confirms the switch.
    if (nextTool) {
      onequip(nextTool.id);
    }
  }
</script>

<div
  id="touch-controls"
  class={['touch-controls', view.touchMode ? 'is-touch' : 'is-desktop']}
  hidden={!view.inPlay}
  aria-hidden={!view.inPlay}
>
  {#if view.touchMode && equipped}
    <!-- Phones fire by tapping the playfield and use the tool by tapping their ship; this chip names the tool and a tap switches to the next owned one. -->
    <Button
      id="equipment-chip"
      variant="outline"
      class="equipment-chip"
      onclick={cycleTool}
      disabled={view.ability.unavailable || nextTool === null}
      aria-label={nextTool
        ? `Equipment: ${equipped.name}. Tap to switch to ${nextTool.name}.`
        : `Equipment: ${equipped.name}.`}
    >
      <span class="equipment-label">Tool</span>
      <span class="equipment-name">{equipped.name}</span>
      {#if nextTool}<span class="equipment-cycle" aria-hidden="true"></span>{/if}
    </Button>
  {/if}
  {#if view.touchMode}
    <Button
      id="hangar-chip"
      variant="outline"
      class="equipment-chip hangar-chip"
      onclick={onhangar}
      disabled={view.ability.unavailable}
      aria-label={`Hangar. Flying with ${view.fitted}.`}
    >
      <span class="equipment-label">Hangar</span>
      <span class="equipment-name">{view.fitted}</span>
      <span class="equipment-cycle" aria-hidden="true"></span>
    </Button>
  {/if}
  <div class="action-dock">
    <Button
      bind:ref={ability}
      id="touch-ability"
      variant="outline"
      class={[
        'touch-ability',
        {
          'is-ready': view.ability.ready,
          'is-pressed': view.ability.pressed,
          'is-active': view.ability.active,
          'is-cooling': view.ability.cooling && !view.ability.active,
          'is-unavailable': view.ability.unavailable,
        },
      ]}
      hidden={view.touchMode}
      aria-disabled={view.ability.disabled}
      aria-keyshortcuts="E"
      title={`${view.ability.name} (E). Scroll to switch tools.`}
      style={`--action-energy: ${view.ability.energy}`}
    >
      {#key view.toolCycle.count}<span
          class={[
            'tool-name',
            view.toolCycle.count > 0 &&
              (view.toolCycle.changed ? 'is-switched' : 'is-switch-blocked'),
          ]}
        >
          {view.ability.name.toUpperCase()}
        </span>{/key}<kbd class="dock-kbd">
        E
      </kbd>{#if view.ability.cooling && !view.ability.active}<span
          class="recharge-ring"
          aria-hidden="true"
        ></span>{/if}
    </Button>
    <Button
      bind:ref={contourLock}
      id="touch-contour-lock"
      variant="outline"
      class={[
        'touch-contour-lock',
        {
          'is-pressed': view.contourLock.pressed,
          'is-active': view.contourLock.active,
          'is-catchable': !view.contourLock.disabled && !view.contourLock.active,
          'is-unavailable': view.contourLock.disabled,
        },
      ]}
      aria-pressed={view.contourLock.active}
      aria-disabled={view.contourLock.disabled}
      aria-keyshortcuts={view.touchMode ? undefined : 'Shift'}
      disabled={view.contourLock.disabled}
      title={view.touchMode ? view.contourLock.name : `${view.contourLock.name} (Shift)`}
    >
      {view.contourLock.label}{#if !view.touchMode}<kbd class="dock-kbd">SHIFT</kbd>{/if}
    </Button>
    <Button
      bind:ref={brake}
      class={['touch-brake', { 'is-pressed': view.braking }]}
      variant="outline"
      title={view.touchMode ? 'Brake: hold to slow to a stop' : 'Brake: hold to slow to a stop (S)'}
      aria-keyshortcuts={view.touchMode ? undefined : 'S'}
    >
      BRAKE{#if !view.touchMode}<kbd class="dock-kbd">S</kbd>{/if}
    </Button>
    {#if !view.touchMode}
      <Button
        id="hangar-dock"
        variant="outline"
        class="hangar-dock"
        title={`Hangar (H). Flying with ${view.fitted}.`}
        aria-keyshortcuts="H"
        disabled={view.ability.unavailable}
        onclick={onhangar}
      >
        <span class="hangar-dock-text">
          <span>HANGAR<kbd class="dock-kbd">H</kbd></span>
          <span class="hangar-fit">{view.fitted}</span>
        </span>
      </Button>
    {/if}
  </div>
</div>

<style>
  .is-touch .action-dock {
    display: contents;
  }
  /*
   * The desktop dock is one of the HUD's lit slabs (src/rendering/hud/hudStyle.ts): navy glass
   * with the top-left and bottom-right corners cut, a pale bevel on the lit upper-left edges and
   * a crew-teal rim on the shaded lower-right ones.
   */
  .is-desktop .action-dock {
    --hud-cut: 11px;
    position: absolute;
    left: 50%;
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 7px 12px;
    clip-path: polygon(
      var(--hud-cut) 0,
      100% 0,
      100% calc(100% - var(--hud-cut)),
      calc(100% - var(--hud-cut)) 100%,
      0 100%,
      0 var(--hud-cut)
    );
    background:
      linear-gradient(180deg, rgb(203 213 225 / 10%), rgb(203 213 225 / 0%) 55%),
      linear-gradient(160deg, rgb(23 36 58 / 88%), rgb(6 10 22 / 88%));
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 22%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 55%);
    pointer-events: auto;
    flex-wrap: nowrap;
  }
  .dock-kbd {
    display: inline-block;
    margin-left: 6px;
    padding: 1px 5px;
    border-radius: 4px;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 0.65rem;
    font-weight: 600;
    letter-spacing: 0;
    line-height: 1.3;
    border: 1px solid color-mix(in srgb, currentColor 28%, transparent);
    background: color-mix(in srgb, currentColor 10%, transparent);
    opacity: 0.9;
  }
  .is-touch :global(.touch-brake) {
    position: absolute;
    pointer-events: auto;
    touch-action: none;
    min-width: 56px;
    min-height: 48px;
    bottom: max(20px, env(safe-area-inset-bottom, 0px));
  }
  .is-touch :global(.touch-brake) {
    left: 16px;
  }
  .touch-controls {
    position: absolute;
    inset: 0;
    z-index: 20;
    pointer-events: none;
  }
  .touch-controls[hidden],
  .touch-controls :global([hidden]) {
    display: none;
  }
  .is-touch :global(.touch-contour-lock) {
    pointer-events: auto;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-user-drag: none;
    -webkit-tap-highlight-color: transparent;
    position: absolute;
    box-sizing: border-box;
    bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 8px);
    width: 56px;
    height: 56px;
    border-radius: 50%;
    padding: 0;
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 0.56rem;
    text-shadow: none;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--foreground);
    background: color-mix(in srgb, var(--card) 95%, transparent);
    border: 1px solid var(--border);
    box-shadow: 0 2px 6px rgb(0 0 0 / 20%);
  }
  .is-touch :global(.touch-contour-lock) {
    left: 50%;
    transform: translateX(-50%);
    width: 152px;
    border-radius: 9px;
    overflow: hidden;
    isolation: isolate;
    font-size: 0.62rem;
    z-index: 1;
  }
  /* On phones the brake and contour-lock pads wear the same lit slab as the desktop dock. */
  .is-touch :global(.touch-brake),
  .is-touch :global(.touch-contour-lock) {
    --hud-cut: 10px;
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
      linear-gradient(180deg, rgb(203 213 225 / 10%), rgb(203 213 225 / 0%) 55%),
      linear-gradient(160deg, rgb(23 36 58 / 82%), rgb(6 10 22 / 82%));
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 22%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 55%);
    color: #e2e8f0;
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.14em;
  }
  .is-touch :global(.touch-brake.is-pressed),
  .is-touch :global(.touch-contour-lock.is-pressed),
  .is-touch :global(.touch-contour-lock.is-active) {
    background:
      linear-gradient(180deg, rgb(204 251 241 / 22%), rgb(204 251 241 / 0%) 60%),
      linear-gradient(160deg, rgb(20 120 112 / 92%), rgb(8 52 56 / 92%));
    box-shadow:
      inset 1px 1px 0 rgb(204 251 241 / 45%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 90%);
    color: #f0fdfa;
  }
  .is-desktop :global(.touch-ability),
  .is-desktop :global(.touch-contour-lock),
  .is-desktop :global(.hangar-dock),
  .is-desktop :global(.touch-brake) {
    position: static;
    transform: none;
    pointer-events: auto;
    user-select: none;
    height: 40px;
    min-width: 0;
    padding: 0 12px;
    border-radius: 6px;
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    white-space: nowrap;
    color: #e2e8f0;
    background: linear-gradient(180deg, rgb(30 45 70 / 85%), rgb(10 16 32 / 85%));
    border: 1px solid rgb(148 163 184 / 22%);
    box-shadow: inset 0 1px 0 rgb(226 232 240 / 14%);
  }
  .is-desktop :global(.touch-ability) {
    --action-energy: 1;
    position: relative;
    min-width: 10.5rem;
    justify-content: center;
  }
  /* Contour Lock keeps one width through its labels; it lights when a line is in reach, and fills while held. */
  .is-desktop :global(.touch-contour-lock) {
    min-width: 13.5rem;
    justify-content: center;
    transition:
      color 120ms ease-out,
      border-color 120ms ease-out,
      box-shadow 120ms ease-out;
  }
  .is-desktop :global(.touch-contour-lock.is-catchable) {
    color: #99f6e4;
    border-color: rgb(94 234 212 / 75%);
    box-shadow:
      inset 0 1px 0 rgb(204 251 241 / 30%),
      inset 0 0 14px rgb(94 234 212 / 24%);
  }
  .is-desktop :global(.touch-contour-lock.is-active) {
    color: #04211f;
    border-color: #ccfbf1;
    background: linear-gradient(180deg, #99f6e4, #2dd4bf);
    box-shadow: inset 0 1px 0 rgb(255 255 255 / 60%);
  }
  @media (min-width: 1360px) and (min-height: 860px) {
    .is-desktop .action-dock {
      padding: 8px 14px;
      gap: 10px;
    }
    .is-desktop :global(.touch-ability),
    .is-desktop :global(.touch-contour-lock),
    .is-desktop :global(.hangar-dock),
    .is-desktop :global(.touch-brake) {
      height: 46px;
      font-size: 0.8rem;
    }
  }
  .is-desktop :global(.touch-ability.is-cooling),
  .is-desktop :global(.touch-ability[aria-disabled='true']) {
    color: color-mix(in srgb, var(--foreground) 50%, transparent);
  }
  /* The way into the hangar names the drive and laser the ship flies with. */
  .hangar-dock-text {
    display: grid;
    gap: 2px;
    justify-items: start;
    line-height: 1.1;
  }
  .hangar-fit {
    color: #5eead4;
    font-size: 0.62rem;
    font-weight: 600;
    letter-spacing: 0.04em;
  }
  /* Each scroll answers on the button: the new tool slides in, or the only one shakes. */
  .tool-name {
    display: inline-block;
  }
  .tool-name.is-switched {
    animation: tool-switched 260ms ease-out;
  }
  .tool-name.is-switch-blocked {
    animation: tool-switch-blocked 320ms ease-in-out;
  }
  @keyframes tool-switched {
    from {
      opacity: 0;
      transform: translateY(6px);
      color: var(--primary);
    }
  }
  @keyframes tool-switch-blocked {
    20%,
    60% {
      transform: translateX(-4px);
    }
    40%,
    80% {
      transform: translateX(4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tool-name.is-switched,
    .tool-name.is-switch-blocked {
      animation: tool-switch-flash 320ms ease-out;
    }
  }
  @keyframes tool-switch-flash {
    from {
      color: var(--primary);
    }
  }
  /* A ring around the desktop ability button closes clockwise as the tool recharges. */
  .recharge-ring {
    position: absolute;
    inset: -3px;
    padding: 2px;
    border-radius: 10px;
    pointer-events: none;
    background: conic-gradient(
      var(--primary) calc(var(--action-energy) * 360deg),
      color-mix(in srgb, var(--muted-foreground) 30%, transparent) 0
    );
    -webkit-mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    mask-composite: exclude;
  }

  .touch-controls :global(.touch-contour-lock:disabled) {
    cursor: not-allowed;
  }
  .touch-controls :global(.is-pressed),
  .touch-controls :global(.is-active) {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .touch-controls :global(.is-unavailable) {
    opacity: 0.42;
  }
  .touch-controls :global(button:focus-visible) {
    outline: 2px solid var(--ring);
    outline-offset: 3px;
  }
  @media (orientation: landscape) and (max-height: 500px) {
    .is-touch :global(.touch-contour-lock) {
      width: 140px;
      height: 48px;
      bottom: calc(max(12px, env(safe-area-inset-bottom, 0px)) + 8px);
      font-size: 0.5rem;
    }
  }
  /*
   * The phone tool chip sits above Brake, under the thumb, and wears the HUD's lit slab: cut
   * corners, navy glass, a bevel on the lit edges and a crew-teal rim. A tap switches tools.
   */
  .is-touch :global(.equipment-chip) {
    --hud-cut: 8px;
    position: absolute;
    left: 16px;
    bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 68px);
    display: grid;
    grid-template-columns: auto auto;
    grid-template-rows: auto auto;
    column-gap: 10px;
    align-items: center;
    justify-items: start;
    height: auto;
    min-height: 44px;
    max-width: 46vw;
    padding: 5px 12px 6px;
    border: 0;
    border-radius: 0;
    pointer-events: auto;
    touch-action: manipulation;
    clip-path: polygon(
      var(--hud-cut) 0,
      100% 0,
      100% calc(100% - var(--hud-cut)),
      calc(100% - var(--hud-cut)) 100%,
      0 100%,
      0 var(--hud-cut)
    );
    background:
      linear-gradient(180deg, rgb(203 213 225 / 10%), rgb(203 213 225 / 0%) 55%),
      linear-gradient(160deg, rgb(23 36 58 / 86%), rgb(6 10 22 / 86%));
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 22%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 60%);
    color: #e2e8f0;
    font-family: var(--font-sans, system-ui, sans-serif);
    text-align: left;
  }
  .equipment-label {
    grid-column: 1;
    grid-row: 1;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: #5eead4;
  }
  .equipment-name {
    grid-column: 1;
    grid-row: 2;
    overflow: hidden;
    max-width: 100%;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Two stacked chevrons say a tap moves on to the next tool. */
  .equipment-cycle {
    grid-column: 2;
    grid-row: 1 / span 2;
    width: 9px;
    height: 14px;
    background: #5eead4;
    clip-path: polygon(0 0, 100% 50%, 0 100%, 0 72%, 55% 50%, 0 28%);
  }
  .is-touch :global(.equipment-chip.hangar-chip) {
    bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 124px);
  }
  .is-touch :global(.hangar-chip .equipment-name) {
    font-size: 11px;
    letter-spacing: 0;
  }
  .is-touch :global(.equipment-chip:disabled) {
    opacity: 0.6;
  }
</style>
