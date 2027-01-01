<script lang="ts">
  import BookIcon from '@lucide/svelte/icons/book-open';
  import ChevronIcon from '@lucide/svelte/icons/chevron-right';
  import TurnIcon from '@lucide/svelte/icons/rotate-3d';
  import SlidersIcon from '@lucide/svelte/icons/sliders-horizontal';
  import SpeakerIcon from '@lucide/svelte/icons/volume-2';
  import WrenchIcon from '@lucide/svelte/icons/wrench';
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { on } from 'svelte/events';
  import { getShipKit } from '../../../shared/shipKits';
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
    leaving,
    onleft,
    initializationError,
    joinError,
    nameRefused,
    onjoin,
    onretry,
    onselectship,
    onpreference,
    onhangar,
    notice,
    children,
  }: {
    view: GameMenuView;
    playerName: string;
    ready: boolean;
    /** The panels peel off the stage: from the press until they are gone. */
    leaving: boolean;
    /** They have gone, or cannot be seen going. */
    onleft: () => void;
    initializationError: string | null;
    joinError: string | null;
    /** `joinError` is about the pilot name. */
    nameRefused: boolean;
    onjoin: (name: string) => void;
    onretry: () => void;
    onselectship: (kit: ShipKitId) => void;
    onpreference: (kind: GamePreference, enabled: boolean) => void;
    onhangar: () => void;
    /** What the connection says, set at the head of the stage, clear of the logo. */
    notice: Snippet | null;
    children?: Snippet;
  } = $props();

  /** The console is the last panel out, on every layout; a cut-short exit counts as one made. */
  const watchExit: Attachment<HTMLElement> = (dock) => {
    const moved = ({ animationName }: AnimationEvent) => {
      if (leaving && animationName.endsWith('to-below')) {
        onleft();
      }
    };
    const offs = [on(dock, 'animationend', moved), on(dock, 'animationcancel', moved)];
    return () => {
      for (const off of offs) {
        off();
      }
    };
  };

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (ready && !leaving) {
      onjoin(playerName);
    }
  }

  let nameField = $state<HTMLInputElement | null>(null);
  /** Derived, so the field takes the cursor once per refusal, not on every change of the title. */
  const retypeName = $derived(nameRefused && !leaving);
  /** A refused name is ready to type over, except on a touch screen, whose keyboard only a tap opens. */
  $effect(() => {
    if (retypeName && !window.matchMedia('(pointer: coarse)').matches) {
      nameField?.focus();
      nameField?.select();
    }
  });

  /** Everyone shares one universe, so the game's own address is the invitation. */
  function inviteLink(): string {
    return `${window.location.origin}/`;
  }

  /** Phones keep the settings behind one key; wider screens always show them. */
  let settingsOpen = $state(false);
  let settingsKey = $state<HTMLElement | null>(null);

  /** The sheet covers the shot, so a press anywhere else puts it away. */
  const watchSheet: Attachment<HTMLElement> = (tools) =>
    on(window, 'pointerdown', ({ target }) => {
      if (!(target instanceof Node && tools.contains(target))) {
        settingsOpen = false;
      }
    });

  function closeSheet(event: KeyboardEvent) {
    if (event.key === 'Escape' && settingsOpen) {
      settingsOpen = false;
      settingsKey?.focus();
    }
  }

  /** The cue for turning the ship goes once the player has taken hold of it. */
  let turned = $state(false);

  const crewFlying = $derived((view.pilotsOnline ?? 0) > 0);
  /** Who a pilot would meet out there, from the server's own count. */
  const flying = $derived(
    view.pilotsOnline === null || view.pilotsOnline === 0
      ? 'Online co-op'
      : view.pilotsOnline === 1
        ? '1 pilot flying now'
        : `${view.pilotsOnline} pilots flying now`
  );
  const partnerKit = $derived(getShipKit(view.selectedKit === 'scout' ? 'hauler' : 'scout').name);
</script>

<svelte:window onkeydown={closeSheet} />

<section
  class={['start-screen dark', { launching: leaving }]}
  data-motion={view.preferences.motion ? 'on' : 'off'}
  aria-labelledby="game-title"
