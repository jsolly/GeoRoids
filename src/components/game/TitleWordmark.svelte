<!--
  The GeoRoids wordmark: letters cut and chamfered like the game's minerals,
  lit from the upper left as the stage behind them is, their far edges catching
  the furnace. The first "o" holds a hill's contour lines, the second a live
  ember of ore. It is decoration: the start screen's heading is the plain word.
-->
<script lang="ts">
  import { cutWord } from './wordmarkCut';

  const depths = [7, 6, 5, 4, 3, 2, 1];
  const [hill, ember] = cutWord.eyes;
  /** The hill's contour lines, inside the letter's own window. */
  const contours = [
    'M-11.4 4.5C-7 1-8-7-1-8.5C6-10 9-4 8 2C7 8 0 9.5-4.5 8.5C-9 7.8-8.5 11-11.4 10.5',
    'M-5 0C-5.5-4-2-6 2-5.4C6-4.6 6 1 3.4 3.8C0.6 6.6-4.4 5-5 0Z',
    'M-1.6-0.4C-1.6-2.4 1-3 2.2-1.6C3.2 0 1.8 2.4 0 2.2C-1.2 2-1.6 1-1.6-0.4Z',
    'M-5-13.9C0-12 8-13 11.4-7',
    'M11.4 6C8 9 5 12 3 13.9',
  ];
  /** Big planes ground across the faces, so the light breaks over the word as over a stone. */
  const planes = [
    { d: 'M-4 0H92L52 90H-4Z', fill: '#fff7d6', opacity: 0.34 },
    { d: 'M92 0H150L176 42L118 90H52Z', fill: '#b45309', opacity: 0.2 },
    { d: 'M150 0H262L214 48L176 42Z', fill: '#fffbeb', opacity: 0.4 },
    { d: 'M214 48L262 0H330L300 90H190Z', fill: '#92400e', opacity: 0.24 },
    { d: 'M330 0H410L362 60L300 90Z', fill: '#fef3c7', opacity: 0.28 },
    { d: 'M410 0H460V90H300L362 60Z', fill: '#c2410c', opacity: 0.36 },
  ];
</script>

