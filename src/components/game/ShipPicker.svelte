<script lang="ts">
  import { STOCK_LOADOUT } from '../../../shared/loadout';
  import { SHIP_KIT_IDS } from '../../../shared/shipKits';
  import type { ShipKitId } from '../../../shared-types';
  import { kitHullPickerSvg } from '../../entities/ship/hullOutlines';
  import RadioGroup from '../ui/radio-group/radio-group.svelte';
  import RadioGroupItem from '../ui/radio-group/radio-group-item.svelte';
  import { shipEntry } from './shipRoster';

  let {
    selectedKit,
    portraits,
    disabled = false,
    onselectship,
  }: {
    selectedKit: ShipKitId;
    /** Lit renders of each hull from the menu stage; the line silhouette stands in until then. */
    portraits: Readonly<Partial<Record<ShipKitId, string>>>;
    disabled?: boolean;
    onselectship: (kit: ShipKitId) => void;
  } = $props();

  const ships = SHIP_KIT_IDS.map((id) => ({
    ...shipEntry(id, STOCK_LOADOUT),
    silhouette: `data:image/svg+xml,${encodeURIComponent(kitHullPickerSvg(id))}`,
  }));

  function select(value: string) {
    if (disabled !== true && (value === 'scout' || value === 'hauler')) {
      onselectship(value);
    }
  }
</script>

