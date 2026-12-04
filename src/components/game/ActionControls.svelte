<script lang="ts">
  import { untrack } from 'svelte';
  import { LOCAL_STORAGE_KEYS } from '../../constants/user-preferences';
  import type { ActionControlsView, TouchActionElements } from '../../input/touchControls';
  import {
    activateObjectMenuAction,
    cycleObjectMenuTarget,
    dismissObjectMenu,
  } from '../../input/touchControls';
  import { getStoredItem, setStoredItem } from '../../utils/safeStorage';
  import Button from '../ui/button/button.svelte';

  let {
    view,
    mountActions,
    onselecttool,
  }: {
    view: ActionControlsView;
    mountActions: (elements: TouchActionElements) => () => void;
    onselecttool?: (slotIndex: number) => void;
  } = $props();
  let showHelp = $state(getStoredItem(LOCAL_STORAGE_KEYS.mobileFlightHelpDismissed) !== 'true');
  let showDesktopHelp = $state(
    getStoredItem(LOCAL_STORAGE_KEYS.desktopFlightHelpDismissed) !== 'true'
  );
  let ability = $state<HTMLButtonElement | null>(null);
  let contourLock = $state<HTMLButtonElement | null>(null);

  let fire = $state<HTMLButtonElement | null>(null);
  let stop = $state<HTMLButtonElement | null>(null);
  let shield = $state<HTMLButtonElement | null>(null);
  let objectMenuElement = $state<HTMLDivElement | null>(null);

  $effect(() => {
    const element = objectMenuElement;
    if (!element) {
      return;
    }
    const previous = document.activeElement;
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  });

  $effect(() => {
    const elements =
      ability && contourLock && fire && stop && shield
        ? { ability, contourLock, fire, stop, shield }
        : null;
    const mount = mountActions;
    if (elements) {
      return untrack(() => mount(elements));
    }
    return undefined;
  });

  const statusText = $derived(
    view.navigation?.status !== undefined && view.navigation.status.length > 0
      ? view.navigation.status
      : view.holding === true
        ? 'Hold for actions…'
        : ''
  );
</script>

<div
  id="touch-controls"
  class={['touch-controls', view.touchMode ? 'is-touch' : 'is-desktop']}
  hidden={!view.inPlay}
  aria-hidden={!view.inPlay}
