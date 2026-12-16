// Named, data-driven scenarios. Each runs in a fresh co-op session (observer + wingmen) on a
// fresh world: capture.mjs restarts the stack's game server before every scenario, so each
// starts from the same seeded world, and then stages it.
//
//   observerKit   scout | hauler for the recorded pilot
//   wingmanKits   kits cycled across the wingmen (mix both by default)
//   pilots        pilots including the observer; absent: capture's --pilots (3)
//   join          'auto' (crew joins, the scene is staged, then the steps run and the clip
//                 starts) or 'manual' (steps run from the title screen; include `joinCrew`)
//   worker        true lets the server's AI Worker arrive; every scene here keeps it out
//   spiders       true lets terrain spiders, nest guards and belt crawlers live; likewise
//   stage(layout) the scene, placed once the crew has joined: where each pilot sits at rest
//                 and the only rocks in the sky (see stage-server.mjs); `layout` turns
//                 positions along the screen's long side into world points
//   steps         [{ action, ...args }] executed in order; see actions.mjs
//
// A staged rock is named; steps refer to it by that name (`rock: 'cargo'`). Frame names are
// prefixed with `<scenario>--` by capture.mjs. Extend freely: add a step, a scenario, or a
// new action in actions.mjs when a mechanic changes.

/** Town Square's hearth (shared/furnaces.ts): the furnace a delivery feeds. */
const TOWN = { x: 0, y: 0 };
/**
 * Open ground east of Town Square, clear of its street lots (the nearest is 900 away), for
 * scenes that need no hearth.
 */
const OPEN = { x: 1800, y: -500 };
/** Hauler hull radius (shared/shipKits.ts: the hauler is 60 across). */
const HAULER_R = 30;
/** Surface gap between a hauler at rest and the rock it throws its cable at (reach is 280). */
const THROW_GAP = 110;

/**
 * Lays a scene out along the screen's long side, so the action stays in view: east on desktop,
 * up the screen (north) on phone. `at(along, across)` is `along` the action and `across` it
 * (to the right on screen when facing along it), from `origin`.
 */
export function layoutFor(profile, origin) {
  const axis = profile.touch ? { x: 0, y: -1 } : { x: 1, y: 0 };
  const side = { x: -axis.y, y: axis.x };
  return {
    profile,
    axis,
    at: (along, across = 0) => ({
      x: origin.x + axis.x * along + side.x * across,
      y: origin.y + axis.y * along + side.y * across,
    }),
  };
}

const MATERIALS = ['ice', 'rubble', 'metal', 'crystal'];
/**
 * A rock the sync run rams. A Hauler hitting it head on at 3.02 px a tick (the cruise cap with
 * the full contour bonus) changes its speed by about 0.68 px a tick, against the 1.1 that
 * breaks metal (`shared/physics/impact.ts`).
 */
const RAMMED_ROCK = { material: 'metal', size: 58 };

/**
 * A ring of rocks for flight scenes, outside the band the crew flies in: `count` rocks evenly
 * round `centre` at `radius`, sizes and materials cycling, so the same field stands every run.
 */
function ring(centre, radius, count, prefix = 'ring') {
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2 + 0.3;
    const wobble = index % 2 === 0 ? 0 : 70;
    return {
      name: `${prefix}-${index}`,
      material: MATERIALS[index % MATERIALS.length],
      size: 22 + ((index * 7) % 18),
      look: index,
      at: {
        x: centre.x + Math.cos(angle) * (radius + wobble),
        y: centre.y + Math.sin(angle) * (radius + wobble),
      },
    };
  });
}

/**
 * The crew for flight scenes: the observer at the origin and the wingmen abreast of it, as
 * the follow formation holds them. `cruise` steps circle a centre 260 below the start.
 */
function flightScene(layout, { ringRadius, count = 12 }) {
  const spread = layout.profile.followDistance;
  const start = layout.at(0);
  return {
    observer: start,
    wingmen: [layout.at(-40, spread), layout.at(-40, -spread)],
    rocks: ring({ x: start.x, y: start.y + 260 }, ringRadius, count),
  };
}

