/**
 * The hangar stage's camera, motion and effects (art canon, "Menu stage";
 * feel.md, "Hangar exploded view"). A perspective camera looks down on the
 * hero model from 20° to 70°; the player turns the model on its turntable,
 * tilts the camera inside that band and brings it in close with the wheel or
 * a pinch, and an idle drift turns the model when they let
 * go. Exploding unlatches each mount in turn and sends its parts out along the
 * mount axis with a slight overshoot, each clamp letting go with a flash, a few sparks and a
 * puff of vapour; a module pointed at lifts and lights, and a selected one is framed close by the camera from
 * the side that shows it best. Fitting a module leaves the others floating: the camera frames its
 * station and its mount on the hull together, the old hardware lets go and is hoisted off, and the
 * new one runs down its beam and locks home with a clunk, a flash and a kick. It stays there until
 * the camera turns to another module or the whole open ship. A module held up for comparison is the
 * real part, with a thin rim and one scan line run over it, while the fitted one waits on the hull.
 * Reassembly drives every part home, each seating with a
 * flash at its own mount and a spray of sparks that cool, fall and bounce on the
 * deck, and the last one lands with a shake and a shockwave across it, the hull dropping on its
 * struts and coming back up once. Off their mounts the engines are cold; once the last module seats
 * they fire a one-second test burn, each drive with a plume of its own shape and color. The bay's
 * lights drop for it while the ship keeps her key and her rim comes up, so she and her flame are
 * the brightest things in the room; smoke rolls out over the turntable, lit by the engines, and
 * hangs behind; then the lights come up as she turns back to her three-quarter view and settles to
 * an idle. The hangar opens on a short push in as the turntable brings the ship round. The bay's
 * tug and drone leave while the hull is open: nothing moves behind its parts and their labels.
 *
 * Time is passed in by the caller (milliseconds on the page's animation
 * clock), so a frame is a pure function of the timeline and the input.
 */

import type { LoadoutSlot, ShipModuleId } from '../../../shared/loadout';
import { enginePlume } from '../scene/enginePlume';
import { facetHash, KEY_LIGHT, type Rgb } from '../scene/shading';
import { type HangarFire, plumeShape } from './hangarFire';
import {
  buildDrone,
  buildTug,
  type HangarModel,
  mountOf,
  STAGE_FLOOR_Z,
  type StagePart,
} from './hangarModel';
import { DRONE_LAMP, DRONE_LIGHTS } from './hero/drone';
import {
  HELD,
  HERO_LIGHT,
  type HeroLamp,
  type HeroMood,
  LAMP_OUT,
  OPEN_MOOD,
} from './hero/heroLight';
import type { KeyView } from './hero/heroRaster';
import { HERO_FLOATS } from './hero/heroShape';
import { AXIS_NAME_CORNERS, BAY_LAMPS, PEDESTAL, STEAM_VENTS, WELD } from './hero/stageSet';

type Vec3 = [number, number, number];

/** Where the camera stands to a module it frames. */
interface ModuleView {
  /** How far to the left of the camera's own line (it looks along +y) the mount points, against 1 toward it. */
  readonly across: number;
  /** Degrees above the deck. */
  readonly above: number;
}

/**
 * A wing lies across the view, its leading edge and plating to the key, and an engine shows its
 * flank: down its bell there is only the dark.
 */
const SLOT_VIEWS: Record<LoadoutSlot, ModuleView> = {
  hull: { across: 3.6, above: 38 },
  engine: { across: -2.1, above: 30 },
  laser: { across: -0.45, above: 34 },
  towRig: { across: -0.45, above: 34 },
  scanner: { across: -0.45, above: 32 },
};

/** The modules whose best side their slot's own view would hide: a reel's face, a disc's windows, a ring of fins. */
const MODULE_VIEWS: Partial<Record<ShipModuleId, ModuleView>> = {
  'engine-vane': { across: -0.9, above: 32 },
  'tow-standard': { across: 0.8, above: 34 },
  'tow-heavy': { across: 0.6, above: 30 },
  'tow-longline': { across: -2.4, above: 26 },
  'scan-quick': { across: -0.45, above: 21 },
};

/**
 * Where the camera stands to see a module run home: its station and the mount it leaves empty side
 * by side, so an axis that points at the camera from the slot's own view lies across this one.
 */
const FIT_VIEWS: Record<LoadoutSlot, ModuleView> = {
  hull: { across: 3.6, above: 38 },
  engine: { across: -2.1, above: 30 },
  laser: { across: -0.45, above: 30 },
  towRig: { across: -1.8, above: 32 },
  scanner: { across: -1.8, above: 30 },
};

const HANGAR_MOTION = {
  /** Each part's flight out. Mounts unlatch one after another, port before starboard. */
  explodeMs: 430,
  /** Its clamp lets go with a flash and a few sparks, then the line it held vents this long. */
  releaseFlashMs: 150,
  releaseLight: 2.2,
  ventMs: 900,
  slotStaggerMs: 55,
  sideStaggerMs: 18,
  /** easeOutBack overshoot: the parts swing past their station and settle back. */
  overshoot: 2.4,
  /** Every part home, accelerating into its seat. */
  assembleMs: 270,
  assembleStaggerMs: 45,
  /** After seating, a part recoils into the hull by this share of its travel and springs back. */
  settle: 0.05,
  settleMs: 120,
  seatFlashMs: 170,
  /** The longest an ember lives; most die sooner. */
  sparkMs: 1150,
  ringMs: 620,
  shakeMs: 260,
  shakePx: 3.5,
  seatShakePx: 1.2,
  /** A hovered module rises this many CSS pixels: far enough to read at a glance as picked. */
  hoverLiftPx: 30,
  hoverEaseMs: 100,
  /**
   * A fit, all of it inside the clear stage. The camera starts for its new framing; the old part
   * lets go, thrown `swapThrow` model units off its mount, and is hoisted out at the top; the new
   * one swings in from the open side at the right to the station, or is there already if it was held
   * up. It draws back `swapHang` units, then the beam pulls it home with a clunk, a flash at the
   * joint and a kick of the camera.
   */
  swapUnlatchMs: 110,
  swapOutMs: 380,
  swapThrow: 0.13,
  swapInDelayMs: 170,
  swapInMs: 400,
  swapPullMs: 300,
  swapHang: 0.07,
  swapSwing: 0.5,
  /** It is seen home this long before the camera closes on it, and this long before another is held up. */
  fitHoldMs: 800,
  fitGlanceMs: 320,
  /** Share of the clear rect that a fit, and then the seated module, may fill. */
  fitFill: 0.84,
  /** The camera keeps this much of the hull behind the mount in view, model units. */
  fitHull: 0.3,
  seatedFill: 0.7,
  dockKickPx: 3.6,
  dockKickMs: 190,
  /** The bay's tug crosses this often, from this far off to this far off, on this line behind the ship. */
  tugMs: 19000,
  tugLane: 5.2,
  tugY: 2.55,
  /** With the hull open the tug drives on this many times as fast, out of sight, and waits there. */
  tugHurry: 8,
  /** The drone flies off over this long, and this far: across, aft and up. */
  droneLeaveMs: 750,
  droneLeaves: [2.8, 0.8, 0.7],
  fovDegrees: 36,
  minElevation: (20 * Math.PI) / 180,
  maxElevation: (70 * Math.PI) / 180,
  /** Idle turntable drift, radians per second: from the opening view the nose sweeps past the player. */
  driftPerSecond: -0.13,
  /** With the modules out the turntable only sways about its view, this share of the drift. */
  sway: 0.4,
  /** A name on the deck comes up or goes out over this long. */
  nameMs: 260,
  swayMs: 2600,
  /** Loose modules ride their fields: how far they bob, and how fast. */
  bob: 0.006,
  bobMs: 900,
  /** A module held up for comparison comes up in this long, and the fitted one goes home for it in this. */
  ghostMs: 130,
  yieldMs: 240,
  /** A bright line runs over it once in this long, and on past its far end by `scanPast`. */
  scanMs: 480,
  scanPast: 0.7,
  /** The work lamp swings this far either side of its mount, radians, on this period. */
  lampSwing: 1.1,
  lampMs: 2100,
  /** How hard the swinging lamp catches the hull's edges. */
  lampRim: 0.4,
  /** Drift resumes this long after the player last turned the model. */
  driftResumeMs: 3000,
  /** The turntable gathers speed, and loses it, on this time constant. */
  driftEaseMs: 1100,
  /** After a refit the ship holds its pose this long: the burn and a look at the result. */
  driftHoldMs: 2600,
  /** Share of the camera's distance its framing may be out by before it moves again. */
  frameSlack: 0.022,
  /** Share of the clear rect the framed ship may fill. */
  fill: 0.9,
  /** The camera eases its framing on this time constant. */
  frameEaseMs: 220,
  /**
   * The wheel and a pinch bring the camera closer, down to this near the middle of what it frames,
   * in model units: the ship's rivets, or one module's. It eases there on its own time constant.
   */
  nearestShip: 1.15,
  nearestModule: 0.62,
  zoomEaseMs: 110,
  /** Opening the hull, or choosing a module, is one move of the camera and the turntable. */
  glideMs: 540,
  /** The chosen part is brought inside the clear rect this early in the move, and stays there. */
  holdMs: 170,
  /** A callout comes up over this long once its part and the camera have come to rest. */
  tagMs: 180,
  /** A selected module fills this share of the clear rect; the hull stands round it. */
  selectFill: 0.86,
  /** The three-quarter view every subject arrives at. */
  homeYaw: -0.6,
  /** The view a refit closes on: tail quarter toward the player, so the test burn shows. */
  burnYaw: 0.42,
  burnTurnMs: 210,
  /** With the lights coming up behind the burn, she turns back to her three-quarter view. */
  homeDelayMs: 1350,
  /** The opening shot: how far back the camera starts, and how far the turntable turns. */
  openDistance: 1.55,
  openYaw: 0.75,
  openEaseMs: 380,
  /** Engine throat heat with the modules off their mounts, as a share of idle, and its ease. */
  coldThroat: 0.16,
  throatEaseMs: 180,
  /** The test burn after the last seat: its delay, rise, hold and decay, and its peak over idle. */
  igniteDelayMs: 90,
  igniteRiseMs: 110,
  igniteHoldMs: 720,
  igniteDecayMs: 260,
  ignitePeak: 1.5,
  /** A drive's bell, in radii of the light in its throat. */
  bellWide: 2.6,
  /** The last seat drops the hull on its struts this far and this fast; it comes back once, this much past. */
  strutDrop: 0.09,
  strutDropMs: 60,
  strutRiseMs: 170,
  strutSettleMs: 210,
  strutRebound: 0.24,
  /** What the burn throws on the hull and the deck. */
  burnLight: 15,
  burnReach: 0.75,
  /** The camera stands back this far aft of the engines for it, then pushes in, model units. */
  burnRoom: 0.42,
  seatLight: 1.5,
  seatReach: 0.3,
  /** Smoke rolling off the burn: how long it takes to thin out, how thick it is and what light it takes. */
  smokeMs: 2400,
  smokeCover: 0.55,
  smokeLight: 1.7,
  smokeReach: 0.55,
  /**
   * The bay's lights drop to `duskLevel` as the last module seats, so the burn is the light on the
   * deck and the hull, and come up again behind it.
   */
  duskMs: 170,
  duskLevel: 0.3,
  dawnMs: 420,
  /** The room dims, the ship does not: she keeps her key, and gains this much fill and rim. */
  duskFill: 1.5,
  duskRim: 1.6,
  /** From here up the camera looks down on the ship: a pool of light comes up round her, full at the top. */
  poolFrom: (42 * Math.PI) / 180,
  poolKey: 0.3,
  poolLight: 0.2,
  /** The snap drives the smoke lying on the turntable out over its lip. */
  deckMs: 2900,
  deckCover: 0.8,
} as const;

export interface StageView {
  /** World to clip, column-major. */
  readonly viewProjection: Float32Array;
  /** Camera rotation into shading axes: x right, y down, z toward the viewer. Column-major. */
  readonly toShade: Float32Array;
  readonly width: number;
  readonly height: number;
  readonly yaw: number;
  /** Screen shake, CSS pixels. */
  readonly shakeX: number;
  readonly shakeY: number;
  /** CSS pixels per world unit at one unit of view depth. */
  readonly focalPx: number;
  /** The camera, world axes, with the screen's right, up and toward-the-viewer directions. */
  readonly eye: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly back: Vec3;
}

export interface PartPose {
  /** Model matrix: offset, pop scale about the anchor, then yaw. Column-major. */
  readonly model: Float32Array;
  /** 0..1 selection light, on to 2 as its edges burn under the pointer, or a part only held up for comparison (`HELD`). */
  readonly highlight: number;
  /** 0..1 seat or swap flash. */
  readonly flash: number;
  /** 0..1 how far out the part is. */
  readonly out: number;
}

