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
import { LAUNCH_SWELL_SECONDS, SCORE_BAR_SECONDS } from '../../audio/soundBank';
import { gridMetres } from '../hangar/hangarFloor';
import type { HangarModel } from '../hangar/hangarModel';
import { HAULER_SCALE } from '../hangar/hero/haulerHero';
import type { DeckState, HeroMood } from '../hangar/hero/heroLight';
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

const ROCK_KEYS = ['rock-0', 'rock-1', 'rock-2', 'rock-3', 'rock-4', 'rock-5'] as const;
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
  /** 0..1 coverage of the hull and of its pad: the stage thins out as the launch reveals the world. */
  readonly alpha: number;
  readonly padAlpha: number;
  /** The chosen ship: it casts the key's shadow and shows in its deck. The other is a silhouette. */
  readonly chosen: boolean;
}

/** The foundry on the horizon. */
export interface StageLandmark {
  readonly place: StagePlace;
  readonly mood: HeroMood;
  readonly glow: number;
  readonly alpha: number;
}

/** A soft additive glow between two world points (one point for a round glow). */
export interface StageStreak {
  readonly a: readonly [number, number, number];
  readonly b: readonly [number, number, number];
  /** World radius of the glow. */
  readonly radius: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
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
  /**
   * A contact shadow: the decal darkens what lies under it by `intensity` instead of lighting
   * it, and lands on the pads after them, under the ships.
   */
  readonly shadow?: boolean;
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
  readonly rockAlpha: number;
  readonly ink: StageInk;
  readonly grids: readonly StageGridPlacement[];
  /** Where the world's contour floor sits on the stage: added to world floor coordinates. */
  readonly floor: { readonly x: number; readonly y: number };
  readonly decals: readonly StageDecal[];
  /** Light behind the models (haze and stars), drawn before them so everything covers it. */
  readonly backdrop: readonly StageStreak[];
  /** Light among the models: a hull hides whatever burns behind it. */
  readonly streaks: readonly StageStreak[];
  /** Strength of the deep star field: it drops out as the launch leaves the stage. */
  readonly starGain: number;
  /**
   * Weight of the view-facing rim on the rocks' silhouettes; it fades to 0 on the play
   * camera, where play's own outline rim takes over and the two lights agree exactly.
   */
  readonly fresnel: number;
  /**
   * 0..1 how much of the stage's own world (backdrop, stars, floor, pads) still covers the
   * screen. The launch's dive lowers it to 0 as the camera reaches the play view, so play's
   * live world, drawn under the stage on the same camera (`landing`), shows through.
   */
  readonly veil: number;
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
const PAD_GAP = 6.6;
/** How far to the right of straight behind the partner's pad stands, in radians. */
const PARTNER_BEARING = { wide: 0.22, compact: 0.09 } as const;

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
  /** Share of the mineral's own brightness: the one past the lens is a dark mass with a lit rim. */
  readonly shade?: number;
}

/** Rocks framed round the shot: far ones behind the pads, and one close past the lens. */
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
    sx: 0.67,
    sy: 0.31,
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
    sy: 0.12,
    compact: [0.98, 0.17],
    depth: 2.6,
    size: 30,
    spin: 0.12,
    axis: [0.2, 0.5, 0.9],
  },
  {
    mesh: 'rock-3',
    seed: 0xbe11a,
    material: 'rubble',
    sx: 0.05,
    sy: 0.27,
    compact: [0.2, 0.1],
    depth: 5,
    size: 34,
    spin: -0.24,
    axis: [0.7, 0.7, 0.1],
  },
  {
    mesh: 'rock-4',
    seed: 0x2c0de,
    material: 'rubble',
    sx: 1.03,
    sy: 1.02,
    compact: [1.1, 0.5],
    depth: 0.52,
    size: 21,
    spin: 0.05,
    axis: [0.5, 0.3, 0.8],
    shade: 0.28,
  },
  {
    mesh: 'rock-5',
    seed: 0x2c0de,
    material: 'ice',
    sx: 0.62,
    sy: 0.98,
    compact: [-0.02, 0.44],
    depth: 0.7,
    size: 7,
    spin: 0.15,
    axis: [0.1, 0.9, 0.3],
  },
];

