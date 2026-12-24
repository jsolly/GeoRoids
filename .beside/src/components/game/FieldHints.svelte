<script lang="ts">
  import type { FieldHintId, FieldHintView } from '../../ui/fieldHint';
  import Button from '../ui/button/button.svelte';

  let {
    hints,
    touch,
    onactivate,
  }: {
    hints: readonly FieldHintView[];
    touch: boolean;
    onactivate: (id: FieldHintId) => void;
  } = $props();
  function gate(event: KeyboardEvent) {
    if (event.code === 'Space' || event.code === 'Enter') {
      event.stopPropagation();
    }
  }
</script>

<div role="status" class="sr-only">
  {hints.map((hint) => hint.text || hint.actionLabel).join('. ')}
</div>
<div class={['field-hints', { 'is-touch': touch }]}>
  {#each hints as hint (hint.id)}
    {#if hint.actionLabel}
      <Button
        id={hint.id}
        variant="outline"
        class="hud-slab field-action min-h-11 px-6"
        onpointerdown={(event) => {
          if (event.pointerType === 'touch' || event.button === 0) {
            event.preventDefault();
          }
        }}
        onclick={(event) => {
          event.stopPropagation();
          onactivate(hint.id);
        }}
        onkeydown={gate}
      >
        {hint.actionLabel}
      </Button>
    {:else}
      <span id={hint.id} aria-hidden="true" class="hud-slab field-note">{hint.text}</span>
    {/if}
  {/each}
</div>

<style>
  /*
   * What the ship can do where it stands, over the action dock (on a phone, over the pads and the
   * radar), so a prompt never covers the place it is about. The canvas labels keep off this
   * ground: `prompt` in src/rendering/hud/hudLayout.ts.
   */
  .field-hints {
    position: fixed;
    z-index: 24;
    left: 50%;
    bottom: calc(max(16px, env(safe-area-inset-bottom, 0px)) + 72px);
    display: flex;
    flex-direction: column-reverse;
    align-items: center;
    gap: 8px;
    width: min(460px, calc(100vw - 24px));
    transform: translateX(-50%);
    font-family: var(--font-display);
    pointer-events: none;
  }
  .field-hints.is-touch {
    bottom: calc(max(20px, env(safe-area-inset-bottom, 0px) + 8px) + 144px);
  }
  .field-hints :global(.field-action) {
    --hud-rim: rgb(251 191 36 / 85%);
    pointer-events: auto;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .field-note {
    display: block;
    padding: 11px 18px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.35;
    text-align: center;
    white-space: nowrap;
  }
  @media (orientation: landscape) and (max-height: 500px) {
    .field-hints.is-touch {
      /* A phone on its side has no sky to spare: the prompt joins the control row, between the
         pads and the radar, so it never lies over the ship. */
      bottom: max(12px, env(safe-area-inset-bottom, 0px));
      left: 276px;
      right: calc(var(--radar-size, 104px) + 44px + env(safe-area-inset-right, 0px));
      width: auto;
      transform: none;
    }
    .field-hints.is-touch :global(.field-action) {
      height: 52px;
    }
  }
</style>
