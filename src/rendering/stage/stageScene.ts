/**
 * What the title's menu stage shows on each frame, independent of how it is
 * drawn: two hero ships from the hangar on their landing pads over the belt's
 * contour floor. The chosen one fills the shot under a hard key, its pad
 * lighting its belly; the partner's waits far behind it in silhouette, and a
 * foundry burns on the horizon. Choosing a ship swings the pads round until it
 * stands at the front, a drag turns it, and launching darkens the stage,
 * ignites the engines behind the hull, throws the ship past the camera and
 * chases it up to play's straight-down view, the partner on its wing.
 *
 * Both backends draw the `StageFrame` this module builds, with the hangar's
 * hero light (`../hangar/hero/heroLight.ts`), play's mineral rock light
 * (`../scene/rockLight.ts`) and its contour floor (`stageFloor.ts`).
 */

import { hullRadiusForKit, SHIP_KIT_IDS } from '../../../shared/shipKits';
import type { AsteroidMaterial, ShipKitId } from '../../../shared-types';
import {
  LAUNCH_HOLD_SECONDS,
  LAUNCH_SWELL_SECONDS,
  PAD_STOP_SECONDS,
  SCORE_BAR_SECONDS,
} from '../../audio/soundBank';
import { gridMetres } from '../hangar/hangarFloor';
import type { HangarModel } from '../hangar/hangarModel';
import { HAULER_SCALE } from '../hangar/hero/haulerHero';
import { type DeckState, HERO_LIGHT, type HeroMood } from '../hangar/hero/heroLight';
import type { Vec3 } from '../hangar/hero/solid';
import { PEDESTAL } from '../hangar/hero/stageSet';
import { FLOOR_LIGHT, FLOOR_LIGHT_ROW } from '../scene/floorLook';
import { mineralLook, rockMineralId } from '../scene/rockMinerals';
import { CREW_LOOK, hexToRgb, type Rgb } from '../scene/shading';
import {
  type Projected,
  projectPoint,
  type StagePose,
  type StageView,
  stageRayPoint,
  stageView,
} from './stageCamera';
import { STAGE_SCALE, type StageGridPlacement, type StageInk } from './stageFloor';
import { FOUNDRY_MELT } from './stageFoundry';
import { type StageMesh, stageRockMesh } from './stageGeometry';
import { type HullPose, heroModel, type StagePlace, toHero, toStage } from './stageSpace';

const ROCK_KEYS = ['rock-0', 'rock-1', 'rock-2', 'rock-3', 'rock-4'] as const;
export type StageRockKey = (typeof ROCK_KEYS)[number];

/** A drifting rock, lit by play's `shadeRockFacet`. */
export interface StageRock {
  readonly mesh: StageRockKey;
  /** Column-major model matrix: rotation, uniform scale, translation. */
  readonly model: Float32Array;
  /** Column-major 3×3 rotation for normals. */
  readonly normal: Float32Array;
  readonly identity: Readonly<Rgb>;
  readonly albedo: number;
  readonly gloss: number;
  /** The mineral's core light. */
  readonly glow: number;
  /** `rockMineralId`. */
  readonly mineral: number;
}

/** One hero ship on the stage, and the pad it stands on or left. */
export interface StageHero {
  readonly kit: ShipKitId;
  readonly place: StagePlace;
  /** Model matrices in `place`'s hero space. */
  readonly ship: Float32Array;
  readonly pad: Float32Array;
  /** How far the legs are drawn up into the hull, in model units. */
  readonly stowed: number;
  /** The hull's middle in hero space: the key light's shadow box sits there. */
  readonly centre: Vec3;
  readonly identity: Readonly<Rgb>;
  /** Engine throat heat, 1 at idle. */
  readonly glow: number;
  readonly mood: HeroMood;
  readonly padMood: HeroMood;
  readonly deck: DeckState;
  /** False once the partner's ship has flown out of the shot. */
  readonly shown: boolean;
  /** The chosen ship: it casts the key's shadow and shows in its deck. The other is a silhouette. */
  readonly chosen: boolean;
}

/** The foundry on the horizon. */
export interface StageLandmark {
  readonly place: StagePlace;
  readonly mood: HeroMood;
  readonly glow: number;
}

/**
 * A soft light between two world points (one point for a round glow). It only adds light, unless
 * it has `cover`: then it is smoke, and hides that share of what is behind it.
 */
export interface StageStreak {
  readonly a: readonly [number, number, number];
  readonly b: readonly [number, number, number];
  /** World radius of the glow. */
  readonly radius: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
  readonly cover?: number;
}