/** A soft additive light between two world points (one point for a round glow). */
export interface StageGlow {
  readonly a: Vec3;
  readonly b: Vec3;
  /** World radius. */
  radius: number;
  readonly color: Rgb;
  intensity: number;
}

export interface HangarFrame {
  readonly view: StageView;
  readonly poses: readonly PartPose[];
  readonly glows: readonly StageGlow[];
  readonly glowCount: number;
  /** The test burn's plumes and smoke, farthest first. */
  readonly fires: readonly HangarFire[];
  readonly key: KeyView;
  /** Engine throat heat this frame, 1 at a bright idle. */
  readonly heat: number;
  /** The bay's light on the model: a work lamp swings across it. */
  readonly mood: HeroMood;
  /** How bright the bay behind the model stands, 1 with its lights up. */
  readonly bay: number;
  /** The burn's light, or a seat's flash, whichever is brighter. */
  readonly lamp: HeroLamp;
  /**
   * 0..1 light of each axis's name on the deck: they burn only under a whole ship, never behind
   * loose modules, and one that a panel would cut off goes out first.
   */
  readonly names: readonly number[];
  /** The snap's shockwave across the deck. */
  readonly ring: { readonly radius: number; readonly strength: number };
}

/**
 * A moment the hangar voices: the hull opening, each mount letting go, the
 * servo pulling the modules home (timed so its thunk lands on the last seat)
 * and each module seating.
 */
export type StageEvent =
  | { readonly kind: 'open' }
  | { readonly kind: 'unlatch'; readonly slot: LoadoutSlot | null; readonly order: number }
  /** A swapped-in module clunking onto its mount. */
  | { readonly kind: 'dock'; readonly slot: LoadoutSlot | null }
  | { readonly kind: 'servo' }
  /** The engines lighting after the last seat. */
  | { readonly kind: 'ignite'; readonly engine: ShipModuleId | null }
  | { readonly kind: 'seat'; readonly slot: LoadoutSlot | null; readonly last: boolean };

/** How long before the last seat the servo's sound starts, so its thunk lands on it. */
const SERVO_LEAD_MS = 290;

function easeOutBack(t: number, overshoot: number): number {
  const u = t - 1;
  return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
}

function easeInCubic(t: number): number {
  return t * t * t;
}

function easeInOut(t: number): number {
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number): number {
  const u = 1 - t;
  return 1 - u * u * u;
}

/** Where a part in a swap is: off its place along its mount's axis, across the screen and up it, and turned. */
interface SwapPlace {
  /** Model units. */
  axis: number;
  /** Shares of the way out of the clear stage to the right, and out at the top. */
  across: number;
  rise: number;
  turn: number;
}

/** The old part's way out: the clamp throws it off, and the hoist has it. */
function leavingPath(t: number): SwapPlace {
  const { swapThrow, swapSwing } = HANGAR_MOTION;
  const hoist = t * t * (0.35 + 0.65 * t);
  return {
    axis: swapThrow * easeOutCubic(Math.min(1, t / 0.4)),
    across: 0,
    rise: hoist,
    turn: -0.6 * swapSwing * hoist,
  };
}

/** The new part's way to where the beam takes it: in from the side, or back a little from its station. */
function arrivingPath(t: number, inHand: boolean): SwapPlace {
  const { swapHang, swapSwing } = HANGAR_MOTION;
  if (inHand) {
    return { axis: -swapHang * (1 - easeInOut(t)), across: 0, rise: 0, turn: 0 };
  }
  const far = 1 - easeOutCubic(t);
  return { axis: 0, across: far, rise: 0.14 * far, turn: swapSwing * far };
}

/** How far the hull hangs over its rest on its struts, `age` ms after the last seat. */
function strutTravel(age: number): number {
  const { strutDrop, strutDropMs, strutRiseMs, strutSettleMs, strutRebound } = HANGAR_MOTION;
  if (age < 0) {
    return 0;
  }
  if (age < strutDropMs) {
    return -strutDrop * easeOutCubic(age / strutDropMs);
  }
  const rising = (age - strutDropMs) / strutRiseMs;
  if (rising < 1) {
    return strutDrop * ((1 + strutRebound) * easeInOut(rising) - 1);
  }
  const settling = clamp01((age - strutDropMs - strutRiseMs) / strutSettleMs);
  return strutDrop * strutRebound * (1 - easeInOut(settling));
}

const SEATED: SwapPlace = { axis: 0, across: 0, rise: 0, turn: 0 };

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

/** One part's run from `from` to `to` (0 home, 1 out). */
interface PartRun {
  from: number;
  to: number;
  start: number;
  duration: number;
}

interface PartState {
  hover: number;
  run: PartRun;
  seatAt: number;
  /** When its clamp last let go of it. */
  releaseAt: number;
  /** A swap in progress: 1 on its way in and home, -1 leaving for good. */
  swap: 0 | 1 | -1;
  swapAt: number;
  /** It was at its station already, held up to compare, when it was fitted. */
  inHand: boolean;
  /** Held up for comparison: the fitted part whose mount this one borrows, and since when. */
  over: PartState | null;
  heldAt: number;
  /** 0..1 how far this part has gone home, to leave its station to the one held up over it. */
  yielded: number;
}

/** A camera distance for each edge of the clear rect: right, left, top, bottom. */
type Edges = [number, number, number, number];

type PosedPart = { -readonly [Key in keyof PartPose]: PartPose[Key] };

/** Pixels a name on the deck keeps from a panel before it goes out. */
const NAME_MARGIN = 10;
const SPARKS_PER_SEAT = 15;
const SPARKS_PER_RELEASE = 6;
/** The last seat's own: more sparks, and bits of scale knocked off the mounts. */
const SPARKS_LAST = 14;
const BITS_LAST = 7;
const VENT_PUFFS = 6;
const DECK_PUFFS = 40;
/** Gravity on a spark, and what it keeps of its speed after the deck, model units and ms. */
const SPARK_FALL = 0.0000032;
const SPARK_BOUNCE = 0.38;
/** Pieces a bright spark's path is drawn in, so it curves. */
const SPARK_PIECES = 4;
const SMOKE_PUFFS = 14;
export const MAX_GLOWS = 1024;
/** A spark cools from white through orange to a dull ember. */
const SPARK_COLOR: Rgb = [1, 0.74, 0.42];
const EMBER_COLOR: Rgb = [1, 0.3, 0.08];
const IGNITION_COLOR: Rgb = [0.94, 0.98, 1];
const STEEL_COLOR: Rgb = [0.62, 0.68, 0.76];
const SEAT_COLOR: Rgb = [1, 0.66, 0.3];
const WARM_LAMP: Rgb = [1, 0.62, 0.28];
const COOL_LAMP: Rgb = [0.45, 0.85, 1];
const POOL_COLOR: Rgb = [0.62, 0.78, 0.9];

/** Half the camera's view, up and down, at one unit of depth. */
function tanHalfFov(): number {
  return Math.tan((HANGAR_MOTION.fovDegrees * Math.PI) / 360);
}

function hash01(a: number, b: number): number {
  return facetHash(a, b) / 4294967296;
}

/** Cool vapour, and a welding arc. */
const STEAM_COLOR: Rgb = [0.55, 0.68, 0.8];
const ARC_COLOR: Rgb = [0.62, 0.8, 1];
const RELEASE_COLOR: Rgb = [0.86, 0.95, 1];
const STEAM_PUFFS = 7;
/** The crew and their tug are drawn this much over their size, so they read behind the ship. */
const TUG_SIZE = 1.25;
/** Puffs of light to one of its headlamps' cones. */
const TUG_BEAM = 9;
const WELD_SPARKS = 10;
/** The welder works in bursts: this often, for this share of the time. */
const WELD_MS = 5200;
const WELD_SHARE = 0.34;

function scaled(color: Readonly<Rgb>, by: number): Rgb {
  return [color[0] * by, color[1] * by, color[2] * by];
}

function brighter(a: HeroLamp, b: HeroLamp): HeroLamp {
  return Math.max(...b.color) > Math.max(...a.color) ? b : a;
}

/** Settled on the stage: no run, no swap, no light. */
function resting(out: 0 | 1): PartState {
  return {
    hover: 0,
    run: { from: out, to: out, start: -Infinity, duration: 1 },
    seatAt: -Infinity,
    releaseAt: -Infinity,
    swap: 0,
    swapAt: -Infinity,
    inHand: false,
    over: null,
    heldAt: -Infinity,
    yielded: 0,
  };
}

/** The camera's aim and how far back it stands. */
interface Framing {
  readonly at: Vec3;
  readonly distance: number;
}

/** One timed move of the camera and the turntable to a new framing. */
interface Glide {
  readonly start: number;
  readonly from: Framing;
  readonly yaw: number;
  /** How far the turntable turns. */
  readonly turn: number;
  readonly elevation: number;
  /** How far the camera rises. */
  readonly rise: number;
}

/** How far through a glide the camera is: away at once, and soft at the end. */
function easeGlide(t: number): number {
  return 0.35 * t * t * (3 - 2 * t) + 0.65 * easeOutCubic(t);
}

const HOME_ELEVATION = (32 * Math.PI) / 180;

export class HangarStage {
  /**
   * The mounted model, then any part still flying off after a swap, then the
   * parts held up for comparison, then the bay's traffic. A new array whenever it
   * changes.
   */
  parts: readonly StagePart[] = [];
  private states: PartState[] = [];
  private explodedState = false;
  /** The view the camera last turned to, and whether the player has turned the model since. */
  private facing: string | null = null;
  private byHand = false;
  /** The camera's height with no module chosen: the player's own. */
  private restElevation = HOME_ELEVATION;
  private finalSeatAt = -Infinity;
  /** When the last swapped-in module lands on its mount. */
  private dockAt = -Infinity;
  /** Until when the camera keeps a fit's station and mount in view; null once it has closed on the module. */
  private fitUntil: number | null = null;
  /** What to hold up as soon as the fit that is running has been seen. */
  private nextCompared: { readonly model: HangarModel | null } | null = null;
  /** Moments to voice, by stage time; `lead` is how much sooner, in real ms, a sound must start. */
  private pending: { at: number; lead?: number; event: StageEvent }[] = [];
  private yaw: number = HANGAR_MOTION.homeYaw;
  /** The view the refit opens to: every mount clear of its neighbours. */
  private openYaw: number = HANGAR_MOTION.homeYaw;
  elevation = HOME_ELEVATION;
  private lastTurnAt = -Infinity;
  private lastFrameAt: number | null = null;
  hovered: number | null = null;
  /** A module lit from outside the stage (the pointer on its row in the slot list). */
  hoverSlot: LoadoutSlot | null = null;
  private selected: LoadoutSlot | null = null;
  private yawGoal: number | null = null;
  /** When the turntable brings a freshly closed ship back to her opening view; Infinity for never. */
  private homeAt = Infinity;
  /** From the last seat until she stands at that view again. */
  private closing = false;
  /** How far back the next frame starts the camera, as a multiple of its framing; null leaves it. */
  private pullBack: number | null = null;
  /** The opening shot is running, on its own slower ease. */
  private opening = false;
  private readonly vp = new Float32Array(16);
  private poses: PosedPart[] = [];
  private readonly glowPool: StageGlow[] = [];
  private glowCount = 0;
  /** How many times closer than its framing the camera is, and is going; the pan is a share of its distance. */
  private closer = { zoom: 1, across: 0, rise: 0 };
  private closerGoal = { zoom: 1, across: 0, rise: 0 };
  /** The part of the canvas the panels leave clear, in CSS pixels; null is all of it. */
  focus: { x: number; y: number; width: number; height: number } | null = null;
  private camera = { x: 0, y: 0, z: 0, distance: 0 };
  /** Where the camera is going, and what that framing was worked out for. */
  private goal: (Framing & { of: string }) | null = null;
  private glide: Glide | null = null;
  private glideEnd = -Infinity;
  private movingUntil = -Infinity;
  identity: Rgb = [0.37, 0.92, 0.83];
  /** Engine throat heat at idle. */
  glow = 0.8;
  /** Share of the idle heat the throats hold now. */
  private lit = 1;
  /** How far a part pointed at rises off its mount, 0..1: not at all once the camera frames one. */
  private lifting = 1;
  /** Room the camera keeps aft of the engines while they burn, model units. */
  private burnRoom = 0;
  private readonly names: number[] = AXIS_NAME_CORNERS.map(() => 0);
  /** The turntable's idle speed now, as a share of the full drift. */
  private spin = 0;
  /** Where the bay's tug is on its lane, 0..1, and how far the drone has flown off. */
  private tugShare = 0.33;
  private droneGone = 0;