/**
 * The sync run's scene (`sync.mjs`): the flight ring to ram and fly past, its centre 260 south
 * of the hauler, with the hauler's cargo at rest one throw north of it, so the tow hauls the
 * cargo south into the open middle of the ring, clear of the ring's rocks, on every profile.
 * Every rock in `rammed` is heavy metal (RAMMED_ROCK): a Hauler at the most a contour lets it
 * fly changes its speed by under two thirds of what breaks metal (`IMPACT.ROCK_BREAK`), so a ram
 * always knocks it and never shatters it, and it moves slowly enough to stay near the ring.
 * The scene holds the field (`holdField`): the staged rocks are the only rocks all run.
 */
export function syncScene(layout, { rammed = [] } = {}) {
  const flight = flightScene(layout, { ringRadius: 480 });
  const cargo = { material: 'ice', size: 34 };
  const gap = HAULER_R + cargo.size + THROW_GAP;
  const { x, y } = flight.observer;
  const heavy = new Set(rammed);
  return {
    ...flight,
    // Abreast of the hauler, well clear of its cargo.
    wingmen: [
      { x: x - 220, y: y + 40 },
      { x: x + 220, y: y + 40 },
    ],
    centre: { x, y: y + 260 },
    rocks: [
      ...flight.rocks.map((rock) => (heavy.has(rock.name) ? { ...rock, ...RAMMED_ROCK } : rock)),
      { name: 'cargo', ...cargo, at: { x, y: y - gap } },
    ],
    holdField: true,
  };
}

/** The crew in a clear sky for scenes about the ground or the town. */
function openScene(layout) {
  const spread = layout.profile.followDistance;
  return {
    observer: layout.at(0),
    wingmen: [layout.at(-40, spread), layout.at(-40, -spread)],
    rocks: [],
  };
}

/**
 * A hauler at rest with the rock it will tow behind it (back along the action), close enough
 * for one throw, so it never flies to a rock and the hull never meets one.
 */
function haulScene(layout, cargo, extra = []) {
  return {
    observer: layout.at(0),
    rocks: [
      { name: 'cargo', ...cargo, at: layout.at(-(HAULER_R + cargo.size + THROW_GAP)) },
      ...extra,
    ],
  };
}

/**
 * A miner at rest with its rock ahead, inside shooting range, and each wingman abreast of it
 * with a rock of its own straight ahead: their bolts fly parallel to the miner's, and their
 * rocks are too tough to break, so no debris reaches the miner's rock.
 */
function mineScene(layout, ore) {
  const lane = layout.profile.touch ? 110 : 170;
  const ahead = ore.size + layout.profile.standoff + 20;
  return {
    observer: layout.at(0),
    wingmen: [layout.at(0, lane), layout.at(0, -lane)],
    rocks: [
      { name: 'ore', ...ore, at: layout.at(ahead) },
      { name: 'left-wing', material: 'ice', size: 26, health: 100_000, at: layout.at(ahead, lane) },
      {
        name: 'right-wing',
        material: 'rubble',
        size: 26,
        look: 2,
        health: 100_000,
        at: layout.at(ahead, -lane),
      },
    ],
  };
}

