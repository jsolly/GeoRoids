<!--
  The chosen hull's spec plate under the ship cards: name, role and four
  figures on a measured scale. Each bar is this ship against the larger of the
  two ships' figures, with the other ship's figure marked on the same bar.
-->
<script lang="ts">
  import type { ShipLoadout } from '../../../shared/loadout';
  import type { ShipKitId } from '../../../shared-types';
  import { fittedNames } from '../../runtime/shipLoadout';
  import { shipEntry } from './shipRoster';

  let { kit, loadout }: { kit: ShipKitId; loadout: ShipLoadout } = $props();

  const ship = $derived(shipEntry(kit, loadout));
</script>

<section class="ship-spec" aria-label={`${ship.name} specifications`}>
  <div class="spec-title">
    <h2 class="spec-name">{ship.name}</h2>
    <p class="spec-role">{ship.role}</p>
  </div>
  <p class="spec-copy">{ship.description}</p>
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
  <p class="spec-key" aria-hidden="true">
    <span class="key-rival"></span>{ship.rivalName}
  </p>
  <p class="spec-line"><span>Ability</span> {ship.ability}</p>
  <p class="spec-line spec-fit"><span>Fitted</span> {fittedNames(kit, loadout).join(' · ')}</p>
</section>

<style>
  .ship-spec {
    --spec-gold: #fcd34d;
    --spec-teal: #5eead4;
    display: grid;
    align-content: start;
    color: #e2e8f0;
  }
  .spec-title {
    display: flex;
    align-items: baseline;
    gap: 12px;
  }
  .spec-name {
    margin: 0;
    color: #fef3c7;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.9rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1.1;
    text-transform: uppercase;
    text-shadow: 0 0 24px rgb(252 211 77 / 35%);
  }
  .spec-role {
    margin: 0;
    color: var(--spec-gold);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.95rem;
    font-weight: 600;
  }
  .spec-copy {
    margin: 2px 0 10px;
    color: #b6c2d4;
    font-size: 0.85rem;
    line-height: 1.45;
    text-wrap: balance;
  }
  .spec-stats {
    display: grid;
    gap: 7px;
    margin: 0;
  }
  .spec-stat {
    display: grid;
    grid-template-columns: 5.4rem minmax(0, 1fr);
    align-items: center;
  }
  .spec-stat dt {
    color: #a3b1c6;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.76rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .spec-stat dd {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 3.4rem;
    align-items: center;
    gap: 10px;
    margin: 0;
  }
  .spec-value {
    color: #f8fafc;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.15rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-align: right;
  }
  .spec-bar {
    position: relative;
    height: 9px;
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
  .spec-key {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 5px 0 0 5.4rem;
    color: #a3b1c6;
    font-size: 0.75rem;
  }
  .key-rival {
    display: inline-block;
    height: 11px;
  }
  .spec-line {
    margin: 0;
    padding-left: 5.4rem;
    text-indent: -5.4rem;
    color: #e2e8f0;
    font-size: 0.85rem;
    line-height: 1.5;
  }
  .spec-key + .spec-line {
    margin-top: 6px;
  }
  .spec-line span {
    display: inline-block;
    width: 5.4rem;
    text-indent: 0;
    color: #a3b1c6;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.76rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  /* Small laptops: the plate keeps its figures and drops the flavour. */
  @media (max-height: 800px) {
    .spec-copy {
      display: none;
    }
    .spec-title {
      margin-bottom: 6px;
    }
  }
  /* Phones, upright or on their side: the four figures in two columns. The ship card above
     already says the name and role. */
  @media (max-width: 760px), (max-height: 520px) {
    .spec-title,
    .spec-copy,
    .spec-key,
    .spec-line {
      display: none;
    }
    .spec-stats {
      grid-template-columns: 1fr 1fr;
      gap: 8px 18px;
    }
    .spec-stat {
      grid-template-columns: minmax(0, 1fr);
      gap: 3px;
    }
    .spec-stat dt {
      grid-area: 1 / 1;
      line-height: 1.15rem;
    }
    .spec-stat dd {
      grid-area: 1 / 1;
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
    .spec-value {
      order: -1;
      line-height: 1.15rem;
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
