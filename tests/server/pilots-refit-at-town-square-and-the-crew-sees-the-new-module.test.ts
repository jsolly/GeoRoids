/* @vitest-environment node */
import { expect, it as test } from 'vitest';
import {
  LOADOUT_REFIT,
  modulesForSlot,
  type ShipLoadout,
  type ShipModuleId,
  STOCK_LOADOUT,
  withModule,
} from '../../shared/loadout';
import { SHIP_KIT_IDS } from '../../shared/shipKits';
import type { ShipKitId } from '../../shared-types';
import {
  actor,
  cruise,
  face,
  flyTogether,
  gap,
  hold,
  isRecord,
  latchAhead,
  latestFrame,
  PredictedAgainstServer,
  PredictingClient,
  rockIn,
  testWorld,
  thrustX,
} from './server.helpers';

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

/** Every hull frame under every drive, each with one of the kit's lasers and its tow rig or scanner. */
function refits(kit: ShipKitId): ShipLoadout[] {
  const lasers = modulesForSlot('laser');
  const tools = modulesForSlot(kit === 'hauler' ? 'towRig' : 'scanner');
  return modulesForSlot('hull').flatMap((frame, f) =>
    modulesForSlot('engine').map((drive, d) =>
      [frame, drive, lasers[f], tools[(f + d) % tools.length]].reduce(
        (fit, module) => (module ? withModule(fit, module.id) : fit),
        STOCK_LOADOUT
      )
    )
  );
}

test('Whatever a pilot fits, the server flies the hull their own screen predicts, through turns, rams and tows', async () => {
  for (const kit of SHIP_KIT_IDS) {
    const fits = refits(kit);
    const berth = (index: number) => ({ x: -9_000, y: 4_000 + index * 600 });
    const world = await testWorld({
      seed: 23,
      scene: {
        pilots: fits.map((_, index) => ({ name: `Pilot ${index}`, kit, at: berth(index) })),
        rocks: fits.map((_, index) => ({
          id: `rock-${index}`,
          material: 'metal' as const,
          size: 24,
          at: { x: berth(index).x + 110, y: berth(index).y },
        })),
        joinProtection: false,
      },
    });
    const clients: PredictingClient[] = [];
    for (const [index, loadout] of fits.entries()) {
      const pilot = world.pilot(`Pilot ${index}`);
      pilot.send('setLoadout', { loadout });
      await pilot.settle();
      clients.push(new PredictingClient(pilot, await pilot.frame(), 9));
    }
    // The Haulers take their rock on the cable; the Scouts leave theirs in the way.
    if (kit === 'hauler') {
      await latchAhead(world, clients);
    }
    const ledgers = clients.map(
      (client, index) => new PredictedAgainstServer(client.pilot, client, [`rock-${index}`])
    );
    const record = () => {
      for (const ledger of ledgers) {
        ledger.record();
      }
    };
    await flyTogether(world, clients, 60, () => thrustX(-1), record);
    await flyTogether(world, clients, 120, () => thrustX(1), record);
    await flyTogether(world, clients, 60, () => cruise(Math.PI / 2), record);
    await flyTogether(world, clients, 60, () => hold, record);

    for (const [index, client] of clients.entries()) {
      const row = actor(latestFrame(client.pilot), client.pilot.id);
      const fit = `${kit} ${Object.values(fits[index] ?? {}).join(' ')}`;
      expect(row.loadout, fit).toEqual(fits[index]);
      expect(client.ship.loadout, fit).toEqual(fits[index]);
      expect(client.epochs.size, fit).toBe(1);
      expect(gap(row.position, client.ship.position), fit).toBeLessThan(1);
      const rocks = ledgers[index]?.worst(`rock-${index}`);
      expect(rocks?.compared, fit).toBeGreaterThan(40);
      expect(rocks?.worst, fit).toBeLessThan(1);
    }
  }
});

