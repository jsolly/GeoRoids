/**
 * What the title's menu stage shows on each frame, independent of how it is
 * drawn: two hero ships from the hangar on their landing pads over the belt's
 * contour floor. The chosen one fills the shot under a hard key, its pad
 * lighting its belly; the partner's waits far behind it under the crew's blue
 * lamp, and a foundry burns on the horizon. Choosing a ship swings the pads round until it
 * stands at the front, a drag turns it, and launching darkens the stage, turns
 * the engines to the lens and ignites them, lets the ship shoot away and chases
 * it up to play's straight-down view, the partner on its wing.
 *
 * Both backends draw the `StageFrame` this module builds, with the hangar's
 * hero light (`../hangar/hero/heroLight.ts`), play's mineral rock light
 * (`../scene/rockLight.ts`) and its contour floor (`stageFloor.ts`).
 */

import { hullRadiusForKit } from '../../../shared/shipKits';
import type { AsteroidMaterial, ShipKitId } from '../../../shared-types';
import { SCORE_BAR_SECONDS } from '../../audio/scoreSheet';
import { LAUNCH_HOLD_SECONDS, LAUNCH_SWELL_SECONDS, PAD_STOP_SECONDS } from '../../audio/soundBank';
import { gridMetres } from '../hangar/hangarFloor';
import type { HangarModel } from '../hangar/hangarModel';
import { type CabinLight, type PilotPose, SEATS } from '../hangar/hero/heroCrew';
import {
  type DeckState,
  HERO_LIGHT,
  type HeroLamp,
  type HeroMood,
  LAMP_OUT,
} from '../hangar/hero/heroLight';
import { HERO_FLOATS } from '../hangar/hero/heroShape';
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
import { fireColor, type StageFire, type StagePlume } from './stageFire';
import { STAGE_SCALE, type StageGridPlacement, type StageInk } from './stageFloor';
import { FOUNDRY_MELT } from './stageFoundry';
import { type StageMesh, stageRockMesh } from './stageGeometry';
import type { HullMoves } from './stageModels';
import type { StageShimmer } from './stageShimmer';
import { skyRays } from './stageSky';
import {
  type HullPose,
  heroModel,
  keyFrame,
  type StagePlace,
  stageward,
  toHero,
  toStage,
} from './stageSpace';
import type { StageVeil } from './stageVeil';

const ROCK_KEYS = ['rock-0', 'rock-1', 'rock-2', 'rock-3', 'rock-4'] as const;
export type StageRockKey = (typeof ROCK_KEYS)[number];

/** A drifting rock, lit by play's `rockSolidLight`. */
export interface StageRock {
  readonly mesh: StageRockKey;
  /** Column-major model matrix: rotation, uniform scale, translation. */
  readonly model: Float32Array;
  /** Column-major 3×3 rotation for normals. */
  readonly normal: Float32Array;
  /** The mineral's core light. */
  readonly glow: number;
  /** `rockMineralId`. */
  readonly mineral: number;
  /** Share of the light that reaches it through the air: a far rock hangs dim. */
  readonly light: number;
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
  /** Its dish, bells and guns, as its crew works them. */
  readonly moves: HullMoves;

  /** The hull's middle in hero space: the key light's shadow box sits there. */
  readonly centre: Vec3;
  readonly identity: Readonly<Rgb>;
  /** Engine throat heat, 1 at idle. */
  readonly glow: number;
  readonly mood: HeroMood;
  readonly padMood: HeroMood;
  /** What burns beside it: the ground crew's arc, or its own launch. */
  readonly lamp: HeroLamp;
  readonly deck: DeckState;
  /** Which light throws the hard shadows: the ignition, while it outshines the key. */
  readonly shadow: 'key' | 'lamp';
  /** False once the partner's ship has flown out of the shot. */
  readonly shown: boolean;
  /** The ship at the front: it casts the key's shadow and shows in its deck. The other is a silhouette. */
  readonly leads: boolean;
  /** Off its pad at rest: the partner's hop. */
  readonly lifted: boolean;
  /** 1, and less only while the landed ship gives way to play's own hull on the very same spot. */
  readonly opacity: number;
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
  /** A flat disc with a soft edge: a point of light far out of the lens's focus. */
  readonly disc?: boolean;
}

