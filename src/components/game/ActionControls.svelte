<script lang="ts">
  import { untrack } from 'svelte';
  import type { ActionControlsView, TouchActionElements } from '../../input/touchControls';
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
  let ability = $state<HTMLButtonElement | null>(null);
  let contourLock = $state<HTMLButtonElement | null>(null);

  let fire = $state<HTMLButtonElement | null>(null);
  let brake = $state<HTMLButtonElement | null>(null);
  let shield = $state<HTMLButtonElement | null>(null);
  $effect(() => {
    const elements =
      ability && contourLock && fire && brake && shield
        ? { ability, contourLock, fire, brake, shield }
        : null;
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
    {#if !view.touchMode && (view.tools?.length ?? 0) > 1}
      <div class="tool-slots" role="group" aria-label="Switch owned tools (Scroll wheel or 1–3)">
        {#each view.tools ?? [] as tool (tool.id)}
          <Button
            variant="outline"
            class={['tool-slot', { 'is-selected': tool.selected }]}
            aria-keyshortcuts={String(tool.slot)}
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
      aria-disabled={view.ability.disabled}
      title={view.touchMode ? view.ability.name : `${view.ability.name} (right-click)`}
      style={`--action-cool: ${view.ability.cooldownRatio}`}
      >{view.ability.label}{#if !view.touchMode}<kbd class="dock-kbd">Right-click</kbd>{/if}</Button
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
    <Button
      bind:ref={shield}
      class="touch-shield"
      variant="outline"
      disabled={view.shield?.disabled}
      aria-keyshortcuts={view.touchMode ? undefined : 'Q'}
      title={view.touchMode ? 'Activate shield' : 'Activate shield (Q)'}
      style={`--shield-cool: ${view.shield?.ratio ?? 0}`}
    >
      {view.shield?.active ? 'SHIELDED' : 'SHIELD'}
      {view.shield?.seconds || ''}{#if !view.touchMode}<kbd class="dock-kbd">Q</kbd>{/if}
    </Button>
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
  .is-touch :global(.touch-brake),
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
  .is-touch :global(.touch-brake) {
    left: 16px;
  }
  .is-touch :global(.touch-shield) {
    left: 16px;
    bottom: max(108px, calc(env(safe-area-inset-bottom, 0px) + 108px));
    background: conic-gradient(var(--accent) calc(var(--shield-cool) * 360deg), var(--card) 0);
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