/** The moon's disc on screen, in CSS pixels. */
interface StageMoon {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/**
 * The circle, in CSS pixels, the stage has already been cleared out of: play's live world shows
 * inside it. It opens from the pilot's ship over `edge` pixels of softness.
 */
export interface StageReveal {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly edge: number;
}

/** Light cast flat on a horizontal surface: a disc (`ring` 0) or a ring of radius `ring`. */
export interface StageDecal {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly ring: number;
  readonly width: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
}

export interface StageFrame {
  readonly view: StageView;
  /**
   * World normals into shading axes. At rest the key is swung round to come from beside and
   * behind the ship, so its near flank falls into shade; by the time the launch lands it is
   * `view.lightFrame`, play's own light.
   */
  readonly light: Float32Array;
  /** The chosen ship first. */
  readonly heroes: readonly StageHero[];
  readonly foundry: StageLandmark;
  readonly rocks: readonly StageRock[];
  readonly ink: StageInk;
  readonly grids: readonly StageGridPlacement[];
  /** Where the world's contour floor sits on the stage: added to world floor coordinates. */
  readonly floor: { readonly x: number; readonly y: number };
  readonly decals: readonly StageDecal[];
  /** Light behind the models (haze and stars), drawn before them so everything covers it. */
  readonly backdrop: readonly StageStreak[];
  /** Light and smoke among the models: a hull hides whatever burns behind it. */
  readonly streaks: readonly StageStreak[];
  /** The chosen ship's own light, its engines above all, which flies on with it into play. */
  readonly wake: readonly StageStreak[];
  readonly moon: StageMoon | null;
  /**
   * Weight of the view-facing rim on the rocks' silhouettes; it fades to 0 on the play
   * camera, where play's own outline rim takes over and the two lights agree exactly.
   */
  readonly fresnel: number;
  /**
   * 1 while any of the stage's own world is on screen, 0 once the reveal has passed the corners
   * and only the pilot's ship is left over play.
   */
  readonly veil: 0 | 1;
  /** Null until the reveal starts opening, and once it is done. */
  readonly reveal: StageReveal | null;
  /** Where play's world must sit under the dive; null before the dive starts. */
  readonly landing: StageLanding | null;
  /** Where the partner's ship stands on screen in CSS pixels, for its name tag. */
  readonly partner: { readonly x: number; readonly y: number };
}

/**
 * Play's camera under the launch's dive: the pilot's spawn point lands on screen at (`x`, `y`)
 * in CSS pixels, `scale` CSS pixels per world unit, so play's floor, rocks and crew line up
 * with the stage's own floor and the dive's ship. It converges on play's own camera as the
 * ship lands.
 */
export interface StageLanding {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

/** One hull radius of a hero at rest, in stage units: about twice what the hull has in play. */
const HERO = 62 * STAGE_SCALE;
/** Stage units to one model unit when a hull is the size play draws it. */
const PLAY_SCALE: Readonly<Record<ShipKitId, number>> = {
  scout: hullRadiusForKit('scout'),
  hauler: hullRadiusForKit('hauler') / HAULER_SCALE,
};
/** The deck over the contour floor, and the hull's middle over the deck. */
const DECK = PEDESTAL.height * HERO;
const STANCE = 0.3 * HERO;
/** Hull heading from the bearing to the camera: each ship shows its nose, canopy and near flank. */
const THREE_QUARTER: Readonly<Record<ShipKitId, number>> = { scout: 0.72, hauler: 0.78 };
/** Each hull's own phase for its engine flicker, so the two never move as one. */
const PHASE: Readonly<Record<ShipKitId, number>> = { scout: 0, hauler: 1.7 };

/** The two pads ride a wide carousel: the far one stands this many hull radii behind the near one. */
const PAD_GAP = { wide: 6.6, compact: 5 } as const;
/** The pads pass each other this many hull radii to each side, so both hulls stay in the shot. */
const PAD_PASS = 1.72;
/** How far off straight behind the partner's pad stands (to the left is negative), in radians. */
const PARTNER_BEARING = { wide: -0.24, compact: -0.1 } as const;

interface Rock {
  readonly mesh: StageRockKey;
  /** Outline seed; the mesh rises from it in the mineral's own relief. */
  readonly seed: number;
  readonly material: AsteroidMaterial;
  /** Where the rock sits in the resting shot, as a share of the viewport from its top-left. */
  readonly sx: number;
  readonly sy: number;
  /** The same on a phone, whose menu covers the lower half. */
  readonly compact: readonly [sx: number, sy: number];
  /** View depth in resting camera distances. */
  readonly depth: number;
  readonly size: number;
  readonly spin: number;
  readonly axis: readonly [number, number, number];
}

/** Rocks framed round the shot, all well behind the pads: nothing drifts between them and the eye. */
const ROCKS: readonly Rock[] = [
  {
    mesh: 'rock-0',
    seed: 0x51a7e,
    material: 'ice',
    sx: 0.34,
    sy: 0.27,
    compact: [0.06, 0.2],
    depth: 3,
    size: 26,
    spin: 0.21,
    axis: [0.3, 0.8, 0.5],
  },
  {
    mesh: 'rock-1',
    seed: 0xddba11,
    material: 'metal',
    sx: 0.345,
    sy: 0.1,
    compact: [0.5, 0.03],
    depth: 4.4,
    size: 30,
    spin: -0.13,
    axis: [0.9, 0.2, 0.4],
  },
  {
    mesh: 'rock-2',
    seed: 0x7f00d,
    material: 'crystal',
    sx: 0.985,
    sy: 0.5,
    compact: [0.98, 0.2],
    depth: 3.4,
    size: 22,
    spin: 0.12,
    axis: [0.2, 0.5, 0.9],
  },
  {
    mesh: 'rock-3',
    seed: 0xbe11a,
    material: 'rubble',
    sx: 0.255,
    sy: 0.4,
    compact: [0.2, 0.1],
    depth: 5,
    size: 22,
    spin: -0.24,
    axis: [0.7, 0.7, 0.1],
  },
  {
    mesh: 'rock-4',
    seed: 0x2c0de,
    material: 'crystal',
    sx: 0.62,
    sy: 0.06,
    compact: [0.8, 0.33],
    depth: 6,
    size: 32,
    spin: 0.05,
    axis: [0.5, 0.3, 0.8],
  },
];

interface CruiseRock {
  readonly mesh: StageRockKey;
  readonly material: AsteroidMaterial;
  /** Share of the flight it hangs at, hull radii off to the side and over the floor. */
  readonly along: number;
  readonly side: number;
  readonly z: number;
  readonly size: number;
  readonly spin: number;
}

/**
 * The belt the launch flies through: rocks close enough on both sides to feel the speed, in three
 * lanes a side so neighbours never touch.
 */
const CRUISE_COUNT = 34;
const CRUISE_ROCKS: readonly CruiseRock[] = (() => {
  const next = scatter(0xc4015e);
  return Array.from({ length: CRUISE_COUNT }, (_, i) => {
    const rock = ROCKS[i % ROCKS.length] as Rock;
    const size = 9 + next() ** 2 * 30;
    return {
      mesh: rock.mesh,
      material: rock.material,
      along: 0.1 + (i / CRUISE_COUNT) * 0.82,
      side:
        (i % 2 === 0 ? 1 : -1) * (1.25 + size / 62 + (Math.floor(i / 2) % 3) * 1.7 + next() * 0.6),
      z: 0.1 + next() * 1.5,
      size,
      spin: (next() - 0.5) * 3,
    };
  });
})();

/** A seeded random stream for the stage's scatter (motes, far stars): the same every visit. */
function scatter(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface FarStar {
  readonly sx: number;
  readonly sy: number;
  readonly depth: number;
  readonly size: number;
  readonly intensity: number;
  readonly rate: number;
  readonly phase: number;
}

/** Far stars above the hangar's horizon, in two depths so they part as the camera drifts. */
const FAR_STARS: readonly FarStar[] = (() => {
  const next = scatter(0x57a125);
  return Array.from({ length: 90 }, (_, i) => ({
    sx: next() * 1.1 - 0.05,
    sy: next() * 0.62 - 0.08,
    depth: i % 3 === 0 ? 5 : 9,
    size: 0.0007 + next() ** 3 * 0.0016,
    intensity: 0.45 + next() * 0.9,
    rate: 0.6 + next() * 2.2,
    phase: next() * Math.PI * 2,
  }));
})();

interface Mote {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly speed: number;
  readonly size: number;
  readonly phase: number;
  readonly gold: boolean;
}

/** Dust over the chosen pad, in hull radii, rising slowly through its light. */
const MOTES: readonly Mote[] = (() => {
  const next = scatter(0xd057);
  return Array.from({ length: 40 }, () => {
    const angle = next() * Math.PI * 2;
    const reach = 1 + next() * 2;
    return {
      x: Math.cos(angle) * reach,
      y: Math.sin(angle) * reach,
      z: next(),
      speed: 0.025 + next() * 0.05,
      size: 0.6 + next() * 1.1,
      phase: next() * Math.PI * 2,
      gold: next() < 0.45,
    };
  });
})();

/** Sparks thrown up by the foundry's melt: where each starts on the rim, how fast and how far. */
const EMBERS = (() => {
  const next = scatter(0xf1e5);
  return Array.from({ length: 26 }, () => ({
    angle: next() * Math.PI * 2,
    reach: 0.2 + next() * 0.9,
    rate: 0.16 + next() * 0.22,
    phase: next(),
    rise: 1.4 + next() * 1.9,
  }));
})();

interface Rush {
  /** Where along the flight path it hangs, and how far off to the side (world units). */
  readonly along: number;
  readonly side: number;
  readonly z: number;
  readonly length: number;
  readonly intensity: number;
  readonly gold: boolean;
}

/** Dust hanging along the launch's path, drawn out into speed lines as the ship tears past. */
const RUSH: readonly Rush[] = (() => {
  const next = scatter(0xd1e5);
  return Array.from({ length: 130 }, (_, i) => ({
    along: 0.04 + next() * 0.96,
    // Thickest close to the ship, thinning out to the edge of the shot.
    side: (i % 2 === 0 ? 1 : -1) * (36 + next() ** 2 * 640) * STAGE_SCALE,
    z: (10 + next() * 200) * STAGE_SCALE,
    length: (70 + next() * 190) * STAGE_SCALE,
    intensity: 0.3 + next() * 0.5,
    gold: next() < 0.22,
  }));
})();

interface Cloud {
  readonly along: number;
  readonly side: number;
  readonly z: number;
  readonly radius: number;
  readonly color: Readonly<Rgb>;
}

/** Banks of lit dust under and beside the launch's path. */
const CLOUDS: readonly Cloud[] = (() => {
  const next = scatter(0xc10d);
  const colors = ['#0D9488', '#7C3AED', '#1D4ED8', '#A21CAF', '#0369A1'].map(hexToRgb);
  return Array.from({ length: 34 }, (_, i) => ({
    along: 0.06 + next() * 0.86,
    side: (i % 2 === 0 ? 1 : -1) * next() * 7,
    z: -1.6 + next() * 2,
    radius: 1 + next() * 2.2,
    color: colors[i % colors.length] as Rgb,
  }));
})();

/** Smoke the engines roll out over the pad: when each puff leaves, which way, and how fast. */
const SMOKE = (() => {
  const next = scatter(0x540ce);
  return Array.from({ length: 44 }, (_, i) => ({
    born: -0.3 + (i / 44) * 0.95,
    angle: next() * Math.PI * 2,
    speed: 1.1 + next() * 1.9,
    rise: 0.02 + next() * 0.3,
    radius: 0.16 + next() * 0.2,
  }));
})();

/** Sparks torn off the bells: when each leaves, and its throw in hull radii a second. */
const SPARKS = (() => {
  const next = scatter(0x5a4c);
  return Array.from({ length: 84 }, () => ({
    born: next() ** 1.5 * 0.7,
    angle: next() * Math.PI * 2,
    speed: 1.6 + next() * 4.6,
    lift: 0.4 + next() * 3.4,
    life: 0.3 + next() * 0.5,
    throat: next(),
  }));
})();

/** Each drifting rock's mesh, raised in its own mineral's relief. */
export function stageRocks(): Record<StageRockKey, StageMesh> {
  return Object.fromEntries(
    ROCKS.map((rock) => [rock.mesh, stageRockMesh(rock.seed, rockMineralId(rock.material))])
  ) as Record<StageRockKey, StageMesh>;
}

const LOOKS = {
  gold: hexToRgb('#FCD34D'),
  ember: hexToRgb('#FB923C'),
  fire: hexToRgb('#F97316'),
  engine: hexToRgb('#99F6E4'),
  flameCore: hexToRgb('#F0FDFA'),
  ignition: hexToRgb('#CFFAFE'),
  haze: hexToRgb('#1D4ED8'),
  violet: hexToRgb('#7C3AED'),
  star: hexToRgb('#C7D2FE'),
  smoke: hexToRgb('#3F9FB0'),
} as const;

/** Where the foundry's light comes from in a pad's hero space: behind the tail, on the right. */
const WARM: Vec3 = [0.955, 0.24, 0.17];

/**
 * The shot's light. The chosen ship takes a hard key with little fill, so its form runs from
 * bright plates to near black; its pad's ring bounces teal onto the belly and the foundry warms
 * the far flank. The partner's is a silhouette: running lights, one thin rim, and air in front.
 */
const CHOSEN: HeroMood = {
  key: 1.62,
  fill: 0.13,
  rim: 0.3,
  warm: 9,
  warmFrom: WARM,
  warmRim: 7,
  contact: 1.7,
  mirror: 0.62,
  under: [0.35, 2.3, 2.05],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0,
};
const WAITING: HeroMood = {
  key: 0.62,
  fill: 0.12,
  rim: 1.1,
  warm: 2.6,
  warmFrom: WARM,
  warmRim: 2.2,
  contact: 1.5,
  mirror: 0.12,
  under: [0.05, 0.24, 0.24],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0.14,
};
/** Just before the ignition: only the pad ring and the foundry still find the hull. */
const DARK: HeroMood = {
  key: 0.05,
  fill: 0.04,
  rim: 0.5,
  warm: 0.9,
  warmFrom: WARM,
  warmRim: 2.6,
  contact: 1.7,
  mirror: 0.12,
  under: [0.2, 0.9, 0.8],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0,
};
const FOUNDRY: HeroMood = {
  key: 0.32,
  fill: 0.5,
  rim: 0.6,
  warm: 2.6,
  warmFrom: HERO_LIGHT.warmDirection,
  warmRim: 0,
  contact: 1,
  mirror: 0.5,
  under: [1.5, 0.62, 0.2],
  haze: [0.1, 0.06, 0.09],
  hazeShare: 0.26,
};

function blendMood(a: HeroMood, b: HeroMood, t: number): HeroMood {
  const mix = (x: Readonly<Rgb>, y: Readonly<Rgb>): Rgb => [
    lerp(x[0], y[0], t),
    lerp(x[1], y[1], t),
    lerp(x[2], y[2], t),
  ];
  return {
    key: lerp(a.key, b.key, t),
    fill: lerp(a.fill, b.fill, t),
    rim: lerp(a.rim, b.rim, t),
    warm: lerp(a.warm, b.warm, t),
    warmFrom: a.warmFrom,
    warmRim: lerp(a.warmRim, b.warmRim, t),
    contact: lerp(a.contact, b.contact, t),
    mirror: lerp(a.mirror, b.mirror, t),
    under: mix(a.under, b.under),
    haze: mix(a.haze, b.haze),
    hazeShare: lerp(a.hazeShare, b.hazeShare, t),
  };
}

/** Camera framing; angles in radians. */
const CAMERA = {
  azimuth: -0.32,
  /** 20° over the floor, the canon's lowest: the horizon and its foundry stay in shot. */
  elevation: 0.35,
  /** 44° vertical field of view, the wide end of the canon's 30° to 45° stage range. */
  fov: 0.77,
  driftAzimuth: 0.09,
  driftElevation: 0.018,
  driftDolly: 0.03,
  /** The key swings this far round the ship from play's upper left, toward its far side. */
  keyTurn: 1.02,
} as const;

/**
 * The launch, in seconds from Enter Universe. The stage goes dark and the hull lifts and swings
 * its nose to the camera; at `hit` the engines ignite behind it, on the very instant the launch
 * sound's impact and the score's downbeat land (`LAUNCH_SWELL_SECONDS`). The ship tears past the
 * camera, which whips round after it, chases it, and climbs into the play camera, arriving at
 * `LAUNCH_DONE`.
 */
const LAUNCH = {
  darkBy: 0.45,
  liftStart: 0.12,
  liftEnd: 0.82,
  hit: LAUNCH_SWELL_SECONDS,
  /** Seconds the pad holds the burning ship while its engines swell to full, in close-up. */
  hold: LAUNCH_HOLD_SECONDS,
  /**
   * Seconds from the release to the play camera. Hold and dive together last a bar and a half
   * of the score, which starts on the ignition, so the ship lands and the HUD arrives on a beat.
   */
  dive: SCORE_BAR_SECONDS * 1.5 - LAUNCH_HOLD_SECONDS,
  /** The nose swings this close to the camera's bearing before the burn. */
  aim: 0.34,
  /** Share of the dive the ship takes to reach full speed: the camera keeps it in frame. */
  gather: 0.16,
  /** Shares of the dive between which the camera lets the ship pass and falls in behind it. */
  whip: [0.07, 0.3],
  /** Shares of the dive between which it climbs over the ship and turns north-up. */
  rise: [0.24, 0.6],
  /** Share of the dive the camera stays close behind before it draws back to play's height. */
  pullOut: 0.33,
  chaseElevation: 0.42,
  chaseDistance: 3.4,
} as const;
export const LAUNCH_DONE = LAUNCH.hit + LAUNCH.hold + LAUNCH.dive;
/**
 * The world reveal, as shares of the dive: a ring of light runs out from the ship, and play's
 * live world, on the same camera (`landing`), is there behind it. The camera is overhead by
 * `from`, so the two floors agree across the ring; by then the partner's ship and the speed
 * lines have left the shot (`WINGMAN.gone`), so nothing of the stage hangs over play.
 */
const REVEAL = { from: 0.55, to: 0.78 } as const;
/** Launch seconds after which play must be painting under the stage. */
export const REVEAL_AT = LAUNCH.hit + LAUNCH.hold + LAUNCH.dive * REVEAL.from;
/** How far the ship flies from its pad to where play puts it, in world units. */
const DIVE_OUT = 900 * STAGE_SCALE;
const DIVE_TURN = 520 * STAGE_SCALE;
/**
 * The partner's ship leaves its pad `delay` of the dive later, is on the pilot's wing by `join`,
 * `side` hull radii out and `lead` ahead, peels off from `peel`, and is out of the shot by
 * `gone`. A phone sees little to the sides, so there it flies closer in and further ahead.
 */
const WINGMAN = {
  delay: 0.012,
  join: 0.17,
  /** `swing`: how much wider it passes on the way there, so the two hulls never cross. */
  wide: { side: 2.35, lead: 0, swing: 1.5 },
  compact: { side: 1.35, lead: 2.6, swing: 2.8 },
  peel: 0.3,
  gone: 0.52,
} as const;
/** The rocks beside the flight path stand this much closer in on a phone. */
const CRUISE_COMPACT = 0.7;

const SPIN_SECONDS = 0.8;
/** Bearing from the stage toward the resting camera. */
const TOWARD_CAMERA = Math.atan2(Math.cos(CAMERA.azimuth), Math.sin(CAMERA.azimuth));
/** A drag turns the ship by this much a pixel; let go, it keeps turning for about this long. */
const TURN = { perPixel: 0.0085, coastSeconds: 0.55, most: 9 } as const;
/** Left alone this long, a turned ship eases back to its best side, over about `seconds`. */
const TURN_BACK = { after: 3.2, seconds: 0.9 } as const;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

function easeOut(t: number, power: number): number {
  return 1 - (1 - clamp01(t)) ** power;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

/** Column-major 3×3 rotation of `angle` about a unit axis. */
function axisRotation(axis: readonly [number, number, number], angle: number): Float32Array {
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  const x = axis[0] / length;
  const y = axis[1] / length;
  const z = axis[2] / length;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return Float32Array.of(
    t * x * x + c,
    t * x * y + s * z,
    t * x * z - s * y,
    t * x * y - s * z,
    t * y * y + c,
    t * y * z + s * x,
    t * x * z + s * y,
    t * y * z - s * x,
    t * z * z + c
  );
}

function modelMatrix(
  rotation: Float32Array,
  scale: number,
  x: number,
  y: number,
  z: number
): Float32Array {
  const m = new Float32Array(16);
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      m[c * 4 + r] = (rotation[c * 3 + r] as number) * scale;
    }
  }
  m[12] = x;
  m[13] = y;
  m[14] = z;
  m[15] = 1;
  return m;
}

/** A box on the viewport in CSS pixels. */
export interface StageBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface StageViewport {
  readonly width: number;
  readonly height: number;
  /** Phone portrait: the stage fills the upper part of the screen above the menu. */
  readonly compact: boolean;
  /** The window the menu leaves for the hero shot: the chosen ship is framed in it. */
  readonly hero: StageBox;
}

/**
 * Where play will show the pilot, which the launch lands on: the spawn point and heading,
 * the play camera's scale (CSS pixels per world unit) and where the ship sits on screen.
 */
export interface StageArrival {
  readonly x: number;
  readonly y: number;
  /** World heading of the hull's nose (the play ship's angle, negated: y runs south). */
  readonly heading: number;
  readonly scale: number;
  readonly anchorX: number;
  readonly anchorY: number;
}

/** Until the server places the pilot: Town Square, nose north, play's own scale. */
const DEFAULT_ARRIVAL: StageArrival = {
  x: 0,
  y: 0,
  heading: -Math.PI / 2,
  scale: 1,
  anchorX: 0.5,
  anchorY: 0.5,
};

/** Share of the flight path flown at `dive`: the burn gathers, then throws the ship out. */
function flown(dive: number): number {
  return easeOut(dive, 2.4) * smooth(dive / LAUNCH.gather);
}

interface Beacon {
  readonly at: Vec3;
  readonly color: Readonly<Rgb>;
  /** Seconds between flashes, or 0 for a steady lamp. */
  readonly every: number;
}

/** Each hull's lamps: red to port and green to starboard, and a white strobe on the mast. */
const BEACONS: Readonly<Record<ShipKitId, readonly Beacon[]>> = {
  scout: [
    { at: [-0.29, 0.752, 0.047], color: hexToRgb('#F43F5E'), every: 0 },
    { at: [-0.29, -0.752, 0.047], color: hexToRgb('#4ADE80'), every: 0 },
    { at: [-0.606, 0, 0.384], color: hexToRgb('#F8FAFC'), every: 1.9 },
  ],
  hauler: [{ at: [-0.29, 0.13, 0.532], color: hexToRgb('#F8FAFC'), every: 2.3 }],
};

/** A strobe's light at `seconds`: a double flash on a faint ember, `phase` of its cycle in. */
function strobe(seconds: number, every: number, phase: number): number {
  const at = (seconds + phase) % every;
  return 0.12 + Math.exp(-at / 0.05) + 0.8 * (at > 0.16 ? Math.exp(-(at - 0.16) / 0.05) : 0);
}

/** The hull radii each ship spans across its three-quarter view. */
const SPAN: Readonly<Record<ShipKitId, number>> = { scout: 2.05, hauler: 2.6 };

/** Hero framing: the chosen ship fills the window the menu leaves for it. */
function heroPose(viewport: StageViewport, focus: Vec3, kit: ShipKitId): StagePose {
  const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
  const { hero } = viewport;
  const want = Math.min(hero.width * 1.02, hero.height * 1.45);
  return {
    targetX: focus[0],
    targetY: focus[1],
    targetZ: focus[2],
    azimuth: CAMERA.azimuth,
    elevation: CAMERA.elevation,
    distance: (SPAN[kit] * HERO * focalPx) / Math.max(1, want),
    fov: CAMERA.fov,
    anchorX: (hero.x + hero.width * 0.5) / viewport.width,
    // Low in its window: the pad runs off below, the partner and the horizon rise above.
    anchorY: (hero.y + hero.height * 0.68) / viewport.height,
  };
}

/** The point at share `s` of the flight path, and its (unnormalized) direction there. */
function pathAt(path: DivePath, s: number): { x: number; y: number; tx: number; ty: number } {
  const u = 1 - s;
  const { from, control, to } = path;
  return {
    x: u * u * from[0] + 2 * u * s * control[0] + s * s * to[0],
    y: u * u * from[1] + 2 * u * s * control[1] + s * s * to[1],
    tx: 2 * u * (control[0] - from[0]) + 2 * s * (to[0] - control[0]),
    ty: 2 * u * (control[1] - from[1]) + 2 * s * (to[1] - control[1]),
  };
}

/** The ship's flight from its pad to the arrival, fixed at the ignition. */
interface DivePath {
  readonly from: readonly [number, number, number];
  readonly control: readonly [number, number];
  readonly to: readonly [number, number];
}

/** Where each ship's engine throats are, in model units, and how wide. */
type Throats = readonly { readonly at: Vec3; readonly radius: number }[];

function throats(models: Readonly<Record<ShipKitId, HangarModel>>): Record<ShipKitId, Throats> {
  const of = (kit: ShipKitId) => models[kit].parts.flatMap((part) => [...part.glows]);
  return { scout: of('scout'), hauler: of('hauler') };
}

/** The title's menu stage: selection, turning, launch and the camera, on the caller's clock. */
export class TitleStageScene {
  private selected: ShipKitId;
  /** Carousel turn, half a circle a swap, animated in seconds: 0 puts the Scout at the front. */
  private spinFrom: number;
  private spinTo: number;
  private spinAt = -Infinity;
  private launchAt: number | null = null;
  /** The drift's clock at the launch: the shot the player saw stays put while the launch flies. */
  private launchDrift: number | null = null;
  private motion: boolean;
  private lit: Record<ShipKitId, number>;
  private lastTime: number | null = null;
  /** The player's turn of the chosen ship and its speed (radians a second). */
  private yaw = 0;
  private yawSpeed = 0;
  /** Other pilots are flying right now: the partner's pad is lit and its ship is awake. */
  private crew = false;
  private crewLit = 0;
  private held = false;
  /** Seconds since the player last turned the ship. */
  private untouched = 0;
  /** Floor-light rows the frame's ink carries; rebuilt every frame. */
  private readonly lights = new Float32Array(FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW);
  private arrival: StageArrival = DEFAULT_ARRIVAL;
  /** The arrival heading the ship turns toward, eased so a late spawn never snaps it. */
  private arrivalHeading = DEFAULT_ARRIVAL.heading;
  private path: DivePath | null = null;
  private lastHeading: number | null = null;
  private bank = 0;
  /** Where the bells were as the pad let go: the smoke and sparks stay there. */
  private ignition: readonly Vec3[] | null = null;
  private readonly projected: Projected = { x: 0, y: 0, depth: 0 };
  private throats: Record<ShipKitId, Throats>;

