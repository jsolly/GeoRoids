<script lang="ts">
  import CrossIcon from '@lucide/svelte/icons/cross';
  import { onDestroy } from 'svelte';
  import { COOPERATIVE } from '../../../shared/cooperativeRules';
  import type { CrewAction } from '../../../shared-types';
  import { isShortcut } from '../../input/shortcut';
  import type { CrewRescueView } from '../../runtime/crewRescue';
  import Button from '../ui/button/button.svelte';

  let {
    view,
    act,
  }: {
    view: CrewRescueView;
    act: (action: CrewAction) => void;
  } = $props();
  /** The rescue window as cells, like every gauge of the HUD: one goes out every tenth of it. */
  const WINDOW_CELLS = Array.from({ length: 10 }, (_, cell) => cell);
  let requestedTarget = $state<string | null>(null);
  /** The finger or mouse button holding Revive; the thumb that steers may lift without ending it. */
  let holdingPointer: number | null = null;
  const active = $derived(view.reviveSeconds !== null);
  const shown = $derived(view.downedSeconds === null && (view.canWithdraw || view.target !== null));
  /** Who is on the way, in one line that only changes when the answer does. */
  const hope = $derived.by(() => {
    if (!view.rescuer) {
      return 'No crewmate can reach you';
    }
    switch (view.rescuer.state) {
      case 'reviving':
        return 'is reviving you';
      case 'coming':
        return 'is on the way';
      default:
        return 'is nearest';
    }
  });
  $effect(() => {
    // Target loss must release the external action, including an unacknowledged request.
    if (requestedTarget && view.target?.id !== requestedTarget) {
      release();
    }
  });
  function release() {
    if (requestedTarget || active) {
      requestedTarget = null;
      holdingPointer = null;
      act({ kind: 'release' });
    }
  }
  function start() {
    if (!view.target) {
      return;
    }
    requestedTarget = view.target.id;
    act({ kind: 'revive', targetId: view.target.id });
  }
  function begin(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    holdingPointer = event.pointerId;
    start();
  }
  function activate(event: MouseEvent) {
    // Pointer activation is the hold above; keyboard and assistive clicks toggle.
    if (event.detail !== 0) {
      return;
    }
    if (active) {
      release();
    } else {
      start();
    }
  }
  function releasePointer(event: PointerEvent) {
    if (event.pointerId === holdingPointer) {
      release();
    }
  }
  onDestroy(release);
</script>

<svelte:window
  onpointerup={releasePointer}
  onpointercancel={releasePointer}
  onblur={release}
  onkeydown={(event) => {
    // Turning cancels a revive; holding the brake (S/Down) is how a pilot stays beside the crewmate.
    if (!isShortcut(event) && ['a', 'd', 'ArrowLeft', 'ArrowRight'].includes(event.key)) release();
  }}
  onpointerdown={(event) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-revive]')) release();
  }}
