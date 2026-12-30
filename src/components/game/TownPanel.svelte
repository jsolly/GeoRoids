<script lang="ts">
  import RouteIcon from '@lucide/svelte/icons/route';
  import StoreIcon from '@lucide/svelte/icons/store';
  import WrenchIcon from '@lucide/svelte/icons/wrench';
  import { tick } from 'svelte';
  import type { TownStoreView, TownView } from '../../runtime/townStore';
  import type { FurnaceTravelView } from '../../ui/furnaceTravelMap';
  import { formatPoints } from '../../utils/formatPoints';
  import Button from '../ui/button/button.svelte';
  import FurnaceTravelMap from './FurnaceTravelMap.svelte';

  let {
    view,
    onmode,
    onpurchase,
    onclose,
    travel,
    ontravel,
    onhangar,
  }: {
    view: TownStoreView;
    onmode: (mode: TownView) => void;
    onpurchase: (id: string) => void;
    onclose: () => void;
    travel: FurnaceTravelView | null;
    ontravel: (id: string) => void;
    onhangar: () => void;
  } = $props();

  let returnButton = $state<HTMLButtonElement | null>(null);

  $effect.pre(() => {
    const offers = view.offers;
    const mode = view.mode;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) {
      return;
    }
    const id = focused.dataset['townOffer'];
    if (id && (mode !== 'store' || !offers.find((offer) => offer.id === id)?.available)) {
      void tick().then(() => {
        if (document.activeElement === focused || document.activeElement === document.body) {
          returnButton?.focus({ preventScroll: true });
        }
      });
    }
  });
</script>

<div class="town-panel grid gap-5">
  <dl class="town-ledger">
    <div>
      <dt>Docked at</dt>
      <dd>{view.sourceName}</dd>
    </div>
    <div>
      <dt>Bank</dt>
      <dd class="gold">{formatPoints(view.bank)}</dd>
    </div>
    <div>
      <dt>Settlement</dt>
      <dd>Level {view.level}</dd>
    </div>
  </dl>

  {#if view.mode === 'entry'}
    <div class="grid grid-cols-3 gap-3">
      <Button variant="outline" class="hud-key town-door" onclick={() => onmode('store')}>
        <StoreIcon aria-hidden="true" />Store
      </Button>
      <Button variant="outline" class="hud-key town-door" onclick={() => onmode('travel')}>
        <RouteIcon aria-hidden="true" />Fast Travel
      </Button>
      <Button id="town-hangar" variant="outline" class="hud-key town-door" onclick={onhangar}>
        <WrenchIcon aria-hidden="true" />Hangar
      </Button>
    </div>
  {:else if view.mode === 'store'}
    <p class="text-sm leading-relaxed text-muted-foreground">
      Store purchases have no gameplay effect.
    </p>
    <ul class="grid gap-3">
      {#each view.offers as offer (offer.id)}
        <li class="town-offer flex flex-wrap items-center justify-between gap-3 p-3">
          <div class="min-w-0">
            <p class="text-sm font-medium">{offer.name}</p>
            <p id={`town-price-${offer.id}`} class="text-xs leading-relaxed text-muted-foreground">
              {formatPoints(offer.cost)} banked points · Level {offer.level}
            </p>
          </div>
          <Button
            variant="outline"
            class="hud-key min-h-11 whitespace-normal"
            data-town-offer={offer.id}
            aria-describedby={`town-price-${offer.id}`}
            disabled={!offer.available || offer.owned || offer.locked}
            onclick={() => onpurchase(offer.id)}
          >
            {offer.owned
              ? 'Purchased'
              : offer.locked
                ? `Unlocks at level ${offer.level}`
                : `Buy ${offer.name}`}
          </Button>
        </li>
      {/each}
    </ul>
  {:else}
    <section aria-labelledby="town-travel-title" class="grid gap-3">
      <h3 id="town-travel-title" class="text-sm font-medium">Destination map</h3>
      <p class="text-sm leading-relaxed text-muted-foreground">
        Ride your ship along the pipes to any lit furnace. Travel is free.
      </p>
      {#if travel}
        {#key travel.source.id}
          <FurnaceTravelMap view={travel} {ontravel} />
        {/key}
      {/if}
    </section>
  {/if}

  {#if view.atTown && view.mode !== 'entry'}
    <Button variant="outline" class="hud-key min-h-11" onclick={() => onmode('entry')}>
      Back to Town Square
    </Button>
  {/if}
  <p role="status" aria-live="polite" aria-atomic="true" class="text-sm text-muted-foreground">
    {view.status}
  </p>
  <Button bind:ref={returnButton} class="town-leave min-h-12 w-full" onclick={onclose}>
    Return to flight
  </Button>
</div>

<style>
  .town-panel {
    font-family: var(--font-display);
  }
  /* Where you are, what the crew has banked and how far the settlement has come. */
  .town-ledger {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 4px 28px;
    padding: 12px 0;
    border-block: 1px solid rgb(148 163 184 / 24%);
  }
  .town-ledger dt {
    color: #9fb0c8;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
  }
  .town-ledger dd {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .town-ledger .gold {
    color: #fcd34d;
  }
  /* The three doors of the square: an icon over a word, large enough for a thumb. */
  .town-panel :global(.town-door) {
    display: grid;
    gap: 10px;
    place-content: center;
    justify-items: center;
    height: 96px;
    padding: 0 4px;
    font-size: 15px;
    font-weight: 700;
  }
  .town-panel :global(.town-door svg) {
    width: 28px;
    height: 28px;
    color: #5eead4;
  }
  .town-offer {
    border-bottom: 1px solid rgb(148 163 184 / 20%);
  }
  .town-panel :global(.town-leave) {
    border-radius: 6px;
    background: linear-gradient(180deg, #7ff0de, #2fb8a8);
    color: #04201d;
    font-size: 15px;
    font-weight: 700;
  }
  .town-panel :global(.town-leave:hover) {
    background: linear-gradient(180deg, #a5f7ea, #3fcbba);
  }
</style>