  constructor(kit: ShipKitId, models: Readonly<Record<ShipKitId, HangarModel>>, motion: boolean) {
    this.throats = throats(models);
    this.selected = kit;
    this.motion = motion;
    this.spinTo = kit === 'scout' ? 0 : Math.PI;
    this.spinFrom = this.spinTo;
    this.lit = { scout: kit === 'scout' ? 1 : 0, hauler: kit === 'hauler' ? 1 : 0 };
  }

  /** Whether other pilots are out there to meet. */
  setCrew(flying: boolean): void {
    this.crew = flying;
  }

  setMotion(allowed: boolean): void {
    this.motion = allowed;
  }

  /** The pilot refitted: the burn leaves the new drive's bells. */
  refit(models: Readonly<Record<ShipKitId, HangarModel>>): void {
    this.throats = throats(models);
  }

  /** Swing `kit` round to the front. */
  select(kit: ShipKitId, seconds: number): void {
    if (kit === this.selected) {
      return;
    }
    const current = this.carousel(seconds);
    this.selected = kit;
    this.spinFrom = current;
    this.spinTo = kit === 'scout' ? 0 : Math.PI;
    this.spinAt = this.motion ? seconds : -Infinity;
    this.yaw = 0;
    this.yawSpeed = 0;
  }