test('On the same ground a Torch Drive outruns the stock drive off the mark and at full speed, and Vane Thrusters turn ahead of both', async () => {
  const flown = new Map<ShipModuleId, { turned: number; pulled: number; crossing: number }>();
  for (const drive of modulesForSlot('engine')) {
    const at = { x: -9_000, y: 9_000 };
    const world = await testWorld({
      seed: 51,
      scene: { pilots: [{ name: 'Scout', kit: 'scout', at }], rocks: [], joinProtection: false },
    });
    const scout = world.pilot('Scout');
    scout.send('setLoadout', { loadout: withModule(STOCK_LOADOUT, drive.id) });
    await scout.settle();
    const client = new PredictingClient(scout, await scout.frame(), 0);
    await flyTogether(world, [client], 2, () => hold);
    const nose = client.ship.angle;
    await flyTogether(world, [client], 10, () => face(Math.PI));
    const turned = Math.abs(client.ship.angle - nose);
    await flyTogether(world, [client], 60, () => face(Math.PI));
    const from = actor(latestFrame(scout), scout.id).position;
    await flyTogether(world, [client], 15, () => thrustX(-1));
    const pulled = from.x - actor(latestFrame(scout), scout.id).position.x;
    // Contours lend speed as a pilot crosses them, so the drives race over one stretch of ground.
    const flyPast = async (x: number) => {
      let frames = 0;
      while (actor(latestFrame(scout), scout.id).position.x > x) {
        await flyTogether(world, [client], 1, () => thrustX(-1));
        frames++;
        expect(frames, `${drive.id} to ${x}`).toBeLessThan(600);
      }
      return frames;
    };
    await flyPast(at.x - 400);
    const crossing = await flyPast(at.x - 700);
    expect(client.epochs.size, drive.id).toBe(1);
    flown.set(drive.id, { turned, pulled, crossing });
  }
  const [stock, torch, vane] = (['engine-standard', 'engine-torch', 'engine-vane'] as const).map(
    (id) => flown.get(id)
  );
  if (!(stock && torch && vane)) {
    throw new Error('A drive never flew');
  }
  expect(torch.pulled).toBeGreaterThan(1.1 * stock.pulled);
  expect(vane.pulled).toBeLessThan(stock.pulled);
  expect(torch.crossing).toBeLessThan(0.95 * stock.crossing);
  expect(vane.crossing).toBeGreaterThan(stock.crossing);
  expect(vane.turned).toBeGreaterThan(1.1 * stock.turned);
  expect(torch.turned).toBeLessThan(stock.turned);
});

test('The same ram throws a Bastion hull less than a stock one, and a Gossamer hull more', async () => {
  const thrown = new Map<ShipModuleId, number>();
  for (const frame of modulesForSlot('hull')) {
    const at = { x: -9_000, y: 9_000 };
    const world = await testWorld({
      seed: 52,
      scene: {
        pilots: [
          { name: 'Parked', kit: 'scout', at },
          { name: 'Rammer', kit: 'scout', at: { x: at.x - 110, y: at.y } },
        ],
        rocks: [],
        joinProtection: false,
      },
    });
    const [parked, rammer] = [world.pilot('Parked'), world.pilot('Rammer')];
    parked.send('setLoadout', { loadout: withModule(STOCK_LOADOUT, frame.id) });
    await parked.settle();
    const clients = [
      new PredictingClient(parked, await parked.frame(), 0),
      new PredictingClient(rammer, await rammer.frame(), 0),
    ] as const;
    let fastest = 0;
    await flyTogether(
      world,
      clients,
      90,
      (client) => (client === clients[0] ? hold : thrustX(1)),
      () => {
        fastest = Math.max(fastest, clients[0].ship.velocity.x);
      }
    );
    expect(clients[0].diagnostics.report().kicks, frame.id).toBeGreaterThan(0);
    thrown.set(frame.id, fastest);
  }
  const [stock, bastion, gossamer] = (
    ['frame-standard', 'frame-bastion', 'frame-gossamer'] as const
  ).map((id) => thrown.get(id));
  if (!(stock && bastion && gossamer)) {
    throw new Error('A hull was never thrown');
  }
  expect(bastion).toBeLessThan(0.95 * stock);
  expect(gossamer).toBeGreaterThan(1.05 * stock);
});

test('A Bastion hull knocks a rock away harder than a stock one at the same speed, and a Gossamer hull less', async () => {
  const knocked = new Map<ShipModuleId, number>();
  for (const frame of modulesForSlot('hull')) {
    const at = { x: -9_000, y: 9_000 };
    const world = await testWorld({
      seed: 53,
      scene: {
        pilots: [{ name: 'Scout', kit: 'scout', at }],
        rocks: [{ id: 'slab', material: 'metal', size: 30, at: { x: at.x + 130, y: at.y } }],
        joinProtection: false,
      },
    });
    const scout = world.pilot('Scout');
    scout.send('setLoadout', { loadout: withModule(STOCK_LOADOUT, frame.id) });
    await scout.settle();
    const client = new PredictingClient(scout, await scout.frame(), 0);
    // Under the slow cruise every frame reaches, so only the hull's mass differs; the first blow
    // ends the run.
    for (let step = 0; client.diagnostics.report().localContacts === 0; step++) {
      if (step > 240) {
        throw new Error('The Scout never reached the rock');
      }
      await flyTogether(world, [client], 1, () => cruise(0, 1.2));
    }
    await flyTogether(world, [client], 4, () => hold);
    knocked.set(frame.id, rockIn(latestFrame(scout), 'slab').velocity.x);
  }
  const [stock, bastion, gossamer] = (
    ['frame-standard', 'frame-bastion', 'frame-gossamer'] as const
  ).map((id) => knocked.get(id));
  if (!(stock && bastion && gossamer)) {
    throw new Error('The rock was never knocked');
  }
  expect(bastion).toBeGreaterThan(1.1 * stock);
  expect(gossamer).toBeLessThan(0.9 * stock);
});
