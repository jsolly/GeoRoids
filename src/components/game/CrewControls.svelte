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
    <svg class="rescue-ring" viewBox="0 0 76 76" aria-hidden="true">
      <circle cx="38" cy="38" r="34.75" />
      <circle cx="38" cy="38" r="34.75" pathLength="1" stroke-dasharray="{view.downedLeft} 1" />
    </svg>
    <span class="rescue-clock" role="timer" aria-label="Seconds left for a rescue">
      {view.downedSeconds}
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
      class={['hud-key', { 'is-only-hope': !view.rescuer }]}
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
   * `src/rendering/hud/hudLayout.ts` keeps the HUD's words and marks off it. The ring drains with the
   * rescue window round the seconds left, and the line beside it says which crewmate is coming; it turns green while they revive you.
   */
  .rescue-panel {
    --hud-rim: rgb(251 191 36 / 90%);
    --rescue-ink: #fbbf24;
    position: absolute;
    bottom: max(16px, env(safe-area-inset-bottom, 0px));
    left: 50%;
    z-index: 25;
    display: grid;
    grid-template-columns: 76px auto;
    column-gap: 16px;
    align-items: center;
    width: min(340px, calc(100% - 24px));
    padding: 14px 18px;
    transform: translateX(-50%);
    font-family: var(--font-display);
  }
  .rescue-panel.is-reviving {
    --hud-rim: rgb(74 222 128 / 90%);
    --rescue-ink: #4ade80;
  }
  .rescue-ring,
  .rescue-clock {
    grid-column: 1;
    grid-row: 1 / span 3;
  }
  /* Strokes, not a conic gradient: that is a shader of its own, and it held play for 0.4 s. */
  .rescue-ring {
    width: 76px;
    height: 76px;
    transform: rotate(-90deg);
    fill: none;
    stroke: rgb(148 163 184 / 22%);
    stroke-width: 6.5px;
  }
  .rescue-ring circle + circle {
    stroke: var(--rescue-ink);
  }
  .rescue-clock {
    justify-self: center;
    color: #fff7e6;
    font-size: 34px;
    font-variant-numeric: tabular-nums;
    font-weight: 800;
    line-height: 1;
  }
  .rescue-panel h2 {
    grid-column: 2;
    margin: 0;
    color: var(--rescue-ink);
    font-size: 17px;
    font-weight: 800;
    letter-spacing: 0.08em;
    line-height: 1.2;
    text-transform: uppercase;
  }
  .rescue-panel .rescue-hope {
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    margin: 3px 0 9px;
    color: #e2e8f0;
    font-size: 14px;
    letter-spacing: 0;
    text-align: left;
  }
  .rescue-range {
    color: #fff7e6;
    font-variant-numeric: tabular-nums;
    font-weight: 800;
  }
  .rescue-panel :global(.hud-key) {
    grid-column: 2;
    justify-self: start;
    font-size: 13px;
  }
  /* Nobody left to wait for: the way back into the fight is the thing to press. */
  .rescue-panel :global(.is-only-hope) {
    border-color: #fde68a;
    /* Under a solid round border the browser cuts a gradient to shape with a shader of its own, which
       held the page for 0.4 s as a pilot went down alone. Kept inside the border, it needs none. */
    background: linear-gradient(180deg, #fbbf24, #b45309) padding-box;
    color: #1c0f02;
    font-weight: 800;
  }
  .rescue-panel :global(.is-only-hope:hover:not(:disabled)) {
    background: linear-gradient(180deg, #fcd34d, #c2640c) padding-box;
    color: #1c0f02;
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
      padding: 8px 14px;
    }
    .rescue-panel .rescue-hope {
      margin-bottom: 4px;
    }
  }
  /*
   * A crewmate's rescue and the supply tow are one lit key each, over the ship's own keys or pads
   * in the left corner: in the thumb's reach and out of the lane under the ship. The rescue key is
   * the medallion's amber, and fills green from the left while the hold runs.
   */
  .crew-controls {
    position: absolute;
    bottom: calc(max(16px, env(safe-area-inset-bottom, 0px)) + 148px);
    left: 16px;
    display: flex;
    flex-direction: column-reverse;
    align-items: stretch;
    gap: 8px;
    z-index: 25;
    /* As wide as the keys under it (`ActionControls.svelte`). */
    width: 276px;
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