  /** Take hold of the chosen ship, or let it coast. */
  hold(held: boolean): void {
    this.held = held;
    if (held) {
      this.yawSpeed = 0;
    } else if (!this.motion) {
      this.yawSpeed = 0;
    }
  }

  /** Turn the chosen ship by a drag of `pixels` over `elapsed` seconds. */
  turn(pixels: number, elapsed: number): void {
    const by = -pixels * TURN.perPixel;
    this.yaw = wrapAngle(this.yaw + by);
    this.untouched = 0;
    const speed = by / Math.max(0.008, elapsed);
    this.yawSpeed = Math.max(-TURN.most, Math.min(TURN.most, lerp(this.yawSpeed, speed, 0.5)));
  }

  /**
   * Seconds since the newly chosen hull swung to the front, or null: its engines pulse, light
   * runs over its canopy and its pad rings out.
   */
  private sinceArrived(seconds: number): number | null {
    if (!Number.isFinite(this.spinAt) || !this.motion) {
      return null;
    }
    const since = seconds - this.spinAt - PAD_STOP_SECONDS;
    return since >= 0 && since < 3 ? since : null;
  }

  /** Put `kit` at the front at once, as on a fresh title screen. */
  place(kit: ShipKitId): void {
    this.selected = kit;
    this.spinTo = kit === 'scout' ? 0 : Math.PI;
    this.spinFrom = this.spinTo;
    this.spinAt = Number.NEGATIVE_INFINITY;
    this.yaw = 0;
    this.yawSpeed = 0;
    this.lit = { scout: kit === 'scout' ? 1 : 0, hauler: kit === 'hauler' ? 1 : 0 };
  }

  launch(seconds: number): void {
    if (this.launchAt === null) {
      this.launchAt = seconds;
      this.launchDrift = seconds;
      // The carousel settles where it is heading, so the launch starts from a still pad.
      this.spinFrom = this.spinTo;
      this.spinAt = Number.NEGATIVE_INFINITY;
      this.held = false;
      this.yawSpeed = 0;
    }
  }

  /** Hold a launch in flight at `at` seconds in until play knows where the pilot is. */
  holdLaunch(seconds: number, at: number): void {
    if (this.launchAt !== null && seconds - this.launchAt > at) {
      this.launchAt = seconds - at;
    }
  }

  /** Where play puts the pilot; the launch lands there. */
  arrive(arrival: StageArrival): void {
    this.arrival = arrival;
  }

  /** A failed join puts the ship back on its pad. */
  resetLaunch(): void {
    this.launchAt = null;
    this.launchDrift = null;
    this.path = null;
    this.arrival = DEFAULT_ARRIVAL;
    this.arrivalHeading = DEFAULT_ARRIVAL.heading;
    this.lastHeading = null;
    this.ignition = null;
    this.bank = 0;
    this.yaw = 0;
  }

  /** Seconds since launch, or null before it. */
  launchElapsed(seconds: number): number | null {
    return this.launchAt === null ? null : Math.max(0, seconds - this.launchAt);
  }

  private carousel(seconds: number): number {
    const t = (seconds - this.spinAt) / SPIN_SECONDS;
    return lerp(this.spinFrom, this.spinTo, easeInOutCubic(t));
  }

  /** Where `kit`'s pad stands: the chosen one at the stage's origin, the other far behind it. */
  private padAt(kit: ShipKitId, carousel: number, compact: boolean): readonly [number, number] {
    const bearing =
      TOWARD_CAMERA + Math.PI + (compact ? PARTNER_BEARING.compact : PARTNER_BEARING.wide);
    const middle = ((compact ? PAD_GAP.compact : PAD_GAP.wide) / 2) * HERO;
    const angle = carousel + (kit === 'scout' ? 0 : Math.PI);
    const back = (1 - Math.cos(angle)) * middle;
    const side = -Math.sin(angle) * PAD_PASS * HERO;
    const [c, n] = [Math.cos(bearing), Math.sin(bearing)];
    return [c * back - n * side, n * back + c * side];
  }

  /** The chosen hull on its pad: standing, then lifting and turning to the camera before the hit. */
  private padPose(
    kit: ShipKitId,
    pad: readonly [number, number],
    heading: number,
    flight: number | null
  ): HullPose {
    const pose = {
      x: pad[0],
      y: pad[1],
      z: DECK + STANCE,
      heading,
      roll: 0,
      pitch: 0,
      scale: HERO,
    };
    if (flight === null) {
      return pose;
    }
    const lift = smooth((flight - LAUNCH.liftStart) / (LAUNCH.liftEnd - LAUNCH.liftStart));
    const spool = clamp01(flight / LAUNCH.hit);
    const aimed = TOWARD_CAMERA + LAUNCH.aim * Math.sign(THREE_QUARTER[kit]);
    return {
      ...pose,
      // A dip as the engines take the weight, then the lift.
      z: pose.z + HERO * (-0.03 * Math.sin(Math.PI * clamp01(flight / 0.3)) + 0.5 * lift),
      heading: lerpAngle(heading, aimed, lift),
      roll: 0.018 * spool * spool * Math.sin(flight * 47),
      pitch: 0.09 * lift + 0.01 * spool * Math.sin(flight * 39),
    };
  }

