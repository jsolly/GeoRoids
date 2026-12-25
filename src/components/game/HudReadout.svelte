<script lang="ts">
  import type { HudReadoutView } from '../../runtime/hudReadout';

  let { view }: { view: HudReadoutView } = $props();
</script>

<!-- The canvas HUD's crash warning, losses, event clock, radar and crew roster, in words for screen readers. -->
<div class="sr-only">
  <p id="incoming-readout" role="alert">{view.incoming ?? ''}</p>
  <p id="loss-readout" role="alert">{view.loss ?? ''}</p>
  <p role="status">{view.hazard ?? ''}</p>
  <p id="radar-readout">{view.radar ?? ''}</p>
  <ul id="crew-readout" aria-label="Crew">
    {#each view.crewmates as crewmate (crewmate)}<li>{crewmate}</li>{/each}
  </ul>
</div>
