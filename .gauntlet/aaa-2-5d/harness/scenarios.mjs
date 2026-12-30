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
/** Hauler hull radius (shared/shipKits.ts: HAULER_SIZE 96, hit radius 48). */
const HAULER_R = 48;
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

/** Least gap between a pilot's hull and a ring rock at the start. */
const RING_GAP = 24;

/**
 * `rock` moved out from the ring's `centre`, along its own bearing, until it leaves every
 * pilot's spot room for the widest hull. A crew at rest can sit as far out as the ring does.
 */
function clearOfCrew(rock, centre, crew) {
  const room = HAULER_R + rock.size + RING_GAP;
  const radius = Math.hypot(rock.at.x - centre.x, rock.at.y - centre.y);
  const out = {
    x: (rock.at.x - centre.x) / radius,
    y: (rock.at.y - centre.y) / radius,
  };
  const crowded = crew.filter((at) => Math.hypot(at.x - rock.at.x, at.y - rock.at.y) < room);
  if (crowded.length === 0) {
    return rock;
  }
  const clear = crowded.map(({ x, y }) => {
    const dx = x - centre.x;
    const dy = y - centre.y;
    const beside = dx * out.y - dy * out.x;
    return dx * out.x + dy * out.y + Math.sqrt(room ** 2 - beside ** 2);
  });
  const moved = Math.max(...clear);
  return {
    ...rock,
    at: { x: centre.x + out.x * moved, y: centre.y + out.y * moved },
  };
}

/**
 * The crew for flight scenes: the observer at the origin and the wingmen abreast of it, as
 * the follow formation holds them. `cruise` steps circle a centre 260 below the start.
 */
function flightScene(layout, { ringRadius, count = 12, wingmen }) {
  const spread = layout.profile.followDistance;
  const start = layout.at(0);
  const centre = { x: start.x, y: start.y + 260 };
  const crew = {
    observer: start,
    wingmen: wingmen ?? [layout.at(-40, spread), layout.at(-40, -spread)],
  };
  const spots = [crew.observer, ...crew.wingmen];
  return {
    ...crew,
    rocks: ring(centre, ringRadius, count).map((rock) => clearOfCrew(rock, centre, spots)),
  };
}

/**
 * Hard turns by the whole crew, abreast and in step: wide U-turns each way, a snap reversal and a
 * straight, firing ahead, inside a ring of rocks their shots reach. The judge of roll, hull light
 * and exhaust in a turn.
 */
function carveScenario(observerKit, wingmanKits) {
  return {
    description: `The crew carves hard turns abreast and fires ahead, seen from a ${observerKit}.`,
    observerKit,
    wingmanKits,
    stage: (layout) => {
      const spread = layout.profile.followDistance;
      const crew = {
        observer: layout.at(0),
        wingmen: [layout.at(-40, spread), layout.at(-40, -spread)],
      };
      return { ...crew, rocks: ring(crew.observer, 430, 9) };
    },
    steps: [
      {
        action: 'carve',
        turns: [
          [500, 0],
          [1600, 112],
          [500, 0],
          [1600, -112],
          [600, 0],
          [650, 270],
          [500, 0],
          [1500, -120],
          [800, 0],
        ],
        captures: [
          { atMs: 1500, name: 'turn-a' },
          { atMs: 3600, name: 'turn-b' },
          { atMs: 5450, name: 'snap' },
          { atMs: 7300, name: 'turn-c' },
          { atMs: 8100, name: 'straight' },
        ],
      },
    ],
  };
}

