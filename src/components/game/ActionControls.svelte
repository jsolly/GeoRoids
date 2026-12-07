<script lang="ts">
  import { untrack } from 'svelte';
  import type { ActionControlsView, TouchActionElements } from '../../input/touchControls';
  import Button from '../ui/button/button.svelte';

  let {
    view,
    mountActions,
  }: {
    view: ActionControlsView;
    mountActions: (elements: TouchActionElements) => () => void;
  } = $props();
  let ability = $state<HTMLButtonElement | null>(null);
  let contourLock = $state<HTMLButtonElement | null>(null);

  let fire = $state<HTMLButtonElement | null>(null);
  let brake = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    const elements =
      ability && contourLock && fire && brake ? { ability, contourLock, fire, brake } : null;
    const mount = mountActions;
    if (elements) {
      return untrack(() => mount(elements));
    }
    return undefined;
  });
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
      aria-disabled={view.ability.disabled}
      aria-keyshortcuts={view.touchMode ? undefined : 'E'}
      title={view.touchMode
        ? view.ability.name
        : `${view.ability.name} (E). Scroll to switch tools.`}
      style={`--action-cool: ${view.ability.cooldownRatio}; --action-energy: ${view.ability.energy}`}
      >{#if view.touchMode}{view.ability.label}{:else}{#key view.toolCycle.count}<span
            class={[
              'tool-name',
              view.toolCycle.count > 0 &&
                (view.toolCycle.changed ? 'is-switched' : 'is-switch-blocked'),
            ]}>{view.ability.name.toUpperCase()}</span
          >{/key}<kbd class="dock-kbd">E</kbd
        >{#if view.ability.cooling && !view.ability.active}<span
            class="recharge-ring"
            aria-hidden="true"
          ></span>{/if}{/if}</Button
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
      aria-pressed={view.contourLock.active}
      aria-disabled={view.contourLock.disabled}
      disabled={view.contourLock.disabled}
      hidden={!view.touchMode}
      title={view.contourLock.name}>{view.contourLock.label}</Button
    >
    <Button
      bind:ref={fire}
      class="touch-fire"
      variant="outline"
      hidden={!view.touchMode}
      aria-label="Fire: tap for a shot, hold to charge">FIRE</Button
    >
    <Button
      bind:ref={brake}
      class={['touch-brake', { 'is-pressed': view.braking }]}
      variant="outline"
      title={view.touchMode ? 'Brake: hold to slow to a stop' : 'Brake: hold to slow to a stop (S)'}
      aria-keyshortcuts={view.touchMode ? undefined : 'S'}
      >BRAKE{#if !view.touchMode}<kbd class="dock-kbd">S</kbd>{/if}</Button
    >
  </div>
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
  .is-touch :global(.touch-fire),
  .is-touch :global(.touch-brake) {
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
  .is-desktop :global(.touch-brake) {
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
  .is-desktop :global(.touch-ability) {
    --action-energy: 1;
    position: relative;
    min-width: 10.5rem;
    justify-content: center;
  }
  .is-desktop :global(.touch-ability.is-cooling),
  .is-desktop :global(.touch-ability[aria-disabled='true']) {
    color: color-mix(in srgb, var(--foreground) 50%, transparent);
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
