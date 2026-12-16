<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ShipKitId } from '../../../shared-types';
  import type { GameMenuView, GamePreference } from '../../runtime/uiTypes';
  import Button from '../ui/button/button.svelte';
  import Input from '../ui/input/input.svelte';
  import CopyControl from './CopyControl.svelte';
  import Preferences from './Preferences.svelte';
  import ShipPicker from './ShipPicker.svelte';
  import TitleWordmark from './TitleWordmark.svelte';

  let {
    view,
    playerName = $bindable(''),
    ready,
    joining,
    initializationError,
    joinError,
    onjoin,
    onretry,
    onselectship,
    onpreference,
    onhangar,
    children,
  }: {
    view: GameMenuView;
    playerName: string;
    ready: boolean;
    joining: boolean;
    initializationError: string | null;
    joinError: string | null;
    onjoin: (name: string) => void;
    onretry: () => void;
    onselectship: (kit: ShipKitId) => void;
    onpreference: (kind: GamePreference, enabled: boolean) => void;
    onhangar: () => void;
    children?: Snippet;
  } = $props();

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (ready && !joining) {
      onjoin(playerName);
    }
  }

  /** Everyone shares one universe, so the game's own address is the invitation. */
  function inviteLink(): string {
    return `${window.location.origin}/`;
  }
</script>

<section
  class="start-screen dark"
  class:launching={joining}
  data-motion={view.preferences.motion ? 'on' : 'off'}
  aria-labelledby="game-title"