/** A seeded random stream for the stage's scatter (motes, far stars): the same every visit. */
function scatter(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface NebulaBank {
  readonly sx: number;
  readonly sy: number;
  readonly depth: number;
  readonly size: number;
  readonly color: Readonly<Rgb>;
  readonly intensity: number;
}

/** Soft nebula banks behind the hangar, in GeoRoids' teal, deep blue and crystal violet. */
const NEBULA: readonly NebulaBank[] = [
  {
    sx: 0.62,
    sy: 0.18,
    depth: 7,
    size: 1.9,
    color: hexToRgb('#0E7490'),
    intensity: 0.07,
  },
  {
    sx: 0.88,
    sy: 0.08,
    depth: 8,
    size: 1.6,
    color: hexToRgb('#6D28D9'),
    intensity: 0.065,
  },
  {
    sx: 0.4,
    sy: 0.02,
    depth: 8,
    size: 1.5,
    color: hexToRgb('#1D4ED8'),
    intensity: 0.06,
  },
  {
    sx: 0.74,
    sy: 0.32,
    depth: 6,
    size: 1.1,
    color: hexToRgb('#14B8A6'),
    intensity: 0.045,
  },
  {
    sx: 1.02,
    sy: 0.46,
    depth: 7,
    size: 1.3,
    color: hexToRgb('#7C3AED'),
    intensity: 0.05,
  },
];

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
    size: 0.0016 + next() * 0.0022,
    intensity: 0.25 + next() * 0.6,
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
} as const;

/**
 * The shot's light. The chosen ship takes a hard key with little fill, so its form runs from
 * bright plates to near black; its pad's ring bounces teal onto the belly and the foundry warms
 * the far flank. The partner's is a silhouette: running lights, one thin rim, and air in front.
 */
const CHOSEN: HeroMood = {
  key: 1.6,
  fill: 0.24,
  rim: 1.1,
  warm: 1.8,
  mirror: 0.95,
  under: [0.42, 1.35, 1.2],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0,
};
const WAITING: HeroMood = {
  key: 0.3,
  fill: 0.14,
  rim: 1.6,
  warm: 0.5,
  mirror: 0.1,
  under: [0.06, 0.13, 0.17],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0.3,
};
/** Just before the ignition: only the pad ring and one rim still find the hull. */
const DARK: HeroMood = {
  key: 0.04,
  fill: 0.05,
  rim: 1.1,
  warm: 0.5,
  mirror: 0.12,
  under: [0.2, 0.7, 0.62],
  haze: [0.02, 0.05, 0.11],
  hazeShare: 0,
};
const FOUNDRY: HeroMood = {
  key: 0.32,
  fill: 0.5,
  rim: 0.6,
  warm: 2.6,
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
  keyTurn: 2.7,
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
  /**
   * Seconds from the ignition to the play camera: one bar of the score (`SCORE_BAR_SECONDS`),
   * which starts on the ignition, so the ship lands and the HUD arrives on the next downbeat.
   */
  dive: SCORE_BAR_SECONDS,
  /** The nose swings this close to the camera's bearing before the burn. */
  aim: 0.34,
  /** Share of the dive the ship takes to reach full speed: the camera keeps it in frame. */
  gather: 0.16,
  /** Shares of the dive between which the camera lets the ship pass and falls in behind it. */
  whip: [0.07, 0.3],
  /** Shares of the dive between which it climbs over the ship and turns north-up. */
  rise: [0.26, 0.74],
  chaseElevation: 0.42,
  chaseDistance: 4.6,
} as const;
export const LAUNCH_DONE = LAUNCH.hit + LAUNCH.dive;
/**
 * The world reveal, as shares of the dive: from `from` the stage's own world thins out and
 * play's live world (on the same camera) shows through, complete at `to`, before the ship
 * lands. The camera is already high over the ship by `from`, so the two floors agree.
 */