  /** `inBay` is false for a still picture of a model alone: no traffic, lamps or steam behind it. */
  constructor(
    private readonly reducedMotion: () => boolean,
    private readonly inBay = true
  ) {
    for (let i = 0; i < MAX_GLOWS; i++) {
      this.glowPool.push({ a: [0, 0, 0], b: [0, 0, 0], radius: 0, color: [0, 0, 0], intensity: 0 });
    }
  }

  /**
   * Mount a new model. A part whose module changed is swapped: the old one
   * flies off, the new one runs home from its station, and every other part keeps its place.
   * Returns whether anything swapped.
   */
  setModel(model: HangarModel, now: number): boolean {
    const reduced = this.reducedMotion();
    this.openYaw = model.openYaw ?? HANGAR_MOTION.homeYaw;
    const before = new Map<string, { part: StagePart; state: PartState }>();
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      if (state.swap !== -1 && state.over === null && part.slot !== 'traffic') {
        before.set(`${part.slot}:${part.side}`, { part, state });
      }
    }
    const station = this.explodedState ? 1 : 0;
    const { swapInDelayMs, swapInMs, swapPullMs } = HANGAR_MOTION;
    const home = now + swapInDelayMs + swapInMs + swapPullMs;
    const leaving: { part: StagePart; state: PartState }[] = [];
    const swapped = new Set<LoadoutSlot | null>();
    const states = model.parts.map((part): PartState => {
      const old = before.get(`${part.slot}:${part.side}`);
      if (old && (old.part === part || part.travel === 0)) {
        return old.state;
      }
      if (!old) {
        return resting(part.travel > 0 ? station : 0);
      }
      swapped.add(mountOf(part));
      const state = resting(0);
      state.hover = old.state.hover;
      if (!reduced) {
        const { swapHang, swapUnlatchMs } = HANGAR_MOTION;
        state.swap = 1;
        state.inHand = this.heldUpOver(old.part) === part;
        state.swapAt = now + swapInDelayMs;
        const from = 1 + swapHang / part.travel;
        state.run = { from, to: 0, start: state.swapAt + swapInMs, duration: swapPullMs };
        state.seatAt = home;
        const swapAt = now + swapUnlatchMs;
        leaving.push({
          part: old.part,
          state: { ...old.state, swap: -1, swapAt, releaseAt: swapAt },
        });
      }
      return state;
    });
    if (swapped.size > 0) {
      for (const slot of swapped) {
        this.pending.push({ at: reduced ? now : home, event: { kind: 'dock', slot } });
      }
      this.dockAt = home;
      if (!reduced) {
        this.movingUntil = home + HANGAR_MOTION.dockKickMs;
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    this.mount([
      ...model.parts.map((part, index) => ({ part, state: states[index] as PartState })),
      ...leaving,
      ...(this.inBay ? [buildDrone(), buildTug()] : []).map((part) => ({
        part,
        state: resting(0),
      })),
    ]);
    if (this.explodedState && swapped.has(this.selected)) {
      this.stepBack();
      this.byHand = false;
      if (!reduced) {
        this.fitUntil = home + HANGAR_MOTION.fitHoldMs;
        this.movingUntil = this.fitUntil;
      }
      this.faceSubject();
    }
    return swapped.size > 0;
  }

  /** Put these parts on the stage, each with where it has got to. */
  private mount(cast: readonly { part: StagePart; state: PartState }[]): void {
    this.parts = cast.map((each) => each.part);
    this.states = cast.map((each) => each.state);
    this.poses = cast.map(() => ({
      model: new Float32Array(16),
      highlight: 0,
      flash: 0,
      out: 0,
    }));
    this.hovered = null;
  }

  /**
   * Hold a candidate module up on its mount: `model` is the ship as it would
   * be with it fitted, or null to put the fitted hardware back. While a fit is still on its way
   * home it waits.
   */
  compare(model: HangarModel | null): void {
    const seenAt = this.dockAt + HANGAR_MOTION.fitGlanceMs;
    if (this.fitUntil !== null && (this.lastFrameAt ?? 0) < seenAt) {
      this.nextCompared = { model };
      return;
    }
    this.nextCompared = null;
    this.holdUp(model);
  }

  private holdUp(model: HangarModel | null): void {
    const cast = this.parts
      .map((part, index) => ({ part, state: this.states[index] as PartState }))
      .filter(({ state }) => state.over === null);
    const ghosts: typeof cast = [];
    for (const part of model?.parts ?? []) {
      if (part.travel === 0 || cast.some((each) => each.part === part)) {
        continue;
      }
      const same = cast.filter(
        (each) => each.part.slot === part.slot && each.state.swap !== -1 && each.part.travel > 0
      );
      const fitted = same.find((each) => each.part.side === part.side) ?? same[0];
      if (fitted) {
        ghosts.push({
          part,
          state: { ...resting(0), over: fitted.state, heldAt: this.lastFrameAt ?? 0 },
        });
      }
    }
    if (ghosts.length > 0 || cast.length < this.parts.length) {
      this.mount([...cast, ...ghosts]);
      if (!this.byHand) {
        this.faceSubject();
      }
    }
  }

  /** The candidate over one fitted part, which can be bigger than it. */
  private heldUpOver(fitted: StagePart): StagePart | null {
    const over = this.states[this.parts.indexOf(fitted)];
    return this.parts.find((_, index) => (this.states[index] as PartState).over === over) ?? null;
  }

  /** Clear the stage: the next model appears seated, with nothing in flight. */
  clear(): void {
    this.parts = [];
    this.states = [];
    this.poses = [];
    this.pending.length = 0;
    this.homeAt = Infinity;
    this.closing = false;
    this.explodedState = false;
    this.finalSeatAt = -Infinity;
    this.dockAt = -Infinity;
    this.fitUntil = null;
    this.nextCompared = null;
    this.selected = null;
    this.facing = null;
    this.hovered = null;
    this.camera.distance = 0;
    this.goal = null;
    this.glide = null;
    this.lit = 1;
    this.stepBack();
    this.closer = { ...this.closerGoal };
  }

  /** Bring the camera back to its whole framing. */
  private stepBack(): void {
    this.closerGoal = { zoom: 1, across: 0, rise: 0 };
  }

  /** How much closer than its framing the camera may go, 1 and up. */
  private get closest(): number {
    const { nearestModule, nearestShip } = HANGAR_MOTION;
    const nearest = this.selected === null ? nearestShip : nearestModule;
    return Math.max(1, this.camera.distance / nearest);
  }

  /**
   * Go `factor` times closer, or back out below 1, holding still what lies `across` and `rise`
   * CSS pixels from the middle of the clear rect; `height` is the stage's.
   */
  zoom(factor: number, across: number, rise: number, height: number): void {
    const from = this.closerGoal;
    const zoom = Math.min(this.closest, Math.max(1, from.zoom * factor));
    const perPixel = (2 * tanHalfFov()) / Math.max(1, height);
    const step = perPixel * (1 / from.zoom - 1 / zoom);
    this.closerGoal = { zoom, across: from.across + across * step, rise: from.rise + rise * step };
  }

  /**
   * A new subject's entrance: the camera starts back and pushes in while the
   * turntable brings it round to its three-quarter view. `share` is how much of
   * the hangar's full opening shot it gets.
   */
  arrive(share: number): void {
    this.yaw = HANGAR_MOTION.homeYaw;
    this.yawGoal = null;
    this.glide = null;
    if (this.reducedMotion()) {
      return;
    }
    this.pullBack = 1 + (HANGAR_MOTION.openDistance - 1) * share;
    this.opening = true;
    this.yawGoal = this.yaw;
    this.yaw -= HANGAR_MOTION.openYaw * share;
  }

  /** How far the last seat's ignition has flared, 0..1. */
  private ignition(now: number): number {
    const t = now - this.finalSeatAt - HANGAR_MOTION.igniteDelayMs;
    if (this.explodedState || t <= 0 || this.reducedMotion()) {
      return 0;
    }
    const { igniteRiseMs: rise, igniteHoldMs: hold, igniteDecayMs: decay } = HANGAR_MOTION;
    // A cough as it catches, then it stands steady and dies away.
    return t < rise
      ? t / rise
      : t < rise + hold
        ? 0.86 + 0.14 * Math.cos((t - rise) / 55) * Math.exp((rise - t) / 260)
        : 0.86 * Math.exp((rise + hold - t) / decay);
  }

  /** Whether the ship is opening, closing, swapping or being brought round. */
  moving(now: number): boolean {
    return (
      this.yawGoal !== null ||
      this.homeAt < Infinity ||
      this.glide !== null ||
      now < this.movingUntil
    );
  }

  /** Whether every part, the camera and the last seat's effects have come to rest. */
  atRest(now: number): boolean {
    return (
      this.goal !== null &&
      !this.moving(now) &&
      Math.abs(this.camera.distance / this.goal.distance - 1) < 0.005 &&
      Math.abs(this.closer.zoom / this.closerGoal.zoom - 1) < 0.005 &&
      now >= this.finalSeatAt + HANGAR_MOTION.ringMs
    );
  }

  /** Drop the parts a swap has finished with. */
  private retire(now: number): void {
    const keep = this.states.map(
      (state) => state.swap !== -1 || now - state.swapAt < HANGAR_MOTION.swapOutMs
    );
    if (keep.every(Boolean)) {
      return;
    }
    this.parts = this.parts.filter((_, index) => keep[index] === true);
    this.states = this.states.filter((_, index) => keep[index] === true);
    this.poses = this.poses.filter((_, index) => keep[index] === true);
    this.hovered = null;
  }

  get exploded(): boolean {
    return this.explodedState;
  }

  get selectedSlot(): LoadoutSlot | null {
    return this.selected;
  }

  /** Select a module's slot; the camera frames it and the turntable brings it round. */
  select(slot: LoadoutSlot | null): void {
    if (slot === this.selected) {
      return;
    }
    const turned = this.byHand;
    this.selected = slot;
    this.stepBack();
    this.facing = null;
    this.byHand = false;
    this.fitUntil = null;
    this.nextCompared = null;
    this.floatAgain(this.lastFrameAt ?? 0);
    if (slot === null || this.leadPart() === null) {
      // Closing the refit clears the choice too, and its own turn must finish.
      if (this.explodedState) {
        this.glideTo(turned ? this.yaw : this.openYaw, this.restElevation);
      }
      return;
    }
    this.faceSubject();
  }

  /** With the hull open, a module just fitted goes back out to its station as the camera turns away from it. */
  private floatAgain(now: number): void {
    if (!this.explodedState) {
      return;
    }
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      if (part.travel === 0 || !this.stands(state) || state.run.to === 1) {
        continue;
      }
      const slot = mountOf(part);
      this.pending = this.pending.filter(({ event }) => event.kind !== 'dock');
      const from = Math.min(1, this.progress(state, now));
      state.swap = 0;
      state.seatAt = -Infinity;
      if (this.reducedMotion()) {
        state.run = { ...resting(1).run };
        continue;
      }
      state.run = { from, to: 1, start: now, duration: HANGAR_MOTION.explodeMs };
      state.releaseAt = now;
      this.movingUntil = now + HANGAR_MOTION.explodeMs;
      if (!this.pending.some(({ event }) => event.kind === 'unlatch' && event.slot === slot)) {
        this.pending.push({ at: now, event: { kind: 'unlatch', slot, order: 0 } });
      }
    }
  }

  /** The chosen slot's module, or the one held up over it, and how far out the camera looks for it. */
  private subject(): { part: StagePart; out: number } | null {
    const lead = this.explodedState ? this.leadPart() : null;
    if (lead === null) {
      return null;
    }
    const heldUp = this.heldUpOver(lead);
    const state = this.states[this.parts.indexOf(lead)] as PartState;
    return { part: heldUp ?? lead, out: heldUp === null ? state.run.to : 1 };
  }

  /** Bring the chosen slot's module, or the one held up over it, round to the view that shows it best. */
  private faceSubject(): void {
    const subject = this.subject();
    const id = subject?.part.moduleId ?? null;
    const view = subject?.out === 0 ? 'home' : id;
    if (this.selected === null || subject === null || id === null || view === this.facing) {
      return;
    }
    this.facing = view;
    const lead = subject.part;
    const { across, above } =
      subject.out === 0
        ? FIT_VIEWS[this.selected]
        : (MODULE_VIEWS[id] ?? SLOT_VIEWS[this.selected]);
    // Every engine points aft, wherever on the ship it hangs.
    const [x, y] =
      this.selected === 'engine'
        ? [-1, 0]
        : [
            lead.anchor[0] + lead.axis[0] * lead.travel,
            lead.anchor[1] + lead.axis[1] * lead.travel,
          ];
    this.glideTo(Math.atan2(-1, across) - Math.atan2(y, x || 1e-6), (above * Math.PI) / 180);
  }