<span class="wordmark" aria-hidden="true">
  <svg viewBox="0 0 {cutWord.width} 92" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="wordmark-face" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fde9a9" />
        <stop offset="0.5" stop-color="#f3b33c" />
        <stop offset="1" stop-color="#c96a12" />
      </linearGradient>
      <linearGradient id="wordmark-side" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#0c3b43" />
        <stop offset="0.55" stop-color="#3a1c0a" />
        <stop offset="1" stop-color="#7a2e08" />
      </linearGradient>
      <linearGradient id="wordmark-sheen" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#ffffff" stop-opacity="0" />
        <stop offset="0.5" stop-color="#ffffff" stop-opacity="0.7" />
        <stop offset="1" stop-color="#ffffff" stop-opacity="0" />
      </linearGradient>
      <radialGradient id="wordmark-hill">
        <stop offset="0" stop-color="#5eead4" stop-opacity="0.85" />
        <stop offset="1" stop-color="#0f766e" stop-opacity="0.25" />
      </radialGradient>
      <radialGradient id="wordmark-ember">
        <stop offset="0" stop-color="#fff7d6" />
        <stop offset="0.4" stop-color="#fbbf24" />
        <stop offset="1" stop-color="#ea580c" stop-opacity="0" />
      </radialGradient>
      <clipPath id="wordmark-letters">
        <path d={cutWord.face} clip-rule="evenodd" />
      </clipPath>
    </defs>
    <path class="shade" d={cutWord.outline} transform="translate(3 6)" />
    {#each depths as depth (depth)}
      <path
        d={cutWord.outline}
        fill="url(#wordmark-side)"
        fill-rule="evenodd"
        transform="translate({depth * 0.55} {depth * 0.9})"
      />
    {/each}
    <path d={cutWord.face} fill="url(#wordmark-face)" fill-rule="evenodd" />
    <g clip-path="url(#wordmark-letters)">
      {#each planes as plane (plane.d)}
        <path d={plane.d} fill={plane.fill} opacity={plane.opacity} />
      {/each}
      <rect class="sheen" x="-140" y="0" width="110" height="92" fill="url(#wordmark-sheen)" />
    </g>
    {#each cutWord.facets as facet, index (index)}
      <path d={facet.d} fill={facet.fill} />
    {/each}
    {#if hill}
      <g transform="translate({hill.x} {hill.y})">
        <path
          d="M-7.9-13.9H7.9L11.4-10.4V10.4L7.9 13.9H-7.9L-11.4 10.4V-10.4Z"
          fill="url(#wordmark-hill)"
        />
        {#each contours as d (d)}
          <path class="contour" {d} />
        {/each}
      </g>
    {/if}
    {#if ember}
      <g transform="translate({ember.x} {ember.y})">
        <circle class="heat" r="19" fill="url(#wordmark-ember)" />
        <path d="M-1.5 -11L7 -7.5L9 1L4 10L-5 10.5L-9.4 3L-7.6 -6.5Z" fill="#5a1d06" />
        <path d="M-1.5 -11L7 -7.5L0.5 -1.5L-7.6 -6.5Z" fill="#fff1c2" />
        <path d="M-7.6 -6.5L0.5 -1.5L-5 10.5L-9.4 3Z" fill="#fbbf24" />
        <path d="M7 -7.5L9 1L0.5 -1.5Z" fill="#f97316" />
        <path d="M0.5 -1.5L9 1L4 10L-5 10.5Z" fill="#c2410c" />
      </g>
    {/if}
  </svg>
</span>

<style>
  .wordmark {
    display: block;
    width: 100%;
    position: relative;
  }
  /* Its glow and its shade on the sky: gradients, since a blurred filter would hold up the launch. */
  .wordmark::before {
    content: '';
    position: absolute;
    inset: -46% -14%;
    background:
      radial-gradient(24% 44% at 25% 46%, rgb(45 212 191 / 20%), transparent),
      radial-gradient(26% 44% at 73% 54%, rgb(249 115 22 / 26%), transparent),
      radial-gradient(50% 46% at 50% 52%, rgb(0 0 0 / 62%), transparent);
    pointer-events: none;
  }
  .wordmark svg {
    position: relative;
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .shade {
    fill: none;
    stroke: rgb(1 4 12 / 55%);
    stroke-width: 7px;
    stroke-linejoin: round;
  }
  .contour {
    fill: none;
    stroke: #ccfbf1;
    stroke-width: 0.9px;
    stroke-linejoin: round;
  }
  .sheen {
    transform: skewX(-18deg);
  }
  /* The word is cold metal until a light runs over it and it takes the furnace's heat. */
  :global(.start-screen[data-motion='on']) .wordmark svg {
    animation: struck 1300ms cubic-bezier(0.2, 0.7, 0.2, 1) backwards;
  }
  @keyframes struck {
    0% {
      filter: brightness(0.12) saturate(0.4);
    }
    38% {
      filter: brightness(0.35) saturate(0.6);
    }
    54% {
      filter: brightness(2.3) saturate(1.2);
    }
    100% {
      filter: brightness(1) saturate(1);
    }
  }
  :global(.start-screen[data-motion='on']) .sheen {
    animation: sheen 7s ease-in-out 0.25s infinite;
  }
  :global(.start-screen[data-motion='on']) .heat {
    animation: heat 2.6s ease-in-out infinite alternate;
  }
  @keyframes sheen {
    0% {
      transform: skewX(-18deg) translateX(0);
    }
    22%,
    100% {
      transform: skewX(-18deg) translateX(680px);
    }
  }
  @keyframes heat {
    from {
      opacity: 0.55;
    }
  }
  @media (max-width: 760px) {
    .wordmark {
      width: min(66vw, 22rem, 100%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wordmark svg,
    .sheen,
    .heat {
      animation: none !important;
    }
  }
</style>
