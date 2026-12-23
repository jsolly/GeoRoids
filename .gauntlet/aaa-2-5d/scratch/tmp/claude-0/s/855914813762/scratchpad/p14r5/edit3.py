exec(open('/tmp/claude-0/s/855914813762/scratchpad/p14r5/edit1.py').read().split("sub('shared/meteors.ts'")[0])
sub('src/rendering/hud/hud.ts',[("""  const eventRect =
    event && eventShown > 0 ? placeEventLine(ctx, layout, event, layout.compact ? 0 : alertDrop) : null;
""","""  const eventDrop = layout.compact && called > 0 ? 0 : alertDrop;
  const eventRect =
    event && eventShown > 0 ? placeEventLine(ctx, layout, event, eventDrop) : null;
""")])
sub('src/components/game/CrewControls.svelte',[
("""  import { onDestroy } from 'svelte';
  import type { CrewAction }""","""  import CrossIcon from '@lucide/svelte/icons/cross';
  import { onDestroy } from 'svelte';
  import { COOPERATIVE } from '../../../shared/cooperativeRules';
  import type { CrewAction }"""),
("""    <Button variant="outline" class="hud-key" onclick={() => act({ kind: 'give-up' })}>
      Give up and respawn
    </Button>
  </section>{:else if shown}<div class="crew-controls hud-slab">
    {#if view.canWithdraw}<Button
        variant="outline"
        class="hud-key"
        onclick""","""    <Button
      variant="outline"
      class={['hud-key', { 'is-only-hope': !view.rescuer }]}
      onclick={() => act({ kind: 'give-up' })}
    >
      {view.rescuer ? 'Give up and respawn' : 'Respawn now'}
    </Button>
  </section>{:else if shown}<div class="crew-controls">
    {#if view.canWithdraw}<Button
        variant="outline"
        class="crew-action hud-slab"
        onclick"""),
("""        class="hud-key h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
        data-revive
        aria-pressed={active}
""","""        class={['crew-action rescue-action hud-slab', { 'is-reviving': active }]}
        style={`--revive: ${COOPERATIVE.reviveMs}ms`}
        data-revive
        aria-pressed={active}
        aria-describedby="revive-help"
"""),
("""        {active ? 'Cancel rescue of' : 'Revive'}
        {view.target.name}{view.reviveSeconds !== null ? ` · ${view.reviveSeconds}s` : ''}
      </Button>
      <p>Hold the button, or activate it to start or cancel rescue.</p>
""","""        <CrossIcon aria-hidden="true" />
        <span class="action-words">
          <b>{active ? 'Reviving' : 'Revive'} {view.target.name}</b>
          <small>{active ? `${view.reviveSeconds}s, keep holding` : 'Press and hold'}</small>
        </span>
      </Button>
      <span id="revive-help" class="sr-only">
        Hold the button, or activate it to start or cancel rescue.
      </span>
"""),
("""   * A crewmate's rescue and the supply tow sit bottom centre, clear of the HUD's corner panels, event line and radar: above
   * the desktop action dock, and on a phone above the touch controls, left of the radar. A
   * rescue's slab wears the rescue amber.
   */
  .crew-controls {
    --hud-rim: rgb(251 191 36 / 70%);
    position: absolute;""","""   * A crewmate's rescue and the supply tow are one lit key each: over the desktop action dock,
   * and on a phone beside the Hangar pad, in the thumb's reach and off the sky. The rescue key is
   * the medallion's amber, and fills green from the left while the hold runs.
   */
  .crew-controls {
    position: absolute;"""),
("""    gap: 6px 10px;
    z-index: 25;
    max-width: min(520px, calc(100% - 24px));
    padding: 8px 14px;
    touch-action: none;
  }
""","""    gap: 8px;
    z-index: 25;
    max-width: min(520px, calc(100% - 24px));
    touch-action: none;
  }
  .crew-controls :global(.crew-action) {
    height: 48px;
    min-width: 0;
    max-width: 100%;
    padding: 0 18px 0 14px;
    font-family: var(--font-sans);
    font-size: 14px;
    font-weight: 700;
  }
  .crew-controls :global(.rescue-action) {
    --hud-rim: #fde68a;
    justify-content: flex-start;
    gap: 10px;
    background:
      linear-gradient(180deg, rgb(255 251 235 / 34%), rgb(255 251 235 / 0%) 55%),
      linear-gradient(160deg, #b45309, #6b2f06);
    color: #fff7e6;
  }
  .crew-controls :global(.rescue-action > svg) {
    width: 22px;
    height: 22px;
    flex: none;
    fill: #fde68a;
    stroke: #fff7e6;
  }
  .crew-controls :global(.rescue-action.is-reviving) {
    --hud-rim: #bbf7d0;
    background:
      linear-gradient(180deg, rgb(240 253 244 / 30%), rgb(240 253 244 / 0%) 55%),
      linear-gradient(90deg, #16a34a, #22c55e) 0 0 / 0% 100% no-repeat,
      linear-gradient(160deg, #14532d, #052e16);
    animation: revive-fill var(--revive) linear forwards;
  }
  .crew-controls :global(.rescue-action.is-reviving > svg) {
    fill: #bbf7d0;
  }
  @keyframes -global-revive-fill {
    to {
      background-size:
        100% 100%,
        100% 100%,
        100% 100%;
    }
  }
  .action-words {
    display: grid;
    min-width: 0;
    text-align: left;
    line-height: 1.15;
  }
  .action-words b,
  .action-words small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .action-words small {
    color: rgb(255 247 230 / 82%);
    font-size: 11.5px;
    font-weight: 600;
  }
"""),
("""      /* Level with the radar's foot (the touch band's 112px reserve over the safe area). */
      bottom: calc(max(12px, env(safe-area-inset-bottom, 0px) + 8px) + 112px);
      left: 12px;
      right: calc(var(--radar-size, 112px) + 24px);
      transform: none;
      max-width: none;
    }
""","""      /* The Hangar pad's row (`ActionControls.svelte`): from its right edge to the radar. */
      bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 68px);
      left: calc(24px + clamp(48px, (100vw - 170px) / 3, 76px));
      right: calc(var(--radar-size, 112px) + 34px);
      flex-direction: column-reverse;
      flex-wrap: nowrap;
      align-items: stretch;
      transform: none;
      max-width: none;
    }
    .crew-controls :global(.crew-action) {
      padding: 0 10px;
      font-size: 13px;
    }
    .crew-controls :global(.rescue-action) {
      gap: 8px;
    }
"""),
("""  p {
    width: 100%;
    margin: 0;
    text-align: center;
    color: #fde68a;
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.04em;
  }
""",""),
("""  @media (max-height: 500px) {""","""  /* Nobody left to wait for: the way back into the fight is the thing to press. */
  .rescue-panel :global(.is-only-hope) {
    border-color: #fde68a;
    background: linear-gradient(180deg, #fbbf24, #b45309);
    color: #1c0f02;
    font-weight: 800;
  }
  .rescue-panel :global(.is-only-hope:hover:not(:disabled)) {
    background: linear-gradient(180deg, #fcd34d, #c2640c);
    color: #1c0f02;
  }
  @media (max-height: 500px) {"""),
])
sub('tests/server/pilots-dodge-a-meteor-they-see-coming.test.ts',[("/** Long enough for the first meteor aimed at each pilot to cross its whole run. */\nconst FRAMES = 280;","/** Long enough for the first meteor aimed at each pilot to cross its whole run, and no second. */\nconst FRAMES = 300;"),
("  expect(actor(last, stayer.id).health).toBeLessThan(100);","  // One hit costs a part of the hull, and no second one is on them before they can move.\n  expect(actor(last, stayer.id).health).toBe(100 - METEOR.damage);"),
("import { hazardPhase }","import { METEOR } from '../../shared/meteors';\nimport { hazardPhase }")])
