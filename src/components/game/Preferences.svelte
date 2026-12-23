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
      <label for={`preference-${option.kind}`} class="setting" class:disabled>
        <option.icon class="setting-icon" aria-hidden="true" />
        <span class="setting-label">{option.label}</span>
        <Switch
          id={`preference-${option.kind}`}
          aria-label={option.label}
          checked={preferences[option.kind]}
          {disabled}
          class="setting-switch"
          onCheckedChange={(enabled) => {
            if (!disabled) {
              onpreference(option.kind, enabled);
            }
          }}
        />
      </label>
    {/if}
  {/each}
</fieldset>

<style>
  .preferences {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 18px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .setting {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    color: #cbd5e1;
    cursor: pointer;
  }
  .setting.disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
  .setting :global(.setting-icon) {
    width: 16px;
    height: 16px;
    color: #5eead4;
  }
  .setting-label {
    font-family: 'Chakra Petch', var(--font-sans);
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .setting :global(.setting-switch) {
    width: 38px;
    height: 22px;
    border: 1px solid rgb(148 163 184 / 45%);
    background: rgb(2 6 16 / 80%);
  }
  .setting :global(.setting-switch[data-state='checked']) {
    border-color: rgb(94 234 212 / 90%);
    background: rgb(20 184 166 / 55%);
    box-shadow: 0 0 10px rgb(94 234 212 / 40%);
  }
  .setting :global(.setting-switch [data-slot='switch-thumb']) {
    width: 16px;
    height: 16px;
    margin-left: 2px;
    background: #94a3b8;
  }
  .setting :global(.setting-switch[data-state='checked'] [data-slot='switch-thumb']) {
    /* Replaces the primitive's own `translate`; a transform would add to it. */
    translate: 16px 0;
    background: #f0fdfa;
  }
</style>
