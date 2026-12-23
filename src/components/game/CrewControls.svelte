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
  const shown = $derived(view.canWithdraw || view.downedSeconds !== null || view.target !== null);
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
{#if shown}<div class="crew-controls">
    {#if view.canWithdraw}<Button
        variant="outline"
        onclick={() => act({ kind: 'withdraw-supply' })}
      >
        Tow supply · {view.shipmentValue} ore
      </Button>{/if}
    {#if view.downedSeconds !== null}
      <p role="status">Downed · {view.downedSeconds}s left for a crew rescue</p>
      <Button variant="outline" onclick={() => act({ kind: 'give-up' })}>Give up</Button>
    {:else if view.target}
      <Button
        variant="outline"
        class="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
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
   * Rescue calls sit bottom centre, clear of the HUD's corner panels, event line and radar: above
   * the desktop action dock, and on a phone above the touch controls, left of the radar. They wear
   * the HUD's lit slab (src/rendering/hud/hudStyle.ts) so the words read over the playfield.
   */
  .crew-controls {
    --hud-cut: 10px;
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
      inset -1.5px -1.5px 0 rgb(251 191 36 / 60%);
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