export const scenarios = {
  'title-screen': {
    description: 'Title, ship picker (both hulls), Enter Universe and the spawn fly-in.',
    observerKit: 'scout',
    join: 'manual',
    steps: [
      { action: 'wait', ms: 1800 },
      { action: 'capture', name: 'title' },
      { action: 'selectShip', kit: 'hauler' },
      { action: 'capture', name: 'picker-hauler' },
      { action: 'selectShip', kit: 'scout' },
      { action: 'capture', name: 'picker-scout' },
      { action: 'mark', name: 'clip-start-join' },
      {
        action: 'joinCrew',
        skipFlyIn: false,
        flyInCaptures: [
          { name: 'spawn-fly-in', delayMs: 250 },
          { name: 'spawn-fly-in-late', delayMs: 700 },
        ],
      },
      { action: 'wait', ms: 1500 },
      { action: 'capture', name: 'spawned' },
    ],
  },

  'fly-cruise': {
    description: 'Free flight past rocks with two wingmen in formation.',
    observerKit: 'scout',
    stage: (layout) => flightScene(layout, { ringRadius: 640 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'cruise',
        ms: 9000,
        radius: 320,
        captures: [
          { atMs: 2500, name: 'cruise-a' },
          { atMs: 6000, name: 'cruise-b' },
        ],
      },
    ],
  },

  'fly-turns': {
    description:
      'Scout carves tight turns and fires while two wingmen follow and fire: bank, engine trails, crew colours.',
    observerKit: 'scout',
    stage: (layout) => flightScene(layout, { ringRadius: 400, count: 10 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: true },
      {
        action: 'cruise',
        ms: 9000,
        radius: 150,
        fire: true,
        captures: [
          { atMs: 2200, name: 'turn-a' },
          { atMs: 4600, name: 'turn-b' },
          { atMs: 7000, name: 'turn-c' },
        ],
      },
    ],
  },

  'fly-hauler': {
    description:
      'Hauler cruises and turns past rocks, firing, with a Scout and a Hauler wingman: the Hauler hero model.',
    observerKit: 'hauler',
    wingmanKits: ['scout', 'hauler'],
    stage: (layout) => flightScene(layout, { ringRadius: 480 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: true },
      {
        action: 'cruise',
        ms: 9000,
        radius: 220,
        clockwise: false,
        fire: true,
        captures: [
          { atMs: 2500, name: 'cruise-a' },
          { atMs: 5000, name: 'turn-a' },
          { atMs: 7500, name: 'cruise-b' },
        ],
      },
    ],
  },

  'contour-lock': {
    description:
      'Cruise over the contour floor, lock onto a contour, ride it with streamlines, release.',
    observerKit: 'scout',
    stage: openScene,
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'contourRide',
        approachMs: 2500,
        rideMs: 4200,
        captures: {
          approach: 'approach',
          locked: 'locked',
          ride: [
            { atMs: 250, name: 'lock-pulse' },
            { atMs: 1600, name: 'ride-a' },
            { atMs: 3600, name: 'ride-b' },
          ],
          release: 'release',
        },
      },
    ],
  },

  mine: {
    description: 'Shoot a rock until it breaks; wingmen mine their own rocks alongside.',
    observerKit: 'scout',
    // Metal takes several bolts, so hit and break are distinct moments.
    stage: (layout) => mineScene(layout, { material: 'metal', size: 30 }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: true, targets: ['left-wing', 'right-wing'] },
      {
        action: 'mine',
        rock: 'ore',
        captures: { approach: 'approach', hit: 'hit', break: 'break', after: 'debris' },
      },
      { action: 'wait', ms: 1200 },
    ],
  },

  'mine-damage': {
    description:
      'Mine a durable metal deposit hit by hit: the struck face flashes and the rock wobbles, ' +
      'and frames at falling health show the cracks opening before it breaks.',
    observerKit: 'scout',
    stage: (layout) => mineScene(layout, { material: 'metal', size: 40, look: 1, health: 300 }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: true, targets: ['left-wing', 'right-wing'] },
      {
        action: 'mine',
        rock: 'ore',
        shotIntervalMs: 420,
        hitDelayMs: 40,
        captures: { approach: 'approach', hit: 'hit', break: 'break', after: 'debris' },
        damageCaptures: [
          { belowShare: 0.75, name: 'damaged' },
          { belowShare: 0.45, name: 'cracked' },
          { belowShare: 0.2, name: 'failing' },
        ],
      },
      { action: 'wait', ms: 1200 },
    ],
  },

  tow: {
    description: 'Hauler latches the tow cable onto a rock and drags it.',
    observerKit: 'hauler',
    pilots: 1,
    stage: (layout) => haulScene(layout, { material: 'ice', size: 34 }),
    steps: [
      {
        action: 'tow',
        rock: 'cargo',
        dragMs: 5000,
        captures: {
          aim: 'aim',
          attach: 'attach',
          drag: [
            { atMs: 1500, name: 'drag-a' },
            { atMs: 3800, name: 'drag-b' },
          ],
        },
      },
    ],
  },

  deliver: {
    description: 'Tow a rock into the Town Square furnace intake.',
    observerKit: 'hauler',
    pilots: 1,
    // The hauler waits 620 short of the hearth on the action line, its cargo behind it, so the
    // haul is one straight run with the cargo trailing through the intake.
    stage: (layout) => {
      const town = layoutFor(layout.profile, TOWN);
      return haulScene(
        { ...town, at: (along, across) => town.at(along - 620, across) },
        { material: 'rubble', size: 34, look: 1 }
      );
    },
    steps: [
      { action: 'tow', rock: 'cargo', dragMs: 0, captures: { attach: 'attach' } },
      {
        action: 'deliver',
        furnace: TOWN,
        captures: { approach: 'approach-furnace', delivered: 'delivered', after: 'reward' },
      },
      { action: 'wait', ms: 1000 },
    ],
  },

  smash: {
    description: 'Fling a towed rock into another rock.',
    observerKit: 'hauler',
    pilots: 1,
    // One straight run: the target stands beside the hauler's line, its rim 8 off the hull's
    // path and 18 into the path of the wider cargo trailing straight behind on its cable.
    stage: (layout) =>
      haulScene(layout, { material: 'ice', size: 56, look: 2 }, [
        { name: 'target', material: 'metal', size: 50, at: layout.at(700, HAULER_R + 50 + 8) },
      ]),
    steps: [
      { action: 'tow', rock: 'cargo', dragMs: 0, captures: { attach: 'attach' } },
      {
        action: 'smash',
        target: 'target',
        captures: { pass: 'swing', impact: 'impact', after: 'debris' },
      },
      { action: 'wait', ms: 1000 },
    ],
  },

  'take-damage': {
    description: 'The observer rams a rock once spawn protection ends.',
    observerKit: 'scout',
    pilots: 1,
    stage: (layout) => ({
      observer: layout.at(0),
      rocks: [{ name: 'wall', material: 'rubble', size: 40, at: layout.at(420) }],
    }),
    steps: [
      { action: 'waitVulnerable' },
      { action: 'ram', rock: 'wall', captures: { impact: 'impact', after: 'after' } },
      { action: 'wait', ms: 1200 },
    ],
  },

  'hud-crew': {
    description:
      'HUD with the crew together, then split: one wingman holds a far slot so the roster range, ' +
      'its bearing chevron and the off-screen partner marker show; then the crew regroups.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    stage: (layout) => flightScene(layout, { ringRadius: 640 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'cruise', ms: 3500, radius: 320, captures: [{ atMs: 3000, name: 'together' }] },
      { action: 'wingmen', mode: 'follow', fire: false, spread: [9, 1] },
      {
        action: 'cruise',
        ms: 9000,
        radius: 320,
        captures: [
          { atMs: 5000, name: 'split-a' },
          { atMs: 8500, name: 'split-b' },
        ],
      },
    ],
  },

  'town-square': {
    description: 'Visit Town Square: arrival, a lap of the hearth and its menu.',
    observerKit: 'scout',
    stage: (layout) => {
      const town = layoutFor(layout.profile, TOWN);
      return openScene({ ...town, at: (along, across) => town.at(along - 900, across) });
    },
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'townVisit',
        orbitMs: 5000,
        captures: {
          arrive: 'arrive',
          orbit: [
            { atMs: 1500, name: 'lap-a' },
            { atMs: 3800, name: 'lap-b' },
          ],
          menu: 'menu',
        },
      },
    ],
  },
};

/** Where each scenario's scene is laid out from, unless it lays itself out from Town Square. */
export const STAGE_ORIGIN = OPEN;

/** Default order for `capture.mjs --scenarios all`. */
export const ALL_SCENARIOS = Object.keys(scenarios);