  frame(seconds: number, viewport: StageViewport): StageFrame {
    const dt = this.lastTime === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastTime));
    this.lastTime = seconds;
    const motion = this.motion;
    const launch = this.launchElapsed(seconds);
    const flight = launch !== null && motion ? launch : null;
    // The drift stops where the launch began, so the launch starts from the shot the player saw.
    const drift = motion ? (this.launchDrift ?? seconds) : 0;
    for (const kit of SHIP_KIT_IDS) {
      const goal = kit === this.selected ? 1 : 0;
      this.lit[kit] = motion
        ? this.lit[kit] + (goal - this.lit[kit]) * (1 - Math.exp(-dt * 7))
        : goal;
    }
    const crewGoal = this.crew ? 1 : 0;
    this.crewLit = motion
      ? this.crewLit + (crewGoal - this.crewLit) * (1 - Math.exp(-dt * 2.5))
      : crewGoal;
    if (!this.held) {
      this.yaw = wrapAngle(this.yaw + this.yawSpeed * dt);
      this.yawSpeed *= Math.exp(-dt / TURN.coastSeconds);
      this.untouched += dt;
      if (motion && this.untouched > TURN_BACK.after) {
        this.yaw *= Math.exp(-dt / TURN_BACK.seconds);
      }
    }
    this.arrivalHeading = lerpAngle(
      this.arrivalHeading,
      this.arrival.heading,
      1 - Math.exp(-dt * 6)
    );

    const carousel = this.carousel(seconds);
    const arrived = launch === null ? this.sinceArrived(seconds) : null;
    const flare =
      arrived === null ? 0 : Math.exp(-arrived / 0.45) * (1 - Math.exp(-arrived / 0.05));
    const spool = flight === null ? (launch === null ? 0 : 1) : clamp01(flight / LAUNCH.hit);
    const dark = flight === null ? 0 : smooth(flight / LAUNCH.darkBy);
    const since = flight === null ? -1 : flight - LAUNCH.hit;
    const loose = since - LAUNCH.hold;
    const dive = clamp01(loose / LAUNCH.dive);
    // The engines swell to full while the pad still holds the ship, then the light goes with it.
    const swell =
      since < 0 ? 0 : smooth(since / LAUNCH.hold) * (1 - smooth(Math.max(0, loose) / 0.4));
    const diveEase = easeInOutCubic(dive);
    const veil = dive < REVEAL.to ? 1 : 0;
    const burst = since < 0 ? 0 : Math.exp(-since / 0.07);
    const release = loose < 0 ? 0 : Math.exp(-loose / 0.1);

    const heroes: StageHero[] = [];
    const streaks: StageStreak[] = [];
    const wake: StageStreak[] = [];
    const backdrop: StageStreak[] = [];
    const decals: StageDecal[] = [];
    const grids: StageGridPlacement[] = [];
    const other: ShipKitId = this.selected === 'scout' ? 'hauler' : 'scout';
    let lightCount = 0;
    const floorLight = (
      x: number,
      y: number,
      reach: number,
      gain: number,
      color: Readonly<Rgb>
    ) => {
      this.lights.set([x, y, reach, gain, ...color, 0], lightCount * FLOOR_LIGHT_ROW);
      lightCount += 1;
    };
    let shipAt: Vec3 = [0, 0, 0];
    const home = this.padAt(this.selected, this.spinTo, viewport.compact);
    const focus: Vec3 = [home[0], home[1], DECK + 0.34 * HERO];

    for (const kit of [this.selected, other]) {
      const chosen = kit === this.selected;
      const lit = this.lit[kit];
      /** A partner's ship with pilots flying: awake on its pad, though never as bright as the pilot's. */
      const awake = chosen ? 0 : this.crewLit;
      const pad = this.padAt(kit, carousel, viewport.compact);
      const place: StagePlace = {
        x: pad[0],
        y: pad[1],
        z: DECK,
        scale: HERO,
        azimuth: CAMERA.azimuth,
      };
      // Coming round, a hull turns with the carousel into its three-quarter pose.
      const turned =
        TOWARD_CAMERA + THREE_QUARTER[kit] + carousel - this.spinTo + (chosen ? this.yaw : 0);
      let pose = this.padPose(kit, pad, turned, chosen ? flight : null);
      const flicker = motion
        ? 0.05 * Math.sin(seconds * 23 + PHASE[kit]) * Math.sin(seconds * 7.3)
        : 0;
      let glow = (0.35 + 0.5 * Math.max(lit, awake)) * (1 + flicker) + (chosen ? flare * 1.4 : 0);
      let burn = 0;
      if (chosen && flight !== null) {
        glow = lerp(glow, 2.4, spool ** 2) + 0.2 * spool * Math.sin(flight * 61);
        if (since >= 0) {
          pose = loose >= 0 ? this.flyingPose(kit, pose, dive, dt) : pose;
          const full = 0.25 + 1.05 * smooth(since / LAUNCH.hold);
          burn = lerp(0.35, full + 0.9 * release, 1 - diveEase);
          glow = lerp(0.9, 2.2 + 1.4 * swell, 1 - diveEase);
        }
      } else if (!chosen && loose >= 0) {
        const late = clamp01(dive - WINGMAN.delay);
        if (late > 0 && this.path) {
          pose = this.wingmanPose(pose, late, viewport.compact);
          burn = 1.1;
          glow = 2.4;
        }
      } else if (chosen && launch !== null) {
        glow = 2;
      }
      if (chosen && arrived !== null) {
        // The pad stops and the ship rides down on its legs, once.
        const dip = Math.exp(-arrived / 0.16) * Math.sin(Math.min(1, arrived / 0.3) * Math.PI);
        pose = {
          ...pose,
          z: pose.z - 0.07 * HERO * dip,
          pitch: pose.pitch - 0.05 * dip,
        };
      }
      const ship = heroModel(place, pose);
      // Swung away from the front, a ship falls back into silhouette and air.
      const away = chosen ? 0 : smooth((dive - 0.02) / 0.12);
      // The pilot's engines light the ship waiting behind them.
      const idle = blendMood(
        WAITING,
        CHOSEN,
        Math.max(lit, awake * 0.42, away * 0.7, chosen ? 0 : swell * 0.55)
      );
      const lights = blendMood(
        idle,
        DARK,
        chosen
          ? dark * (1 - 0.8 * smooth(since / LAUNCH.hold) - 0.2 * smooth(loose / 0.2))
          : dark * (1 - Math.max(away, swell * 0.8))
      );
      const glint = 1 + (chosen ? flare * 1.6 : 0);
      const mood: HeroMood = {
        ...lights,
        mirror: lights.mirror * glint,
        // The burst and the swell rake every edge from behind; the dive settles on play's light.
        rim: lights.rim * (1 + (chosen ? burst * 3 : 0)) + swell * (chosen ? 2.2 : 1.6),
        under: chosen
          ? (lights.under.map((v) => v * (1 + flare) * (1 - 0.9 * diveEase)) as unknown as Rgb)
          : lights.under,
        fill: lerp(lights.fill, 0.9, diveEase),
      };
      const stowed =
        0.24 * (chosen ? smooth((dive - 0.02) / 0.1) : smooth((dive - WINGMAN.delay - 0.04) / 0.1));
      const ringOut = arrived === null || !chosen ? 0 : Math.exp(-arrived / 0.4);
      const deckMood = blendMood(
        blendMood(WAITING, CHOSEN, Math.max(lit, awake * 0.4)),
        DARK,
        dark
      );
      heroes.push({
        kit,
        place,
        ship,
        stowed,
        pad: heroModel(place, {
          ...pose,
          x: pad[0],
          y: pad[1],
          z: DECK + STANCE,
          heading: turned,
          roll: 0,
          pitch: 0,
          scale: HERO,
        }),
        centre: toHero(place, pose.x, pose.y, pose.z),
        identity: (chosen ? CREW_LOOK.local : CREW_LOOK.teammate).identity,
        glow,
        mood,
        padMood: {
          ...deckMood,
          // Dimmer than what stands on it, so the ship is what the eye finds, but bright enough
          // to carry its shadow; the fire only grazes it.
          key: lerp(0.3, 1.2, Math.max(lit, awake * 0.4)) * (1 - 0.8 * dark),
          warm: deckMood.warm * 0.25,
          warmRim: deckMood.warmRim * 0.3,
          under: [0, 0, 0],
        },
        deck: {
          spacing: gridMetres(kit).spacing,
          ringRadius: arrived === null ? 1.05 : 0.2 + 1.7 * easeOut(arrived / 0.7, 3),
          ringStrength:
            (arrived === null ? 0 : ringOut) + Math.max(lit, awake * 0.8) * (0.5 + 0.7 * spool),
        },
        shown: chosen || dive < WINGMAN.gone,
        chosen,
      });

      for (const throat of this.throats[kit]) {
        const nozzle = toStage(place, ship, throat.at);
        const tail = toStage(place, ship, [throat.at[0] - 1, throat.at[1], throat.at[2]]);
        const width = throat.radius * pose.scale;
        const light = chosen ? wake : streaks;
        if (!chosen && dive >= WINGMAN.gone) {
          break;
        }
        const reach = pose.scale;
        const behind = (length: number): [number, number, number] => [
          nozzle[0] + ((tail[0] - nozzle[0]) / reach) * length,
          nozzle[1] + ((tail[1] - nozzle[1]) / reach) * length,
          nozzle[2] + ((tail[2] - nozzle[2]) / reach) * length,
        ];
        // At idle only the throat glows, a small hot core in the bell. The burn is the launch's.
        const core = behind(0.03 * pose.scale);
        light.push({
          a: core,
          b: core,
          radius: width * (0.95 + 0.9 * (chosen ? swell : 0)),
          color: LOOKS.engine,
          intensity: 0.34 * glow,
        });
        if (burn > 0) {
          const long = pose.scale * (0.7 + 1.5 * burn);
          light.push(
            {
              a: core,
              b: behind(long),
              radius: width * 1.5,
              color: LOOKS.engine,
              intensity: 0.42 * Math.min(1.4, burn),
            },
            {
              a: core,
              b: behind(long * 0.5),
              radius: width * 0.6,
              color: LOOKS.flameCore,
              intensity: 0.9 * Math.min(1.2, burn),
            }
          );
        }
        if (chosen && (burst > 0.01 || swell > 0.01)) {
          // The ignition's bloom, then the swell's: light hanging behind the hull, which cuts
          // its shape out of it.
          const strength = (burst + 0.75 * swell) / this.throats[kit].length;
          const at = behind(pose.scale * 0.35);
          streaks.push(
            {
              a: at,
              b: at,
              radius: pose.scale * (0.9 + 0.9 * (1 - burst) * swell),
              color: LOOKS.engine,
              intensity: 0.95 * strength,
            },
            {
              a: at,
              b: at,
              radius: pose.scale * (0.4 + 0.3 * swell),
              color: LOOKS.flameCore,
              intensity: 1.2 * strength,
            }
          );
        }
      }
      if (chosen && since > -0.4 && dive < 0.4) {
        this.blast(place, ship, kit, pad, since, swell, streaks);
      }
      for (const beacon of BEACONS[kit]) {
        const at = toStage(place, ship, beacon.at);
        const flash = beacon.every > 0 && motion ? strobe(seconds, beacon.every, PHASE[kit]) : 0.75;
        if (!chosen && dive >= WINGMAN.gone) {
          break;
        }
        const strength = flash * (chosen ? 1 - diveEase : 1);
        (chosen ? wake : streaks).push(
          {
            a: at,
            b: at,
            radius: 0.055 * pose.scale,
            color: beacon.color,
            intensity: 0.75 * strength,
          },
          {
            a: at,
            b: at,
            radius: 0.016 * pose.scale,
            color: beacon.color,
            intensity: strength,
          }
        );
      }
      if (chosen) {
        shipAt = [pose.x, pose.y, pose.z];
      }

      // The pad's light on the floor round it, and the pad's own ring of lamps.
      const ringGain = 0.12 + 0.88 * lit;
      decals.push(
        {
          x: pad[0],
          y: pad[1],
          z: 0.5,
          ring: (PEDESTAL.radius + 0.22) * HERO,
          width: 0.34 * HERO,
          color: chosen ? CREW_LOOK.local.identity : CREW_LOOK.teammate.identity,
          intensity: 0.3 * ringGain + 0.25 * spool * lit,
        },
        {
          x: pad[0],
          y: pad[1],
          z: 0.5,
          ring: 0,
          width: 3 * HERO,
          color: chosen ? CREW_LOOK.local.identity : CREW_LOOK.teammate.identity,
          intensity: 0.1 * ringGain,
        }
      );
      if (chosen && swell > 0.01) {
        // The engines light the pad under them, and the floor all round it.
        const back = toStage(place, ship, [-1.1, 0, 0]);
        decals.push(
          {
            x: back[0],
            y: back[1],
            z: DECK + 0.6,
            ring: 0,
            width: 1.5 * HERO,
            color: LOOKS.engine,
            intensity: 0.85 * swell,
          },
          {
            x: back[0],
            y: back[1],
            z: 0.6,
            ring: 0,
            width: 5.5 * HERO,
            color: LOOKS.engine,
            intensity: 0.26 * swell,
          }
        );
        floorLight(back[0], back[1], 7 * HERO, 0.8 * swell, LOOKS.engine);
      }
      if (chosen && release > 0.01) {
        decals.push({
          x: pad[0],
          y: pad[1],
          z: 0.6,
          ring: HERO * (1.2 + loose * 16),
          width: HERO * 0.35,
          color: LOOKS.flameCore,
          intensity: 0.9 * release,
        });
      }
      if (chosen && arrived !== null) {
        decals.push({
          x: pad[0],
          y: pad[1],
          z: 0.5,
          ring: HERO * (1.4 + arrived * 3.4),
          width: HERO * 0.14,
          color: CREW_LOOK.local.identity,
          intensity: 0.6 * Math.exp(-arrived / 0.35),
        });
      }
      const marked = (0.12 + 0.88 * lit * lit) * (1 - spool);
      grids.push({
        lines: 'deck',
        angle: turned,
        x: pad[0],
        y: pad[1],
        z: 0.4,
        radius: HERO,
        alpha: 0.42 * marked,
      });
      if (lit > 0.1) {
        grids.push({
          lines: kit,
          angle: turned,
          x: pad[0],
          y: pad[1],
          z: 0.4,
          radius: PEDESTAL.radius * HERO,
          alpha: 0.85 * marked * lit,
        });
        // The chosen ship lights the contours round it the way a local ship does in play, and
        // keeps lighting them as it flies off.
        const light = FLOOR_LIGHT.localShip;
        floorLight(
          pose.x,
          pose.y,
          1.6 * HERO * (1 - diveEase) + light.reach,
          light.intensity * lit,
          CREW_LOOK.local.identity
        );
      }
    }