  /** Move the camera to its next framing in one timed glide while the model turns to `yaw`. */
  private glideTo(yaw: number, elevation: number): void {
    this.yawGoal = null;
    this.opening = false;
    if (this.reducedMotion()) {
      this.yaw = yaw;
      this.elevation = elevation;
      return;
    }
    const { x, y, z, distance } = this.camera;
    const delta = yaw - this.yaw;
    this.glide = {
      start: this.lastFrameAt ?? 0,
      from: { at: [x, y, z], distance },
      yaw: this.yaw,
      turn: Math.atan2(Math.sin(delta), Math.cos(delta)),
      elevation: this.elevation,
      rise: elevation - this.elevation,
    };
  }

  /** The part the camera frames for the selected slot: the centreline one, or the port one of a pair. */
  private leadPart(): StagePart | null {
    if (this.selected === null) {
      return null;
    }
    const parts = this.parts.filter(
      (part, index) =>
        mountOf(part) === this.selected && this.stands(this.states[index] as PartState)
    );
    return parts.find((part) => part.side === 0) ?? parts.find((part) => part.side === 1) ?? null;
  }

  /** Whether a part is fitted: neither leaving after a swap nor only held up for comparison. */
  private stands(state: PartState): boolean {
    return state.swap !== -1 && state.over === null;
  }

  /** Turn to `yaw` the short way round. */
  private turnTo(yaw: number): void {
    const delta = yaw - this.yaw;
    this.yawGoal = this.yaw + Math.atan2(Math.sin(delta), Math.cos(delta));
  }

