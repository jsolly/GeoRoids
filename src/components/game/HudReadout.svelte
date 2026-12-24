<script lang="ts">
  import type { HudReadoutView } from '../../runtime/hudReadout';

  let { view }: { view: HudReadoutView } = $props();
</script>

<!-- The canvas HUD's crash warning, event line and crew roster, in words for screen readers. -->
<div class="sr-only">
  <p id="incoming-readout" role="alert">{view.incoming ?? ''}</p>
  <p role="status">{view.hazard ?? ''}</p>
  <ul id="crew-readout" aria-label="Crew">
    {#each view.crewmates as crewmate (crewmate)}<li>{crewmate}</li>{/each}
  </ul>
</div>