/** The moon's disc on screen, in CSS pixels. */
interface StageMoon {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/** A freighter on its run, far out behind the pads: three drives, their wake and its strobes. */
function freighter(
  rest: StagePose,
  compact: boolean,
  seconds: number,
  share: number,
  streaks: StageStreak[]
): void {
  const { every, lasts, from } = IDLE.freighter;
  const run = ((seconds - from) % every) / lasts;
  if (seconds < from || run > 1) {
    return;
  }
  const bearing = TOWARD_CAMERA + Math.PI;
  const away = 17 * HERO;
  const across = (compact ? 9 : 15) * (run * 2 - 1) * HERO;
  const [bx, by] = [Math.cos(bearing), Math.sin(bearing)];
  const at = (along: number, up: number): Vec3 => [
    rest.targetX + bx * away - by * (across + along * HERO),
    rest.targetY + by * away + bx * (across + along * HERO),
    (2.1 + up + 0.4 * run) * HERO,
  ];
  const gain = share * smooth(run / 0.08) * (1 - smooth((run - 0.92) / 0.08));
  // One burn that tapers off behind it: nested lengths, so it is hot at the bells and thin at the end.
  for (const [length, radius, light] of [
    [0.05, 0.07, 0.8],
    [0.35, 0.034, 0.4],
    [0.9, 0.024, 0.24],
    [1.9, 0.015, 0.16],
  ] as const) {
    streaks.push({
      a: at(0, 0),
      b: at(-length, 0),
      radius: radius * HERO,
      color: LOOKS.engine,
      intensity: light * gain,
    });
  }
  const blink = strobe(seconds, 1.3, 0.2);
  // Its lit windows and running lights, in a hull's line.
  for (const [along, up, color, light] of [
    [0.22, 0.05, LOOKS.gold, 0.3],
    [0.4, 0.05, LOOKS.gold, 0.4],
    [0.58, 0.05, LOOKS.gold, 0.3],
    [0.86, 0.13, LOOKS.white, 0.3],
    [1.1, 0, LOOKS.fire, 1.1 * blink],
  ] as const) {
    streaks.push({
      a: at(along, up),
      b: at(along, up),
      radius: 0.034 * HERO,
      color,
      intensity: light * gain,
    });
  }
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
  /** Seconds into the launch, or null at rest. */
  readonly launched: number | null;
  /**
   * World normals into shading axes. At rest the key burns from the foundry's side, beside and
   * behind the ship, so its near flank falls into shade; by the time the launch lands it is
   * `view.lightFrame`, play's own light.
   */
  readonly light: Float32Array;
  /** The ship at the front first. */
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
  /** What the landing blows out from under the chosen ship: over the cloud and play, never over the hull. */
  readonly bed: readonly StageStreak[];
  readonly bedFires: readonly StageFire[];
  /** Fire and smoke among the models, and the plumes of the chosen ship's own engines. */
  readonly fires: readonly StageFire[];
  readonly wakeFires: readonly StageFire[];
  /** The air over the pad while the engines burn at it. */
  readonly shimmer: StageShimmer | null;
  /** How far before itself the ship's own light is seen, in world units, so that it fills its bells. */
  readonly wakeAhead: number;
  /** How much of the sky's and the foundry's light is left: the ignition gets a dark stage. */
  readonly ambient: number;
  readonly moon: StageMoon | null;
  /** The cloud over the stage, and then over play, while the ship crosses from one to the other. */
  readonly veil: StageVeil | null;
  /** Play shows through: all that is left of the stage is the chosen ship, and the veil. */
  readonly crossed: boolean;
  /** Where play's world must sit under the dive; null before the dive starts. */
  readonly landing: StageLanding | null;
  /** Where the partner's ship stands on screen in CSS pixels, for its name tag. */
  readonly partner: {
    readonly x: number;
    readonly y: number;
    /** 0 while the pads change places, 1 once the tag's ship stands under it. */
    readonly settled: number;
  };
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
/** The deck over the contour floor, and the hull's middle over the deck. */
const DECK = PEDESTAL.height * HERO;
const STANCE = 0.3 * HERO;
/** Hull heading from the bearing to the camera: each ship shows its nose, canopy and near flank. */
const THREE_QUARTER: Readonly<Record<ShipKitId, number>> = {
  scout: 0.72,
  hauler: 0.78,
};
/** Each hull's own phase for its engine flicker, so the two never move as one. */
const PHASE: Readonly<Record<ShipKitId, number>> = { scout: 0, hauler: 1.7 };

/** The two pads ride a wide carousel: the far one stands this many hull radii behind the near one. */
const PAD_GAP = { wide: 6.6, compact: 8.8 } as const;
/**
 * The pads pass each other this many hull radii to the left and the right, close enough that both
 * hulls stay in the shot. On a wide screen the whole pass swings right, away from the menu's column.
 */
const PAD_PASS = {
  wide: { left: 0.55, right: 1.8 },
  compact: { left: 1.72, right: 1.72 },
} as const;
/** How far a hull turns its nose the way its pad goes, halfway round: it leads out and swings back in. */
const PASS_TURN = 1.15;
/** The more a passing hull's rim and fill are lit, so it never crosses the shot as a black shape. */
const PASS_LIGHT = { rim: 1.5, fill: 1.8, warm: 1 } as const;
/** How far off straight behind the partner's pad stands (to the left is negative), in radians. */
const PARTNER_BEARING = { wide: -0.24, compact: -0.13 } as const;

/**
 * Where the foundry stands, off straight behind the ship: well back on a wide screen's horizon. A
 * phone's shot is too tall for its horizon, so there a small one stands just past the partner's pad,
 * its fire in the shot's top corner.
 */
const FOUNDRY_STAND = {
  wide: { bearing: 0.24, away: 21, scale: 1.5 },
  compact: { bearing: 0.135, away: 10.5, scale: 0.55 },
} as const;

/** How high the partner's ship hangs at the top of its hop, in hull radii: a phone's title is right over it. */
const HOP_HEIGHT = { wide: 0.62, compact: 0.2 } as const;

interface Rock {
  readonly mesh: StageRockKey;
  /** What its cuts and veins are drawn from. */
  readonly seed: number;
  readonly material: AsteroidMaterial;
  /** Where the rock sits in the resting shot: across the hero's window, clear of the menu, and
   *  down the viewport, as shares of each. */
  readonly sx: number;
  readonly sy: number;
  /** Shares of the whole viewport on a phone, whose menu covers the lower half. */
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
    sx: 0.1,
    sy: 0.43,
    compact: [0.08, 0.34],
    depth: 3.6,
    size: 21,
    spin: 0.21,
    axis: [0.3, 0.8, 0.5],
  },
  {
    mesh: 'rock-1',
    seed: 0xddba11,
    material: 'metal',
    sx: 0.27,
    sy: 0.1,
    compact: [0.55, 0.13],
    depth: 7.5,
    size: 30,
    spin: -0.13,
    axis: [0.9, 0.2, 0.4],
  },
  {
    mesh: 'rock-2',
    seed: 0x7f00d,
    material: 'crystal',
    sx: 0.92,
    sy: 0.42,
    compact: [0.95, 0.27],
    depth: 3,
    size: 25,
    spin: 0.12,
    axis: [0.2, 0.5, 0.9],
  },
  {
    mesh: 'rock-3',
    seed: 0xbe11a,
    material: 'rubble',
    sx: 0.8,
    sy: 0.33,
    compact: [0.66, 0.2],
    depth: 5.4,
    size: 15,
    spin: -0.24,
    axis: [0.7, 0.7, 0.1],
  },
  {
    mesh: 'rock-4',
    seed: 0x2c0de,
    material: 'crystal',
    sx: 0.4,
    sy: 0.24,
    compact: [0.42, 0.1],
    depth: 9,
    size: 26,
    spin: 0.05,
    axis: [0.5, 0.3, 0.8],
  },
];

/** Nearer than this many camera distances a resting rock is fully lit; past it the air takes it. */
const ROCK_AIR = 3;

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
/** The stretch of the flight path they stand along, as shares of it. */
const CRUISE_RUN = { from: 0.1, to: 0.92 } as const;
const CRUISE_ROCKS: readonly CruiseRock[] = (() => {
  const next = scatter(0xc4015e);
  return Array.from({ length: CRUISE_COUNT }, (_, i) => {
    const rock = ROCKS[i % ROCKS.length] as Rock;
    const size = 9 + next() ** 2 * 30;
    return {
      mesh: rock.mesh,
      material: rock.material,
      along: lerp(CRUISE_RUN.from, CRUISE_RUN.to, i / CRUISE_COUNT),
      side:
        (i % 2 === 0 ? 1 : -1) * (1.25 + size / 62 + (Math.floor(i / 2) % 3) * 1.7 + next() * 0.6),
      z: 0.1 + next() * 1.5,
      size,
      spin: (next() - 0.5) * 3,
    };
  });
})();

/**
 * The rocks that all but hit the lens: the share of the dive each goes by it at, and how far to its
 * side and over it, in hull radii.
 */
const NEAR_MISSES = [
  { passes: 0.17, side: 0.82, up: 0.34, size: 17, rock: 0 },
  { passes: 0.215, side: -0.74, up: -0.3, size: 21, rock: 3 },
  { passes: 0.26, side: 0.66, up: -0.42, size: 17, rock: 2 },
  { passes: 0.3, side: -0.95, up: 0.3, size: 24, rock: 0 },
  { passes: 0.345, side: 0.9, up: 0.1, size: 24, rock: 4 },
] as const;
/**
 * A launch that waits for the join meets them over and over: every so many shares of the dive, each
 * time a round, growing out of the distance from `lead` ahead of the lens, full size `grown` later.
 */
const MISS_AGAIN = { every: 0.22, lead: 0.4, grown: 0.16 } as const;
/** The light such a rock throws on the hull it passes. */
const NEAR_LIGHT = { gain: 26, reach: 1.1 } as const;

/** One in sight: `passes` is when, and `along` where on the flight path, in shares of each. */
interface DueMiss {
  readonly passes: number;
  readonly along: number;
  readonly side: number;
  readonly up: number;
  readonly size: number;
  readonly rock: number;
  /** How far it has tumbled, in radians. */
  readonly turned: number;
}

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

/** The foundry's fire: where each tongue stands on the grate, and how high and how fast it licks. */
const TONGUES = (() => {
  const next = scatter(0xf12e);
  return Array.from({ length: 9 }, (_, i) => ({
    angle: i * 2.4,
    off: 0.07 + 0.52 * Math.sqrt(i / 9),
    high: 2.3 - 1.25 * (i / 9) + 0.5 * next(),
    wide: 0.24 + 0.1 * next(),
    rate: 5 + 6 * next(),
    phase: next() * 6,
  }));
})();

/** Dust the hit blows out over the deck in a ring, low and fast: bearing, reach and size. */
const DUST = (() => {
  const next = scatter(0xd0f7);
  return Array.from({ length: 22 }, (_, i) => ({
    angle: ((i + next() * 0.7) / 22) * Math.PI * 2,
    throw: 2.3 + next() * 1.1,
    radius: 0.12 + next() * 0.1,
    grow: 0.3 + next() * 0.24,
    seed: next() * 6,
  }));
})();

interface Rush {
  /** Where along the flight path it hangs, and how far off to the side (world units). */
  readonly along: number;
  readonly side: number;
  readonly z: number;
  readonly length: number;
  readonly width: number;
  readonly intensity: number;
  readonly gold: boolean;
}

/** Dust hanging along the launch's path, drawn out into speed lines as the ship tears past. */
const RUSH: readonly Rush[] = (() => {
  const next = scatter(0xd1e5);
  return Array.from({ length: 170 }, (_, i) => ({
    along: 0.04 + next() * 0.96,
    // Thickest close to the ship, thinning out to the edge of the shot.
    side: (i % 2 === 0 ? 1 : -1) * (36 + next() ** 2 * 900) * STAGE_SCALE,
    z: (10 + next() ** 1.5 * 330) * STAGE_SCALE,
    length: (60 + next() ** 2 * 900) * STAGE_SCALE,
    width: (0.4 + next() ** 5 * 2.6) * STAGE_SCALE,
    intensity: 0.1 + next() ** 2.4 * 0.9,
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

interface Smoke {
  /** Seconds after the ignition it leaves the bells. */
  readonly born: number;
  readonly throat: number;
  /** How far off straight behind the ship it rolls, or off the way to the lens when it goes `past` that. */
  readonly angle: number;
  readonly past: boolean;
  /** How far it is thrown, in hull radii. */
  readonly throw: number;
  readonly radius: number;
  readonly grow: number;
  readonly seed: number;
}

/**
 * What the jets blow off the deck where they strike it: smoke that rolls out over it to both sides
 * and under the hull and spills off the pad's edge to the floor, and a few great rolls that come at
 * the lens and go by on either side of it.
 */
const SMOKE: readonly Smoke[] = (() => {
  const next = scatter(0x540ce);
  return Array.from({ length: 58 }, (_, i): Smoke => {
    const side = i % 2 === 0 ? 1 : -1;
    if (i >= 40) {
      const late = (i - 40) / 18;
      return {
        born: 0.02 + late * 0.26,
        throat: next(),
        angle: side * (0.24 + next() * 0.36),
        past: true,
        throw: 1.9 + next() * 1.2,
        radius: 0.18 + next() * 0.1,
        grow: 0.55 + next() * 0.45,
        seed: next() * 6,
      };
    }
    return {
      born: 0.01 + (i / 40) ** 1.7 * 0.46,
      throat: next(),
      angle: side * (0.62 + ((i * 0.618) % 1) * 2.1),
      past: false,
      throw: 1.1 + next() * 1.7,
      radius: 0.12 + next() * 0.06,
      grow: 0.26 + next() * 0.34,
      seed: next() * 6,
    };
  });
})();

/**
 * The lens's own answer to the flash: a few soft discs that drift across it. `sx`, `sy` and `size`
 * are shares of the viewport's height, off its middle.
 */
const LENS_DISCS = (() => {
  const next = scatter(0x1e45);
  return Array.from({ length: 26 }, (_, i) => ({
    sx: (i % 2 === 0 ? 1 : -1) * (0.1 + next() * 0.72),
    sy: -0.46 + next() * 0.9,
    size: 0.007 + next() ** 2.4 * 0.05,
    drift: [(next() - 0.5) * 0.12, -0.03 - next() * 0.1] as const,
    gain: 0.08 + next() ** 2 * 0.34,
    tint: (['ember', 'rose', 'cinder'] as const)[i % 3] as 'ember' | 'rose' | 'cinder',
  }));
})();

/** Camera framing; angles in radians. */
const CAMERA = {
  azimuth: -0.32,
  /** 20° over the floor, the canon's lowest: the horizon and its foundry stay in shot. */
  elevation: 0.35,
  /** 44° vertical field of view, the wide end of the canon's 30° to 45° stage range. */
  fov: 0.77,
  /**
   * At rest the lens never stands still: it swings round the ship and rides up and down, so the
   * ship, the partner's pad, the moon and the foundry slide past each other.
   */
  driftAzimuth: 0.12,
  driftElevation: 0.016,
  driftDolly: 0.05,
} as const;
/** Bearing from the stage toward the resting camera. */
const TOWARD_CAMERA = Math.atan2(Math.cos(CAMERA.azimuth), Math.sin(CAMERA.azimuth));

/**
 * Sparks torn off the bells: a few heavy ones that arc and bounce off the pad, and a swarm of fine
 * ones that burn out fast. Speeds are in hull radii a second.
 */
const SPARKS = (() => {
  const next = scatter(0x5a4c);
  return Array.from({ length: 360 }, (_, i) => {
    const heavy = i % 7 === 0;
    const born = i < 200 ? next() * 0.03 : next() * 0.5;
    const angle = next() * Math.PI * 2;
    // Those thrown at the camera go slowly, or they would cross its lens.
    const clear = 1 - 0.75 * Math.max(0, Math.cos(angle - TOWARD_CAMERA));
    return {
      born,
      angle,
      speed: (heavy ? 0.7 + next() * 2.6 : 1.2 + next() ** 2 * 8) * clear,
      lift: heavy ? 1.2 + next() * 3.2 : -0.6 + next() * 4.4,
      life: heavy ? 0.7 + next() * 0.8 : 0.16 + next() * 0.42,
      size: heavy ? 0.0016 + next() ** 2 * 0.0028 : 0.0007 + next() ** 2 * 0.0011,
      /** Seconds of its path a spark is drawn over: some dart, some hang as embers. */
      trail: heavy ? 0.004 + next() * 0.008 : 0.006 + next() ** 2 * 0.03,
      heat: 0.75 + next() * 0.45,
      bounce: 0.3 + next() * 0.32,
      throat: next(),
    };
  });
})();
/** The tongues of fire a jet splashes into along the deck: off its own way, and how long, in hull radii. */
const SPLASH = [
  { angle: 0.75, long: 0.7 },
  { angle: -0.75, long: 0.7 },
  { angle: 1.5, long: 0.5 },
  { angle: -1.5, long: 0.5 },
] as const;
/** The farthest off its bell a jet still beats on the deck, in hull radii. */
const STRIKES = 1.1;
/** How hard the ignition's fire lights the hull that burns it, and the partner's across the stage. */
const LAMP = { own: { strength: 78, reach: 1 }, across: { strength: 62, reach: 6 } } as const;
/** The sparks' fall, in hull radii a second squared. */
const SPARK_FALL = 7;

/** Each drifting rock's mesh, cut the way its own mineral breaks. */
export function stageRocks(): Record<StageRockKey, StageMesh> {
  return Object.fromEntries(
    ROCKS.map((rock) => [rock.mesh, stageRockMesh(rock.seed, rockMineralId(rock.material))])
  ) as Record<StageRockKey, StageMesh>;
}

const LOOKS = {
  gold: hexToRgb('#FCD34D'),
  ember: hexToRgb('#FB923C'),
  fire: hexToRgb('#F97316'),
  /** Fire at the edge of its light, and what the lens scatters of it. */
  cinder: hexToRgb('#EF3B1A'),
  /** The first fire in a cold bell. */
  coal: [1, 0.13, 0.025] as Rgb,
  rose: hexToRgb('#F9A8B4'),
  engine: hexToRgb('#99F6E4'),
  flameCore: hexToRgb('#F0FDFA'),
  ignition: hexToRgb('#CFFAFE'),
  haze: hexToRgb('#1D4ED8'),
  violet: hexToRgb('#7C3AED'),
  star: hexToRgb('#C7D2FE'),
  white: [1, 1, 1] as Rgb,
  firelight: [1, 0.5, 0.17] as Rgb,
  weld: hexToRgb('#BFDBFE'),
  /** The key while the melt flares: the same hard light, gone to orange. */
  surge: [2.1, 1.2, 0.56] as Rgb,
} as const;

/** Where the foundry's light comes from in a pad's hero space: behind the tail, on the right. */
const WARM: Vec3 = [0.955, 0.24, 0.17];
/** Where the moon's comes from: behind the nose, on the left, over the horizon. */
const MOONWARD: Vec3 = [-0.62, 0.62, 0.48];
/**
 * The way to the key at rest, in hero space: its bearing from the ship's right round to behind it,
 * its height, and how far and how slowly it sweeps the hull. The Hauler's flat flanks need it
 * farther behind than the Scout's round one to fall into shade.
 */
const KEY = {
  bearing: { scout: -0.12, hauler: 0.5 },
  height: 0.72,
  sweep: 0.42,
  every: 17,
} as const;

function keyToward(seconds: number, haulerFront: number, motion: boolean): Vec3 {
  const swing = motion ? Math.sin((seconds * 2 * Math.PI) / KEY.every) : 0;
  const { scout, hauler } = KEY.bearing;
  const bearing = lerp(scout, hauler, haulerFront) + KEY.sweep * swing;
  const flat = Math.cos(KEY.height);
  return stageward(CAMERA, [
    flat * Math.cos(bearing),
    flat * Math.sin(bearing),
    Math.sin(KEY.height),
  ]);
}

/** The foundry's fire as the key: hard, and gold where it strikes full. */
const FIRE_KEY: Rgb = [1.86, 1.44, 1.0];

/**
 * The shot's light. One hard key burns from the foundry's side and rakes the hull from behind, so
 * a good third of it falls into real shadow; there the canopy, the engine throats and the running
 * lights do the glowing, a cold skylight keeps the plating readable, and the moon draws one thin
 * cold edge down the far side. The partner's ship stands back in the air, drawn by a sky-blue lamp
 * behind it, its cockpit and its running lights, which all come up while other pilots fly.
 */
const CHOSEN: HeroMood = {
  key: 2.7,
  keyColor: FIRE_KEY,
  fill: 0.2,
  rim: 2.4,
  rimFrom: MOONWARD,
  warm: 0,
  warmFrom: WARM,
  warmRim: 1.5,
  contact: 1.7,
  mirror: 0.4,
  under: [0.16, 1.1, 0.98],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0,
};
const WAITING: HeroMood = {
  ...CHOSEN,
  key: 1.05,
  fill: 0.3,
  rim: 3.8,
  warm: 1,
  warmRim: 1.2,
  contact: 1.5,
  mirror: 0.12,
  under: [0.05, 0.24, 0.24],
  hazeShare: 0.14,
};
/** Just before the ignition: only the moon's edge, the pad ring and the foundry still find the hull. */
const DARK: HeroMood = {
  ...CHOSEN,
  key: 0.7,
  fill: 0.12,
  rim: 2.6,
  warm: 0.7,
  warmRim: 2,
  mirror: 0.12,
  under: [0.12, 0.5, 0.46],
  haze: [0.004, 0.01, 0.022],
};
const FOUNDRY: HeroMood = {
  ...CHOSEN,
  key: 1.2,
  keyColor: HERO_LIGHT.keyColor,
  fill: 2.2,
  rim: 1.4,
  rimFrom: HERO_LIGHT.rimDirection,
  warm: 2.6,
  warmFrom: HERO_LIGHT.warmDirection,
  warmRim: 0,
  contact: 1,
  mirror: 0.5,
  under: [2.2, 0.85, 0.25],
  haze: [0.1, 0.06, 0.09],
  hazeShare: 0.26,
};

function blendMood(a: HeroMood, b: HeroMood, t: number): HeroMood {
  return {
    key: lerp(a.key, b.key, t),
    keyColor: mixColor(a.keyColor, b.keyColor, t),
    fill: lerp(a.fill, b.fill, t),
    rim: lerp(a.rim, b.rim, t),
    warm: lerp(a.warm, b.warm, t),
    rimFrom: a.rimFrom,
    warmFrom: a.warmFrom,
    warmRim: lerp(a.warmRim, b.warmRim, t),
    contact: lerp(a.contact, b.contact, t),
    mirror: lerp(a.mirror, b.mirror, t),
    under: mixColor(a.under, b.under, t),
    haze: mixColor(a.haze, b.haze, t),
    hazeShare: lerp(a.hazeShare, b.hazeShare, t),
  };
}

/**
 * The launch, in seconds from Enter Universe. The lens goes in on the crew while the hull lifts and
 * swings round and the stage goes dark; the pilot shoves the throttle home, and on that frame (`cut`)
 * the shot is behind the bells, which are dark. A coal-red glow catches in the main one (`catches`) and
 * then the others, and at `hit` they go white-hot, on the very instant the launch sound's impact and
 * the score's downbeat land (`LAUNCH_SWELL_SECONDS`): that is the brightest frame, and it lights the
 * ship, both pads and the partner's hull. From there the ship leaves, smaller every frame: it wins its
 * first way off the pad over `hold`, then tears away from the camera, which turns to keep it in sight,
 * falls in behind it, and climbs into the play camera, arriving at `LAUNCH_DONE`.
 */
const LAUNCH = {
  /** The stage's lights go down over the crew, so the cut lands in the dark. */
  dark: [0.4, 0.8],
  /**
   * First the lens closes on the canopy from high above and ahead, so it looks past the panel's hood
   * to the crew's hands: there by `in`, this many hull radii off a point `aft` of the cockpit's
   * middle, `aside` of the nose and `high` over it in radians, creeping in by `creep` of the way. It
   * rides with the ship as that swings round. The cockpit sits
   * `down` the frame, the Hauler's lower so its bumper stays out of the shot. `gleam` is when a
   * highlight runs down the glass.
   */
  cockpit: {
    in: 0.34,
    distance: { scout: 0.33, hauler: 0.42 },
    aft: { wide: { scout: 0.075, hauler: 0.02 }, compact: { scout: 0.04, hauler: 0.02 } },
    compact: { scout: 1.3, hauler: 1.5 },
    down: { wide: { scout: 0.5, hauler: 0.72 }, compact: { scout: 0.5, hauler: 0.62 } },
    aside: { scout: 0.75, hauler: 0.5 },
    high: { scout: 0.66, hauler: 0.55 },
    creep: 0.1,
    gleam: [0.26, 0.74],
  },
  /** Seconds the hand takes to shove the throttle home: it gets there on the cut. */
  shove: 0.16,
  /** The cut from the crew to the dark bells. */
  cut: 0.8,
  /** When the fire catches in the main bell, and how much later in the ones beside it. */
  catches: 0.98,
  follows: 0.09,
  liftStart: 0.3,
  liftEnd: 0.84,
  hit: LAUNCH_SWELL_SECONDS,
  /** Seconds the engines take to swell to full while the ship wins its first way off the pad. */
  hold: LAUNCH_HOLD_SECONDS,
  /**
   * Seconds from the release to the play camera. Hold and dive together last a bar and a half
   * of the score, which starts on the ignition, so the ship lands and the HUD arrives on a beat.
   */
  dive: SCORE_BAR_SECONDS * 1.5 - LAUNCH_HOLD_SECONDS,
  /**
   * The ship swings round on its jets until its bells face the lens, this far off dead astern: the
   * ignition fills the shot, and the ship leaves straight away from it.
   */
  aim: { wide: 0.6, compact: 0.42 },
  /** Where the lens closes in on: this far behind the hull's middle, in hull radii. */
  tail: 0.42,
  /**
   * Its distance at the cut, as a share of the resting shot's, how near it has crept by the hit, and
   * where the blast throws it back to.
   */
  close: { cut: 0.5, hit: 0.44, thrown: 0.84 },
  /** The Hauler's bells stand wide, so its shot needs this much more room, a phone's most of all. */
  broad: { wide: 1.16, compact: 1.34 },
  /** Hull radii the ship wins over the hold, ever faster. */
  creep: 0.9,
  /** How far it rears on its fire, in radians: the bells blow down at the pad. */
  rear: 0.3,
  /** Share of its speed the ship leaves the hold with, and of the dive it takes to reach all of it. */
  away: 0.3,
  gather: 0.08,
  /** How much faster than its cruise it leaves the pad, and the share of the dive that wears off in. */
  spring: { extra: 0.75, share: 0.17 },
  /** Shares of the dive between which the camera lets the ship pass and falls in behind it. */
  whip: [0.05, 0.22],
  /** Shares of the dive between which it climbs over the ship and turns north-up. */
  rise: [0.3, 0.56],
  /** Share of the dive the camera stays close behind before it draws back to play's height. */
  pullOut: 0.4,
  /** The retro burst that stops the ship over its landing: when it lights, as a share of the dive. */
  brake: 0.86,
  /**
   * Out of the cloud the hull is small over bright rocks until it brakes. There its jets burn this
   * much harder and its bells glow this much brighter, over a pool of their light under the hull.
   */
  approach: { burn: 0.8, glow: 2.2, pool: { radius: 2.4, strength: 0.42 } },
  /** How far ahead of its camera the ship runs at full speed, in hull radii: the brake lets it catch up. */
  lead: 0.5,
  /** Seconds after the release the raw fire takes to clear to the ship's own teal jets. */
  draw: 0.6,
  /** How hard the chase shakes at full thrust, in hull radii. */
  rumble: 0.017,
  chaseElevation: 0.42,
  chaseDistance: 4.1,
} as const;
/**
 * What goes on round the pads while the pilot chooses: each comes round every so many seconds,
 * for so many, starting `from` seconds in.
 */
const IDLE = {
  steam: { every: 6.3, lasts: 1.5, from: 1.4 },
  weld: { every: 9.7, lasts: 2.6, from: 4.2 },
  /** The two that move the whole shot, eight seconds apart: the melt flares and washes the hull. */
  surge: { every: 16, lasts: 2.8, from: 3 },
  /** And the partner's ship lifts off its pad, hangs on its jets and sets down. */
  hop: { every: 16, lasts: 4.6, from: 10.6 },
  freighter: { every: 21, lasts: 13, from: 0.5 },
} as const;
interface Spell {
  readonly every: number;
  readonly lasts: number;
  readonly from: number;
}

/** 0..1: how far a recurring spell has come up, easing in and out. */
function spell(seconds: number, { every, lasts, from }: Spell, ease = 0.35): number {
  const into = seconds < from ? -1 : (seconds - from) % every;
  return into < 0 ? 0 : smooth(into / ease) * (1 - smooth((into - lasts + ease) / ease));
}

/**
 * What the crews do while they wait: each list is walked for ever, every pose held, then left in
 * one quick turn. Radians to port and, for a head, down; for a dish, up.
 */
const LOOKS_ROUND = {
  /** Down at the panels, over a shoulder, at whoever stands before the ship, and ahead again. */
  pilot: {
    every: 2.7,
    turn: 0.5,
    poses: [[0, 0.42], [0.85, 0], 'viewer', [0, 0.1], [-0.8, 0.12], 'viewer', [0.25, 0.4]],
  },
  dish: {
    every: 3.3,
    turn: 0.9,
    poses: [
      [0, 0],
      [0.55, 0.22],
      [-0.4, 0.08],
      [-0.5, 0.34],
      [0.2, 0.42],
      [0.3, -0.06],
    ],
  },
  guns: {
    every: 4.6,
    turn: 0.7,
    poses: [
      [0, 0],
      [0.17, 0],
      [-0.12, 0],
      [0.06, 0],
    ],
  },
} as const;
/** When the crew look up at whoever has just chosen their ship, in seconds from its arrival. */
const GREET = { from: 0.2, to: 1.9 } as const;
/** Where a throttle stands on the pad. */
const CRUISE_THROTTLE = 0.3;
/** The preflight check: the bells swing through their stops, one side after the other. */
const BELL_CHECK = { every: 13, lasts: 3.4, from: 6.2, swing: 0.17 } as const;

interface LookRound {
  readonly every: number;
  readonly turn: number;
  readonly poses: readonly (readonly [number, number] | 'viewer')[];
}

/** Where a round of looks has got to; `viewer` is the way to the lens. */
function lookRound(
  seconds: number,
  { every, turn, poses }: LookRound,
  viewer: readonly [number, number]
): [number, number] {
  const at = Math.max(0, seconds) / every;
  const step = Math.floor(at);
  const pose = (index: number) => {
    const chosen = poses[index % poses.length];
    return chosen === undefined || chosen === 'viewer' ? viewer : chosen;
  };
  const [from, to] = [pose(step + poses.length - 1), pose(step)];
  const t = smooth(((at - step) * every) / turn);
  return [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];
}

/** Where the ground crew is still welding on each hull, and where each vents: model space. */
const WELD: Record<ShipKitId, Vec3> = {
  scout: [-0.52, 0.52, 0.1],
  hauler: [-0.3, 0.62, 0.32],
};
const VENTS: Record<ShipKitId, readonly { at: Vec3; out: Vec3 }[]> = {
  scout: [
    { at: [-0.1, 0.2, 0], out: [0.25, 1, -0.3] },
    { at: [0.24, -0.12, 0.02], out: [0.4, -1, -0.2] },
  ],
  hauler: [
    { at: [-0.1, 0.4, 0], out: [0.4, 1, -0.3] },
    { at: [0.3, -0.5, 0.05], out: [0.6, -0.8, -0.2] },
  ],
};

/** The partner's lamp stands low before its nose, on the lens's side, and is sky blue: the crew's color. */
const CREW_LAMP = { at: [-0.75, -1.25, 0.5] as Vec3, waiting: 26, awake: 46, reach: 1.7 } as const;
/** The glow of the instruments: over the panel, before the crew, in model units. */
const PANEL_LIGHT = {
  at: { scout: [0.385, 0, 0.165], hauler: [0.03, 0, 0.17] } as Record<ShipKitId, Vec3>,
  reach: 0.19,
  gain: { scout: 24, hauler: 10 } as Record<ShipKitId, number>,
  /** Screen blue: the tub reads as a lit room round the orange suit, against the warm deck light. */
  color: [0.45, 0.65, 1],
} as const;
/** Where each cockpit's own light shows, in model units. */
const COCKPIT: Record<ShipKitId, Vec3> = {
  scout: [0.31, 0, 0.18],
  hauler: [-0.045, 0, 0.2],
};

function crewLight(awake: number, share: number): HeroLamp {
  const gain = lerp(CREW_LAMP.waiting, CREW_LAMP.awake, awake) * share;
  const [r, g, b] = CREW_LOOK.teammate.identity;
  return { at: CREW_LAMP.at, color: [r * gain, g * gain, b * gain], reach: CREW_LAMP.reach };
}

/** An arc stutters: mostly full, with quick gaps. */
function weldFlicker(seconds: number): number {
  return 0.68 + 0.32 * Math.sign(Math.sin(seconds * 47) + Math.sin(seconds * 31) + 0.6);
}

/** The welding arc as a light on the hull it works on. */
function weldLight(at: Vec3, seconds: number, share: number): HeroLamp {
  const gain = 3.4 * share * weldFlicker(seconds);
  return {
    at: [at[0], at[1], at[2] + 0.09],
    color: [LOOKS.weld[0] * gain, LOOKS.weld[1] * gain, LOOKS.weld[2] * gain],
    reach: 0.3,
  };
}

export const LAUNCH_DONE = LAUNCH.hit + LAUNCH.hold + LAUNCH.dive;
/** After it, play draws its own hull, and the stage's dust and retro jets blow out over this. */
export const LAUNCH_HANDOFF = 0.45;
/**
 * The way into play, as shares of the dive: the ship runs down into banks of cloud, which have
 * closed over the whole frame by `crossed`. There the stage goes, all at once and unseen, and the
 * cloud parts from round the ship on play's live world, on the same camera (`landing`), by `to`.
 */
const REVEAL = { from: 0.37, crossed: 0.54, to: 0.93 } as const;
/**
 * In the cloud a rock goes by the lens itself, just before the stage is dropped: when, in shares of
 * the dive, over how long, how big it is, and where it crosses to the ship's side, in the frame's
 * longer sides. `shutter` is the share of its run it smears over in one picture.
 */
const WHIPS_BY = {
  from: 0.468,
  over: 0.055,
  size: 0.12,
  aside: 0.25,
  run: 1.7,
  shutter: 0.12,
} as const;
/**
 * The landed hull gives way to play's own, on the same spot, over this many seconds, inside a flash
 * that lies over them both: its size and height in hull radii, its strength, and how long it takes to come and go.
 */
const DISSOLVE_SECONDS = 0.1;
const TOUCHDOWN = { radius: 1.6, over: 0.4, strength: 0.72, comes: 0.055, goes: 0.12 } as const;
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
  wide: { side: 1.95, lead: 1.5, swing: 1.3 },
  compact: { side: 1.15, lead: 3.4, swing: 1.8 },
  peel: 0.4,
  gone: 0.64,
} as const;
/** The rocks beside the flight path stand this much closer in on a phone. */
const CRUISE_COMPACT = 0.7;

/** The quiet pool of floor behind the hero: how far back its middle lies and how wide it is, in hull radii. */
const QUIET = { back: 2.3, radius: 2.4 } as const;

const SPIN_SECONDS = 0.8;
/** The front pad comes to rest with a thud: the dust it shakes off, and how hard the lens takes it, in hull radii. */
const THUD = { seconds: 0.85, puffs: 30, lit: [1.15, 1.48, 1.6] as Rgb, shake: 0.035 };
/** A drag turns the ship by this much a pixel; let go, it keeps turning for about this long. */
const TURN = { perPixel: 0.0085, coastSeconds: 0.12, most: 9 } as const;
/** Left alone this long, a turned ship eases back to its best side: a second after the hand lets go it is home. */
const TURN_BACK = { after: 0.2, seconds: 0.2 } as const;
/**
 * The camera's drift gives way while the ship is held, so the hand turns the ship and nothing else:
 * it is home within a second, stays `rests` seconds, and drifts off again over about `resumes`.
 */
const DRIFT_GIVES = { seconds: 0.22, rests: 3, resumes: 4 } as const;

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

function mixColor(a: Readonly<Rgb>, b: Readonly<Rgb>, t: number): Rgb {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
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
  /** World units to one unit of the ship's model as play draws it; null until play has its hull. */
  readonly hull: number | null;
}

/** Until the server places the pilot: Town Square, nose north, play's own scale. */
const DEFAULT_ARRIVAL: StageArrival = {
  x: 0,
  y: 0,
  heading: -Math.PI / 2,
  scale: 1,
  anchorX: 0.5,
  anchorY: 0.5,
  hull: null,
};

/** The ship's speed at `dive`: a spring off the pad, a steady cruise, and one hard brake to a stop. */
function speedAt(dive: number): number {
  const { extra, share } = LAUNCH.spring;
  return (
    lerp(LAUNCH.away, 1, smooth(dive / LAUNCH.gather)) *
    (1 + extra * Math.exp(-dive / share)) *
    clamp01((1 - dive) / (1 - LAUNCH.brake))
  );
}

/** Steps the flight's speed is added up over. */
const FLOWN_STEPS = 200;
const FLOWN = (() => {
  const run = new Float32Array(FLOWN_STEPS + 1);
  for (let i = 0; i < FLOWN_STEPS; i++) {
    run[i + 1] = (run[i] as number) + speedAt((i + 0.5) / FLOWN_STEPS);
  }
  const whole = run[FLOWN_STEPS] as number;
  return run.map((far) => far / whole);
})();
/** Share of the flight path flown at `dive`. */
function flown(dive: number): number {
  const at = clamp01(dive) * FLOWN_STEPS;
  const step = Math.min(FLOWN_STEPS - 1, Math.floor(at));
  return lerp(FLOWN[step] as number, FLOWN[step + 1] as number, at - step);
}

/** Shares of the flight path flown in one of the dive at the pace a launch keeps while it waits for the join. */
const WAITING_PACE = (flown(REVEAL.from + 0.01) - flown(REVEAL.from - 0.01)) / 0.02;
/**
 * The contour floor ends, so a launch that waits long flies the same stretch of it again: out to
 * this far from Town Square, where the lines have faded out over the last `fade`, in world units.
 */
const FLOOR_RUN = { reach: 1150 * STAGE_SCALE, fade: 250 * STAGE_SCALE } as const;

/**
 * Where something beside the flight path is once a waiting launch has flown `past` more of it: it
 * goes by, and from behind the lens comes round again far ahead. All in shares of the path.
 */
function streamed(along: number, past: number, from: number, to: number): number {
  const span = to - from;
  return from + ((((along - past - from) % span) + span) % span);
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

/**
 * How bright the ignition burns `since` seconds after it: a flash, then a flickering blaze that
 * climbs while the pad holds the ship, and goes with it.
 */
function fireStrength(since: number): number {
  if (since < 0) {
    return 0;
  }
  const flicker = 1 + 0.1 * Math.sin(since * 71) + 0.07 * Math.sin(since * 113 + 1);
  const held = 1 - smooth((since - LAUNCH.hold * 0.9) / 0.34);
  const climb = 0.72 + 0.5 * smooth(since / LAUNCH.hold);
  return (1.3 * Math.exp(-since / 0.1) + climb * held) * flicker;
}

/**
 * The most of the ignition the hull and the air behind it take: past this the flash would wash the
 * paint white and the sky one flat colour, so the hit's extra light stays in the bells and the deck.
 */
const LIT_MOST = 1.15;

/**
 * How high a spark thrown up from `high` at `lift` is after `t` seconds, over ground it bounces
 * off twice, keeping `bounce` of its speed.
 */
function bounced(high: number, lift: number, bounce: number, t: number): number {
  let [from, speed, left] = [high, lift, t];
  for (let hop = 0; hop < 3; hop++) {
    const lands = (speed + Math.sqrt(speed * speed + 2 * SPARK_FALL * from)) / SPARK_FALL;
    if (left < lands) {
      return from + speed * left - (SPARK_FALL / 2) * left * left;
    }
    left -= lands;
    speed = (SPARK_FALL * lands - speed) * bounce;
    from = 0;
  }
  return 0;
}

/** A strobe's light at `seconds`: a double flash on a faint ember, `phase` of its cycle in. */
function strobe(seconds: number, every: number, phase: number): number {
  const at = (seconds + phase) % every;
  return 0.12 + Math.exp(-at / 0.05) + 0.8 * (at > 0.16 ? Math.exp(-(at - 0.16) / 0.05) : 0);
}

/** The hull radii each ship spans across its three-quarter view. */
const SPAN: Readonly<Record<ShipKitId, number>> = { scout: 2.05, hauler: 2.6 };

/**
 * How wide a hull stands in its window, in the window's widths and at most in its heights: a
 * phone's is narrow, so there the ship takes all of it, and short on a small one, where the
 * partner's ship stays under the title. `index.css` lays the title's still out by the same figures.
 */
const FILL = { wide: [1.02, 1.45], compact: [0.98, 1.1] } as const;

/** Hero framing: the chosen ship fills the window the menu leaves for it. */
function heroPose(viewport: StageViewport, focus: Vec3, kit: ShipKitId): StagePose {
  const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
  const { hero } = viewport;
  const [widths, heights] = viewport.compact ? FILL.compact : FILL.wide;
  const want = Math.min(hero.width * widths, hero.height * heights);
  return {
    targetX: focus[0],
    targetY: focus[1],
    targetZ: focus[2],
    azimuth: CAMERA.azimuth,
    elevation: CAMERA.elevation,
    distance: (SPAN[kit] * HERO * focalPx) / Math.max(1, want),
    fov: CAMERA.fov,
    anchorX: (hero.x + hero.width * 0.5) / viewport.width,
    // Low in its window: the pad runs off below, the partner and the horizon rise above, on a
    // phone clear of the title too.
    anchorY: (hero.y + hero.height * (viewport.compact ? 0.77 : 0.68)) / viewport.height,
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

/** The ship's fire on its pad: where its bells are, which way they blow, and where that strikes the deck. */
interface Ignition {
  readonly bells: readonly Vec3[];
  readonly struck: readonly Vec3[];
  readonly blew: number;
}

/** Where each ship's engine throats are, in model units, how wide, and where their bells end. */
type Throats = readonly { readonly at: Vec3; readonly radius: number; readonly lip: number }[];

/** How far aft the metal round a throat reaches: its bell's lip. */
function bellLip(vertices: Float32Array, at: Vec3, radius: number): number {
  let lip = at[0];
  for (let i = 0; i < vertices.length; i += HERO_FLOATS) {
    const [x, y, z] = [vertices[i], vertices[i + 1], vertices[i + 2]] as [number, number, number];
    if (x < lip && Math.hypot(y - at[1], z - at[2]) < radius * 2) {
      lip = x;
    }
  }
  return lip;
}

function throats(models: Readonly<Record<ShipKitId, HangarModel>>): Record<ShipKitId, Throats> {
  const of = (kit: ShipKitId) =>
    models[kit].parts.flatMap(({ glows, vertices }) =>
      glows.map(({ at, radius }) => ({ at, radius, lip: bellLip(vertices, at, radius) }))
    );
  return { scout: of('scout'), hauler: of('hauler') };
}

/** The title's menu stage: selection, turning, launch and the camera, on the caller's clock. */
export class TitleStageScene {
  private selected: ShipKitId;
  /** Carousel turn, half a circle a swap, animated in seconds: 0 puts the Scout at the front. */
  private spinFrom: number;
  private spinTo: number;
  private spinAt = -Infinity;
  /** Play has taken the pilot's hull over. */
  private handedAt: number | null = null;
  private launchAt: number | null = null;
  /** The drift's clock at the launch: the shot the player saw stays put while the launch flies. */
  private launchDrift: number | null = null;
  private motion: boolean;
  private lastTime: number | null = null;
  /** The player's turn of the chosen ship and its speed (radians a second). */
  private yaw = 0;
  private yawSpeed = 0;
  /** The turn the player had given the ship now on its way to the back. */
  private leavingYaw = 0;
  /** Other pilots are flying right now: the partner's pad is lit and its ship is awake. */
  private crew = false;
  private crewLit = 0;
  private held = false;
  /** Seconds since the player last turned the ship. */
  private untouched = Number.POSITIVE_INFINITY;
  /** How much of the camera's resting drift is on. */
  private drifting = 1;
  /** Floor-light rows the frame's ink carries; rebuilt every frame. */
  private readonly lights = new Float32Array(FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW);
  private arrival: StageArrival = DEFAULT_ARRIVAL;
  /** The arrival heading the ship turns toward, eased so a late spawn never snaps it. */
  private arrivalHeading = DEFAULT_ARRIVAL.heading;
  private path: DivePath | null = null;
  private lastHeading: number | null = null;
  /** How long the launch has waited in flight for the join, in seconds, and how much more of its path it has flown meanwhile. */
  private waited = 0;
  private further = 0;
  private bank = 0;
  /** Where the bells were as the pad let go, and which way they blew: the smoke stays there. */
  private ignition: Ignition | null = null;
  private readonly projected: Projected = { x: 0, y: 0, depth: 0 };
  private throats: Record<ShipKitId, Throats>;

  constructor(kit: ShipKitId, models: Readonly<Record<ShipKitId, HangarModel>>, motion: boolean) {
    this.throats = throats(models);
    this.selected = kit;
    this.motion = motion;
    this.spinTo = kit === 'scout' ? 0 : Math.PI;
    this.spinFrom = this.spinTo;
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
    // The ship that was turned by hand keeps its turn, and loses it as it goes.
    this.leavingYaw = this.motion ? this.yaw : 0;
    this.yaw = 0;
    this.yawSpeed = 0;
  }

  /** Take hold of the chosen ship, or let it coast. */
  hold(held: boolean): void {
    this.held = held;
    this.untouched = 0;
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
    this.leavingYaw = 0;
    this.yaw = 0;
    this.yawSpeed = 0;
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

  /**
   * Hold a launch in flight at `at` seconds in until play knows where the pilot is. The ship flies
   * on at its cruise and takes the rest of its path along, so the launch only gets longer.
   */
  holdLaunch(seconds: number, at: number): void {
    const over = this.launchAt === null ? 0 : seconds - this.launchAt - at;
    if (over <= 0) {
      return;
    }
    this.launchAt = seconds - at;
    const { path } = this;
    if (path) {
      const further = (over / LAUNCH.dive) * WAITING_PACE;
      const { tx, ty } = pathAt(path, flown(REVEAL.from));
      const on = ([x, y]: readonly [number, number]) =>
        [x + tx * further, y + ty * further] as const;
      this.path = {
        from: [...on([path.from[0], path.from[1]]), path.from[2]],
        control: on(path.control),
        to: on(path.to),
      };
      this.waited += over;
      this.further += further;
    }
  }

  /** Where play puts the pilot; the launch lands there. */
  arrive(arrival: StageArrival): void {
    this.arrival = arrival;
  }

  /** Play draws the pilot's hull from here on: the stage's own dissolves into it where they stand. */
  handOver(seconds: number): void {
    this.handedAt = seconds;
  }

  /** A failed join puts the ship back on its pad. */
  resetLaunch(): void {
    this.handedAt = null;
    this.launchAt = null;
    this.launchDrift = null;
    this.path = null;
    this.waited = 0;
    this.further = 0;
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
    // Coming and going the two keep close to the front, so the shot is never without a hull.
    const back = 2 * middle * ((1 - Math.cos(angle)) / 2) ** 2.7;
    const across = Math.sin(angle);
    const pass = compact ? PAD_PASS.compact : PAD_PASS.wide;
    const side = -(across ** 3) * (across > 0 ? pass.left : pass.right) * HERO;
    const [c, n] = [Math.cos(bearing), Math.sin(bearing)];
    return [c * back - n * side, n * back + c * side];
  }

  /** The chosen hull on its pad: standing, then lifting and turning its bells to the lens. */
  private padPose(
    kit: ShipKitId,
    pad: readonly [number, number],
    heading: number,
    flight: number | null,
    aim: number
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
    // Round by its own near side, never by the far one: the turn shows the flank, then the bells.
    const side = Math.sign(THREE_QUARTER[kit]);
    const aimed = TOWARD_CAMERA + (Math.PI - aim) * side;
    const from = aimed - wrapAngle(aimed - heading);
    const strain = clamp01((flight - LAUNCH.hit) / LAUNCH.hold);
    const creep = LAUNCH.creep * HERO * strain ** 1.8;
    const shiver = spool * spool * (1 + 1.4 * smooth(strain * 4));
    const reared = smooth((flight - LAUNCH.hit) / 0.22);
    return {
      ...pose,
      x: pose.x + Math.cos(aimed) * creep,
      y: pose.y + Math.sin(aimed) * creep,
      // A dip as the engines take the weight, then the lift.
      z:
        pose.z +
        HERO *
          (-0.03 * Math.sin(Math.PI * clamp01(flight / 0.3)) + 0.42 * lift + 0.22 * strain ** 1.4),
      heading: lerp(from, aimed, lift),
      // It leans into the swing, then crouches nose down until the fire rears it up.
      roll: 0.2 * side * Math.sin(Math.PI * lift) + 0.012 * shiver * Math.sin(flight * 47),
      pitch: -0.06 * lift + (LAUNCH.rear + 0.06) * reared + 0.007 * shiver * Math.sin(flight * 39),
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
    if (launch === null) {
      const still = this.held || this.untouched < DRIFT_GIVES.rests;
      this.drifting = lerp(
        still ? 0 : 1,
        this.drifting,
        Math.exp(-dt / (still ? DRIFT_GIVES.seconds : DRIFT_GIVES.resumes))
      );
    }
    // Once it has handed over, the hull it dissolves off turns and sails with play's own.
    this.arrivalHeading = lerpAngle(
      this.arrivalHeading,
      this.arrival.heading,
      this.handedAt === null ? 1 - Math.exp(-dt * 6) : 1
    );

    const carousel = this.carousel(seconds);
    const arrived = launch === null ? this.sinceArrived(seconds) : null;
    const flare =
      arrived === null ? 0 : Math.exp(-arrived / 0.45) * (1 - Math.exp(-arrived / 0.05));
    const spool = flight === null ? (launch === null ? 0 : 1) : clamp01(flight / LAUNCH.hit);
    const dark =
      flight === null ? 0 : smooth((flight - LAUNCH.dark[0]) / (LAUNCH.dark[1] - LAUNCH.dark[0]));
    const since = flight === null ? -1 : flight - LAUNCH.hit;
    const loose = since - LAUNCH.hold;
    const dive = clamp01(loose / LAUNCH.dive);
    // The engines swell to full while the pad still holds the ship, then the light goes with it.
    const swell =
      since < 0 ? 0 : smooth(since / LAUNCH.hold) * (1 - smooth(Math.max(0, loose) / 0.4));
    const diveEase = easeInOutCubic(dive);
    const crossed = dive >= REVEAL.crossed;
    /** The run in over play's rocks, from the closed cloud to the brakes. */
    const approach =
      smooth((dive - REVEAL.crossed + 0.06) / 0.06) * (1 - smooth((dive - LAUNCH.brake) / 0.06));
    const braking = clamp01(
      (since - LAUNCH.hold - LAUNCH.dive * LAUNCH.brake) /
        (LAUNCH.dive * (1 - LAUNCH.brake) + LAUNCH_HANDOFF)
    );
    /** How far the fire has caught, in the dark before the hit: in the main bell, and then in the rest. */
    const catching = (late: number) =>
      flight === null || since >= 0
        ? 0
        : clamp01((flight - LAUNCH.catches - late) / (LAUNCH.hit - LAUNCH.catches - late)) ** 1.5;
    const caught = catching(0);
    const burst = since < 0 ? 0 : Math.exp(-since / 0.09);
    const blaze = fireStrength(since);
    // The stage goes black for the ignition and comes back as the ship clears the pad.
    const hush = dark * (1 - smooth((loose - 0.08) / 0.4));
    const ambient = 1 - 0.78 * hush;
    // The engines light rich and gold, and clear to their own teal as the thrust comes up.
    const raw = since < 0 ? 0 : 1 - smooth((loose - 0.3) / LAUNCH.draw);
    const release = loose < 0 ? 0 : Math.exp(-loose / 0.1);

    const quiet = motion ? 1 - dark : 0;
    const surge = quiet * spell(seconds, IDLE.surge, 0.8) * (0.9 + 0.1 * Math.sin(seconds * 13));
    const hop = quiet * spell(seconds, IDLE.hop, 1.3);
    const hopHeight = viewport.compact ? HOP_HEIGHT.compact : HOP_HEIGHT.wide;

    const heroes: StageHero[] = [];
    const streaks: StageStreak[] = [];
    const wake: StageStreak[] = [];
    const fires: StageFire[] = [];
    const wakeFires: StageFire[] = [];
    const bed: StageStreak[] = [];
    const bedFires: StageFire[] = [];
    const left =
      this.handedAt === null ? 1 : 1 - smooth((seconds - this.handedAt) / DISSOLVE_SECONDS);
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
    const passing: StageRock[] = [];
    let shipAt: Vec3 = [0, 0, 0];
    let cockpitAt: Vec3 = [0, 0, 0];
    let shipHeading = 0;
    const home = this.padAt(this.selected, this.spinTo, viewport.compact);
    const focus: Vec3 = [home[0], home[1], DECK + 0.34 * HERO];

    // Until the pads have half changed places, the ship that was at the front still leads the shot.
    const leader: ShipKitId = Math.cos(carousel) >= 0 ? 'scout' : 'hauler';
    for (const kit of [leader, leader === 'scout' ? 'hauler' : 'scout'] as const) {
      const chosen = kit === this.selected;
      // All a ship's place on the stage decides goes by where its pad stands, 1 at the front and 0 at
      // the back, so a pick changes nothing at a stroke: its light, its livery and the way it faces.
      const round = carousel + (kit === 'scout' ? 0 : Math.PI);
      const front = (1 + Math.cos(round)) / 2;
      const lit = smooth(1.24 * front);
      const identity = mixColor(CREW_LOOK.teammate.identity, CREW_LOOK.local.identity, front);
      /** A partner's ship with pilots flying: awake on its pad, though never as bright as the pilot's. */
      const awake = this.crewLit * (1 - front);
      /** Only the ship at the back hops; brought to the front, it comes down on the way. */
      const aloft = hop * (1 - front);
      const pad = this.padAt(kit, carousel, viewport.compact);
      const place: StagePlace = {
        x: pad[0],
        y: pad[1],
        z: DECK,
        scale: HERO,
        azimuth: CAMERA.azimuth,
      };
      const turned =
        TOWARD_CAMERA +
        THREE_QUARTER[kit] +
        PASS_TURN * Math.sin(round) +
        (chosen ? this.yaw : this.leavingYaw * front);
      let pose = this.padPose(
        kit,
        pad,
        turned,
        chosen ? flight : null,
        viewport.compact ? LAUNCH.aim.compact : LAUNCH.aim.wide
      );
      const flicker = motion
        ? 0.05 * Math.sin(seconds * 23 + PHASE[kit]) * Math.sin(seconds * 7.3)
        : 0;
      let glow = (0.35 + 0.5 * Math.max(lit, awake)) * (1 + flicker) + (chosen ? flare * 1.4 : 0);
      let burn = 0;
      if (motion && launch === null) {
        // At rest the pilot's engines breathe, and the partner runs theirs up now and then.
        glow *= 1 + 0.16 * Math.sin(seconds * 1.7);
      }
      if (aloft > 0 && loose < 0) {
        // The jets take the weight, the ship hangs swaying off its pad, and comes down again.
        glow *= 1 + 1.8 * aloft;
        burn = 0.42 * Math.min(1, aloft * 1.6);
        pose = {
          ...pose,
          z: pose.z + HERO * aloft * (hopHeight + 0.05 * Math.sin(seconds * 2.3)),
          roll: 0.07 * aloft * Math.sin(seconds * 1.9),
          pitch: 0.1 * aloft,
          heading: pose.heading + 0.22 * aloft,
        };
      }
      if (chosen && flight !== null) {
        glow = lerp(glow, 0, dark) + 1.7 * caught * (1 + 0.16 * Math.sin(flight * 97));
        if (since >= 0) {
          pose = loose >= 0 ? this.flyingPose(pose, dive, dt) : pose;
          const full = 0.75 + 0.75 * smooth(since / LAUNCH.hold);
          burn = lerp(0.35, full + 0.9 * release, 1 - diveEase) + LAUNCH.approach.burn * approach;
          glow =
            lerp(0.9, 2.2 + 1.4 * swell + 4 * burst, 1 - diveEase) +
            LAUNCH.approach.glow * approach;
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
        const dip = Math.exp(-arrived / 0.2) * Math.sin(Math.min(1, arrived / 0.34) * Math.PI);
        pose = {
          ...pose,
          z: pose.z - 0.16 * HERO * dip,
          pitch: pose.pitch - 0.09 * dip,
        };
      }
      const ship = heroModel(place, pose);
      if (chosen && since >= 0 && loose < 0) {
        const [nose, stern] = [toStage(place, ship, [1, 0, 0]), toStage(place, ship, [-1, 0, 0])];
        const bells = this.throats[kit].map((throat) => toStage(place, ship, throat.at));
        const aft = [0, 1, 2].map(
          (k) => ((stern[k] as number) - (nose[k] as number)) / (2 * pose.scale)
        ) as unknown as Vec3;
        this.ignition = {
          bells,
          struck: bells.map(([x, y, z]): Vec3 => {
            const far = Math.min(STRIKES * HERO, (z - DECK) / Math.max(0.05, -aft[2]));
            return [x + aft[0] * far, y + aft[1] * far, DECK];
          }),
          blew: Math.atan2(aft[1], aft[0]),
        };
      }
      // Swung away from the front, a ship falls back into silhouette and air.
      const away = chosen ? 0 : smooth((dive - 0.02) / 0.12);
      const standing = blendMood(WAITING, CHOSEN, Math.max(lit, awake * 0.42, away * 0.7));
      const crossing = Math.sin(carousel) ** 2;
      const idle: HeroMood = {
        ...standing,
        rim: standing.rim * (1 + PASS_LIGHT.rim * crossing),
        fill: standing.fill * (1 + PASS_LIGHT.fill * crossing),
        warm: standing.warm + PASS_LIGHT.warm * crossing,
      };
      const lights = blendMood(
        idle,
        DARK,
        chosen ? dark * (1 - smooth((loose - 0.04) / 0.36)) : dark * (1 - away)
      );
      const phase = seconds + PHASE[kit] * 3;
      // Model space counts its turns the other way round from the stage: to port is less heading.
      const viewer = wrapAngle(pose.heading - TOWARD_CAMERA);
      const dish = lookRound(phase, LOOKS_ROUND.dish, [0, 0]);
      const check = BELL_CHECK.swing * quiet * spell(phase, BELL_CHECK, 0.5);
      // On the brakes the bells hunt for balance; at the ignition they shiver.
      const hunt = chosen && since >= 0 && loose < 0 ? 0.035 * Math.sin(seconds * 43) : 0;
      const moves: HullMoves = {
        dish: [dish[0] * quiet, dish[1] * quiet],
        bells: [check * Math.sin(phase * 3.7) + hunt, check * Math.sin(phase * 3.7 + 2.1) - hunt],
        guns: quiet * lookRound(phase, LOOKS_ROUND.guns, [0, 0])[0],
        winch: 0.05 * quiet * Math.sin(phase * 1.3),
        crew: SEATS[kit].map(({ side }, index) =>
          this.pilotPose(
            phase,
            [side * Math.max(-1.1, Math.min(1.1, viewer)), -0.2],
            index * 0.07,
            {
              quiet,
              arrived: chosen ? arrived : null,
              flight: chosen ? flight : null,
            }
          )
        ),
      };
      const glint = 1 + (chosen ? flare * 1.6 : 0);
      const weld =
        chosen && motion && arrived === null ? spell(seconds, IDLE.weld) * (1 - dark) : 0;
      const miss =
        chosen && loose >= 0 && !crossed
          ? this.nearMisses(dive, [pose.x, pose.y, pose.z], viewport.compact ? CRUISE_COMPACT : 1, {
              rocks: passing,
              streaks,
              fires,
            })
          : null;
      const lamp: HeroLamp =
        miss && miss.close > blaze
          ? {
              at: toHero(place, ...miss.at),
              reach: NEAR_LIGHT.reach,
              color: miss.color.map((c) => c * NEAR_LIGHT.gain * miss.close) as Rgb,
            }
          : blaze > 0.01
            ? this.fireLight(place, chosen ? LAMP.own : LAMP.across, blaze, since)
            : chosen && caught > 0
              ? this.coalLight(place, ship, caught)
              : chosen && flight !== null && flight < LAUNCH.cut
                ? this.panelLight(place, ship, smooth(flight / 0.3))
                : weld > 0
                  ? weldLight(WELD[kit], seconds, weld)
                  : chosen
                    ? LAMP_OUT
                    : crewLight(awake, (1 - lit) * (1 - 0.7 * dark) * (1 - away));
      // Nearing play, the key comes up to the brightness play lights its hulls at.
      const worn = chosen ? smooth((dive - 0.5) / 0.42) : 0;
      const mood: HeroMood = {
        ...lights,
        mirror: lights.mirror * glint,
        // Fire on the deck throws its color up at the belly; the dive settles on play's light.
        under: chosen
          ? ([0, 1, 2].map(
              (c) =>
                (lights.under[c] as number) * (1 + flare) * (1 - 0.9 * diveEase) +
                (LOOKS.firelight[c] as number) * 1.5 * blaze
            ) as unknown as Rgb)
          : lights.under,
        fill: lerp(lerp(lights.fill, 0.9, diveEase), 2.3, worn),
        key: lerp(lights.key * (1 + 0.45 * surge), 3.5, worn),
        keyColor: mixColor(lights.keyColor, LOOKS.surge, surge),
        warmRim: lights.warmRim * (1 + 1.2 * surge),
        hazeShare: lights.hazeShare * (1 - worn),
        burning: chosen && flight !== null ? (since < 0 ? dark : raw) : 0,
        cabin: this.cabinLight(phase, chosen ? flight : null),
      };
      const stowed =
        0.24 *
        (chosen
          ? smooth(((flight ?? 0) - LAUNCH.hit + 0.3) / 0.5)
          : smooth((dive - WINGMAN.delay - 0.04) / 0.1));
      const ringOut = chosen && arrived !== null ? Math.exp(-arrived / 0.4) : 0;
      const shocked = chosen && since >= 0 && since < 0.4;
      const deckMood = blendMood(
        blendMood(WAITING, CHOSEN, Math.max(lit, awake * 0.4)),
        DARK,
        dark
      );
      const hero: StageHero = {
        kit,
        place,
        ship,
        stowed,
        moves,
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
        identity,
        glow,
        mood,
        padMood: {
          ...deckMood,
          // Dimmer than what stands on it, so the ship is what the eye finds, but bright enough
          // to carry its shadow; the fire only grazes it.
          key: lerp(0.3, 1.2, Math.max(lit, awake * 0.4)) * (1 - 0.8 * dark),
          warm: deckMood.warm * 0.25,
          warmRim: deckMood.warmRim * 0.3,
          rim: deckMood.rim * lerp(0.3, 1, lit),
          under: [0, 0, 0],
        },
        lamp,
        shadow: chosen && blaze > 0.3 ? 'lamp' : 'key',
        deck: {
          spacing: gridMetres(kit).spacing,
          wear: 1,
          // The hit throws a ring out over the deck, as a swapped-in ship's touchdown does.
          ringRadius: shocked
            ? 0.25 + 1.9 * easeOut(since / 0.4, 2)
            : arrived === null
              ? 1.05
              : 0.2 + 1.7 * easeOut(arrived / 0.7, 3),
          ringStrength: shocked
            ? 3.2 * (1 - since / 0.4)
            : (ringOut + Math.max(lit, awake * 0.8) * (0.5 + 0.7 * spool)) *
              (chosen && since >= 0 ? 0.25 : 1),
        },
        shown: chosen ? left > 0 : dive < WINGMAN.gone,
        opacity: chosen ? left : 1,
        leads: kit === leader,
        lifted: aloft > 0,
      };
      heroes.push(hero);

      for (const [index, throat] of this.throats[kit].entries()) {
        const nozzle = toStage(place, ship, throat.at);
        const tail = toStage(place, ship, [throat.at[0] - 1, throat.at[1], throat.at[2]]);
        const width = throat.radius * pose.scale;
        const light = chosen ? wake : streaks;
        if (!hero.shown) {
          break;
        }
        const reach = pose.scale;
        const behind = (length: number): [number, number, number] => [
          nozzle[0] + ((tail[0] - nozzle[0]) / reach) * length,
          nozzle[1] + ((tail[1] - nozzle[1]) / reach) * length,
          nozzle[2] + ((tail[2] - nozzle[2]) / reach) * length,
        ];
        // At idle only the throat glows, a small hot core in the bell. It goes out for the ignition,
        // and the fire that catches there is coal red until the hit.
        const main = this.throats[kit].every(({ radius }) => radius <= throat.radius);
        const charge = chosen ? catching(main ? 0 : LAUNCH.follows) : 0;
        const core = behind(0.03 * pose.scale);
        const lip = (throat.at[0] - throat.lip) * pose.scale;
        light.push({
          a: core,
          b: core,
          radius: width * (0.95 + (chosen ? 0.4 * swell + 0.9 * charge : 0)),
          color: chosen
            ? mixColor(
                mixColor(LOOKS.engine, LOOKS.gold, raw),
                LOOKS.coal,
                since < 0 && dark > 0.5 ? 1 : 0
              )
            : LOOKS.engine,
          intensity: chosen && since < 0 ? lerp(0.34 * glow, 1.1 * charge, dark) : 0.34 * glow,
        });
        if (charge > 0) {
          // The red it throws on its own smoke, out of the bell.
          const mouth = behind(lip);
          light.push({
            a: mouth,
            b: mouth,
            radius: width * (2.2 + 2.4 * charge),
            color: LOOKS.coal,
            intensity: 0.3 * charge ** 1.5,
          });
        }
        if (burn > 0) {
          const long = chosen
            ? lerp(0.4 + 0.95 * burn, 1.7 + 0.6 * swell + 0.9 * release, raw)
            : 0.4 + 0.75 * burn;
          (chosen ? wakeFires : fires).push({
            kind: 'plume',
            a: behind(lip),
            b: behind(lip + pose.scale * long * (1 + 0.05 * Math.sin(seconds * 67 + index))),
            radius: width * (chosen ? lerp(4.4, 2.7, raw) : 2.1),
            heat:
              Math.min(1.35, 0.45 + 0.8 * burn) * (chosen ? lerp(1, 1.1 + 0.4 * burst, raw) : 1),
            seed: PHASE[kit] + index * 0.37,
            time: seconds,
            raw: chosen ? raw : 0,
          });
        }
        if (chosen && blaze > 0.02) {
          // The hit itself: every bell full of light, and gold air round it. Only the flash is white.
          const mouth = behind(lip);
          light.push(
            {
              a: mouth,
              b: mouth,
              radius: width * (3.4 + 1.2 * burst + 0.8 * swell),
              color: LOOKS.cinder,
              intensity: 0.4 * Math.min(1.5, blaze) + 0.35 * burst,
            },
            {
              a: mouth,
              b: mouth,
              radius: width * (1.1 + 1.5 * burst + 0.2 * swell),
              color: mixColor(LOOKS.gold, LOOKS.white, burst),
              intensity: 0.35 * Math.min(1.2, blaze) + 1.1 * burst,
            }
          );
        }
      }
      if (chosen && blaze > 0.02) {
        this.fireHalo(place, ship, blaze, burst, backdrop, streaks);
        floorLight(pose.x, pose.y, 3.4 * HERO, 1.3 * Math.min(1.3, blaze), LOOKS.firelight);
      }
      if (chosen && motion && dark < 1) {
        this.idle(hero, seconds, 1 - dark, weld, { fires, streaks });
      }
      if (chosen && approach > 0) {
        const { radius, strength } = LAUNCH.approach.pool;
        const under = toStage(place, ship, [0, 0, -0.1]);
        bed.push({
          a: under,
          b: under,
          radius: radius * pose.scale,
          color: LOOKS.engine,
          intensity: strength * approach,
        });
      }
      if (chosen && braking > 0) {
        const settled = loose - LAUNCH.dive;
        this.brake(place, ship, pose.scale, { braking, settled, seconds }, { bed, bedFires, wake });
      }
      if (chosen && since > 0 && dive < 0.4) {
        this.blast(pad, since, { decals, fires, streaks });
      }
      if (!chosen && hero.shown) {
        const seat = toStage(place, ship, COCKPIT[kit]);
        streaks.push({
          a: seat,
          b: seat,
          radius: 0.15 * pose.scale,
          color: LOOKS.engine,
          intensity: (0.3 + 0.55 * awake) * (1 - lit),
        });
      }
      for (const beacon of BEACONS[kit]) {
        const at = toStage(place, ship, beacon.at);
        const flash = beacon.every > 0 && motion ? strobe(seconds, beacon.every, PHASE[kit]) : 0.75;
        if (!hero.shown) {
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
        shipHeading = pose.heading;
        cockpitAt = toStage(place, ship, COCKPIT[kit]);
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
          color: identity,
          intensity: (0.3 * ringGain + 0.25 * spool * lit) * ambient ** 1.5,
        },
        {
          x: pad[0],
          y: pad[1],
          z: 0.5,
          ring: 0,
          width: 3 * HERO,
          color: identity,
          intensity: 0.1 * ringGain * ambient,
        }
      );
      if (chosen && burst > 0.01) {
        decals.push({
          x: pad[0],
          y: pad[1],
          z: 0.6,
          ring: HERO * (PEDESTAL.radius + since * 15),
          width: HERO * 0.2,
          color: LOOKS.ember,
          intensity: 0.8 * Math.exp(-since / 0.16),
        });
      }
      if (chosen && release > 0.01) {
        decals.push({
          x: pad[0],
          y: pad[1],
          z: 0.6,
          ring: HERO * (1.2 + loose * 16),
          width: HERO * 0.16,
          color: LOOKS.ember,
          intensity: 0.55 * release,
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
        this.setDown(pad, arrived, fires);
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
      { seconds, drift, ambient, surge },
      { backdrop, streaks, decals, fires, floorLight }
    );
    const rocks = this.driftingRocks(viewport, rest, drift);
    if (motion && dark < 1) {
      freighter(rest, viewport.compact, seconds, 1 - dark, streaks);
    }
    if (loose >= 0 && !crossed) {
      this.rushPast(dive, streaks, backdrop);
      rocks.push(...passing);
      rocks.push(...this.cruiseRocks(dive, viewport.compact ? CRUISE_COMPACT : 1));
      const { path: course, arrival } = this;
      if (course) {
        const square: readonly [number, number] = [
          course.to[0] - arrival.x,
          course.to[1] - arrival.y,
        ];
        this.homeFire(dive, seconds, square, { decals, streaks, floorLight });
      }
    }

    // The lens leans in while the pads change places, and back out as they settle.
    const swapping = Math.sin(Math.PI * clamp01((seconds - this.spinAt) / SPIN_SECONDS));
    let pose = this.cameraPose(
      viewport,
      { ...rest, distance: rest.distance * (1 - 0.05 * swapping) },
      { shipAt, cockpitAt, heading: shipHeading },
      flight,
      dive
    );
    if (arrived !== null) {
      pose = {
        ...pose,
        targetZ:
          pose.targetZ + THUD.shake * HERO * Math.exp(-arrived / 0.09) * Math.sin(arrived * 62),
      };
    }
    const view = stageView(pose, viewport.width, viewport.height);
    const inShot = (fire: StageFire) => (fire.kind === 'puff' ? fire : shortened(view, fire));
    const path = this.path;
    // The floor is placed under the dive so the path ends over the spawn point play reports.
    const past = this.floorPast();
    const floorX = path ? path.to[0] - this.arrival.x - past.x : 0;
    const floorY = path ? path.to[1] - this.arrival.y - past.y : 0;
    const spread = Math.max(0, loose) + this.waited;
    const [onX, onY] = this.flownOn();
    let landing: StageLanding | null = null;
    if (path && since >= 0) {
      const at = projectPoint(view, path.to[0], path.to[1], 0, this.projected);
      if (at.depth > 1) {
        landing = { x: at.x, y: at.y, scale: view.focalPx / at.depth };
      }
    }
    const veil = path ? this.veil(view, path, shipAt, dive) : null;
    if (since >= 0 && loose < 0.25) {
      this.lensDiscs(viewport, pose, since, loose, streaks);
    }
    const shimmer = this.shimmer(view, viewport, home, since, seconds);
    const behind = [
      home[0] - Math.cos(TOWARD_CAMERA) * QUIET.back * HERO,
      home[1] - Math.sin(TOWARD_CAMERA) * QUIET.back * HERO,
    ] as const;
    const moon = moonDisc(viewport, rest, view, this.projected);
    const far = this.padAt(other, carousel, viewport.compact);
    const tag = projectPoint(
      view,
      far[0],
      far[1],
      DECK + HERO * (0.7 + hopHeight * hop),
      this.projected
    );

    return {
      view,
      light: keyFrame(
        view,
        keyToward(seconds, (1 - Math.cos(carousel)) / 2, motion),
        1 - smooth(dive / 0.6)
      ),
      heroes,
      foundry,
      rocks,
      ink: {
        focusX: lerp(focus[0] + onX, shipAt[0], diveEase),
        focusY: lerp(focus[1] + onY, shipAt[1], diveEase),
        fadeRadius: lerp(520, 2100, diveEase) * STAGE_SCALE,
        ringX: home[0],
        ringY: home[1],
        ringRadius: spread * 1300 * STAGE_SCALE,
        ringWidth: 70 * STAGE_SCALE,
        ringStrength: loose > 0 ? 1.4 * Math.exp(-spread * 2.2) : 0,
        shadeX: behind[0],
        shadeY: behind[1],
        shadeRadius: Math.max(1, QUIET.radius * HERO * (1 - smooth(dive / 0.12))),
        alpha: (1 - 0.75 * hush) * past.shown,
        lights: this.lights,
        lightCount,
      },
      floor: { x: floorX, y: floorY },
      grids,
      decals,
      streaks,
      backdrop,
      wake,
      bed,
      bedFires: bedFires.map(inShot),
      fires: fires.map(inShot),
      wakeFires: wakeFires.map(inShot),
      shimmer,
      wakeAhead: flight !== null && flight >= LAUNCH.cut ? 0.24 * this.hullReach(dive) : 0,
      ambient,
      moon,
      veil,
      launched: launch,
      crossed,
      landing,
      partner: {
        x: tag.x,
        y: tag.y,
        settled: smooth((seconds - this.spinAt - SPIN_SECONDS) / 0.25),
      },
    };
  }

  /** The foundry on the horizon with its fire, the haze and stars behind it, and the dust. */
  private setPieces(
    viewport: StageViewport,
    rest: StagePose,
    {
      seconds,
      drift,
      ambient,
      surge,
    }: { seconds: number; drift: number; ambient: number; surge: number },
    out: {
      backdrop: StageStreak[];
      streaks: StageStreak[];
      decals: StageDecal[];
      fires: StageFire[];
      floorLight: (x: number, y: number, reach: number, gain: number, color: Readonly<Rgb>) => void;
    }
  ): StageLandmark {
    const { compact, width, height } = viewport;
    const motion = this.motion;
    const stand = compact ? FOUNDRY_STAND.compact : FOUNDRY_STAND.wide;
    const bearing = TOWARD_CAMERA + Math.PI + stand.bearing;
    const away = stand.away * HERO;
    const place: StagePlace = {
      x: rest.targetX + Math.cos(bearing) * away,
      y: rest.targetY + Math.sin(bearing) * away,
      z: 0,
      scale: HERO * stand.scale,
      azimuth: CAMERA.azimuth,
    };
    const flame =
      ambient *
      (1 + 1.1 * surge) *
      (motion
        ? 1 +
          0.07 * Math.sin(seconds * 9.1) * Math.sin(seconds * 3.7) +
          0.04 * Math.sin(seconds * 17)
        : 1);
    const size = place.scale;
    const melt: [number, number, number] = [place.x, place.y, FOUNDRY_MELT.height * size];
    out.floorLight(
      place.x,
      place.y,
      (9 + 7 * surge) * HERO,
      (0.8 + 0.9 * surge) * ambient,
      LOOKS.ember
    );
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
    out.backdrop.push({
      a: [melt[0], melt[1], melt[2] * 2.4],
      b: [melt[0], melt[1], melt[2] * 2.4],
      radius: 2.6 * size,
      color: LOOKS.fire,
      intensity: 0.2 * flame,
    });
    out.streaks.push({
      a: [melt[0], melt[1], melt[2] * 1.5],
      b: [melt[0], melt[1], melt[2] * (2.4 + 2 * surge)],
      radius: (0.6 + 0.2 * surge) * size,
      color: LOOKS.fire,
      intensity: 0.34 * flame,
    });
    // Tongues of fire off the grate, each licking up its own height.
    for (const tongue of TONGUES) {
      const lick = motion ? 0.5 + 0.5 * Math.sin(seconds * tongue.rate + tongue.phase) : 0.5;
      const [x, y] = [
        melt[0] + Math.cos(tongue.angle) * tongue.off * size,
        melt[1] + Math.sin(tongue.angle) * tongue.off * size,
      ];
      const sway = motion ? 0.1 * Math.sin(seconds * 2.3 + tongue.phase) * size : 0;
      out.fires.push({
        kind: 'plume',
        a: [x, y, melt[2]],
        b: [x + sway, y, melt[2] + tongue.high * (0.75 + 0.45 * lick) * (1 + 0.7 * surge) * size],
        radius: tongue.wide * size,
        heat: 0.5 * flame,
        seed: tongue.phase,
        time: motion ? seconds * 0.45 : 0,
        raw: 1,
      });
    }
    for (const ember of EMBERS) {
      const life = motion ? (ember.phase + seconds * ember.rate) % 1 : ember.phase;
      const spread = FOUNDRY_MELT.radius * ember.reach * (1 + life * 1.6) * size;
      const at: [number, number, number] = [
        melt[0] + Math.cos(ember.angle + life * 1.4) * spread,
        melt[1] + Math.sin(ember.angle + life * 1.4) * spread,
        melt[2] + ember.rise * (1 + 0.9 * surge) * life * size,
      ];
      out.streaks.push({
        a: at,
        b: [at[0], at[1], at[2] + 0.05 * size],
        radius: (0.02 + 0.014 * surge) * size,
        color: LOOKS.gold,
        intensity: (0.9 + 0.5 * surge) * Math.sin(Math.PI * life),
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
        intensity: star.intensity * twinkle * ambient,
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
        intensity: 0.4 * Math.sin(Math.PI * rise) * ambient,
      });
    }
    return {
      place,
      mood: {
        ...FOUNDRY,
        key: FOUNDRY.key * ambient,
        fill: FOUNDRY.fill * ambient,
      },
      glow: 1.1 * flame,
    };
  }

  private driftingRocks(viewport: StageViewport, rest: StagePose, drift: number): StageRock[] {
    return ROCKS.map((item, i) => {
      const normal = axisRotation(item.axis, drift * item.spin + i);
      const sway = this.motion ? Math.sin(drift * 0.11 + i * 1.7) * 0.012 : 0;
      const { compact, hero, width } = viewport;
      const [sx, sy] = compact ? item.compact : [(hero.x + item.sx * hero.width) / width, item.sy];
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
      const light = Math.min(1, ROCK_AIR / item.depth) ** 0.7;
      return stageRock(item.mesh, item.material, normal, size, [at[0], at[1], at[2] + bob], light);
    });
  }

  /** The air over the pad's deck, under the bells and never over them: it wavers from the hit, and is left wavering behind. */
  private shimmer(
    view: StageView,
    { width, height }: StageViewport,
    pad: readonly [number, number],
    since: number,
    time: number
  ): StageShimmer | null {
    const strength = smooth(since / 0.08) * (1 - smooth((since - LAUNCH.hold - 0.25) / 0.4));
    const [wide, high] = [Math.min(width, height * 1.25), height * 0.46];
    const at = projectPoint(view, pad[0], pad[1], DECK + 0.5 * HERO, this.projected);
    if (since < 0 || strength <= 0 || at.depth <= 1) {
      return null;
    }
    return {
      x: Math.max(0, Math.min(width - wide, at.x - wide / 2)),
      y: Math.max(0, Math.min(height - high, at.y + high * 0.12)),
      width: wide,
      height: high,
      strength,
      time,
    };
  }

  /** The flash scattered in the lens: soft discs that drift as it eases, gone when the ship is. */
  private lensDiscs(
    { width, height }: StageViewport,
    pose: StagePose,
    since: number,
    loose: number,
    streaks: StageStreak[]
  ): void {
    const depth = 0.5 * HERO;
    const share = Math.min(1, fireStrength(since)) * (1 - smooth(loose / 0.2));
    const focal = height / 2 / Math.tan(pose.fov / 2);
    for (const disc of LENS_DISCS) {
      const at = stageRayPoint(
        pose,
        width,
        height,
        0.5 + ((disc.sx + disc.drift[0] * since) * height) / width,
        0.5 + disc.sy + disc.drift[1] * since,
        depth
      );
      streaks.push({
        a: at,
        b: at,
        radius: (disc.size * height * depth) / focal,
        color: LOOKS[disc.tint],
        intensity: disc.gain * share,
        disc: true,
      });
    }
  }

  /** The banks of cloud the ship crosses into play through. */
  private veil(view: StageView, path: DivePath, ship: Vec3, dive: number): StageVeil | null {
    if (dive <= REVEAL.from || dive >= REVEAL.to) {
      return null;
    }
    const { width, height, eye } = view;
    const longest = Math.max(width, height);
    const here = projectPoint(view, ...ship, this.projected);
    const [x, y] = [here.x, here.y];
    const radius = (view.focalPx / Math.max(1, here.depth)) * this.hullReach(dive);
    const { tx, ty } = pathAt(path, flown(dive));
    const going = Math.hypot(tx, ty) || 1;
    const passed = (dive - WHIPS_BY.from) / WHIPS_BY.over;
    /** Where on the frame the rock is at a share of its run: over the top of it, and out behind the ship. */
    const rockAt = (share: number): readonly [number, number] => {
      const run = (0.5 - share) * WHIPS_BY.run;
      return [(dx * run - dy * WHIPS_BY.aside) / length, (dy * run + dx * WHIPS_BY.aside) / length];
    };
    const ahead = projectPoint(
      view,
      ship[0] + (tx / going) * HERO,
      ship[1] + (ty / going) * HERO,
      ship[2],
      this.projected
    );
    const [dx, dy] = [ahead.x - x, ahead.y - y];
    const length = Math.hypot(dx, dy) || 1;
    const [origin, across, down] = skyRays(view);
    const sight = (k: 0 | 1 | 2) =>
      (origin[k] as number) + ((across[k] as number) * width + (down[k] as number) * height) / 2;
    const scaled = ([a, b, c]: Readonly<Rgb>): Rgb => [a * longest, b * longest, c * longest];
    return {
      closed: clamp01((dive - REVEAL.from) / (REVEAL.crossed - REVEAL.from - 0.012)),
      parted:
        dive < REVEAL.crossed
          ? 0
          : lerp(0.27, 1, clamp01((dive - REVEAL.crossed) / (REVEAL.to - REVEAL.crossed)) ** 1.5),
      along: [dx / length, dy / length],
      ship: [(x - width / 2) / longest, (y - height / 2) / longest, radius / longest],
      eye,
      rays: [[sight(0), sight(1), sight(2)], scaled(across), scaled(down)],
      // Town Square is the world's origin.
      fire: [path.to[0] - this.arrival.x, path.to[1] - this.arrival.y],
      lens: {
        strength: smooth((dive - REVEAL.from) / 0.07) * (1 - smooth((dive - 0.6) / 0.24)),
        heading: [tx / going, ty / going],
        over: [ship[0], ship[1]],
        flown: flown(dive) * (DIVE_OUT + DIVE_TURN),
        smear: [...rockAt(passed), ...rockAt(passed + WHIPS_BY.shutter)],
        size: passed > -WHIPS_BY.shutter && passed < 1 ? WHIPS_BY.size : 0,
      },
    };
  }

  /** How far a launch that waited for the join has flown past where its path first ran, in world units. */
  private flownOn(): readonly [number, number] {
    if (!this.path) {
      return [0, 0];
    }
    const { tx, ty } = pathAt(this.path, flown(REVEAL.from));
    return [tx * this.further, ty * this.further];
  }

  /** How much of the floor a waiting launch has put behind it, and how much its lines show there (`FLOOR_RUN`). */
  private floorPast(): { readonly x: number; readonly y: number; readonly shown: number } {
    const { path, arrival } = this;
    if (!path || this.further === 0) {
      return { x: 0, y: 0, shown: 1 };
    }
    const at = pathAt(path, flown(REVEAL.from));
    const pace = Math.hypot(at.tx, at.ty) || 1;
    const [ux, uy] = [at.tx / pace, at.ty / pace];
    // Where over the floor the wait began, and the straight run across it from there.
    const [x, y] = [at.x - path.to[0] + arrival.x, at.y - path.to[1] + arrival.y];
    const along = x * ux + y * uy;
    const reach = Math.max(FLOOR_RUN.reach, Math.hypot(x, y) + 1.2 * FLOOR_RUN.fade);
    const half = Math.sqrt(reach ** 2 - (x * uy - y * ux) ** 2);
    const now = streamed(along, -this.further * pace, -half, half);
    return {
      x: ux * (now - along),
      y: uy * (now - along),
      shown: smooth((half - Math.abs(now)) / FLOOR_RUN.fade),
    };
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
    // Under the climbing camera the lines sink to the floor, or they would cross its lens.
    const sunk = 1 - 0.85 * smooth((dive - LAUNCH.rise[0] + 0.05) / 0.2);
    for (const cloud of CLOUDS) {
      const along = streamed(cloud.along, this.further, 0.06, 0.92);
      const at = pathAt(path, along);
      const size = Math.hypot(at.tx, at.ty) || 1;
      const p: [number, number, number] = [
        at.x - (at.ty / size) * cloud.side * HERO,
        at.y + (at.tx / size) * cloud.side * HERO,
        cloud.z * HERO,
      ];
      const near = Math.exp(-(((along - here - 0.08) / 0.3) ** 2));
      backdrop.push({
        a: p,
        b: p,
        radius: cloud.radius * HERO,
        color: cloud.color,
        intensity: 0.13 * near * smooth(dive / 0.1),
      });
    }
    for (const rush of RUSH) {
      const along = streamed(rush.along, this.further, 0.04, 1);
      const at = pathAt(path, along);
      const size = Math.hypot(at.tx, at.ty) || 1;
      const px = at.x - (at.ty / size) * rush.side;
      const py = at.y + (at.tx / size) * rush.side;
      // Drawn out while the ship is passing, and dim well ahead of it and behind.
      const near = Math.exp(-(((along - here) / 0.26) ** 2));
      const half = (rush.length * Math.min(1, speed / 2.2)) / 2;
      streaks.push({
        a: [px - dx * half, py - dy * half, rush.z * sunk],
        b: [px + dx * half, py + dy * half, rush.z * sunk],
        radius: rush.width,
        color: rush.gold ? LOOKS.gold : LOOKS.engine,
        intensity: rush.intensity * near * Math.min(1, speed),
      });
    }
  }

  /** The rocks beside the flight path, tumbling. */
  private cruiseRocks(dive: number, near: number): StageRock[] {
    const path = this.path;
    if (!path) {
      return [];
    }
    const turned = dive + this.waited / LAUNCH.dive;
    return CRUISE_ROCKS.map((item, i) => {
      const along = streamed(item.along, this.further, CRUISE_RUN.from, CRUISE_RUN.to);
      const at = pathAt(path, along);
      // One that comes round again grows out of the distance.
      const again = item.along - this.further < CRUISE_RUN.from;
      const grown = again ? smooth((CRUISE_RUN.to - along) / 0.12) : 1;
      const reach = Math.hypot(at.tx, at.ty) || 1;
      return stageRock(
        item.mesh,
        item.material,
        axisRotation([0.3 + (i % 3) * 0.3, 0.7, 0.4], i + turned * item.spin * 3),
        item.size * grown * STAGE_SCALE,
        [
          at.x - (at.ty / reach) * item.side * near * HERO,
          at.y + (at.tx / reach) * item.side * near * HERO,
          item.z * HERO,
        ]
      );
    });
  }

  /** The near misses in sight at `dive`: the launch's own, and those a wait for the join adds. */
  private missesDue(dive: number): DueMiss[] {
    const waited = this.waited / LAUNCH.dive;
    const turned = 9 * (dive + waited);
    const due = NEAR_MISSES.map(
      (miss): DueMiss => ({
        ...miss,
        passes: miss.passes - waited,
        along: flown(miss.passes) - this.further,
        turned: miss.passes * 40 + turned,
      })
    ).filter(({ passes }) => dive <= passes + 0.03 && dive >= passes - 0.2);
    const { every, lead, grown } = MISS_AGAIN;
    for (let round = 1; round * every < waited + lead; round++) {
      for (const miss of NEAR_MISSES) {
        // It comes into sight during the wait or not at all, so nothing appears close by.
        const first = miss.passes + round * every - REVEAL.from;
        const passes = REVEAL.from + first - waited;
        if (first < lead || first - lead > waited || dive > passes + 0.03) {
          continue;
        }
        due.push({
          ...miss,
          passes,
          along: flown(REVEAL.from) + (passes - REVEAL.from) * WAITING_PACE,
          side: round % 2 === 0 ? miss.side : -miss.side,
          rock: miss.rock + round,
          turned: (miss.passes + round) * 40 + turned,
          size: miss.size * smooth((lead - passes + REVEAL.from) / grown),
        });
      }
    }
    return due;
  }

  /**
   * The rocks that go by the lens itself, from far ahead of the ship to behind it. Each passes the
   * hull a moment before, and throws its mineral's light on it.
   */
  private nearMisses(
    dive: number,
    ship: Vec3,
    near: number,
    { rocks, streaks, fires }: { rocks: StageRock[]; streaks: StageStreak[]; fires: StageFire[] }
  ): { readonly at: Vec3; readonly color: Rgb; readonly close: number } | null {
    const path = this.path;
    if (!path) {
      return null;
    }
    let lit: { at: Vec3; color: Rgb; close: number } | null = null;
    for (const miss of this.missesDue(dive)) {
      const rock = ROCKS[miss.rock % ROCKS.length] as Rock;
      const at = pathAt(path, miss.along);
      const size = Math.hypot(at.tx, at.ty) || 1;
      const [fx, fy] = [at.tx / size, at.ty / size];
      const back = LAUNCH.chaseDistance * Math.cos(LAUNCH.chaseElevation) * HERO;
      const over = LAUNCH.chaseDistance * Math.sin(LAUNCH.chaseElevation) + miss.up;
      const p: Vec3 = [
        at.x - fx * back - fy * miss.side * near * HERO,
        at.y - fy * back + fx * miss.side * near * HERO,
        ship[2] + over * HERO,
      ];
      const look = mineralLook(rock.material);
      rocks.push(
        stageRock(
          rock.mesh,
          rock.material,
          axisRotation([0.5, 0.6, 0.3], miss.turned),
          miss.size * STAGE_SCALE,
          p
        )
      );
      this.litter(miss, p, [fx, fy], (dive - miss.passes) * LAUNCH.dive, { rocks, streaks, fires });
      const far = Math.hypot(p[0] - ship[0], p[1] - ship[1], p[2] - ship[2]) / HERO;
      const close = Math.exp(-((far / 1.9) ** 2));
      if (!lit || close > lit.close) {
        lit = { at: p, color: look.veinColor, close };
      }
    }
    return lit;
  }

  /** What a rock sheds as it goes by: chips that tumble with it, and dust its own light shows. */
  private litter(
    miss: DueMiss,
    [x, y, z]: Vec3,
    [fx, fy]: readonly [number, number],
    seconds: number,
    { rocks, streaks, fires }: { rocks: StageRock[]; streaks: StageStreak[]; fires: StageFire[] }
  ): void {
    const rock = ROCKS[miss.rock % ROCKS.length] as Rock;
    const look = mineralLook(rock.material);
    const size = miss.size * STAGE_SCALE;
    const next = scatter(miss.rock * 7919 + 11);
    for (let i = 0; i < 9; i++) {
      const [turn, off] = [next() * Math.PI * 2, size * (1.15 + next() * 1.3)];
      const [across, high] = [Math.cos(turn) * off, Math.sin(turn) * off * 0.8];
      const back = (next() - 0.25) * 2.4 * size;
      const at: Vec3 = [x + fx * back - fy * across, y + fy * back + fx * across, z + high];
      if (i < 5) {
        const spin = seconds * (3 + 5 * next()) + turn;
        rocks.push(
          stageRock(
            rock.mesh,
            rock.material,
            axisRotation([0.4, 0.7, 0.2], spin),
            size * (0.06 + 0.12 * next() ** 2),
            at
          )
        );
        continue;
      }
      // Dust, thick where the rock has just been.
      fires.push({
        kind: 'puff',
        a: [at[0] + fx * size * 0.8, at[1] + fy * size * 0.8, at[2]],
        radius: size * (0.7 + 0.5 * next()),
        seed: i * 1.7 + miss.rock,
        time: seconds * 2,
        cover: 0.2 * smooth((seconds + 0.5) / 0.4),
        lit: [
          0.12 + look.veinColor[0] * 0.7,
          0.12 + look.veinColor[1] * 0.7,
          0.14 + look.veinColor[2] * 0.7,
        ],
        from: [x, y, z],
        ground: z - 9 * size,
      });
    }
    for (let i = 0; i < 16; i++) {
      const [turn, off] = [next() * Math.PI * 2, size * (0.9 + next() * 1.4)];
      const back = next() * 3.4 * size;
      const at: Vec3 = [
        x + fx * back - fy * Math.cos(turn) * off,
        y + fy * back + fx * Math.cos(turn) * off,
        z + Math.sin(turn) * off * 0.8,
      ];
      streaks.push({
        a: at,
        b: [at[0] + fx * size * 0.12, at[1] + fy * size * 0.12, at[2]],
        radius: size * (0.005 + 0.007 * next()),
        color: look.veinColor,
        intensity: 0.3 + 0.4 * next(),
      });
    }
  }

  /** The pad's own life while the ship waits: steam off the hull, and a welder's sparks. */
  private idle(
    { place, ship, kit }: StageHero,
    seconds: number,
    share: number,
    weld: number,
    { fires, streaks }: { fires: StageFire[]; streaks: StageStreak[] }
  ): void {
    for (const [index, vent] of VENTS[kit].entries()) {
      const steam = { ...IDLE.steam, from: IDLE.steam.from + index * 2.9 };
      for (let i = 0; i < 9; i++) {
        const age = ((seconds - steam.from) % steam.every) - i * 0.11;
        if (age <= 0 || age > 1.5) {
          continue;
        }
        const far = 0.5 * (1 - Math.exp(-age * 2.6));
        const at = toStage(place, ship, [
          vent.at[0] + vent.out[0] * far,
          vent.at[1] + vent.out[1] * far + 0.03 * Math.sin(i * 2.3),
          vent.at[2] + vent.out[2] * far + 0.1 * age * age,
        ]);
        fires.push({
          kind: 'puff',
          a: at,
          radius: (0.035 + 0.13 * (1 - Math.exp(-age * 2))) * HERO,
          seed: i * 1.31 + index * 7,
          time: age * 2,
          cover: 0.3 * share * smooth(age / 0.12) * (1 - smooth((age - 0.3) / 1.2)),
          lit: [0.8, 1.05, 1.15],
          from: [at[0], at[1], at[2] + HERO],
          ground: DECK,
        });
      }
    }
    if (weld <= 0) {
      return;
    }
    const at = toStage(place, ship, WELD[kit]);
    const arc = weld * weldFlicker(seconds);
    streaks.push(
      { a: at, b: at, radius: 0.24 * HERO, color: LOOKS.weld, intensity: 0.55 * arc },
      { a: at, b: at, radius: 0.045 * HERO, color: LOOKS.white, intensity: 1.6 * arc }
    );
    const high = (at[2] - DECK) / HERO;
    for (let i = 0; i < 26; i++) {
      const life = 0.45 + 0.5 * ((i * 0.618) % 1);
      const age = (seconds + i * 0.137) % life;
      const angle = i * 2.4 + Math.floor((seconds + i * 0.137) / life) * 1.7;
      const speed = 0.35 + 0.75 * ((i * 0.377) % 1);
      const where = (t: number): [number, number, number] => [
        at[0] + Math.cos(angle) * speed * t * HERO,
        at[1] + Math.sin(angle) * speed * t * HERO,
        DECK + bounced(high, 0.7 + 0.8 * ((i * 0.271) % 1), 0.4, t) * HERO,
      ];
      streaks.push({
        a: where(age),
        b: where(Math.max(0, age - 0.03)),
        radius: 0.0032 * HERO,
        color: fireColor(1.05 * (1 - age / life) + 0.12),
        intensity: 1.3 * weld,
      });
    }
  }

  /** The stop: retro jets off the nose, and the light and dust they blow out from under the ship. */
  private brake(
    place: StagePlace,
    ship: Float32Array,
    scale: number,
    { braking, settled, seconds }: { braking: number; settled: number; seconds: number },
    { bed, bedFires, wake }: { bed: StageStreak[]; bedFires: StageFire[]; wake: StageStreak[] }
  ): void {
    const thrust = smooth(braking / 0.1) * (1 - smooth((settled + 0.04) / 0.14));
    const centre = toStage(place, ship, [0, 0, -0.1]);
    for (const side of [-1, 1] as const) {
      const lick = 1 + 0.12 * Math.sin(seconds * 71 + side);
      const from = toStage(place, ship, [0.42, side * 0.3, 0]);
      const to = toStage(place, ship, [
        0.42 + 2.6 * thrust * lick,
        side * (0.3 + 0.75 * thrust * lick),
        0,
      ]);
      bedFires.push({
        kind: 'plume',
        a: from,
        b: to,
        radius: 0.17 * scale,
        heat: 1.3 * thrust,
        seed: side,
        time: seconds,
        raw: 0,
      });
    }
    // The touchdown flashes over the hull too, and play's own is under it when it clears.
    const flash = Math.exp(-((settled / (settled < 0 ? TOUCHDOWN.comes : TOUCHDOWN.goes)) ** 2));
    if (flash > 0.01) {
      const above = toStage(place, ship, [0, 0, TOUCHDOWN.over]);
      wake.push(
        {
          a: above,
          b: above,
          radius: TOUCHDOWN.radius * scale,
          color: LOOKS.ignition,
          intensity: TOUCHDOWN.strength * flash,
        },
        {
          a: above,
          b: above,
          radius: TOUCHDOWN.radius * 0.55 * scale,
          color: LOOKS.ignition,
          intensity: TOUCHDOWN.strength * flash,
        }
      );
    }
    // The floor lights up under the hull as it sets down.
    const kick = Math.exp(-((settled / (settled < 0 ? 0.1 : 0.2)) ** 2));
    bed.push(
      {
        a: centre,
        b: centre,
        radius: 3.4 * scale,
        color: LOOKS.engine,
        intensity: 0.34 * kick + 0.14 * thrust,
      },
      { a: centre, b: centre, radius: 1.7 * scale, color: LOOKS.ignition, intensity: 0.32 * kick }
    );
    const count = 44;
    const spread = 1 - (1 - braking) ** 2.2;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + ((i * 0.618) % 1) * 0.3;
      const reach = (0.9 + (2.6 + ((i * 7) % 11) * 0.16) * spread) * scale;
      const fade = smooth(braking / 0.2) * (1 - smooth((braking - 0.2) / 0.75));
      bedFires.push({
        kind: 'puff',
        a: [centre[0] + Math.cos(angle) * reach, centre[1] + Math.sin(angle) * reach, centre[2]],
        radius: (0.3 + (0.42 + (i % 4) * 0.16) * spread) * scale,
        seed: i * 0.77,
        time: braking * 2,
        cover: 0.13 * fade * fade,
        // Thin and bright: it keeps the light it was thrown up in, and never lies darker than the floor.
        lit: [1.9 + 0.8 * thrust, 2.6 + 0.8 * thrust, 2.9 + 0.8 * thrust],
        from: centre,
        ground: centre[2] - 10 * scale,
      });
    }
  }

  /** Town Square's fire, over the spawn point the dive ends at: it rises ahead of the ship. */
  private homeFire(
    dive: number,
    seconds: number,
    at: readonly [number, number],
    out: {
      decals: StageDecal[];
      streaks: StageStreak[];
      floorLight: (x: number, y: number, reach: number, gain: number, color: Readonly<Rgb>) => void;
    }
  ): void {
    const lit = smooth((dive - 0.05) / 0.2) * (1 + 0.06 * Math.sin(seconds * 9.7));
    const [x, y] = at;
    out.floorLight(x, y, 9 * HERO, 1.1 * lit, LOOKS.ember);
    out.decals.push(
      { x, y, z: 0.6, ring: 0, width: 2.2 * HERO, color: LOOKS.gold, intensity: 0.75 * lit },
      { x, y, z: 0.6, ring: 0, width: 7 * HERO, color: LOOKS.fire, intensity: 0.34 * lit }
    );
    out.streaks.push(
      {
        a: [x, y, 0],
        b: [x, y, 0.7 * HERO],
        radius: 0.42 * HERO,
        color: LOOKS.ember,
        intensity: 0.3 * lit,
      },
      {
        a: [x, y, 0],
        b: [x, y, 0.35 * HERO],
        radius: 0.16 * HERO,
        color: LOOKS.gold,
        intensity: 0.55 * lit,
      }
    );
  }

  /**
   * The ignition's light, in `place`'s hero space: it burns just off the bells on the lens's own
   * side, so all the camera sees of the hull takes it, and it rolls as the fire does.
   */
  private fireLight(
    place: StagePlace,
    { strength, reach }: { readonly strength: number; readonly reach: number },
    blaze: number,
    since: number
  ): HeroLamp {
    const from = this.ignition?.bells ?? [];
    const [x, y, z] = [0, 1, 2].map(
      (k) => from.reduce((sum, bell) => sum + (bell[k] as number), 0) / Math.max(1, from.length)
    ) as [number, number, number];
    const blew = this.ignition?.blew ?? 0;
    const roll = 0.5 * Math.sin(since * 9);
    const off = 0.5 * HERO;
    const at = toHero(
      place,
      x + Math.cos(blew + roll) * off,
      y + Math.sin(blew + roll) * off,
      z + (0.26 + 0.08 * Math.sin(since * 13)) * HERO
    );
    const [r, g, b] = LOOKS.firelight;
    const gain = strength * Math.min(LIT_MOST, blaze);
    return { at, color: [r * gain, g * gain, b * gain], reach };
  }

  /** The air round the fire: orange close in, a thin teal edge far out, and a lens streak at the hit. */
  private fireHalo(
    place: StagePlace,
    ship: Float32Array,
    blaze: number,
    burst: number,
    backdrop: StageStreak[],
    streaks: StageStreak[]
  ): void {
    const at = toStage(place, ship, [-0.95, 0, 0]);
    backdrop.push(
      {
        a: at,
        b: at,
        radius: 2.1 * HERO,
        color: LOOKS.engine,
        intensity: 0.055 * blaze,
      },
      {
        a: at,
        b: at,
        radius: 1.15 * HERO,
        color: LOOKS.cinder,
        intensity: 0.26 * Math.min(LIT_MOST, blaze),
      }
    );
    if (burst > 0.02) {
      // The flash itself, over the hull and all, for a few frames.
      streaks.push(
        { a: at, b: at, radius: 1.9 * HERO, color: LOOKS.cinder, intensity: 0.14 * burst ** 1.6 },
        { a: at, b: at, radius: 0.7 * HERO, color: LOOKS.ember, intensity: 0.4 * burst ** 1.6 }
      );
    }
    if (burst > 0.05) {
      const half = (0.7 + 1.5 * burst) * HERO;
      const [rx, ry] = [Math.cos(CAMERA.azimuth) * half, -Math.sin(CAMERA.azimuth) * half];
      streaks.push({
        a: [at[0] - rx, at[1] - ry, at[2]],
        b: [at[0] + rx, at[1] + ry, at[2]],
        radius: 0.012 * HERO,
        color: LOOKS.gold,
        intensity: 0.5 * burst,
      });
    }
  }

  /** The smoke the ignition rolls off the deck, lit by it, and sparks off the bells. */
  private blast(
    pad: readonly [number, number],
    since: number,
    out: { decals: StageDecal[]; fires: StageFire[]; streaks: StageStreak[] }
  ): void {
    if (!this.ignition) {
      return;
    }
    const { bells: from, struck, blew } = this.ignition;
    const bellAt = (share: number) => from[Math.floor(share * from.length)] as Vec3;
    const toLens = wrapAngle(TOWARD_CAMERA - blew);
    const struckAt = (share: number) => struck[Math.floor(share * struck.length)] as Vec3;
    // Whatever reaches over the pad's edge thins out against its deck, never cut by it.
    const over = (x: number, y: number, reach = 0) =>
      Math.hypot(x - pad[0], y - pad[1]) < PEDESTAL.radius * HERO + reach ? DECK : 0;
    const blaze = fireStrength(since);

    const held = 1 - smooth((since - LAUNCH.hold - 0.05) / 0.4);
    // The light on the smoke comes from where the jets strike, just over the deck.
    const middle = [0, 1, 2].map(
      (k) => struck.reduce((sum, at) => sum + (at[k] as number), 0) / struck.length
    ) as unknown as Vec3;
    const fire: Vec3 = [middle[0], middle[1], middle[2] + 0.3 * HERO];
    const firelit = (x: number, y: number, thin: number): Rgb => {
      const near = Math.exp(-Math.hypot(x - fire[0], y - fire[1]) / (1.15 * HERO)) * blaze;
      return [
        0.035 + LOOKS.firelight[0] * near * thin,
        0.04 + LOOKS.firelight[1] * near * thin * 0.86,
        0.055 + LOOKS.firelight[2] * near * thin * 0.8,
      ];
    };
    const edge = PEDESTAL.radius * HERO;
    for (const roll of SMOKE) {
      const age = since - roll.born;
      if (age <= 0 || age > 1.7) {
        continue;
      }
      const bell = struckAt(roll.throat);
      const reach = (0.1 + roll.throw * (1 - Math.exp(-age * 3.6))) * HERO;
      const way = blew + roll.angle + (roll.past ? toLens : 0);
      const x = bell[0] + Math.cos(way) * reach;
      const y = bell[1] + Math.sin(way) * reach;
      const radius = (roll.radius + roll.grow * (1 - Math.exp(-age * 2.8))) * HERO;
      // Off the pad's edge it pours down to the floor.
      const spilled = smooth((Math.hypot(x - pad[0], y - pad[1]) - edge) / (0.5 * HERO));
      out.fires.push({
        kind: 'puff',
        a: [x, y, DECK * (1 - 0.85 * spilled) + 0.4 * radius],
        radius,
        seed: roll.seed,
        time: age * 3,
        // The lens leaves with the ship: smoke left behind thins before it can hang in the open sky.
        cover: 0.74 * smooth(age / 0.12) * (1 - smooth((age - 0.4) / 1.1)) * held,
        lit: firelit(x, y, 3.1),
        from: fire,
        ground: over(x, y, 1.6 * radius),
      });
    }
    // Where the jets beat on the deck it glows, and the fire splashes out along it.
    for (const [index, [x, y, z]] of struck.entries()) {
      const beat = blaze * (0.9 + 0.1 * Math.sin(since * 83 + index * 2));
      out.decals.push(
        {
          x,
          y,
          z: z + 0.6,
          ring: 0,
          width: 0.85 * HERO,
          color: LOOKS.cinder,
          intensity: 0.42 * beat,
        },
        {
          x,
          y,
          z: z + 0.7,
          ring: 0,
          width: 0.3 * HERO,
          color: LOOKS.gold,
          intensity: 0.5 * beat,
        }
      );
      for (let lick = 0; lick < SPLASH.length; lick++) {
        const { angle, long } = SPLASH[lick] as (typeof SPLASH)[number];
        const reach =
          long * (1 - Math.exp(-since / 0.09)) * (0.8 + 0.2 * Math.sin(since * 61 + lick)) * HERO;
        out.fires.push({
          kind: 'plume',
          a: [x, y, z + 0.05 * HERO],
          b: [
            x + Math.cos(blew + angle) * reach,
            y + Math.sin(blew + angle) * reach,
            z + 0.16 * reach,
          ],
          radius: 0.085 * HERO,
          heat: 0.62 * Math.min(1.2, blaze) * held,
          seed: index * 1.7 + lick * 0.61,
          time: since,
          raw: 1,
        });
      }
    }
    for (const dust of DUST) {
      const age = since / 0.85;
      if (age >= 1) {
        break;
      }
      const reach = (0.3 + dust.throw * (1 - Math.exp(-since * 4.2))) * HERO;
      const [x, y] = [pad[0] + Math.cos(dust.angle) * reach, pad[1] + Math.sin(dust.angle) * reach];
      const radius = (dust.radius + dust.grow * (1 - Math.exp(-since * 3))) * HERO;
      out.fires.push({
        kind: 'puff',
        a: [x, y, DECK + 0.3 * radius],
        radius,
        seed: dust.seed,
        time: since * 3,
        cover: 0.36 * smooth(since / 0.05) * (1 - age) ** 1.3,
        lit: firelit(x, y, 2),
        from: fire,
        ground: over(x, y, 1.6 * radius),
      });
    }
    for (const spark of SPARKS) {
      const age = since - spark.born;
      if (age <= 0 || age > spark.life) {
        continue;
      }
      const bell = bellAt(spark.throat);
      const [c, n] = [Math.cos(spark.angle), Math.sin(spark.angle)];
      const drag = (t: number) => (1 - Math.exp(-t * 1.6)) / 1.6;
      const landing = Math.hypot(c, n) * spark.speed * drag(0.35) * HERO;
      const ground = over(bell[0] + c * landing, bell[1] + n * landing);
      const high = (bell[2] - ground) / HERO;
      const where = (t: number): [number, number, number] => [
        bell[0] + c * spark.speed * drag(t) * HERO,
        bell[1] + n * spark.speed * drag(t) * HERO,
        ground + bounced(high, spark.lift, spark.bounce, t) * HERO,
      ];
      const cooled = age / spark.life;
      const color = fireColor(spark.heat * (0.2 + 0.72 * (1 - cooled) ** 1.4));
      out.streaks.push({
        a: where(age),
        b: where(Math.max(0, age - spark.trail)),
        radius: spark.size * HERO * (1 - 0.6 * cooled),
        color,
        intensity: 1.7 * (1 - cooled ** 3),
      });
    }
  }

  /** The pad stops dead and shakes its dust loose: it rolls out low over the deck's edge, all the way round. */
  private setDown([x, y]: readonly [number, number], arrived: number, fires: StageFire[]): void {
    const age = arrived / THUD.seconds;
    if (age >= 1) {
      return;
    }
    const out = PEDESTAL.radius * (0.97 + 0.42 * (1 - (1 - age) ** 3)) * HERO;
    for (let i = 0; i < THUD.puffs; i++) {
      const angle = ((i + ((i * 0.618) % 1) * 0.7) / THUD.puffs) * Math.PI * 2;
      const at: Vec3 = [
        x + Math.cos(angle) * out,
        y + Math.sin(angle) * out,
        DECK + (0.1 + 0.16 * age) * HERO,
      ];
      fires.push({
        kind: 'puff',
        a: at,
        radius: (0.13 + (0.27 + (i % 3) * 0.08) * age ** 0.6) * HERO,
        seed: i * 1.13,
        time: arrived * 0.6,
        cover: 0.62 * smooth(age / 0.06) * (1 - age) ** 1.5,
        lit: THUD.lit,
        from: [x, y, DECK + 0.5 * HERO],
        // It fades on the deck it lies on, which would cut it in slices.
        ground: DECK,
      });
    }
  }

  /**
   * What one of a ship's crew is up to: at rest they mind the panel and look about, and look up at
   * whoever chooses the ship. At Enter Universe they check the panel, look ahead, and shove the
   * throttle home on the very frame the shot cuts to the engines it lights. `late` keeps a Hauler's two out of step.
   */
  private pilotPose(
    seconds: number,
    viewer: readonly [number, number],
    late: number,
    now: { readonly quiet: number; readonly arrived: number | null; readonly flight: number | null }
  ): PilotPose {
    const { quiet, arrived, flight } = now;
    if (flight !== null) {
      const { cut, shove } = LAUNCH;
      const t = flight - late;
      const read = smooth(t / 0.14) * (1 - smooth((t - 0.26) / 0.2));
      const up = smooth((t - 0.26) / 0.24);
      const drawn = smooth((t - 0.26) / 0.3);
      const home = clamp01((flight - cut + shove) / shove) ** 2.2;
      return {
        // Down across the panel, then up and ahead, so the visor carries the panel through the hold.
        aside: lerp(0.34, -0.2, smooth((t - 0.1) / 0.3)) * read + 0.5 * up,
        down: 0.18 * read - 0.14 * up - 0.06 * home,
        throttle: lerp(lerp(CRUISE_THROTTLE, 0, drawn), 1, home),
      };
    }
    const [aside, down] = lookRound(seconds + late * 40, LOOKS_ROUND.pilot, viewer);
    const met =
      arrived === null
        ? 0
        : smooth((arrived - GREET.from) / 0.35) * (1 - smooth((arrived - GREET.to) / 0.4));
    return {
      aside: lerp(aside * quiet, viewer[0] * 0.9, met),
      down: lerp(lerp(0.12, down, quiet), viewer[1], met),
      throttle: CRUISE_THROTTLE + 0.12 * quiet * Math.sin(seconds * 0.9 + late * 9),
    };
  }

  /** The first fire, deep in the main bell: it lights the bell's own wall, and the metal round its lip. */
  private coalLight(place: StagePlace, ship: Float32Array, caught: number): HeroLamp {
    const bells = this.throats[this.selected];
    const main = bells.reduce((most, bell) => (bell.radius > most.radius ? bell : most));
    const [x, y, z] = main.at;
    const gain = 5 * caught;
    return {
      at: toHero(place, ...toStage(place, ship, [lerp(x, main.lip, 0.8), y, z])),
      reach: 0.16 + 0.3 * caught,
      color: [LOOKS.coal[0] * gain, LOOKS.coal[1] * gain, LOOKS.coal[2] * gain],
    };
  }

  /** What the chosen ship's instruments throw on its crew and the inside of the canopy as the stage goes dark. */
  private panelLight(place: StagePlace, ship: Float32Array, share: number): HeroLamp {
    const { at, reach, gain, color } = PANEL_LIGHT;
    const [r, g, b] = color;
    const bright = gain[this.selected] * share;
    return {
      at: toHero(place, ...toStage(place, ship, at[this.selected])),
      reach,
      color: [r * bright, g * bright, b * bright],
    };
  }

  /** The light in a cabin: its screens come up as the stage goes dark, and a gleam runs down the canopy. */
  private cabinLight(seconds: number, flight: number | null): CabinLight {
    if (flight === null) {
      return { level: 1, seconds: this.motion ? seconds : 0, slide: -1 };
    }
    const [from, to] = LAUNCH.cockpit.gleam;
    return {
      level: 1 + 1.5 * smooth(flight / 0.3) * (1 - smooth((flight - LAUNCH.cut) / 0.1)),
      seconds: seconds + 1.6 * flight,
      slide: (flight - from) / (to - from),
    };
  }

  /** Stage units to one unit of the chosen model at `dive`: from the hero shot's to exactly play's. */
  private hullReach(dive: number): number {
    const play = this.arrival.hull ?? hullRadiusForKit(this.selected);
    return lerp(HERO, play, easeInOutCubic(dive / LAUNCH.brake));
  }

  /** The chosen ship on its way: along the path, banking into the turn, down to play's size. */
  private flyingPose(off: HullPose, dive: number, dt: number): HullPose {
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
      // It cruises over the cloud and drops the last of the way on its brakes.
      z: path.from[2] * lerp(1, 0.55, smooth(dive / 0.4)) * (1 - smooth((dive - 0.72) / 0.28)),
      heading,
      roll: this.bank * (1 - smooth((dive - 0.65) / 0.3)),
      pitch: off.pitch * (1 - smooth(dive / 0.16)),
      scale: this.hullReach(dive),
    };
  }

  /** The partner's ship: off its own pad a beat later, then out on the pilot's wing. */
  private wingmanPose(pad: HullPose, dive: number, compact: boolean): HullPose {
    const wing = compact ? WINGMAN.compact : WINGMAN.wide;
    const at = pathAt(this.path as DivePath, flown(dive));
    const size = Math.hypot(at.tx, at.ty) || 1;
    const join = smooth(dive / WINGMAN.join);
    const peel = Math.max(0, (dive - WINGMAN.peel) / (WINGMAN.gone - WINGMAN.peel));
    const side = -(wing.side + wing.swing * Math.sin(Math.PI * join) + 11 * peel ** 2) * HERO;
    const lead = wing.lead * HERO;
    const heading = Math.atan2(at.ty, at.tx);
    return {
      x: lerp(pad.x, at.x + (at.ty * side + at.tx * lead) / size, join),
      y: lerp(pad.y, at.y + (at.ty * lead - at.tx * side) / size, join),
      z:
        pad.z +
        HERO * 0.5 * smooth(dive / 0.1) * (1 - join) +
        HERO * (0.2 + 1.6 * peel ** 2) * join,
      heading: lerpAngle(pad.heading, heading + 0.7 * smooth(peel), join),
      roll: 0.35 * Math.sin(Math.PI * join) + 0.9 * smooth(peel * 1.6),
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

  /** The drifting hero shot, the push in on the bells, the chase and the climb. */
  private cameraPose(
    viewport: StageViewport,
    rest: StagePose,
    {
      shipAt,
      cockpitAt,
      heading,
    }: { readonly shipAt: Vec3; readonly cockpitAt: Vec3; readonly heading: number },
    flight: number | null,
    dive: number
  ): StagePose {
    const drift = this.motion ? (this.launchDrift ?? this.lastTime ?? 0) : 0;
    const drifting: StagePose = {
      ...rest,
      // A phone's narrow shot would lose the foundry off its edge to the whole swing.
      azimuth:
        rest.azimuth +
        CAMERA.driftAzimuth *
          this.drifting *
          (viewport.compact ? 0.6 : 1) *
          Math.sin((drift * Math.PI * 2) / 26),
      // Up from the canon's lowest and back, never under it.
      elevation:
        rest.elevation +
        CAMERA.driftElevation * this.drifting * (1 - Math.cos((drift * Math.PI * 2) / 19)),
      distance:
        rest.distance *
        (1 + CAMERA.driftDolly * this.drifting * Math.sin((drift * Math.PI * 2) / 15)),
    };
    if (flight === null) {
      return drifting;
    }
    const spool =
      clamp01(flight / LAUNCH.hit) ** 2 *
      (1 + 1.3 * smooth((flight - LAUNCH.hit) / 0.1)) *
      (1 - smooth(dive / 0.12));
    const since = flight - LAUNCH.hit;
    const kick = since < 0 ? 0 : Math.exp(-since / 0.13);
    const shake = HERO * (0.009 * spool + 0.034 * kick);
    // The ship has swung its tail round: the bells are the picture.
    const aim = viewport.compact ? LAUNCH.aim.compact : LAUNCH.aim.wide;
    const astern = TOWARD_CAMERA - aim * Math.sign(THREE_QUARTER[this.selected]);
    const tail = LAUNCH.tail * HERO;
    const waited = smooth((flight - LAUNCH.cut) / (LAUNCH.hit - LAUNCH.cut));
    const broad =
      this.selected === 'hauler' ? LAUNCH.broad[viewport.compact ? 'compact' : 'wide'] : 1;
    const held: StagePose = {
      ...drifting,
      targetX: drifting.targetX + Math.cos(astern) * tail + shake * Math.sin(flight * 53),
      targetY: drifting.targetY + Math.sin(astern) * tail + shake * Math.sin(flight * 41 + 1),
      targetZ: shipAt[2] + shake * Math.sin(flight * 37 + 2),
      // It creeps up on the dark bells, takes the hit from right behind them, and the blast throws it back.
      distance:
        drifting.distance *
        lerp(
          lerp(LAUNCH.close.cut, LAUNCH.close.hit, waited) * broad,
          Math.max(LAUNCH.close.thrown, LAUNCH.close.hit * broad * 1.5),
          easeOut(since / 0.5, 3)
        ),
      // The menu has gone: the ship takes the middle of the screen.
      anchorX: 0.5,
      anchorY: 0.54,
    };
    if (flight < LAUNCH.cut) {
      // Over the crew, riding with the ship, until it cuts to the bells.
      const { cockpit } = LAUNCH;
      const shape = viewport.compact ? 'compact' : 'wide';
      const close = easeInOutCubic(flight / cockpit.in);
      const ahead =
        Math.PI / 2 -
        heading +
        cockpit.aside[this.selected] * Math.sign(THREE_QUARTER[this.selected]);
      const near =
        cockpit.distance[this.selected] *
        HERO *
        (viewport.compact ? cockpit.compact[this.selected] : 1) *
        (1 - cockpit.creep * clamp01((flight - cockpit.in) / (LAUNCH.cut - cockpit.in)));
      const tremble = 0.12 * shake * close;
      const aft = cockpit.aft[shape][this.selected] * HERO;
      const overX = cockpitAt[0] - aft * Math.cos(heading);
      const overY = cockpitAt[1] - aft * Math.sin(heading);
      return {
        ...drifting,
        targetX: lerp(drifting.targetX, overX, close) + tremble * Math.sin(flight * 53),
        targetY: lerp(drifting.targetY, overY, close) + tremble * Math.sin(flight * 41 + 1),
        targetZ: lerp(drifting.targetZ, cockpitAt[2], close) + tremble * Math.sin(flight * 37 + 2),
        azimuth: lerpAngle(drifting.azimuth, ahead, close),
        elevation: lerp(drifting.elevation, cockpit.high[this.selected], close),
        distance: Math.exp(lerp(Math.log(drifting.distance), Math.log(near), close)),
        anchorX: lerp(drifting.anchorX, 0.5, close),
        anchorY: lerp(drifting.anchorY, cockpit.down[shape][this.selected], close),
      };
    }
    const path = this.path;
    if (dive <= 0 || !path) {
      return held;
    }
    // Standing where it stood, the camera lets the ship shoot away and turns to keep it in sight.
    const ce = Math.cos(held.elevation);
    const eye: Vec3 = [
      held.targetX + held.distance * Math.sin(held.azimuth) * ce,
      held.targetY + held.distance * Math.cos(held.azimuth) * ce,
      held.targetZ + held.distance * Math.sin(held.elevation),
    ];
    const look = smooth(dive / LAUNCH.gather);
    const seen: Vec3 = [
      lerp(held.targetX, shipAt[0], look),
      lerp(held.targetY, shipAt[1], look),
      lerp(held.targetZ, shipAt[2], look),
    ];
    const [ex, ey, ez] = [eye[0] - seen[0], eye[1] - seen[1], eye[2] - seen[2]];
    const reach = Math.max(1, Math.hypot(ex, ey, ez));
    const { tx, ty } = pathAt(path, flown(dive));
    const whip = smooth((dive - LAUNCH.whip[0]) / (LAUNCH.whip[1] - LAUNCH.whip[0]));
    const rise = smooth((dive - LAUNCH.rise[0]) / (LAUNCH.rise[1] - LAUNCH.rise[0]));
    const focalPx = viewport.height / 2 / Math.tan(CAMERA.fov / 2);
    const playDistance = focalPx / Math.max(0.05, this.arrival.scale);
    // A tall screen sees less to the sides, and the Hauler needs more of it.
    const room =
      Math.max(1, Math.min(1.5, (0.95 * viewport.height) / viewport.width)) *
      (this.selected === 'hauler' ? 1.18 : 1);
    // It falls in no nearer than the blast threw it, and drops back all the way: the hull only shrinks.
    const chase =
      Math.max(LAUNCH.chaseDistance * HERO * room, held.distance) *
      (1 + 0.18 * smooth(dive / 0.1) + 0.36 * clamp01((dive - 0.09) / 0.45));
    // The ship's wake drags the lens along once it is this far ahead: the hull is never lost.
    const slack = Math.max(0, reach - Math.max(held.distance, chase));
    const gap = reach - slack;
    const pull = smooth((dive - LAUNCH.pullOut) / (1 - LAUNCH.pullOut));
    const { arrival } = this;
    // The ship runs ahead of a camera that trails it, and the brake lets the camera catch up.
    const lead = (LAUNCH.lead * HERO * speedAt(dive) * rise) / (Math.hypot(tx, ty) || 1);
    // The whole flight trembles with the thrust, less as the ship settles into its cruise.
    const rumble = LAUNCH.rumble * HERO * Math.min(1.4, speedAt(dive)) * (1 - 0.8 * rise);
    const felt = flight + this.waited;
    return {
      targetX: seen[0] - tx * lead + rumble * Math.sin(felt * 57) * Math.sin(felt * 13),
      targetY: seen[1] - ty * lead + rumble * Math.sin(felt * 49 + 1) * Math.sin(felt * 11 + 2),
      targetZ: seen[2] + rumble * Math.sin(felt * 63 + 2),
      azimuth: lerpAngle(lerpAngle(Math.atan2(ex, ey), Math.atan2(-tx, -ty), whip), 0, rise),
      elevation: lerp(lerp(Math.asin(ez / reach), LAUNCH.chaseElevation, whip), Math.PI / 2, rise),
      distance: Math.exp(lerp(Math.log(lerp(gap, chase, whip)), Math.log(playDistance), pull)),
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
  at: Vec3,
  light = 1
): StageRock {
  return {
    mesh,
    model: modelMatrix(normal, size, ...at),
    normal,
    // The mineral's steady core light: ice and crystal shine from inside.
    glow: mineralLook(material).core,
    mineral: rockMineralId(material),
    light,
  };
}

/** A flame that would run past the camera, cut short in front of it. */
function shortened(view: StageView, plume: StagePlume): StagePlume {
  const scratch: Projected = { x: 0, y: 0, depth: 0 };
  const near = projectPoint(view, ...plume.a, scratch).depth;
  const far = projectPoint(view, ...plume.b, scratch).depth;
  const least = Math.max(12, near * 0.4);
  if (far >= least || near <= least) {
    return plume;
  }
  const t = (near - least) / (near - far);
  const { a, b } = plume;
  return { ...plume, b: [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)] };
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
