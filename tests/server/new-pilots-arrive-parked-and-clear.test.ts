/* @vitest-environment node */
import { expect, test } from 'vitest';
import { explorationCellAt, isCellExplored } from '../../shared/exploration';
import { TOWN_SPAWN_RADIUS } from '../../shared/furnaces';
import { GAME_TICK_MS } from '../../shared/gameClock';
import { createGuestKey, createPageSessionId } from '../../shared/pilotResume';
import { PLAYER_MOTION } from '../../shared/playerMotion';
import { hullRadiusForKit } from '../../shared/shipKits';
import { placePilots, testWorld } from './server.helpers';

/** Far from Town Square's rocks, on open floor. */
const AT = { x: 3000, y: -3000 };
/** A boulder drifting straight at the pilot, which stands on them after 30 frames. */
const BOULDER = {
  id: 'boulder',
  material: 'metal',
  size: 40,
  at: { x: AT.x - 180, y: AT.y },
  velocity: { x: 6, y: 0 },
} as const;
const BOULDER_FRAMES = 30;
/** Units a frame an unhurried crewmate flies at. */
const CRUISE = 2;
/** Where Vera starts, on course through the spot the others ask for. */
const VERA_AT = TOWN_SPAWN_RADIUS + 380;
/** The title's launch, from Enter Universe to the landing, in frames. */
const LAUNCH_FRAMES = 252;
/** Frames until the world frees a dropped pilot's place, so they come back as a new arrival. */
const GRACE_FRAMES = Math.ceil(PLAYER_MOTION.reconnectGraceMs / GAME_TICK_MS) + 1;

test('A pilot whose page has sent nothing since it joined or rejoined is parked and unhurt as boulders drift into them', async () => {
  const key = createGuestKey();
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [{ name: 'Vera', kit: 'scout', key, page: createPageSessionId(), at: AT }],
      rocks: [BOULDER],
      joinProtection: false,
    },
  });
  const vera = world.pilot('Vera');
  const ship = async (pilot: typeof vera) =>
    (await pilot.frame()).state.entities.find((entity) => entity.id === pilot.id);

  await world.step(BOULDER_FRAMES);
  expect(await ship(vera)).toMatchObject({ health: 100, position: AT });

  await vera.drop();
  await world.left(vera);
  await world.step(GRACE_FRAMES);
  const back = await world.join('Vera', 'scout', key, createPageSessionId());
  expect(back.id).toBe(vera.id);
  world.engine.updatePlayer(back.id, { spawnProtectionTimer: 0 });
  const returned = await ship(back);
  expect(returned?.health).toBe(100);
  const { x, y } = returned?.position ?? AT;
  world.addRock({ ...BOULDER, id: 'second-boulder', at: { x: x - 180, y } });
  await world.step(BOULDER_FRAMES);
  expect(await ship(back)).toMatchObject({ health: 100, position: { x, y } });
});

test('Four pilots whose pages ask for the same spot, where a boulder lies, all arrive clear of it and of each other', async () => {
  const spot = { x: TOWN_SPAWN_RADIUS, y: 0 };
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [{ name: 'Vera', kit: 'scout', at: AT }],
      rocks: [{ id: 'boulder', material: 'metal', size: 40, at: spot }],
    },
  });
  const arrived: Array<Awaited<ReturnType<typeof world.join>>> = [];
  for (const [name, kit] of [
    ['Ada', 'scout'],
    ['Bo', 'hauler'],
    ['Cy', 'scout'],
    ['Di', 'hauler'],
  ] as const) {
    arrived.push(await world.join(name, kit, createGuestKey(), createPageSessionId(), spot));
  }

  const { state } = await (arrived[0] ?? world.pilot('Vera')).frame();
  const crew = new Set(arrived.map((pilot) => pilot.id));
  const bodies = [
    ...state.entities
      .filter((entity) => crew.has(entity.id))
      .map(({ id, position, kitId }) => ({ id, position, radius: hullRadiusForKit(kitId) })),
    ...state.asteroids.map(({ id, position, size }) => ({ id, position, radius: size })),
  ];
  expect(bodies.map((body) => body.id)).toEqual(expect.arrayContaining([...crew, 'boulder']));
  const touching = bodies.flatMap((ship, index) =>
    crew.has(ship.id)
      ? bodies
          .slice(index + 1)
          .filter(
            (other) =>
              Math.hypot(ship.position.x - other.position.x, ship.position.y - other.position.y) <=
              ship.radius + other.radius
          )
          .map((other) => `${ship.id} touches ${other.id}`)
      : []
  );
  expect(touching).toEqual([]);
});

