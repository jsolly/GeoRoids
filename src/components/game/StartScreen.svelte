<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ShipKitId } from '../../../shared-types';
  import type { GameMenuView, GamePreference } from '../../runtime/uiTypes';
  import Button from '../ui/button/button.svelte';
  import Input from '../ui/input/input.svelte';
  import CopyControl from './CopyControl.svelte';
  import Preferences from './Preferences.svelte';
  import ShipPicker from './ShipPicker.svelte';
  import ShipSpec from './ShipSpec.svelte';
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
  <form onsubmit={submit} class="layout" aria-busy={joining}>
    <div class="console">
      <span class="console-corner tl" aria-hidden="true"></span>
      <span class="console-corner tr" aria-hidden="true"></span>
      <span class="console-corner bl" aria-hidden="true"></span>
      <span class="console-corner br" aria-hidden="true"></span>
      <header class="brand">
        <div class="logo-frame">
          <!-- The heading is the plain word; the drawn wordmark beside it is decoration. -->
          <h1 id="game-title" class="sr-only">GeoRoids</h1>
          <TitleWordmark />
        </div>
        <p class="tagline">
          <span class="tagline-rule" aria-hidden="true"></span>
          A cooperative spaceship game
          <span class="tagline-rule flip" aria-hidden="true"></span>
        </p>
      </header>

      <div class="field pilot">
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

      <div class="picker">
        <ShipPicker
          selectedKit={view.selectedKit}
          portraits={view.portraits}
          disabled={joining}
          {onselectship}
        />
        <Button
          id="open-hangar"
          type="button"
          variant="outline"
          class="mt-2 h-11 w-full justify-between"
          disabled={!ready || joining}
          onclick={onhangar}
        >
          <span>Hangar</span>
          <span class="text-xs text-muted-foreground">Refit modules · inspect your ship</span>
        </Button>
      </div>
      <div class="settings">
        <Preferences preferences={view.preferences} disabled={joining} {onpreference} />
      </div>

      {#if initializationError}
        <div role="alert" class="notice">
          <p>{initializationError}</p>
          <Button onclick={onretry} variant="outline" class="mt-3">Retry</Button>
        </div>
      {/if}
      {#if joinError}
        <p id="join-error" role="alert" class="join-error">{joinError}</p>
      {/if}

      <section class="crew-call" aria-labelledby="crew-call-title">
        <h2 id="crew-call-title" class="eyebrow">
          <span class="live-dot" aria-hidden="true"></span>Online co-op
        </h2>
        <p class="crew-call-copy">
          <strong>Two pilots against the world.</strong> One scans the belt, one hauls the rock home.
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

      <a href="/wiki/" class="manual-link">
        Field manual <span aria-hidden="true">↗</span>
      </a>
    </div>

    <!-- The hero shot frames itself in this window (`title-stage-window`, read by the title stage). -->
    <div id="title-stage-window" class="stage-window" aria-hidden="true"></div>

    <div class="spec">
      <ShipSpec kit={view.selectedKit} loadout={view.loadout} />
    </div>

    <div class="launch">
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
    </div>
  </form>
  {#if children}
    <div class="extra">{@render children()}</div>
  {/if}
</section>

<style>
  .start-screen {
    --title-gold-hi: #fef3c7;
    --title-gold: #fcd34d;
    --title-gold-deep: #b45309;
    --title-teal: #5eead4;
    --title-ink: #e6edf7;
    --title-muted: #94a3b8;
    --title-cut: 16px;
    position: fixed;
    z-index: 100;
    inset: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    color: var(--title-ink);
    font-family: var(--font-sans);
  }

  /* Desktop: one framed console on the left, the hero shot in the middle with the launch
     button under it, and the chosen hull's spec plate on the right. */
  .layout {
    display: grid;
    min-height: 100%;
    grid-template-columns: minmax(360px, 30rem) minmax(0, 1fr) minmax(250px, 19rem);
    grid-template-rows: minmax(0, 1fr) auto;
    grid-template-areas:
      'console stage spec'
      'console launch spec';
    gap: 0 28px;
    padding: max(24px, env(safe-area-inset-top)) max(32px, env(safe-area-inset-right))
      max(24px, env(safe-area-inset-bottom)) max(32px, env(safe-area-inset-left));
    background:
      radial-gradient(120% 90% at 58% 46%, rgb(3 7 18 / 0%) 40%, rgb(3 7 18 / 55%) 100%),
      linear-gradient(90deg, rgb(3 7 18 / 70%) 0, rgb(3 7 18 / 20%) 34rem, rgb(3 7 18 / 0%) 46rem);
  }

  .console {
    grid-area: console;
    align-self: center;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
    padding: 18px 20px 14px;
    clip-path: polygon(
      var(--title-cut) 0,
      calc(100% - var(--title-cut)) 0,
      100% var(--title-cut),
      100% calc(100% - var(--title-cut)),
      calc(100% - var(--title-cut)) 100%,
      var(--title-cut) 100%,
      0 calc(100% - var(--title-cut)),
      0 var(--title-cut)
    );
    border: 1px solid transparent;
    background:
      linear-gradient(180deg, rgb(16 30 50 / 90%), rgb(5 10 22 / 94%) 60%, rgb(4 8 18 / 96%))
        padding-box,
      linear-gradient(
          160deg,
          rgb(254 243 199 / 85%),
          rgb(252 211 77 / 30%) 22%,
          rgb(94 234 212 / 35%) 55%,
          rgb(252 211 77 / 70%)
        )
        border-box;
    box-shadow: inset 0 0 0 1px rgb(94 234 212 / 8%);
  }
  /* Gold corner brackets on the console frame. */
  .console-corner {
    position: absolute;
    width: 34px;
    height: 34px;
    border: 0 solid var(--title-gold);
    filter: drop-shadow(0 0 6px rgb(252 211 77 / 60%));
    pointer-events: none;
  }
  .console-corner.tl {
    top: 6px;
    left: 6px;
    border-width: 2px 0 0 2px;
  }
  .console-corner.tr {
    top: 6px;
    right: 6px;
    border-width: 2px 2px 0 0;
  }
  .console-corner.bl {
    bottom: 6px;
    left: 6px;
    border-width: 0 0 2px 2px;
  }
  .console-corner.br {
    right: 6px;
    bottom: 6px;
    border-width: 0 2px 2px 0;
  }

  .brand {
    display: grid;
    justify-items: center;
    gap: 6px;
  }
  /* The wordmark sits in its own lit plaque: a gold bevel with a light sweeping its rim. */
  .logo-frame {
    position: relative;
    width: 100%;
    padding: 14px 22px 10px;
    clip-path: polygon(
      22px 0,
      calc(100% - 22px) 0,
      100% 50%,
      calc(100% - 22px) 100%,
      22px 100%,
      0 50%
    );
    background:
      radial-gradient(70% 120% at 50% 0%, rgb(252 211 77 / 22%), transparent 70%),
      linear-gradient(180deg, rgb(30 22 6 / 85%), rgb(8 8 14 / 92%));
  }
  .logo-frame::before {
    content: '';
    position: absolute;
    inset: 0;
    clip-path: polygon(
      22px 0,
      calc(100% - 22px) 0,
      100% 50%,
      calc(100% - 22px) 100%,
      22px 100%,
      0 50%,
      22px 0,
      23px 2px,
      1.5px 50%,
      23px calc(100% - 2px),
      calc(100% - 23px) calc(100% - 2px),
      calc(100% - 1.5px) 50%,
      calc(100% - 23px) 2px,
      23px 2px
    );
    background: linear-gradient(
      100deg,
      #b45309 0%,
      #fde68a 30%,
      #fffbeb 38%,
      #fcd34d 46%,
      #92400e 70%,
      #fcd34d 100%
    );
    background-size: 240% 100%;
    background-position: 100% 0;
  }
  .start-screen[data-motion='on'] .logo-frame::before {
    animation: frame-sweep 6s ease-in-out infinite;
  }
  @keyframes frame-sweep {
    0%,
    15% {
      background-position: 100% 0;
    }
    55%,
    100% {
      background-position: 0% 0;
    }
  }
  .tagline {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0;
    color: var(--title-gold-hi);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1rem;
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
    min-height: 0;
  }

  .spec {
    grid-area: spec;
    align-self: center;
    min-width: 0;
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
  .console :global(.pilot-input) {
    height: 44px;
    border-color: rgb(94 234 212 / 35%);
    border-radius: 2px;
    background: rgb(2 6 16 / 75%);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.05rem;
    letter-spacing: 0.04em;
  }
  .console :global(.pilot-input:focus-visible) {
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

  .crew-call {
    display: grid;
    gap: 6px;
    margin-top: auto;
    padding: 12px 0 0;
    border-top: 1px solid rgb(94 234 212 / 20%);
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
    font-size: 0.85rem;
    line-height: 1.45;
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
  .manual-link {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    color: #e2e8f0;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.08em;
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

  /* The primary action: a lit gold slab anchored under the hero. */
  .launch {
    grid-area: launch;
    display: grid;
    justify-items: center;
    padding-top: 12px;
  }
  .enter {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    width: min(100%, 27rem);
    min-height: 64px;
    padding: 0 22px;
    border: 0;
    clip-path: polygon(
      22px 0,
      calc(100% - 22px) 0,
      100% 50%,
      calc(100% - 22px) 100%,
      22px 100%,
      0 50%
    );
    background:
      linear-gradient(180deg, rgb(255 255 255 / 50%), rgb(255 255 255 / 0%) 46%),
      linear-gradient(
        180deg,
        var(--title-gold-hi),
        var(--title-gold) 38%,
        #f59e0b 70%,
        var(--title-gold-deep)
      );
    color: #1c1204;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.4rem;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    text-shadow: 0 1px 0 rgb(255 255 255 / 45%);
    cursor: pointer;
    filter: drop-shadow(0 0 18px rgb(252 211 77 / 45%));
    transition:
      filter 160ms ease,
      transform 160ms ease;
  }
  .enter:hover:not(:disabled) {
    filter: brightness(1.08) saturate(1.1) drop-shadow(0 0 26px rgb(252 211 77 / 65%));
  }
  .enter:active:not(:disabled) {
    transform: translateY(1px);
  }
  .enter:focus-visible {
    outline: 3px solid var(--title-teal);
    outline-offset: -8px;
  }
  .enter:disabled {
    cursor: not-allowed;
    filter: saturate(0.4) brightness(0.75);
  }
  .start-screen[data-motion='on'] .enter:not(:disabled) {
    animation: enter-glow 2.4s ease-in-out infinite;
  }
  @keyframes enter-glow {
    50% {
      filter: drop-shadow(0 0 28px rgb(252 211 77 / 70%));
    }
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

  .extra {
    padding: 0 32px 24px;
  }

  /* Enter Universe: the menu peels away while the stage launches the chosen ship. */
  .start-screen.launching .layout {
    background: transparent;
  }
  .start-screen[data-motion='on'].launching .console {
    animation: console-out 200ms cubic-bezier(0.55, 0, 0.75, 0.2) forwards;
  }
  .start-screen[data-motion='on'].launching .spec {
    animation: spec-out 200ms cubic-bezier(0.55, 0, 0.75, 0.2) forwards;
  }
  .start-screen[data-motion='on'].launching .launch {
    animation: launch-out 180ms ease-in forwards;
  }
  @keyframes console-out {
    to {
      opacity: 0;
      transform: translateX(-56px);
    }
  }
  @keyframes spec-out {
    to {
      opacity: 0;
      transform: translateX(56px);
    }
  }
  @keyframes launch-out {
    to {
      opacity: 0;
      transform: translateY(24px) scale(0.96);
    }
  }

  /* Phones: one screen holds it all, in the flow (never floating over anything): logo, hero
     shot, the chosen hull's figures, the ship cards, the callsign, the settings, the launch
     button and the co-op invite; only the field manual link sits below. The hero shot takes
     whatever height is left. A blank callsign gets a generated one. */
  @media (max-width: 760px) {
    .layout {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-height: 100dvh;
      padding: max(8px, env(safe-area-inset-top)) 12px max(10px, env(safe-area-inset-bottom));
      background: linear-gradient(
        180deg,
        rgb(3 7 18 / 88%) 0,
        rgb(3 7 18 / 50%) 9%,
        rgb(3 7 18 / 0%) 15%,
        rgb(3 7 18 / 0%) 40%,
        rgb(3 7 18 / 90%) 50%
      );
    }
    .console {
      display: contents;
    }
    .console-corner {
      display: none;
    }
    .brand {
      order: 0;
    }
    .brand {
      gap: 2px;
    }
    .logo-frame {
      width: min(100%, 16rem);
      padding: 6px 18px 2px;
    }
    .tagline {
      gap: 8px;
      font-size: 0.78rem;
    }
    .stage-window {
      order: 1;
      flex: 1 1 200px;
      min-height: 170px;
    }
    .spec {
      order: 2;
      align-self: stretch;
    }
    .picker {
      order: 3;
    }
    .pilot {
      order: 4;
      grid-template-columns: auto 1fr;
      align-items: center;
      gap: 12px;
    }
    .console :global(.pilot-input) {
      height: 40px;
    }
    .settings {
      order: 5;
    }
    .settings :global(.preferences) {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0 18px;
    }
    .settings :global(.setting) {
      justify-content: space-between;
      min-height: 36px;
    }
    .settings :global(.setting-label) {
      flex: 1;
      font-size: 0.72rem;
    }
    .settings :global(.setting-switch) {
      flex: none;
    }
    .notice,
    .join-error {
      order: 6;
    }
    .launch {
      order: 7;
    }
    .enter {
      width: 100%;
      min-height: 52px;
      font-size: 1.1rem;
    }
    .crew-call {
      order: 8;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 2px 12px;
      margin-top: 0;
      padding-top: 8px;
    }
    .crew-call .eyebrow {
      font-size: 0.7rem;
    }
    .crew-call-copy {
      grid-column: 1;
      font-size: 0.74rem;
      line-height: 1.3;
    }
    .crew-call .invite {
      grid-column: 2;
      grid-row: 1 / span 2;
    }
    .manual-link {
      order: 9;
    }
    .start-screen[data-motion='on'].launching .console > *,
    .start-screen[data-motion='on'].launching .spec {
      animation: sheet-out 200ms cubic-bezier(0.55, 0, 0.75, 0.2) forwards;
    }
    @keyframes sheet-out {
      to {
        opacity: 0;
        transform: translateY(48px);
      }
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .start-screen *,
    .start-screen *::before {
      animation: none !important;
    }
  }
</style>