>
  <header class="brand">
    <h1 id="game-title"><TitleWordmark /></h1>
    <p class="tagline">
      <span class="tagline-rule" aria-hidden="true"></span>
      A cooperative spaceship game
      <span class="tagline-rule flip" aria-hidden="true"></span>
    </p>
  </header>

  <div class="stage-window" aria-hidden="true"></div>

  <div class="menu-rail">
    <form onsubmit={submit} class="menu-form" aria-busy={joining}>
      <div class="field">
        <label for="playerNameInput" class="eyebrow">Pilot name</label>
        <Input
          id="playerNameInput"
          name="pilotName"
          type="text"
          bind:value={playerName}
          maxlength={20}
          autocomplete="nickname"
          placeholder={view.fallbackName}
          disabled={joining}
          aria-describedby={joinError ? 'join-error' : undefined}
          class="pilot-input"
        />
      </div>

      <ShipPicker selectedKit={view.selectedKit} disabled={joining} {onselectship} />
      <Button
        id="open-hangar"
        type="button"
        variant="outline"
        class="h-11 w-full justify-between"
        disabled={!ready || joining}
        onclick={onhangar}
      >
        <span>Hangar</span>
        <span class="text-xs text-muted-foreground">Refit modules · inspect your ship</span>
      </Button>
      <Preferences preferences={view.preferences} disabled={joining} {onpreference} />

      {#if initializationError}
        <div role="alert" class="notice">
          <p>{initializationError}</p>
          <Button onclick={onretry} variant="outline" class="mt-3">Retry</Button>
        </div>
      {/if}
      {#if joinError}
        <p id="join-error" role="alert" class="join-error">{joinError}</p>
      {/if}

      <button id="start-game" type="submit" class="enter" disabled={!ready || joining}>
        <span class="enter-chevrons" aria-hidden="true">
          <svg viewBox="0 0 24 16"><path d="M2 2l6 6-6 6M9 2l6 6-6 6M16 2l6 6-6 6" /></svg>
        </span>
        <span class="enter-label">
          {joining ? 'Launching…' : ready ? 'Enter Universe' : 'Preparing game…'}
        </span>
        <span class="enter-chevrons flip" aria-hidden="true">
          <svg viewBox="0 0 24 16"><path d="M2 2l6 6-6 6M9 2l6 6-6 6M16 2l6 6-6 6" /></svg>
        </span>
      </button>
    </form>

    {@render children?.()}
  </div>

  <section class="crew-call" aria-labelledby="crew-call-title">
    <h2 id="crew-call-title" class="eyebrow">
      <span class="live-dot" aria-hidden="true"></span>Online co-op
    </h2>
    <p class="crew-call-copy">
      <strong>Two pilots against the world.</strong> One scans the belt, one hauls the rock home. Send
      a partner the link and fly together.
    </p>
    <div class="invite">
      <CopyControl
        id="invite-link"
        name="invite link"
        label="Copy invite link"
        value={inviteLink}
      />
    </div>
  </section>

  <footer class="menu-footer">
    <a href="/wiki/" class="manual-link">
      Field manual <span aria-hidden="true">↗</span>
    </a>
    <span class="build" role="group" aria-label="Game version">{view.buildInfo}</span>
  </footer>
</section>

<style>
  .start-screen {
    --title-gold-hi: #fef3c7;
    --title-gold: #fcd34d;
    --title-gold-deep: #b45309;
    --title-teal: #5eead4;
    --title-ink: #e6edf7;
    --title-muted: #94a3b8;
    --title-slab: linear-gradient(180deg, rgb(23 36 58 / 88%), rgb(6 10 22 / 92%));
    --title-cut: 14px;
    position: fixed;
    z-index: 100;
    inset: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: grid;
    grid-template-columns: minmax(340px, 29rem) 1fr;
    grid-template-rows: auto 1fr auto;
    grid-template-areas:
      'brand stage'
      'rail stage'
      'foot crew';
    padding: max(28px, env(safe-area-inset-top)) 0 max(20px, env(safe-area-inset-bottom))
      max(40px, env(safe-area-inset-left));
    background: linear-gradient(
      90deg,
      rgb(3 7 18 / 82%) 0,
      rgb(3 7 18 / 62%) 26rem,
      rgb(3 7 18 / 0%) 42rem
    );
    color: var(--title-ink);
    font-family: var(--font-sans);
  }

  .brand {
    grid-area: brand;
    padding: 0 0 16px;
  }
  .brand h1 {
    margin: 0;
    line-height: 0;
  }
  .tagline {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 6px 0 0;
    color: var(--title-gold-hi);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .tagline-rule {
    display: block;
    width: 34px;
    height: 8px;
    background:
      linear-gradient(90deg, transparent, var(--title-gold)) 0 3px / 100% 2px no-repeat,
      linear-gradient(90deg, transparent, var(--title-gold-deep)) 10px 0 / calc(100% - 10px) 1px
        no-repeat;
  }
  .tagline-rule.flip {
    transform: scaleX(-1);
  }

  .stage-window {
    grid-area: stage;
  }

  .menu-rail {
    grid-area: rail;
    display: grid;
    align-content: start;
    gap: 14px;
    min-width: 0;
  }

  .menu-form {
    display: grid;
    gap: 16px;
    padding: 20px 20px 22px;
    clip-path: polygon(
      var(--title-cut) 0,
      100% 0,
      100% calc(100% - var(--title-cut)),
      calc(100% - var(--title-cut)) 100%,
      0 100%,
      0 var(--title-cut)
    );
    border: 1px solid transparent;
    background:
      var(--title-slab) padding-box,
      linear-gradient(
          135deg,
          rgb(148 197 255 / 55%),
          rgb(94 234 212 / 18%) 45%,
          rgb(94 234 212 / 60%)
        )
        border-box;
  }

  .field {
    display: grid;
    gap: 6px;
  }
  .eyebrow {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--title-muted);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .menu-form :global(.pilot-input) {
    height: 46px;
    border-color: rgb(252 211 77 / 40%);
    border-radius: 2px;
    background: rgb(2 6 16 / 70%);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.05rem;
    letter-spacing: 0.04em;
  }
  .menu-form :global(.pilot-input:focus-visible) {
    border-color: var(--title-gold);
    box-shadow: 0 0 0 3px rgb(252 211 77 / 22%);
  }

  .notice {
    padding: 12px;
    border: 1px solid rgb(248 113 113 / 35%);
    background: rgb(127 29 29 / 25%);
    font-size: 0.875rem;
  }
  .join-error {
    margin: 0;
    color: #fca5a5;
    font-size: 0.875rem;
  }

  .enter {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
    min-height: 58px;
    margin-top: 2px;
    padding: 0 18px;
    border: 0;
    clip-path: polygon(
      18px 0,
      100% 0,
      100% calc(100% - 18px),
      calc(100% - 18px) 100%,
      0 100%,
      0 18px
    );
    background:
      linear-gradient(180deg, rgb(255 255 255 / 45%), rgb(255 255 255 / 0%) 46%),
      linear-gradient(
        180deg,
        var(--title-gold-hi),
        var(--title-gold) 38%,
        #f59e0b 70%,
        var(--title-gold-deep)
      );
    color: #1c1204;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.3rem;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    text-shadow: 0 1px 0 rgb(255 255 255 / 45%);
    cursor: pointer;
    transition:
      filter 160ms ease,
      transform 160ms ease;
  }
  .enter:hover:not(:disabled) {
    filter: brightness(1.08) saturate(1.1);
  }
  .enter:active:not(:disabled) {
    transform: translateY(1px);
  }
  .enter:focus-visible {
    outline: 3px solid var(--title-teal);
    outline-offset: -6px;
  }
  .enter:disabled {
    cursor: not-allowed;
    filter: saturate(0.4) brightness(0.75);
  }
  .enter-chevrons {
    display: inline-flex;
    width: 26px;
    height: 18px;
  }
  .enter-chevrons svg {
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2.6;
    stroke-linecap: square;
    opacity: 0.75;
  }
  .enter-chevrons.flip {
    transform: scaleX(-1);
  }
  .start-screen[data-motion='on'] .enter:not(:disabled) .enter-chevrons:not(.flip) {
    animation: chevrons-in 1.6s ease-in-out infinite;
  }
  .start-screen[data-motion='on'] .enter:not(:disabled) .enter-chevrons.flip {
    animation: chevrons-in-flip 1.6s ease-in-out infinite;
  }
  @keyframes chevrons-in {
    50% {
      transform: translateX(4px);
    }
  }
  @keyframes chevrons-in-flip {
    0%,
    100% {
      transform: scaleX(-1);
    }
    50% {
      transform: scaleX(-1) translateX(4px);
    }
  }

  .crew-call {
    grid-area: crew;
    align-self: end;
    justify-self: end;
    width: min(100%, 25rem);
    margin-right: max(32px, env(safe-area-inset-right));
    display: grid;
    gap: 8px;
    padding: 14px 18px 16px;
    clip-path: polygon(
      var(--title-cut) 0,
      100% 0,
      100% calc(100% - var(--title-cut)),
      calc(100% - var(--title-cut)) 100%,
      0 100%,
      0 var(--title-cut)
    );
    background: linear-gradient(180deg, rgb(15 30 48 / 78%), rgb(4 10 20 / 82%));
  }
  .crew-call .eyebrow {
    color: var(--title-teal);
  }
  .live-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #34d399;
    box-shadow: 0 0 10px #34d399;
  }
  .crew-call-copy {
    margin: 0;
    color: #cbd5e1;
    font-size: 0.875rem;
    line-height: 1.5;
  }
  .crew-call-copy strong {
    color: var(--title-ink);
    font-weight: 600;
  }
  .invite :global(button) {
    border-color: rgb(94 234 212 / 45%);
    border-radius: 2px;
    background: rgb(20 184 166 / 10%);
    color: #ccfbf1;
    font-family: 'Chakra Petch', var(--font-sans);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .menu-footer {
    grid-area: foot;
    align-self: end;
    margin-top: 10px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 0 4px;
    color: var(--title-muted);
    font-size: 0.78rem;
  }
  .manual-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    color: #e2e8f0;
    font-family: 'Chakra Petch', var(--font-sans);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-decoration: none;
    text-transform: uppercase;
  }
  .manual-link:hover {
    color: var(--title-gold);
  }
  .manual-link:focus-visible {
    outline: 2px solid var(--title-teal);
    outline-offset: 4px;
  }
  .build {
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  /* Enter Universe: the menu peels away while the stage launches the chosen ship. */
  .start-screen.launching {
    background: transparent;
  }
  .start-screen[data-motion='on'].launching .menu-rail,
  .start-screen[data-motion='on'].launching .menu-footer,
  .start-screen[data-motion='on'].launching .brand {
    animation: rail-out 420ms cubic-bezier(0.55, 0, 0.75, 0.2) forwards;
  }
  .start-screen[data-motion='on'].launching .crew-call {
    animation: crew-out 420ms cubic-bezier(0.55, 0, 0.75, 0.2) forwards;
  }
  @keyframes crew-out {
    to {
      opacity: 0;
      transform: translateY(32px);
    }
  }
  @keyframes rail-out {
    to {
      opacity: 0;
      transform: translateX(-48px);
    }
  }

  /* Phones: the stage holds the top of the screen and the menu rises from the bottom as a sheet. */
  @media (max-width: 760px) {
    .start-screen {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(28dvh, 1fr) auto auto auto;
      grid-template-areas:
        'brand'
        'stage'
        'rail'
        'crew'
        'foot';
      padding: max(14px, env(safe-area-inset-top)) 0 0;
      background: linear-gradient(180deg, rgb(3 7 18 / 55%), rgb(3 7 18 / 0%) 22%);
    }
    .brand {
      padding: 0 16px;
      text-align: center;
    }
    .tagline {
      justify-content: center;
      font-size: 0.92rem;
    }
    .menu-rail {
      gap: 12px;
      padding: 24px 12px max(14px, env(safe-area-inset-bottom));
      background: linear-gradient(180deg, rgb(3 7 18 / 0%), rgb(3 7 18 / 88%) 48px);
    }
    .menu-form {
      padding: 16px 14px 18px;
    }
    /* The primary action stays in reach while the sheet scrolls. */
    .enter {
      position: sticky;
      bottom: max(10px, env(safe-area-inset-bottom));
      z-index: 2;
    }
    .crew-call {
      justify-self: stretch;
      width: auto;
      margin: 0 12px;
    }
    .menu-footer {
      margin: 0;
      padding: 4px 16px max(14px, env(safe-area-inset-bottom));
      background: rgb(3 7 18 / 88%);
    }
    .start-screen[data-motion='on'].launching .menu-rail,
    .start-screen[data-motion='on'].launching .crew-call,
    .start-screen[data-motion='on'].launching .menu-footer {
      animation-name: sheet-out;
    }
    @keyframes sheet-out {
      to {
        opacity: 0;
        transform: translateY(64px);
      }
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .start-screen .enter-chevrons,
    .start-screen.launching .menu-rail,
    .start-screen.launching .crew-call,
    .start-screen.launching .menu-footer,
    .start-screen.launching .brand {
      animation: none !important;
    }
  }
</style>