<fieldset class="ship-picker">
  <legend class="picker-legend">Choose your ship</legend>
  <RadioGroup
    value={selectedKit}
    {disabled}
    onValueChange={select}
    aria-label="Choose your ship"
    class="ship-grid"
  >
    {#each ships as ship (ship.id)}
      <label
        for={`ship-${ship.id}`}
        class="ship-card"
        class:selected={selectedKit === ship.id}
        class:disabled
      >
        <span class="bracket" aria-hidden="true"></span>
        <span class="portrait" aria-hidden="true">
          <span class="pad"></span>
          {#if portraits[ship.id]}
            <img class="render" src={portraits[ship.id]} alt="" />
          {:else}
            <img class="line" src={ship.silhouette} alt="" />
          {/if}
        </span>
        <span class="card-foot">
          <span class="ship-text">
            <span class="ship-name">{ship.name}</span>
            <span id={`ship-${ship.id}-job`} class="ship-job">{ship.job}</span>
          </span>
          <RadioGroupItem
            id={`ship-${ship.id}`}
            value={ship.id}
            aria-label={ship.name}
            aria-describedby={`ship-${ship.id}-job`}
            class="ship-radio after:hidden"
          />
        </span>
      </label>
    {/each}
  </RadioGroup>
</fieldset>

<style>
  .ship-picker {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .picker-legend {
    margin-bottom: 8px;
    color: #c3cede;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .ship-picker :global(.ship-grid) {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .ship-card {
    --rim: rgb(94 234 212 / 42%);
    --glow: 45 212 191;
    --cut: 12px;
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 4px 10px 8px 12px;
    clip-path: polygon(
      var(--cut) 0,
      100% 0,
      100% calc(100% - var(--cut)),
      calc(100% - var(--cut)) 100%,
      0 100%,
      0 var(--cut)
    );
    border: 1px solid transparent;
    background:
      radial-gradient(80% 62% at 50% 44%, rgb(var(--glow) / 26%), transparent 72%) padding-box,
      linear-gradient(rgb(var(--glow) / 8%) 1px, transparent 1px) 0 0 / 100% 14px padding-box,
      linear-gradient(90deg, rgb(var(--glow) / 8%) 1px, transparent 1px) 0 0 / 14px 100% padding-box,
      linear-gradient(180deg, rgb(8 24 36 / 92%), rgb(4 9 19 / 94%)) padding-box,
      linear-gradient(135deg, rgb(148 197 255 / 34%), var(--rim)) border-box;
    cursor: pointer;
    transition: transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  /* A light sweeps the card's face on hover; the card lifts, and presses in under a click. */
  .ship-card::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      105deg,
      transparent 30%,
      rgb(204 251 241 / 16%) 46%,
      rgb(255 255 255 / 22%) 50%,
      transparent 64%
    );
    background-size: 260% 100%;
    background-position: 120% 0;
    opacity: 0;
    pointer-events: none;
  }
  .ship-card:hover:not(.disabled) {
    --rim: rgb(153 246 228 / 90%);
    transform: translateY(-3px);
  }
  .ship-card:hover:not(.disabled)::after {
    opacity: 1;
    background-position: -40% 0;
    transition:
      background-position 520ms cubic-bezier(0.3, 0.7, 0.2, 1),
      opacity 120ms ease;
  }
  .ship-card:hover:not(.disabled) .render {
    filter: brightness(1);
    transform: scale(1.04);
  }
  .ship-card:active:not(.disabled) {
    transform: translateY(0) scale(0.975);
    transition-duration: 60ms;
  }
  .ship-card.selected {
    --rim: rgb(252 211 77 / 95%);
    --glow: 252 211 77;
  }
  /* The chosen card wears the console's gold corners. */
  .bracket {
    position: absolute;
    inset: 5px;
    opacity: 0;
    background:
      linear-gradient(#fcd34d, #fcd34d) 100% 0 / 22px 2px no-repeat,
      linear-gradient(#fcd34d, #fcd34d) 100% 0 / 2px 22px no-repeat,
      linear-gradient(#fcd34d, #fcd34d) 0 100% / 22px 2px no-repeat,
      linear-gradient(#fcd34d, #fcd34d) 0 100% / 2px 22px no-repeat,
      radial-gradient(farthest-side at 100% 0, rgb(252 211 77 / 40%), transparent) 100% 0 / 26px
        26px no-repeat,
      radial-gradient(farthest-side at 0 100%, rgb(252 211 77 / 40%), transparent) 0 100% / 26px
        26px no-repeat;
    transition:
      opacity 160ms ease,
      inset 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
    pointer-events: none;
  }
  .ship-card:not(.selected) .bracket {
    inset: 14px;
  }
  .selected .bracket {
    opacity: 1;
  }
  .ship-card.disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
  .ship-card:focus-within:has(:focus-visible) {
    outline: 3px solid #fcd34d;
    outline-offset: -3px;
  }
  .portrait {
    position: relative;
    display: grid;
    place-items: center;
    height: clamp(74px, 13vh, 112px);
  }
  .pad {
    position: absolute;
    bottom: 4px;
    left: 50%;
    width: 84%;
    height: 26px;
    border-radius: 50%;
    background: radial-gradient(closest-side, rgb(var(--glow) / 50%), rgb(var(--glow) / 0%));
    transform: translateX(-50%);
  }
  .portrait img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    transition:
      filter 180ms ease,
      transform 220ms ease;
  }
  .render {
    filter: brightness(0.8) saturate(0.85);
  }
  .selected .render,
  .ship-card.selected:hover .render {
    filter: brightness(1.12);
    transform: scale(1.04);
  }
  .portrait .line {
    inset: 10% 15%;
    width: 70%;
    height: 80%;
    transform: rotate(-90deg);
    opacity: 0.75;
  }
  .card-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ship-text {
    display: grid;
    min-width: 0;
  }
  .ship-name {
    color: #f8fafc;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.3rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1.15;
    text-transform: uppercase;
  }
  .selected .ship-name {
    color: #fde68a;
    text-shadow: 0 0 14px rgb(252 211 77 / 45%);
  }
  .ship-job {
    color: #c3cede;
    font-size: 1rem;
    font-weight: 600;
  }
  .ship-card :global(.ship-radio) {
    flex: none;
    width: 22px;
    height: 22px;
    border-color: rgb(148 163 184 / 55%);
    background: rgb(2 6 16 / 70%);
  }
  .ship-card :global(.ship-radio[aria-checked='true']) {
    border-color: #fcd34d;
    background: #fcd34d;
    box-shadow: 0 0 12px rgb(252 211 77 / 55%);
  }
  .ship-card :global(.ship-radio [data-slot='radio-group-indicator']) {
    width: 100%;
    height: 100%;
  }
  @media (max-width: 760px), (max-height: 520px) {
    .picker-legend {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  /* A short window: smaller pictures, and the cards speak for themselves. */
  @media (max-height: 700px) and (min-width: 761px) {
    .picker-legend {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .portrait {
      height: 66px;
    }
    .ship-card {
      padding-bottom: 5px;
    }
  }
  /* An upright tablet has the height for the pictures. */
  @media (min-width: 761px) and (max-aspect-ratio: 1 / 1) {
    .portrait {
      height: 128px;
    }
  }
  @media (max-width: 1100px) {
    .ship-job {
      font-size: 0.88rem;
      white-space: nowrap;
    }
  }
  @media (max-width: 760px) {
    .ship-picker :global(.ship-grid) {
      gap: 8px;
    }
    .portrait {
      height: clamp(52px, 11vh, 96px);
    }
  }
  /* A small phone, one on its side or with its keyboard up: the picture sits beside the name. */
  @media (max-height: 520px), (max-width: 760px) and (max-height: 700px) {
    .ship-card {
      --cut: 9px;
      flex-direction: row;
      align-items: center;
      gap: 6px;
      padding: 4px 8px 4px 4px;
    }
    .portrait {
      flex: 0 1 60px;
      height: 46px;
    }
    .card-foot {
      flex: 1 0 auto;
    }
    .ship-name {
      font-size: 1.05rem;
      letter-spacing: 0.02em;
    }
    .ship-job {
      font-size: 0.8rem;
      line-height: 1.2;
      white-space: nowrap;
    }
    .ship-card :global(.ship-radio) {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
    }
  }
  /* A small phone on its side: half its width holds both cards. */
  @media (max-height: 520px) and (min-width: 561px) and (max-width: 760px) {
    .portrait {
      flex-basis: 46px;
      height: 38px;
    }
    .ship-name {
      font-size: 0.98rem;
      letter-spacing: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ship-card,
    .ship-card::after,
    .bracket,
    .portrait img {
      transition: none !important;
    }
  }
</style>
