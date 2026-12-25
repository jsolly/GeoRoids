<!--
  The chosen hull's figures under the ship cards, on a measured scale. Each bar
  is this ship against the larger of the two ships' figures, with the other
  ship's figure marked on the same bar.
-->
<script lang="ts">
  import type { ShipLoadout } from '../../../shared/loadout';
  import type { ShipKitId } from '../../../shared-types';
  import { shipEntry } from './shipRoster';

  let { kit, loadout }: { kit: ShipKitId; loadout: ShipLoadout } = $props();

  const ship = $derived(shipEntry(kit, loadout));
</script>

<section class="ship-spec" aria-label={`${ship.name} specifications`}>
  <dl class="spec-stats">
    {#each ship.stats as stat (stat.label)}
      <div class="spec-stat">
        <dt>{stat.label}</dt>
        <dd>
          <span class="spec-bar" aria-hidden="true">
            <span
              class="spec-fill"
              style:clip-path={`inset(0 ${100 - Math.round(stat.share * 100)}% 0 0)`}
            ></span>
            <span class="spec-rival" style:left={`${Math.round(stat.rival * 100)}%`}></span>
            <!-- A light runs down each bar once when the hull changes. -->
            {#key kit}<span class="spec-flash"></span>{/key}
          </span>
          <span class="spec-value">{stat.text}</span>
        </dd>
      </div>
    {/each}
  </dl>
  <p class="spec-line">
    <span class="spec-ability">{ship.ability}</span>
    <span class="spec-key" aria-hidden="true"><span class="key-rival"></span>{ship.rivalName}</span>
  </p>
</section>

<style>
  .ship-spec {
    --spec-gold: #fcd34d;
    --spec-teal: #5eead4;
    display: grid;
    align-content: start;
    gap: 12px;
    color: #e2e8f0;
  }
  .spec-stats {
    display: grid;
    gap: clamp(8px, 1.3vh, 13px);
    margin: 0;
  }
  .spec-stat {
    display: grid;
    grid-template-columns: 7rem minmax(0, 1fr);
    align-items: center;
  }
  .spec-stat dt {
    color: #c3cede;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .spec-stat dd {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 3.8rem;
    align-items: center;
    gap: 10px;
    margin: 0;
  }
  .spec-value {
    color: #f8fafc;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.4rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-align: right;
  }
  .spec-bar {
    position: relative;
    height: 11px;
    background: repeating-linear-gradient(
      90deg,
      rgb(148 163 184 / 20%) 0 calc(10% - 2px),
      transparent calc(10% - 2px) 10%
    );
  }
  .spec-fill {
    position: absolute;
    inset: 0;
    background: repeating-linear-gradient(
      90deg,
      var(--spec-gold) 0 calc(10% - 2px),
      transparent calc(10% - 2px) 10%
    );
    filter: drop-shadow(0 0 5px rgb(252 211 77 / 55%));
    transition: clip-path 420ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .spec-flash {
    position: absolute;
    inset: -3px 0;
    background: linear-gradient(
      90deg,
      transparent 0%,
      rgb(255 251 235 / 0%) 40%,
      rgb(255 251 235 / 85%) 50%,
      rgb(255 251 235 / 0%) 60%,
      transparent 100%
    );
    background-size: 250% 100%;
    background-position: 140% 0;
    opacity: 0;
    pointer-events: none;
    mix-blend-mode: screen;
  }
  :global(.start-screen[data-motion='on']) .spec-flash {
    animation: spec-flash 560ms cubic-bezier(0.3, 0.6, 0.2, 1);
  }
  @keyframes spec-flash {
    0% {
      opacity: 1;
      background-position: 140% 0;
    }
    100% {
      opacity: 0.2;
      background-position: -40% 0;
    }
  }
  .spec-rival,
  .key-rival {
    width: 2px;
    background: var(--spec-teal);
    box-shadow: 0 0 6px var(--spec-teal);
  }
  .spec-rival {
    position: absolute;
    top: -3px;
    bottom: -3px;
    margin-left: -1px;
    transition: left 420ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .spec-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0;
    font-size: 1.05rem;
  }
  .spec-ability {
    color: #fef3c7;
    font-family: 'Chakra Petch', var(--font-sans);
    font-weight: 600;
  }
  .spec-ability::before {
    content: '';
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 9px;
    background: var(--spec-gold);
    box-shadow: 0 0 8px rgb(252 211 77 / 70%);
    transform: rotate(45deg);
  }
  .spec-key {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: #c3cede;
    font-size: 1rem;
  }
  .key-rival {
    display: inline-block;
    height: 12px;
  }
  @media (max-height: 700px) and (min-width: 761px) {
    .ship-spec {
      gap: 7px;
    }
    .spec-stats {
      gap: 6px;
    }
    .spec-value {
      font-size: 1.25rem;
    }
  }
  /* Phones, upright or on their side: the four figures in two columns. */
  @media (max-width: 760px), (max-height: 520px) {
    .spec-line {
      display: none;
    }
    .spec-stats {
      grid-template-columns: 1fr 1fr;
      gap: 8px 18px;
    }
    .spec-stat {
      grid-template-columns: minmax(0, 1fr);
      gap: 5px;
    }
    .spec-stat dt {
      grid-area: 1 / 1;
      font-size: 0.9rem;
      line-height: 1.2rem;
      align-self: start;
    }
    .spec-stat dd {
      grid-area: 1 / 1;
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
    .spec-value {
      order: -1;
      font-size: 1.2rem;
      line-height: 1.2rem;
    }
    .spec-bar {
      height: 6px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spec-fill,
    .spec-rival {
      transition: none;
    }
    .spec-flash {
      animation: none !important;
    }
  }
</style>
