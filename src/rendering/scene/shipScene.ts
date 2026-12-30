/**
 * Crew hulls in the lit scene: each Scout and Hauler as its baked picture, banked
 * into the turn with its lighting following the roll, a crew-colored
 * underglow, engine bells that flare with thrust, a muzzle flare and recoil
 * kick when it fires, exhaust ribbons in the pilot's callsign colour, and the lit deploy
 * assembly. The Hauler does all of it heavier and slower than the Scout (`KIT_WEIGHT`).
 *
 * Exhaust is a continuous ribbon per nozzle. Every frame the nozzle's drawn
 * world position is sampled and given the exhaust velocity it leaves the bell
 * with (straight back from the heading at that moment, plus a share of the
 * ship's own drift); each sample then coasts and slows in closed form. The
 * ribbon joins the samples, newest first, so it starts on the bell, bends
 * where the hull turned, and billows out and thins as it fades over 200-500 ms.
 *
 * Banking, engine level, recoil and the flare are presentation only: they read
 * the ship's heading, motion and shots but never change them, so steering stays
 * instant. The per-ship state here is the only memory the effects need between
 * frames.
 */

import { GAME, SHIP } from '../../../shared/constants/gameplay';
import type { ShipKitId } from '../../../shared-types';
import { contourSpeedStrength } from '../../entities/ship/cruiseMotion';
import type { Ship } from '../../entities/ship/Ship';
import { pushLance } from './bolts';
import { enginePlume } from './enginePlume';
import { FLOOR_LIGHT, localFloorColor } from './floorLook';
import { PARTICLE_KIND, particlePositionAt } from './particles';
import {
  type HullRow,
  pushBurstLight,
  pushFloorLight,
  pushHull,
  pushLine,
  pushRibbonSegment,
  type RibbonKnot,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { type CrewRole, hexToRgb, type Rgb } from './shading';
import { fitOf, ownShipHull, requestShip, type ShipHull, shipHull } from './shipHulls';
import { BEACONS } from './shipLight';
import {
  GIMBAL_MOST,
  gimbalAt,
  HULL_DEPTH,
  HULL_LOOM,
  HULL_ROLL,
  type HullMount,
  hullParts,
  type ShipBake,
} from './shipPictures';

/**
 * A deploying hull's facets start `spread` hull radii out along their centroid
 * directions and converge over `durationMs`; Motion off or the OS reduced-motion
 * request shows the finished hull at once. Running lights ignite as it closes.
 */
const HULL_ASSEMBLY = { durationMs: 700, spread: 2.5 } as const;

/**
 * A pilot back in control of a ship they refitted: a bar of light runs once over the new parts,
 * `barMs` long, then the engine flares for `flareMs`.
 */
const REFIT_SHOWN = { waitMs: 120, barMs: 620, flareAtMs: 460, flareMs: 300 } as const;

/** Where that show stands: how far along the bar is, on which parts, and whether the engine flares. */
function refitShow(ship: Ship, nowMs: number) {
  const shown = ship.shownRefit;
  if (!shown) {
    return null;
  }
  const { waitMs, barMs, flareAtMs, flareMs } = REFIT_SHOWN;
  // Never before the hull is whole.
  const from = Math.max(shown.at, ship.hullAssemblyStartedAt + HULL_ASSEMBLY.durationMs) + waitMs;
  const since = nowMs - from;
  if (since > flareAtMs + flareMs) {
    ship.shownRefit = null;
    return null;
  }
  const on = hullParts(ship.kitId).reduce(
    (bits, part, place) =>
      (shown.slots as readonly string[]).includes(part) ? bits | (1 << place) : bits,
    0
  );
  return {
    glint: since > 0 && since < barMs ? since / barMs : 0,
    on,
    flare: since >= flareAtMs,
  };
}

/** Visual roll toward a turn. */
const SHIP_BANK = {
  /** Deepest roll: 25 degrees, the art canon's limit. */
  maxRadians: HULL_ROLL,
  /**
   * Turn rate (radians per second) that reaches three quarters of the deepest roll. The roll
   * climbs fast and levels off (tanh), so a wide cruising turn leans about fifteen degrees
   * and a snap lies right over: a full-rate turn is 540 degrees a second, most turns a tenth of it.
   */
  leanTurnRate: (68 * Math.PI) / 180,
  /** Steering comes in steps (a pointer event, a snapshot): the turn rate is averaged over this. */
  steadyMs: 32,
} as const;

/**
 * The pilot's colour as a faint pool on the floor under the hull. The local one's is the faintest:
 * a teal ship needs a dark floor under it to stand off.
 */
const UNDERGLOW: Readonly<Record<CrewRole, number>> = { local: 0.1, teammate: 0.28, worker: 0.3 };
/** Radius of the crew-coloured pool of light on the floor under a hull, per hull radius. */
const UNDERGLOW_PER_RADIUS = 1.05;

/**
 * No ship is ever still: at rest it hovers, rocking a little on its lift, its boom flexing and its
 * nozzles trying their joints; under way a `cruise` share of the rock is left. Drawn only, and
 * without it under reduced motion.
 */
const HOVER = {
  /** Deepest rock, radians, and its rate, radians per second. */
  rock: 0.075,
  rate: 1.5,
  cruise: 0.3,
  /** How far across the boom's tip and the nozzles stray at rest, model units, and their rates. */
  flex: 0.035,
  flexRate: 0.9,
  twitch: 0.016,
  twitchRate: 2.3,
  /** Speed, world units per frame, at which a drifting hull has stopped hovering. */
  stillBelow: 1.6,
} as const;
/**
 * Turning on the spot, thrusters on its flanks push the hull round: where they sit, ahead of the
 * middle and out from the spine, their jets' size, all per hull radius, and the turn rate, radians
 * per second, that has them wide open.
 */
const TRIM_JET = {
  nose: 0.55,
  tail: -0.5,
  out: 0.24,
  length: 0.5,
  width: 0.07,
  alpha: 0.32,
  fullRate: 4,
} as const;
/**
 * Two strobes on the wings blink twice, then rest at a low glow; no two ships in step. With
 * reduced motion they burn steadily and low.
 */
const STROBE = {
  periodS: 1.5,
  secondS: 0.17,
  fadeS: 0.055,
  steady: 0.4,
  low: 0.16,
  haloPerRadius: 0.3,
} as const;
/** The gas still leaving a hot bell once the thrust cuts: wisps per second and bell at full heat. */
const WISP = { perSecond: 42, life: 0.55 } as const;
const PUFF: Readonly<Rgb> = [0.62, 0.78, 0.9];

/** What a blow does to the hull itself, and what a failing hull gives off. */
const HULL_HIT = {
  /** Time constant of the flash over the plating. */
  flashMs: 90,
  /** The lost share of the hull that throws the most sparks and the brightest light. */
  heavy: 0.3,
  sparks: 22,
  sparkSpeed: 5.5,
  /** The burst's light on everything near it, from this far out on the struck side: reach and place per hull radius, strength. */
  lightReach: 4,
  lightOut: 1.25,
  light: 0.8,
  /** Below this share of its hull a ship trails smoke from its scar, thicker the worse it is. */
  smokeBelow: 0.8,
  smokePerSecond: 26,
  /** Below this share, loose wiring spits sparks out of the scar as well. */
  arcBelow: 0.5,
  arcsPerSecond: 7,
} as const;
/**
 * A blow jolts the drawn hull: it rolls away from the struck side and rings back level, and the
 * engines cough. The ship itself never moves for it.
 */
const JOLT = {
  /** Deepest roll it throws, radians, how fast that rings, radians per second, and dies. */
  roll: 0.4,
  rate: 24,
  decayMs: 130,
  /** Shove away from the blow, per hull radius. */
  shove: 0.16,
  /** Time constant of the cough, and how often the fire catches and drops while it lasts, per second. */
  coughMs: 240,
  coughRate: 15,
} as const;
const HIT_SPARK: Readonly<Rgb> = [1, 0.66, 0.3];
/** Pale enough to show over the near-black floor. */
const HULL_SMOKE: Readonly<Rgb> = [0.3, 0.3, 0.33];
const ARC_SPARK: Readonly<Rgb> = [1, 0.8, 0.45];

/** Exhaust ribbons. */
const ENGINE_TRAIL = {
  /** How much harder an outboard engine burns on the outside of a hard turn, and how far the inside one eases. */
  outsideFlare: 0.75,
  insideEase: 0.45,
  /** How much of that shows in the flame's width: the rest is length, or a hard-working jet is a ball. */
  flareWidth: 0.25,
  /** What a burning tail throws on the rocks and hulls it passes: how far behind, reach per hull radius, strength. */
  wakeBehind: 3.4,
  wakeReach: 4.8,
  wakeLight: 0.9,
  /** Sample life at idle and at full thrust, seconds. */
  minLife: 0.2,
  maxLife: 0.5,
  /** How much faster the gas leaves the bell while riding a contour at full bonus speed. */
  boostSpeed: 0.3,
  /**
   * Share of the ship's own drift the exhaust keeps. Little: the gas lies where it was blown, so
   * the plume draws out behind a cruising ship and a turn leaves its arc in the world.
   */
  carry: 0.15,
  /** Air drag on a sample, per second: the plume slows and spreads into a tail. */
  drag: 2.6,
  /** Brightness of the ribbon at the bell at full thrust. */
  alpha: 1,
  /** The heat at the lip of the bell; within `lip` of the core's length it is the pilot's colour. */
  sheath: [1, 0.42, 0.1] as Rgb,
  lip: 0.55,
  /** How steeply a sample's light falls over its life: the plume is hot at the bell, a wisp at the tail. */
  fadePower: 1.5,
  /** How much wider than the bell the gas has spread by the end of its life. */
  spread: 0.95,
  /**
   * Both free ends of a ribbon close to a point over this many hull radii, or this share of a
   * ribbon still shorter than that: a flame just lit is a short tongue, never a cut-off bar.
   */
  taper: 1.5,
  taperShare: 0.7,
  /** Billows in the gas along one hull radius of exhaust, and how early in its life it breaks up. */
  billows: 3.4,
  churnFrom: 0.06,
  churnBy: 0.5,
  /**
   * The jet leaves along the heading averaged over this, but never further than `steadyLag`
   * radians from the true one: small corrections at the stick leave a straight wake and a real
   * turn still curls it.
   */
  steadyMs: 320,
  steadyLag: 0.22,
  /**
   * Gas spreads into its neighbours as it ages, so the sway a weaving hull lays into its wake dies
   * out down the tail: by `diffuseBy` of its life each knot is the mean of the knots this many
   * either side of it. The root never leaves the bell.
   */
  diffuse: 12,
  diffuseBy: 0.4,
  /**
   * The white-hot core cools to the crew colour over this share of a sample's life, or this many
   * hull radii from the bell, whichever comes first: a fast ship's flame never outgrows its hull.
   */
  coolShare: 0.42,
  flameReach: 2.3,
  /** How deep the standing shock diamonds cut into the hot core. */
  shockDepth: 0.3,
  /** How far the flame pinches in and dims between two diamonds. */
  shockPinch: 0.14,
  /**
   * The crew colour loses this much of the grey in it and is deepened by this power, so light
   * piled on light stays the pilot's hue: a wingman's exhaust alone tells the crews apart.
   */
  tintGrey: 0.72,
  tintPower: 1.5,
  /** Each new sample's width varies by up to this share, smoothed, so the plume flickers and churns. */
  flicker: 0.2,
  /**
   * How fast (radians per second along the tail) and how far the last of the tail wavers, per half
   * width: a breath of turbulence. A ship flying straight leaves a straight jet; only turns curl it.
   */
  wobbleRate: 17,
  /** Passes that round off the path between samples, so a snapped heading bends the tail, never kinks it. */
  smoothing: 44,
  /**
   * The ribbon is no wider than this share of the radius it bends at, measured over `bendReach`
   * knots each way (but never thinner than `bendFloor` of itself), so a whipped-round tail draws
   * in through the bend instead of folding over itself.
   */
  bendShare: 0.9,
  bendFloor: 0.55,
  bendReach: 3,
  /**
   * And the path itself never bends tighter than a circle of this many times the plume's half width:
   * a tail whipped round in a snap turn swings through a round hook, never an elbow.
   */
  bendRound: 1.35,
  /** A hard turn shortens the tail by up to this share, so a pivot leaves a thin hook, not a ring. */
  turnShorten: 0.25,
  /** Embers thrown out of each bell per second at full thrust, and how many times that in a full bank. */
  embersPerSecond: 5,
  emberTurnBoost: 0.8,
  /** Engine level a spool-up must cross to throw an ignition puff from the bells. */
  ignitePuffAt: 0.35,
  /** That relight also kicks the flame: how much wider and longer it burns at first, and how fast it settles. */
  kick: 1.1,
  kickMs: 170,
  /** An idling engine still burns this low, in the pilot's own colour: a ship at rest is never dead. */
  idle: 0.24,
  /**
   * And its hot metal never lights the plates round it by less than this, thrust or none: at rest the
   * core breathes by this share of it, so many radians per second, and burns steadily for less motion.
   */
  embers: 0.95,
  breath: 0.36,
  breathRate: 2.6,
  /** How much of the fire's flicker (`lightFlicker`) a ship at rest loses, so that breath shows. */
  calm: 0.75,
  /** How hot the glow round a bell stays with the thrust cut: a pilot light, not the crew's colour alone. */
  pilotLight: 0.6,
  /** The bells soak up heat as fast as this and give it back slower: orange for about half a second. */
  soakMs: 90,
  coolMs: 230,
  /** Radius of the glow round each bell at full thrust, per hull radius. */
  haloPerRadius: 0.3,
  /** How far the light the fire throws on the plating and the floor jumps about, up and down. */
  lightFlicker: 0.4,
  /**
   * The fire's own pool on the floor behind the bells: its place, reach per hull radius, strength
   * at full thrust, and how far the pilot's colour in it is warmed toward the bell's heat.
   */
  floorBehind: 1.45,
  floorReach: 2.7,
  floorLight: 1.15,
  floorWarmth: 0.3,
  /** Engine level easing: spooling up is quick, winding down lingers. */
  riseMs: 70,
  fallMs: 110,
  /** Samples kept per nozzle. */
  maxSamples: 128,
  /**
   * Samples laid per second of frame time, and per radian the heading turned, at least:
   * a slow frame or a hard turn is filled in between the two drawn poses, so the
   * ribbon bends smoothly at any frame rate instead of kinking at each frame.
   */
  samplesPerSecond: 100,
  samplesPerRadian: 16,
  maxSamplesPerFrame: 16,
  /** Knots closer than this many world units to the previous one are merged. */
  minKnotSpacing: 0.6,
} as const;

/**
 * What each kit weighs in light. The Scout spits quick, narrow jets and light bolts; the Hauler
 * pushes broad, slow fire that hangs longer, and its shot rocks it and takes longer to die.
 */
interface KitWeight {
  /** Time constants of the roll into a turn and, slower, back to level once it lets go. */
  rollMs: number;
  settleMs: number;
  /** Plume half width at each bell, per hull radius, in the order of `ShipBake.bells`. */
  bore: readonly number[];
  /** How long each bell's fire hangs, against the rest. */
  reach: readonly number[];
  /** Exhaust speed off the bell at full thrust, world units per second per hull radius. */
  exhaust: number;
  /** Puffs of heavy smoke each bell leaves per second at full thrust. */
  smoke: number;
  /** Standing shock diamonds in its hot core, and how far the end of its tail wavers. */
  shocks: number;
  wobble: number;
  /** Rearward kick of the drawn hull at a shot, per hull radius, and its time constant. */
  recoil: number;
  recoilMs: number;
  /** Where its barrels' fire meets, in model units ahead of the nose, and the flash's size there. */
  focus: number;
  flash: number;
  /** Half width of the fire off each barrel, per hull radius. */
  tongue: number;
}
const KIT_WEIGHT: Readonly<Record<ShipKitId, KitWeight>> = {
  scout: {
    rollMs: 42,
    settleMs: 130,
    bore: [0.21, 0.085, 0.085],
    reach: [1.12, 0.62, 0.62],
    exhaust: 6.4,
    smoke: 0,
    shocks: 6,
    wobble: 0.15,
    recoil: 0.24,
    recoilMs: 65,
    focus: 0.44,
    flash: 0.6,
    tongue: 0.13,
  },
  hauler: {
    rollMs: 95,
    settleMs: 290,
    bore: [0.21, 0.21],
    reach: [1, 1],
    exhaust: 5.4,
    smoke: 17,
    shocks: 6,
    wobble: 0.5,
    recoil: 0.2,
    recoilMs: 115,
    focus: 0.42,
    flash: 0.6,
    tongue: 0.12,
  },
};
/**
 * Firing. A flash blooms on the lip of every barrel and its fire runs in to one point just ahead
 * of the nose, where the shot is born, so barrels, flash and bolt are one line. The barrels slide back
 * in their housings and the plating beside them lights. Hulls draw over every effect, so the fire
 * shows in the open air ahead of the hull.
 */
const MUZZLE = {
  flareLife: 0.09,
  tongueHeat: 0.85,
  /** The flash where the barrels' fire meets, against the one on each lip. */
  meeting: 0.6,
  /** The blade of fire thrown on ahead of the flash, and the two across it, per hull radius. */
  blade: 1.9,
  cross: 0.85,
  bladeWidth: 0.2,
  /** Time constant of the nose light after a shot. */
  lightMs: 80,
  /** A shot further than this many hull radii from its ship is not a fresh one. */
  freshRadii: 3,
  /** The flash on the floor under the nose: its reach per hull radius and its strength. */
  floorReach: 3.8,
  floorLight: 1.1,
  /**
   * Its light on every hull and rock around: how far ahead of the flash it stands, so the hull that
   * fired is not bleached by it, its reach per hull radius, and its strength.
   */
  lightAhead: 0.8,
  lightReach: 6,
  light: 1.4,
} as const;
const MUZZLE_FLASH: Readonly<Rgb> = [1, 0.95, 0.82];
/** The burning powder round the white heart of a flash: the same amber as the bells' heat. */
const MUZZLE_FIRE: Readonly<Rgb> = [1, 0.5, 0.14];
/** What a flash throws on the floor. */
const MUZZLE_GLOW: Readonly<Rgb> = [1, 0.7, 0.4];

/** The engine light of a hull riding a contour at full bonus speed: the contour-speed violet. */
const CONTOUR_BOOST_LIGHT: Readonly<Rgb> = hexToRgb('#B37BFF');
const CHANNELS = [0, 1, 2] as const;

/** Share of a teammate's flash and flame lost right over the local ship. */
const YIELD_DEPTH = 0.7;

/** Share of the contour-speed violet an engine at full bonus speed takes on. */
const BOOST_TINT_MAX = 0.2;

/**
 * Wingtip vapour: where in the roll it starts and is full, the tips in model units, and its threads.
 * A thread hangs on its tip for as long as it shows and fades as one piece, so none is ever left
 * loose in the air; it is dim gas in the pilot's colour, `pale` of it white.
 */
const VAPOUR = {
  from: 0.5,
  full: 0.85,
  tip: { scout: [-0.69, 0.75], hauler: [-0.5, 0.92] } as Readonly<
    Record<ShipKitId, readonly [x: number, y: number]>
  >,
  life: 0.3,
  halfWidth: 0.05,
  alpha: 0.42,
  pale: 0.25,
  /** Time constant of a thread coming and going. */
  fadeMs: 70,
  shocks: 0,
  wobble: 0,
} as const;
/** The Hauler's boom in a turn: how far its tip trails (model units), and the spring it hangs on. */
const BOOM_SWING = { most: 0.17, rate: 9, damping: 0.38 } as const;
/** Time constant of a main nozzle's swing to `GIMBAL_MOST` in a hard turn, in ms. */
const NOZZLE_SWING_MS = 60;
/** A heading jump larger than this in one frame is a respawn or correction, not a turn. */
const MAX_TURN_STEP = 1;
/** Speed (world units per frame) that counts as full cruise for a teammate's engines. */
const CRUISE_SPEED = SHIP.MAX_VELOCITY * 0.45;
/** Floats per exhaust sample: x0, y0, vx, vy, t0, life, half width, alpha, starts-a-ribbon, billow place. */
const SAMPLE = 10;

interface NozzleTrail {
  /** Ring of samples; the newest is at `head - 1`. */
  readonly samples: Float64Array;
  head: number;
  count: number;
  lastX: number;
  lastY: number;
  /** The engine was idle last frame, so the next sample starts a fresh ribbon. */
  idle: boolean;
  /** Smoothed width flicker of the samples leaving the bell now. */
  flicker: number;
  /** Billows let out so far: where the gas leaving the bell now is along its stream. */
  billow: number;
}

interface ShipPose {
  kitId: ShipKitId;
  angle: number;
  /** How fast the heading turns, radians per second, averaged over the last steering steps. */
  turnRate: number;
  /** Where in its hover this hull is, so a parked crew never rocks in step. */
  phase: number;
  /** The averaged heading the jet leaves along, as an offset from the true one. */
  jetLag: number;
  /** 0..1: how high the fire burns this instant, for the light it throws. */
  blaze: number;
  bank: number;
  /** `HullRow.sway`, and how fast it is swinging. */
  sway: number;
  /** How far across the main nozzles have swung, model units. */
  gimbal: number;
  swaySpeed: number;
  /** Where the hull was drawn last frame, and its heading, bank and the effects clock then. */
  lastX: number;
  lastY: number;
  lastAngle: number;
  lastBank: number;
  lastTime: number;
  /** The hull's velocity last frame, world units per second: the path's tangent there. */
  lastVx: number;
  lastVy: number;
  engine: number;
  /** Engine level (with ignition) last frame, to catch a spool-up. */
  lastLevel: number;
  /** 0..1: the relight's kick, burning off. */
  kick: number;
  /** 0..1: how hot the bells are, slower to cool than the fire that heats them. */
  heat: number;
  /** Health last frame and what its hull holds when full, to catch a blow; how hard the last one was, burning off. */
  health: number;
  fullHealth: number;
  hurt: number;
  /** 0..1: how hard the hull still rings from the last blow, and seconds since it landed. */
  jolt: number;
  joltAge: number;
  /** 0..1: how badly the engines still cough from it. */
  cough: number;
  /** World angle from the hull's centre toward that blow. */
  struck: number;
  /** The same blow in the hull's own axes, where its scar stays. */
  wound: number;
  recoil: number;
  muzzle: number;
  trails: NozzleTrail[];
  /** The vapour off each wingtip, port first, and 0..1 how much of it shows. */
  vapour: NozzleTrail[];
  vapourLevel: number;
  /** What the renderers are handed; the twin keeps its lit picture against it. */
  row: HullRow | null;
  shots: WeakSet<object>;
  seen: boolean;
  /** The completion flare of the current deploy assembly was spawned. */
  assembled: boolean;
}

interface CrewHullInput {
  id: string;
  ship: Ship;
  crew: CrewRole;
  /** The pilot's own color: the hull's paint, its engine light, trail and shots. */
  color: Readonly<Rgb>;
  /** Which wing marking the pilot flies (`PILOT_MARKS`); -1 for a hull that is not crew. */
  mark: number;
  /**
   * How far a teammate's ship lies over the local one: 0 a hull's width clear, 1 where they touch, 2 on
   * top of it. Its fire dims as it comes near and its hull once it lies under the pilot's, so the
   * pilot's own hull stays the one that reads in a close crew.
   */
  crowds: number;
  /** How full the pilot's cargo hold is, 0..1; lights the bay's crates aft to fore. */
  cargo?: number;
}

/**
 * How much of `velocity * span` a Hermite tangent may take: all of it, unless that would reach
 * past 1.5 chords (a correction or a snap moved the drawn hull off its own velocity), where it
 * is cut back so the curve cannot loop.
 */
function tangentScale(vx: number, vy: number, span: number, chord: number): number {
  const reach = Math.hypot(vx, vy) * span;
  return reach > 1.5 * chord && reach > 0 ? (1.5 * chord * span) / reach : span;
}

/** A full hold's crates pulse (period `CARGO_LAMP.periodMs`); a part-full hold's glow steadily. */
const CARGO_LAMP = { periodMs: 1600, depth: 0.45 } as const;

function cargoLamp(fill: number, nowMs: number): number {
  if (fill < 1) {
    return 1;
  }
  const wave = 0.5 + 0.5 * Math.sin((2 * Math.PI * nowMs) / CARGO_LAMP.periodMs);
  return 1 - CARGO_LAMP.depth + 2 * CARGO_LAMP.depth * wave;
}

/** 0..1: how bright a ship's strobes burn `time` seconds into the scene. */
function strobeAt(time: number, phase: number, still: boolean): number {
  if (still) {
    return STROBE.steady;
  }
  const at = (time + (phase / (2 * Math.PI)) * STROBE.periodS) % STROBE.periodS;
  const since = at < STROBE.secondS ? at : at - STROBE.secondS;
  return Math.max(STROBE.low, Math.exp(-((since / STROBE.fadeS) ** 2)));
}

const clampTo = (value: number, most: number) => Math.max(-most, Math.min(most, value));

function easeToward(current: number, target: number, dtMs: number, tauMs: number): number {
  return current + (target - current) * (1 - Math.exp(-dtMs / tauMs));
}

/** Share of its fire an engine still coughing from a blow burns this instant. */
function catching(pose: ShipPose): number {
  return Math.sin(pose.joltAge * JOLT.coughRate * 2 * Math.PI) < 0.3 ? 1 - 0.85 * pose.cough : 1;
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** `nozzle` starts each bell's gas at its own billow, so parallel plumes never break up in step. */
function createTrail(nozzle: number): NozzleTrail {
  return {
    samples: new Float64Array(ENGINE_TRAIL.maxSamples * SAMPLE),
    head: 0,
    count: 0,
    lastX: Number.NaN,
    lastY: Number.NaN,
    idle: true,
    flicker: 1,
    billow: nozzle * 7.3,
  };
}

/**
 * Width of a sample along its life: a flame as wide as the bell that necks down over the hot
 * core, then gas that spreads as it cools. The ribbon's ends are closed by `endTaper`.
 */
function plumeShape(progress: number, cooled: number, shocks: number): number {
  const flame = Math.max(0, 1 - cooled);
  // The flame fills the bell and leaves it in a round shoulder, so its glow shows no
  // straight cut there, and never swells past it.
  const tongue = Math.min(1, 0.42 + 0.58 * Math.sqrt(cooled / 0.1));
  const pinch = 1 - ENGINE_TRAIL.shockPinch * shockAt(cooled, shocks) * flame;
  return (0.58 + 0.42 * flame ** 1.2 + ENGINE_TRAIL.spread * progress ** 1.2) * tongue * pinch;
}

/** 0..1 how far a ribbon has opened `reach` world units from one of its free ends. */
function endTaper(reach: number, length: number, hullRadius: number): number {
  const over = Math.min(ENGINE_TRAIL.taper * hullRadius, ENGINE_TRAIL.taperShare * length);
  const t = over > 0 ? Math.min(1, reach / over) : 1;
  return t * (2 - t);
}

/** 0..1 how deep between two shock diamonds the flame is, `cooled` of the way down its core. */
function shockAt(cooled: number, shocks: number): number {
  return 0.5 - 0.5 * Math.cos(cooled * shocks * 2 * Math.PI);
}

/** Heat of the core along its life: white at the bell, with standing shock diamonds as it cools. */
function plumeHeat(cooled: number, shocks: number): number {
  if (cooled >= 1) {
    return 0;
  }
  return (1 - cooled) ** 0.9 * (1 - ENGINE_TRAIL.shockDepth * shockAt(cooled, shocks));
}

/** Where a drawn hull stands and how it is turned and rolled. */
type HullStand = Pick<HullRow, 'x' | 'y' | 'scale' | 'angle' | 'bank'>;

/** The hull's farthest planar reach at a bank: dividing by it keeps the drawn hull on its hit radius. */
function reachAt({ bake }: ShipHull, bank: number): number {
  const at = (bank / HULL_ROLL / 2 + 0.5) * (bake.reach.length - 1);
  const step = Math.min(bake.reach.length - 2, Math.max(0, Math.floor(at)));
  const from = bake.reach[step] as number;
  return from + ((bake.reach[step + 1] as number) - from) * (at - step);
}

/** The pictures `ship` is drawn from and world units to one unit of their model, flying level; null while none is ready. */
export function drawnHull(ship: Ship): { bake: ShipBake; scale: number } | null {
  const hull = shipHull(fitOf(ship));
  return hull && { bake: hull.bake, scale: ship.r / reachAt(hull, 0) };
}

/** Per-ship presentation memory and the emitters for hulls, engines and trails. */
export class ShipScene {
  private readonly poses = new Map<string, ShipPose>();
  private seed = 0x9e3779b9;
  private readonly corner: [number, number] = [0, 0];
  private readonly stand: HullStand = { x: 0, y: 0, scale: 1, angle: 0, bank: 0 };
  private readonly flame: Rgb = [0, 0, 0];
  private readonly tint: Rgb = [0, 0, 0];
  private readonly glow: Rgb = [0, 0, 0];
  private readonly knotX = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotY = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotSample = new Int32Array(ENGINE_TRAIL.maxSamples);
  private readonly knotProgress = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotCooled = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotReach = new Float64Array(ENGINE_TRAIL.maxSamples);
  private readonly knotSums = new Float64Array(ENGINE_TRAIL.maxSamples + 1);
  private readonly knotA = ribbonKnot();
  private readonly knotB = ribbonKnot();
  private readonly pool = {
    color: [0, 0, 0] as Rgb,
    halfWidth: 0,
    glow: 0,
    alpha: 0,
    occlusion: 0,
  };

  /** Start a frame: hulls not emitted again before `endFrame` forget their pose. */
  beginFrame(): void {
    for (const pose of this.poses.values()) {
      pose.seen = false;
    }
  }

  endFrame(): void {
    for (const [id, pose] of this.poses) {
      if (!pose.seen) {
        this.poses.delete(id);
      }
    }
  }

  reset(): void {
    this.poses.clear();
  }

  /** Have a crewmate's hull baked before it comes on screen. */
  expect(ship: Ship): void {
    requestShip(fitOf(ship));
  }

  /**
   * Emit one live hull: its banked model, underglow, engine glow, exhaust and
   * muzzle flare. `still` is the pilot's wish for less motion; `blowFrom` is asked only when it
   * lost health: the canvas bearing toward what hit it, NaN when nothing is there.
   */
  emitHull(
    frame: SceneFrame,
    input: CrewHullInput,
    dtMs: number,
    nowMs: number,
    still: boolean,
    blowFrom: (ship: Ship) => number
  ): void {
    const { ship, crew, color } = input;
    const isLocal = crew === 'local';
    const pose = this.pose(input.id, ship);
    const dt = Math.max(0, Math.min(dtMs, 100));
    const weight = KIT_WEIGHT[ship.kitId];
    // Roll toward the turn from the heading's own rate of change, local and remote alike.
    const step = wrapAngle(ship.angle - pose.angle);
    pose.angle = ship.angle;
    const turnRate = dt > 0 && Math.abs(step) < MAX_TURN_STEP ? step / (dt / 1000) : 0;
    pose.turnRate = easeToward(pose.turnRate, turnRate, dt, SHIP_BANK.steadyMs);
    const bankGoal = Math.tanh(pose.turnRate / SHIP_BANK.leanTurnRate) * SHIP_BANK.maxRadians;
    const settling = Math.abs(bankGoal) < Math.abs(pose.bank) && bankGoal * pose.bank >= 0;
    pose.bank = easeToward(pose.bank, bankGoal, dt, settling ? weight.settleMs : weight.rollMs);
    // The boom hangs on a loose spring: it trails the turn, and swings once past as the hull settles.
    const pull = BOOM_SWING.most * Math.tanh(pose.turnRate / SHIP_BANK.leanTurnRate) - pose.sway;
    pose.swaySpeed +=
      (pull * BOOM_SWING.rate ** 2 - 2 * BOOM_SWING.damping * BOOM_SWING.rate * pose.swaySpeed) *
      (dt / 1000);
    pose.sway += pose.swaySpeed * (dt / 1000);
    // The nozzles swing to push the tail round, so the ship turns on its fire.
    const lean = -GIMBAL_MOST * Math.tanh(pose.turnRate / SHIP_BANK.leanTurnRate);
    pose.gimbal = easeToward(pose.gimbal, lean, dt, NOZZLE_SWING_MS);
    // Engines: the local pilot's thrust intent, a teammate's cruise speed.
    const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
    const hover = (1 - pose.engine) * Math.max(0, 1 - speed / HOVER.stillBelow);
    const alive = still ? 0 : 1;
    const beat = (rate: number) => alive * Math.sin(frame.time * rate + pose.phase);
    const level = pose.bank + Math.max(HOVER.cruise, hover) * HOVER.rock * beat(HOVER.rate);
    const show = isLocal && !still ? refitShow(ship, nowMs) : null;
    const engineGoal = isLocal
      ? ship.thrusting || show?.flare === true
        ? 1
        : 0
      : Math.max(0, Math.min(1, (speed - SHIP.MAX_VELOCITY * 0.08) / CRUISE_SPEED));
    pose.engine = easeToward(
      pose.engine,
      engineGoal,
      dt,
      engineGoal > pose.engine ? ENGINE_TRAIL.riseMs : ENGINE_TRAIL.fallMs
    );
    pose.heat = easeToward(
      pose.heat,
      pose.engine,
      dt,
      pose.engine > pose.heat ? ENGINE_TRAIL.soakMs : ENGINE_TRAIL.coolMs
    );

    // Its bells and guns are where the fitted modules have them.
    const hull = isLocal ? ownShipHull(fitOf(ship)) : shipHull(fitOf(ship));
    if (!hull) {
      return;
    }
    const lost = ship.maxHealth > 0 ? 1 - Math.max(0, ship.health) / ship.maxHealth : 0;
    this.takeHit(frame, pose, ship, dt, blowFrom);
    // Rolls away from the struck side; a blow square on the nose or tail still tips it.
    const beam = Math.sin(pose.struck + ship.angle);
    const ring = pose.jolt * Math.cos(pose.joltAge * JOLT.rate);
    const roll = Math.max(
      -SHIP_BANK.maxRadians,
      Math.min(
        SHIP_BANK.maxRadians,
        level - JOLT.roll * ring * (beam < 0 ? Math.min(beam, -0.45) : Math.max(beam, 0.45))
      )
    );
    const flash = Math.max(
      ship.impactFlashFrames > 0 ? ship.impactFlashFrames / SHIP.IMPACT_FLASH_FRAMES : 0,
      pose.hurt
    );
    const assembly = (nowMs - ship.hullAssemblyStartedAt) / HULL_ASSEMBLY.durationMs;
    let spread = 0;
    let ignition = 1;
    if (assembly < 1) {
      if (still) {
        pose.assembled = true;
      } else {
        const remaining = 1 - Math.max(0, assembly);
        spread = HULL_ASSEMBLY.spread * remaining ** 3;
        // Running lights and engines stay dark until the facets close, then ignite.
        ignition = Math.max(0, Math.min(1, (assembly - 0.55) / 0.45));
        pose.assembled = false;
      }
    } else if (!pose.assembled) {
      pose.assembled = true;
      if (Number.isFinite(ship.hullAssemblyStartedAt) && assembly < 2) {
        this.assemblyFlare(frame, ship, color);
      }
    }

    const forwardX = Math.cos(ship.angle);
    const forwardY = -Math.sin(ship.angle);
    const fired = this.noteShots(pose, ship);
    pose.recoil = fired ? 1 : pose.recoil * Math.exp(-dt / weight.recoilMs);
    pose.muzzle = fired ? 1 : pose.muzzle * Math.exp(-dt / MUZZLE.lightMs);
    // Recoil nudges the drawn hull back along its heading; the ship itself never moves for it.
    const nudge = pose.recoil * weight.recoil * ship.r;
    const shove = JOLT.shove * pose.jolt * ship.r;
    const drawX = ship.position.x - forwardX * nudge - Math.cos(pose.struck) * shove;
    const drawY = ship.position.y - forwardY * nudge - Math.sin(pose.struck) * shove;

    // The pilot's pool of light on the floor under the hull.
    const pool = this.pool;
    const floor = crew === 'local' ? localFloorColor(color) : color;
    for (const c of CHANNELS) {
      pool.color[c] = floor[c];
    }
    pool.glow = ship.r * UNDERGLOW_PER_RADIUS;
    pool.alpha = UNDERGLOW[crew] * (0.75 + 0.25 * pose.engine) * ignition;
    if (pool.alpha > 0) {
      pushLine(frame, 'floor', drawX, drawY, drawX, drawY, pool);
    }

    // The fire on the floor behind the bells jumps about, but for a ship at rest or less motion.
    pose.blaze += (this.random() - pose.blaze) * (1 - Math.exp(-dt / 28));
    const jumps = alive * ENGINE_TRAIL.lightFlicker * (1 - ENGINE_TRAIL.calm * hover);
    const blaze = 1 + jumps * (pose.blaze - 0.5);
    const embers =
      ENGINE_TRAIL.embers * (1 + ENGINE_TRAIL.breath * hover * beat(ENGINE_TRAIL.breathRate));
    const fire = Math.max(ENGINE_TRAIL.idle, pose.engine * catching(pose)) * ignition;
    if (fire > 0) {
      const behind = ENGINE_TRAIL.floorBehind * ship.r;
      const glow = this.glow;
      for (const c of CHANNELS) {
        glow[c] =
          crew === 'local'
            ? pool.color[c]
            : color[c] + (ENGINE_TRAIL.sheath[c] - color[c]) * ENGINE_TRAIL.floorWarmth * pose.heat;
      }
      pushFloorLight(frame, drawX - forwardX * behind, drawY - forwardY * behind, {
        color: glow,
        reach: ENGINE_TRAIL.floorReach * ship.r,
        intensity:
          ENGINE_TRAIL.floorLight *
          fire *
          blaze *
          (1 + pose.kick) *
          (crew === 'local' ? FLOOR_LIGHT.localFire : 1),
      });
      const wake = ENGINE_TRAIL.wakeBehind * ship.r;
      pushBurstLight(
        frame,
        drawX - forwardX * wake,
        drawY - forwardY * wake,
        ENGINE_TRAIL.wakeReach * ship.r,
        ENGINE_TRAIL.wakeLight * fire * blaze,
        color
      );
    }

    if (pose.muzzle > 0.05 && ignition > 0) {
      pushFloorLight(frame, drawX + forwardX * ship.r, drawY + forwardY * ship.r, {
        color: MUZZLE_GLOW,
        reach: MUZZLE.floorReach * ship.r,
        intensity: MUZZLE.floorLight * pose.muzzle * pose.muzzle,
      });
    }

    const scale = ship.r / reachAt(hull, roll);
    const row: HullRow = {
      hull,
      x: drawX,
      y: drawY,
      scale,
      angle: -ship.angle,
      bank: roll,
      sway: pose.sway + hover * HOVER.flex * beat(HOVER.flexRate),
      gimbal: clampTo(
        pose.gimbal + hover * HOVER.twitch * beat(HOVER.twitchRate) ** 3,
        GIMBAL_MOST
      ),
      recoil: pose.recoil,
      fire: Math.min(1, fire * blaze * (1 + 0.3 * pose.kick)),
      radius: ship.r,
      reach: ship.r + spread * scale,
      spread,
      identity: color,
      engine: Math.max(fire, 0.4 * pose.heat * ignition, embers * ignition) * blaze,
      heat: pose.heat * ignition,
      struck: pose.struck,
      wound: pose.wound,
      muzzle: pose.muzzle * ignition,
      flash,
      damage: lost,
      cargo: input.cargo ?? 0,
      cargoLamp: cargoLamp(input.cargo ?? 0, nowMs) * ignition,
      glow: pose.engine * ignition,
      beacon: strobeAt(frame.time, pose.phase, still) * ignition,
      own: isLocal,
      mark: isLocal ? 0 : input.mark,
      glint: show?.glint ?? 0,
      glintOn: show?.on ?? 0,
    };
    pose.row = pose.row ? Object.assign(pose.row, row) : row;
    pushHull(frame, pose.row);

    const dim = 1 - YIELD_DEPTH * Math.min(1, input.crowds);
    if (ignition > 0) {
      this.muzzleTongues(frame, ship, pose.row, pose, color, dim);
      if (fired) {
        this.muzzleFlare(frame, ship, pose.row, color, dim);
      }
      this.strobes(frame, ship, pose.row, dim);
      // Swung round on the spot, its nose is pushed one way and its tail the other.
      const swing =
        speed < HOVER.stillBelow
          ? Math.min(1, Math.abs(pose.turnRate) / TRIM_JET.fullRate) * (1 - pose.engine) * blaze
          : 0;
      if (swing > 0.1) {
        this.trimJet(frame, ship, pose.row, TRIM_JET.nose, pose.turnRate < 0, swing * dim);
        this.trimJet(frame, ship, pose.row, TRIM_JET.tail, pose.turnRate > 0, swing * dim);
      }
      this.wisps(frame, ship, pose, pose.row, dt);
    }
    this.exhaust(frame, ship, pose, pose.row, color, dt, ignition, dim);
    this.vapour(frame, ship, pose, pose.row, dt, ignition);
  }

  private pose(id: string, ship: Ship): ShipPose {
    let pose = this.poses.get(id);
    if (!pose || pose.kitId !== ship.kitId) {
      const shots = new WeakSet<object>();
      // Shots already in flight when a hull comes into view were not fired just now.
      for (const laser of ship.lasers) {
        shots.add(laser);
      }
      pose = {
        kitId: ship.kitId,
        angle: ship.angle,
        turnRate: 0,
        sway: 0,
        swaySpeed: 0,
        gimbal: 0,
        phase: this.random() * 2 * Math.PI,
        jetLag: 0,
        blaze: 0.5,
        bank: 0,
        lastX: Number.NaN,
        lastY: Number.NaN,
        lastAngle: ship.angle,
        lastBank: 0,
        lastTime: Number.NaN,
        lastVx: 0,
        lastVy: 0,
        engine: 0,
        lastLevel: 0,
        kick: 0,
        heat: 0,
        health: ship.health,
        fullHealth: ship.maxHealth,
        hurt: 0,
        jolt: 0,
        joltAge: 0,
        cough: 0,
        struck: 0,
        // Aft and to port: where a hull first seen already hurt wears its scar.
        wound: 2.5,
        recoil: 0,
        muzzle: 0,
        trails: KIT_WEIGHT[ship.kitId].bore.map((_, nozzle) => createTrail(nozzle)),
        vapour: [createTrail(0), createTrail(0)],
        vapourLevel: 0,
        row: null,
        shots,
        seen: true,
        assembled: false,
      };
      this.poses.set(id, pose);
    }
    pose.seen = true;
    return pose;
  }

  /** A blow shows on the hull: sparks and light thrown off it; a failing hull trails smoke. */
  private takeHit(
    frame: SceneFrame,
    pose: ShipPose,
    ship: Ship,
    dtMs: number,
    blowFrom: (ship: Ship) => number
  ): void {
    // Another hull fitted holds another amount: that is no blow.
    const refitted = pose.fullHealth !== ship.maxHealth;
    const blow = ship.maxHealth > 0 && !refitted ? (pose.health - ship.health) / ship.maxHealth : 0;
    pose.health = ship.health;
    pose.fullHealth = ship.maxHealth;
    pose.hurt *= Math.exp(-dtMs / HULL_HIT.flashMs);
    pose.jolt *= Math.exp(-dtMs / JOLT.decayMs);
    pose.joltAge += dtMs / 1000;
    pose.cough *= Math.exp(-dtMs / JOLT.coughMs);
    const { x, y } = ship.position;
    const carryX = ship.velocity.x * GAME.FPS;
    const carryY = ship.velocity.y * GAME.FPS;
    if (blow > 0) {
      const force = Math.min(1, blow / HULL_HIT.heavy);
      pose.hurt = Math.max(pose.hurt, 0.55 + 0.45 * force);
      pose.jolt = Math.max(pose.jolt, 0.4 + 0.6 * force);
      pose.joltAge = 0;
      pose.cough = Math.max(pose.cough, 0.5 + 0.5 * force);
      const bearing = blowFrom(ship);
      // With nothing left to point at, the blow landed on the nose: a ship rams what it flies into.
      pose.struck = Number.isNaN(bearing) ? -ship.angle : bearing;
      pose.wound = pose.struck + ship.angle;
      const sparks = Math.round(HULL_HIT.sparks * (0.35 + 0.65 * force));
      for (let i = 0; i < sparks; i++) {
        const out = pose.struck + (this.random() - 0.5) * 2.4;
        const speed = ship.r * HULL_HIT.sparkSpeed * (0.4 + this.random());
        const from = ship.r * 0.75;
        frame.particles.spawn({
          x: x + Math.cos(out) * from,
          y: y + Math.sin(out) * from,
          vx: carryX * 0.5 + Math.cos(out) * speed,
          vy: carryY * 0.5 + Math.sin(out) * speed,
          t0: frame.time,
          life: 0.2 + 0.34 * this.random(),
          size0: 2.8,
          size1: 0.4,
          r: HIT_SPARK[0],
          g: HIT_SPARK[1],
          b: HIT_SPARK[2],
          a: 1,
          kind: PARTICLE_KIND.spark,
          drag: 5,
          curl: (this.random() - 0.5) * ship.r,
          seed: this.random(),
        });
      }
    }
    pushBurstLight(
      frame,
      x + Math.cos(pose.struck) * ship.r * HULL_HIT.lightOut,
      y + Math.sin(pose.struck) * ship.r * HULL_HIT.lightOut,
      ship.r * HULL_HIT.lightReach,
      HULL_HIT.light * pose.hurt * pose.hurt,
      HIT_SPARK
    );
    const left = ship.maxHealth > 0 ? ship.health / ship.maxHealth : 1;
    const failing = Math.max(0, 1 - left / HULL_HIT.smokeBelow);
    const scar = pose.wound - ship.angle;
    const scarX = x + Math.cos(scar) * ship.r * 0.7;
    const scarY = y + Math.sin(scar) * ship.r * 0.7;
    if (
      failing > 0 &&
      this.random() < HULL_HIT.smokePerSecond * (0.3 + 0.7 * failing) * (dtMs / 1000)
    ) {
      frame.particles.spawn({
        x: scarX + (this.random() - 0.5) * ship.r * 0.3,
        y: scarY + (this.random() - 0.5) * ship.r * 0.3,
        vx: carryX * 0.25,
        vy: carryY * 0.25,
        t0: frame.time,
        life: 0.55 + 0.35 * this.random(),
        size0: ship.r * 0.16,
        size1: ship.r * 0.55,
        r: HULL_SMOKE[0],
        g: HULL_SMOKE[1],
        b: HULL_SMOKE[2],
        a: 0.65 + 0.3 * failing,
        kind: PARTICLE_KIND.smoke,
        drag: 1.2,
        curl: (this.random() - 0.5) * ship.r * 0.5,
        seed: this.random(),
      });
    }
    if (left < HULL_HIT.arcBelow && this.random() < HULL_HIT.arcsPerSecond * (dtMs / 1000)) {
      for (let i = 0; i < 4; i++) {
        const out = scar + (this.random() - 0.5) * 1.8;
        const speed = ship.r * (2 + 3 * this.random());
        frame.particles.spawn({
          x: x + Math.cos(scar) * ship.r * 0.95,
          y: y + Math.sin(scar) * ship.r * 0.95,
          vx: carryX * 0.8 + Math.cos(out) * speed,
          vy: carryY * 0.8 + Math.sin(out) * speed,
          t0: frame.time,
          life: 0.14 + 0.2 * this.random(),
          size0: 2,
          size1: 0.3,
          r: ARC_SPARK[0],
          g: ARC_SPARK[1],
          b: ARC_SPARK[2],
          a: 1,
          kind: PARTICLE_KIND.spark,
          drag: 6,
          curl: (this.random() - 0.5) * ship.r,
          seed: this.random(),
        });
      }
    }
  }

  /** True when the ship has a shot this scene has not seen that is still at its guns. */
  private noteShots(pose: ShipPose, ship: Ship): boolean {
    let fired = false;
    const reach = ship.r * MUZZLE.freshRadii;
    for (const laser of ship.lasers) {
      if (pose.shots.has(laser)) {
        continue;
      }
      pose.shots.add(laser);
      const away = Math.hypot(
        laser.position.x - ship.position.x,
        laser.position.y - ship.position.y
      );
      fired ||= away < reach;
    }
    return fired;
  }

  /** Place a point of the hull's model on the drawn, banked hull. Leaves the world position in `corner`. */
  private placeOnHull(stand: HullStand, { x, y, z }: Pick<HullMount, 'x' | 'y' | 'z'>): void {
    const across = y * Math.cos(stand.bank) - z * HULL_DEPTH * Math.sin(stand.bank);
    const size = stand.scale * (1 + HULL_LOOM * Math.sin(stand.bank) * across);
    const cos = Math.cos(stand.angle);
    const sin = Math.sin(stand.angle);
    this.corner[0] = stand.x + (cos * x - sin * across) * size;
    this.corner[1] = stand.y + (sin * x + cos * across) * size;
  }

  /** Where a shot is born: ahead of the nose, in line with the hull. Leaves it in `corner`. */
  private placeFocus(row: HullRow): void {
    const { bake, fit } = row.hull;
    this.placeOnHull(row, { x: bake.nose + KIT_WEIGHT[fit.kitId].focus, y: 0, z: 0 });
  }

  /**
   * The fire of a shot while it lasts: a tongue off every barrel in to the point the bolt left
   * from, and a blade thrown on ahead of it with two short ones across.
   */
  private muzzleTongues(
    frame: SceneFrame,
    ship: Ship,
    row: HullRow,
    pose: ShipPose,
    color: Readonly<Rgb>,
    dim: number
  ): void {
    const level = pose.muzzle * pose.muzzle;
    if (level < 0.03) {
      return;
    }
    const weight = KIT_WEIGHT[ship.kitId];
    const forwardX = Math.cos(ship.angle);
    const forwardY = -Math.sin(ship.angle);
    const alpha = Math.min(1, 0.25 + level) * dim;
    const heat = MUZZLE.tongueHeat;
    this.placeFocus(row);
    const [fx, fy] = this.corner;
    // The flash lights every hull and rock near it, the ship that fired included, in the shot's colour.
    const ahead = MUZZLE.lightAhead * ship.r;
    pushBurstLight(
      frame,
      fx + forwardX * ahead,
      fy + forwardY * ahead,
      MUZZLE.lightReach * ship.r,
      MUZZLE.light * level,
      color
    );
    for (const gun of row.hull.bake.guns) {
      this.placeOnHull(row, gun);
      const dx = fx - this.corner[0];
      const dy = fy - this.corner[1];
      const length = Math.hypot(dx, dy) || 1;
      const width = weight.tongue * ship.r * (0.4 + 0.6 * level);
      // The broad head sits at the meeting point and the fire thins back into its barrel.
      pushLance(frame, fx, fy, dx / length, dy / length, length, width, heat, alpha, color);
    }
    const blade = MUZZLE.blade * weight.flash * ship.r * (0.3 + 0.7 * level);
    const across = MUZZLE.cross * weight.flash * ship.r * level;
    const width = MUZZLE.bladeWidth * weight.flash * ship.r * (0.4 + 0.6 * level);
    pushLance(frame, fx, fy, -forwardX, -forwardY, blade, width * 1.4, heat, alpha, color);
    for (const side of [1, -1]) {
      const dx = (forwardX * 0.35 - forwardY * side) / 1.06;
      const dy = (forwardY * 0.35 + forwardX * side) / 1.06;
      pushLance(frame, fx, fy, -dx, -dy, across, width * 0.7, heat, alpha, color);
    }
  }

  /** The instant of a shot: a flash on each barrel's lip and where they meet, and sparks spat on ahead and aside. */
  private muzzleFlare(
    frame: SceneFrame,
    ship: Ship,
    row: HullRow,
    color: Readonly<Rgb>,
    dim: number
  ): void {
    const forwardX = Math.cos(ship.angle);
    const forwardY = -Math.sin(ship.angle);
    const carryX = ship.velocity.x * GAME.FPS;
    const carryY = ship.velocity.y * GAME.FPS;
    const size = ship.r * KIT_WEIGHT[ship.kitId].flash;
    for (const gun of row.hull.bake.guns) {
      this.placeOnHull(row, gun);
      this.flashHere(frame, carryX, carryY, size, color, dim);
    }
    this.placeFocus(row);
    this.flashHere(frame, carryX, carryY, size * MUZZLE.meeting, color, dim);
    const [fx, fy] = this.corner;
    // Burning grains in the pilot's colour: fast off the flash, stopped short by the air, bending as they die.
    for (let i = 0; i < 12; i++) {
      const turn = (this.random() - 0.5) * 1.9;
      const speed = ship.r * (4 + this.random() * 9);
      const hot = this.random() * 0.3;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      frame.particles.spawn({
        x: fx,
        y: fy,
        vx: carryX + (forwardX * cos - forwardY * sin) * speed,
        vy: carryY + (forwardX * sin + forwardY * cos) * speed,
        t0: frame.time,
        life: 0.14 + this.random() * 0.18,
        size0: 0.8 + this.random() * 0.7,
        size1: 0.2,
        r: color[0] + (MUZZLE_FLASH[0] - color[0]) * hot,
        g: color[1] + (MUZZLE_FLASH[1] - color[1]) * hot,
        b: color[2] + (MUZZLE_FLASH[2] - color[2]) * hot,
        a: 1,
        kind: PARTICLE_KIND.spark,
        drag: 10,
        curl: (this.random() - 0.5) * ship.r * 0.9,
        seed: this.random(),
      });
    }
  }

  /** One flash at `corner`: a white heart in burning powder in a breath of the pilot's colour. */
  private flashHere(
    frame: SceneFrame,
    vx: number,
    vy: number,
    size: number,
    color: Readonly<Rgb>,
    dim: number
  ): void {
    for (const [tone, share, life, alpha] of [
      [color, 1.45, MUZZLE.flareLife * 1.5, 0.4],
      [MUZZLE_FIRE, 0.85, MUZZLE.flareLife * 1.2, 0.75],
      [MUZZLE_FLASH, 0.3, MUZZLE.flareLife, 1],
    ] as const) {
      frame.particles.spawn({
        x: this.corner[0],
        y: this.corner[1],
        vx,
        vy,
        t0: frame.time,
        life,
        size0: size * share,
        size1: size * share * 0.5,
        r: tone[0],
        g: tone[1],
        b: tone[2],
        a: alpha * dim,
        kind: PARTICLE_KIND.flash,
        drag: 0,
        seed: this.random(),
      });
    }
  }

  /**
   * Every nozzle's bell glow and exhaust ribbon. A new sample leaves the drawn
   * bell each frame while the engine runs; the ribbon then joins the live
   * samples, so it stays on the bell, curls where the hull turned and thins out.
   */
  private exhaust(
    frame: SceneFrame,
    ship: Ship,
    pose: ShipPose,
    row: HullRow,
    identity: Readonly<Rgb>,
    dtMs: number,
    ignition: number,
    dim: number
  ): void {
    const { bells } = row.hull.bake;
    const { x, y } = row;
    const weight = KIT_WEIGHT[ship.kitId];
    const level = Math.max(ENGINE_TRAIL.idle, pose.engine * catching(pose)) * ignition;
    const dt = dtMs / 1000;
    // Riding a contour faster than cruise stretches the plume and heats the engine toward violet.
    const boost = contourSpeedStrength(ship) * level;
    const turning = Math.min(1, Math.abs(pose.bank) / SHIP_BANK.maxRadians);
    const plume = enginePlume(ship.loadout.engine);
    const life =
      (ENGINE_TRAIL.minLife + (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level) *
      plume.life *
      (1 - ENGINE_TRAIL.turnShorten * turning * turning);
    const ignite = level >= ENGINE_TRAIL.ignitePuffAt && pose.lastLevel < ENGINE_TRAIL.ignitePuffAt;
    pose.lastLevel = level;
    pose.kick = ignite ? 1 : pose.kick * Math.exp(-dtMs / ENGINE_TRAIL.kickMs);
    const kick = 1 + ENGINE_TRAIL.kick * pose.kick;
    const flame = this.flame;
    // The heat never covers the crew hue: a partner's tail keeps its callsign at contour speed.
    for (const c of CHANNELS) {
      const hue = identity[c] + (CONTOUR_BOOST_LIGHT[c] - identity[c]) * boost * BOOST_TINT_MAX;
      flame[c] = hue + (plume.flame[c] - hue) * plume.heat * level;
    }
    const tint = this.tint;
    for (const c of CHANNELS) {
      tint[c] = flame[c];
    }
    const grey = ENGINE_TRAIL.tintGrey * Math.min(...tint);
    const full = Math.max(...tint) - grey;
    for (const c of CHANNELS) {
      tint[c] = ((tint[c] - grey) / full) ** ENGINE_TRAIL.tintPower;
    }
    const exhaust =
      weight.exhaust *
      ship.r *
      (0.12 + 0.88 * level) *
      (1 + ENGINE_TRAIL.boostSpeed * boost) *
      plume.speed *
      kick;
    const running = dt > 0 && ignition > 0;
    // The poses this frame's samples are laid between: last frame's drawn pose and this one.
    const resumed = Number.isFinite(pose.lastX) && Number.isFinite(pose.lastTime);
    const fromX = resumed ? pose.lastX : x;
    const fromY = resumed ? pose.lastY : y;
    const turn = resumed ? wrapAngle(ship.angle - pose.lastAngle) : 0;
    const fromAngle = ship.angle - turn;
    const fromBank = resumed ? pose.lastBank : row.bank;
    const span = resumed ? Math.max(0, frame.time - pose.lastTime) : 0;
    // The hull's path between the two poses is a Hermite curve on its velocities at each end,
    // so a slow frame's samples bend round the turn instead of cutting a straight chord.
    const velocityX = ship.velocity.x * GAME.FPS;
    const velocityY = ship.velocity.y * GAME.FPS;
    const chord = Math.hypot(x - fromX, y - fromY);
    // Each sample keeps the drift of its own moment, so the plume has no corner at a frame's edge.
    const carry = ENGINE_TRAIL.carry;
    const fromCarryX = (resumed ? pose.lastVx : velocityX) * carry;
    const fromCarryY = (resumed ? pose.lastVy : velocityY) * carry;
    // The jet's own heading trails the hull's a little (`steadyMs`), so stick corrections cancel.
    const fromLag = pose.jetLag;
    pose.jetLag = Math.max(
      -ENGINE_TRAIL.steadyLag,
      Math.min(ENGINE_TRAIL.steadyLag, (fromLag + turn) * Math.exp(-dtMs / ENGINE_TRAIL.steadyMs))
    );
    const t0 = tangentScale(pose.lastVx, pose.lastVy, span, chord);
    const t1 = tangentScale(velocityX, velocityY, span, chord);
    const fromTx = pose.lastVx * t0;
    const fromTy = pose.lastVy * t0;
    const toTx = velocityX * t1;
    const toTy = velocityY * t1;
    const steps = running
      ? Math.max(
          1,
          Math.min(
            ENGINE_TRAIL.maxSamplesPerFrame,
            Math.max(
              Math.ceil(dt * ENGINE_TRAIL.samplesPerSecond),
              Math.ceil(Math.abs(turn) * ENGINE_TRAIL.samplesPerRadian)
            )
          )
        )
      : 0;
    pose.lastX = x;
    pose.lastY = y;
    pose.lastAngle = ship.angle;
    pose.lastBank = row.bank;
    pose.lastTime = frame.time;
    pose.lastVx = velocityX;
    pose.lastVy = velocityY;
    for (const [n, nozzle] of bells.entries()) {
      const trail = pose.trails[n] as NozzleTrail;
      const swung = gimbalAt(ship.kitId, row.gimbal, nozzle.x, nozzle.y);
      const lip = { x: nozzle.x, y: nozzle.y + swung, z: nozzle.z };
      this.placeOnHull(row, lip);
      const bellX = this.corner[0];
      const bellY = this.corner[1];
      // A teleport (respawn, correction) starts a fresh ribbon instead of streaking across.
      const jumped =
        Number.isFinite(trail.lastX) &&
        Math.hypot(bellX - trail.lastX, bellY - trail.lastY) > ship.r * 4;
      trail.lastX = bellX;
      trail.lastY = bellY;
      if (ignition > 0) {
        // The bell's halo: a one-frame glow the bloom pass spreads, on at idle as a pilot light.
        const warm = Math.max(pose.heat, ENGINE_TRAIL.pilotLight);
        const halo =
          ship.r * ENGINE_TRAIL.haloPerRadius * (0.45 + 0.55 * level) * plume.halo * kick;
        frame.particles.spawn({
          x: bellX,
          y: bellY,
          vx: 0,
          vy: 0,
          t0: frame.time,
          // Gone by the next frame's own: a halo left behind the bell would bead the trail.
          life: 0.004,
          size0: halo,
          size1: halo,
          r: flame[0] + (ENGINE_TRAIL.sheath[0] - flame[0]) * warm,
          g: flame[1] + (ENGINE_TRAIL.sheath[1] - flame[1]) * warm,
          b: flame[2] + (ENGINE_TRAIL.sheath[2] - flame[2]) * warm,
          a: (0.34 + 0.3 * level) * ignition * dim,
          kind: PARTICLE_KIND.glow,
          drag: 0,
          seed: this.random(),
        });
      }
      if (running) {
        const rate = ENGINE_TRAIL.embersPerSecond * (1 + ENGINE_TRAIL.emberTurnBoost * turning);
        if (this.random() < rate * pose.engine * ignition * dt) {
          this.ember(frame, ship, bellX, bellY, exhaust);
        }
        if (this.random() < weight.smoke * pose.engine * ignition * dim * dt) {
          this.exhaustSmoke(frame, ship, bellX, bellY, exhaust, identity);
        }
      }
      if (ignite) {
        this.ignitionPuff(frame, ship, bellX, bellY, flame);
      }
      const bore = (weight.bore[n] as number) * ship.r * plume.width;
      // Round a turn the engine on the outside works harder than the one it pivots about.
      const outside = Math.sign(nozzle.y) * Math.sign(pose.bank) * turning;
      const work =
        1 + (outside > 0 ? ENGINE_TRAIL.outsideFlare : ENGINE_TRAIL.insideEase) * outside;
      const wide = 1 + ENGINE_TRAIL.flareWidth * (work - 1);
      const halfWidth = bore * (0.4 + 0.75 * level) * (1 + 0.25 * boost) * kick * wide;
      const alpha = ENGINE_TRAIL.alpha * dim * (0.4 + 0.6 * level);
      // A fresh ribbon has no previous pose to fill in from: it starts at the bell. A cold engine
      // has no steps, so it lays nothing.
      const fresh = jumped || trail.idle;
      for (let i = fresh ? Math.max(1, steps) : 1; i <= steps; i++) {
        const u = i / steps;
        const angle = fromAngle + turn * u;
        const u2 = u * u;
        const u3 = u2 * u;
        const startWeight = 2 * u3 - 3 * u2 + 1;
        const endWeight = 3 * u2 - 2 * u3;
        const startTangent = u3 - 2 * u2 + u;
        const endTangent = u3 - u2;
        const stand = this.stand;
        stand.x = fromX * startWeight + x * endWeight + fromTx * startTangent + toTx * endTangent;
        stand.y = fromY * startWeight + y * endWeight + fromTy * startTangent + toTy * endTangent;
        stand.scale = row.scale;
        stand.angle = -angle;
        stand.bank = fromBank + (row.bank - fromBank) * u;
        this.placeOnHull(stand, lip);
        trail.flicker +=
          (1 - ENGINE_TRAIL.flicker / 2 + ENGINE_TRAIL.flicker * this.random() - trail.flicker) *
          0.22;
        const jet = angle - (fromLag + (pose.jetLag - fromLag) * u);
        trail.billow += (ENGINE_TRAIL.billows * exhaust * (span / steps)) / ship.r;
        this.pushSample(
          trail,
          this.corner[0],
          this.corner[1],
          fromCarryX + (velocityX * carry - fromCarryX) * u - Math.cos(jet) * exhaust,
          fromCarryY + (velocityY * carry - fromCarryY) * u + Math.sin(jet) * exhaust,
          frame.time - (1 - u) * span,
          life * (weight.reach[n] as number) * work,
          halfWidth * trail.flicker,
          alpha * (0.85 + 0.15 * trail.flicker),
          fresh && i === steps,
          trail.billow
        );
      }
      trail.idle = !running;
      this.ribbon(frame, trail, tint, ship.r, running, weight, pose.heat);
    }
  }

  private pushSample(
    trail: NozzleTrail,
    x: number,
    y: number,
    vx: number,
    vy: number,
    t0: number,
    life: number,
    halfWidth: number,
    alpha: number,
    starts: boolean,
    billow: number
  ): void {
    const o = trail.head * SAMPLE;
    const s = trail.samples;
    s[o] = x;
    s[o + 1] = y;
    s[o + 2] = vx;
    s[o + 3] = vy;
    s[o + 4] = t0;
    s[o + 5] = life;
    s[o + 6] = halfWidth;
    s[o + 7] = alpha;
    s[o + 8] = starts ? 1 : 0;
    s[o + 9] = billow;
    trail.head = (trail.head + 1) % ENGINE_TRAIL.maxSamples;
    trail.count = Math.min(trail.count + 1, ENGINE_TRAIL.maxSamples);
  }

  /** Dark, heavy smoke off a labouring engine, lit a little by its pilot's flame. */
  private exhaustSmoke(
    frame: SceneFrame,
    ship: Ship,
    x: number,
    y: number,
    exhaust: number,
    identity: Readonly<Rgb>
  ): void {
    const back = ship.angle + Math.PI + (this.random() - 0.5) * 0.25;
    const speed = exhaust * (0.7 + 0.25 * this.random());
    const off = ship.r * 0.55;
    frame.particles.spawn({
      x: x + Math.cos(back) * off,
      y: y - Math.sin(back) * off,
      vx: ship.velocity.x * GAME.FPS * ENGINE_TRAIL.carry + Math.cos(back) * speed,
      vy: ship.velocity.y * GAME.FPS * ENGINE_TRAIL.carry - Math.sin(back) * speed,
      t0: frame.time,
      life: 0.5 + 0.3 * this.random(),
      size0: ship.r * 0.12,
      size1: ship.r * 0.42,
      r: 0.14 + 0.2 * identity[0],
      g: 0.14 + 0.2 * identity[1],
      b: 0.16 + 0.2 * identity[2],
      a: 0.42,
      kind: PARTICLE_KIND.smoke,
      drag: ENGINE_TRAIL.drag,
      curl: (this.random() - 0.5) * ship.r * 0.4,
      seed: this.random(),
    });
  }

  /** The strobes' glare, for the bloom to spread off the wings; the hull itself is lit by `HullRow.beacon`. */
  private strobes(frame: SceneFrame, ship: Ship, row: HullRow, dim: number): void {
    if (row.beacon < 0.05) {
      return;
    }
    const [x, y] = BEACONS.at[ship.kitId];
    const size = ship.r * STROBE.haloPerRadius;
    for (const side of [1, -1]) {
      this.placeOnHull(row, { x, y: y * side, z: 0 });
      frame.particles.spawn({
        x: this.corner[0],
        y: this.corner[1],
        vx: 0,
        vy: 0,
        t0: frame.time,
        life: 0.004,
        size0: size,
        size1: size,
        r: BEACONS.color[0],
        g: BEACONS.color[1],
        b: BEACONS.color[2],
        a: 0.8 * row.beacon * dim,
        kind: PARTICLE_KIND.glow,
        drag: 0,
        seed: this.random(),
      });
    }
  }

  /** The bells stay hot after the thrust cuts, and the last gas curls off them, pale and slow. */
  private wisps(frame: SceneFrame, ship: Ship, pose: ShipPose, row: HullRow, dtMs: number): void {
    const rate = WISP.perSecond * Math.max(0, pose.heat - pose.engine) * (dtMs / 1000);
    for (const bell of row.hull.bake.bells) {
      if (this.random() >= rate) {
        continue;
      }
      this.placeOnHull(row, bell);
      const back = ship.angle + Math.PI + (this.random() - 0.5) * 0.7;
      const speed = ship.r * (0.8 + 1.4 * this.random());
      frame.particles.spawn({
        x: this.corner[0],
        y: this.corner[1],
        vx: ship.velocity.x * GAME.FPS * 0.5 + Math.cos(back) * speed,
        vy: ship.velocity.y * GAME.FPS * 0.5 - Math.sin(back) * speed,
        t0: frame.time,
        life: WISP.life * (0.7 + 0.6 * this.random()),
        size0: ship.r * 0.08,
        size1: ship.r * 0.3,
        r: PUFF[0] * 0.6 + row.identity[0] * 0.4,
        g: PUFF[1] * 0.6 + row.identity[1] * 0.4,
        b: PUFF[2] * 0.6 + row.identity[2] * 0.4,
        a: 0.3,
        kind: PARTICLE_KIND.smoke,
        drag: 2.2,
        curl: (this.random() - 0.5) * ship.r * 1.2,
        seed: this.random(),
      });
    }
  }

  /** A thruster on one flank, `at` hull radii ahead of the middle, blowing a short jet of cold gas. */
  private trimJet(
    frame: SceneFrame,
    ship: Ship,
    row: HullRow,
    at: number,
    toPort: boolean,
    level: number
  ): void {
    const side = toPort ? 1 : -1;
    const [cos, sin] = [Math.cos(ship.angle), Math.sin(ship.angle)];
    const from = TRIM_JET.out * ship.r * side;
    pushLance(
      frame,
      row.x + cos * at * ship.r - sin * from,
      row.y - sin * at * ship.r - cos * from,
      sin * side,
      cos * side,
      TRIM_JET.length * ship.r * level,
      TRIM_JET.width * ship.r,
      0,
      TRIM_JET.alpha * level,
      PUFF
    );
  }

  /** Two dim threads off the wingtips while the hull lies over in a hard, fast turn. */
  private vapour(
    frame: SceneFrame,
    ship: Ship,
    pose: ShipPose,
    row: HullRow,
    dtMs: number,
    ignition: number
  ): void {
    const lean = Math.abs(pose.bank) / SHIP_BANK.maxRadians;
    const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
    const pace = speed / CRUISE_SPEED;
    // A hull that spins faster than it flies would throw its threads round ahead of itself.
    const swing = Math.abs(pose.turnRate) * ship.r;
    const onward = Math.max(0, Math.min(1, (speed * GAME.FPS) / Math.max(1, swing) - 1));
    const strength =
      Math.max(0, Math.min(1, (lean - VAPOUR.from) / (VAPOUR.full - VAPOUR.from))) *
      Math.min(1, pace) *
      onward *
      ignition;
    pose.vapourLevel = easeToward(pose.vapourLevel, strength, dtMs, VAPOUR.fadeMs);
    if (pose.vapourLevel < 0.02) {
      for (const trail of pose.vapour) {
        trail.count = 0;
        trail.idle = true;
      }
      return;
    }
    const running = dtMs > 0;
    const tint = this.tint;
    for (const c of CHANNELS) {
      const hue = row.identity[c] + (1 - row.identity[c]) * VAPOUR.pale;
      tint[c] = hue * pose.vapourLevel;
    }
    const tip = VAPOUR.tip[ship.kitId];
    for (const [i, trail] of pose.vapour.entries()) {
      this.placeOnHull(row, { x: tip[0], y: i ? tip[1] : -tip[1], z: 0 });
      const [tipX, tipY] = this.corner;
      const jumped = Math.hypot(tipX - trail.lastX, tipY - trail.lastY) > ship.r * 4;
      trail.lastX = tipX;
      trail.lastY = tipY;
      if (running) {
        this.pushSample(
          trail,
          tipX,
          tipY,
          0,
          0,
          frame.time,
          VAPOUR.life,
          VAPOUR.halfWidth * ship.r,
          VAPOUR.alpha,
          trail.idle || jumped,
          0
        );
      }
      trail.idle = false;
      this.ribbon(frame, trail, tint, ship.r, true, VAPOUR, 0);
    }
  }

  /** Join one nozzle's live samples, newest first, into ribbon segments; `lit` while its bell feeds them. */
  private ribbon(
    frame: SceneFrame,
    trail: NozzleTrail,
    tint: Readonly<Rgb>,
    hullRadius: number,
    lit: boolean,
    weight: Pick<KitWeight, 'shocks' | 'wobble'>,
    hot: number
  ): void {
    const s = trail.samples;
    const cap = ENGINE_TRAIL.maxSamples;
    const time = frame.time;
    let knots = 0;
    let live = 0;
    for (let i = 0; i < trail.count; i++) {
      const o = ((trail.head - 1 - i + cap) % cap) * SAMPLE;
      const age = Math.max(0, time - (s[o + 4] as number));
      const life = s[o + 5] as number;
      if (age >= life) {
        break;
      }
      live += 1;
      let px = particlePositionAt(s[o] as number, s[o + 2] as number, ENGINE_TRAIL.drag, age);
      let py = particlePositionAt(s[o + 1] as number, s[o + 3] as number, ENGINE_TRAIL.drag, age);
      // The end of the tail wavers across its own exhaust direction; the hot root stays on the bell.
      const vx = s[o + 2] as number;
      const vy = s[o + 3] as number;
      const speed = Math.hypot(vx, vy);
      const progress = age / life;
      const reach =
        knots > 0 ? Math.hypot(px - (this.knotX[0] as number), py - (this.knotY[0] as number)) : 0;
      if (speed > 1e-3) {
        const weave =
          weight.wobble *
          Math.sin((s[o + 4] as number) * ENGINE_TRAIL.wobbleRate) *
          (s[o + 6] as number) *
          progress *
          progress;
        px += (-vy / speed) * weave;
        py += (vx / speed) * weave;
      }
      const previous = knots - 1;
      const close =
        previous >= 0 &&
        Math.hypot(px - (this.knotX[previous] as number), py - (this.knotY[previous] as number)) <
          ENGINE_TRAIL.minKnotSpacing;
      if (!close) {
        this.knotX[knots] = px;
        this.knotY[knots] = py;
        this.knotSample[knots] = o;
        this.knotProgress[knots] = progress;
        this.knotCooled[knots] = Math.max(
          progress / ENGINE_TRAIL.coolShare,
          reach / (ENGINE_TRAIL.flameReach * hullRadius)
        );
        knots += 1;
      }
      // A sample that started a ribbon ends this one: nothing older joins it.
      if ((s[o + 8] as number) > 0) {
        break;
      }
    }
    // Older samples are spent or belong to a ribbon that already ended: forget them.
    trail.count = live;
    this.smoothKnots(knots);
    this.easeBends(knots, s);
    this.knotReach[0] = 0;
    for (let k = 1; k < knots; k++) {
      this.knotReach[k] =
        (this.knotReach[k - 1] as number) +
        Math.hypot(
          (this.knotX[k] as number) - (this.knotX[k - 1] as number),
          (this.knotY[k] as number) - (this.knotY[k - 1] as number)
        );
    }
    for (let k = 0; k + 1 < knots; k++) {
      this.knot(this.knotA, s, k, knots, tint, hullRadius, lit, weight.shocks, hot);
      this.knot(this.knotB, s, k + 1, knots, tint, hullRadius, lit, weight.shocks, hot);
      pushRibbonSegment(frame, this.knotA, this.knotB);
    }
  }

  /** Round the path off and let its sway diffuse with age, holding both ends: the first stays on the bell. */
  private smoothKnots(knots: number): void {
    const sums = this.knotSums;
    for (const axis of [this.knotX, this.knotY]) {
      for (let pass = 0; pass < ENGINE_TRAIL.smoothing; pass++) {
        let before = axis[0] as number;
        for (let k = 1; k + 1 < knots; k++) {
          const here = axis[k] as number;
          axis[k] = (before + 2 * here + (axis[k + 1] as number)) / 4;
          before = here;
        }
      }
      for (let pass = 0; pass < 2; pass++) {
        sums[0] = 0;
        for (let k = 0; k < knots; k++) {
          sums[k + 1] = (sums[k] as number) + (axis[k] as number);
        }
        for (let k = 1; k + 1 < knots; k++) {
          const age = Math.min(1, (this.knotProgress[k] as number) / ENGINE_TRAIL.diffuseBy);
          const wide = Math.min(ENGINE_TRAIL.diffuse * age, k, knots - 1 - k);
          const whole = Math.floor(wide);
          // The two outermost knots count for the fraction of a step the window reaches into them.
          const part = wide - whole;
          const inner = (sums[k + whole + 1] as number) - (sums[k - whole] as number);
          const outer =
            part > 0
              ? ((sums[k + whole + 2] as number) -
                  (sums[k + whole + 1] as number) +
                  (sums[k - whole] as number) -
                  (sums[k - whole - 1] as number)) *
                part
              : 0;
          axis[k] = (inner + outer) / (2 * wide + 1);
        }
      }
    }
  }

  /** Lay the path out again from the bell, each step turned from the last no further than its length allows. */
  private easeBends(knots: number, samples: Float64Array): void {
    const [xs, ys] = [this.knotX, this.knotY];
    let [fromX, fromY] = [xs[0] as number, ys[0] as number];
    let heading = Number.NaN;
    for (let k = 1; k < knots; k++) {
      const [x, y] = [xs[k] as number, ys[k] as number];
      const long = Math.hypot(x - fromX, y - fromY);
      const wanted = Math.atan2(y - fromY, x - fromX);
      [fromX, fromY] = [x, y];
      if (long < 1e-6) {
        xs[k] = xs[k - 1] as number;
        ys[k] = ys[k - 1] as number;
        continue;
      }
      const half = samples[(this.knotSample[k] as number) + 6] as number;
      heading = Number.isNaN(heading)
        ? wanted
        : heading + clampTo(wrapAngle(wanted - heading), long / (ENGINE_TRAIL.bendRound * half));
      xs[k] = (xs[k - 1] as number) + Math.cos(heading) * long;
      ys[k] = (ys[k - 1] as number) + Math.sin(heading) * long;
    }
  }

  /** Radius of the circle through knot `k` and the path a few knots either side of it. */
  private bendRadius(k: number, knots: number): number {
    const reach = Math.min(ENGINE_TRAIL.bendReach, k, knots - 1 - k);
    if (reach < 1) {
      return Infinity;
    }
    const x = this.knotX[k] as number;
    const y = this.knotY[k] as number;
    const ax = (this.knotX[k - reach] as number) - x;
    const ay = (this.knotY[k - reach] as number) - y;
    const bx = (this.knotX[k + reach] as number) - x;
    const by = (this.knotY[k + reach] as number) - y;
    const area = Math.abs(ax * by - ay * bx);
    if (area < 1e-6) {
      return ax * bx + ay * by > 0 ? 0 : Infinity;
    }
    return (Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(bx - ax, by - ay)) / (2 * area);
  }

  /** Fill `out` with knot `k`: its place, the path's left normal there, width, heat and colour. */
  private knot(
    out: RibbonKnot,
    samples: Float64Array,
    k: number,
    knots: number,
    tint: Readonly<Rgb>,
    hullRadius: number,
    lit: boolean,
    shocks: number,
    hot: number
  ): void {
    const o = this.knotSample[k] as number;
    const progress = this.knotProgress[k] as number;
    const cooled = this.knotCooled[k] as number;
    const before = Math.max(0, k - 1);
    const after = Math.min(knots - 1, k + 1);
    const tx = (this.knotX[before] as number) - (this.knotX[after] as number);
    const ty = (this.knotY[before] as number) - (this.knotY[after] as number);
    const step = Math.hypot(tx, ty) || 1;
    out.x = this.knotX[k] as number;
    out.y = this.knotY[k] as number;
    out.nx = -ty / step;
    out.ny = tx / step;
    // The far end is free; so is the near one once the engine stops feeding it.
    const length = this.knotReach[knots - 1] as number;
    const reach = this.knotReach[k] as number;
    const open =
      endTaper(length - reach, length, hullRadius) *
      (lit ? 1 : endTaper(reach, length, hullRadius));
    const width = (samples[o + 6] as number) * plumeShape(progress, cooled, shocks) * open;
    const bend = ENGINE_TRAIL.bendShare * this.bendRadius(k, knots);
    out.halfWidth = Math.min(width, Math.max(bend, ENGINE_TRAIL.bendFloor * width));
    out.heat = plumeHeat(cooled, shocks) * (0.35 + 0.65 * hot);
    // Orange at the lip of a hot bell, then the pilot's own colour the rest of the way.
    const heat = hot * Math.max(0, 1 - cooled / ENGINE_TRAIL.lip);
    const own = 1 - heat * heat;
    out.r = Math.min(1, tint[0] * own + ENGINE_TRAIL.sheath[0] * heat);
    out.g = Math.min(1, tint[1] * own + ENGINE_TRAIL.sheath[1] * heat);
    out.b = Math.min(1, tint[2] * own + ENGINE_TRAIL.sheath[2] * heat);
    out.alpha = (samples[o + 7] as number) * (1 - progress) ** ENGINE_TRAIL.fadePower * open;
    out.along = samples[o + 9] as number;
    out.churn = Math.max(
      0,
      Math.min(
        1,
        (progress - ENGINE_TRAIL.churnFrom) / (ENGINE_TRAIL.churnBy - ENGINE_TRAIL.churnFrom)
      )
    );
  }

  /** One ember spat out with the exhaust, drifting wide of the ribbon as it burns out. */
  private ember(frame: SceneFrame, ship: Ship, x: number, y: number, exhaust: number): void {
    const turn = ship.angle + Math.PI + (this.random() - 0.5) * 0.7;
    const speed = exhaust * (0.7 + 0.8 * this.random());
    frame.particles.spawn({
      x,
      y,
      vx: ship.velocity.x * GAME.FPS * ENGINE_TRAIL.carry + Math.cos(turn) * speed,
      vy: ship.velocity.y * GAME.FPS * ENGINE_TRAIL.carry - Math.sin(turn) * speed,
      t0: frame.time,
      life: 0.22 + 0.26 * this.random(),
      size0: 1.9,
      size1: 0.3,
      r: 1,
      g: 0.62,
      b: 0.24,
      a: 0.9,
      kind: PARTICLE_KIND.spark,
      drag: 9,
      curl: (this.random() - 0.5) * ship.r * 0.8,
      seed: this.random(),
    });
  }

  /** A spool-up throws a small puff of the crew's flame and a few sparks out of the bell. */
  private ignitionPuff(
    frame: SceneFrame,
    ship: Ship,
    x: number,
    y: number,
    flame: Readonly<Rgb>
  ): void {
    const backX = -Math.cos(ship.angle);
    const backY = Math.sin(ship.angle);
    const carryX = ship.velocity.x * GAME.FPS;
    const carryY = ship.velocity.y * GAME.FPS;
    const size = ship.r * 0.34;
    frame.particles.spawn({
      x,
      y,
      vx: carryX + backX * ship.r * 2,
      vy: carryY + backY * ship.r * 2,
      t0: frame.time,
      life: 0.2,
      size0: size,
      size1: size * 1.9,
      r: flame[0],
      g: flame[1],
      b: flame[2],
      a: 0.85,
      kind: PARTICLE_KIND.glow,
      drag: 5,
      seed: this.random(),
    });
    for (let i = 0; i < 9; i++) {
      const turn = (this.random() - 0.5) * 1.3;
      const speed = ship.r * (5 + this.random() * 7);
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      frame.particles.spawn({
        x,
        y,
        vx: carryX + (backX * cos - backY * sin) * speed,
        vy: carryY + (backX * sin + backY * cos) * speed,
        t0: frame.time,
        life: 0.14 + this.random() * 0.14,
        size0: 0.8 + this.random() * 0.7,
        size1: 0.3,
        r: flame[0],
        g: flame[1],
        b: flame[2],
        a: 1,
        kind: PARTICLE_KIND.spark,
        drag: 10,
        curl: (this.random() - 0.5) * ship.r * 0.7,
        seed: this.random(),
      });
    }
  }

  /** The deploy snap: a crew-coloured ring and a white flash as the facets lock together. */
  private assemblyFlare(frame: SceneFrame, ship: Ship, identity: Readonly<Rgb>): void {
    const { x, y } = ship.position;
    frame.particles.spawn({
      x,
      y,
      vx: 0,
      vy: 0,
      t0: frame.time,
      life: 0.38,
      size0: ship.r * 0.9,
      size1: ship.r * 2.6,
      r: identity[0],
      g: identity[1],
      b: identity[2],
      a: 0.9,
      kind: PARTICLE_KIND.ring,
      drag: 0,
      seed: this.random(),
    });
    frame.particles.spawn({
      x,
      y,
      vx: 0,
      vy: 0,
      t0: frame.time,
      life: 0.16,
      size0: ship.r * 1.4,
      size1: ship.r * 0.6,
      r: 1,
      g: 0.97,
      b: 0.9,
      a: 0.8,
      kind: PARTICLE_KIND.flash,
      drag: 0,
      seed: this.random(),
    });
  }

  /** Deterministic xorshift: effect layouts never depend on Math.random. */
  private random(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0 || 1;
    return this.seed / 4294967296;
  }
}