const REVEAL = { from: 0.44, to: 0.74 } as const;
/** Launch seconds after which play must be painting under the stage. */
export const REVEAL_AT = LAUNCH.hit + LAUNCH.dive * REVEAL.from;
/** How far the ship flies from its pad to where play puts it, in world units. */
const DIVE_OUT = 900 * STAGE_SCALE;
const DIVE_TURN = 520 * STAGE_SCALE;
/** The partner's ship follows this share of the dive behind, and this many hull radii out. */
const WINGMAN = { delay: 0.035, side: 2.2 } as const;

const SPIN_SECONDS = 0.8;
/** Bearing from the stage toward the resting camera. */
const TOWARD_CAMERA = Math.atan2(Math.cos(CAMERA.azimuth), Math.sin(CAMERA.azimuth));
/** A drag turns the ship by this much a pixel; let go, it keeps turning for about this long. */
const TURN = { perPixel: 0.0085, coastSeconds: 0.55, most: 9 } as const;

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
    anchorY: (hero.y + hero.height * (viewport.compact ? 0.68 : 0.68)) / viewport.height,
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
  private held = false;
  /** Floor-light rows the frame's ink carries; rebuilt every frame. */
  private readonly lights = new Float32Array(FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW);
  private arrival: StageArrival = DEFAULT_ARRIVAL;
  /** The arrival heading the ship turns toward, eased so a late spawn never snaps it. */
  private arrivalHeading = DEFAULT_ARRIVAL.heading;
  private path: DivePath | null = null;
  private lastHeading: number | null = null;
  private bank = 0;
  /** Where the engines lit. */
  private ignition: Vec3 | null = null;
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
    const since = seconds - this.spinAt - SPIN_SECONDS * 0.6;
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
    const middle = (PAD_GAP / 2) * HERO;
    const angle = bearing + Math.PI + carousel + (kit === 'scout' ? 0 : Math.PI);
    return [
      (Math.cos(bearing) + Math.cos(angle)) * middle,
      (Math.sin(bearing) + Math.sin(angle)) * middle,
    ];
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
    if (!this.held) {
      this.yaw = wrapAngle(this.yaw + this.yawSpeed * dt);
      this.yawSpeed *= Math.exp(-dt / TURN.coastSeconds);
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
    const dive = since < 0 ? 0 : clamp01(since / LAUNCH.dive);
    const diveEase = easeInOutCubic(dive);
    // The stage stays in shot while the camera chases the ship, then thins out as play's live
    // world shows through on the same camera.
    const veil = flight === null ? 1 : 1 - smooth((dive - REVEAL.from) / (REVEAL.to - REVEAL.from));
    const burst = since < 0 ? 0 : Math.exp(-since / 0.07);

    const heroes: StageHero[] = [];
    const streaks: StageStreak[] = [];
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
      let glow = (0.35 + 0.5 * lit) * (1 + flicker) + (chosen ? flare * 1.4 : 0);
      let burn = 0;
      if (chosen && flight !== null) {
        glow = lerp(glow, 2.4, spool ** 2) + 0.2 * spool * Math.sin(flight * 61);
        if (since >= 0) {
          pose = this.flyingPose(kit, pose, dive, dt);
          burn = lerp(0.35, 1 + 1.1 * Math.exp(-since / 0.4), 1 - diveEase);
          glow = lerp(0.9, 2.6, 1 - diveEase);
        }
      } else if (!chosen && since >= 0) {
        const late = clamp01(dive - WINGMAN.delay);
        if (late > 0 && this.path) {
          pose = this.wingmanPose(pose, late);
          burn = 1.1;
          glow = 2.4;
        }
      } else if (chosen && launch !== null) {
        glow = 2;
      }
      const ship = heroModel(place, pose);
      // Swung away from the front, a ship falls back into silhouette and air.
      const away = chosen ? 0 : smooth((dive - 0.02) / 0.12);
      const idle = blendMood(WAITING, CHOSEN, Math.max(lit, away * 0.7));
      const lights = blendMood(
        idle,
        DARK,
        chosen ? dark * (1 - smooth(since / 0.12)) : dark * (1 - away)
      );
      const glint = 1 + (chosen ? flare * 1.6 : 0);
      const mood: HeroMood = {
        ...lights,
        mirror: lights.mirror * glint,
        // The burst rakes the hull's edges from behind; the dive settles on play's plain light.
        rim: lights.rim * (1 + (chosen ? burst * 2.2 : 0)),
        under: chosen
          ? (lights.under.map((v) => v * (1 + flare) * (1 - 0.9 * diveEase)) as unknown as Rgb)
          : lights.under,
        fill: lerp(lights.fill, 0.9, diveEase),
      };
      const stowed =
        0.24 * (chosen ? smooth((dive - 0.02) / 0.1) : smooth((dive - WINGMAN.delay - 0.04) / 0.1));
      const ringOut = arrived === null || !chosen ? 0 : Math.exp(-arrived / 0.4);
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
          ...blendMood(blendMood(WAITING, CHOSEN, lit), DARK, dark),
          // Darker than what stands on it, so the ship is what the eye finds.
          key: lerp(0.1, 0.62, lit) * (1 - 0.8 * dark),
          under: [0, 0, 0],
        },
        deck: {
          spacing: gridMetres(kit).spacing,
          ringRadius: arrived === null ? 1.05 : 0.2 + 1.7 * easeOut(arrived / 0.7, 3),
          ringStrength: (arrived === null ? 0 : ringOut) + 0.4 * lit * (0.4 + spool),
        },
        // The partner's ship thins out with the stage; the pilot's own flies on into play.
        alpha: chosen ? 1 : veil,
        padAlpha: veil,
        chosen,
      });

      for (const throat of this.throats[kit]) {
        const nozzle = toStage(place, ship, throat.at);
        const tail = toStage(place, ship, [throat.at[0] - 1, throat.at[1], throat.at[2]]);
        const width = throat.radius * pose.scale;
        const alpha = chosen ? 1 : veil;
        const reach = pose.scale;
        const behind = (length: number): [number, number, number] => [
          nozzle[0] + ((tail[0] - nozzle[0]) / reach) * length,
          nozzle[1] + ((tail[1] - nozzle[1]) / reach) * length,
          nozzle[2] + ((tail[2] - nozzle[2]) / reach) * length,
        ];
        // At idle only the throat glows, a small hot core in the bell. The burn is the launch's.
        const core = behind(0.03 * pose.scale);
        streaks.push({
          a: core,
          b: core,
          radius: width * 0.95,
          color: LOOKS.engine,
          intensity: 0.34 * glow * alpha,
        });
        if (burn > 0) {
          const long = pose.scale * (0.7 + 1.5 * burn);
          streaks.push(
            {
              a: core,
              b: behind(long),
              radius: width * 1.5,
              color: LOOKS.engine,
              intensity: 0.42 * Math.min(1.4, burn) * alpha,
            },
            {
              a: core,
              b: behind(long * 0.5),
              radius: width * 0.6,
              color: LOOKS.flameCore,
              intensity: 0.9 * Math.min(1.2, burn) * alpha,
            }
          );
        }
        if (chosen && burst > 0.01) {
          // The ignition: a bloom left hanging where the bells lit, behind the hull, which cuts
          // its shape out of it and flies off.
          this.ignition ??= behind(pose.scale * 0.35);
          const strength = burst / this.throats[kit].length;
          streaks.push(
            {
              a: this.ignition,
              b: this.ignition,
              radius: pose.scale * (0.9 + 1.3 * (1 - burst)),
              color: LOOKS.engine,
              intensity: 1.1 * strength,
            },
            {
              a: this.ignition,
              b: this.ignition,
              radius: pose.scale * 0.55,
              color: LOOKS.flameCore,
              intensity: 1.2 * strength,
            }
          );
        }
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
          intensity: (0.3 * ringGain + 0.25 * spool * lit) * veil,
        },
        {
          x: pad[0],
          y: pad[1],
          z: 0.5,
          ring: 0,
          width: 3 * HERO,
          color: chosen ? CREW_LOOK.local.identity : CREW_LOOK.teammate.identity,
          intensity: 0.1 * ringGain * veil,
        }
      );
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
      const marked = (0.12 + 0.88 * lit * lit) * (1 - spool) * veil;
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
      { seconds, drift, veil },
      { backdrop, streaks, decals, floorLight }
    );
    const rocks = veil > 0.01 ? this.driftingRocks(viewport, rest, drift) : [];
    if (since >= 0 && veil > 0.01) {
      this.rushPast(dive, veil, streaks);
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
    const far = this.padAt(other, carousel, viewport.compact);
    const tag = projectPoint(view, far[0], far[1], DECK + HERO * 0.7, this.projected);

    return {
      view,
      light: turnedLight(view.lightFrame, CAMERA.keyTurn * (1 - smooth(dive / 0.6))),
      heroes,
      foundry,
      rocks,
      rockAlpha: veil,
      ink: {
        focusX: lerp(focus[0], shipAt[0], diveEase),
        focusY: lerp(focus[1], shipAt[1], diveEase),
        fadeRadius: lerp(1000, 2400, diveEase) * STAGE_SCALE,
        ringX: home[0],
        ringY: home[1],
        ringRadius: since > 0 ? since * 1100 * STAGE_SCALE : 0,
        ringWidth: 70 * STAGE_SCALE,
        ringStrength: since > 0 ? 1.5 * Math.exp(-since * 1.6) * veil : 0,
        alpha: veil,
        lights: this.lights,
        lightCount,
      },
      floor: { x: floorX, y: floorY },
      grids,
      decals,
      streaks,
      backdrop,
      starGain: veil,
      fresnel: 1 - diveEase,
      veil,
      landing,
      partner: { x: tag.x, y: tag.y },
    };
  }

  /** The foundry on the horizon with its fire, the haze and stars behind it, and the dust. */
  private setPieces(
    viewport: StageViewport,
    rest: StagePose,
    { seconds, drift, veil }: { seconds: number; drift: number; veil: number },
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
    const bearing = TOWARD_CAMERA + Math.PI + (compact ? -0.12 : -0.2);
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
    if (veil > 0.01) {
      const size = place.scale;
      const melt: [number, number, number] = [place.x, place.y, FOUNDRY_MELT.height * size];
      out.floorLight(place.x, place.y, 9 * HERO, 0.8 * veil, LOOKS.ember);
      out.decals.push(
        {
          x: place.x,
          y: place.y,
          z: 0.5,
          ring: 0,
          width: 3.2 * size,
          color: LOOKS.fire,
          intensity: 0.5 * flame * veil,
        },
        {
          x: place.x,
          y: place.y,
          z: 0.5,
          ring: 0,
          width: 8 * size,
          color: LOOKS.ember,
          intensity: 0.13 * veil,
        }
      );
      out.backdrop.push(
        {
          a: [melt[0], melt[1], melt[2] * 1.4],
          b: [melt[0], melt[1], melt[2] * 1.4],
          radius: 3.4 * size,
          color: LOOKS.fire,
          intensity: 0.3 * flame * veil,
        },
        {
          a: melt,
          b: [melt[0], melt[1], melt[2] * 5],
          radius: 1.3 * size,
          color: LOOKS.ember,
          intensity: 0.16 * flame * veil,
        }
      );
      out.streaks.push(
        {
          a: [melt[0], melt[1], melt[2] * 1.05],
          b: [melt[0], melt[1], melt[2] * 1.5],
          radius: 0.55 * size,
          color: LOOKS.ember,
          intensity: 0.6 * flame * veil,
        },
        {
          a: [melt[0], melt[1], melt[2] * 1.02],
          b: [melt[0], melt[1], melt[2] * 1.2],
          radius: 0.3 * size,
          color: LOOKS.gold,
          intensity: 0.85 * flame * veil,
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
          intensity: 0.9 * Math.sin(Math.PI * life) * veil,
        });
      }
      const ray = (sx: number, sy: number, depth: number) =>
        stageRayPoint(rest, width, height, sx, sy, depth * rest.distance);
      for (const bank of NEBULA) {
        const at = ray(bank.sx, compact ? bank.sy * 0.6 : bank.sy, bank.depth);
        out.backdrop.push({
          a: at,
          b: at,
          radius: rest.distance * bank.size,
          color: bank.color,
          intensity: bank.intensity * veil,
        });
      }
      for (const star of FAR_STARS) {
        const at = ray(star.sx, compact ? star.sy * 0.55 : star.sy, star.depth);
        const twinkle = motion ? 0.75 + 0.25 * Math.sin(seconds * star.rate + star.phase) : 1;
        out.backdrop.push({
          a: at,
          b: at,
          radius: rest.distance * star.depth * star.size,
          color: LOOKS.star,
          intensity: star.intensity * twinkle * veil,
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
          intensity: 0.4 * Math.sin(Math.PI * rise) * veil,
        });
      }
    }
    return { place, mood: FOUNDRY, glow: 1.1 * flame, alpha: veil };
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
      const look = mineralLook(item.material);
      return {
        mesh: item.mesh,
        model: modelMatrix(normal, size, at[0], at[1], at[2] + bob),
        normal,
        identity: look.identity,
        albedo: look.albedo * (item.shade ?? 1),
        gloss: look.gloss,
        // The mineral's steady core light: ice and crystal shine from inside.
        glow: look.core,
        mineral: rockMineralId(item.material),
      };
    });
  }

  /** Dust along the flight path, drawn out into speed lines, and the belt's light on the floor. */
  private rushPast(dive: number, veil: number, streaks: StageStreak[]): void {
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
        intensity: 0.7 * rush.intensity * near * Math.min(1, speed) * veil,
      });
    }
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
  private wingmanPose(pad: HullPose, dive: number): HullPose {
    const at = pathAt(this.path as DivePath, flown(dive));
    const size = Math.hypot(at.tx, at.ty) || 1;
    const join = smooth(dive / 0.3);
    const side = WINGMAN.side * HERO;
    const heading = Math.atan2(at.ty, at.tx);
    return {
      x: lerp(pad.x, at.x + (at.ty / size) * side, join),
      y: lerp(pad.y, at.y - (at.tx / size) * side, join),
      z: pad.z + HERO * 0.5 * smooth(dive / 0.1) * (1 - join) + HERO * 0.2 * join,
      heading: lerpAngle(pad.heading, heading, join),
      roll: -0.35 * Math.sin(Math.PI * join),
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
    const spool = clamp01(flight / LAUNCH.hit) ** 2 * (1 - smooth(dive / 0.12));
    const shake = HERO * 0.012 * spool;
    const held: StagePose = {
      ...drifting,
      targetX: drifting.targetX + shake * Math.sin(flight * 53),
      targetY: drifting.targetY + shake * Math.sin(flight * 41 + 1),
      targetZ: lerp(drifting.targetZ, shipAt[2], push) + shake * Math.sin(flight * 37 + 2),
      distance: drifting.distance * lerp(1, 0.94, push),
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
    const pull = smooth((dive - 0.24) / 0.76);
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