  /** Start or reverse the explode; returns whether anything changed. */
  setExploded(exploded: boolean, now: number): boolean {
    if (exploded === this.explodedState) {
      return false;
    }
    this.explodedState = exploded;
    this.stepBack();
    this.fitUntil = null;
    this.nextCompared = null;
    this.pending.length = 0;
    this.homeAt = Infinity;
    this.closing = false;
    const reduced = this.reducedMotion();
    const ranks = this.staggerRanks();
    let lastEnd = now;
    if (exploded) {
      this.pending.push({ at: now, event: { kind: 'open' } });
      if (this.selected === null) {
        this.glideTo(this.openYaw, this.elevation);
      }
    }
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      if (part.travel === 0 || !this.stands(state)) {
        continue;
      }
      const current = this.progress(state, now);
      const rank = ranks[index] ?? { slot: 0, side: 0, first: true };
      const delay = exploded
        ? rank.slot * HANGAR_MOTION.slotStaggerMs + rank.side * HANGAR_MOTION.sideStaggerMs
        : rank.slot * HANGAR_MOTION.assembleStaggerMs;
      const duration = exploded ? HANGAR_MOTION.explodeMs : HANGAR_MOTION.assembleMs;
      state.run = {
        from: reduced ? (exploded ? 1 : 0) : current,
        to: exploded ? 1 : 0,
        start: reduced ? -Infinity : now + delay,
        duration: duration * Math.max(0.35, exploded ? 1 - current : current),
      };
      // One still on its way in is taken from where it is.
      state.swap = 0;
      const slot = mountOf(part);
      this.movingUntil = Math.max(this.movingUntil, now + delay + state.run.duration);
      if (exploded) {
        state.releaseAt = now + delay;
        if (rank.side === 0 || rank.first) {
          this.pending.push({
            at: now + delay,
            event: { kind: 'unlatch', slot, order: rank.slot },
          });
        }
      } else {
        const end = now + delay + state.run.duration;
        state.seatAt = reduced ? now : end;
        lastEnd = Math.max(lastEnd, state.seatAt);
      }
    }
    if (!exploded) {
      this.glide = null;
      this.finalSeatAt = lastEnd;
      if (!reduced && this.parts.some((part) => mountOf(part) === 'engine')) {
        this.turnTo(HANGAR_MOTION.burnYaw);
        this.homeAt = lastEnd + HANGAR_MOTION.homeDelayMs;
        this.closing = true;
      }
      this.pending.push({ at: lastEnd, lead: SERVO_LEAD_MS, event: { kind: 'servo' } });
      if (!reduced) {
        this.pending.push({
          at: lastEnd + HANGAR_MOTION.igniteDelayMs,
          event: {
            kind: 'ignite',
            engine: this.parts.find((part) => mountOf(part) === 'engine')?.moduleId ?? null,
          },
        });
      }
      const slots = new Map<LoadoutSlot | null, number>();
      for (const [index, part] of this.parts.entries()) {
        if (part.travel > 0) {
          const at = (this.states[index] as PartState).seatAt;
          slots.set(mountOf(part), Math.max(slots.get(mountOf(part)) ?? -Infinity, at));
        }
      }
      for (const [slot, at] of slots) {
        this.pending.push({ at, event: { kind: 'seat', slot, last: at >= lastEnd } });
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    return true;
  }

  /**
   * Events whose moment has come. `rate` is how fast the stage's clock runs
   * against real time (1 unless a slow machine holds it back): sounds play in
   * real time, so one that leads its picture starts later on a slower clock.
   */
  drain(now: number, rate: number): StageEvent[] {
    const due: StageEvent[] = [];
    this.pending = this.pending.filter(({ at, lead = 0, event }) => {
      if (at - lead * rate > now) {
        return true;
      }
      due.push(event);
      return false;
    });
    return due;
  }

  /** Stagger rank per part: mounts in slot order; port, then centreline, then starboard. */
  private staggerRanks(): { slot: number; side: number; first: boolean }[] {
    const slotOrder: (LoadoutSlot | null)[] = [];
    for (const part of this.parts) {
      const slot = mountOf(part);
      if (part.travel > 0 && !slotOrder.includes(slot)) {
        slotOrder.push(slot);
      }
    }
    const seen = new Set<LoadoutSlot | null>();
    return this.parts.map((part) => {
      const slot = mountOf(part);
      const first = !seen.has(slot);
      seen.add(slot);
      return {
        slot: Math.max(0, slotOrder.indexOf(slot)),
        side: part.side === 1 ? 0 : part.side === 0 ? 1 : 2,
        first,
      };
    });
  }

  /** How far out a part is: overshooting on the way out, recoiling once it seats. */
  private progress(state: PartState, now: number): number {
    const run = state.run;
    if (run.from === run.to) {
      return run.to;
    }
    if (now < run.start) {
      return run.from;
    }
    const t = clamp01((now - run.start) / run.duration);
    if (run.to > run.from) {
      return run.from + (run.to - run.from) * easeOutBack(t, HANGAR_MOTION.overshoot);
    }
    if (t < 1) {
      return run.from * (1 - easeInCubic(t));
    }
    const u = (now - run.start - run.duration) / HANGAR_MOTION.settleMs;
    return u < 1 ? -HANGAR_MOTION.settle * Math.sin(Math.PI * u) : 0;
  }

  /** How far out a part stands: home while another is held up at its station, which stands there itself. */
  private outNow(state: PartState, now: number): number {
    if (state.over !== null) {
      return this.explodedState ? 1 : this.progress(state.over, now);
    }
    return this.progress(state, now) * (1 - easeInOut(state.yielded));
  }

  /**
   * How far back the camera must stand for one part to touch each edge of the clear rect, in the
   * order right, left, top and bottom; `need` holds the most any part has asked for so far. The
   * rect's half width and height are `kx` and `ky` at one unit of depth, `travel` is how far
   * out the part is, and `yaw` how far the model is turned.
   */
  private ask(
    need: Edges,
    part: Pick<StagePart, 'slot' | 'axis' | 'corners'>,
    travel: number,
    kx: number,
    ky: number,
    yaw = this.yaw
  ): void {
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    const [ce, se] = [Math.cos(this.elevation), Math.sin(this.elevation)];
    const aft = mountOf(part) === 'engine' ? this.burnRoom : 0;
    for (const corner of part.corners) {
      const x = corner[0] + part.axis[0] * travel - aft;
      const y = corner[1] + part.axis[1] * travel;
      const z = corner[2] + part.axis[2] * travel;
      const across = cy * x - sy * y;
      const away = sy * x + cy * y;
      const toward = z * se - away * ce;
      const rise = away * se + z * ce;
      need[0] = Math.max(need[0], toward + across / kx);
      need[1] = Math.max(need[1], toward - across / kx);
      need[2] = Math.max(need[2], toward + rise / ky);
      need[3] = Math.max(need[3], toward - rise / ky);
    }
  }

  /**
   * The camera's aim and distance: the closest it can stand with every part
   * inside the clear rect where the parts are going, or, for a selected
   * module, with that module, or the one held up over it, filling most of it. A fit is framed with
   * its station and its mount both in, and a ship turning home with room for all of the turn.
   */
  private framing(tanX: number, tanY: number): Framing {
    const subject = this.subject();
    const fitting = subject !== null && this.fitUntil !== null;
    const { fill: whole, selectFill, fitFill, seatedFill } = HANGAR_MOTION;
    const fill =
      subject === null ? whole : fitting ? fitFill : subject.out === 0 ? seatedFill : selectFill;
    const [kx, ky] = [tanX * fill, tanY * fill];
    const need: Edges = [-Infinity, -Infinity, -Infinity, -Infinity];
    if (subject) {
      const { part, out } = subject;
      this.ask(need, part, part.travel * out, kx, ky);
      if (fitting) {
        this.ask(need, part, part.travel, kx, ky);
        // And the hull round the mount it leaves empty.
        const mount = { slot: part.slot, axis: part.axis, corners: [part.seam] };
        this.ask(need, mount, -HANGAR_MOTION.fitHull, kx, ky);
      }
    } else {
      const yaws = this.turnHome();
      for (const [index, part] of this.parts.entries()) {
        if (this.stands(this.states[index] as PartState) && part.slot !== 'traffic') {
          for (const yaw of yaws) {
            this.ask(need, part, this.explodedState ? part.travel : 0, kx, ky, yaw);
          }
        }
      }
    }
    if (!Number.isFinite(need[0])) {
      return { at: [0, 0, 0], distance: 4 };
    }
    // Aim where opposite edges need the same distance, so the model is centred and as large as fits.
    return this.aimed(
      (kx * (need[0] - need[1])) / 2,
      (ky * (need[2] - need[3])) / 2,
      Math.max(subject === null ? 1 : 0.8, (need[0] + need[1]) / 2, (need[2] + need[3]) / 2)
    );
  }

  /** The turns the whole ship is framed for: hers now, and all she passes on her way home from a refit. */
  private turnHome(): readonly number[] {
    const home = HANGAR_MOTION.homeYaw;
    if (this.explodedState || !this.closing) {
      return [this.yaw];
    }
    return [0, 0.25, 0.5, 0.75, 1].map((share) => this.yaw + (home - this.yaw) * share);
  }

  /** The framing that looks `across` and `rise` from the model's centre. */
  private aimed(across: number, rise: number, distance: number): Framing {
    return {
      at: [across, rise * Math.sin(this.elevation), rise * Math.cos(this.elevation)],
      distance,
    };
  }

  /**
   * Where the camera is on its way to `goal`. The part just chosen is brought inside the clear
   * rect in the first moments and held there, however the ship turns under it.
   */
  private glideFraming(glide: Glide, goal: Framing, now: number, tanX: number, tanY: number) {
    const share = easeGlide(clamp01((now - glide.start) / HANGAR_MOTION.glideMs));
    const mix = (from: number, to: number) => from + (to - from) * share;
    const [se, ce] = [Math.sin(this.elevation), Math.cos(this.elevation)];
    let across = mix(glide.from.at[0], goal.at[0]);
    let rise = mix(
      glide.from.at[1] * se + glide.from.at[2] * ce,
      goal.at[1] * se + goal.at[2] * ce
    );
    let distance = mix(glide.from.distance, goal.distance);
    const subject = this.subject();
    if (subject !== null) {
      const { part } = subject;
      const need: Edges = [-Infinity, -Infinity, -Infinity, -Infinity];
      const state = this.states[this.parts.indexOf(part)] as PartState;
      const out = state.over === null ? Math.max(0, this.progress(state, now)) : 1;
      this.ask(need, part, part.travel * out, tanX, tanY);
      const hold = easeOutCubic(clamp01((now - glide.start) / HANGAR_MOTION.holdMs));
      const within = (value: number, low: number, high: number) =>
        value + (Math.min(high, Math.max(low, value)) - value) * hold;
      distance = within(
        distance,
        Math.max((need[0] + need[1]) / 2, (need[2] + need[3]) / 2),
        Infinity
      );
      across = within(across, tanX * (need[0] - distance), tanX * (distance - need[1]));
      rise = within(rise, tanY * (need[2] - distance), tanY * (distance - need[3]));
    }
    return this.aimed(across, rise, distance);
  }

  /**
   * The framing the camera eases to. While only the turntable moves it holds
   * the last one until the model would drift noticeably off centre or out of
   * its margin, so the bay behind stands still and is not drawn again.
   */
  private cameraGoal(
    focus: { x: number; y: number; width: number; height: number },
    tanX: number,
    tanY: number
  ): Framing {
    const next = this.framing(tanX, tanY);
    const of = [
      this.explodedState,
      this.selected,
      this.subject()?.out,
      this.fitUntil !== null,
      this.closing,
      this.elevation,
      focus.x,
      focus.y,
      focus.width,
      focus.height,
      tanX,
    ].join();
    const slack = HANGAR_MOTION.frameSlack * next.distance;
    const held = this.goal;
    if (
      this.glide !== null ||
      held?.of !== of ||
      Math.abs(held.distance - next.distance) > slack ||
      Math.hypot(...next.at.map((value, axis) => value - (held.at[axis] as number))) > slack
    ) {
      this.goal = { ...next, of };
      return next;
    }
    return held;
  }

  /** Where the camera stands for this frame: its framing, brought as much closer as the player asked. */
  private closeUp(dt: number, tanX: number, tanY: number, reduced: boolean) {
    const goal = this.closerGoal;
    goal.zoom = Math.min(goal.zoom, this.closest);
    // The close view never leaves what the whole one showed.
    const slack = 1 - 1 / goal.zoom;
    goal.across = Math.min(tanX * slack, Math.max(-tanX * slack, goal.across));
    goal.rise = Math.min(tanY * slack, Math.max(-tanY * slack, goal.rise));
    const ease = reduced ? 1 : 1 - Math.exp(-dt / HANGAR_MOTION.zoomEaseMs);
    const at = this.closer;
    at.zoom *= (goal.zoom / at.zoom) ** ease;
    at.across += (goal.across - at.across) * ease;
    at.rise += (goal.rise - at.rise) * ease;
    const { x, y, z, distance } = this.camera;
    const rise = at.rise * distance;
    return {
      x: x + at.across * distance,
      y: y + rise * Math.sin(this.elevation),
      z: z + rise * Math.cos(this.elevation),
      distance: distance / at.zoom,
    };
  }

  turn(dx: number, dy: number, now: number): void {
    // Close in, a drag moves what is under it about as far as it did from afar.
    this.yaw += (dx * 0.009) / this.closerGoal.zoom ** 0.7;
    this.yawGoal = null;
    this.glide = null;
    this.spin = 0;
    this.elevation = Math.min(
      HANGAR_MOTION.maxElevation,
      Math.max(HANGAR_MOTION.minElevation, this.elevation + dy * 0.006)
    );
    this.lastTurnAt = now;
    this.homeAt = Infinity;
    this.closing = false;
    this.byHand = true;
    if (this.selected === null) {
      this.restElevation = this.elevation;
    }
  }

  private nextGlow(): StageGlow | null {
    if (this.glowCount >= MAX_GLOWS) {
      return null;
    }
    return this.glowPool[this.glowCount++] as StageGlow;
  }

  private addGlow(
    a: Readonly<Vec3>,
    b: Readonly<Vec3>,
    radius: number,
    color: Readonly<Rgb>,
    intensity: number
  ): void {
    const glow = intensity > 0.003 ? this.nextGlow() : null;
    if (!glow) {
      return;
    }
    glow.a[0] = a[0];
    glow.a[1] = a[1];
    glow.a[2] = a[2];
    glow.b[0] = b[0];
    glow.b[1] = b[1];
    glow.b[2] = b[2];
    glow.radius = radius;
    glow.color[0] = color[0];
    glow.color[1] = color[1];
    glow.color[2] = color[2];
    glow.intensity = intensity;
  }

  /** Advance drift and easing, then pose every part and light the stage for this frame. */
  frame(now: number, width: number, height: number): HangarFrame {
    const dt = this.lastFrameAt === null ? 0 : Math.min(100, now - this.lastFrameAt);
    this.lastFrameAt = now;
    this.retire(now);
    const reduced = this.reducedMotion();
    if (this.fitUntil !== null && now >= this.fitUntil) {
      // Seen home, the module has the camera close on it.
      this.fitUntil = null;
      if (!this.byHand) {
        this.glideTo(this.yaw, this.elevation);
      }
    }
    if (this.nextCompared !== null && now >= this.dockAt + HANGAR_MOTION.fitGlanceMs) {
      const { model } = this.nextCompared;
      this.nextCompared = null;
      this.holdUp(model);
    }
    if (this.glide) {
      const share = easeGlide(clamp01((now - this.glide.start) / HANGAR_MOTION.glideMs));
      this.yaw = this.glide.yaw + this.glide.turn * share;
      this.elevation = this.glide.elevation + this.glide.rise * share;
      this.lastTurnAt = now;
    }
    if (now >= this.homeAt) {
      this.homeAt = Infinity;
      this.turnTo(HANGAR_MOTION.homeYaw);
      this.opening = true;
    }
    if (this.yawGoal !== null) {
      const ease = reduced
        ? 1
        : 1 - Math.exp(-dt / (this.opening ? HANGAR_MOTION.openEaseMs : HANGAR_MOTION.burnTurnMs));
      this.yaw += (this.yawGoal - this.yaw) * ease;
      this.elevation += (this.restElevation - this.elevation) * ease;
      if (Math.abs(this.yawGoal - this.yaw) < 1e-3) {
        this.yawGoal = null;
        this.closing &&= this.homeAt < Infinity;
      }
      this.lastTurnAt = now;
    }
    const drifting =
      !reduced &&
      this.yawGoal === null &&
      this.glide === null &&
      now - this.lastTurnAt > HANGAR_MOTION.driftResumeMs &&
      now - this.finalSeatAt > HANGAR_MOTION.driftHoldMs &&
      this.hovered === null &&
      this.hoverSlot === null &&
      this.selected === null &&
      this.closerGoal.zoom < 1.02;
    const sway = this.explodedState
      ? HANGAR_MOTION.sway * Math.cos((now - this.lastTurnAt) / HANGAR_MOTION.swayMs)
      : 1;
    this.spin +=
      ((drifting ? sway : 0) - this.spin) * (1 - Math.exp(-dt / HANGAR_MOTION.driftEaseMs));
    this.yaw += (HANGAR_MOTION.driftPerSecond * this.spin * dt) / 1000;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const toWorld = (model: Float32Array, p: Readonly<Vec3>, out: Vec3): Vec3 => {
      out[0] =
        (model[0] as number) * p[0] +
        (model[4] as number) * p[1] +
        (model[8] as number) * p[2] +
        (model[12] as number);
      out[1] =
        (model[1] as number) * p[0] +
        (model[5] as number) * p[1] +
        (model[9] as number) * p[2] +
        (model[13] as number);
      out[2] =
        (model[2] as number) * p[0] +
        (model[6] as number) * p[1] +
        (model[10] as number) * p[2] +
        (model[14] as number);
      return out;
    };

    const { igniteDelayMs, igniteRiseMs, igniteHoldMs } = HANGAR_MOTION;
    this.burnRoom =
      !reduced &&
      !this.explodedState &&
      now < this.finalSeatAt + igniteDelayMs + igniteRiseMs + igniteHoldMs
        ? HANGAR_MOTION.burnRoom
        : 0;
    const focus = this.focus ?? { x: 0, y: 0, width, height };
    const tanHalf = tanHalfFov();
    const tanX = (tanHalf * focus.width) / Math.max(1, height);
    const tanY = (tanHalf * focus.height) / Math.max(1, height);
    const goal = this.cameraGoal(focus, tanX, tanY);
    if (this.pullBack !== null) {
      const [x, y, z] = goal.at;
      this.camera = {
        x,
        y,
        z,
        distance: goal.distance * this.pullBack,
      };
      this.pullBack = null;
    }
    this.opening &&= this.yawGoal !== null;
    const frameEase = this.opening ? HANGAR_MOTION.openEaseMs : HANGAR_MOTION.frameEaseMs;
    const eased = this.glide ? this.glideFraming(this.glide, goal, now, tanX, tanY) : goal;
    const ease =
      this.glide || this.camera.distance === 0 || reduced ? 1 : 1 - Math.exp(-dt / frameEase);
    this.camera.x += (eased.at[0] - this.camera.x) * ease;
    this.camera.y += (eased.at[1] - this.camera.y) * ease;
    this.camera.z += (eased.at[2] - this.camera.z) * ease;
    this.camera.distance += (eased.distance - this.camera.distance) * ease;
    if (this.glide && now - this.glide.start >= HANGAR_MOTION.glideMs) {
      this.glide = null;
      this.glideEnd = now;
    }
    const shift: [number, number] = [
      ((focus.x + focus.width / 2) / Math.max(1, width)) * 2 - 1,
      1 - ((focus.y + focus.height / 2) / Math.max(1, height)) * 2,
    ];
    const camera = this.closeUp(dt, tanX, tanY, reduced);
    const axes = viewProjection(this.elevation, camera, width, height, shift, this.vp);
    const focalPx = height / (2 * tanHalf);
    const unitsPerPx = camera.distance / focalPx;

    // How far a part in a swap goes to be out of sight: past the canvas's right edge, or its top.
    const exitRight = (width - focus.x - focus.width * 0.05) * unitsPerPx;
    const exitTop = (focus.y + focus.height * 0.95) * unitsPerPx;

    // Shake: a nudge per seat, a real jolt when the last part lands.
    let shakeAmount = 0;
    if (!reduced && !this.explodedState) {
      const sinceFinal = now - this.finalSeatAt;
      if (sinceFinal >= 0 && sinceFinal < HANGAR_MOTION.shakeMs) {
        const k = 1 - sinceFinal / HANGAR_MOTION.shakeMs;
        shakeAmount = HANGAR_MOTION.shakePx * k * k;
      }
    }

    // A swapped-in module lands: one short kick, down and back, that rings out.
    const sinceDock = now - this.dockAt;
    const kick =
      !reduced && sinceDock >= 0 && sinceDock < HANGAR_MOTION.dockKickMs
        ? HANGAR_MOTION.dockKickPx *
          (1 - sinceDock / HANGAR_MOTION.dockKickMs) ** 2 *
          Math.cos(sinceDock * 0.075)
        : 0;

    // The throats go cold as the modules leave, and light again once the last one seats.
    const flare = this.ignition(now);
    const throat =
      this.explodedState || now < this.finalSeatAt + HANGAR_MOTION.igniteDelayMs
        ? HANGAR_MOTION.coldThroat
        : 1;
    this.lit = reduced
      ? throat
      : throat + (this.lit - throat) * Math.exp(-dt / HANGAR_MOTION.throatEaseMs);
    const idle = this.glow * this.lit;

    this.glowCount = 0;
    let lamp = LAMP_OUT;
    const throats: Vec3[] = [];
    const fires: HangarFire[] = [];
    const struts = reduced || this.explodedState ? 0 : strutTravel(now - this.finalSeatAt);
    let burning = LAMP_OUT.color;
    const scratch: Vec3 = [0, 0, 0];
    const scratchB: Vec3 = [0, 0, 0];
    const held = new Set(this.states.map((state) => state.over));
    const settle = reduced ? 1 : dt / HANGAR_MOTION.hoverEaseMs;
    this.lifting = clamp01(this.lifting + (this.selected === null ? settle : -settle));
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      if (part.slot === 'traffic') {
        const pose = this.poses[index] as PosedPart;
        if (part === buildTug()) {
          this.driveTug(now, dt, reduced, pose, toWorld);
        } else {
          this.flyDrone(now, dt, reduced, pose, toWorld);
        }
        continue;
      }
      const slot = mountOf(part);
      if (state.over === null && state.swap !== -1) {
        const step = reduced ? 1 : dt / HANGAR_MOTION.yieldMs;
        state.yielded = clamp01(state.yielded + (held.has(state) ? step : -step));
      }
      const lit =
        part.travel > 0 &&
        this.stands(state) &&
        ((this.hovered !== null && mountOf(this.parts[this.hovered] as StagePart) === slot) ||
          (this.hoverSlot !== null && this.hoverSlot === slot) ||
          (this.selected !== null && this.selected === slot));
      state.hover += Math.max(-settle, Math.min(settle, (lit ? 1 : 0) - state.hover));
      const out = part.travel > 0 ? this.outNow(state, now) : 0;
      const sinceSeat = now - state.seatAt;
      if (
        !reduced &&
        sinceSeat >= 0 &&
        sinceSeat < HANGAR_MOTION.shakeMs * 0.5 &&
        !this.explodedState
      ) {
        shakeAmount = Math.max(
          shakeAmount,
          HANGAR_MOTION.seatShakePx * (1 - sinceSeat / (HANGAR_MOTION.shakeMs * 0.5))
        );
      }
      const bob = reduced
        ? 0
        : HANGAR_MOTION.bob * clamp01(out) * Math.sin(now / HANGAR_MOTION.bobMs + index * 1.9);
      const lift =
        HANGAR_MOTION.hoverLiftPx *
          unitsPerPx *
          this.lifting *
          easeOutCubic((state.over ?? state).hover) +
        bob;
      let place: SwapPlace = SEATED;
      if (state.swap === -1) {
        place = leavingPath(clamp01((now - state.swapAt) / HANGAR_MOTION.swapOutMs));
      } else if (state.swap === 1) {
        place = arrivingPath(clamp01((now - state.swapAt) / HANGAR_MOTION.swapInMs), state.inHand);
        if (now >= state.seatAt) {
          state.swap = 0;
        }
      }
      const scale =
        state.over === null || reduced
          ? 1
          : easeOutCubic(clamp01((now - state.heldAt) / HANGAR_MOTION.ghostMs));
      const offset = part.travel * out + place.axis;
      const across = place.across * exitRight;
      const rise = place.rise * exitTop;
      const pose = this.poses[index] as PosedPart;
      const model = pose.model;
      // M = T(across, up) * R_yaw * T(offset + anchor) * R_turn * S(scale) * T(-anchor)
      const [ax, ay, az] = part.anchor;
      const px = part.axis[0] * offset + ax;
      const py = part.axis[1] * offset + ay;
      const pz = part.axis[2] * offset + lift + az;
      const ct = Math.cos(this.yaw + place.turn) * scale;
      const st = Math.sin(this.yaw + place.turn) * scale;
      model.fill(0);
      model[0] = ct;
      model[1] = st;
      model[4] = -st;
      model[5] = ct;
      model[10] = scale;
      model[12] = cy * px - sy * py - (ct * ax - st * ay) + across;
      model[13] = sy * px + cy * py - (st * ax + ct * ay) + rise * Math.sin(this.elevation);
      // The legs stand where they are; the hull and all it carries ride on them.
      const riding = part.slot === 'gear' ? 0 : struts;
      model[14] = pz - scale * az + rise * Math.cos(this.elevation) + riding;
      model[15] = 1;
      const seatFlash =
        !reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.seatFlashMs
          ? (1 - sinceSeat / HANGAR_MOTION.seatFlashMs) ** 2
          : 0;
      // Pointed at, a part's edges burn too; once chosen and framed it is only lit.
      pose.highlight =
        state.over === null
          ? state.hover * (1 + this.lifting)
          : HELD + this.scanAt(part, state, now);
      pose.flash = seatFlash;
      pose.out = Math.max(0, out);

      // Engine throats: a small halo at the core. It is depth-tested, so the bell always reads.
      for (const glow of part.glows) {
        toWorld(model, glow.at, scratch);
        const heat = idle * (1 + 0.5 * state.hover) + flare;
        const plume = enginePlume(part.moduleId);
        this.addGlow(scratch, scratch, glow.radius * 1.5 * plume.halo, plume.flame, 0.38 * heat);
        if (slot === 'engine') {
          throats.push([scratch[0], scratch[1], scratch[2]]);
          burning = plume.flame;
        }
        if (slot === 'engine' && !reduced) {
          const radius = glow.radius * HANGAR_MOTION.bellWide * plume.width;
          const mouth = Math.min(...part.corners.map((corner) => corner[0]));
          const aft = (back: number): Vec3 =>
            toWorld(model, [mouth - back, glow.at[1], glow.at[2]], [0, 0, 0]);
          const shape = plumeShape(part.moduleId);
          const reach = radius * shape.long;
          if (flare > 0.01) {
            fires.push({
              kind: 'plume',
              a: aft(-0.3 * radius),
              b: aft(reach * (0.45 + 0.55 * flare)),
              radius,
              heat: flare * (0.95 + 0.05 * Math.sin(now * 0.05 + index * 1.7)),
              seed: (index * 0.37) % 1,
              time: (now - this.finalSeatAt) / 1000,
              shape,
              flame: plume.flame,
            });
          }
          this.smoke(now, index, aft, reach, flare, plume.flame, fires);
        }
      }
      if (part.travel === 0) {
        continue;
      }
      // While out: a light tether from the seam on the hull to the part's own seam. It draws a new part home.
      const tether =
        state.over !== null || state.swap === -1
          ? 0
          : clamp01(state.swap === 1 ? 4 * out * (1 - place.across) : out) *
            (0.55 + 0.45 * state.hover);
      if (tether > 0.01) {
        scratchB[0] = cy * part.seam[0] - sy * part.seam[1];
        scratchB[1] = sy * part.seam[0] + cy * part.seam[1];
        scratchB[2] = part.seam[2];
        toWorld(model, part.seam, scratch);
        this.addGlow(scratchB, scratch, 0.007, this.identity, 0.45 * tether);
        this.addGlow(scratchB, scratchB, 0.028, this.identity, 0.5 * tether);
        this.addGlow(scratch, scratch, 0.022, this.identity, 0.45 * tether);
      }
      const sinceRelease = now - state.releaseAt;
      if (!reduced && sinceRelease >= 0 && sinceRelease < HANGAR_MOTION.ventMs) {
        scratchB[0] = cy * part.seam[0] - sy * part.seam[1];
        scratchB[1] = sy * part.seam[0] + cy * part.seam[1];
        scratchB[2] = part.seam[2];
        const flash = clamp01(1 - sinceRelease / HANGAR_MOTION.releaseFlashMs) ** 2;
        this.addGlow(scratchB, scratchB, 0.07, RELEASE_COLOR, 0.85 * flash);
        lamp = brighter(lamp, {
          at: [scratchB[0], scratchB[1], scratchB[2] + 0.1],
          reach: HANGAR_MOTION.seatReach,
          color: scaled(RELEASE_COLOR, HANGAR_MOTION.releaseLight * flash),
        });
        this.sparks(scratchB, sinceRelease, index * 197 + 61, SPARKS_PER_RELEASE);
        this.vent(scratchB, sinceRelease, index * 53, flash);
      }
      // Seating: a white-hot flash at the seam that lights the hull, and a spray of sparks.
      if (!reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.sparkMs) {
        toWorld(model, part.seam, scratch);
        if (seatFlash > 0) {
          this.addGlow(scratch, scratch, 0.06, SEAT_COLOR, 0.4 * seatFlash);
          lamp = brighter(lamp, {
            at: [scratch[0], scratch[1], scratch[2] + 0.3],
            reach: HANGAR_MOTION.seatReach,
            color: scaled(SEAT_COLOR, HANGAR_MOTION.seatLight * seatFlash),
          });
        }
        const last = state.seatAt >= this.finalSeatAt;
        this.sparks(scratch, sinceSeat, index * 131, SPARKS_PER_SEAT + (last ? SPARKS_LAST : 0));
        if (last) {
          this.bits(scratch, sinceSeat, index * 131);
        }
      }
    }
    if (flare > 0.01 && throats.length > 0) {
      const mean = (axis: 0 | 1 | 2) =>
        throats.reduce((sum, each) => sum + each[axis], 0) / throats.length;
      // It stands where the flame is brightest, just aft of the bells.
      const at: Vec3 = [mean(0) - cy * 0.3, mean(1) - sy * 0.3, mean(2)];
      lamp = brighter(lamp, {
        at,
        reach: HANGAR_MOTION.burnReach,
        color: scaled(burning, HANGAR_MOTION.burnLight * flare),
      });
      this.addGlow(at, at, 0.8, burning, 0.13 * flare);
    }
    const sinceFinal = now - this.finalSeatAt;
    const bay = reduced ? 1 : this.bayLight(sinceFinal);
    const { poolFrom, maxElevation, poolLight } = HANGAR_MOTION;
    const above = clamp01((this.elevation - poolFrom) / (maxElevation - poolFrom));
    if (this.inBay && above > 0) {
      const middle: Vec3 = [0, 0, STAGE_FLOOR_Z + 0.02];
      this.addGlow(middle, middle, PEDESTAL.radius * 0.95, POOL_COLOR, poolLight * above * bay);
    }
    for (const each of this.inBay ? BAY_LAMPS : []) {
      scratch[0] = each.at[0];
      scratch[1] = each.at[1];
      scratch[2] = each.at[2];
      const color = each.warm ? WARM_LAMP : COOL_LAMP;
      this.addGlow(scratch, scratch, each.radius, color, 0.34 * bay);
      // Its beam hangs in the bay's haze down to the floor.
      scratchB[0] = each.at[0] * 0.94;
      scratchB[1] = each.at[1] - 0.35;
      scratchB[2] = STAGE_FLOOR_Z - PEDESTAL.height;
      this.addGlow(scratch, scratchB, each.radius * 0.55, color, 0.05 * bay);
    }
    if (this.inBay && !reduced) {
      this.workBay(now);
    }
    if (!reduced) {
      this.deckSmoke(sinceFinal, flare, burning, throats, bay, fires);
    }
    const ringT = !this.explodedState && !reduced ? sinceFinal / HANGAR_MOTION.ringMs : 2;
    const view: StageView = {
      viewProjection: this.vp,
      toShade: shadingAxes(axes),
      width,
      height,
      yaw: this.yaw,
      shakeX: shakeAmount * Math.sin(now * 0.09) + kick * 0.45,
      shakeY: shakeAmount * Math.cos(now * 0.113) + kick,
      focalPx,
      eye: axes.eye,
      right: axes.right,
      up: axes.up,
      back: [-axes.forward[0], -axes.forward[1], -axes.forward[2]],
    };
    return {
      view,
      poses: this.poses,
      glows: this.glowPool,
      glowCount: this.glowCount,
      fires: farthestFirst(fires, view),
      key: this.keyView(view),
      names: this.lightNames(view, dt, !this.explodedState && now >= this.finalSeatAt),
      mood: this.workLamp(reduced ? 0 : now, bay, above),
      bay,
      lamp,
      heat: idle + this.glow * HANGAR_MOTION.ignitePeak * flare,
      ring: {
        radius: 0.35 + 1.9 * easeOutCubic(clamp01(ringT)),
        strength: ringT >= 0 && ringT < 1 ? (1 - ringT) ** 2 : 0,
      },
    };
  }

