<!--
  The GeoRoids wordmark: chamfered display letters in faceted Town Square gold,
  extruded toward the lower right like the lit slabs of the HUD. It is decoration:
  the start screen's heading is the plain word beside it.
-->
<script lang="ts">
  const word = 'GeoRoids';
  const depths = [6, 5, 4, 3, 2, 1];
</script>

<span class="wordmark" aria-hidden="true">
  <svg viewBox="0 0 424 100" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="wordmark-face" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fffbeb" />
        <stop offset="0.34" stop-color="#fde68a" />
        <stop offset="0.5" stop-color="#f6b93b" />
        <stop offset="0.52" stop-color="#d97706" />
        <stop offset="0.78" stop-color="#f59e0b" />
        <stop offset="1" stop-color="#fde68a" />
      </linearGradient>
      <linearGradient id="wordmark-side" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#92400e" />
        <stop offset="1" stop-color="#3b1d06" />
      </linearGradient>
      <linearGradient id="wordmark-sheen" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#ffffff" stop-opacity="0" />
        <stop offset="0.5" stop-color="#ffffff" stop-opacity="0.65" />
        <stop offset="1" stop-color="#ffffff" stop-opacity="0" />
      </linearGradient>
      <clipPath id="wordmark-letters">
        <text x="4" y="78" textLength="410" lengthAdjust="spacingAndGlyphs" class="letters">
          {word}
        </text>
      </clipPath>
    </defs>
    <!-- The teal light the letters stand in, showing as a lit edge under the gold. -->
    <text x="4" y="79" textLength="410" lengthAdjust="spacingAndGlyphs" class="letters halo">
      {word}
    </text>
    {#each depths as depth (depth)}
      <text
        x={4 + depth * 0.7}
        y={78 + depth}
        textLength="410"
        lengthAdjust="spacingAndGlyphs"
        class="letters"
        fill="url(#wordmark-side)"
      >
        {word}
      </text>
    {/each}
    <text
      x="4"
      y="78"
      textLength="410"
      lengthAdjust="spacingAndGlyphs"
      class="letters face"
      fill="url(#wordmark-face)"
    >
      {word}
    </text>
    <g clip-path="url(#wordmark-letters)">
      <rect class="sheen" x="-140" y="0" width="120" height="100" fill="url(#wordmark-sheen)" />
    </g>
  </svg>
</span>

<style>
  .wordmark {
    display: block;
    width: 100%;
    filter: drop-shadow(0 8px 18px rgb(0 0 0 / 60%)) drop-shadow(0 0 14px rgb(45 212 191 / 45%));
  }
  .wordmark svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .letters {
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 92px;
    font-weight: 700;
    letter-spacing: -1px;
  }
  .halo {
    fill: #0f766e;
    stroke: #2dd4bf;
    stroke-width: 7px;
    stroke-linejoin: bevel;
    opacity: 0.9;
  }
  .face {
    stroke: #7c2d12;
    stroke-width: 1.2px;
    paint-order: stroke;
  }
  .sheen {
    transform: skewX(-18deg);
  }
  :global(.start-screen[data-motion='on']) .sheen {
    animation: sheen 7s ease-in-out 1.2s infinite;
  }
  @keyframes sheen {
    0% {
      transform: skewX(-18deg) translateX(0);
    }
    22%,
    100% {
      transform: skewX(-18deg) translateX(640px);
    }
  }
  @media (max-width: 760px) {
    .wordmark {
      width: min(62vw, 20rem);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sheen {
      animation: none !important;
    }
  }
</style>