    const rest = heroPose(viewport, focus, this.selected);
    const foundry = this.setPieces(
      viewport,
      rest,
      { seconds, drift },
      { backdrop, streaks, decals, floorLight }
    );
    const rocks = this.driftingRocks(viewport, rest, drift);
    if (loose >= 0 && veil > 0) {
      this.rushPast(dive, streaks, backdrop);
      rocks.push(...this.cruiseRocks(dive, viewport.compact ? CRUISE_COMPACT : 1));
    }

    const pose = this.cameraPose(viewport, rest, shipAt, flight, dive);
    const view = stageView(pose, viewport.width, viewport.height);
    const path = this.path;
    // The floor is placed under the dive so the path ends over the spawn point play reports.
    const floorX = path ? path.to[0] - this.arrival.x : 0;
    const floorY = path ? path.to[1] - this.arrival.y : 0;
    let landing: StageLanding | null = null;
    if (path && since >= 0) {
      const at = projectPoint(view, path.to[0], path.to[1], 0, this.projected);
      if (at.depth > 1) {
        landing = { x: at.x, y: at.y, scale: view.focalPx / at.depth };
      }
    }
    const reveal = this.reveal(view, shipAt, dive, decals);
    const moon = moonDisc(viewport, rest, view, this.projected);
    const far = this.padAt(other, carousel, viewport.compact);
    const tag = projectPoint(view, far[0], far[1], DECK + HERO * 0.7, this.projected);

    return {
      view,
      light: turnedLight(view.lightFrame, CAMERA.keyTurn * (1 - smooth(dive / 0.6))),
      heroes,
      foundry,
      rocks,
      ink: {
        focusX: lerp(focus[0], shipAt[0], diveEase),
        focusY: lerp(focus[1], shipAt[1], diveEase),
        fadeRadius: lerp(1000, 2400, diveEase) * STAGE_SCALE,
        ringX: home[0],
        ringY: home[1],
        ringRadius: since > 0 ? since * 1100 * STAGE_SCALE : 0,
        ringWidth: 70 * STAGE_SCALE,
        ringStrength: since > 0 ? 1.5 * Math.exp(-since * 1.6) : 0,
        alpha: 1,
        lights: this.lights,
        lightCount,
      },
      floor: { x: floorX, y: floorY },
      grids,
      decals,
      streaks,
      backdrop,
      wake,
      moon,
      fresnel: 1 - diveEase,
      veil,
      reveal,
      landing,
      partner: { x: tag.x, y: tag.y },
    };
  }

  /** The foundry on the horizon with its fire, the haze and stars behind it, and the dust. */
  private setPieces(
    viewport: StageViewport,
    rest: StagePose,
    { seconds, drift }: { seconds: number; drift: number },
    out: {
      backdrop: StageStreak[];
      streaks: StageStreak[];
      decals: StageDecal[];
      floorLight: (x: number, y: number, reach: number, gain: number, color: Readonly<Rgb>) => void;
    }
  ): StageLandmark {
    const { compact, width, height } = viewport;
    const motion = this.motion;
    // Straight out from the camera, just left of the ship and well behind the pads.
    const bearing = TOWARD_CAMERA + Math.PI + (compact ? 0.12 : 0.24);
    const away = (compact ? 23 : 21) * HERO;
    const place: StagePlace = {
      x: rest.targetX + Math.cos(bearing) * away,
      y: rest.targetY + Math.sin(bearing) * away,
      z: 0,
      scale: HERO * 1.5,
      azimuth: CAMERA.azimuth,
    };
    const flame = motion
      ? 1 + 0.07 * Math.sin(seconds * 9.1) * Math.sin(seconds * 3.7) + 0.04 * Math.sin(seconds * 17)
      : 1;
    const size = place.scale;
    const melt: [number, number, number] = [place.x, place.y, FOUNDRY_MELT.height * size];
    out.floorLight(place.x, place.y, 9 * HERO, 0.8, LOOKS.ember);
    out.decals.push(
      {
        x: place.x,
        y: place.y,
        z: 0.5,
        ring: 0,
        width: 3.2 * size,
        color: LOOKS.fire,
        intensity: 0.5 * flame,
      },
      {
        x: place.x,
        y: place.y,
        z: 0.5,
        ring: 0,
        width: 8 * size,
        color: LOOKS.ember,
        intensity: 0.13,
      }
    );
    out.backdrop.push(
      {
        a: [melt[0], melt[1], melt[2] * 1.4],
        b: [melt[0], melt[1], melt[2] * 1.4],
        radius: 3.4 * size,
        color: LOOKS.fire,
        intensity: 0.3 * flame,
      },
      {
        a: melt,
        b: [melt[0], melt[1], melt[2] * 5],
        radius: 1.3 * size,
        color: LOOKS.ember,
        intensity: 0.16 * flame,
      }
    );
    out.streaks.push(
      {
        a: [melt[0], melt[1], melt[2] * 1.05],
        b: [melt[0], melt[1], melt[2] * 1.5],
        radius: 0.55 * size,
        color: LOOKS.ember,
        intensity: 0.6 * flame,
      },
      {
        a: [melt[0], melt[1], melt[2] * 1.02],
        b: [melt[0], melt[1], melt[2] * 1.2],
        radius: 0.3 * size,
        color: LOOKS.gold,
        intensity: 0.85 * flame,
      }
    );
    for (const ember of EMBERS) {
      const life = motion ? (ember.phase + seconds * ember.rate) % 1 : ember.phase;
      const spread = FOUNDRY_MELT.radius * ember.reach * (1 + life * 1.6) * size;
      const at: [number, number, number] = [
        melt[0] + Math.cos(ember.angle + life * 1.4) * spread,
        melt[1] + Math.sin(ember.angle + life * 1.4) * spread,
        melt[2] + ember.rise * life * size,
      ];
      out.streaks.push({
        a: at,
        b: [at[0], at[1], at[2] + 0.05 * size],
        radius: 0.02 * size,
        color: LOOKS.gold,
        intensity: 0.9 * Math.sin(Math.PI * life),
      });
    }
    const ray = (sx: number, sy: number, depth: number) =>
      stageRayPoint(rest, width, height, sx, sy, depth * rest.distance);
    for (const star of FAR_STARS) {
      const at = ray(star.sx, compact ? star.sy * 0.55 : star.sy, star.depth);
      const twinkle = motion ? 0.75 + 0.25 * Math.sin(seconds * star.rate + star.phase) : 1;
      out.backdrop.push({
        a: at,
        b: at,
        radius: rest.distance * star.depth * star.size,
        color: LOOKS.star,
        intensity: star.intensity * twinkle,
      });
    }
    for (const mote of MOTES) {
      const rise = motion ? (mote.z + drift * mote.speed) % 1 : mote.z;
      const wander = motion ? Math.sin(drift * 0.3 + mote.phase) * 0.06 : 0;
      const at: [number, number, number] = [
        rest.targetX + (mote.x + wander) * HERO,
        rest.targetY + (mote.y + wander * 0.6) * HERO,
        rise * HERO * 1.9,
      ];
      out.streaks.push({
        a: at,
        b: at,
        radius: mote.size * STAGE_SCALE,
        color: mote.gold ? LOOKS.gold : LOOKS.engine,
        intensity: 0.4 * Math.sin(Math.PI * rise),
      });
    }
    return { place, mood: FOUNDRY, glow: 1.1 * flame };
  }

