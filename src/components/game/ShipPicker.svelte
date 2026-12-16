<script lang="ts">
  import { cargoCapacity } from '../../../shared/economy';
  import { getShipKit, SHIP_KIT_IDS } from '../../../shared/shipKits';
  import type { ShipKitId } from '../../../shared-types';
  import { kitHullPickerSvg } from '../../entities/ship/hullOutlines';
  import RadioGroup from '../ui/radio-group/radio-group.svelte';
  import RadioGroupItem from '../ui/radio-group/radio-group-item.svelte';

  let {
    selectedKit,
    disabled = false,
    onselectship,
  }: {
    selectedKit: ShipKitId;
    disabled?: boolean;
    onselectship: (kit: ShipKitId) => void;
  } = $props();

  const roles: Record<ShipKitId, { role: string; description: string }> = {
    scout: {
      role: 'The strategist',
      description: 'Reads the field and picks where the crew strikes next.',
    },
    hauler: {
      role: 'The muscle',
      description: 'Drags the heaviest rock home to the furnace.',
    },
  };

  /** Each bar is the kit's own figure from the shared rules, against the larger of the two. */
  const stats = [
    {
      label: 'Hull',
      of: (kit: ShipKitId) => getShipKit(kit).maxHealth,
      show: (v: number) => `${v}`,
    },
    { label: 'Cargo', of: (kit: ShipKitId) => cargoCapacity(kit), show: (v: number) => `${v}` },
    { label: 'Mass', of: (kit: ShipKitId) => getShipKit(kit).mass, show: (v: number) => `${v}` },
    {
      label: 'Fire rate',
      of: (kit: ShipKitId) => 1000 / getShipKit(kit).shotCooldown,
      show: (v: number) => `${v.toFixed(1)}/s`,
    },
  ];

  const ships = SHIP_KIT_IDS.map((id) => ({
    id,
    name: getShipKit(id).name,
    ability: getShipKit(id).abilityName,
    ...roles[id],
    stats: stats.map((stat) => {
      const value = stat.of(id);
      const most = Math.max(...SHIP_KIT_IDS.map(stat.of));
      return { label: stat.label, text: stat.show(value), share: value / most };
    }),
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
        <span class="card-head">
          <span aria-hidden="true" class="silhouette">
            <img
              src={`data:image/svg+xml,${encodeURIComponent(kitHullPickerSvg(ship.id))}`}
              width="72"
              height="54"
              alt=""
            />
          </span>
          <RadioGroupItem
            id={`ship-${ship.id}`}
            value={ship.id}
            aria-label={ship.name}
            class="ship-radio after:hidden"
          />
        </span>
        <span class="ship-name">{ship.name}</span>
        <span class="ship-role">{ship.role}</span>
        <span class="ship-copy">{ship.description}</span>
        <span class="stats">
          {#each ship.stats as stat (stat.label)}
            <span class="stat">
              <span class="stat-label">{stat.label}</span>
              <span class="stat-bar" aria-hidden="true">
                <span class="stat-fill" style:width={`${Math.round(stat.share * 100)}%`}></span>
              </span>
              <span class="stat-value">{stat.text}</span>
            </span>
          {/each}
        </span>
        <span class="ability"><span class="stat-label">Ability</span> {ship.ability}</span>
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
    gap: 10px;
  }
  .ship-card {
    --rim: rgb(148 163 184 / 30%);
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 10px 11px 11px;
    clip-path: polygon(
      10px 0,
      100% 0,
      100% calc(100% - 10px),
      calc(100% - 10px) 100%,
      0 100%,
      0 10px
    );
    border: 1px solid transparent;
    background:
      linear-gradient(180deg, rgb(15 26 44 / 92%), rgb(5 9 20 / 94%)) padding-box,
      linear-gradient(135deg, rgb(148 197 255 / 30%), var(--rim)) border-box;
    cursor: pointer;
    transition:
      background 180ms ease,
      transform 180ms ease;
  }
  .ship-card:hover:not(.disabled) {
    --rim: rgb(94 234 212 / 55%);
  }
  .ship-card.selected {
    --rim: rgb(252 211 77 / 95%);
    background:
      radial-gradient(120% 70% at 50% 0%, rgb(94 234 212 / 16%), transparent 70%) padding-box,
      linear-gradient(180deg, rgb(19 36 58 / 94%), rgb(6 12 24 / 95%)) padding-box,
      linear-gradient(135deg, rgb(254 243 199 / 80%), var(--rim)) border-box;
  }
  .ship-card.disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
  .ship-card:focus-within {
    outline: 2px solid #5eead4;
    outline-offset: -4px;
  }
  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
  }
  .silhouette {
    display: block;
    width: 72px;
    height: 54px;
    opacity: 0.7;
    filter: drop-shadow(0 0 6px rgb(94 234 212 / 35%));
    transition:
      opacity 180ms ease,
      filter 180ms ease;
  }
  .silhouette img {
    width: 100%;
    height: 100%;
  }
  .selected .silhouette {
    opacity: 1;
    filter: drop-shadow(0 0 10px rgb(94 234 212 / 75%)) brightness(1.2);
  }
  .ship-card :global(.ship-radio) {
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
  .ship-name {
    margin-top: 6px;
    color: #f8fafc;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.2rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .selected .ship-name {
    color: #5eead4;
  }
  .ship-role {
    color: #fcd34d;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .ship-copy {
    margin-top: 2px;
    color: #94a3b8;
    font-size: 0.72rem;
    line-height: 1.4;
  }
  .stats {
    display: grid;
    gap: 3px;
    margin-top: 8px;
  }
  .stat {
    display: grid;
    grid-template-columns: 3.9rem 1fr 2.6rem;
    align-items: center;
    gap: 6px;
  }
  .stat-label {
    color: #94a3b8;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.66rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .stat-bar {
    height: 5px;
    background: repeating-linear-gradient(90deg, rgb(148 163 184 / 22%) 0 9%, transparent 9% 10%);
  }
  .stat-fill {
    display: block;
    height: 100%;
    background: repeating-linear-gradient(90deg, #5eead4 0 9%, transparent 9% 10%);
    box-shadow: 0 0 6px rgb(94 234 212 / 45%);
  }
  .selected .stat-fill {
    background: repeating-linear-gradient(90deg, #fcd34d 0 9%, transparent 9% 10%);
    box-shadow: 0 0 6px rgb(252 211 77 / 45%);
  }
  .stat-value {
    color: #e2e8f0;
    font-size: 0.7rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .ability {
    margin-top: 6px;
    color: #e2e8f0;
    font-size: 0.75rem;
  }
  @media (max-width: 380px) {
    .stat {
      grid-template-columns: 3.4rem 1fr 2.4rem;
    }
    .ship-copy {
      display: none;
    }
  }
</style>