>
  <div class="action-dock">
    {#if !view.touchMode && (view.tools?.length ?? 0) > 1}
      <div class="tool-slots" role="group" aria-label="Switch owned tools (Scroll wheel or 1–3)">
        {#each view.tools ?? [] as tool (tool.id)}
          <Button
            variant="outline"
            class={['tool-slot', { 'is-selected': tool.selected }]}
            aria-label={`Equip ${tool.name} (${tool.slot})`}
            aria-pressed={tool.selected}
            title={`${tool.name} — Scroll wheel or press ${tool.slot}`}
            onpointerdown={(event) => {
              if (event.pointerType !== 'touch' && event.button !== 0) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              onselecttool?.(tool.slot - 1);
            }}
            onclick={(event) => {
              event.stopPropagation();
              if (event.detail === 0) {
                onselecttool?.(tool.slot - 1);
              }
            }}><kbd class="dock-kbd">{tool.slot}</kbd><span>{tool.label}</span></Button
          >
        {/each}
      </div>
    {/if}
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
      aria-label={view.touchMode ? view.ability.name : `${view.ability.name} (E)`}
      aria-keyshortcuts={view.touchMode ? undefined : 'E'}
      aria-disabled={view.ability.disabled}
      title={view.touchMode ? view.ability.name : `${view.ability.name} (E)`}
      style={`--action-cool: ${view.ability.cooldownRatio}`}
      >{view.ability.label}{#if !view.touchMode}<kbd class="dock-kbd">E</kbd>{/if}</Button
    >
    <Button
      bind:ref={contourLock}
      id="touch-contour-lock"
      variant="outline"
      class={[
        'touch-contour-lock',
        {
          'is-pressed': view.contourLock.pressed,
          'is-active': view.contourLock.active,
          'is-unavailable': view.contourLock.disabled,
        },
      ]}
      aria-label={view.touchMode ? view.contourLock.name : `${view.contourLock.name} (Shift)`}
      aria-keyshortcuts={view.touchMode ? undefined : 'Shift'}
      aria-pressed={view.contourLock.active}
      aria-disabled={view.contourLock.disabled}
      disabled={view.contourLock.disabled}
      title={view.touchMode ? view.contourLock.name : `${view.contourLock.name} (Shift)`}
      >{view.contourLock.label}{#if !view.touchMode}<kbd class="dock-kbd">Shift</kbd>{/if}</Button
    >
    <Button
      bind:ref={fire}
      class="touch-fire"
      variant="outline"
      hidden={!view.touchMode}
      aria-label="Fire: tap for a shot, hold to charge, drag to aim">FIRE</Button
    >
    <Button
      bind:ref={stop}
      class="touch-stop"
      variant="outline"
      hidden={!view.touchMode && !view.navigation?.travelling}
      aria-label={view.touchMode ? 'Stop travelling' : 'Stop travelling (S)'}
      aria-keyshortcuts={view.touchMode ? undefined : 'S'}
      >STOP{#if !view.touchMode}<kbd class="dock-kbd">S</kbd>{/if}</Button
    >
    <Button
      bind:ref={shield}
      class="touch-shield"
      variant="outline"
      disabled={view.shield?.disabled}
      aria-label={view.touchMode ? 'Activate shield' : 'Activate shield (Q)'}
      aria-keyshortcuts={view.touchMode ? undefined : 'Q'}
      title={view.touchMode ? 'Activate shield' : 'Activate shield (Q)'}
      style={`--shield-cool: ${view.shield?.ratio ?? 0}`}
    >
      {view.shield?.active ? 'SHIELDED' : 'SHIELD'}
      {view.shield?.seconds || ''}{#if !view.touchMode}<kbd class="dock-kbd">Q</kbd>{/if}
    </Button>
  </div>
  {#if view.touchMode && showHelp}
    <div class="flight-help" role="group" aria-label="Mobile flight controls">
      <p>
        Tap to travel. Hold an object for actions. Tap Fire to shoot; hold to charge, drag to aim.
        Two fingers activate Shield. Swipe or tap your tool indicator to use it.
      </p>
      <Button
        onclick={() => {
          showHelp = false;
          setStoredItem(LOCAL_STORAGE_KEYS.mobileFlightHelpDismissed, 'true');
        }}>Got it</Button
      >
    </div>
  {:else if !view.touchMode && showDesktopHelp}
    <div class="flight-help desktop-flight-help" role="group" aria-label="Desktop flight controls">
      <p>
        Left-click to fly, drag to aim. Right-click objects to inspect, enter, or build. Scroll
        wheel swaps tools — or climbs contours while locked (Shift). Hold Space to charge your
        mining beam, E for your tool, Q for shield, WASD to override.
      </p>
      <Button
        onpointerdown={(event) => event.stopPropagation()}
        onclick={(event) => {
          event.stopPropagation();
          showDesktopHelp = false;
          setStoredItem(LOCAL_STORAGE_KEYS.desktopFlightHelpDismissed, 'true');
        }}>Got it</Button
      >
    </div>
  {/if}
  <p class={['travel-status', { 'has-status': statusText.length > 0 }]} aria-live="polite">
    {statusText}
  </p>
  {#if view.menu}
    <div
      bind:this={objectMenuElement}
      class="object-menu"
      role="group"
      aria-label={`${view.menu.target.name} actions`}
      style={`left: clamp(8px, ${view.menu.x + 20}px, calc(100% - 208px)); --object-menu-top: clamp(8px, ${view.menu.y - 80}px, calc(100% - 320px))`}
    >
      <span>{view.menu.target.name}</span>
      <Button onclick={cycleObjectMenuTarget}>Next visible object</Button>
      {#each view.menu.actions as item}
        <Button
          data-object-action={item.action}
          disabled={item.disabled}
          onclick={() => activateObjectMenuAction(item.action)}>{item.label}</Button
        >
      {/each}
      <Button onclick={dismissObjectMenu}>Cancel</Button>
    </div>
  {/if}
</div>

<style>
  .is-touch .action-dock {
    display: contents;
  }
  .is-desktop .action-dock {
    position: absolute;
    left: 50%;
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--card) 92%, transparent);
    border: 1px solid var(--border);
    box-shadow: 0 4px 16px rgb(0 0 0 / 28%);
    pointer-events: auto;
    max-width: calc(100% - 260px);
    flex-wrap: wrap;
  }
  .tool-slots {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-right: 6px;
    border-right: 1px solid var(--border);
  }
  .touch-controls :global(.tool-slot) {
    height: 36px;
    min-width: 0;
    padding: 0 8px;
    gap: 4px;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    pointer-events: auto;
  }
  .touch-controls :global(.tool-slot.is-selected) {
    border-color: var(--primary);
    background: var(--accent);
    color: var(--accent-foreground);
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
  .tool-slots .dock-kbd {
    margin-left: 0;
    padding: 0 4px;
    font-size: 0.62rem;
  }
  .is-touch :global(.touch-fire),
  .is-touch :global(.touch-stop),
  .is-touch :global(.touch-shield) {
    position: absolute;
    pointer-events: auto;
    touch-action: none;
    min-width: 56px;
    min-height: 48px;
    bottom: max(20px, env(safe-area-inset-bottom, 0px));
  }
  .is-touch :global(.touch-fire) {
    right: 16px;
    width: 72px;
    height: 72px;
    border-radius: 50%;
  }
  .is-touch :global(.touch-stop) {
    left: 16px;
  }
  .is-touch :global(.touch-shield) {
    left: 16px;
    bottom: max(108px, calc(env(safe-area-inset-bottom, 0px) + 108px));
    background: conic-gradient(var(--accent) calc(var(--shield-cool) * 360deg), var(--card) 0);
  }
  .flight-help {
    position: absolute;
    top: 20%;
    left: 10%;
    width: 80%;
    padding: 12px;
    border-radius: 8px;
    background: var(--card);
    color: var(--foreground);
    pointer-events: auto;
    font-size: 13px;
  }
  .desktop-flight-help {
    top: 68px;
    left: 50%;
    transform: translateX(-50%);
    width: min(520px, calc(100% - 48px));
    display: flex;
    align-items: center;
    gap: 12px;
    border: 1px solid var(--border);
    box-shadow: 0 4px 16px rgb(0 0 0 / 28%);
  }
  .desktop-flight-help p {
    margin: 0;
    line-height: 1.45;
  }
  .travel-status {
    position: absolute;
    bottom: 170px;
    left: 16px;
    max-width: 65%;
    font-size: 12px;
    color: var(--foreground);
  }
  .is-desktop .travel-status {
    left: 50%;
    bottom: max(76px, calc(env(safe-area-inset-bottom, 0px) + 76px));
    transform: translateX(-50%);
    max-width: min(560px, 80vw);
    text-align: center;
    margin: 0;
  }
  .is-desktop .travel-status.has-status {
    padding: 4px 10px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--card) 92%, transparent);
    border: 1px solid var(--border);
  }
  .object-menu {
    position: absolute;
    top: var(--object-menu-top);
    z-index: 30;
    width: 200px;
    max-height: calc(100% - var(--object-menu-top) - 8px);
    overflow-y: auto;
    display: grid;
    gap: 4px;
    padding: 8px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    pointer-events: auto;
  }
  .is-desktop .object-menu {
    top: min(var(--object-menu-top), max(8px, calc(100% - 448px)));
    max-height: calc(100% - min(var(--object-menu-top), max(8px, calc(100% - 448px))) - 76px);
  }
  .object-menu :global(button) {
    min-height: 44px;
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
  .is-touch :global(.touch-ability),
  .is-touch :global(.touch-contour-lock) {
    --action-cool: 0;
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
  .is-touch :global(.touch-ability) {
    right: max(16px, env(safe-area-inset-right, 0px));
    z-index: 2;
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
  .is-desktop :global(.touch-ability),
  .is-desktop :global(.touch-contour-lock),
  .is-desktop :global(.touch-shield),
  .is-desktop :global(.touch-stop) {
    --action-cool: 0;
    position: static;
    transform: none;
    pointer-events: auto;
    user-select: none;
    height: 40px;
    min-width: 0;
    padding: 0 12px;
    border-radius: 8px;
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    white-space: nowrap;
    color: var(--foreground);
    background: color-mix(in srgb, var(--card) 95%, transparent);
    border: 1px solid var(--border);
  }
  .is-desktop :global(.touch-shield) {
    background: linear-gradient(
      to right,
      color-mix(in srgb, var(--accent) 45%, transparent) calc(var(--shield-cool) * 100%),
      color-mix(in srgb, var(--card) 95%, transparent) 0
    );
  }
  .is-desktop :global(.touch-ability.is-cooling) {
    opacity: 0.7;
    background: linear-gradient(
      to right,
      color-mix(in srgb, currentColor 25%, transparent) calc(var(--action-cool) * 100%),
      color-mix(in srgb, var(--card) 95%, transparent) 0
    );
  }
  .touch-controls :global(.touch-contour-lock.is-active) {
    border-color: var(--primary);
    color: var(--primary-foreground);
    background: var(--primary);
  }
  .touch-controls :global(.touch-contour-lock:disabled) {
    cursor: not-allowed;
  }
  .touch-controls :global(.is-pressed),
  .touch-controls :global(.is-active) {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .is-touch :global(.touch-ability.is-cooling) {
    opacity: 0.58;
    background: conic-gradient(
      color-mix(in srgb, currentColor 45%, transparent) calc(var(--action-cool) * 360deg),
      var(--card) 0
    );
  }
  .touch-controls :global(.is-unavailable) {
    opacity: 0.42;
  }
  .touch-controls :global(button:focus-visible) {
    outline: 2px solid var(--ring);
    outline-offset: 3px;
  }
  @media (orientation: landscape) and (max-height: 500px) {
    .is-touch :global(.touch-ability),
    .is-touch :global(.touch-contour-lock) {
      width: 140px;
      height: 48px;
      bottom: calc(max(12px, env(safe-area-inset-bottom, 0px)) + 8px);
      font-size: 0.5rem;
    }
    .is-touch :global(.touch-ability) {
      width: 48px;
      right: max(20px, env(safe-area-inset-right, 0px));
    }
  }
  .is-touch :global(.touch-ability) {
    height: 44px;
    min-width: 0;
    padding: 0 3px;
    font-size: 10px;
    letter-spacing: 0.02em;
    border-radius: 6px;
    top: var(--mobile-controls-top);
    bottom: auto;
    right: auto;
    width: var(--action-width);
    left: calc(var(--action-left) + (var(--action-width) + 6px) * 3);
  }
</style>
