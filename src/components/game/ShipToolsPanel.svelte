<script lang="ts">
  import type { HaulerUtilityId, ScoutUtilityId } from '../../../shared-types';
  import type { ShipToolsView } from '../../runtime/uiTypes';
  import Button from '../ui/button/button.svelte';

  let {
    view,
    onselect,
  }: {
    view: ShipToolsView;
    onselect: (toolId: HaulerUtilityId | ScoutUtilityId) => void;
  } = $props();

  let selectedTool = $derived(view.tools.find((tool) => tool.selected));
</script>

<section aria-label={`${view.kitName} tools`} class="ship-tools grid gap-3">
  <div class="grid gap-2">
    {#each view.tools as tool (tool.id)}
      <Button
        variant={tool.selected ? 'secondary' : 'outline'}
        aria-pressed={tool.selected}
        disabled={!tool.available}
        onclick={() => onselect(tool.id)}
        class="min-h-11 h-auto min-w-0 flex-col items-start gap-1 whitespace-normal px-3 py-3 text-left"
      >
        <span>{tool.name}{tool.selected ? ' · Selected' : ''}</span>
        {#if !tool.owned}
          <span class="text-xs font-normal text-muted-foreground"
            >Locked · Find in spider nests</span
          >
        {/if}
      </Button>
    {/each}
  </div>
  {#if selectedTool}
    <p class="text-sm leading-relaxed text-muted-foreground">{selectedTool.copy}</p>
  {/if}
</section>

<style>
  .ship-tools {
    font-family: var(--font-sans);
  }
</style>