  private driftingRocks(viewport: StageViewport, rest: StagePose, drift: number): StageRock[] {
    return ROCKS.map((item, i) => {
      const normal = axisRotation(item.axis, drift * item.spin + i);
      const sway = this.motion ? Math.sin(drift * 0.11 + i * 1.7) * 0.012 : 0;
      const [sx, sy] = viewport.compact ? item.compact : [item.sx, item.sy];
      const at = stageRayPoint(
        rest,
        viewport.width,
        viewport.height,
        sx + sway,
        sy,
        item.depth * rest.distance
      );
      const size = item.size * STAGE_SCALE;
      const bob = this.motion ? Math.sin(drift * 0.4 + i * 2.3) * size * 0.12 : 0;
      return stageRock(item.mesh, item.material, normal, size, [at[0], at[1], at[2] + bob]);
    });
  }

  /** Dust along the flight path, drawn out into speed lines, over banks of lit cloud. */
  private rushPast(dive: number, streaks: StageStreak[], backdrop: StageStreak[]): void {
    const path = this.path;
    if (!path) {
      return;
    }
    const speed = Math.max(0, (flown(dive + 0.02) - flown(dive)) / 0.02);
    const here = flown(dive);
    // Every line runs the way the ship is heading right now, so a curved launch never tangles.
    const { tx, ty } = pathAt(path, here);
    const going = Math.hypot(tx, ty) || 1;
    const [dx, dy] = [tx / going, ty / going];
    // All of it is behind the ship before the reveal opens.
    const thinning = 1 - smooth((dive - REVEAL.from + 0.16) / 0.13);
    for (const cloud of CLOUDS) {
      const at = pathAt(path, cloud.along);
      const size = Math.hypot(at.tx, at.ty) || 1;
      const p: [number, number, number] = [
        at.x - (at.ty / size) * cloud.side * HERO,
        at.y + (at.tx / size) * cloud.side * HERO,
        cloud.z * HERO,
      ];
      const near = Math.exp(-(((cloud.along - here - 0.08) / 0.3) ** 2));
      backdrop.push({
        a: p,
        b: p,
        radius: cloud.radius * HERO,
        color: cloud.color,
        intensity: 0.13 * near * smooth(dive / 0.1),
      });
    }
    for (const rush of RUSH) {
      const at = pathAt(path, rush.along);
      const size = Math.hypot(at.tx, at.ty) || 1;
      const px = at.x - (at.ty / size) * rush.side;
      const py = at.y + (at.tx / size) * rush.side;
      // Drawn out while the ship is passing, and dim well ahead of it and behind.
      const near = Math.exp(-(((rush.along - here) / 0.26) ** 2));
      const half = (rush.length * Math.min(1, speed / 2.2)) / 2;
      streaks.push({
        a: [px - dx * half, py - dy * half, rush.z],
        b: [px + dx * half, py + dy * half, rush.z],
        radius: 1.6 * STAGE_SCALE,
        color: rush.gold ? LOOKS.gold : LOOKS.engine,
        intensity: 0.7 * rush.intensity * near * Math.min(1, speed) * thinning,
      });
    }
  }

  /** The rocks beside the flight path, tumbling. */
  private cruiseRocks(dive: number, near: number): StageRock[] {
    const path = this.path;
    if (!path) {
      return [];
    }
    return CRUISE_ROCKS.map((item, i) => {
      const at = pathAt(path, item.along);
      const reach = Math.hypot(at.tx, at.ty) || 1;
      return stageRock(
        item.mesh,
        item.material,
        axisRotation([0.3 + (i % 3) * 0.3, 0.7, 0.4], i + dive * item.spin * 3),
        item.size * STAGE_SCALE,
        [
          at.x - (at.ty / reach) * item.side * near * HERO,
          at.y + (at.tx / reach) * item.side * near * HERO,
          item.z * HERO,
        ]
      );
    });
  }

  /** Smoke rolling out over the pad and sparks off the bells, from just before the ignition. */
  private blast(
    place: StagePlace,
    ship: Float32Array,
    kit: ShipKitId,
    pad: readonly [number, number],
    since: number,
    swell: number,
    out: StageStreak[]
  ): void {
    const bells = this.throats[kit].map((throat) => toStage(place, ship, throat.at));
    if (since < LAUNCH.hold) {
      this.ignition = bells;
    }
    const from = this.ignition ?? bells;
    const tail = from.reduce<readonly [number, number]>(
      (sum, bell) => [sum[0] + bell[0] / from.length, sum[1] + bell[1] / from.length],
      [0, 0]
    );
    const lit = 0.16 + 1.1 * swell;
    for (const puff of SMOKE) {
      const age = since - puff.born;
      if (age <= 0 || age > 1.5) {
        continue;
      }
      const reach = puff.speed * HERO * (1 - Math.exp(-age * 2.1)) * 0.85;
      const life = smooth(age / 0.12) * (1 - smooth((age - 0.4) / 1.1));
      const at: [number, number, number] = [
        lerp(pad[0], tail[0], 0.7) + Math.cos(puff.angle) * reach,
        lerp(pad[1], tail[1], 0.7) + Math.sin(puff.angle) * reach,
        DECK + (0.05 + puff.rise * age) * HERO,
      ];
      out.push({
        a: at,
        b: at,
        radius: (puff.radius + 0.42 * age) * HERO,
        color: LOOKS.smoke,
        intensity: 0.17 * lit * life,
        cover: 0.2 * life,
      });
    }
    for (const spark of SPARKS) {
      const age = since - spark.born;
      const bell = from[Math.floor(spark.throat * from.length)];
      if (age <= 0 || age > spark.life || !bell) {
        continue;
      }
      const flownTo = (t: number): [number, number, number] => [
        bell[0] + Math.cos(spark.angle) * spark.speed * t * HERO,
        bell[1] + Math.sin(spark.angle) * spark.speed * t * HERO,
        Math.max(DECK, bell[2] + (spark.lift * t - 5.5 * t * t) * HERO),
      ];
      out.push({
        a: flownTo(age),
        b: flownTo(Math.max(0, age - 0.035)),
        radius: 0.013 * HERO,
        color: spark.throat < 0.6 ? LOOKS.gold : LOOKS.flameCore,
        intensity: 1.3 * (1 - age / spark.life),
      });
    }
  }

  /** The circle the stage has opened round the pilot's ship, with a ring of light on its edge. */
  private reveal(
    view: StageView,
    shipAt: Vec3,
    dive: number,
    decals: StageDecal[]
  ): StageReveal | null {
    const open = (dive - REVEAL.from) / (REVEAL.to - REVEAL.from);
    if (open <= 0 || open >= 1) {
      return null;
    }
    const at = projectPoint(view, ...shipAt, this.projected);
    const { x, y, depth } = at;
    const corner = Math.hypot(Math.max(x, view.width - x), Math.max(y, view.height - y));
    const radius = corner * 1.12 * open ** 1.7;
    const edge = Math.min(radius, 26);
    const world = depth / view.focalPx;
    decals.push({
      x: shipAt[0],
      y: shipAt[1],
      z: shipAt[2],
      ring: (radius + 6) * world,
      width: 46 * world,
      color: LOOKS.engine,
      intensity: 0.95 * (1 - 0.7 * open),
    });
    return { x, y, radius, edge };
  }

