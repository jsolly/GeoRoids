/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import { LOADOUT_REFIT, STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { actor, isRecord, testWorld } from './server.helpers';

/** Inside the Town Square dock, and far out past it. */
const DOCK = { x: 120, y: 0 };
const OPEN_SPACE = { x: 4000, y: 2500 };

test('A pilot docked at Town Square refits a module, every crewmate sees it, and away from the dock a refit is refused', async () => {
  // The world stands still while the scene is set: nothing moves until the scenario steps it.
  const world = await testWorld({
    seed: 41,
    scene: {
      pilots: [
        { name: 'Fitter', kit: 'scout', at: DOCK },
        { name: 'Wingmate', kit: 'scout', at: { x: DOCK.x, y: DOCK.y + 160 } },
      ],
      joinProtection: false,
    },
  });
  const [fitter, wingmate] = [world.pilot('Fitter'), world.pilot('Wingmate')];
  expect(actor(await wingmate.frame(), fitter.id).loadout).toEqual(STOCK_LOADOUT);

  // Docked, the pilot swaps the stock drive for the Torch Drive.
  const torch = withModule(STOCK_LOADOUT, 'engine-torch');
  const asked = fitter.wire.mark();
  fitter.send('setLoadout', { loadout: torch });
  await fitter.settle();
  const answer = fitter.wire.messages
    .slice(asked)
    .find((message) => message.type === 'loadoutResult');
  if (!answer || !isRecord(answer.data)) {
    throw new Error('The pilot was never answered');
  }
  expect(answer.data['loadout']).toEqual(torch);
  await world.step(1);
  const [own, seen] = [await fitter.frame(), await wingmate.frame()];
  expect(own.tick).toBe(seen.tick);
  expect(actor(own, fitter.id).loadout).toEqual(torch);
  expect(actor(seen, fitter.id).loadout).toEqual(torch);

  // Once the launch window has closed, out past the dock, the server keeps the fitted modules.
  await world.step(LOADOUT_REFIT.LAUNCH_WINDOW_FRAMES);
  world.place(fitter, OPEN_SPACE);
  const refused = fitter.wire.mark();
  fitter.send('setLoadout', { loadout: withModule(torch, 'laser-lance') });
  await fitter.settle();
  const refusal = fitter.wire.messages
    .slice(refused)
    .find((message) => message.type === 'loadoutResult');
  if (!refusal || !isRecord(refusal.data)) {
    throw new Error('The pilot was never told the refit was refused');
  }
  expect(refusal.data['message']).toBe(LOADOUT_REFIT.AWAY);
  await world.step(1);
  expect(actor(await fitter.frame(), fitter.id).loadout).toEqual(torch);
});