test('A Scout and a Hauler whose pages ask for a spot on one of Town Square’s docking arms land beside it, on open floor', async () => {
  const world = await testWorld({ seed: 71, scene: { pilots: [], rocks: [] } });
  // A young settlement's four arms run out from the deck due east, south, west and north.
  const armWidth = 34;
  for (const [name, kit, spot] of [
    ['Ada', 'scout', { x: TOWN_SPAWN_RADIUS, y: 0 }],
    ['Bo', 'hauler', { x: 0, y: -TOWN_SPAWN_RADIUS }],
  ] as const) {
    const pilot = await world.join(name, kit, createGuestKey(), createPageSessionId(), spot);
    const { state } = await pilot.frame();
    const ship = state.entities.find((entity) => entity.id === pilot.id);
    if (!ship) {
      throw new Error(`${name} does not see their own ship`);
    }
    const { x, y } = ship.position;
    expect(Math.min(Math.abs(x), Math.abs(y))).toBeGreaterThan(
      hullRadiusForKit(kit) + armWidth / 2 - 1e-6
    );
  }
});

test('A Hauler who is the first to land in a new world, on the far side of Town Square, finds the town on the chart before they move', async () => {
  const world = await testWorld({ seed: 71, scene: { pilots: [], rocks: [] } });
  // Northwest on the ring, where a Hauler's own survey stops short of the town's middle.
  const spot = { x: -TOWN_SPAWN_RADIUS * Math.SQRT1_2, y: -TOWN_SPAWN_RADIUS * Math.SQRT1_2 };
  const bo = await world.join('Bo', 'hauler', createGuestKey(), createPageSessionId(), spot);
  const { state } = await bo.frame();
  expect(state.entities.find((entity) => entity.id === bo.id)?.position).toEqual(spot);
  const town = state.mapAssets.find((asset) => asset.name === 'Town Square');
  const cell = town ? explorationCellAt(town.position) : null;
  expect(cell !== null && isCellExplored(state.exploration, cell)).toBe(true);
});

test('A pilot arrives off the path of a boulder drifting toward the spot their page asks for, which passes them by', async () => {
  const spot = { x: TOWN_SPAWN_RADIUS, y: 0 };
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [{ name: 'Vera', kit: 'scout', at: AT }],
      rocks: [
        {
          id: 'boulder',
          material: 'metal',
          size: 40,
          at: { x: spot.x + 300, y: 0 },
          velocity: { x: -1, y: 0 },
        },
      ],
    },
  });
  const ada = await world.join('Ada', 'scout', createGuestKey(), createPageSessionId(), spot);
  await world.step(300);

  const { state } = await ada.frame();
  const ship = state.entities.find((entity) => entity.id === ada.id);
  const boulder = state.asteroids.find((rock) => rock.id === 'boulder');
  if (!ship || !boulder) {
    throw new Error('The pilot sees neither their own ship nor the boulder');
  }
  expect(Math.hypot(boulder.position.x - spot.x, boulder.position.y - spot.y)).toBeLessThan(20);
  expect(
    Math.hypot(ship.position.x - boulder.position.x, ship.position.y - boulder.position.y)
  ).toBeGreaterThan(hullRadiusForKit('scout') + boulder.size);
});

test('Three Haulers who join at once for a spot a crewmate is flying through all land clear of one another and of the crewmate', async () => {
  const spot = { x: TOWN_SPAWN_RADIUS, y: 0 };
  const world = await testWorld({
    seed: 71,
    scene: {
      pilots: [{ name: 'Vera', kit: 'hauler', at: { x: VERA_AT, y: 0 } }],
      rocks: [],
      joinProtection: false,
    },
  });
  const vera = world.pilot('Vera');
  await vera.fly({ velocity: { x: -CRUISE, y: 0 }, angle: Math.PI, thrusting: false });
  const joined = await Promise.all(
    ['Ada', 'Bo', 'Cy'].map((name) =>
      world.join(name, 'hauler', createGuestKey(), createPageSessionId(), spot)
    )
  );
  const crew = [vera, ...joined].map((pilot) => pilot.id);
  const hulls = async () => {
    const { state } = await vera.frame();
    return crew.map((id) => {
      const ship = state.entities.find((entity) => entity.id === id);
      if (!ship) {
        throw new Error(`Vera does not see ${id}`);
      }
      return ship.position;
    });
  };
  const closest = (at: Awaited<ReturnType<typeof hulls>>) =>
    Math.min(
      ...at.flatMap((ship, index) =>
        at.slice(index + 1).map((other) => Math.hypot(ship.x - other.x, ship.y - other.y))
      )
    );

  let nearest = closest(await hulls());
  for (let flown = 12; flown <= LAUNCH_FRAMES; flown += 12) {
    // Vera's page flies her on: the server only takes the poses it reports.
    placePilots(world.engine, [[vera, { x: VERA_AT - CRUISE * flown, y: 0 }]]);
    await world.step(12);
    nearest = Math.min(nearest, closest(await hulls()));
  }
  expect(nearest).toBeGreaterThan(2 * hullRadiusForKit('hauler'));
});