/** The crew at rest with idle engines: one partner beside you, the other half under your ship. */
function restScenario(observerKit, wingmanKits) {
  return {
    description: `Three ships rest with idle engines, two of them overlapping, seen from a ${observerKit}.`,
    observerKit,
    wingmanKits,
    stage: (layout) => ({
      observer: layout.at(0),
      wingmen: [layout.at(-30, 130), layout.at(34, -44)],
      rocks: ring(layout.at(0), 430, 9),
    }),
    steps: [
      { action: 'wingmen', mode: 'idle', fire: false },
      { action: 'mark', name: 'rest' },
      { action: 'wait', ms: 5000 },
    ],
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
  const start = layout.at(0);
  const flight = flightScene(layout, {
    ringRadius: 480,
    // Abreast of the hauler, well clear of its cargo.
    wingmen: [
      { x: start.x - 220, y: start.y + 40 },
      { x: start.x + 220, y: start.y + 40 },
    ],
  });
  const cargo = { material: 'ice', size: 34 };
  const gap = HAULER_R + cargo.size + THROW_GAP;
  const { x, y } = flight.observer;
  const heavy = new Set(rammed);
  return {
    ...flight,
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
 * A band of long, gently curving contour rails on the default seed's terrain (levels 1 to 5
 * stack about 35 apart round here and run east for thousands of units), so Contour Lock
 * catches a rail the ship can ride rather than a small closed loop it would circle in place.
 */
const RAILS = { x: 2380, y: 1000 };

/** Flat ground on the default seed's terrain with its nearest contour about 70 away: past a lock's reach. */
const NO_RAIL = { x: -650, y: -600 };

/** The crew at rest on the rail band, wingmen behind and either side, all heading east. */
function railScene(layout) {
  const spread = layout.profile.followDistance;
  return {
    observer: { ...RAILS },
    wingmen: [
      { x: RAILS.x - 60, y: RAILS.y - spread },
      { x: RAILS.x - 60, y: RAILS.y + spread },
    ],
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
 * A rock a wingman mines for the whole clip without breaking it. Metal spends health
 * hit by hit at any size; other minerals do in some sizes only (`takesManyLaserHits` in
 * shared/asteroidScale.ts).
 */
function wingRock(name, at, look = 0) {
  return { name, material: 'metal', size: 26, look, spin: 0.006, health: 100_000, at };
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
      { name: 'ore', spin: 0.004, ...ore, at: layout.at(ahead) },
      wingRock('left-wing', layout.at(ahead, lane)),
      wingRock('right-wing', layout.at(ahead, -lane), 2),
    ],
  };
}

/**
 * A busy field of every mineral round a crew at rest, laid out for the desktop screen (along
 * +-660, across +-400) and pulled in for the phone's narrow one. Sizes run from pebbles to a
 * near-colossal block so size reads as mass; rocks spin at the field's own rates, the metal
 * ones (the only small rocks that survive a hit) start damaged, and two pairs drift together
 * so a rock-on-rock knock lands in view. A rock that would overlap the crew, the ore lane or
 * an earlier rock is left out, so the scene is the same on every run of a profile and nothing
 * starts in contact.
 * `[along, across, material, size, spin, extra]`; spin in radians a frame, drift in units a
 * frame along the layout.
 */
const FIELD = [
  [-560, -300, 'rubble', 58, 0.004, { look: 1 }],
  [-600, 40, 'ice', 26, -0.012, {}],
  [-560, 180, 'metal', 44, 0.003, { damage: 0.55, look: 2 }],
  [-380, -110, 'crystal', 22, 0.015, {}],
  [-300, -380, 'ice', 70, -0.002, { look: 1 }],
  [-220, 140, 'ice', 16, 0.025, {}],
  // They meet about 7 s after staging, so a clip that starts once the scene has settled shows it.
  [-620, 320, 'ice', 28, 0.006, { drift: [0.42, 0], look: 3 }],
  [-220, 320, 'rubble', 30, -0.008, { drift: [-0.42, 0], look: 2 }],
  [200, 300, 'metal', 30, 0.006, { name: 'left-target', health: 100_000 }],
  [330, -250, 'ice', 40, -0.006, { look: 2 }],
  [300, -120, 'metal', 24, 0.01, { drift: [0, -0.3], look: 3 }],
  [420, 150, 'rubble', 36, 0.008, {}],
  [530, -60, 'metal', 62, 0.002, { damage: 0.75 }],
  [610, 300, 'crystal', 48, -0.004, { look: 1 }],
  [630, -330, 'rubble', 24, 0.015, { look: 3 }],
  [390, 390, 'ice', 20, -0.018, { look: 4 }],
  [470, -400, 'crystal', 18, 0.02, { look: 2 }],
  [150, -380, 'metal', 46, -0.004, { name: 'right-target', health: 100_000, look: 4 }],
  [-640, -110, 'crystal', 34, 0.005, { look: 3 }],
  [660, 110, 'ice', 32, 0.007, { look: 5 }],
];

function fieldScene(layout) {
  const phone = layout.profile.touch === true;
  const along = phone ? 0.62 : 1;
  const across = phone ? 0.42 : 1;
  const grow = phone ? 0.85 : 1;
  const spread = layout.profile.followDistance;
  // Only metal and colossal rocks (radius 90 and up) take damage before they break, so the
  // mined rock is a colossal ice block: its damage states in a mineral the metal scene lacks.
  const ore = { name: 'ore', material: 'ice', size: 90, health: 400, look: 2, spin: 0.0025 };
  const oreAhead = ore.size + layout.profile.standoff + 20;
  const crew = [layout.at(0), layout.at(-40, spread), layout.at(-40, -spread)];
  const placed = [{ ...ore, at: layout.at(oreAhead) }];
  const unit = layout.at(1, 0);
  const side = layout.at(0, 1);
  const origin = layout.at(0);
  const dir = (a, b) => ({
    x: (unit.x - origin.x) * a + (side.x - origin.x) * b,
    y: (unit.y - origin.y) * a + (side.y - origin.y) * b,
  });
  // Where a world point sits along the action and across it, from the miner.
  const local = (at) => {
    const dx = at.x - origin.x;
    const dy = at.y - origin.y;
    const ux = unit.x - origin.x;
    const uy = unit.y - origin.y;
    return { along: dx * ux + dy * uy, across: Math.abs(dx * uy - dy * ux) };
  };
  const clear = (at, size) => {
    const lane = local(at);
    return (
      crew.every((pilot) => Math.hypot(at.x - pilot.x, at.y - pilot.y) > size + 70) &&
      placed.every(
        (rock) => Math.hypot(at.x - rock.at.x, at.y - rock.at.y) > size + rock.size + 16
      ) &&
      // Keep the lane from the miner to its ore open, so every bolt lands on the ore.
      !(lane.across < size + 40 && lane.along > 0 && lane.along < oreAhead + ore.size)
    );
  };
  FIELD.forEach(([a, b, material, size, spin, extra], index) => {
    const scaled = Math.round(size * grow);
    const at = layout.at(a * along, b * across);
    if (!clear(at, scaled)) {
      return;
    }
    const { drift, name, ...rest } = extra;
    placed.push({
      name: name ?? `field-${index}`,
      material,
      size: scaled,
      spin,
      ...(drift ? { velocity: dir(drift[0] * along, drift[1] * across) } : {}),
      ...rest,
      at,
    });
  });
  return { observer: crew[0], wingmen: [crew[1], crew[2]], rocks: placed };
}

/**
 * The crew on a small circle amid rocks of every mineral, on the steep, close-lined slope
 * south-east of Town Square: where the ground is loudest under the most to look at.
 */
const STEEPS = { x: 1016, y: 496, radius: 110 };

function beltScene({ profile }) {
  const phone = profile.touch === true;
  const { radius } = STEEPS;
  const at = (x, y) => ({ x: STEEPS.x + x, y: STEEPS.y + y });
  const rocks = [];
  for (const [index, [along, across, material, size, spin]] of FIELD.entries()) {
    // Off the flown circle, however close the phone's narrower layout would put it.
    const away = Math.hypot(along, across);
    const out = Math.max(phone ? 0.62 : 1, (radius + HAULER_R + size + RING_GAP) / away);
    const spot = phone ? at(across * out, along * out) : at(along * out, across * out);
    const clear = ({ at: other, size: beside }) =>
      Math.hypot(spot.x - other.x, spot.y - other.y) > size + beside + 16;
    if (rocks.every(clear)) {
      rocks.push({ name: `belt-${index}`, material, size, spin, look: index % 5, at: spot });
    }
  }
  const onCircle = (turn) => at(Math.cos(turn) * radius, Math.sin(turn) * radius);
  return {
    observer: onCircle(-Math.PI / 2),
    wingmen: [onCircle(Math.PI * 0.83), onCircle(Math.PI * 0.17)],
    rocks,
    holdField: true,
  };
}

export const scenarios = {
  'title-rest': {
    description: 'Title at rest for eleven seconds on the Scout, then the Hauler chosen.',
    observerKit: 'scout',
    pilots: 1,
    join: 'manual',
    steps: [
      { action: 'wait', ms: 2500 },
      { action: 'capture', name: 'early' },
      { action: 'wait', ms: 2500 },
      { action: 'capture', name: 'middle' },
      { action: 'wait', ms: 6000 },
      { action: 'capture', name: 'late' },
      { action: 'selectShip', kit: 'hauler', settleMs: 2500 },
      { action: 'capture', name: 'hauler' },
    ],
  },

  'title-launch-hauler': {
    description: 'Hauler chosen on the title, Enter Universe, the launch, and first movement.',
    observerKit: 'hauler',
    join: 'manual',
    steps: [
      { action: 'selectShip', kit: 'hauler', settleMs: 1500 },
      { action: 'capture', name: 'picker-hauler' },
      { action: 'mark', name: 'clip-start-join' },
      { action: 'joinCrew', skipFlyIn: false },
      { action: 'wait', ms: 1500 },
      { action: 'capture', name: 'spawned' },
      { action: 'cruise', ms: 2500, radius: 260 },
      { action: 'capture', name: 'moving' },
    ],
  },

  'title-screen': {
    description: 'Title, ship picker (both hulls), Enter Universe and the spawn fly-in.',
    observerKit: 'scout',
    join: 'manual',
    steps: [
      { action: 'wait', ms: 1800 },
      { action: 'capture', name: 'title' },
      // The title turntable swings the chosen hull forward in about 0.7 s.
      { action: 'selectShip', kit: 'hauler', settleMs: 900 },
      { action: 'capture', name: 'picker-hauler' },
      { action: 'selectShip', kit: 'scout', settleMs: 900 },
      { action: 'capture', name: 'picker-scout' },
      { action: 'mark', name: 'clip-start-join' },
      {
        action: 'joinCrew',
        skipFlyIn: false,
        flyInCaptures: [
          { name: 'spawn-fly-in', delayMs: 250 },
          { name: 'spawn-fly-in-late', delayMs: 700 },
          // Older builds: the dive's opening chart. Current builds: the launch's dive onto the floor.
          { name: 'spawn-fly-in-chart', delayMs: 900 },
        ],
      },
      { action: 'wait', ms: 1500 },
      { action: 'capture', name: 'spawned' },
    ],
  },

  hangar: {
    description:
      'Title hangar: hero model, open refit, choose the engine, fit the Torch, reseat the ship.',
    observerKit: 'scout',
    pilots: 1,
    join: 'manual',
    steps: [
      { action: 'wait', ms: 1200 },
      {
        action: 'hangar',
        sound: true,
        slot: 'engine',
        module: 'engine-torch',
        // Software rendering draws a few frames a second and the stage's clock steps with them.
        settleMs: 1800,
        swapSettleMs: 1800,
        captures: {
          hero: 'hero',
          exploded: 'exploded',
          selected: 'selected',
          preview: 'preview',
          swapped: 'swapped',
          reassembled: 'reassembled',
        },
      },
    ],
  },

  'hangar-launch': {
    description:
      'Fit the Torch and the Bastion in the title hangar, seat, launch: the ship built, then flown.',
    observerKit: 'scout',
    pilots: 1,
    join: 'manual',
    steps: [
      { action: 'wait', ms: 1200 },
      {
        action: 'refitAndLeave',
        modules: [
          ['engine', 'engine-torch'],
          ['hull', 'frame-bastion'],
        ],
        captures: { last: 'hangar-last' },
      },
      { action: 'joinCrew', skipFlyIn: false },
      { action: 'capture', name: 'play-first' },
      { action: 'wait', ms: 1000 },
      { action: 'capture', name: 'play-later' },
      { action: 'wait', ms: 1000 },
    ],
  },

  'hangar-docked': {
    description:
      'Docked at Town Square, a Hauler opens the hangar in play, fits three modules and flies off.',
    observerKit: 'hauler',
    pilots: 1,
    stage: (layout) => ({ ...openScene(layout), observer: { x: 0, y: 120 } }),
    steps: [
      { action: 'capture', name: 'docked' },
      {
        action: 'refitAndLeave',
        docked: true,
        modules: [
          ['engine', 'engine-torch'],
          ['laser', 'laser-lance'],
          ['hull', 'frame-bastion'],
        ],
        captures: {
          engine: 'fitted-engine',
          laser: 'fitted-laser',
          hull: 'fitted-hull',
          last: 'hangar-last',
          left: 'play-first',
          later: 'play-later',
        },
      },
    ],
  },

  'hangar-inventory': {
    description: 'Title hangar: the Equipment, Satellites and Cargo tabs, one after another.',
    observerKit: 'scout',
    pilots: 1,
    join: 'manual',
    steps: [
      { action: 'wait', ms: 1200 },
      { action: 'hangarTabs', tabs: ['equipment', 'satellites', 'cargo'] },
    ],
  },

  'hangar-hands': {
    description:
      'Title hangar by hand: zoom in and out, point at a part, press it, then refit by keyboard.',
    observerKit: 'scout',
    pilots: 1,
    join: 'manual',
    steps: [{ action: 'wait', ms: 1200 }, { action: 'hangarHands' }],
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

  'floor-paces': {
    description:
      'The ground answers speed: the crew drifts, then cruises, then rides a contour at full speed ' +
      'and lets go, all in one straight flight over the same land.',
    observerKit: 'scout',
    stage: railScene,
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'paces',
        toward: { dx: 4000, dy: 600 },
        phases: [
          { speed: 0.5, ms: 3000 },
          { speed: 100, ms: 3000 },
        ],
        captures: [
          { atMs: 2400, name: 'slow' },
          { atMs: 5400, name: 'cruise' },
        ],
      },
      {
        action: 'contourRide',
        toward: { dx: 4000, dy: 600 },
        approachMs: 0,
        rideMs: 3000,
        flyOn: true,
        captures: { ride: [{ atMs: 2400, name: 'full' }], release: 'release' },
      },
    ],
  },

  'floor-belt': {
    description:
      'Three pilots circle among twenty rocks of every mineral on steep, close-lined ground: ' +
      'whether hulls and rocks lead and the floor stays under them.',
    observerKit: 'scout',
    stage: beltScene,
    steps: [
      { action: 'wingmen', mode: 'orbit', fire: false },
      {
        action: 'cruise',
        ms: 7000,
        radius: STEEPS.radius,
        offsetY: STEEPS.radius,
        captures: [
          { atMs: 1200, name: 'belt-a' },
          { atMs: 3500, name: 'belt-b' },
          { atMs: 6000, name: 'belt-c' },
        ],
      },
    ],
  },

  satellite: {
    description: 'Free flight with a satellite of your own in orbit, chiming once a lap (2.3 s).',
    observerKit: 'scout',
    pilots: 1,
    stage: (layout) => ({ ...flightScene(layout, { ringRadius: 640 }), satellite: true }),
    steps: [
      {
        action: 'cruise',
        ms: 9000,
        radius: 320,
        captures: [{ atMs: 2500, name: 'orbit' }],
      },
    ],
  },

  'fly-turns': {
    description:
      'Scout carves tight turns and fires while two wingmen follow and fire: bank, engine trails, crew colours.',
    observerKit: 'scout',
    stage: (layout) => flightScene(layout, { ringRadius: 400, count: 10 }),
    steps: [
      { action: 'wingmen', mode: 'orbit', fire: true },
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

  /** For stills of hulls: engines idle, everyone at rest, and one partner lying half under your ship. */
  'crew-rest-scout': restScenario('scout', ['hauler', 'scout']),
  'crew-rest-hauler': restScenario('hauler', ['scout', 'scout']),

  'fly-hauler': {
    description:
      'Hauler cruises and turns past rocks, firing, with a Scout and a Hauler wingman: the Hauler hero model.',
    observerKit: 'hauler',
    wingmanKits: ['scout', 'hauler'],
    stage: (layout) => flightScene(layout, { ringRadius: 480 }),
    steps: [
      { action: 'wingmen', mode: 'orbit', fire: true },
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

  'carve-scout': carveScenario('scout', ['hauler', 'scout']),
  'carve-hauler': carveScenario('hauler', ['scout', 'hauler']),

  'contour-lock': {
    description:
      'Cruise over the contour floor, lock onto a contour, ride it with streamlines, release.',
    observerKit: 'scout',
    stage: railScene,
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'contourRide',
        toward: { dx: 4000, dy: 600 },
        approachMs: 2500,
        rideMs: 4200,
        flyOn: true,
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

  'lock-refused': {
    description:
      'At rest just out of reach of a contour: the nearest line shows faintly, and a Contour Lock ' +
      'press that is refused burns it once in red.',
    observerKit: 'scout',
    stage: (layout) => ({
      observer: { ...NO_RAIL },
      wingmen: [
        { x: NO_RAIL.x - 150, y: NO_RAIL.y - layout.profile.followDistance },
        { x: NO_RAIL.x - 150, y: NO_RAIL.y + layout.profile.followDistance },
      ],
      rocks: [],
    }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: false },
      { action: 'wait', ms: 900 },
      { action: 'capture', name: 'near' },
      {
        action: 'lockPress',
        ms: 1100,
        captures: [
          { atMs: 60, name: 'refused' },
          { atMs: 300, name: 'refused-late' },
        ],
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
        breakDelayMs: 130,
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
        breakDelayMs: 130,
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

  'break-minerals': {
    description:
      'Break one rock of each mineral in turn, ice, crystal, rubble and metal, from one spot: ' +
      'judge how each comes apart.',
    observerKit: 'scout',
    pilots: 1,
    // One rock on each side of the ship, all in range, so it only turns to the next.
    stage: (layout) => {
      const size = 40;
      const reach = size + layout.profile.standoff + 20;
      const sides = [
        ['ice', layout.at(reach)],
        ['crystal', layout.at(0, reach)],
        ['rubble', layout.at(-reach)],
        ['metal', layout.at(0, -reach)],
      ];
      return {
        observer: layout.at(0),
        rocks: sides.map(([material, at], look) => ({
          name: material,
          material,
          size,
          look,
          spin: 0.004,
          // Metal goes in three bolts here; the others take as many as their size asks for.
          ...(material === 'metal' ? { health: 60 } : {}),
          at,
        })),
      };
    },
    steps: ['ice', 'crystal', 'rubble', 'metal'].flatMap((rock) => [
      {
        action: 'mine',
        rock,
        breakDelayMs: 130,
        captures: { approach: rock, break: `${rock}-break`, after: `${rock}-debris` },
      },
      { action: 'wait', ms: 1000 },
    ]),
  },

  'mine-chain': {
    description:
      'Break two gold rocks in a row, one behind the other, so the second break earns the CHAIN ' +
      'word: judge where it sits against the fire.',
    observerKit: 'scout',
    stage: (layout) => {
      const scene = mineScene(layout, { material: 'metal', size: 40, look: 1, health: 60 });
      const next = 40 + layout.profile.standoff + 20 + (layout.profile.touch ? 90 : 130);
      const second = {
        name: 'ore-2',
        material: 'metal',
        size: 40,
        look: 3,
        spin: 0.004,
        health: 60,
      };
      return { ...scene, rocks: [...scene.rocks, { ...second, at: layout.at(next) }] };
    },
    steps: [
      { action: 'wingmen', mode: 'hold', fire: true, targets: ['left-wing', 'right-wing'] },
      { action: 'mine', rock: 'ore', breakDelayMs: 130, captures: { break: 'break' } },
      {
        action: 'mine',
        rock: 'ore-2',
        breakDelayMs: 300,
        captures: { break: 'chain', after: 'debris' },
      },
      { action: 'wait', ms: 1200 },
    ],
  },

  'rock-field': {
    description:
      'A busy field of every mineral and size round the crew: spin, a rock-on-rock knock, ' +
      'damaged metal, wingmen chipping their own rocks, then the observer mines ' +
      'a colossal ice block through its damage states to the break.',
    observerKit: 'scout',
    stage: fieldScene,
    steps: [
      { action: 'wingmen', mode: 'hold', fire: true, targets: ['left-target', 'right-target'] },
      { action: 'capture', name: 'field', delayMs: 900 },
      { action: 'capture', name: 'field-knock', delayMs: 2300 },
      { action: 'capture', name: 'field-late', delayMs: 1500 },
      {
        action: 'mine',
        rock: 'ore',
        shotIntervalMs: 420,
        // The colossal block takes a long burst under software rendering: give it room to break.
        timeoutMs: 90_000,
        hitWhenLanded: true,
        breakDelayMs: 130,
        captures: { hit: 'hit', break: 'break', after: 'debris' },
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

  'tow-fire': {
    description: 'Hauler fires three bolts, then throws the tow cable while they fly.',
    observerKit: 'hauler',
    pilots: 1,
    stage: (layout) => haulScene(layout, { material: 'ice', size: 34 }),
    steps: [
      {
        action: 'tow',
        rock: 'cargo',
        shotsFirst: 3,
        dragMs: 2500,
        captures: { aim: 'aim', attach: 'attach' },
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
      const road = { ...town, at: (along, across) => town.at(along - 620, across) };
      return haulScene(road, { material: 'rubble', ore: 'rubble', size: 34, look: 1 });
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
      haulScene(layout, { material: 'ice', size: 74, look: 2 }, [
        { name: 'target', material: 'metal', size: 50, at: layout.at(700, HAULER_R + 50 + 8) },
      ]),
    steps: [
      { action: 'tow', rock: 'cargo', dragMs: 0, captures: { attach: 'attach' } },
      {
        action: 'smash',
        target: 'target',
        // The hull passes 8 clear of the target's rim; the wider cargo trailing behind does not.
        hullClearance: HAULER_R + 8,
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

  'heavy-damage': {
    description:
      'A half-broken hull rams a rock, which leaves it a quarter, and flies on: judge the ' +
      'scorched plating, the smoke and the sparks at a half and at a quarter.',
    observerKit: 'scout',
    pilots: 1,
    // Just under half left, and no spawn protection to wait out. The hull mends about 5 points
    // before the ram, the one `take-damage` makes, which costs 25; the flight on is over before
    // it mends again, 5 s after a blow.
    stage: (layout) => ({
      observer: layout.at(0),
      hulls: { Vega: 0.45 },
      joinProtection: false,
      rocks: [{ name: 'wall', material: 'rubble', size: 40, at: layout.at(420) }],
    }),
    steps: [
      { action: 'capture', name: 'half', delayMs: 300 },
      { action: 'ram', rock: 'wall', captures: { impact: 'impact', after: 'quarter' } },
      // Back to open ground, away from the rock.
      {
        action: 'cruise',
        ms: 4000,
        radius: 120,
        offsetY: 260,
        captures: [
          { atMs: 1200, name: 'limping-a' },
          { atMs: 3000, name: 'limping-b' },
        ],
      },
    ],
  },

  'sound-session': {
    description:
      'About four minutes for the ear: one Hauler flies, mines, is struck twice, flies on, hauls a ' +
      'rock home past the furnace, circles the hearth and leaves. Judge the music with it.',
    observerKit: 'hauler',
    pilots: 1,
    // West of Town Square, on the line its hearth takes a cargo from. Nothing but these rocks for the
    // whole flight (`holdField`), every circle and leg flies clear of them, and all of it lies within
    // 2,800 of the start: the server puts a rock farther off than that to sleep, a towed one too.
    stage: () => ({
      holdField: true,
      observer: { x: -2700, y: 0 },
      rocks: [
        { name: 'ore-1', material: 'metal', size: 40, health: 300, at: { x: -2550, y: -400 } },
        { name: 'ore-2', material: 'metal', size: 46, health: 300, at: { x: -2780, y: -700 } },
        { name: 'ice-1', material: 'ice', size: 36, at: { x: -2450, y: -880 } },
        { name: 'ice-2', material: 'crystal', size: 44, at: { x: -2570, y: -1130 } },
        { name: 'ore-3', material: 'metal', size: 42, health: 300, at: { x: -2350, y: -1330 } },
        { name: 'wall-1', material: 'metal', size: 58, health: 300, at: { x: -2500, y: -2300 } },
        { name: 'wall-2', material: 'metal', size: 58, health: 300, at: { x: -3000, y: -2200 } },
        { name: 'cargo', material: 'rubble', size: 60, look: 1, at: { x: -2100, y: 0 } },
      ],
    }),
    steps: [
      { action: 'cruise', ms: 40_000, radius: 320 },
      ...['ore-1', 'ore-2', 'ice-1', 'ice-2', 'ore-3'].map((rock) => ({ action: 'mine', rock })),
      { action: 'cruise', ms: 16_000, radius: 260, offsetY: -260 },
      { action: 'flyTo', target: { x: -2500, y: -1850 }, arrive: 80, brake: false },
      { action: 'ram', rock: 'wall-1' },
      { action: 'wait', ms: 1500 },
      { action: 'ram', rock: 'wall-2' },
      { action: 'flyTo', target: { x: -2300, y: -1300 }, arrive: 120, brake: false },
      { action: 'cruise', ms: 12_000, radius: 260 },
      // Straight at the cargo and short of it, so the nose is on it when the line is thrown: a
      // phone's stick does not finish a half turn in place.
      { action: 'flyTo', target: { x: -2100, y: 0 }, arrive: 250, timeoutMs: 30_000 },
      { action: 'tow', rock: 'cargo' },
      { action: 'deliver', furnace: TOWN, timeoutMs: 60_000 },
      { action: 'cruise', center: 'town', radius: 260, ms: 24_000 },
      { action: 'flyTo', target: { x: -1500, y: -900 }, brake: false },
      { action: 'cruise', ms: 10_000, radius: 320 },
    ],
  },

  'hud-spill': {
    description:
      'A laden pilot rams a rock: the crash call says what is at stake, the hold pays for the ' +
      'blow and the hull does not, then a second rock takes the rest and starts on the hull.',
    observerKit: 'scout',
    pilots: 1,
    stage: (layout) => ({
      observer: layout.at(0),
      cargo: 320,
      rocks: [
        { name: 'wall', material: 'metal', size: 40, health: 100_000, at: layout.at(460) },
        { name: 'far', material: 'ice', size: 34, at: layout.at(-420, 60) },
      ],
    }),
    steps: [
      { action: 'waitVulnerable' },
      { action: 'capture', name: 'laden' },
      { action: 'ram', rock: 'wall', captures: { impact: 'spill', after: 'spill-after' } },
      { action: 'wait', ms: 1600 },
      { action: 'ram', rock: 'far', captures: { impact: 'second', after: 'second-after' } },
      { action: 'wait', ms: 1600 },
    ],
  },

  'hud-critical': {
    description:
      'A half-broken hull rams two rocks: the first leaves it under a third, so the HULL CRITICAL ' +
      'call and the rings round the ship open, the second snaps most of the rings off.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    stage: (layout) => ({
      observer: layout.at(0),
      wingmen: [layout.at(60, layout.profile.followDistance), layout.at(60, -150)],
      hulls: { Vega: 0.5 },
      joinProtection: false,
      rocks: [
        { name: 'wall', material: 'metal', size: 40, health: 100_000, at: layout.at(460) },
        { name: 'far', material: 'metal', size: 44, health: 100_000, at: layout.at(-420, 60) },
      ],
    }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: false },
      { action: 'ram', rock: 'wall', captures: { impact: 'critical', after: 'called' } },
      { action: 'wait', ms: 2000 },
      { action: 'ram', rock: 'far', captures: { impact: 'snapped', after: 'last' } },
      { action: 'wait', ms: 1600 },
    ],
  },

  'hud-haul': {
    description:
      'A big haul comes home: the crew flies a crystal one of them scanned into Town Square, and ' +
      'the payout counts up at the hearth, pours into the credits and the build order, and pays ' +
      'the scanner beside you.',
    observerKit: 'hauler',
    wingmanKits: ['scout', 'hauler'],
    stage: (layout) => {
      const town = layoutFor(layout.profile, TOWN);
      const lane = layout.profile.followDistance;
      return {
        ...haulScene(
          { ...town, at: (along, across) => town.at(along - 620, across) },
          { material: 'crystal', ore: 'crystal', size: 34, surveyedBy: ['Orion', 'Lyra'] }
        ),
        wingmen: [town.at(-600, lane), town.at(-600, -lane)],
      };
    },
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'tow', rock: 'cargo', dragMs: 0, captures: { attach: 'attach' } },
      {
        action: 'deliver',
        furnace: TOWN,
        captures: { approach: 'approach-furnace', delivered: 'burst', after: 'pour' },
      },
      { action: 'capture', name: 'landed', delayMs: 700 },
      { action: 'wait', ms: 1600 },
    ],
  },

  'hud-busy': {
    description:
      'HUD in a busy moment: the crew mines while a meteor shower counts down on the event line, ' +
      'the storm opens over them, the observer dodges the call and one wingman splits off.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    // The storm opens about 8 s into the clip (the settle takes 4).
    hazard: { kind: 'meteors', endsInMs: 192_000 },
    stage: (layout) => mineScene(layout, { name: 'ore', material: 'metal', size: 40, health: 160 }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: true, targets: ['left-wing', 'right-wing'] },
      { action: 'capture', name: 'countdown', delayMs: 1300 },
      {
        action: 'mine',
        rock: 'ore',
        shotIntervalMs: 420,
        hitDelayMs: 40,
        captures: { hit: 'busy-hit', break: 'busy-break', after: 'busy-after' },
      },
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'dodge', times: 1, captures: { warned: 'shower', late: 'late', dodged: 'dodged' } },
      { action: 'wingmen', mode: 'follow', fire: false, spread: [9, 1] },
      { action: 'cruise', ms: 4000, radius: 320, captures: [{ atMs: 3500, name: 'busy-split' }] },
    ],
  },

  'hud-dodge': {
    description:
      'The crash warning end to end: meteors fall on a crew under way, the observer waits out ' +
      'the call and turns off the line, twice, while the wingmen keep moving and are missed too.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    // The storm opens about 3 s into the clip, so its first call is seen from the start.
    hazard: { kind: 'meteors', endsInMs: 187_000 },
    stage: (layout) => flightScene(layout, { ringRadius: 720 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'dodge',
        times: 2,
        captures: { warned: 'warned', late: 'late', dodged: 'dodged' },
      },
      { action: 'cruise', ms: 3000, radius: 320, captures: [{ atMs: 2500, name: 'after' }] },
    ],
  },

  'hud-eight': {
    description:
      'Eight meteors, one at a time from every side, fall on a laden pilot who never turns: the ' +
      'proof that no panel, plate or mark lies over the rock, its trail or its path.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    hazard: {
      kind: 'meteors',
      endsInMs: 170_000,
      target: 'Vega',
      // The first falls while the clip settles.
      bearings: [225, 270, 315, 0, 45, 90, 135, 180, 225],
      gapMs: 3700,
    },
    stage: (layout) => ({ ...flightScene(layout, { ringRadius: 720 }), cargo: 60 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'wait', ms: 31_500 },
    ],
  },

  'hud-rescue': {
    description:
      'A crewmate downed by a meteor shower, then revived: the wreck beacon, the roster row, the ' +
      'revive key and its hold. The storm has blown over by the time the observer stops.',
    observerKit: 'scout',
    wingmanKits: ['scout', 'hauler'],
    hazard: { kind: 'meteors', endsInMs: 21_000 },
    stage: (layout) => flightScene(layout, { ringRadius: 720 }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: false },
      {
        action: 'rescue',
        captures: { offer: 'offer', reviving: 'reviving', revived: 'revived' },
      },
      { action: 'wait', ms: 1200 },
    ],
  },

  'hud-downed': {
    description:
      'The observer sits out a meteor shower until it is downed, while the crew keeps moving: ' +
      'the hull running out, then the rescue panel with its countdown and who is coming.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    hazard: { kind: 'meteors', endsInMs: 60_000 },
    stage: (layout) => flightScene(layout, { ringRadius: 720 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'goDown', captures: { downed: 'downed', waiting: 'waiting' } },
    ],
  },

  'hud-spawn-field': {
    description:
      'HUD in the real, unstaged world: three pilots join and fly the dense field round Town ' +
      'Square, mining as they pass, one wingman splits off, then the universe map opens.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    steps: [
      { action: 'waitVulnerable' },
      { action: 'capture', name: 'spawn' },
      { action: 'wingmen', mode: 'follow', fire: true },
      {
        action: 'cruise',
        ms: 9000,
        radius: 420,
        fire: true,
        captures: [
          { atMs: 4000, name: 'field-a' },
          { atMs: 8500, name: 'field-b' },
        ],
      },
      { action: 'wingmen', mode: 'follow', fire: false, spread: [9, 1] },
      { action: 'cruise', ms: 7000, radius: 420, captures: [{ atMs: 6500, name: 'split' }] },
      { action: 'universeMap', capture: 'map' },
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

  'hud-distress': {
    description:
      'A partner about to go down: Orion flies beside the observer with almost no hull left, ' +
      'then splits off to the screen edge still under a quarter and comes back, among rocks the radar must all show.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    stage: (layout) => ({
      ...flightScene(layout, { ringRadius: 640 }),
      hulls: { Orion: 0.04 },
    }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'cruise', ms: 3500, radius: 320, captures: [{ atMs: 3000, name: 'beside' }] },
      { action: 'wingmen', mode: 'follow', fire: false, spread: [9, 1] },
      { action: 'cruise', ms: 6000, radius: 320, captures: [{ atMs: 5500, name: 'away' }] },
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'cruise', ms: 5000, radius: 320, captures: [{ atMs: 4500, name: 'back' }] },
    ],
  },

  'hud-lost': {
    description:
      'A partner is destroyed: Orion flies beside the observer, then its ship is lost on screen, ' +
      'the call and the marker where it fell, and the pair flies on past the place; then Lyra far off.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
    stage: (layout) => flightScene(layout, { ringRadius: 640 }),
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'cruise', ms: 3000, radius: 320 },
      { action: 'wreck', pilot: 'Orion' },
      {
        action: 'cruise',
        ms: 6000,
        radius: 320,
        captures: [
          { atMs: 700, name: 'lost' },
          { atMs: 2600, name: 'waiting' },
          { atMs: 5500, name: 'after' },
        ],
      },
      { action: 'wingmen', mode: 'follow', fire: false, spread: [9, 9] },
      { action: 'cruise', ms: 4000, radius: 320 },
      { action: 'wreck', pilot: 'Lyra' },
      { action: 'cruise', ms: 3000, radius: 320, captures: [{ atMs: 700, name: 'lost-far' }] },
    ],
  },

  'hud-edge': {
    description:
      'Three crewmates off the same edge of the screen: Orion badly hurt, Lyra whole and Draco just ' +
      'destroyed, so three marks want one place, at five screen sizes. Record it on the desktop profile: a ' +
      'stepped phone keeps its own size.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout', 'scout'],
    pilots: 4,
    stage: (layout) => ({
      observer: layout.at(0),
      // Off every one of the five screens, and near enough that the radar shows a wreck there.
      wingmen: [layout.at(860, 60), layout.at(930, 0), layout.at(840, -70)],
      rocks: ring(layout.at(0), 420, 7),
      hulls: { Orion: 0.2 },
      holdField: true,
    }),
    steps: [
      { action: 'wingmen', mode: 'hold', fire: false },
      { action: 'waitVulnerable' },
      { action: 'capture', name: 'crew' },
      { action: 'wreck', pilot: 'Draco' },
      {
        action: 'resize',
        settleMs: 500,
        sizes: [
          ['portrait', 390, 844],
          ['se', 375, 667],
          ['small', 360, 640],
          ['landscape', 844, 390],
          ['desktop', 1440, 900],
        ],
      },
    ],
  },

  'roly-poly': {
    description:
      'A Scout flies up on a roly-poly walking its contour: it curls, takes the nudge, rolls off ' +
      'along the line and opens again, beside a rock and a parked Hauler.',
    observerKit: 'scout',
    wingmanKits: ['hauler'],
    pilots: 2,
    stage: (layout) => {
      // Two straight stretches of contour, running the way the screen is long. The Scout starts
      // on the side the animal walks toward, so it is still in reach when the hull arrives.
      const { at, way, start } = layout.profile.touch
        ? { at: { x: 2480, y: -980 }, way: -1.49, start: -190 }
        : { at: { x: 1760, y: 40 }, way: 0.12, start: 190 };
      const from = (along, across) => ({
        x: at.x + Math.cos(way) * along - Math.sin(way) * across,
        y: at.y + Math.sin(way) * along + Math.cos(way) * across,
      });
      return {
        observer: from(start, 0),
        wingmen: [from(60, -140)],
        rocks: [{ name: 'near', material: 'rubble', size: 34, at: from(40, 95) }],
        rolyPolys: [at],
        holdField: true,
      };
    },
    steps: [
      { action: 'wingmen', mode: 'hold', fire: false },
      { action: 'capture', name: 'walking', delayMs: 1200 },
      {
        action: 'flyTo',
        target: 'roly-poly',
        arrive: 24,
        capture: 'nudged',
      },
      { action: 'capture', name: 'rolling-a', delayMs: 500 },
      // Follow it at a distance it does not mind, so that a phone still shows it open.
      {
        action: 'flyTo',
        target: 'roly-poly',
        offset: ({ touch }) => (touch ? { x: -130, y: -205 } : { x: -110, y: -70 }),
        arrive: 40,
        capture: 'rolling-b',
      },
      { action: 'capture', name: 'opening', delayMs: 1700 },
      { action: 'capture', name: 'off-again', delayMs: 1500 },
    ],
  },

  'roly-poly-blast': {
    description:
      'A rock is shot to pieces beside a roly-poly, whose shell takes the light of the burst; then ' +
      'the Scout runs a Mineral Scan, which marks the animal too.',
    observerKit: 'scout',
    pilots: 1,
    stage: (layout) => {
      const reach = 36 + layout.profile.standoff + 20;
      return {
        observer: layout.at(0),
        rocks: [{ name: 'ore', material: 'metal', size: 36, health: 60, at: layout.at(reach) }],
        rolyPolys: [layout.at(reach - 8, 66), layout.at(reach + 30, -190)],
        holdField: true,
      };
    },
    steps: [
      {
        action: 'mine',
        rock: 'ore',
        breakDelayMs: 130,
        captures: { approach: 'approach', hit: 'hit', break: 'break', after: 'debris' },
      },
      { action: 'wait', ms: 1200 },
      { action: 'scan' },
      { action: 'capture', name: 'scan', delayMs: 700 },
      { action: 'wait', ms: 800 },
    ],
  },

  'roly-poly-herd': {
    description:
      'All 32 roly-polys the server keeps awake, on one screen round a cruising Scout: the ' +
      'drawing cost of the most there can be.',
    observerKit: 'scout',
    pilots: 1,
    stage: (layout) => ({
      ...flightScene(layout, { ringRadius: 640 }),
      wingmen: [],
      rolyPolys: Array.from({ length: 32 }, (_, index) =>
        layout.at(((index % 8) - 3.5) * 62, (Math.floor(index / 8) - 1.5) * 100)
      ),
      holdField: true,
    }),
    steps: [
      { action: 'capture', name: 'herd', delayMs: 1200 },
      { action: 'cruise', ms: 6000, radius: 200, captures: [{ atMs: 3000, name: 'rolling' }] },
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

/**
 * A one-pilot staged moment with the crew added, for judging co-op audio: each wingman holds
 * a lane out from the observer's start and chips a tough rock of its own, so the clip carries
 * teammates' lasers and hits (panned, a layer back) under the observer's own moment. These
 * are opt-in by name (`--scenarios smash-crew`); `all` keeps the solo originals.
 */
function withCrew(name) {
  const solo = scenarios[name];
  return {
    ...solo,
    description: `${solo.description} The crew mines beside it.`,
    pilots: 3,
    crewVariant: true,
    stage: (layout) => {
      const scene = solo.stage(layout);
      // From where the observer starts: `deliver` lays itself out from Town Square.
      const beside = layoutFor(layout.profile, scene.observer);
      const lane = layout.profile.touch ? 150 : 260;
      const back = -180;
      const ahead = back + 26 + layout.profile.standoff + 20;
      return {
        ...scene,
        wingmen: [beside.at(back, lane), beside.at(back, -lane)],
        rocks: [
          ...scene.rocks,
          wingRock('left-wing', beside.at(ahead, lane)),
          wingRock('right-wing', beside.at(ahead, -lane), 2),
        ],
      };
    },
    steps: [
      { action: 'wingmen', mode: 'hold', fire: true, targets: ['left-wing', 'right-wing'] },
      ...solo.steps,
    ],
  };
}
for (const name of ['tow', 'tow-fire', 'deliver', 'smash', 'take-damage', 'hud-spill']) {
  scenarios[`${name}-crew`] = withCrew(name);
}

/** Where each scenario's scene is laid out from, unless it lays itself out from Town Square. */
export const STAGE_ORIGIN = OPEN;

/** Every scenario that stages a scene, crew variants included: what `--stage-only` checks. */
export const STAGED_SCENARIOS = Object.keys(scenarios).filter((name) => scenarios[name].stage);

/** Default order for `capture.mjs --scenarios all`; the crew variants run only by name. */
export const ALL_SCENARIOS = Object.keys(scenarios).filter((name) => !scenarios[name].crewVariant);
