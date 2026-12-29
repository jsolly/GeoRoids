<script lang="ts">
  import BanIcon from '@lucide/svelte/icons/ban';
  import CableIcon from '@lucide/svelte/icons/cable';
  import ChevronsRightIcon from '@lucide/svelte/icons/chevrons-right';
  import FlameIcon from '@lucide/svelte/icons/flame';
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
  /** Each tool's key: a one-word label that fits it, and an icon. */
  const TOOL_PADS = {
    mineral_scan: { label: 'Scan', icon: RadarIcon },
    survey_probe: { label: 'Probe', icon: SatelliteDishIcon },
    tow_cable: { label: 'Tow', icon: CableIcon },
    resource_tap: { label: 'Tap', icon: PickaxeIcon },
    boost_coupling: { label: 'Boost', icon: RocketIcon },
  } as const satisfies Record<HaulerUtilityId | ScoutUtilityId, unknown>;
  /** What E does for now in place of the equipped tool (`readAbilityChrome`), in one word. */
  const FOR_NOW: Record<string, string> = {
    'Recall line': 'Recall',
    'Release rock': 'Release',
    'Ignite boost': 'Ignite',
    'Build furnace': 'Build',
  };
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
  /** Contour Lock's word never changes, so its picture says the state: held, free, or kept off by something. */
  let LockStateIcon = $derived(
    view.contourLock.active ? LockIcon : view.contourLock.blocked ? BanIcon : LockOpenIcon
  );
  let equippedIndex = $derived(view.tools.findIndex((tool) => tool.selected));
  let equipped = $derived(view.tools[equippedIndex] ?? view.tools[0]);
  let AbilityIcon = $derived(
    view.ability.name === 'Build furnace'
      ? FlameIcon
      : TOOL_PADS[equipped?.id ?? 'mineral_scan'].icon
  );
  let abilityWord = $derived(
    FOR_NOW[view.ability.name] ?? TOOL_PADS[equipped?.id ?? 'mineral_scan'].label
  );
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
  /**
   * The phone's tool pad does what it says: what the tool does for now, such as letting go of the rock
   * on the cable, or with nothing in hand the switch to the next tool.
   */
  function pressToolPad(): void {
    if (view.ability.contextual) {
      ability?.click();
    } else {
      cycleTool();
    }
  }
  /**
   * A browser makes no click of a tap while another finger is down, and in flight one usually is:
   * it steers. So these pads act as their own finger lifts, and swallow the click a lone tap would
   * send after it, which over the hangar's pad would land on the hangar.
   */
  function tapPad(event: TouchEvent & { currentTarget: HTMLElement }, act: () => void): void {
    event.preventDefault();
    const pad = event.currentTarget.getBoundingClientRect();
    const over = Array.from(event.changedTouches).some(
      ({ clientX: x, clientY: y }) =>
        x >= pad.left && x <= pad.right && y >= pad.top && y <= pad.bottom
    );
    if (over && !view.ability.unavailable) {
      act();
    }
  }
</script>

