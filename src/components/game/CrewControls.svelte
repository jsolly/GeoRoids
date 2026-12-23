<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { CrewAction } from '../../../shared-types';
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
  let pointerHeld = false;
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
      pointerHeld = false;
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
    pointerHeld = true;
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
  function releasePointer() {
    if (pointerHeld) {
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
    if (['a', 'd', 'ArrowLeft', 'ArrowRight'].includes(event.key)) release();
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
    <div class="rescue-ring" style={`--left: ${view.downedLeft}`} aria-hidden="true"></div>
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
    <Button variant="outline" class="hud-key" onclick={() => act({ kind: 'give-up' })}>
      Give up and respawn
    </Button>
  </section>{:else if shown}<div class="crew-controls hud-slab">
    {#if view.canWithdraw}<Button
        variant="outline"
        class="hud-key"
        onclick={() => act({ kind: 'withdraw-supply' })}
      >
        Tow supply · {view.shipmentValue} ore
      </Button>{/if}
    {#if view.target}
      <Button
        variant="outline"
        class="hud-key h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
        data-revive
        aria-pressed={active}
        onpointerdown={begin}
        onclick={activate}
        onblur={release}
      >
        {active ? 'Cancel rescue of' : 'Revive'}
        {view.target.name}{view.reviveSeconds !== null ? ` · ${view.reviveSeconds}s` : ''}
      </Button>
      <p>Hold the button, or activate it to start or cancel rescue.</p>
    {/if}
  </div>{/if}

<style>
  /*
   * Your own hull is down: the rescue panel stands under the wreck in the middle of the screen,
   * where the eyes already are. The ring drains with the rescue window round the seconds left,
   * and the line beside it says which crewmate is coming; it turns green while they revive you.
   */
  .rescue-panel {
    --hud-rim: rgb(251 191 36 / 90%);
    --rescue-ink: #fbbf24;
    position: absolute;
    top: calc(50% + 62px);
    left: 50%;
    z-index: 25;
    display: grid;
    grid-template-columns: 76px auto;
    column-gap: 16px;
    align-items: center;
    width: min(340px, calc(100% - 24px));
    padding: 14px 18px;
    transform: translateX(-50%);
    font-family: var(--font-sans);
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
  .rescue-ring {
    width: 76px;
    height: 76px;
    border-radius: 50%;
    background: conic-gradient(
      var(--rescue-ink) calc(var(--left) * 360deg),
      rgb(148 163 184 / 22%) 0
    );
    mask: radial-gradient(closest-side, transparent calc(100% - 7px), #000 calc(100% - 6px));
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
  @media (max-height: 500px) {
    .rescue-panel {
      top: calc(50% + 40px);
      padding: 8px 14px;
    }
    .rescue-panel .rescue-hope {
      margin-bottom: 4px;
    }
  }
  /*
   * A crewmate's rescue and the supply tow sit bottom centre, clear of the HUD's corner panels, event line and radar: above
   * the desktop action dock, and on a phone above the touch controls, left of the radar. A
   * rescue's slab wears the rescue amber.
   */
  .crew-controls {
    --hud-rim: rgb(251 191 36 / 70%);
    position: absolute;
    bottom: calc(max(16px, env(safe-area-inset-bottom, 0px)) + 70px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 6px 10px;
    z-index: 25;
    max-width: min(520px, calc(100% - 24px));
    padding: 8px 14px;
    touch-action: none;
  }
  @media (max-width: 600px) {
    .crew-controls {
      /* Level with the radar's foot (the touch band's 112px reserve over the safe area). */
      bottom: calc(max(12px, env(safe-area-inset-bottom, 0px) + 8px) + 112px);
      left: 12px;
      right: calc(var(--radar-size, 112px) + 24px);
      transform: none;
      max-width: none;
    }
  }
  p {
    width: 100%;
    margin: 0;
    text-align: center;
    color: #fde68a;
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.04em;
  }
</style>