  /** The chosen ship on its way: along the path, banking into the turn, down to play's size. */
  private flyingPose(kit: ShipKitId, off: HullPose, dive: number, dt: number): HullPose {
    const path = this.divePath(off);
    const at = pathAt(path, flown(dive));
    const heading = lerpAngle(
      Math.atan2(at.ty, at.tx),
      this.arrivalHeading,
      smooth((dive - 0.5) / 0.4)
    );
    if (this.lastHeading !== null && dt > 0) {
      const turnRate = wrapAngle(heading - this.lastHeading) / dt;
      this.bank +=
        (Math.max(-0.8, Math.min(0.8, turnRate * 0.4)) - this.bank) * (1 - Math.exp(-dt * 8));
    }
    this.lastHeading = heading;
    return {
      x: at.x,
      y: at.y,
      z: path.from[2] * (1 - easeOut(dive, 1.6)),
      heading,
      roll: this.bank * (1 - smooth((dive - 0.65) / 0.3)),
      pitch: 0.09 * (1 - smooth(dive / 0.2)),
      scale: lerp(HERO, PLAY_SCALE[kit], easeInOutCubic(dive)),
    };
  }

  /** The partner's ship: off its own pad a beat later, then out on the pilot's wing. */
  private wingmanPose(pad: HullPose, dive: number, compact: boolean): HullPose {
    const wing = compact ? WINGMAN.compact : WINGMAN.wide;
    const at = pathAt(this.path as DivePath, flown(dive));
    const size = Math.hypot(at.tx, at.ty) || 1;
    const join = smooth(dive / WINGMAN.join);
    const peel = Math.max(0, (dive - WINGMAN.peel) / (WINGMAN.gone - WINGMAN.peel));
    const side = (wing.side + wing.swing * Math.sin(Math.PI * join) + 11 * peel ** 2) * HERO;
    const lead = wing.lead * HERO;
    const heading = Math.atan2(at.ty, at.tx);
    return {
      x: lerp(pad.x, at.x + (at.ty * side + at.tx * lead) / size, join),
      y: lerp(pad.y, at.y + (at.ty * lead - at.tx * side) / size, join),
      z:
        pad.z +
        HERO * 0.5 * smooth(dive / 0.1) * (1 - join) +
        HERO * (0.2 + 1.6 * peel ** 2) * join,
      heading: lerpAngle(pad.heading, heading - 0.7 * smooth(peel), join),
      roll: -0.35 * Math.sin(Math.PI * join) - 0.9 * smooth(peel * 1.6),
      pitch: 0,
      scale: HERO * lerp(1, 0.86, join),
    };
  }

  /**
   * The flight from the pad to the arrival, fixed once at the ignition: out along the nose,
   * then round onto the heading play gives the pilot. The floor is placed so the path ends
   * over the spawn point, so the contours under the ship are the ones play draws there.
   */
  private divePath(pose: HullPose): DivePath {
    if (this.path) {
      return this.path;
    }
    const out = [Math.cos(pose.heading), Math.sin(pose.heading)] as const;
    const control = [pose.x + out[0] * DIVE_OUT, pose.y + out[1] * DIVE_OUT] as const;
    const heading = this.arrival.heading;
    const to = [
      control[0] + Math.cos(heading) * DIVE_TURN,
      control[1] + Math.sin(heading) * DIVE_TURN,
    ] as const;
    this.path = { from: [pose.x, pose.y, pose.z], control, to };
    return this.path;
  }

  /** The drifting hero shot, the slow push in the dark, the pass, the chase and the climb. */
  private cameraPose(
    viewport: StageViewport,
    rest: StagePose,
    shipAt: Vec3,
    flight: number | null,
    dive: number
  ): StagePose {
    const drift = this.motion ? (this.launchDrift ?? this.lastTime ?? 0) : 0;
    const drifting: StagePose = {
      ...rest,
      azimuth: rest.azimuth + CAMERA.driftAzimuth * Math.sin((drift * Math.PI * 2) / 24),
      elevation: rest.elevation + CAMERA.driftElevation * Math.sin((drift * Math.PI * 2) / 19),
      distance: rest.distance * (1 + CAMERA.driftDolly * Math.sin((drift * Math.PI * 2) / 13)),
    };
    if (flight === null) {
      return drifting;
    }
    const push = easeInOutCubic(flight / LAUNCH.hit);
    const spool =
      clamp01(flight / LAUNCH.hit) ** 2 *
      (1 + 1.3 * smooth((flight - LAUNCH.hit) / 0.1)) *
      (1 - smooth(dive / 0.12));
    const shake = HERO * 0.012 * spool;
    const held: StagePose = {
      ...drifting,
      targetX: drifting.targetX + shake * Math.sin(flight * 53),
      targetY: drifting.targetY + shake * Math.sin(flight * 41 + 1),
      targetZ: lerp(drifting.targetZ, shipAt[2], push) + shake * Math.sin(flight * 37 + 2),
      // It leans in on the swell, until the ship tears away.
      distance:
        drifting.distance *
        lerp(1, 0.94, push) *
        (1 - 0.13 * smooth((flight - LAUNCH.hit) / LAUNCH.hold)),
      // The menu has gone: the ship takes the middle of the screen.
      anchorX: lerp(drifting.anchorX, 0.5, push),
      anchorY: lerp(drifting.anchorY, 0.56, push),
    };
    const path = this.path;
    if (dive <= 0 || !path) {
      return held;
    }
    // Standing where it stood, the camera turns to keep the ship: this is the pass.
    const ce = Math.cos(held.elevation);
    const eye: Vec3 = [
      held.targetX + held.distance * Math.sin(held.azimuth) * ce,
      held.targetY + held.distance * Math.cos(held.azimuth) * ce,
      held.targetZ + held.distance * Math.sin(held.elevation),
    ];
    const [ex, ey, ez] = [eye[0] - shipAt[0], eye[1] - shipAt[1], eye[2] - shipAt[2]];
    const gap = Math.max(1, Math.hypot(ex, ey, ez));
    const { tx, ty } = pathAt(path, flown(dive));
    const whip = smooth((dive - LAUNCH.whip[0]) / (LAUNCH.whip[1] - LAUNCH.whip[0]));
    const rise = smooth((dive - LAUNCH.rise[0]) / (LAUNCH.rise[1] - LAUNCH.rise[0]));
    const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
    const playDistance = focalPx / Math.max(0.05, this.arrival.scale);
    // A tall screen sees less to the sides, and the Hauler needs more of it.
    const room =
      Math.max(1, Math.min(1.5, (0.95 * viewport.height) / viewport.width)) *
      (this.selected === 'hauler' ? 1.18 : 1);
    const chase = LAUNCH.chaseDistance * HERO * room;
    const pull = smooth((dive - LAUNCH.pullOut) / (1 - LAUNCH.pullOut));
    const { arrival } = this;
    return {
      targetX: shipAt[0],
      targetY: shipAt[1],
      targetZ: shipAt[2],
      azimuth: lerpAngle(lerpAngle(Math.atan2(ex, ey), Math.atan2(-tx, -ty), whip), 0, rise),
      elevation: lerp(lerp(Math.asin(ez / gap), LAUNCH.chaseElevation, whip), Math.PI / 2, rise),
      distance: Math.exp(
        lerp(
          Math.log(lerp(Math.max(gap, 1.7 * HERO * room), chase, whip)),
          Math.log(playDistance),
          pull
        )
      ),
      fov: CAMERA.fov,
      anchorX: lerp(held.anchorX, arrival.anchorX, rise),
      anchorY: lerp(held.anchorY, arrival.anchorY, rise),
    };
  }
}

function stageRock(
  mesh: StageRockKey,
  material: AsteroidMaterial,
  normal: Float32Array,
  size: number,
  at: Vec3
): StageRock {
  const look = mineralLook(material);
  return {
    mesh,
    model: modelMatrix(normal, size, ...at),
    normal,
    identity: look.identity,
    albedo: look.albedo,
    gloss: look.gloss,
    // The mineral's steady core light: ice and crystal shine from inside.
    glow: look.core,
    mineral: rockMineralId(material),
  };
}

/** Where the moon hangs in the resting shot, as shares of the viewport, and its angular radius. */
const MOON_AT = {
  wide: { sx: 0.49, sy: 0.17, radius: 0.165 },
  compact: { sx: 0.3, sy: 0.27, radius: 0.12 },
} as const;

/** The moon's disc in this frame: it hangs so far off that only the camera's turn moves it. */
function moonDisc(
  viewport: StageViewport,
  rest: StagePose,
  view: StageView,
  scratch: Projected
): StageMoon | null {
  const { sx, sy, radius } = viewport.compact ? MOON_AT.compact : MOON_AT.wide;
  const far = 400 * rest.distance;
  const p = stageRayPoint(rest, viewport.width, viewport.height, sx, sy, far);
  const at = projectPoint(view, ...p, scratch);
  return at.depth <= 1 ? null : { x: at.x, y: at.y, radius: Math.tan(radius) * view.focalPx };
}

/** `lightFrame` with the world first turned `angle` about the vertical: the key comes round with it. */
function turnedLight(lightFrame: Float32Array, angle: number): Float32Array {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const out = Float32Array.from(lightFrame);
  for (let row = 0; row < 3; row++) {
    const x = lightFrame[row] as number;
    const y = lightFrame[3 + row] as number;
    out[row] = x * c + y * s;
    out[3 + row] = y * c - x * s;
  }
  return out;
}

/** Faint stars far beneath the floor plane; they slide against the contours as the camera drifts. */
export function stageStars(): StageStreak[] {
  const next = scatter(0x5eed);
  const stars: StageStreak[] = [];
  for (let i = 0; i < 260; i++) {
    const angle = next() * Math.PI * 2;
    const radius = Math.sqrt(next()) * 5200;
    const p: [number, number, number] = [
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      -1400 - next() * 900,
    ];
    stars.push({
      a: p,
      b: p,
      radius: 5 + next() * 9,
      color: LOOKS.star,
      intensity: 0.25 + next() * 0.55,
    });
  }
  return stars;
}