/>
<svelte:document onvisibilitychange={release} />
{#if view.downedSeconds !== null}<section
    class={['rescue-panel hud-slab', { 'is-reviving': view.rescuer?.state === 'reviving' }]}
    aria-label="Hull down"
  >
    <span class="rescue-clock" role="timer" aria-label="Seconds left for a rescue">
      {view.downedSeconds}
    </span>
    <span class="rescue-window" aria-hidden="true">
      {#each WINDOW_CELLS as cell (cell)}<i class={{ 'is-left': view.downedLeft * 10 > cell }}
        ></i>{/each}
    </span>
    <h2>Hull down</h2>
    <p class="rescue-hope">
      <span role="status">
        {#if view.rescuer}<b style={`color: ${view.rescuer.color}`}>{view.rescuer.name}</b>{/if}
        {hope}
      </span>
      {#if view.rescuer && view.rescuer.state !== 'reviving'}<span class="rescue-range">
          {view.rescuer.range}
        </span>{/if}
    </p>
    <Button
      variant="outline"
      class={['rescue-key', { 'is-only-hope': !view.rescuer }]}
      onclick={() => act({ kind: 'give-up' })}
    >
      {view.rescuer ? 'Give up and respawn' : 'Respawn now'}
    </Button>
  </section>{:else if shown}<div class="crew-controls">
    {#if view.canWithdraw}<Button
        variant="outline"
        class="crew-action hud-slab"
        onclick={() => act({ kind: 'withdraw-supply' })}
      >
        Tow supply · {view.shipmentValue} ore
      </Button>{/if}
    {#if view.target}
      <Button
        variant="outline"
        class={['crew-action rescue-action hud-slab', { 'is-reviving': active }]}
        style={`--revive: ${COOPERATIVE.reviveMs}ms`}
        data-revive
        aria-pressed={active}
        aria-describedby="revive-help"
        onpointerdown={begin}
        onclick={activate}
        onblur={release}
      >
        <CrossIcon aria-hidden="true" />
        <span class="action-words">
          <b>{active ? 'Reviving' : 'Revive'} {view.target.name}</b>
          <small>{active ? `${view.reviveSeconds}s, keep holding` : 'Press and hold'}</small>
        </span>
      </Button>
      <span id="revive-help" class="sr-only">
        Hold the button, or activate it to start or cancel rescue.
      </span>
    {/if}
  </div>{/if}

<style>
  /*
   * Your own hull is down: the rescue panel stands centred at the foot of the screen, low enough
   * that the crew closing in on the wreck stay in sight. `rescueRect` in
   * `src/rendering/hud/hudLayout.ts` keeps the HUD's words and marks off it. It is cut and
   * lit like the HUD's own slabs: the seconds left are its largest word, over the rescue window as a
   * row of cells, and beside them who is coming and the one key. It turns green while they revive you.
   */
  .rescue-panel {
    --hud-cut: 16px;
    --hud-rim: rgb(251 191 36 / 95%);
    --rescue-ink: #fbbf24;
    position: absolute;
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
    left: 50%;
    z-index: 25;
    display: grid;
    grid-template: auto auto 1fr / 92px auto;
    column-gap: 18px;
    align-items: center;
    width: min(340px, calc(100% - 24px));
    padding: 14px 18px 14px 20px;
    transform: translateX(-50%);
    font-family: var(--font-display);
  }
  .rescue-panel.is-reviving {
    --hud-rim: rgb(74 222 128 / 95%);
    --rescue-ink: #4ade80;
  }
  .rescue-clock {
    grid-area: 1 / 1 / 3 / 2;
    justify-self: center;
    color: #fff7e6;
    font-size: 62px;
    font-variant-numeric: tabular-nums;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 0.95;
  }
  .rescue-window {
    grid-area: 3 / 1;
    display: flex;
    gap: 2px;
    height: 9px;
  }
  .rescue-window i {
    flex: 1;
    background: rgb(148 163 184 / 22%);
  }
  .rescue-window i.is-left {
    background: var(--rescue-ink);
  }
  .rescue-panel h2 {
    grid-area: 1 / 2;
    margin: 0;
    color: var(--rescue-ink);
    font-size: 19px;
    font-weight: 800;
    letter-spacing: 0.1em;
    line-height: 1.15;
    text-transform: uppercase;
  }
  .rescue-panel .rescue-hope {
    grid-area: 2 / 2;
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    margin: 3px 0 9px;
    color: #e2e8f0;
    font-size: 14.5px;
    letter-spacing: 0;
    line-height: 1.3;
    text-align: left;
  }
  .rescue-range {
    color: #fff7e6;
    font-size: 1.12em;
    line-height: 1.16;
    font-variant-numeric: tabular-nums;
    font-weight: 800;
  }
  /* Cut at the same corners as the slab it is set into. */
  .rescue-panel :global(.rescue-key) {
    grid-area: 3 / 2;
    width: 100%;
    height: 40px;
    border: 0;
    border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: #2b3c58;
    box-shadow:
      inset 1px 1px 0 rgb(226 232 240 / 30%),
      inset -1.5px -1.5px 0 rgb(251 191 36 / 70%);
    color: #fff7e6;
    font-size: 14.5px;
    font-weight: 700;
  }
  .rescue-panel :global(.rescue-key:hover:not(:disabled)) {
    background: #3a5075;
  }
  /* Nobody left to wait for: the way back into the fight is the thing to press. */
  .rescue-panel :global(.is-only-hope) {
    background: #fbbf24;
    color: #1c0f02;
    font-weight: 800;
  }
  .rescue-panel :global(.is-only-hope:hover:not(:disabled)) {
    background: #fcd34d;
  }
  @media (max-width: 600px) {
    .rescue-panel {
      /* Over the pads. */
      bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 142px);
    }
  }
  @media (max-height: 500px) {
    .rescue-panel {
      /* A phone on its side: midway between the pads (176px) and the radar (124px). */
      top: calc(50% + 40px);
      bottom: auto;
      left: calc(50% + 70px);
      width: min(320px, calc(100% - 404px));
      grid-template-columns: 70px auto;
      column-gap: 14px;
      padding: 9px 14px;
    }
    .rescue-clock {
      font-size: 48px;
    }
    .rescue-panel h2 {
      font-size: 16px;
    }
    .rescue-panel .rescue-hope {
      margin: 1px 0 5px;
      font-size: 13px;
    }
    .rescue-panel :global(.rescue-key) {
      height: 36px;
      font-size: 13px;
    }
  }
  /*
   * A crewmate's rescue and the supply tow are one lit key each, over the ship's own keys or pads
   * in the left corner: in the thumb's reach and out of the lane under the ship. The rescue key is
   * the medallion's amber, and fills green from the left while the hold runs.
   */
  .crew-controls {
    position: absolute;
    /* Over the keys, which grow with the HUD on a large screen. */
    bottom: calc(max(16px, env(safe-area-inset-bottom, 0px)) + var(--hud-scale, 1) * 140px);
    left: calc(var(--hud-scale, 1) * 16px);
    display: flex;
    flex-direction: column-reverse;
    align-items: stretch;
    gap: 8px;
    z-index: 25;
    /* As wide as the keys under it (`ActionControls.svelte`). */
    width: max(276px, var(--hud-scale, 1) * 196px);
    touch-action: none;
  }
  @media (max-height: 500px) {
    .crew-controls {
      bottom: calc(max(12px, env(safe-area-inset-bottom, 0px)) + 120px);
    }
  }
  .crew-controls :global(.crew-action) {
    height: 48px;
    min-width: 0;
    max-width: 100%;
    padding: 0 18px 0 14px;
    font-family: var(--font-display);
    font-size: 14px;
    font-weight: 700;
  }
  .crew-controls :global(.rescue-action) {
    --hud-rim: #fde68a;
    justify-content: flex-start;
    gap: 10px;
    background:
      linear-gradient(180deg, rgb(255 251 235 / 34%), rgb(255 251 235 / 0%) 55%),
      linear-gradient(160deg, #b45309, #6b2f06);
    color: #fff7e6;
  }
  .crew-controls :global(.rescue-action > svg) {
    width: 22px;
    height: 22px;
    flex: none;
    fill: #fde68a;
    stroke: #fff7e6;
  }
  .crew-controls :global(.rescue-action.is-reviving) {
    --hud-rim: #bbf7d0;
    background:
      linear-gradient(180deg, rgb(240 253 244 / 30%), rgb(240 253 244 / 0%) 55%) 0 0 / 100% 100%,
      linear-gradient(90deg, #16a34a, #22c55e) 0 0 / 0% 100% no-repeat,
      linear-gradient(160deg, #14532d, #052e16) 0 0 / 100% 100%;
    animation: revive-fill var(--revive) linear forwards;
  }
  .crew-controls :global(.rescue-action.is-reviving > svg) {
    fill: #bbf7d0;
  }
  @keyframes -global-revive-fill {
    to {
      background-size:
        100% 100%,
        100% 100%,
        100% 100%;
    }
  }
  .action-words {
    display: grid;
    min-width: 0;
    text-align: left;
    line-height: 1.15;
  }
  .action-words b,
  .action-words small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .action-words small {
    color: rgb(255 247 230 / 82%);
    font-size: 11.5px;
    font-weight: 600;
  }
  @media (max-width: 600px) {
    .crew-controls {
      bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 136px);
      width: calc(8px + 2 * clamp(48px, (50vw - 59px) / 2, 76px));
    }
    .crew-controls :global(.crew-action) {
      padding: 0 10px;
      font-size: 13px;
    }
    .crew-controls :global(.rescue-action) {
      gap: 8px;
    }
  }
</style>
