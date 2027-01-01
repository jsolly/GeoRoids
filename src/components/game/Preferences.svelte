<!--
  The title's four settings as lit console keys: an icon and its name, bright when on, dark with
  a slash when off. Each key is one switch, so the whole tile takes the tap.
-->
<script lang="ts">
  import MusicIcon from '@lucide/svelte/icons/music';
  import SparklesIcon from '@lucide/svelte/icons/sparkles';
  import VibrateIcon from '@lucide/svelte/icons/vibrate';
  import Volume2Icon from '@lucide/svelte/icons/volume-2';
  import type { GameMenuView, GamePreference } from '../../runtime/uiTypes';
  import Switch from '../ui/switch/switch.svelte';

  let {
    preferences,
    disabled = false,
    onpreference,
  }: {
    preferences: GameMenuView['preferences'];
    disabled?: boolean;
    onpreference: (kind: GamePreference, enabled: boolean) => void;
  } = $props();

  const HELD_NOTE = 'Your device asks for reduced motion';
  const options = [
    { kind: 'sound', label: 'Sound', icon: Volume2Icon },
    { kind: 'music', label: 'Music', icon: MusicIcon },
    { kind: 'haptics', label: 'Haptics', icon: VibrateIcon },
    { kind: 'motion', label: 'Motion', icon: SparklesIcon },
  ] satisfies { kind: GamePreference; label: string; icon: typeof MusicIcon }[];
</script>

<fieldset class="preferences">
  <legend class="sr-only">Settings</legend>
  {#each options as option (option.kind)}
    {#if option.kind !== 'haptics' || preferences.hapticsAvailable}
      {const held = $derived(option.kind === 'motion' && !preferences.motionAvailable)}
      {const on = $derived(preferences[option.kind] && !held)}
      <div class={['key', { on, disabled: disabled || held }]}>
        <Switch
          id={`preference-${option.kind}`}
          aria-label={option.label}
          aria-describedby={held ? 'motion-held' : undefined}
          title={held ? HELD_NOTE : undefined}
          checked={on}
          disabled={disabled || held}
          class="key-switch"
          onCheckedChange={(enabled) => {
            if (!(disabled || held)) {
              onpreference(option.kind, enabled);
            }
          }}
        />
        <span class="key-icon" aria-hidden="true"><option.icon /></span>
        <span class="key-label" aria-hidden="true">{option.label}</span>
        {#if held}<span id="motion-held" class="sr-only">{HELD_NOTE}</span>{/if}
      </div>
    {/if}
  {/each}
</fieldset>

<style>
  .preferences {
    display: flex;
    gap: 6px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .key {
    position: relative;
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 3px;
    width: 70px;
    height: 52px;
    color: #94a3b8;
    transition: color 140ms ease;
  }
  .key.on {
    color: #99f6e4;
  }
  /* A held key stays readable: it goes dim and flat, never see-through. */
  .key.disabled {
    color: #7c8ba1;
  }
  /* The switch is the key's whole face; the icon and name draw over it. */
  .key :global(.key-switch) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 1px solid rgb(148 163 184 / 30%);
    border-radius: 3px;
    background: rgb(4 10 20 / 82%);
    cursor: pointer;
    transition:
      background 140ms ease,
      border-color 140ms ease;
  }
  .key :global(.key-switch:disabled) {
    cursor: not-allowed;
    opacity: 1;
  }
  .key :global(.key-switch:hover:not(:disabled)) {
    border-color: rgb(252 211 77 / 65%);
  }
  .key:has(:focus-visible) {
    color: #fef3c7;
  }
  .key :global(.key-switch:focus-visible) {
    outline: 2px solid #fcd34d;
    outline-offset: -2px;
    box-shadow: 0 0 16px rgb(252 211 77 / 45%);
  }
  .key :global(.key-switch[data-state='checked']) {
    border-color: rgb(94 234 212 / 45%);
    background:
      linear-gradient(90deg, transparent, #5eead4 30% 70%, transparent) 50% 100% / 80% 2px no-repeat,
      linear-gradient(180deg, rgb(20 184 166 / 6%), rgb(20 184 166 / 26%)),
      rgb(4 10 20 / 78%);
  }
  .key :global([data-slot='switch-thumb']) {
    display: none;
  }
  .key-icon,
  .key-label {
    position: relative;
    pointer-events: none;
  }
  .key-icon :global(svg) {
    display: block;
    width: 18px;
    height: 18px;
  }
  .key:not(.on) .key-icon::after {
    content: '';
    position: absolute;
    top: 8px;
    left: -3px;
    width: 24px;
    height: 2px;
    background: #94a3b8;
    box-shadow: 0 0 0 1px rgb(4 10 20);
    transform: rotate(-42deg);
  }
  .key-label {
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    line-height: 1;
    text-transform: uppercase;
  }
  @media (max-height: 700px) and (min-width: 761px) {
    .key {
      height: 44px;
    }
  }
  /* A phone's settings sheet: the keys share its whole width. */
  @media (max-width: 760px) {
    .preferences {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      gap: 8px;
    }
    .key {
      width: auto;
      height: 62px;
      gap: 6px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .key,
    .key :global(.key-switch) {
      transition: none;
    }
  }
</style>