  /**
   * Sparks off one seat, each its own: a few big bright ones that arc far and bounce, many small dull
   * ones. They cool from white to ember as they fall.
   */
  private sparks(from: Readonly<Vec3>, age: number, seed: number, count: number): void {
    for (let k = 0; k < count; k++) {
      const own = (salt: number) => hash01(seed + k, salt);
      const big = own(5) ** 2.2;
      const life = HANGAR_MOTION.sparkMs * (0.24 + 0.76 * big);
      const u = age / life;
      if (u >= 1) {
        continue;
      }
      const path = tossed(
        from,
        own(7) * Math.PI * 2,
        0.0003 + 0.0026 * own(11) ** 1.8,
        0.0003 + 0.0026 * own(13) ** 1.4
      );
      const cooled = clamp01(u * 1.5);
      const tint = SPARK_COLOR.map(
        (value, channel) => value + ((EMBER_COLOR[channel] as number) - value) * cooled
      ) as Rgb;
      // The trail bends with the fall, and thins to its tail.
      const shutter = 16 + 74 * big;
      const pieces = big > 0.12 ? SPARK_PIECES : 1;
      const radius = (0.0018 + 0.0085 * big) * (1 - 0.6 * u);
      const light = (0.7 + 1.7 * big) * (1 - u) ** 0.7;
      for (let piece = 0; piece < pieces; piece++) {
        const share = (piece + 1) / pieces;
        this.addGlow(
          path(Math.max(0, age - shutter * (1 - piece / pieces))),
          path(Math.max(0, age - shutter * (1 - share))),
          radius * (0.4 + 0.6 * share),
          tint,
          light * share
        );
      }
      if (big > 0.3) {
        const head = path(age);
        this.addGlow(head, head, radius * 1.7, tint, light);
      }
    }
  }

  /** Flakes of scale knocked off by the last seat: they tumble, glinting, and skip on the deck. */
  private bits(from: Readonly<Vec3>, age: number, seed: number): void {
    for (let k = 0; k < BITS_LAST; k++) {
      const own = (salt: number) => hash01(seed + k, salt);
      const u = age / (HANGAR_MOTION.sparkMs * (0.7 + 0.3 * own(83)));
      if (u >= 1) {
        continue;
      }
      const path = tossed(
        from,
        own(89) * Math.PI * 2,
        0.0005 + 0.0009 * own(97),
        0.0011 + 0.0012 * own(101)
      );
      const [x, y, z] = path(age);
      const spin = own(103) * 6 + age * (0.012 + 0.016 * own(107));
      const half = 0.009 + 0.012 * own(109);
      const [across, up] = [Math.cos(spin) * half, Math.sin(spin) * half];
      const glint = 0.35 + 1.5 * Math.max(0, Math.sin(spin * 2 + 1)) ** 6;
      this.addGlow(
        [x - across, y, z - up],
        [x + across, y, z + up],
        0.006,
        STEEL_COLOR,
        glint * (1 - u) ** 0.5
      );
    }
  }