>
  <form onsubmit={submit} class="layout" aria-busy={leaving}>
    <!-- The hero shot frames itself in this window (read by the title stage); a drag here turns
         the ship. The partner's tag follows the second ship through the stage's own variables. -->
    <div
      id="title-stage-window"
      class="stage-window"
      data-ship={view.selectedKit}
      aria-hidden="true"
      onpointerdown={() => {
        turned = true;
      }}
    >
      <div class="cues">
        {#if view.soundWaits}
          <!-- Any first touch, click or key lets the music in, so this only says so. -->
          <span class="cue sound-cue">
            <SpeakerIcon aria-hidden="true" /><span class="for-mouse">Click for sound</span><span
              class="for-touch"
            >
              Tap for sound
            </span>
          </span>
        {/if}
        <span class={['cue turn-cue', { spent: turned }]}>
          <TurnIcon aria-hidden="true" /><span>Drag to turn</span>
        </span>
      </div>
    </div>
    <p id="title-partner-tag" class={['partner-tag', { live: crewFlying }]} aria-hidden="true">
      <span class="partner-ship">{partnerKit}</span>
      <span class="partner-note">{crewFlying ? flying : "Your partner's seat"}</span>
    </p>

    {@render notice?.()}

    {#if leaving && view.preferences.motion}
      <p class="launch-line">Launching…</p>
    {/if}

    <header id="title-brand" class="brand">
      <!-- The heading is the plain word; the drawn wordmark beside it is decoration. -->
      <h1 id="game-title" class="sr-only">GeoRoids</h1>
      <TitleWordmark />
      <p class="tagline">Two pilots against the world</p>
    </header>

    <div class="tools" {@attach watchSheet}>
      <Button
        bind:ref={settingsKey}
        id="open-settings"
        type="button"
        variant="outline"
        size="icon"
        class="settings-key"
        aria-label="Settings"
        aria-expanded={settingsOpen}
        aria-controls="title-settings"
        onclick={() => {
          settingsOpen = !settingsOpen;
        }}
      >
        <SlidersIcon aria-hidden="true" />
      </Button>
      <div id="title-settings" class={['settings', { open: settingsOpen }]}>
        <p class="settings-title" aria-hidden="true">Settings</p>
        <Preferences preferences={view.preferences} disabled={!ready || leaving} {onpreference} />
        <a href="/wiki/" class="manual-link">
          <BookIcon aria-hidden="true" /><span>Field manual</span>
        </a>
      </div>
    </div>

    <div class="bay">
      <ShipPicker
        selectedKit={view.selectedKit}
        portraits={view.portraits}
        disabled={!ready || leaving}
        {onselectship}
      />
      <ShipSpec kit={view.selectedKit} loadout={view.loadout} />
      <Button
        id="open-hangar"
        type="button"
        variant="outline"
        class="hangar-key"
        disabled={!ready || leaving}
        onclick={onhangar}
      >
        <WrenchIcon aria-hidden="true" />
        <span class="hangar-name">Hangar</span>
        <span class="hangar-note">Refit your ship</span>
        <ChevronIcon class="hangar-go" aria-hidden="true" />
      </Button>
    </div>

    <div class="dock" {@attach watchExit}>
      {#if initializationError}
        <div role="alert" class="notice">
          <p>{initializationError}</p>
          <Button onclick={onretry} variant="outline">Retry</Button>
        </div>
      {/if}
      {#if joinError}
        <p id="join-error" role="alert" class="notice">{joinError}</p>
      {/if}
      <div class="pilot">
        <label for="playerNameInput" class="eyebrow">Pilot name</label>
        <Input
          bind:ref={nameField}
          id="playerNameInput"
          name="pilotName"
          type="text"
          bind:value={playerName}
          maxlength={20}
          autocomplete="nickname"
          placeholder={view.fallbackName}
          disabled={leaving}
          aria-describedby={joinError ? 'join-error' : undefined}
          aria-invalid={nameRefused ? 'true' : undefined}
          class="pilot-input"
        />
      </div>
      <button id="start-game" type="submit" class="enter" disabled={!ready || leaving}>
        <span class="enter-chevrons" aria-hidden="true">
          <svg viewBox="0 0 24 16"><path d="M2 2l6 6-6 6M9 2l6 6-6 6M16 2l6 6-6 6" /></svg>
        </span>
        <span class="enter-label">
          {leaving ? 'Launching…' : ready ? 'Enter Universe' : 'Preparing game…'}
        </span>
        <span class="enter-chevrons flip" aria-hidden="true">
          <svg viewBox="0 0 24 16"><path d="M2 2l6 6-6 6M9 2l6 6-6 6M16 2l6 6-6 6" /></svg>
        </span>
      </button>
      <section class={['crew', { crewed: crewFlying }]} aria-labelledby="crew-title">
        <div class="crew-text">
          <h2 id="crew-title" class="crew-count">
            <span class="live-dot" aria-hidden="true"></span>{flying}
          </h2>
          <p class="crew-copy">Everyone shares one universe</p>
        </div>
        <CopyControl
          id="invite-link"
          name="invite link"
          label="Copy invite link"
          value={inviteLink}
        />
      </section>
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
    --title-muted: #a3b1c6;
    --title-out: 200ms cubic-bezier(0.55, 0, 0.75, 0.2) forwards;
    position: fixed;
    z-index: 100;
    inset: 0;
    overflow: hidden auto;
    overscroll-behavior: contain;
    color: var(--title-ink);
    font-family: var(--font-sans);
  }

  /* The whole screen is the stage. The logo, the ship bay and the settings stand down
     its left side, clear of the ships and the furnace, and a launch console runs along the
     bottom edge, always in view however short the window. */
  .layout {
    position: relative;
    display: grid;
    min-height: 100dvh;
    grid-template-columns: clamp(320px, 30vw, calc(500px * var(--grow))) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto auto;
    grid-template-areas:
      'brand stage'
      'bay stage'
      'tools stage'
      'dock dock';
    --grow: 1;
    column-gap: 24px;
    padding: max(22px, env(safe-area-inset-top)) max(32px, env(safe-area-inset-right)) 0
      max(32px, env(safe-area-inset-left));
    background: linear-gradient(
      90deg,
      rgb(3 7 18 / 84%) 0,
      rgb(3 7 18 / 62%) min(24vw, 25rem),
      rgb(3 7 18 / 0%) min(44vw, 46rem)
    );
  }

  .stage-window {
    position: relative;
    grid-column: 2;
    grid-row: 1 / 4;
    min-height: 0;
    cursor: grab;
    touch-action: pan-y;
  }
  .stage-window:active {
    cursor: grabbing;
  }
  .cues {
    position: absolute;
    right: 24%;
    bottom: 26px;
    display: flex;
    gap: 8px;
    pointer-events: none;
  }
  .cue {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 5px 11px;
    border: 1px solid rgb(94 234 212 / 34%);
    border-radius: 3px;
    background: rgb(4 10 20 / 62%);
    color: #c7f5ec;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.85rem;
    font-weight: 600;
    transition: opacity 260ms ease;
  }
  .cue :global(svg) {
    width: 17px;
    height: 17px;
    color: var(--title-teal);
  }
  .turn-cue.spent {
    opacity: 0;
  }
  /* Late, so a browser that starts the music by itself never shows it. */
  .sound-cue {
    animation: fade-in 500ms ease 1.2s backwards;
  }
  .for-touch {
    display: none;
  }
  @media (pointer: coarse) {
    .for-mouse {
      display: none;
    }
    .for-touch {
      display: inline;
    }
  }
  .partner-tag {
    position: fixed;
    z-index: 1;
    top: 0;
    left: 0;
    margin: 0;
    padding: 2px 10px 18px;
    background:
      linear-gradient(rgb(148 197 255 / 60%), rgb(148 197 255 / 0%)) 50% 100% / 1px 13px no-repeat,
      linear-gradient(rgb(4 10 20 / 66%), rgb(4 10 20 / 66%)) 0 0 / 100% calc(100% - 15px) no-repeat;
    color: #bcd4f5;
    font-size: 1rem;
    text-align: center;
    text-shadow:
      0 0 6px #030712,
      0 1px 2px #030712;
    white-space: nowrap;
    transform: translate(var(--partner-x, -100vw), var(--partner-y, 0)) translate(-50%, -100%);
    opacity: var(--partner-shown, 1);
    pointer-events: none;
  }
  .partner-tag.live .partner-note {
    color: #6ee7b7;
    font-weight: 600;
  }
  .partner-ship {
    margin-right: 4px;
    color: #e0edff;
    font-family: 'Chakra Petch', var(--font-sans);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .brand {
    grid-area: brand;
    position: relative;
    display: grid;
    justify-items: start;
    gap: 4px;
    width: clamp(320px, 36vw, 660px);
    pointer-events: none;
  }
  .tagline {
    margin: 0;
    color: var(--title-gold-hi);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: clamp(1.1rem, 1.45vw, 1.5rem);
    font-weight: 600;
    letter-spacing: 0.02em;
    text-shadow: 0 1px 8px rgb(3 7 18 / 90%);
    white-space: nowrap;
  }

  .tools {
    grid-area: tools;
    z-index: 2;
    display: flex;
    align-items: flex-end;
    padding: 0 0 6px;
    pointer-events: none;
  }
  .tools > :global(*) {
    pointer-events: auto;
  }
  .tools :global(.settings-key) {
    display: none;
    width: 44px;
    height: 44px;
    border-color: rgb(94 234 212 / 45%);
    border-radius: 3px;
    background: rgb(4 10 20 / 78%);
    color: #99f6e4;
  }
  .settings {
    display: flex;
    gap: 6px;
  }
  .settings-title {
    display: none;
  }
  .manual-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 52px;
    padding: 0 16px;
    border: 1px solid rgb(148 163 184 / 30%);
    border-radius: 3px;
    background: rgb(4 10 20 / 70%);
    color: #e2e8f0;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.95rem;
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .manual-link :global(svg) {
    width: 18px;
    height: 18px;
    color: var(--title-teal);
  }
  .manual-link:hover {
    border-color: rgb(252 211 77 / 65%);
    color: var(--title-gold);
  }
  /* The keyboard's place wears the gold of a chosen ship, on every control here. */
  .manual-link:focus-visible,
  .start-screen :global(:is(.settings-key, .hangar-key, .crew button):focus-visible) {
    border-color: var(--title-gold);
    outline: 2px solid var(--title-gold);
    outline-offset: -2px;
    box-shadow: 0 0 16px rgb(252 211 77 / 45%);
    color: var(--title-gold-hi);
  }

  .bay {
    grid-area: bay;
    position: relative;
    align-self: center;
    z-index: 1;
    display: grid;
    gap: clamp(14px, 2.2vh, 22px);
    min-width: 0;
    padding: 12px 0;
  }
  /* A lit door, plainly a button: the second thing to press after the launch. */
  .bay :global(.hangar-key) {
    --cut: 12px;
    justify-content: flex-start;
    gap: 12px;
    width: 100%;
    height: 54px;
    padding: 0 16px;
    clip-path: polygon(
      var(--cut) 0,
      100% 0,
      100% calc(100% - var(--cut)),
      calc(100% - var(--cut)) 100%,
      0 100%,
      0 var(--cut)
    );
    border: 1px solid transparent;
    border-radius: 0;
    background:
      linear-gradient(180deg, rgb(24 122 116), rgb(10 62 66)) padding-box,
      linear-gradient(135deg, #99f6e4, rgb(45 212 191 / 70%)) border-box;
    color: #f0fdfa;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .bay :global(.hangar-key svg) {
    width: 20px;
    height: 20px;
    color: #99f6e4;
  }
  .bay :global(.hangar-key .hangar-go) {
    margin-left: auto;
  }
  .bay :global(.hangar-key:hover:not(:disabled)) {
    background:
      linear-gradient(180deg, rgb(35 158 148), rgb(14 86 90)) padding-box,
      linear-gradient(135deg, #f0fdfa, #5eead4) border-box;
  }
  .bay :global(.hangar-key:disabled) {
    opacity: 1;
    filter: saturate(0.45) brightness(0.8);
  }
  .hangar-note {
    color: #ccfbf1;
    font-family: var(--font-sans);
    font-size: 1rem;
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
  }

  /* The launch console: pilot, the primary action and the crew on one lit rail. */
  .dock {
    grid-area: dock;
    position: sticky;
    z-index: 3;
    bottom: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(300px, 26rem) minmax(0, 1fr);
    align-items: center;
    gap: 0 28px;
    margin: 0 calc(-1 * max(32px, env(safe-area-inset-right))) 0
      calc(-1 * max(32px, env(safe-area-inset-left)));
    padding: 0 max(32px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom))
      max(32px, env(safe-area-inset-left));
    background:
      linear-gradient(
          90deg,
          rgb(94 234 212 / 25%),
          rgb(252 211 77 / 85%) 38% 62%,
          rgb(94 234 212 / 25%)
        )
        0 22px / 100% 1px no-repeat,
      linear-gradient(180deg, rgb(9 20 34 / 88%), rgb(3 7 18 / 96%)) 0 23px / 100% 100% no-repeat;
  }
  .pilot {
    display: grid;
    grid-template-columns: max-content minmax(0, 17rem);
    align-items: center;
    gap: 14px;
    padding-top: 32px;
  }
  .eyebrow {
    color: var(--title-muted);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.95rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    white-space: nowrap;
  }
  .pilot :global(.pilot-input) {
    height: 44px;
    border-color: rgb(94 234 212 / 40%);
    border-radius: 3px;
    background: rgb(2 6 16 / 85%);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.05rem;
    letter-spacing: 0.04em;
  }
  .pilot :global(.pilot-input:focus-visible) {
    border-color: var(--title-gold);
    box-shadow: 0 0 0 3px rgb(252 211 77 / 22%);
  }

  .notice {
    display: flex;
    grid-column: 1 / -1;
    align-items: center;
    justify-content: center;
    gap: 16px;
    margin: 0 0 10px;
    padding: 10px 14px;
    border: 1px solid rgb(248 113 113 / 45%);
    background: rgb(69 10 10 / 92%);
    color: #fecaca;
    font-size: 0.9rem;
  }

  .crew {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 16px;
    padding-top: 32px;
  }
  .crew-text {
    min-width: 0;
    text-align: right;
  }
  .crew-count {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin: 0;
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.05rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .live-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #34d399;
    box-shadow: 0 0 10px #34d399;
  }
  .crew-copy {
    margin: 0;
    color: var(--title-muted);
    font-size: 0.95rem;
  }
  .crew :global(button) {
    height: 44px;
    border-color: rgb(94 234 212 / 50%);
    border-radius: 3px;
    background: rgb(20 184 166 / 14%);
    color: #ccfbf1;
    font-family: 'Chakra Petch', var(--font-sans);
    font-weight: 600;
  }
  .crew :global(button:hover:not(:disabled)) {
    border-color: rgb(153 246 228 / 90%);
    background: rgb(20 184 166 / 28%);
  }

  /* The primary action: a lit gold slab standing proud of the console. */
  .enter {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 16px;
    width: 100%;
    min-height: 66px;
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
    font-size: 1.45rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    text-shadow: 0 1px 0 rgb(255 255 255 / 45%);
    white-space: nowrap;
    cursor: pointer;
    transition:
      filter 160ms ease,
      transform 160ms ease;
  }
  .enter:hover:not(:disabled) {
    filter: brightness(1.1) saturate(1.1);
    transform: translateY(-2px);
  }
  .enter:active:not(:disabled) {
    transform: translateY(1px) scale(0.985);
  }
  .enter:focus-visible {
    outline: 3px solid #0f766e;
    outline-offset: -8px;
  }
  .enter:disabled {
    cursor: not-allowed;
    filter: saturate(0.4) brightness(0.75);
  }
  /* A light crosses the slab's face now and then. */
  .enter::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      105deg,
      transparent 38%,
      rgb(255 255 255 / 75%) 50%,
      transparent 62%
    );
    transform: translateX(-100%);
    pointer-events: none;
  }
  .start-screen[data-motion='on'] .enter:not(:disabled)::after {
    animation: enter-sheen 4.2s ease-in-out 1s infinite;
  }
  @keyframes enter-sheen {
    0% {
      transform: translateX(-100%);
    }
    24%,
    100% {
      transform: translateX(100%);
    }
  }
  .enter-chevrons {
    display: inline-flex;
    flex: none;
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

  .extra:not(:empty) {
    padding: 0 32px 24px;
  }

  /* Arrival: the consoles slide onto the stage under a logo that is there from the first frame. */
  .start-screen[data-motion='on'] .bay {
    animation: from-left 420ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
  }
  .start-screen[data-motion='on'] .dock {
    animation: from-below 420ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
  }
  @keyframes from-left {
    from {
      opacity: 0;
      transform: translateX(-28px);
    }
  }
  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }
  @keyframes fade-out {
    to {
      opacity: 0;
    }
  }
  @keyframes from-below {
    from {
      opacity: 0;
      transform: translateY(28px);
    }
  }

  /* Enter Universe: the menu peels away while the stage launches the chosen ship. */
  .start-screen[data-motion='on'].launching .layout {
    background: transparent;
  }
  /* With motion off the menu stands as it is until play takes its place, in one cut. */
  .start-screen[data-motion='off'].launching
    :global(:is(button:disabled, input:disabled, .ship-card.disabled)) {
    opacity: 1;
  }
  .start-screen.launching :is(.partner-tag, .cues) {
    visibility: hidden;
  }
  /* The word on the key it was pressed with, for as long as there is no launch to watch. */
  .launch-line {
    position: fixed;
    inset: auto 0 max(9dvh, env(safe-area-inset-bottom));
    animation: fade-in 200ms ease-out 250ms backwards;
    text-align: center;
    text-shadow: 0 1px 10px rgb(3 7 18);
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: 0.04em;
  }
  .start-screen[data-motion='on'].launching :is(.brand, .bay) {
    animation: to-left var(--title-out);
  }
  .start-screen[data-motion='on'].launching .tools {
    animation: to-above var(--title-out);
  }
  .start-screen[data-motion='on'].launching .dock {
    animation: to-below var(--title-out);
  }
  @keyframes to-left {
    to {
      opacity: 0;
      transform: translateX(-56px);
    }
  }
  @keyframes to-above {
    to {
      opacity: 0;
      transform: translateY(-32px);
    }
  }
  @keyframes to-below {
    to {
      opacity: 0;
      transform: translateY(56px);
    }
  }

  @media (max-width: 1180px) {
    /* A whole pilot name and the invite come before a wider launch. */
    .dock {
      grid-template-columns: minmax(12rem, 1fr) minmax(280px, 26rem) minmax(10rem, 1fr);
    }
    .crew-copy {
      display: none;
    }
    .pilot {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
      padding-top: 28px;
    }
    .dock {
      gap: 0 18px;
    }
    /* Too narrow for it beside the launch: the tag over the partner's ship says who is out there. */
    .crew-text {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  /* A tall screen: the whole menu grows with the glass. */
  @media (min-height: 960px) and (min-width: 1600px) {
    .layout {
      --grow: 1.2;
    }
    .bay,
    .tools,
    .tagline,
    .dock > :global(*) {
      zoom: var(--grow);
    }
    .brand {
      width: clamp(320px, 36vw, calc(660px * var(--grow)));
    }
    .dock {
      grid-template-columns:
        minmax(0, 1fr) minmax(300px, calc(26rem * var(--grow)))
        minmax(0, 1fr);
    }
  }
  @media (min-height: 1200px) and (min-width: 2000px) {
    .layout {
      --grow: 1.45;
    }
  }
  @media (min-height: 1400px) and (min-width: 2400px) {
    .layout {
      --grow: 1.7;
    }
  }
  /* A very wide screen: the menu stands nearer the ship. */
  @media (min-aspect-ratio: 2 / 1) and (min-width: 1700px) {
    .layout {
      grid-template-columns: clamp(500px, 25vw, calc(640px * var(--grow))) minmax(0, 1fr);
      padding-left: max(32px, 7vw);
      background: linear-gradient(
        90deg,
        rgb(3 7 18 / 84%) 0,
        rgb(3 7 18 / 62%) 30vw,
        rgb(3 7 18 / 0%) 46vw
      );
    }
    .dock {
      margin-left: -7vw;
      padding-right: 7vw;
      padding-left: 7vw;
    }
  }
  /* A short window: the ship's bay gives up its air before anything else does. */
  @media (max-height: 780px) and (min-width: 761px) {
    .brand {
      width: clamp(300px, 28vw, 460px);
    }
    .bay {
      gap: 11px;
      padding: 6px 0;
    }
    .bay :global(.hangar-key) {
      height: 46px;
    }
  }
  /* Shorter still, everything keeps its place above the console, on smaller keys. */
  @media (max-height: 700px) and (min-width: 761px) {
    .layout {
      padding-top: 12px;
    }
    .brand {
      gap: 0;
      width: clamp(240px, 22vw, 340px);
    }
    .tagline {
      font-size: 1.05rem;
    }
    .bay {
      gap: 7px;
      padding: 4px 0;
    }
    .bay :global(.hangar-key) {
      height: 42px;
    }
    .manual-link {
      height: 44px;
    }
    .enter {
      min-height: 58px;
    }
    .cues {
      bottom: 14px;
    }
  }

  /* A tablet upright: the shot takes the top of the screen from edge to edge, as on a phone, and
     the ship cards stand beside the figures under it. */
  @media (min-width: 761px) and (max-aspect-ratio: 1 / 1) {
    .layout {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: auto minmax(200px, 1fr) auto auto;
      grid-template-areas:
        'brand tools'
        'stage stage'
        'bay bay'
        'dock dock';
      background: linear-gradient(
        180deg,
        rgb(3 7 18 / 62%) 0,
        rgb(3 7 18 / 0%) 130px,
        rgb(3 7 18 / 0%) 54%,
        rgb(3 7 18 / 86%) 68%
      );
    }
    .stage-window {
      grid-area: stage;
    }
    .cues {
      right: 0;
      bottom: 14px;
    }
    .brand {
      width: clamp(250px, 34vw, 480px);
    }
    .tools {
      align-items: flex-start;
      padding: 6px 0 0;
    }
    .tools :global(.key) {
      width: 60px;
    }
    .bay {
      grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr) auto;
      gap: 16px 28px;
      padding: 0 0 18px;
    }
    .bay > :global(.ship-picker) {
      grid-row: 1 / 3;
    }
    .bay > :global(.ship-spec) {
      align-self: center;
    }
  }

  /* Phones upright: logo and settings key, the hero shot with whatever height is left, the ship
     cards and figures, then the console with the pilot's name, the launch and the invite. */
  @media (max-width: 760px) {
    .layout {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: auto minmax(120px, 1fr) auto auto;
      grid-template-areas:
        'brand tools'
        'stage stage'
        'bay bay'
        'dock dock';
      column-gap: 0;
      padding: max(10px, env(safe-area-inset-top)) 12px 0;
      background: linear-gradient(
        180deg,
        rgb(3 7 18 / 62%) 0,
        rgb(3 7 18 / 0%) 110px,
        rgb(3 7 18 / 0%) 44%,
        rgb(3 7 18 / 88%) 58%
      );
    }
    .stage-window {
      grid-area: stage;
    }
    /* Out of the ship's way, in the shot's corners: turning is the sign alone. */
    .cues {
      right: 0;
      bottom: 10px;
      left: 0;
      justify-content: space-between;
    }
    .turn-cue {
      margin-left: auto;
      padding: 7px;
    }
    .turn-cue span {
      display: none;
    }
    .partner-tag {
      display: none;
    }
    .tagline {
      font-size: clamp(0.88rem, 4.1vw, 1rem);
    }
    .brand {
      width: auto;
    }
    .tools {
      align-items: flex-start;
      padding: 0;
    }
    .tools :global(.settings-key) {
      display: inline-flex;
    }
    .settings {
      --cut: 14px;
      position: absolute;
      top: calc(max(10px, env(safe-area-inset-top)) + 54px);
      right: 12px;
      left: 12px;
      display: grid;
      gap: 12px;
      padding: 14px 16px 18px;
      clip-path: polygon(
        var(--cut) 0,
        100% 0,
        100% calc(100% - var(--cut)),
        calc(100% - var(--cut)) 100%,
        0 100%,
        0 var(--cut)
      );
      border: 1px solid transparent;
      background:
        linear-gradient(180deg, #0a1c2a, #050b16) padding-box,
        linear-gradient(135deg, rgb(148 197 255 / 60%), rgb(94 234 212 / 60%)) border-box;
    }
    .settings:not(.open) {
      display: none;
    }
    .settings-title {
      display: block;
      margin: 0;
      color: var(--title-gold-hi);
      font-family: 'Chakra Petch', var(--font-sans);
      font-size: 1.05rem;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .manual-link {
      justify-content: center;
      height: 46px;
      border-color: rgb(94 234 212 / 34%);
    }
    .manual-link span {
      position: static;
      width: auto;
      height: auto;
      clip-path: none;
    }
    /* The hangar's door stands beside the invite, on the console under the launch, so the bay
       it belongs to is stacked over that console. */
    .bay {
      position: static;
      z-index: 4;
      gap: 10px;
      padding: 0 0 8px;
    }
    .bay :global(.hangar-key) {
      position: absolute;
      z-index: 4;
      bottom: max(10px, env(safe-area-inset-bottom));
      left: 12px;
      width: calc(50% - 16px);
      height: 46px;
      padding: 0 14px;
      font-size: 1rem;
    }
    .hangar-note {
      display: none;
    }
    .dock {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
      margin: 0 -12px;
      padding: 10px 12px max(10px, env(safe-area-inset-bottom));
      background:
        linear-gradient(
            90deg,
            rgb(94 234 212 / 20%),
            rgb(252 211 77 / 75%) 40% 60%,
            rgb(94 234 212 / 20%)
          )
          0 0 / 100% 1px no-repeat,
        linear-gradient(180deg, rgb(8 18 31 / 97%), rgb(3 7 18 / 98%));
    }
    .notice {
      margin: 0;
    }
    .pilot {
      grid-template-columns: auto minmax(0, 1fr);
      gap: 12px;
      padding-top: 0;
    }
    .enter {
      min-height: 56px;
      font-size: 1.3rem;
    }
    .crew {
      min-height: 46px;
      padding-top: 0;
    }
    .crew :global(button) {
      width: calc(50% - 4px);
      height: 46px;
    }
  }

  /* Phones on their side: the stage keeps the left, and the whole console stacks on the right. */
  @media (max-height: 520px) and (min-width: 561px) {
    .layout {
      grid-template-columns: minmax(0, 1fr) min(23rem, 46vw);
      grid-template-rows: auto minmax(0, 1fr) auto;
      grid-template-areas:
        'brand tools'
        'stage bay'
        'stage dock';
      column-gap: 16px;
      --side: clamp(14px, 3.8vw, 32px);
      padding: max(10px, env(safe-area-inset-top)) max(var(--side), env(safe-area-inset-right)) 0
        max(var(--side), env(safe-area-inset-left));
      background: linear-gradient(
        270deg,
        rgb(3 7 18 / 88%) 0,
        rgb(3 7 18 / 62%) 22rem,
        transparent 30rem
      );
    }
    .stage-window {
      grid-column: 1;
      grid-row: 1 / 4;
    }
    .brand {
      width: 13rem;
    }
    .tools {
      justify-content: flex-end;
      padding: 0;
    }
    .hangar-note,
    .settings-title,
    .crew-text,
    .partner-tag,
    .turn-cue {
      display: none;
    }
    /* Clear of the Hangar key in the other corner. */
    .cues {
      right: 8px;
      bottom: 26px;
      left: auto;
    }
    .bay :global(.hangar-key) {
      position: fixed;
      top: auto;
      right: auto;
      bottom: max(10px, env(safe-area-inset-bottom));
      left: max(var(--side), env(safe-area-inset-left));
      width: auto;
      height: 44px;
    }
    .bay {
      gap: 8px;
      padding: 8px 0;
    }
    .dock {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: end;
      gap: 8px;
      margin: 0;
      padding: 0 0 max(10px, env(safe-area-inset-bottom));
      background: none;
    }
    .pilot,
    .crew {
      padding-top: 0;
    }
    .pilot {
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
    }
    .crew :global(button) {
      width: auto;
      height: 44px;
    }
    .enter {
      grid-row: 2;
      grid-column: 1 / -1;
      min-height: 52px;
      font-size: 1.2rem;
    }
  }

  /* A phone names the crew on the invite's own key: who is out there, then how to bring a friend. */
  @media (max-width: 760px), (max-height: 520px) and (min-width: 561px) {
    /* The hangar's door is placed by the screen, not by its panel, and a panel that moves would
       carry the door with it: on a phone, either way up, the panel only fades. */
    .start-screen[data-motion='on'] .bay {
      animation-name: fade-in;
    }
    .start-screen[data-motion='on'].launching .bay {
      animation-name: fade-out;
    }
    .crew.crewed {
      position: relative;
    }
    .crewed .crew-text {
      position: absolute;
      z-index: 1;
      top: 5px;
      right: 0;
      display: grid;
      justify-content: center;
      width: calc(50% - 4px);
      height: auto;
      overflow: visible;
      clip-path: none;
      pointer-events: none;
    }
    .crewed .crew-count {
      gap: 6px;
      color: #6ee7b7;
      font-size: min(0.9rem, 3.9vw);
      line-height: 1.3;
    }
    .layout:has(.crewed) .bay :global(.hangar-key) {
      height: 52px;
    }
    .crew.crewed :global(button) {
      height: 52px;
      padding-top: 24px;
      line-height: 1.2;
    }
  }
  @media (max-height: 520px) and (min-width: 561px) {
    .crewed .crew-text {
      width: 100%;
    }
    /* As wide as the count over it, with two figures in it. */
    .crew.crewed :global(button) {
      min-width: 11rem;
    }
  }

  /* The settings keep to the console's own width, off the furnace's fire: the manual is its sign alone. */
  @media (max-height: 520px) and (min-width: 761px) {
    .manual-link {
      justify-content: center;
      width: 44px;
      padding: 0;
    }
    .manual-link span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }

  /* The smallest phones on their side: the Hangar key fills the shot's foot. */
  @media (max-height: 520px) and (min-width: 561px) and (max-width: 760px) {
    .cues {
      display: none;
    }
  }
  @media (max-height: 370px) and (min-width: 561px) {
    .bay {
      padding: 4px 0;
    }
  }
  @media (max-height: 350px) and (min-width: 561px) {
    .bay :global(.ship-spec) {
      display: none;
    }
  }

  /* A small phone upright: the shot is short, so it goes to the ships alone. */
  @media (max-width: 760px) and (max-height: 700px) and (max-aspect-ratio: 1 / 1) {
    .turn-cue {
      display: none;
    }
    .brand {
      width: 56vw;
    }
  }

  /* An upright phone with its keyboard up: the name and the launch stay, the rest gives way. */
  @media (max-width: 560px) and (max-height: 520px) {
    .tagline,
    .crew,
    .partner-tag,
    .cues,
    .bay :global(.hangar-key),
    .bay :global(.ship-spec) {
      display: none;
    }
    .layout {
      grid-template-rows: auto minmax(60px, 1fr) auto auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .start-screen *,
    .start-screen *::after {
      animation: none !important;
      transition: none !important;
    }
  }
</style>
