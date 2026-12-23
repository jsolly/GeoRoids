<!--
  The chosen hull's spec plate beside the hero shot: class, role and four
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
  <p class="spec-class">
    <span class="spec-rule" aria-hidden="true"></span>Hull class
  </p>
  <h2 class="spec-name">{ship.name}</h2>
  <p class="spec-role">{ship.role}</p>
  <p class="spec-copy">{ship.description}</p>
  <dl class="spec-stats">
    {#each ship.stats as stat (stat.label)}
      <div class="spec-stat">
        <dt>{stat.label}</dt>
        <dd>
          <span class="spec-value">{stat.text}</span>
          <span class="spec-bar" aria-hidden="true">
            <span
              class="spec-fill"
              style:clip-path={`inset(0 ${100 - Math.round(stat.share * 100)}% 0 0)`}
            ></span>
            <span class="spec-rival" style:left={`${Math.round(stat.rival * 100)}%`}></span>
            <!-- A light runs down each bar once when the hull changes. -->
            {#key kit}<span class="spec-flash"></span>{/key}
          </span>
        </dd>
      </div>
    {/each}
  </dl>
  <p class="spec-key" aria-hidden="true">
    <span class="key-fill"></span>{ship.name}
    <span class="key-rival"></span>{ship.rivalName}
  </p>
  <p class="spec-ability"><span>Ability</span> {ship.ability}</p>
  <p class="spec-ability spec-fit"><span>Fitted</span> {fittedNames(kit, loadout).join(' · ')}</p>
</section>

<style>
  .ship-spec {
    --spec-gold: #fcd34d;
    --spec-teal: #5eead4;
    position: relative;
    display: grid;
    align-content: start;
    gap: 4px;
    padding: 18px 20px 18px 24px;
    background:
      linear-gradient(90deg, rgb(94 234 212 / 55%), rgb(94 234 212 / 0%)) 0 0 / 60% 1px no-repeat,
      linear-gradient(90deg, rgb(94 234 212 / 55%), rgb(94 234 212 / 0%)) 0 100% / 60% 1px no-repeat,
      linear-gradient(180deg, rgb(94 234 212 / 70%), rgb(94 234 212 / 10%)) 0 0 / 1px 100% no-repeat,
      linear-gradient(90deg, rgb(4 10 20 / 92%), rgb(4 10 20 / 74%));
    color: #e2e8f0;
  }
  /* Blueprint guide: a measured leader from the plate toward the hero. */
  .ship-spec::before {
    content: '';
    position: absolute;
    top: 44px;
    right: 100%;
    width: 72px;
    height: 9px;
    background:
      linear-gradient(90deg, rgb(94 234 212 / 0%), rgb(94 234 212 / 70%)) 0 4px / 100% 1px no-repeat,
      repeating-linear-gradient(90deg, rgb(94 234 212 / 55%) 0 1px, transparent 1px 12px) 0 0 / 100%
        9px no-repeat;
  }
  .ship-spec::after {
    content: '';
    position: absolute;
    top: 46px;
    right: calc(100% + 72px);
    width: 5px;
    height: 5px;
    border: 1px solid var(--spec-teal);
    border-radius: 50%;
    box-shadow: 0 0 8px var(--spec-teal);
  }
  .spec-class {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--spec-teal);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.2em;
    text-transform: uppercase;
  }
  .spec-rule {
    width: 18px;
    height: 2px;
    background: var(--spec-teal);
  }
  .spec-name {
    margin: 0;
    color: #fef3c7;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 2.6rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1;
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
    margin: 4px 0 10px;
    color: #94a3b8;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .spec-stats {
    display: grid;
    gap: 10px;
    margin: 0;
  }
  .spec-stat {
    display: grid;
    gap: 3px;
  }
  .spec-stat dt {
    color: #94a3b8;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }
  .spec-stat dd {
    display: grid;
    grid-template-columns: 3.6rem 1fr;
    align-items: center;
    gap: 10px;
    margin: 0;
  }
  .spec-value {
    color: #f8fafc;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.3rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .spec-bar {
    position: relative;
    height: 8px;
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
  .spec-rival {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    margin-left: -1px;
    background: var(--spec-teal);
    box-shadow: 0 0 6px var(--spec-teal);
    transition: left 420ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .spec-key {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 8px 0 0;
    color: #94a3b8;
    font-size: 0.7rem;
  }
  .key-fill,
  .key-rival {
    display: inline-block;
    width: 12px;
    height: 6px;
    background: var(--spec-gold);
  }
  .key-rival {
    width: 2px;
    height: 10px;
    margin-left: 8px;
    background: var(--spec-teal);
  }
  .spec-ability {
    margin: 10px 0 0;
    padding-top: 10px;
    border-top: 1px solid rgb(94 234 212 / 25%);
    color: #e2e8f0;
    font-size: 0.9rem;
  }
  .spec-ability span {
    margin-right: 6px;
    color: #94a3b8;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
  }
  .spec-ability.spec-fit {
    margin-top: 0;
    padding-top: 2px;
    border-top: 0;
    font-size: 0.82rem;
    line-height: 1.5;
  }
  /* Phones: name and role on one line over the four figures, on a solid plate so the stage
     never shows through the numbers. */
  @media (max-width: 760px) {
    .ship-spec {
      grid-template-columns: auto minmax(0, 1fr);
      align-items: baseline;
      gap: 2px 10px;
      padding: 8px 12px;
      background:
        linear-gradient(90deg, rgb(94 234 212 / 55%), rgb(94 234 212 / 0%)) 0 0 / 60% 1px no-repeat,
        linear-gradient(180deg, rgb(94 234 212 / 70%), rgb(94 234 212 / 10%)) 0 0 / 1px 100%
          no-repeat,
        rgb(4 10 20 / 97%);
    }
    .spec-stats,
    .spec-ability {
      grid-column: 1 / -1;
    }
    .ship-spec::before,
    .ship-spec::after,
    .spec-class,
    .spec-copy,
    .spec-key {
      display: none;
    }
    .spec-name {
      font-size: 1.3rem;
    }
    .spec-role {
      font-size: 0.8rem;
    }
    .spec-stats {
      grid-template-columns: 1fr 1fr;
      gap: 6px 14px;
      margin-top: 4px;
    }
    .spec-stat dd {
      grid-template-columns: 2.9rem 1fr;
      gap: 6px;
    }
    .spec-value {
      font-size: 1rem;
    }
    .spec-ability {
      margin-top: 6px;
      padding-top: 6px;
      font-size: 0.8rem;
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