  /** What the test burn leaves: smoke rolling aft and up off the end of a plume, lit by the flame until it dies. */
  private smoke(
    now: number,
    index: number,
    aft: (back: number) => Vec3,
    reach: number,
    flare: number,
    flame: Readonly<Rgb>,
    fires: HangarFire[]
  ): void {
    const since = now - this.finalSeatAt - HANGAR_MOTION.igniteDelayMs;
    if (this.explodedState || since < 0) {
      return;
    }
    const { smokeMs, smokeCover, igniteRiseMs, igniteHoldMs } = HANGAR_MOTION;
    const from = aft(0.3 * reach);
    for (let k = 0; k < SMOKE_PUFFS; k++) {
      const born = 60 + (k / SMOKE_PUFFS) * (igniteRiseMs + igniteHoldMs);
      const u = (since - born) / smokeMs;
      if (u <= 0 || u >= 1) {
        continue;
      }
      const roll = hash01(index * 17 + k, 37) - 0.5;
      const out = easeOutCubic(u);
      const at = aft(reach * (0.45 + 0.35 * hash01(index * 17 + k, 43)) + 0.08 + 0.42 * out);
      const radius = (0.05 + 0.18 * out) * (0.75 + 0.5 * hash01(k, index + 47));
      at[0] += roll * (0.06 + 0.5 * out);
      at[1] += (hash01(index * 17 + k, 53) - 0.5) * (0.06 + 0.5 * out);
      at[2] += 0.08 * roll + 0.3 * u;
      fires.push({
        kind: 'smoke',
        a: at,
        from,
        radius,
        cover: smokeCover * Math.min(1, u * 9) * (1 - u) ** 1.5,
        seed: hash01(index * 17 + k, 41) * 3,
        turn: roll * 5 * out,
        ground: STAGE_FLOOR_Z,
        lit: this.burnOn(at, from, flare, flame),
        ambient: 0.9,
      });
    }
  }

  /** The engines' light on smoke at `at`. */
  private burnOn(at: Vec3, from: Vec3, flare: number, flame: Readonly<Rgb>): Rgb {
    const far = Math.hypot(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
    const { smokeLight, smokeReach } = HANGAR_MOTION;
    return scaled(flame, (smokeLight * flare) / (1 + (far / smokeReach) ** 2));
  }

  /** How bright the bay stands: down at the last seat, held there while the engines burn, then up again. */
  private bayLight(sinceFinal: number): number {
    if (this.explodedState || sinceFinal < 0) {
      return 1;
    }
    const { duskMs, duskLevel, dawnMs, igniteDelayMs, igniteRiseMs, igniteHoldMs } = HANGAR_MOTION;
    const burnt = sinceFinal - igniteDelayMs - igniteRiseMs - igniteHoldMs;
    const down = easeOutCubic(clamp01(sinceFinal / duskMs));
    return 1 - (1 - duskLevel) * down * (burnt > 0 ? Math.exp(-((burnt / dawnMs) ** 2)) : 1);
  }

  /** What a joint lets out as its clamp opens: vapour blown off it in every direction, thinning as it rises. */
  private vent(from: Readonly<Vec3>, age: number, seed: number, flash: number): void {
    const at: Vec3 = [0, 0, 0];
    for (let k = 0; k < VENT_PUFFS; k++) {
      const u = age / (HANGAR_MOTION.ventMs * (0.55 + 0.45 * hash01(seed + k, 43)));
      if (u >= 1) {
        continue;
      }
      const angle = ((k + hash01(seed + k, 47)) / VENT_PUFFS) * Math.PI * 2;
      const out = (0.05 + 0.13 * hash01(seed + k, 53)) * easeOutCubic(u);
      at[0] = from[0] + Math.cos(angle) * out;
      at[1] = from[1] + Math.sin(angle) * out;
      at[2] = from[2] + 0.02 + 0.13 * u;
      const thick = Math.min(1, u * 9) * (1 - u) ** 1.6;
      this.addGlow(at, at, 0.022 + 0.085 * u ** 0.6, STEAM_COLOR, (0.4 + 0.45 * flash) * thick);
    }
  }

  /**
   * The smoke on the turntable, driven out by the last seat's ring: thick, round puffs that roll to
   * the lip, spill over and sink, bright on the side the engines burn.
   */
  private deckSmoke(
    sinceFinal: number,
    flare: number,
    flame: Readonly<Rgb>,
    throats: readonly Vec3[],
    bay: number,
    fires: HangarFire[]
  ): void {
    const { deckMs, deckCover, seatFlashMs } = HANGAR_MOTION;
    if (this.explodedState || sinceFinal < 0 || sinceFinal > deckMs || throats.length === 0) {
      return;
    }
    const mean = (axis: 0 | 1 | 2) =>
      throats.reduce((sum, each) => sum + each[axis], 0) / throats.length;
    // The flame stands aft of the bells, along the model's -x.
    const from: Vec3 = [
      mean(0) - Math.cos(this.yaw) * 0.25,
      mean(1) - Math.sin(this.yaw) * 0.25,
      mean(2),
    ];
    const lip = PEDESTAL.radius + 0.06;
    const flash = clamp01(1 - sinceFinal / seatFlashMs) ** 2;
    for (let k = 0; k < DECK_PUFFS; k++) {
      const size = hash01(k, 67);
      const u = sinceFinal / (deckMs * (0.62 + 0.38 * hash01(k, 59)));
      if (u >= 1) {
        continue;
      }
      const out = easeOutCubic(u);
      const angle = ((k + 0.7 * hash01(k, 61)) / DECK_PUFFS) * Math.PI * 2 + 0.25 * u;
      const reach = 0.36 + (0.85 + 0.42 * hash01(k, 71)) * out;
      const ground = STAGE_FLOOR_Z - PEDESTAL.height * clamp01((reach - lip) / 0.2) ** 2;
      const radius = (0.075 + 0.15 * out) * (0.7 + 0.65 * size);
      const at: Vec3 = [
        Math.cos(angle) * reach,
        Math.sin(angle) * reach,
        ground + radius * (0.55 + 0.3 * u),
      ];
      const lit = this.burnOn(at, from, flare, flame);
      fires.push({
        kind: 'smoke',
        a: at,
        from,
        radius,
        cover: deckCover * Math.min(1, u * 10) * (1 - u) ** 1.25,
        seed: size * 3,
        // It turns over as it rolls out: clockwise to the right, the other way to the left.
        turn: -Math.cos(angle) * 2.4 * out,
        ground,
        lit: lit.map((value, c) => value + 0.5 * flash * (SEAT_COLOR[c] as number)) as Rgb,
        ambient: 0.35 + 0.65 * bay,
      });
    }
  }

  /** Steam off the floor vents and a welder at the bench: the bay is at work. */
  private workBay(now: number): void {
    const floor = STAGE_FLOOR_Z - PEDESTAL.height;
    const at: Vec3 = [0, 0, 0];
    const to: Vec3 = [0, 0, 0];
    for (const [vent, [x, y]] of STEAM_VENTS.entries()) {
      // Each vent breathes: strong for a while, then almost still.
      const breath = 0.35 + 0.65 * Math.max(0, Math.sin(now / 2300 + vent * 2.4));
      for (let k = 0; k < STEAM_PUFFS; k++) {
        const u = (now / 3400 + k / STEAM_PUFFS + vent * 0.37) % 1;
        const sway = Math.sin(now / 1700 + k * 2.1 + vent) * 0.12 * u;
        at[0] = x + sway + (hash01(k, vent + 71) - 0.5) * 0.16;
        at[1] = y + 0.1 * u;
        at[2] = floor + 1.15 * u;
        const thick = Math.min(1, u * 5) * (1 - u) ** 1.5;
        this.addGlow(at, at, 0.07 + 0.24 * u, STEAM_COLOR, 0.11 * breath * thick);
      }
    }
    const phase = (now % WELD_MS) / WELD_MS;
    if (phase > WELD_SHARE) {
      return;
    }
    // The arc stutters; its sparks fall and die on the floor.
    const beat = Math.floor(now / 45);
    const arc = 0.45 + 0.55 * hash01(beat, 3);
    this.addGlow(WELD, WELD, 0.05, IGNITION_COLOR, 1.2 * arc);
    this.addGlow(WELD, WELD, 0.42, ARC_COLOR, 0.42 * arc);
    for (let k = 0; k < WELD_SPARKS; k++) {
      const life = 420 + 260 * hash01(k, 5);
      const born = Math.floor(now / life + hash01(k, 9));
      const t = (now / life + hash01(k, 9) - born) * life;
      const angle = hash01(born, k + 13) * Math.PI * 2;
      const speed = 0.0004 + 0.0011 * hash01(born, k + 29);
      const rise = 0.0004 + 0.0012 * hash01(born, k + 41);
      for (const [point, moment] of [
        [at, Math.max(0, t - 45)],
        [to, t],
      ] as const) {
        point[0] = WELD[0] + Math.cos(angle) * speed * moment;
        point[1] = WELD[1] + Math.sin(angle) * speed * moment;
        point[2] = Math.max(floor, WELD[2] + rise * moment - 0.0000028 * moment * moment);
      }
      this.addGlow(at, to, 0.007, SPARK_COLOR, 1.4 * (1 - t / life));
    }
  }

  /** The bay's warm lamp, swinging: its light and its edge travel over the hull. */
  private workLamp(now: number, bay: number, above: number): HeroMood {
    const swing = HANGAR_MOTION.lampSwing * Math.sin(now / HANGAR_MOTION.lampMs);
    const [c, s] = [Math.cos(swing), Math.sin(swing)];
    const [x, y, z] = HERO_LIGHT.warmDirection;
    return {
      ...OPEN_MOOD,
      // The bay's lamps go down for the burn; the ship keeps her key, and her fill and rim come up.
      key: OPEN_MOOD.key * (1 + HANGAR_MOTION.poolKey * above),
      fill: 1 + HANGAR_MOTION.duskFill * (1 - bay),
      rim: OPEN_MOOD.rim * (1 + HANGAR_MOTION.duskRim * (1 - bay)),
      warm: bay,
      mirror: 0.65 + 0.35 * bay,
      warmFrom: [c * x - s * y, s * x + c * y, z],
      warmRim: HANGAR_MOTION.lampRim * bay,
    };
  }

  /** The bay's tug crosses behind the ship with its load, its headlamps on the floor ahead of it. */
  private driveTug(
    now: number,
    dt: number,
    reduced: boolean,
    pose: PosedPart,
    toWorld: (model: Float32Array, p: Readonly<Vec3>, out: Vec3) => Vec3
  ): void {
    const { tugMs, tugLane, tugY, tugHurry } = HANGAR_MOTION;
    const open = this.explodedState;
    if (reduced) {
      this.tugShare = open ? 0 : 0.8;
    } else if (!open || this.tugShare > 0) {
      const next = this.tugShare + (dt / tugMs) * (open ? tugHurry : 1);
      // Out of sight at the end of its lane, it starts over; with the hull open it waits there.
      this.tugShare = next < 1 ? next : 0;
    }
    const x = tugLane * (1 - 2 * this.tugShare);
    const floor = STAGE_FLOOR_Z - PEDESTAL.height;
    const [c, s] = [-TUG_SIZE, 0];
    pose.model.set([c, s, 0, 0, -s, c, 0, 0, 0, 0, TUG_SIZE, 0, x, tugY, floor, 1]);
    pose.out = 1;
    for (const side of [-1, 1]) {
      const from = toWorld(pose.model, [0.175, side * 0.045, 0.042], [0, 0, 0]);
      this.addGlow(from, from, 0.034, WARM_LAMP, 0.85);
      // A cone in the haze: it widens as it goes and dies before it is as wide as the tug.
      for (let k = 1; k <= TUG_BEAM; k++) {
        const u = k / TUG_BEAM;
        const at: Vec3 = [
          from[0] - 0.55 * u,
          from[1] + side * 0.03 * u,
          from[2] + (floor + 0.02 - from[2]) * u,
        ];
        this.addGlow(at, at, 0.02 + 0.085 * u, WARM_LAMP, 0.17 * (1 - u) ** 1.3 + 0.012);
      }
    }
    const beacon = toWorld(pose.model, [0.038, 0, 0.157], [0, 0, 0]);
    const sweep = reduced ? 0.4 : Math.max(0, Math.sin(now / 190)) ** 3;
    this.addGlow(beacon, beacon, 0.045 + 0.09 * sweep, WARM_LAMP, 0.25 + 0.7 * sweep);
  }

  /** The service drone's round behind the ship, its lamp on the deck and its flank lights blinking. */
  private flyDrone(
    now: number,
    dt: number,
    reduced: boolean,
    pose: PosedPart,
    toWorld: (model: Float32Array, p: Readonly<Vec3>, out: Vec3) => Vec3
  ): void {
    const t = reduced ? 0 : now / 1000;
    const { droneLeaveMs, droneLeaves } = HANGAR_MOTION;
    const leaving = (this.explodedState ? 1 : -1) * (reduced ? 1 : dt / droneLeaveMs);
    this.droneGone = clamp01(this.droneGone + leaving);
    const gone = easeInOut(this.droneGone);
    // Low on the far right, clear of the ship's name above it and the panels at the left.
    const x = 1.42 + 0.26 * Math.sin(t * 0.31 + 0.7) + droneLeaves[0] * gone;
    const y = 0.95 + 0.4 * Math.cos(t * 0.23) + droneLeaves[1] * gone;
    const z = 0.2 + 0.07 * Math.sin(t * 0.9) + droneLeaves[2] * gone;
    // It faces the ship, banking into its turns.
    const yaw = Math.atan2(-y, -x);
    const size = 1.35;
    const [c, s] = [Math.cos(yaw) * size, Math.sin(yaw) * size];
    pose.model.set([c, s, 0, 0, -s, c, 0, 0, 0, 0, size, 0, x, y, z, 1]);
    pose.out = 1;
    const at = toWorld(pose.model, DRONE_LAMP, [0, 0, 0]);
    const spot: Vec3 = [x * 0.72, y * 0.72, STAGE_FLOOR_Z + 0.02];
    this.addGlow(at, at, 0.05, IGNITION_COLOR, 0.8);
    this.addGlow(at, spot, 0.05, COOL_LAMP, 0.05);
    const blink = Math.max(0, Math.sin(t * 4.2)) ** 6;
    for (const [side, color] of [
      ['port', WARM_LAMP],
      ['starboard', this.identity],
    ] as const) {
      const light = toWorld(pose.model, [...DRONE_LIGHTS[side]], [0, 0, 0]);
      this.addGlow(light, light, 0.035, color, 0.35 + 0.9 * blink);
    }
  }

  /** Where the scan line over a held-up part stands along the model's x: past it, once it has run. */
  private scanAt(part: StagePart, state: PartState, now: number): number {
    const along = part.corners.map((corner) => corner[0]);
    const [low, high] = [Math.min(...along), Math.max(...along) + HANGAR_MOTION.scanPast];
    const share = this.reducedMotion() ? 1 : (now - state.heldAt) / HANGAR_MOTION.scanMs;
    return low + (high - low) * clamp01(share);
  }

  /** 0..1 how far a part's callout has come up: not at all until the part and the camera rest. */
  settled(index: number, now: number): number {
    const state = this.states[index];
    if (!state || this.glide !== null || state.swap !== 0) {
      return 0;
    }
    if (!this.explodedState || this.reducedMotion()) {
      return 1;
    }
    const rest = Math.max(state.run.start + state.run.duration, this.glideEnd);
    return clamp01((now - rest) / HANGAR_MOTION.tagMs);
  }

  private lightNames(view: StageView, dt: number, whole: boolean): readonly number[] {
    const clear = this.focus ?? { x: 0, y: 0, width: view.width, height: view.height };
    const [c, s] = [Math.cos(view.yaw), Math.sin(view.yaw)];
    const at = { x: 0, y: 0, depth: 0 };
    for (const [axis, corners] of AXIS_NAME_CORNERS.entries()) {
      const shown =
        whole &&
        corners.every(
          ([x, y]) =>
            projectWorldPoint(view, c * x - s * y, s * x + c * y, STAGE_FLOOR_Z, at) &&
            at.x > clear.x + NAME_MARGIN &&
            at.x < clear.x + clear.width - NAME_MARGIN &&
            at.y < clear.y + clear.height - NAME_MARGIN
        );
      const light = (this.names[axis] as number) + (dt / HANGAR_MOTION.nameMs) * (shown ? 1 : -1);
      this.names[axis] = clamp01(light);
    }
    return this.names;
  }

  /** The key light's box: play's upper-left key, which hangs with the camera, over every part. */
  private keyView(view: StageView): KeyView {
    const world = (x: number, y: number, z: number): Vec3 => [
      view.right[0] * x - view.up[0] * y + view.back[0] * z,
      view.right[1] * x - view.up[1] * y + view.back[1] * z,
      view.right[2] * x - view.up[2] * y + view.back[2] * z,
    ];
    const toward = world(KEY_LIGHT[0], KEY_LIGHT[1], KEY_LIGHT[2]);
    const length = Math.hypot(toward[0], toward[1]);
    const right: Vec3 = [-toward[1] / length, toward[0] / length, 0];
    const up: Vec3 = [
      toward[1] * right[2] - toward[2] * right[1],
      toward[2] * right[0] - toward[0] * right[2],
      toward[0] * right[1] - toward[1] * right[0],
    ];
    let reach = 0.5;
    for (const [index, part] of this.parts.entries()) {
      if (part.slot === 'traffic') {
        continue;
      }
      const out = part.travel * Math.max(0, (this.poses[index] as PartPose).out);
      for (const corner of part.corners) {
        reach = Math.max(
          reach,
          Math.hypot(...([0, 1, 2] as const).map((k) => corner[k] + part.axis[k] * out))
        );
      }
    }
    return { toward, right, up, centre: [0, 0, 0], reach: reach * 1.06 };
  }
}

/** A point thrown from `from`: it falls, bounces twice on the deck, lower each time, and rolls out. */
function tossed(
  from: Readonly<Vec3>,
  angle: number,
  speed: number,
  rise: number
): (t: number) => Vec3 {
  const deck = STAGE_FLOOR_Z + 0.004;
  const drop = Math.max(0, from[2] - deck);
  const lands = (rise + Math.sqrt(rise * rise + 4 * SPARK_FALL * drop)) / (2 * SPARK_FALL);
  const first = SPARK_BOUNCE * (2 * SPARK_FALL * lands - rise);
  const second = SPARK_BOUNCE * first;
  return (t) => {
    let along = speed * Math.min(t, lands);
    let z = from[2] + rise * t - SPARK_FALL * t * t;
    if (t > lands) {
      const hop = first / SPARK_FALL;
      const after = t - lands;
      along += speed * 0.55 * after;
      const since = after < hop ? after : after - hop;
      z = deck + Math.max(0, (after < hop ? first : second) * since - SPARK_FALL * since * since);
    }
    return [from[0] + Math.cos(angle) * along, from[1] + Math.sin(angle) * along, z];
  };
}

/** Smoke hides what is behind it, so the burn is drawn from the far side of the stage to the near one. */
function farthestFirst(fires: readonly HangarFire[], view: StageView): readonly HangarFire[] {
  const nearness = ({ a }: HangarFire) =>
    a[0] * view.back[0] + a[1] * view.back[1] + a[2] * view.back[2];
  return [...fires].sort((one, other) => nearness(one) - nearness(other));
}

/** Column-major perspective * lookAt for the stage camera, aimed at `target`. */
function viewProjection(
  elevation: number,
  target: { x: number; y: number; z: number; distance: number },
  width: number,
  height: number,
  shift: readonly [number, number],
  out: Float32Array
): { right: Vec3; up: Vec3; forward: Vec3; eye: Vec3 } {
  const distance = target.distance;
  const eye: Vec3 = [
    target.x,
    target.y - distance * Math.cos(elevation),
    target.z + distance * Math.sin(elevation),
  ];
  const forward: Vec3 = [0, Math.cos(elevation), -Math.sin(elevation)];
  const right: Vec3 = [1, 0, 0];
  const up: Vec3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const f = 1 / tanHalfFov();
  const aspect = width / Math.max(1, height);
  const near = 0.2;
  const far = 60;
  const view = [
    [right[0], right[1], right[2], -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2])],
    [up[0], up[1], up[2], -(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2])],
    [
      -forward[0],
      -forward[1],
      -forward[2],
      forward[0] * eye[0] + forward[1] * eye[1] + forward[2] * eye[2],
    ],
  ] as const;
  const p00 = f / aspect;
  const p11 = f;
  const p22 = (far + near) / (near - far);
  const p23 = (2 * far * near) / (near - far);
  for (let column = 0; column < 4; column++) {
    out[column * 4 + 0] = p00 * (view[0][column] as number);
    out[column * 4 + 1] = p11 * (view[1][column] as number);
    out[column * 4 + 2] = p22 * (view[2][column] as number) + (column === 3 ? p23 : 0);
    out[column * 4 + 3] = -(view[2][column] as number);
    // Lens shift: the model centres on the free stage between the panels.
    out[column * 4 + 0] =
      (out[column * 4 + 0] as number) + shift[0] * (out[column * 4 + 3] as number);
    out[column * 4 + 1] =
      (out[column * 4 + 1] as number) + shift[1] * (out[column * 4 + 3] as number);
  }
  return { right, up, forward, eye };
}