{#snippet key(cap: string)}
  {#if !view.touchMode}<kbd class="dock-kbd" aria-hidden="true">{cap}</kbd>{/if}
{/snippet}

<div
  id="touch-controls"
  class={['touch-controls', view.touchMode ? 'is-touch' : 'is-desktop']}
  hidden={!view.inPlay}
  aria-hidden={!view.inPlay}
>
  <div class={['action-dock', { 'is-seen-through': view.seenThrough }]}>
    <Button
      bind:ref={ability}
      id="touch-ability"
      variant="outline"
      class={[
        'hud-slab touch-ability',
        {
          'is-ready': view.ability.ready,
          'is-pressed': view.ability.pressed,
          'is-active': view.ability.active,
          'is-cooling': view.ability.cooling && !view.ability.active,
          'is-idle': view.ability.unavailable,
        },
      ]}
      hidden={view.touchMode}
      aria-disabled={view.ability.disabled}
      aria-keyshortcuts="E"
      title={`${view.ability.name} (E). Scroll to switch tools.`}
      style={`--action-energy: ${view.ability.energy}`}
    >
      <AbilityIcon aria-hidden="true" />
      {#key view.toolCycle.count}<span
          class={[
            'pad-label',
            view.toolCycle.count > 0 &&
              (view.toolCycle.changed ? 'is-switched' : 'is-switch-blocked'),
          ]}
          aria-hidden="true"
        >
          {abilityWord}
        </span>{/key}<span class="tool-name sr-only">{view.ability.name.toUpperCase()}</span><kbd
        class="dock-kbd"
        aria-hidden="true"
      >
        E
      </kbd><span class="pad-charge" aria-hidden="true"></span>
    </Button>
    <Button
      bind:ref={brake}
      class={['hud-slab touch-brake', { 'is-pressed': view.braking }]}
      variant="outline"
      title={view.touchMode ? 'Brake: hold to slow to a stop' : 'Brake: hold to slow to a stop (S)'}
      aria-keyshortcuts={view.touchMode ? undefined : 'S'}
    >
      <OctagonPauseIcon aria-hidden="true" /><span class="pad-label">Brake</span>{@render key('S')}
    </Button>
    <Button
      bind:ref={contourLock}
      id="touch-contour-lock"
      variant="outline"
      class={[
        'hud-slab touch-contour-lock',
        {
          'is-pressed': view.contourLock.pressed,
          'is-active': view.contourLock.active,
          'is-idle': !view.contourLock.lit,
        },
      ]}
      aria-label="Contour Lock"
      aria-pressed={view.contourLock.active}
      aria-disabled={view.contourLock.disabled}
      aria-keyshortcuts={view.touchMode ? undefined : 'Shift'}
      title={view.contourLock.name}
    >
      <LockStateIcon aria-hidden="true" /><span class="pad-label">Lock</span>{@render key('Shift')}
    </Button>
    {#if view.touchMode && equipped}
      <!-- Phones fire by tapping the playfield and use the tool by tapping their ship; this pad shows the tool and its charge, and a tap switches to the next owned one. While the tool has something in hand it says what comes next, as the desktop key does, and does it. -->
      <Button
        id="equipment-chip"
        variant="outline"
        class={[
          'hud-slab equipment-chip',
          {
            'is-active': view.ability.active,
            'is-cooling': view.ability.cooling && !view.ability.active,
            'is-idle': view.ability.unavailable,
          },
        ]}
        style={`--action-energy: ${view.ability.energy}`}
        onclick={pressToolPad}
        ontouchend={(event) => tapPad(event, pressToolPad)}
        disabled={view.ability.unavailable || !(view.ability.contextual || nextTool)}
        aria-label={view.ability.contextual
          ? view.ability.name
          : nextTool
            ? `Equipment: ${equipped.name}. Tap to switch to ${nextTool.name}.`
            : `Equipment: ${equipped.name}.`}
      >
        <AbilityIcon aria-hidden="true" />
        <span class="pad-label">
          {abilityWord}{#if nextTool && !view.ability.contextual}<ChevronsRightIcon
              class="pad-cycle"
              aria-hidden="true"
            />{/if}
        </span>
        <span class="pad-charge" aria-hidden="true"></span>
      </Button>
    {/if}
    <Button
      id={view.touchMode ? 'hangar-chip' : 'hangar-dock'}
      variant="outline"
      class={['hud-slab hangar-key', { 'is-idle': view.ability.unavailable }]}
      onclick={onhangar}
      ontouchend={view.touchMode ? (event) => tapPad(event, onhangar) : undefined}
      disabled={view.ability.unavailable}
      aria-label={view.touchMode ? `Hangar. Flying with ${view.fitted}.` : 'Hangar'}
      aria-keyshortcuts={view.touchMode ? undefined : 'H'}
      title={view.touchMode ? undefined : `Hangar (H). Flying with ${view.fitted}.`}
    >
      <WrenchIcon aria-hidden="true" /><span class="pad-label">Hangar</span>{@render key('H')}
    </Button>
  </div>
</div>

<style>
  /*
   * The ship's four keys: two rows of two equal tiles in the corner opposite the radar, the same on a
   * phone and on a desktop, so each is found by place and the lane under the ship stays open for
   * whatever flies in along it. Every tile is a picture and a word; a desktop's adds its key. Dim ink
   * while a tile has nothing to do, crew teal when it is ready, a lit outline while it works, and a
   * charge line that refills on cooldown.
   */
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
  .action-dock {
    position: absolute;
    display: grid;
    gap: 8px;
  }
  .is-touch .action-dock {
    left: 16px;
    bottom: max(20px, env(safe-area-inset-bottom, 0px));
    /* Half the open lane, the margin and the gap come off the left half (hudLayout.ts). */
    grid-template-columns: repeat(2, minmax(48px, min(76px, calc((50vw - 59px) / 2))));
  }
  /* One HUD unit is `--hud-scale` pixels, so the keys grow with the panels on a large screen:
     `DESKTOP.dock` in hudLayout.ts holds these sizes. */
  .is-desktop .action-dock {
    --unit: calc(var(--hud-scale, 1) * 1px);
    left: calc(16 * var(--unit));
    bottom: calc(16 * var(--unit));
    gap: calc(8 * var(--unit));
    grid-template-columns: repeat(2, calc(94 * var(--unit)));
  }
  .action-dock > :global(button) {
    --hud-cut: 9px;
    --action-energy: 1;
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    width: 100%;
    height: 60px;
    min-width: 0;
    padding: 0 2px 4px;
    opacity: 1;
    pointer-events: auto;
    user-select: none;
    -webkit-user-select: none;
    color: #5eead4;
    font-family: var(--font-display);
    transition: background 160ms linear;
  }
  .is-touch .action-dock > :global(button) {
    touch-action: none;
    -webkit-touch-callout: none;
    -webkit-tap-highlight-color: transparent;
  }
  /* A desktop tile is wider: the picture over the word on the left, the key in the right corner. */
  .is-desktop .action-dock > :global(button) {
    align-items: flex-start;
    gap: calc(5 * var(--unit));
    height: calc(58 * var(--unit));
    padding: 0 calc(10 * var(--unit)) calc(4 * var(--unit)) calc(12 * var(--unit));
  }
  /*
   * A danger, a goal or a crewmate is behind the keys: their glass goes to half strength, and the
   * picture and the word on each keep a dark ground of their own, cut close to them as the canvas
   * panels cut theirs (`writeOn`). No blur: see the lit key below.
   */
  .action-dock.is-seen-through > :global(button) {
    --ground: rgb(4 8 20 / 94%);
    background: rgb(6 10 22 / 50%);
  }
  .action-dock.is-seen-through > :global(button > svg) {
    border-radius: 50%;
    background: var(--ground);
    box-shadow: 0 0 0 3px var(--ground);
  }
  .action-dock.is-seen-through .pad-label {
    text-shadow:
      0 -1.5px var(--ground),
      0 1.5px var(--ground),
      -1.5px 0 var(--ground),
      1.5px 0 var(--ground),
      0 -3px var(--ground),
      2.1px -2.1px var(--ground),
      3px 0 var(--ground),
      2.1px 2.1px var(--ground),
      0 3px var(--ground),
      -2.1px 2.1px var(--ground),
      -3px 0 var(--ground),
      -2.1px -2.1px var(--ground);
  }
  .action-dock.is-seen-through .dock-kbd {
    background: var(--ground);
  }
  /* Refits happen between flights, so the hangar takes the far corner over the brake. */
  .action-dock > :global(button.hangar-key) {
    order: -2;
  }
  .action-dock > :global(button.touch-contour-lock) {
    order: -1;
  }
  .action-dock > :global(button.touch-brake) {
    order: 0;
  }
  .action-dock > :global(button.touch-ability) {
    order: 1;
  }
  .action-dock > :global(button > svg) {
    width: 24px;
    height: 24px;
    stroke-width: 2.2;
  }
  .is-desktop .action-dock > :global(button > svg) {
    width: calc(25 * var(--unit));
    height: calc(25 * var(--unit));
  }
  .pad-label {
    display: inline-flex;
    align-items: center;
    color: #f1f5f9;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.02em;
    line-height: 1;
  }
  .is-desktop .pad-label {
    font-size: calc(14 * var(--unit));
  }
  .pad-label :global(.pad-cycle) {
    width: 12px;
    height: 12px;
    margin-right: -4px;
    color: #5eead4;
  }
  .dock-kbd {
    position: absolute;
    top: calc(9 * var(--unit));
    right: calc(9 * var(--unit));
    min-width: calc(21 * var(--unit));
    padding: calc(3 * var(--unit)) calc(5 * var(--unit));
    border: 1px solid rgb(148 163 184 / 45%);
    border-bottom-width: 2px;
    /* Square like the tile it sits in. A solid box with both a border and round corners is a shader
       of its own, and these were the only ones in play: they held it 0.2 s as a ship landed. */
    border-radius: 0;
    background: rgb(3 7 18 / 72%);
    color: #dbe4f0;
    font-family: var(--font-display);
    font-size: calc(13 * var(--unit));
    font-weight: 700;
    letter-spacing: 0;
    line-height: 1;
    text-align: center;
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
  .is-desktop .action-dock > :global(button:hover:not(:disabled)) {
    --hud-rim: #5eead4;
    color: #99f6e4;
  }
  .action-dock > :global(button.is-idle) {
    --hud-rim: rgb(148 163 184 / 35%);
    color: #8ea0bb;
  }
  .action-dock > :global(button.is-idle .pad-label) {
    color: #a9b8cf;
  }
  .action-dock > :global(button.is-cooling) {
    color: #fdba74;
  }
  .action-dock > :global(button.is-pressed),
  .action-dock > :global(button.is-active) {
    --hud-rim: #5eead4;
    box-shadow: inset 0 0 0 2px #5eead4;
    color: #99f6e4;
  }
  /*
   * A lit key's light, falling off as an inset shadow blurred by 14px does. The first blurred
   * shadow of a session holds the page for about half a second while the browser builds its
   * shaders, and that was the moment a pilot first caught a rail.
   */
  .action-dock > :global(button.is-pressed)::before,
  .action-dock > :global(button.is-active)::before {
    --light:
      rgb(45 212 191 / 17.3%), rgb(45 212 191 / 7.7%) 4.5px, rgb(45 212 191 / 2.4%) 9px,
      transparent 16px;
    content: '';
    position: absolute;
    inset: 2px;
    z-index: -1;
    background:
      linear-gradient(0deg, var(--light)), linear-gradient(90deg, var(--light)),
      linear-gradient(180deg, var(--light)), linear-gradient(270deg, var(--light));
  }
  .action-dock > :global(button.is-pressed) {
    transform: translateY(1px);
  }
  /* Each scroll answers on the key: the new tool slides in, or the only one shakes. */
  .pad-label.is-switched {
    animation: tool-switched 260ms ease-out;
  }
  .pad-label.is-switch-blocked {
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
    .pad-label.is-switched,
    .pad-label.is-switch-blocked {
      animation: tool-switch-flash 320ms ease-out;
    }
  }
  @keyframes tool-switch-flash {
    from {
      color: var(--primary);
    }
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
