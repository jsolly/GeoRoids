<script lang="ts">
  import type { HangarStatRow } from '../../ui/hangarStats';

  let {
    rows,
    compare = false,
    label,
  }: {
    rows: readonly HangarStatRow[];
    /** Show the candidate against the equipped value: a green gain or a red loss. */
    compare?: boolean;
    label: string;
  } = $props();

  function delta(row: HangarStatRow): string {
    if (row.verdict === 'same') {
      return '';
    }
    if (row.current === 0) {
      return 'New';
    }
    if (row.next / row.current >= 10) {
      return `×${Math.round(row.next / row.current)}`;
    }
    const sign = row.next > row.current ? '+' : '−';
    return `${sign}${Math.abs(row.percent)}%`;
  }
</script>

<dl class="stat-bars" aria-label={label}>
  {#each rows as row (row.id)}
    {const shown = $derived(compare ? row.next : row.current)}
    <div class={['stat', compare && `is-${row.verdict}`]} data-stat={row.id}>
      <dt>
        {row.label}{#if row.note && (!compare || row.verdict === 'same')}<small>
            {row.note}
          </small>{/if}
      </dt>
      <dd>
        <span class="value">
          {#if compare && row.verdict !== 'same'}
            <span class="was" aria-hidden="true">{row.currentText}</span>
            <span aria-hidden="true">→</span>
            <span class="sr-only">from {row.currentText} to</span>
          {/if}
          <strong>{compare ? row.nextText : row.currentText}</strong>
          <span class="unit">{row.unit}</span>
        </span>
        <span class="gauge">
          <span
            class="track"
            aria-hidden="true"
            style:--current={row.currentFill}
            style:--next={compare ? row.nextFill : row.currentFill}
            data-value={shown}
          >
            <span class="fill base"></span>
            {#if compare && row.verdict !== 'same'}<span class="fill change"></span>{/if}
            {#if row.stockFill !== null}<span class="stock" style:--stock={row.stockFill}
              ></span>{/if}
          </span>
          {#if compare && row.verdict !== 'same'}
            <span class="delta">{delta(row)}</span>
          {/if}
        </span>
      </dd>
    </div>
  {/each}
</dl>

<style>
  .stat-bars {
    display: grid;
    gap: 0.6rem;
    margin: 0;
  }
  .stat {
    display: grid;
    gap: 0.25rem;
  }
  dt {
    color: #b9c6d8;
    font-size: 0.88rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  dt small {
    margin-left: 0.5rem;
    color: #a9b8cc;
    font-family: var(--font-sans);
    font-size: 0.86rem;
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
  }
  /* Two columns of systems on a phone leave no room for the notes. */
  @media (max-width: 760px), (max-height: 520px) {
    dt small {
      display: none;
    }
  }
  dd {
    display: grid;
    gap: 0.3rem;
    margin: 0;
  }
  .value {
    display: flex;
    align-items: baseline;
    gap: 0.35rem;
    color: #e2e8f0;
    font-variant-numeric: tabular-nums;
    font-size: 1.05rem;
    line-height: 1.1;
  }
  .value strong {
    font-size: 1.3rem;
    font-weight: 700;
  }
  .unit,
  .was {
    color: #b9c6d8;
    font-size: 0.98rem;
  }
  /* The bar, and at its end the change. */
  .gauge {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .delta {
    font-size: 1rem;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    line-height: 1;
  }
  .is-better .delta,
  .is-better strong {
    color: #4ade80;
  }
  .is-worse .delta,
  .is-worse strong {
    color: #fb7185;
  }
  .is-trade .delta,
  .is-trade strong {
    color: #fdba74;
  }
  .track {
    position: relative;
    display: block;
    flex: 1;
    min-width: 0;
    height: 9px;
    background: rgb(148 163 184 / 20%);
  }
  /* Ten blocks to a bar, as on the title: the gaps are cut through track, fill and change alike. */
  .track::before {
    content: '';
    position: absolute;
    z-index: 1;
    inset: 0;
    background: repeating-linear-gradient(
      90deg,
      transparent 0 calc(10% - 2px),
      #0b1424 calc(10% - 2px) 10%
    );
  }
  /*
   * On a card every stat of every module reads the same way: its name and, at the end of that
   * line, the old value, an arrow and the new one; under them the bar and the change.
   */
  :global(.module-stats) {
    .stat-bars {
      gap: 0.45rem;
    }
    .stat {
      grid-template-columns: auto minmax(0, 1fr);
      align-items: baseline;
      gap: 0.15rem 0.4rem;
    }
    dt {
      font-size: 0.86rem;
      letter-spacing: 0;
      text-transform: none;
      white-space: nowrap;
    }
    dt small,
    .unit {
      display: none;
    }
    dd {
      display: contents;
    }
    .value {
      justify-content: end;
      white-space: nowrap;
    }
    .gauge {
      grid-column: 1 / -1;
    }
    /* A card's bars are too short for blocks to count. */
    .track {
      height: 7px;
    }
    .track::before {
      content: none;
    }
    .delta {
      font-size: 1.08rem;
    }
    /* In a narrow card the figures stand under the name. */
    @container (max-width: 11rem) {
      .stat-bars {
        gap: 0.3rem;
      }
      .stat {
        grid-template-columns: minmax(0, 1fr);
        gap: 0.05rem;
      }
      dt {
        overflow: hidden;
        font-size: 0.75rem;
        line-height: 1.1;
      }
      .value {
        justify-content: start;
        gap: 0.2rem;
        font-size: 0.8rem;
        line-height: 1.05;
      }
      .was {
        font-size: 0.8rem;
      }
      .value strong {
        font-size: 1rem;
      }
      .gauge {
        gap: 0.25rem;
      }
      .track {
        height: 5px;
      }
      .delta {
        font-size: 0.72rem;
      }
    }
  }
  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    display: block;
  }
  /* Where the ship stood as built: a notch the refits are read against. */
  .stock {
    position: absolute;
    z-index: 2;
    inset-block: 0;
    left: calc(var(--stock) * 100% - 1px);
    width: 2px;
    background: #f8fafc;
    box-shadow: 0 0 0 1px rgb(2 6 23 / 80%);
  }
  /* The equipped share is the ship's teal; a change paints only the gained or lost span. */
  .fill.base {
    width: calc(min(var(--current), var(--next)) * 100%);
    background: linear-gradient(180deg, #99f6e4, #5eead4 55%, #2a9d8f);
  }
  .fill.change {
    left: calc(min(var(--current), var(--next)) * 100%);
    width: calc(max(var(--current) - var(--next), var(--next) - var(--current)) * 100%);
  }
  .is-better .fill.change {
    background: #4ade80;
    box-shadow: 0 0 8px rgb(74 222 128 / 60%);
  }
  .is-worse .fill.change {
    background: repeating-linear-gradient(
      135deg,
      rgb(244 63 94 / 85%) 0 3px,
      rgb(244 63 94 / 45%) 3px 6px
    );
  }
  .is-trade .fill.change {
    background: #fdba74;
  }
</style>