interface ScreenPoint {
  x: number;
  y: number;
  depth: number;
}

/** Project a model-space point through `model` then the view; returns CSS pixels and view depth. */
export function projectModelPoint(
  view: StageView,
  model: Float32Array,
  x: number,
  y: number,
  z: number,
  out: ScreenPoint
): boolean {
  const wx =
    (model[0] as number) * x +
    (model[4] as number) * y +
    (model[8] as number) * z +
    (model[12] as number);
  const wy =
    (model[1] as number) * x +
    (model[5] as number) * y +
    (model[9] as number) * z +
    (model[13] as number);
  const wz =
    (model[2] as number) * x +
    (model[6] as number) * y +
    (model[10] as number) * z +
    (model[14] as number);
  return projectWorldPoint(view, wx, wy, wz, out);
}

export function projectWorldPoint(
  view: StageView,
  wx: number,
  wy: number,
  wz: number,
  out: ScreenPoint
): boolean {
  const m = view.viewProjection;
  const cx =
    (m[0] as number) * wx + (m[4] as number) * wy + (m[8] as number) * wz + (m[12] as number);
  const cyy =
    (m[1] as number) * wx + (m[5] as number) * wy + (m[9] as number) * wz + (m[13] as number);
  const cw =
    (m[3] as number) * wx + (m[7] as number) * wy + (m[11] as number) * wz + (m[15] as number);
  if (cw <= 0.01) {
    return false;
  }
  out.x = ((cx / cw) * 0.5 + 0.5) * view.width + view.shakeX;
  out.y = (0.5 - (cyy / cw) * 0.5) * view.height + view.shakeY;
  out.depth = cw;
  return true;
}

function inside(px: number, py: number, a: ScreenPoint, b: ScreenPoint, c: ScreenPoint): boolean {
  const d1 = (px - b.x) * (a.y - b.y) - (a.x - b.x) * (py - b.y);
  const d2 = (px - c.x) * (b.y - c.y) - (b.x - c.x) * (py - c.y);
  const d3 = (px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

/** The nearest part under a CSS-pixel point, or null. Parts whose bounds miss it are skipped whole. */
export function pickPart(
  parts: readonly StagePart[],
  poses: readonly PartPose[],
  view: StageView,
  px: number,
  py: number
): number | null {
  const a = { x: 0, y: 0, depth: 0 };
  const b = { x: 0, y: 0, depth: 0 };
  const c = { x: 0, y: 0, depth: 0 };
  let best: number | null = null;
  let bestDepth = Infinity;
  for (const [index, part] of parts.entries()) {
    const pose = poses[index];
    if (!pose || part.slot === 'traffic') {
      continue;
    }
    const model = pose.model;
    if (
      !projectModelPoint(view, model, part.anchor[0], part.anchor[1], part.anchor[2], a) ||
      Math.hypot(a.x - px, a.y - py) >
        (part.radius * view.focalPx) / Math.max(0.1, a.depth - part.radius)
    ) {
      continue;
    }
    const { vertices: v, index: corners } = part;
    for (let i = 0; i < corners.length; i += 3) {
      const ia = (corners[i] as number) * HERO_FLOATS;
      const ib = (corners[i + 1] as number) * HERO_FLOATS;
      const ic = (corners[i + 2] as number) * HERO_FLOATS;
      if (
        !projectModelPoint(
          view,
          model,
          v[ia] as number,
          v[ia + 1] as number,
          v[ia + 2] as number,
          a
        ) ||
        !projectModelPoint(
          view,
          model,
          v[ib] as number,
          v[ib + 1] as number,
          v[ib + 2] as number,
          b
        ) ||
        !projectModelPoint(
          view,
          model,
          v[ic] as number,
          v[ic + 1] as number,
          v[ic + 2] as number,
          c
        )
      ) {
        continue;
      }
      if (inside(px, py, a, b, c)) {
        const depth = (a.depth + b.depth + c.depth) / 3;
        if (depth < bestDepth) {
          bestDepth = depth;
          best = index;
        }
      }
    }
  }
  return best;
}

/** World to shading axes: x screen right, y screen down, z toward the viewer. */
function shadingAxes({ right, up, forward }: { right: Vec3; up: Vec3; forward: Vec3 }) {
  return Float32Array.of(
    right[0],
    -up[0],
    -forward[0],
    right[1],
    -up[1],
    -forward[1],
    right[2],
    -up[2],
    -forward[2]
  );
}
