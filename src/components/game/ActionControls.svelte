<script lang="ts">
  import CableIcon from '@lucide/svelte/icons/cable';
  import ChevronsRightIcon from '@lucide/svelte/icons/chevrons-right';
  import LockIcon from '@lucide/svelte/icons/lock';
  import LockOpenIcon from '@lucide/svelte/icons/lock-open';
  import OctagonPauseIcon from '@lucide/svelte/icons/octagon-pause';
  import PickaxeIcon from '@lucide/svelte/icons/pickaxe';
  import RadarIcon from '@lucide/svelte/icons/radar';
  import RocketIcon from '@lucide/svelte/icons/rocket';
  import SatelliteDishIcon from '@lucide/svelte/icons/satellite-dish';
  import WrenchIcon from '@lucide/svelte/icons/wrench';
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
  /** Each tool's phone pad: a one-word label that fits it, and an icon. */
  const TOOL_PADS = {
    mineral_scan: { label: 'Scan', icon: RadarIcon },
    survey_probe: { label: 'Probe', icon: SatelliteDishIcon },
    tow_cable: { label: 'Tow', icon: CableIcon },
    resource_tap: { label: 'Tap', icon: PickaxeIcon },
    boost_coupling: { label: 'Boost', icon: RocketIcon },
  } as const satisfies Record<HaulerUtilityId | ScoutUtilityId, unknown>;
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
      bind:ref={brake}
      class={['touch-brake', { 'is-pressed': view.braking }]}
      variant="outline"
      title={view.touchMode ? 'Brake: hold to slow to a stop' : 'Brake: hold to slow to a stop (S)'}
      aria-keyshortcuts={view.touchMode ? undefined : 'S'}
    >
      {#if view.touchMode}
        <OctagonPauseIcon aria-hidden="true" /><span class="pad-label">Brake</span>
      {:else}
        BRAKE<kbd class="dock-kbd">S</kbd>
      {/if}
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
          'is-idle': view.contourLock.disabled,
        },
      ]}
      aria-label={view.contourLock.label}
      aria-pressed={view.contourLock.active}
      aria-disabled={view.contourLock.disabled}
      disabled={view.contourLock.disabled}
      hidden={!view.touchMode}
      title={view.contourLock.name}
    >
      {#if view.contourLock.active}
        <LockIcon aria-hidden="true" /><span class="pad-label">Release</span>
      {:else}
        <LockOpenIcon aria-hidden="true" /><span class="pad-label">Lock</span>
      {/if}
    </Button>
    {#if view.touchMode && equipped}
      {@const pad = TOOL_PADS[equipped.id]}
      <!-- Phones fire by tapping the playfield and use the tool by tapping their ship; this pad shows the tool and its charge, and a tap switches to the next owned one. -->
      <Button
        id="equipment-chip"
        variant="outline"
        class={[
          'equipment-chip',
          {
            'is-active': view.ability.active,
            'is-cooling': view.ability.cooling && !view.ability.active,
            'is-idle': view.ability.unavailable,
          },
        ]}
        style={`--action-energy: ${view.ability.energy}`}
        onclick={cycleTool}
        disabled={view.ability.unavailable || nextTool === null}
        aria-label={nextTool
          ? `Equipment: ${equipped.name}. Tap to switch to ${nextTool.name}.`
          : `Equipment: ${equipped.name}.`}
      >
        <pad.icon aria-hidden="true" />
        <span class="pad-label">
          {pad.label}{#if nextTool}<ChevronsRightIcon class="pad-cycle" aria-hidden="true" />{/if}
        </span>
        <span class="pad-charge" aria-hidden="true"></span>
      </Button>
    {/if}
    {#if view.touchMode}
      <Button
        id="hangar-chip"
        variant="outline"
        class={['hangar-chip', { 'is-idle': view.ability.unavailable }]}
        onclick={onhangar}
        disabled={view.ability.unavailable}
        aria-label={`Hangar. Flying with ${view.fitted}.`}
      >
        <WrenchIcon aria-hidden="true" /><span class="pad-label">Hangar</span>
      </Button>
    {/if}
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
  /*
   * The phone's pads: one row of equal cells on the radar's baseline, left of it, so the thumb
   * finds each by place. Every state is a full slab: dim ink while a pad has nothing to do, crew
   * teal when it is ready, a lit body while it works, and a charge line that refills on cooldown.
   */
  .is-touch .action-dock {
    --pad-gap: 8px;
    position: absolute;
    left: 16px;
    bottom: max(20px, env(safe-area-inset-bottom, 0px));
    display: grid;
    /* The radar and its margins keep the right-hand side (hudLayout.ts). */
    grid-template-columns: repeat(3, minmax(48px, min(76px, calc((100vw - 170px) / 3))));
    gap: var(--pad-gap);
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
  .is-touch .action-dock > :global(button) {
    --hud-cut: 9px;
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    width: 100%;
    height: 60px;
    padding: 0 2px 4px;
    border: 0;
    border-radius: 0;
    opacity: 1;
    pointer-events: auto;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
    clip-path: polygon(
      var(--hud-cut) 0,
      100% 0,
      100% calc(100% - var(--hud-cut)),
      calc(100% - var(--hud-cut)) 100%,
      0 100%,
      0 var(--hud-cut)
    );
    background:
      linear-gradient(180deg, rgb(203 213 225 / 14%), rgb(203 213 225 / 0%) 55%),
      linear-gradient(160deg, rgb(27 42 68 / 96%), rgb(8 13 28 / 96%));
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 26%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 65%);
    color: #5eead4;
    font-family: var(--font-sans, system-ui, sans-serif);
  }
  /* Refits happen between flights, so the way into the hangar is a slimmer pad over the row. */
  .is-touch .action-dock > :global(button.hangar-chip) {
    flex-direction: row;
    grid-row: 1;
    grid-column: 1 / span 2;
    justify-self: start;
    gap: 6px;
    width: auto;
    height: 44px;
    padding: 0 14px 0 12px;
  }
  .is-touch .action-dock > :global(button.hangar-chip > svg) {
    width: 18px;
    height: 18px;
  }
  .is-touch .action-dock > :global(button > svg) {
    width: 24px;
    height: 24px;
    stroke-width: 2.2;
  }
  .pad-label {
    display: inline-flex;
    align-items: center;
    color: #f1f5f9;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
    line-height: 1;
  }
  .pad-label :global(.pad-cycle) {
    width: 12px;
    height: 12px;
    margin-right: -4px;
    color: #5eead4;
  }
  .pad-charge {
    position: absolute;
    left: 10px;
    right: 14px;
    bottom: 5px;
    height: 3px;
    background: linear-gradient(
      90deg,
      currentColor calc(var(--action-energy) * 100%),
      rgb(148 163 184 / 28%) 0
    );
  }
  .is-touch .action-dock > :global(button.is-idle) {
    color: #8ea0bb;
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 14%),
      inset -1.5px -1.5px 0 rgb(148 163 184 / 35%);
  }
  .is-touch .action-dock > :global(button.is-idle .pad-label) {
    color: #a9b8cf;
  }
  .is-touch .action-dock > :global(button.is-cooling) {
    color: #fdba74;
  }
  .is-touch .action-dock > :global(button.is-pressed),
  .is-touch .action-dock > :global(button.is-active) {
    background:
      linear-gradient(180deg, rgb(204 251 241 / 30%), rgb(204 251 241 / 0%) 60%),
      linear-gradient(160deg, rgb(20 130 120 / 98%), rgb(8 58 62 / 98%));
    box-shadow:
      inset 1px 1px 0 rgb(204 251 241 / 50%),
      inset -1.5px -1.5px 0 rgb(94 234 212 / 95%);
    color: #f0fdfa;
  }
  .is-touch .action-dock > :global(button.is-pressed) {
    transform: translateY(1px);
  }
  .is-desktop :global(.touch-ability),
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
  @media (min-width: 1360px) and (min-height: 860px) {
    .is-desktop .action-dock {
      padding: 8px 14px;
      gap: 10px;
    }
    .is-desktop :global(.touch-ability),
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

  .is-desktop :global(.is-pressed),
  .is-desktop :global(.is-active) {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .is-desktop :global(.is-unavailable) {
    opacity: 0.42;
  }
  .touch-controls :global(button:focus-visible) {
    outline: 2px solid var(--ring);
    outline-offset: 3px;
  }
  @media (orientation: landscape) and (max-height: 500px) {
    .is-touch .action-dock {
      bottom: max(12px, env(safe-area-inset-bottom, 0px));
    }
    .is-touch .action-dock > :global(button) {
      height: 52px;
    }
  }
</style>
