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
            <span class="ship-role">{ship.role}</span>
          </span>
          <RadioGroupItem
            id={`ship-${ship.id}`}
            value={ship.id}
            aria-label={ship.name}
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
    color: #94a3b8;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .ship-picker :global(.ship-grid) {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .ship-card {
    --rim: rgb(94 234 212 / 28%);
    --cut: 12px;
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 6px 10px 10px;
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
      radial-gradient(90% 60% at 50% 46%, rgb(45 212 191 / 10%), transparent 70%) padding-box,
      linear-gradient(rgb(94 234 212 / 7%) 1px, transparent 1px) 0 0 / 100% 14px padding-box,
      linear-gradient(90deg, rgb(94 234 212 / 7%) 1px, transparent 1px) 0 0 / 14px 100% padding-box,
      linear-gradient(180deg, rgb(12 26 42 / 94%), rgb(4 9 19 / 96%)) padding-box,
      linear-gradient(135deg, rgb(148 197 255 / 34%), var(--rim)) border-box;
    cursor: pointer;
    transition:
      background 180ms ease,
      transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1),
      filter 160ms ease;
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
    filter: drop-shadow(0 6px 14px rgb(45 212 191 / 28%));
  }
  .ship-card:hover:not(.disabled)::after {
    opacity: 1;
    background-position: -40% 0;
    transition:
      background-position 520ms cubic-bezier(0.3, 0.7, 0.2, 1),
      opacity 120ms ease;
  }
  .ship-card:hover:not(.disabled) .render {
    filter: brightness(1) saturate(0.95);
    transform: translateY(-2px) scale(1.03);
  }
  .ship-card:active:not(.disabled) {
    transform: translateY(0) scale(0.975);
    transition-duration: 60ms;
  }
  .ship-card.selected {
    --rim: rgb(252 211 77 / 95%);
    background:
      radial-gradient(90% 60% at 50% 46%, rgb(252 211 77 / 16%), transparent 72%) padding-box,
      linear-gradient(rgb(252 211 77 / 8%) 1px, transparent 1px) 0 0 / 100% 14px padding-box,
      linear-gradient(90deg, rgb(252 211 77 / 8%) 1px, transparent 1px) 0 0 / 14px 100% padding-box,
      linear-gradient(180deg, rgb(24 36 52 / 94%), rgb(8 12 22 / 96%)) padding-box,
      linear-gradient(135deg, rgb(254 243 199 / 90%), var(--rim)) border-box;
  }
  .ship-card.disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
  .ship-card:focus-within {
    outline: 2px solid #5eead4;
    outline-offset: -4px;
  }
  .portrait {
    position: relative;
    display: grid;
    place-items: center;
    height: 118px;
  }
  .pad {
    position: absolute;
    bottom: 6px;
    left: 50%;
    width: 72%;
    height: 22px;
    border-radius: 50%;
    background: radial-gradient(closest-side, rgb(94 234 212 / 45%), rgb(94 234 212 / 0%));
    transform: translateX(-50%);
    opacity: 0.55;
    transition: opacity 180ms ease;
  }
  .selected .pad {
    background: radial-gradient(closest-side, rgb(252 211 77 / 55%), rgb(252 211 77 / 0%));
    opacity: 1;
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
    filter: brightness(0.75) saturate(0.75);
  }
  .selected .render,
  .ship-card.selected:hover .render {
    filter: brightness(1.08) drop-shadow(0 0 12px rgb(94 234 212 / 40%));
    transform: translateY(-3px);
  }
  .line {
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
    font-size: 1.25rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    line-height: 1.1;
    text-transform: uppercase;
  }
  .selected .ship-name {
    color: #fde68a;
    text-shadow: 0 0 14px rgb(252 211 77 / 45%);
  }
  .ship-role {
    color: #94a3b8;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .ship-card :global(.ship-radio) {
    flex: none;
    width: 26px;
    height: 26px;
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
  @media (prefers-reduced-motion: reduce) {
    .ship-card,
    .ship-card::after,
    .portrait img {
      transition: none !important;
    }
  }
  /* Phones: each card is one row, the lit render beside the name, so the whole menu fits
     one screen. */
  @media (max-width: 760px) {
    .picker-legend {
      margin-bottom: 4px;
      font-size: 0.7rem;
    }
    .ship-picker :global(.ship-grid) {
      gap: 8px;
    }
    .ship-card {
      --cut: 9px;
      flex-direction: row;
      align-items: center;
      gap: 4px;
      padding: 4px 8px 4px 2px;
    }
    .portrait {
      flex: 0 0 58px;
      height: 46px;
    }
    .pad {
      bottom: 2px;
      height: 12px;
    }
    .card-foot {
      flex: 1;
      min-width: 0;
      gap: 4px;
    }
    .ship-name {
      font-size: 0.95rem;
      letter-spacing: 0.06em;
    }
    .ship-role {
      font-size: 0.68rem;
    }
    .ship-card :global(.ship-radio) {
      width: 20px;
      height: 20px;
    }
  }
</style>
