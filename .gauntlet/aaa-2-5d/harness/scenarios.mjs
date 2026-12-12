// Named, data-driven scenarios. Each runs in a fresh co-op session (observer + wingmen).
//
//   observerKit   scout | hauler for the recorded pilot
//   wingmanKits   kits cycled across the wingmen (mix both by default)
//   join          'auto' (crew joins before steps; clip starts after join) or 'manual'
//                 (steps run from the title screen; include a `joinCrew` step)
//   steps         [{ action, ...args }] executed in order; see actions.mjs
//
// Frame names are prefixed with `<scenario>--` by capture.mjs. Extend freely: add a step,
// a scenario, or a new action in actions.mjs when a mechanic changes.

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
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'contourRide',
        approachMs: 2500,
        clearOfRocks: 60,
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
    description: 'Shoot a rock until it breaks; wingmen mine nearby for a busy frame.',
    observerKit: 'scout',
    steps: [
      { action: 'wingmen', mode: 'follow', fire: true },
      {
        action: 'mine',
        maxR: 45,
        // Metal takes several bolts, so hit and break are distinct moments.
        prefer: ['metal', 'crystal', 'ice'],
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
    steps: [
      { action: 'wingmen', mode: 'follow', fire: true },
      {
        action: 'mine',
        minR: 22,
        maxR: 60,
        maxHealth: 400,
        prefer: ['metal'],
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
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'tow',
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
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'tow', dragMs: 0, captures: { attach: 'attach' } },
      {
        action: 'deliver',
        captures: { approach: 'approach-furnace', delivered: 'delivered', after: 'reward' },
      },
      { action: 'wait', ms: 1000 },
    ],
  },

  smash: {
    description: 'Fling a towed rock into another rock.',
    observerKit: 'hauler',
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      {
        action: 'tow',
        minR: 34,
        fallbackMinR: 24,
        maxR: 60,
        dragMs: 0,
        captures: { attach: 'attach' },
      },
      { action: 'smash', captures: { pass: 'swing', impact: 'impact', after: 'debris' } },
      { action: 'wait', ms: 1000 },
    ],
  },

  'take-damage': {
    description: 'The observer rams a rock once spawn protection ends.',
    observerKit: 'scout',
    steps: [
      { action: 'wingmen', mode: 'follow', fire: false },
      { action: 'waitVulnerable' },
      { action: 'ram', captures: { impact: 'impact', after: 'after' } },
      { action: 'wait', ms: 1200 },
    ],
  },

  'hud-crew': {
    description:
      'HUD with the crew together, then split: one wingman holds a far slot so the roster range, ' +
      'its bearing chevron and the off-screen partner marker show; then the crew regroups.',
    observerKit: 'scout',
    wingmanKits: ['hauler', 'scout'],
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

/** Default order for `capture.mjs --scenarios all`. */
export const ALL_SCENARIOS = Object.keys(scenarios);
