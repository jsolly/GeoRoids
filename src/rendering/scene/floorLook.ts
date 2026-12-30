/**
 * The contour floor's look, shared by the WebGL2 backend and the Canvas 2D twin.
 *
 * - The floor is lit terrain: the very surface ships ride and contours trace
 *   (`shared/heightfield.ts`). Each terrain patch bakes that surface's control
 *   heights, slopes and cavities once (`floorReliefFor`); the GL composite splines
 *   them back per pixel and the 2D twin per sample, so a terrace edge and its
 *   contour line are one curve. One model shades both (`shadeRelief`): a
 *   hypsometric tint (indigo basins, navy flanks, teal-grey ridges), slope light
 *   from the objects' key light with a warm lift on slopes facing it and a cool
 *   fill in their shadows, step shadows and lit lips, soft occlusion in hollows
 *   and violet haze pooling in the basins. Per pixel the ground is also rock
 *   (`floorGrain.ts`): grain that catches the light, bedding on the steep faces
 *   and long worn swells that give the flattest basin a form of its own.
 * - The terrain answers a ship (`floorSurge.ts`): swells bend its light, and light it.
 * - Contour ink climbs from deep blue in valleys to pale teal on ridges; every
 *   fourth (index) line is over twice as heavy, and a faint glowless hairline runs
 *   halfway between each pair of levels. Widths are CSS pixels, so lines stay
 *   crisp at every zoom and device pixel ratio. Ink on a slope facing the key
 *   light reads brighter than ink on its shadowed side.
 * - The ink is dim until something lights it: ships, rocks and hearths are floor
 *   lights that lift nearby lines toward full in their own color, pool a soft
 *   ground glow that rakes across the relief (slopes facing the light catch it,
 *   their backs stay dark) and press the ground dark around their bodies (`FLOOR_LIGHT`).
 * - Three steps of brightness, always: hulls and rocks, then the lines and lit bands of the
 *   ground at a little over half of that, then the dark between. Where lines crowd together
 *   on a steep slope most of them step back and the slope is shaded as one (`CROWD`), and no lit
 *   ground passes `GROUND_CEILING`. Only a ridden rail and the line under a hull burn near white.
 * - Contour lock lights the ridden level in the pilot's color around the ship
 *   on the frame the lock lands, sends a pulse running out along the rail, and
 *   fades over a short release when the lock lets go.
 * - Star dust lies deep under the floor and scrolls at `STAR_DUST.parallax` of
 *   the camera's motion, so fast and slow flight read differently.
 */

import { splineSlopes, splineWeights } from '../../../shared/heightfield';
import { TERRAIN } from '../../../shared/terrainConfig';
import { PALETTE } from '../../constants';
import type { TerrainHeights } from '../../physics/terrain/terrainSession';
import { GRAIN_SIZE } from './floorGrain';
import type { FloorShade } from './sceneFrame';
import { glslFloat, glslVec3, hexToRgb, KEY_LIGHT, type Rgb, SHADOW_DIRECTION } from './shading';

/** Every 4th contour level is an index line, over twice as heavy as the rest. */
const CONTOUR_INDEX_EVERY = 4;

/**
 * Where the contour levels lie close together, ground cut and lined at every one of them would be a
 * zebra as loud as the rocks on it. So as neighbouring levels come nearer than `from` CSS pixels, and
 * wholly by `to`, every four terraces give way to one broad one between two index lines, whose light
 * runs from brow to foot with `band` of the contrast and whose edge casts its shadow and catches its
 * lip at `edge` of their strength, so the slope is one form, and the lines between fade:
 * the middle one down to `middle` of its light and the two beside it to `side`; an index line keeps
 * `index`. A hairline has gone by the time the levels are `hairTo` apart. Seen from farther out more of
 * the ground is crowded, so more of the lines go.
 */
const CROWD = {
  from: 58,
  to: 22,
  band: 0.85,
  edge: 0.8,
  index: 0.8,
  middle: 0.34,
  side: 0.1,
  hairFrom: 84,
  hairTo: 44,
} as const;

/**
 * No ground, however lit, passes this: its brightness rolls off above `knee`, within `room` more, so
 * every hull and rock stands off it. Lines are drawn over it and the rail burns past it.
 */
const GROUND_CEILING = { knee: 0.17, room: 0.2 } as const;

/**
 * The shaded relief: the floor reads as a stack of terraces cut at the contour
 * levels, like a layered topographic model. Heights are the shared field's
 * (about ±0.7 across the world); slopes are height per world unit.
 */
const RELIEF = {
  /** Basin, flank and ridge albedo of the terraces. */
  deep: [0.19, 0.142, 0.58] as Rgb,
  flank: [0.022, 0.135, 0.36] as Rgb,
  high: [0.03, 0.25, 0.335] as Rgb,
  /** Height at which the tint is ~76% of the way from the middle to an extreme. */
  elevationScale: 0.32,
  /** How much of a terrace's tint follows its own level rather than the height under the point. */
  terrace: 0.7,
  /** How much the broad slopes are steepened before they meet the key light. */
  exaggeration: 220,
  /**
   * Gentle ground is steepened this much more again, falling away past `gentleSlope` (height per
   * world unit), so a wide plain catches as much light and shade as a cliff does.
   */
  gentle: 2.6,
  gentleSlope: 0.0007,
  /** Light every face gets, and the key light's share on a flat face (flat total: their sum). */
  ambient: 0.22,
  direct: 0.8,
  /** Warm lift on a slope facing the key light beyond a flat face's light, per unit of extra light. */
  keyLift: [0.046, 0.044, 0.05] as Rgb,
  /** Cool fill a slope turned away from the key picks up instead of going black. */
  skyFill: [0.008, 0.012, 0.046] as Rgb,
  /**
   * Terrace steps. Where a step faces away from the key light it casts a shadow
   * this wide (world units, when the light falls straight across it) onto the
   * terrace below, this dark; where it faces the light the upper terrace's edge
   * catches a lip of light this wide, in this color.
   */
  stepShadow: 34,
  stepShadowShade: 0.62,
  lipWidth: 5,
  lip: [0.1, 0.14, 0.19] as Rgb,
  /**
   * Ground flatter than `stepSlope` (height per world unit) has no terrace edge to speak of: the
   * steps melt into it, and are fully cut from `stepFull` up.
   */
  stepSlope: 0.00006,
  stepFull: 0.0002,
  /**
   * Every terrace runs from light to dark, however wide: its brow, the edge over the step down,
   * is lifted by `brow`, and its foot, under the step up, sinks by `foot`. The light gathers toward
   * the brow (`plateau`, a power): the open top stays dark under what flies over it, and each screen
   * still holds whole bright-to-dark forms even where the terrain hardly climbs.
   */
  brow: 0.95,
  foot: 0.56,
  plateau: 2,
  /** Cavity: a sample this far (in height) under its neighbourhood's mean is fully occluded. */
  cavityScale: 0.08,
  /** Neighbourhood half width, in samples, the cavity is measured against. */
  cavityRadius: 3,
  /** How dark a full cavity gets, and how much a crest (the opposite) lifts toward the ridge tint. */
  cavityShade: 0.4,
  crestLift: 0.3,
  /** Haze: world size of its largest wisps, coverage threshold and peak strength. */
  hazeScale: 2600,
  hazeFrom: 0.38,
  hazeTo: 0.8,
  hazeStrength: 0.18,
  /** Share of the haze that survives on the ridges; the rest pools in the basins. */
  hazeRidge: 0.25,
  /** World size over which the haze drifts between its two hues. */
  hazeHueScale: 7000,
  hazeCool: [0.22, 0.34, 0.85] as Rgb,
  hazeWarm: [0.5, 0.24, 0.78] as Rgb,
  /**
   * Rock grain (GL only), four turns of one tile: the world size of the fine, the broad and the
   * swell one (the broad ones break up the repeat), how far each tilts the ground toward or away
   * from a light, and how far the two broad ones mottle the ground's color. The swells, whole
   * terraces wide, are the form left where the terrain itself is flat.
   */
  grainTile: 460,
  grainBroadTile: 1730,
  grainSwellTile: 6700,
  grainRelief: 0.2,
  /**
   * The fine grain is roughest on the steep faces: flat ground keeps `grainFlat` of it under a
   * coat of dust, and a worn ridge gives up `grainWorn` of what it has.
   */
  grainFlat: 0.28,
  grainWorn: 0.45,
  /** That dust: a finer turn of the tile, thickest on the flats and in the basins, gone from the cliffs. */
  grainDustTile: 150,
  grainDustRelief: 0.17,
  grainBroadRelief: 0.06,
  grainSwellRelief: 0.34,
  grainMottle: 0.34,
  grainSwellMottle: 0.5,
  /** Bedding: strata per terrace on the steep faces, their contrast, and the slopes over which they show. */
  beds: 5,
  bedContrast: 0.3,
  bedFrom: 0.0008,
  bedTo: 0.002,
  /**
   * Fine contours (GL only): where the levels lie far apart, hairlines at quarters and eighths of
   * the interval fill the open ground, so a wide basin still reads as terrain. Each finer set
   * fades in as its lines come to lie `fineFrom` to `fineTo` CSS pixels apart: a wide range, so a
   * line dies away along a slope instead of ending. Then the width and strength of the quarter
   * lines, in the colors of the ink; eighths show at `fineShare` of that.
   */
  fineFrom: 7,
  fineTo: 34,
  fineHalfWidth: 0.4,
  fineStrength: 0.19,
  fineShare: 0.55,
  /**
   * Sheen (GL only): soft cloud light sliding over the open ground, so a wide basin is never dead.
   * World sizes of its two patterns, how fast they slide across each other (world units per
   * second), how much brighter and darker they make the flats, and the slopes over which it is gone.
   */
  sheenTile: 1900,
  sheenCrossTile: 1300,
  sheenSpeed: 26,
  sheenGain: 1.5,
  sheenFrom: 0.0003,
  sheenTo: 0.0014,
  /**
   * Slopes are stored in the bake multiplied by this, so a half float keeps
   * their precision.
   */
  slopeStore: 1000,
} as const;

/**
 * The rock's own layers, cut into the terrace walls (GL only), which show only by light passing over
 * them: `beds` ledges to a terrace, how far a ledge outshines and a seam falls below the wall's
 * light, how much of each ledge its bright edge takes, and the slopes over which walls begin.
 */
const LIT_STRATA = {
  beds: 5,
  ledge: 1.2,
  seam: 0.55,
  edge: 0.34,
  from: 0.00025,
  to: 0.0011,
} as const;

/**
 * Loose stones on the ground (GL only) that show only while a light rakes over them, so close up the
 * ground is rock and in the dark it is calm: one in each `cell` world units of ground, in this `share`
 * of the cells, from `least` to `most` across its middle, and how much more of that light its near side
 * throws back. A `glint` share of the stones are crystal, and flash `flash` times as bright.
 */
export const LIT_DETAIL = {
  cell: 15,
  share: 0.42,
  least: 0.8,
  most: 3.4,
  gain: 0.75,
  glint: 0.07,
  flash: 6,
} as const;

/** Unit direction toward the key light in the floor plane. */
const KEY_PLANAR = (() => {
  const length = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
  return [KEY_LIGHT[0] / length, KEY_LIGHT[1] / length] as const;
})();

export const CONTOUR_INK = {
  /** Valley and ridge ink: deep steel blue climbing to a pale teal. */
  low: [0.16, 0.27, 0.52] as Rgb,
  high: [0.42, 0.66, 0.8] as Rgb,
  /**
   * Ordinary (lockable) line in full light: alpha, core half width and glow
   * radius (CSS px). Away from every floor light a line shows only
   * `FLOOR_LIGHT.ambient` of this, so the floor stays two value steps under the actors.
   */
  alpha: 0.6,
  halfWidth: 0.45,
  glow: 2.6,
  /** Index line: every fourth level, over twice as heavy as an ordinary line. */
  indexAlpha: 1,
  indexHalfWidth: 1.05,
  indexGlow: 6,
  /**
   * Slow light travels along the index lines, so the ground is never quite still (GL only): a wave
   * of it crosses each height its own way, so it runs along the lines, `wave` world units from
   * crest to crest at `speed` a second, `sharp` as a power of its cosine. At its crest a line is
   * `gain` brighter and `widen` CSS pixels wider each side. Reduced motion stops it where it is.
   */
  idle: { wave: 1100, speed: 130, sharp: 14, gain: 0.35, widen: 0.3 },
  /** Hairline halfway between two levels: a faint, glowless thread that is never caught. */
  hairAlpha: 0.2,
  hairHalfWidth: 0.34,
  /** Glow strength relative to the core, for contour lines only. */
  glowAlpha: 0.26,
  /**
   * Ink on a slope turned fully away from the key light keeps this share of its
   * light; a flat face keeps all of it and a slope facing the key gains in step.
   */
  keyShadow: 0.42,
} as const;

/**
 * Floor lights: every ship, rock and hearth lights the floor around it. A light
 * lifts the contour ink inside its reach from `ambient` toward full, turns it
 * toward the light's color, pools a soft ground glow in that color on the
 * relief, and a body's contact shadow darkens floor and ink right under it. Both
 * backends evaluate the same falloff from the same rows.
 */
export const FLOOR_LIGHT = {
  /** Lights one frame carries: the steady ones, then the flashes of blows. */
  capacity: 30,
  /** Slots for steady lights; when full, a stronger one replaces the weakest. */
  steady: 24,
  /** Contour ink brightness with no light near it, as a share of its lit look. */
  ambient: 0.62,
  /** The most light can lift a line, as a share of its lit look. */
  maxGain: 0.82,
  /**
   * How far a line turns toward a light's color, and the light on it from which it begins to and by
   * which it has. The turn is steep and `dim` of the ink's light goes on the way, so a line is
   * its own blue or the light's color and never the pale pink or bone between the two.
   */
  tint: { most: 0.92, from: 0.1, to: 0.55, dim: 0.45 },
  /** Ground glow on the floor, per unit of light intensity, and how much tighter it falls off. */
  groundGlow: 0.22,
  /**
   * Lights that overlap never add up past this: the ground's glow rolls off above `glowKnee`,
   * within `glowRoom` more, and the strongest light's color wins instead of all of them mixing
   * to grey. So a crowded field keeps the colors of its terrain.
   */
  glowKnee: 0.15,
  glowRoom: 0.3,
  /**
   * And all colored light on a piece of ground together, floor lights, wakes, rides and blows, is
   * held to what the ground can show: `least` of light, `own` times the ground's own brightness, so
   * the dark side of a step stays darker than its top however many lights meet there, and `lip` more
   * along the upper `lipShare` of each terrace, over the step down, where the rest of it goes. What
   * is held back deepens the light's color by `deepen` instead of paling it. The ground it falls on
   * turns to its hue by up to `stain`, so firelight on blue ground is amber, not grey (GL only).
   */
  held: {
    least: 0.07,
    own: 1.3,
    lip: 0.26,
    lipShare: 0.3,
    deepen: 0.9,
    stain: 0.88,
  },
  /**
   * Warm light burns along the lit lips, no farther than `lip` world units down from one. Below, what
   * it leaves is `dusk`, `cooled` of the way there and `dimmed` darker, so gold over blue ground
   * never mixes to olive or brown. Danger's red is spared.
   */
  warm: { lip: 11, dusk: [0.42, 0.34, 1] as Rgb, cooled: 0.94, dimmed: 0.4 },
  /**
   * The shadow of a building (`SceneFrame.cast`, GL only), away from the key light: how dark it is,
   * how far it falls where the ground is level with its foot, and how much further it falls on every
   * terrace below that, in world units, so its edge breaks at each step down.
   */
  cast: { dark: 0.7, fall: 30, step: 20, steps: 4, from: 0.86, to: 1.3 },
  /**
   * Every body presses the ground round it down: a wide, soft shade (`shade` of each source below)
   * that dims the ground and its lines alike and has no edge to see; where two meet the darker one
   * shows. This is how much of the light thrown there it keeps off too (GL only).
   */
  litShade: 0.5,
  /**
   * A light hangs this share of its reach above the floor, so it rakes across the
   * relief: a slope facing it catches up to `reliefMax` times a flat face's
   * light and the far side of a ridge falls dark. `relief` is how much of that
   * contrast applies (0: the relief ignores the light's direction).
   */
  height: 0.3,
  relief: 0.85,
  reliefMax: 2.6,
  /**
   * How a light that comes in low falls on the terraces (`terraceCatch`, GL only), so colored
   * light carves the ground instead of lying over it: the share a level top keeps however low the
   * light, what a slope facing it catches per unit of tilt, the glow along the brow of a terrace
   * and up the foot of a wall that face it and how wide both are (world units), and how far and
   * how dark a wall between the light and the ground throws its shadow. What a level top does
   * throw back of a low light is lit ground, not a coat of the light: `own` is how much of it is the
   * ground's own color under that light, so no light lies on a plateau as a patch of paint.
   * A light on a body burns from the top of it, `mast` of its shade's radius higher.
   */
  terrace: {
    top: 0.2,
    own: 0.9,
    mast: 0.35,
    slope: 2.1,
    edge: 2.6,
    edgeWidth: 8,
    shadow: 46,
    shade: 0.88,
  },
  /**
   * Light sources. Reach is world units (a hull or rock reach also grows with
   * its radius). Their shade is `perRadius` body radii and `past` world units more across, and
   * `depth` dark at its middle.
   */
  localShip: {
    reach: 270,
    intensity: 0.16,
    shade: { perRadius: 3.2, past: 0, depth: 0.74 },
  },
  /**
   * What the floor makes of the local pilot's teal, per channel: a deep blue. In its own color, or
   * warmed by the fire, that light turns the ground under a teal ship green and the ship sinks in.
   */
  localCast: [0.32, 0.5, 1] as Rgb,
  /** The strength of the local ship's fire on the floor, as a share of a partner's. */
  localFire: 0.6,
  /**
   * Ship pools are sized for a view whose short side spans this many world
   * units (a desktop window); a narrower view (a phone) shrinks them in
   * proportion, down to `minPoolShare`, so the pool stays a pool, not the screen.
   */
  poolView: 900,
  minPoolShare: 0.5,
  crewShip: {
    reach: 230,
    intensity: 0.52,
    shade: { perRadius: 3, past: 0, depth: 0.74 },
  },
  /** Ice is the ground's own blue, so the ground behind it is pressed down twice as hard. */
  rock: {
    reach: 90,
    reachPerRadius: 3.4,
    intensity: 1.15,
    shade: { perRadius: 2.4, past: 10, depth: 0.44 },
    iceDepth: 0.86,
    /** What a glowing mineral pools on the ground besides, per unit of its halo and its core. */
    poolPerHalo: 2,
    poolPerCore: 1,
  },
  hearth: { reach: 300, reachPerRadius: 2, intensity: 1.5, pool: 1.8 },
  /**
   * The light a hull leaves behind it, low enough to rake the slopes it passed: reach, and
   * intensity at `floorPace` 1.
   */
  wake: { reach: 185, intensity: 1.5 },
} as const;

/**
 * A crowded view keeps its eye on the crew: as the lights in it rise from `from` to `full`, contour
 * ink farther than `near` CSS pixels from every ship gives up as much as `most` of its light, all
 * of that by `far`. A ridden or offered rail never does.
 */
export const FAR_CALM = {
  from: 5,
  full: 13,
  near: 100,
  far: 290,
  most: 0.55,
  /** How much of its pool on the ground a rock's light gives up in a full crowd, wherever it is. */
  pools: 0.4,
  /** The most ships it is measured from, and how fast (a second) the calm follows the crowd. */
  ships: 8,
  follow: 3,
} as const;

/** 0..1: how crowded a view with `lights` lights on its floor is. */
export function crowdOf(lights: number): number {
  return smoothstep(FAR_CALM.from, FAR_CALM.full, lights);
}

/** The ships of a view, from which its far lines are calmed, and how much (0..1) of that applies. */
export interface FarCalm {
  crowd: number;
  /** CSS pixels to a world unit. */
  zoom: number;
  /** x, y of each ship. */
  readonly ships: Float32Array;
  count: number;
}

/** The share of its light the ink at a point keeps in a crowd. `FAR_CALM_GLSL` is the same expression. */
export function farCalmAt(
  { crowd, zoom, ships, count }: Readonly<FarCalm>,
  x: number,
  y: number
): number {
  if (crowd <= 0 || count === 0) {
    return 1;
  }
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const dx = x - (ships[i * 2] as number);
    const dy = y - (ships[i * 2 + 1] as number);
    nearest = Math.min(nearest, dx * dx + dy * dy);
  }
  return (
    1 - FAR_CALM.most * crowd * smoothstep(FAR_CALM.near, FAR_CALM.far, Math.sqrt(nearest) * zoom)
  );
}

export const FAR_CALM_GLSL = `
uniform vec2 u_ships[${FAR_CALM.ships}];
uniform vec3 u_crowd; // how crowded the view is, how many ships there are, and the view's zoom
float farCalm(vec2 world) {
  if (u_crowd.x <= 0.0 || u_crowd.y < 0.5) { return 1.0; }
  float nearest = 1e12;
  for (int i = 0; i < int(u_crowd.y + 0.5); i++) {
    vec2 off = world - u_ships[i];
    nearest = min(nearest, dot(off, off));
  }
  return 1.0 - ${glslFloat(FAR_CALM.most)} * u_crowd.x * smoothstep(${glslFloat(FAR_CALM.near)}, ${glslFloat(FAR_CALM.far)}, sqrt(nearest) * u_crowd.z);
}`;

/** And of a partner's: their color, leaning to the ground's blue, so no line beside them turns pink. */
const CREW_CAST: Readonly<Rgb> = [0.62, 0.72, 1];
const crewFloor: Rgb = [0, 0, 0];
/** The colour the floor takes from a partner's own `color`. */
export function crewFloorColor(color: Readonly<Rgb>): Rgb {
  for (const c of [0, 1, 2] as const) {
    crewFloor[c] = color[c] * CREW_CAST[c];
  }
  return crewFloor;
}

const MINERAL_CAST = 0.9;
const MINERAL_AMBER = 0.3;
const MINERAL_LEAST = 0.62;
const mineralFloor: Rgb = [0, 0, 0];
/**
 * The colour the floor takes from a rock whose light is `color`: its pastel with `MINERAL_CAST` of
 * its white taken out, and a warm one leans to amber by `MINERAL_AMBER`, so gold turns the blue
 * ground beside it amber, never tan or olive. Its green is at least `MINERAL_LEAST` of its red: a
 * deeper orange over blue ground would draw the lines in the red that means danger.
 */
export function mineralFloorColor(color: Readonly<Rgb>): Rgb {
  const top = Math.max(...color, 1e-4);
  const white = (MINERAL_CAST * Math.min(...color)) / top;
  for (const c of [0, 1, 2] as const) {
    mineralFloor[c] = (color[c] / top - white) / (1 - white);
  }
  const [r, g, b] = mineralFloor;
  const warm = Math.max(0, r - b);
  mineralFloor[1] = Math.max(g * (1 - MINERAL_AMBER * warm * g), MINERAL_LEAST * warm);
  return mineralFloor;
}

const localFloor: Rgb = [0, 0, 0];
/** The colour the floor takes from the local pilot's own `color`. */
export function localFloorColor(color: Readonly<Rgb>): Rgb {
  for (const c of [0, 1, 2] as const) {
    localFloor[c] = color[c] * FLOOR_LIGHT.localCast[c];
  }
  return localFloor;
}

/** x, y, reach, intensity | r, g, b, shade radius (0: none) | shade depth, pool on the ground, and two unused. */
export const FLOOR_LIGHT_ROW = 12;

/** The shade of a body of `radius` whose source is described by `look`, `depth` dark. */
export function bodyShade(
  look: Readonly<{ perRadius: number; past: number; depth: number }>,
  radius: number,
  depth = look.depth
): FloorShade {
  return { radius: radius * look.perRadius + look.past, depth };
}

export interface FloorLightSample {
  /** Summed light (0 when nothing is near). */
  gain: number;
  /** Light color weighted by its contribution. */
  tint: Rgb;
  /** 0..1: how dark the bodies near it press the point. */
  shade: number;
}

/** Unit surface normal of the relief (z toward the viewer). */
export type ReliefNormal = Rgb;

const FLAT: Readonly<ReliefNormal> = [0, 0, 1];

/**
 * How much more (or less) light a face with normal `n` catches from a light
 * `dx`, `dy` away from it (light minus point) and `lift` above the floor, than a
 * flat face would.
 */
function reliefCatch(n: Readonly<ReliefNormal>, dx: number, dy: number, lift: number): number {
  const facing = Math.max(0, n[0] * dx + n[1] * dy + n[2] * lift) / lift;
  return 1 + (Math.min(FLOOR_LIGHT.reliefMax, facing) - 1) * FLOOR_LIGHT.relief;
}

/**
 * The light on the ink at a world point from `count` rows of `lights`, on a face
 * with normal `normal` (flat when omitted). A light falls off as (1 - d²/R²)²,
 * scaled by how squarely the face turns toward it.
 */
export function floorLightAt(
  lights: Float32Array,
  count: number,
  x: number,
  y: number,
  out: FloorLightSample,
  normal: Readonly<ReliefNormal> = FLAT
): FloorLightSample {
  out.gain = 0;
  out.shade = 0;
  for (let c = 0; c < 3; c++) {
    out.tint[c] = 0;
  }
  let weight = 0;
  for (let i = 0; i < count; i++) {
    const o = i * FLOOR_LIGHT_ROW;
    const dx = x - (lights[o] as number);
    const dy = y - (lights[o + 1] as number);
    const d2 = dx * dx + dy * dy;
    const reach = lights[o + 2] as number;
    const t = Math.max(0, 1 - d2 / (reach * reach));
    if (t <= 0) {
      continue;
    }
    const f =
      t * t * (lights[o + 3] as number) * reliefCatch(normal, -dx, -dy, reach * FLOOR_LIGHT.height);
    out.gain += f;
    weight += f * f;
    for (let c = 0; c < 3; c++) {
      out.tint[c] = (out.tint[c] as number) + (lights[o + 4 + c] as number) * f * f;
    }
    const shadow = lights[o + 7] as number;
    if (shadow > 0) {
      const s = Math.max(0, 1 - d2 / (shadow * shadow));
      out.shade = Math.max(out.shade, (lights[o + 8] as number) * s * s);
    }
  }
  if (weight > 0) {
    for (let c = 0; c < 3; c++) {
      out.tint[c] = ((out.tint[c] as number) / weight) * out.gain;
    }
  }
  return out;
}

/** The share of its light contour ink keeps on a face with normal `n` under the key light. */
export function inkKeyShade(n: Readonly<ReliefNormal>): number {
  const facing = Math.max(0, n[0] * KEY_LIGHT[0] + n[1] * KEY_LIGHT[1] + n[2] * KEY_LIGHT[2]);
  const shadow = CONTOUR_INK.keyShadow;
  return shadow + ((1 - shadow) * facing) / KEY_LIGHT[2];
}

/**
 * Light the ink of one contour line point: the same arithmetic as the GL line
 * shader's `litInk` with the bodies' shade applied. (The twin paints their
 * shade over the lock afterwards, as the shader applies it after
 * the lock.) `keyShade` is `inkKeyShade` of the face under the point (1: flat).
 * Writes into `out`, starting from the line's own ink.
 */
export function litInk(
  ink: Readonly<ContourInkStyle>,
  light: Readonly<FloorLightSample>,
  out: ContourInkStyle,
  keyShade = 1
): ContourInkStyle {
  const lift =
    Math.min(FLOOR_LIGHT.maxGain, FLOOR_LIGHT.ambient * keyShade + light.gain) * (1 - light.shade);
  const { most, from, to, dim } = FLOOR_LIGHT.tint;
  const turned = smoothstep(from, to, light.gain);
  const turn = turned * most;
  for (let c = 0; c < 3; c++) {
    const base = ink.color[c] as number;
    const toward = turn > 0 ? (light.tint[c] as number) / light.gain : base;
    out.color[c] = base + (toward - base) * turn;
  }
  out.alpha = ink.alpha * lift * (1 - dim * 4 * turned * (1 - turned));
  out.halfWidth = ink.halfWidth;
  out.glow = ink.glow;
  return out;
}

/**
 * How light that comes in low falls on the terraces: shared by the floor lights and the surge
 * (`floorSurge.ts`), so every colored light on the ground carves the relief. A level top hardly
 * takes it, slopes and brows turned to it burn, and a wall in its way keeps it off the ground behind.
 */
const TERRACE_LIGHT_GLSL = `
// The steps round a point: the way uphill, how far off the steps up and down are, how plainly cut
// the ground is (0: no steps), and the world size of a pixel.
struct Terrace { vec2 uphill; float toUp; float toDown; float cut; float footprint; };
Terrace terraceRound(float height, vec2 slope, float footprint) {
  float steep = length(slope);
  float level = height / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float above = level - floor(level);
  float run = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / max(steep, 1e-6);
  float cut = smoothstep(${glslFloat(RELIEF.stepSlope)}, ${glslFloat(RELIEF.stepFull)}, steep);
  return Terrace(slope / max(steep, 1e-6), (1.0 - above) * run, above * run, cut, footprint);
}
// 'low' points at the light along the ground, as long as the light is low: 0 overhead, 1 level.
// Returns the light thrown back, and how much of it is a level top's (see 'terraceHue').
vec2 terraceCatch(Terrace at, vec3 n, vec2 low) {
  float upward = dot(at.uphill, low);
  float level = 1.0 - ${glslFloat(1 - FLOOR_LIGHT.terrace.top)} * dot(low, low);
  float caught = level + ${glslFloat(FLOOR_LIGHT.terrace.slope)} * max(0.0, dot(n.xy, low));
  // A wall uphill stands between this ground and a light uphill of it.
  float reach = ${glslFloat(FLOOR_LIGHT.terrace.shadow)} * max(upward, 0.0) + at.footprint;
  float shade = max(0.0, 1.0 - at.toUp / reach);
  shade *= shade * (3.0 - 2.0 * shade) * at.cut * smoothstep(0.0, 0.35, upward);
  // A light downhill burns along the brow it looks up at, and on the foot of the wall behind.
  float width = ${glslFloat(FLOOR_LIGHT.terrace.edgeWidth)} + at.footprint;
  float brow = max(0.0, 1.0 - at.toDown / width);
  float foot = max(0.0, 1.0 - at.toUp / width);
  float edge = (brow * brow + 0.6 * foot * foot) * max(-upward, 0.0) * at.cut
    * ${glslFloat(FLOOR_LIGHT.terrace.edgeWidth)} / width;
  float open = 1.0 - ${glslFloat(FLOOR_LIGHT.terrace.shade)} * shade;
  return vec2(caught * open + ${glslFloat(FLOOR_LIGHT.terrace.edge)} * edge, level * open * dot(low, low));
}
// Colored light on ground, of which level tops throw back this share in the color it turns their own.
vec3 terraceHue(vec3 light, vec3 ground, float share) {
  const vec3 weigh = vec3(0.3, 0.5, 0.2);
  vec3 dyed = ground * light;
  float bright = dot(light, weigh);
  vec3 own = dyed * bright / max(dot(dyed, weigh), 0.05 * bright);
  return mix(light, own, ${glslFloat(FLOOR_LIGHT.terrace.own)} * clamp(share, 0.0, 1.0));
}`;

/**
 * Floor light weaker than this (squared, summed) is none. On the very rim of a light's reach its
 * square falls below the smallest number a graphics card keeps, and dividing by it left lone black
 * pixels along the rims of the lights on Macs.
 */
const FAINTEST_LIGHT = '1e-12';

const LIGHT_VEC4S = (FLOOR_LIGHT.capacity * FLOOR_LIGHT_ROW) / 4;

/**
 * GLSL twin of `floorLightAt`, `inkKeyShade` and `litInk`, and the same lights on the ground
 * (`groundLight`); `u_lights` holds three vec4 per light. `litInk` keeps a flat face; the `On` forms
 * take the relief normal under the point and the lights to add up, one bit each, so a vertex
 * stage that lists the few near its piece of floor (`FLOOR_LIGHT_NEAR_GLSL`)
 * spares every pixel there the rest.
 */
export const FLOOR_LIGHT_GLSL = `
uniform vec4 u_lights[${LIGHT_VEC4S}];
uniform int u_lightCount;
${TERRACE_LIGHT_GLSL}
// The place in the list of the light the lowest bit of 'near' names.
int nextLight(highp uint near) { return int(log2(float(near & (~near + 1u))) + 0.5); }
void inkLightOn(highp uint near, vec2 world, vec3 n, out float gain, out vec3 tint, out float shade) {
  gain = 0.0;
  tint = vec3(0.0);
  shade = 0.0;
  float weight = 0.0;
  for (; near != 0u; near &= near - 1u) {
    int i = nextLight(near);
    vec4 a = u_lights[i * 3];
    vec4 b = u_lights[i * 3 + 1];
    vec2 d = world - a.xy;
    float d2 = dot(d, d);
    float t = max(0.0, 1.0 - d2 / (a.z * a.z));
    if (t <= 0.0) { continue; }
    float lift = a.z * ${glslFloat(FLOOR_LIGHT.height)};
    float facing = max(0.0, dot(n, vec3(-d, lift))) / lift;
    float catchLight = 1.0 + (min(${glslFloat(FLOOR_LIGHT.reliefMax)}, facing) - 1.0) * ${glslFloat(FLOOR_LIGHT.relief)};
    float f = t * t * a.w * catchLight;
    gain += f;
    weight += f * f;
    tint += b.rgb * f * f;
    if (b.w > 0.0) {
      float s = max(0.0, 1.0 - d2 / (b.w * b.w));
      shade = max(shade, u_lights[i * 3 + 2].x * s * s);
    }
  }
  if (weight > ${FAINTEST_LIGHT}) { tint *= gain / weight; }
}
// The lights' glow on 'ground'; 'shade' is how dark the bodies there press it, 'from' the way the
// light comes from along the ground, as long as it is low.
vec3 groundLight(highp uint near, vec2 world, vec3 n, Terrace at, vec3 ground, out float shade, out vec2 from) {
  vec3 tint = vec3(0.0);
  shade = 0.0;
  from = vec2(0.0);
  vec2 glow = vec2(0.0); // all of it, and what level tops throw back
  float weight = 0.0;
  float lipless = 1.0 - at.cut * exp(-at.toDown / ${glslFloat(FLOOR_LIGHT.warm.lip)});
  for (; near != 0u; near &= near - 1u) {
    int i = nextLight(near);
    vec4 a = u_lights[i * 3];
    vec4 b = u_lights[i * 3 + 1];
    vec2 d = world - a.xy;
    float d2 = dot(d, d);
    float t = max(0.0, 1.0 - d2 / (a.z * a.z));
    if (t <= 0.0) { continue; }
    float warm = lipless * smoothstep(0.1, 0.5, b.r - b.b) * smoothstep(0.25, 0.45, b.g / max(b.r, 1e-3));
    float lift = a.z * ${glslFloat(FLOOR_LIGHT.height)} + b.w * ${glslFloat(FLOOR_LIGHT.terrace.mast)};
    vec2 low = -d / sqrt(d2 + lift * lift);
    vec2 f = t * t * t * t * a.w * u_lights[i * 3 + 2].y * terraceCatch(at, n, low)
      * (1.0 - ${glslFloat(FLOOR_LIGHT.warm.dimmed)} * warm);
    from += low * f.x * f.x;
    glow += f * ${glslFloat(FLOOR_LIGHT.groundGlow)};
    weight += f.x * f.x;
    tint += mix(b.rgb, ${glslVec3(FLOOR_LIGHT.warm.dusk)}, warm * ${glslFloat(FLOOR_LIGHT.warm.cooled)}) * f.x * f.x;
    if (b.w > 0.0) {
      float s = max(0.0, 1.0 - d2 / (b.w * b.w));
      shade = max(shade, u_lights[i * 3 + 2].x * s * s);
    }
  }
  if (weight <= ${FAINTEST_LIGHT}) { return vec3(0.0); }
  from /= weight;
  float over = max(0.0, glow.x - ${glslFloat(FLOOR_LIGHT.glowKnee)});
  float kept = min(glow.x, ${glslFloat(FLOOR_LIGHT.glowKnee)}) + ${glslFloat(FLOOR_LIGHT.glowRoom)} * (1.0 - exp(-over / ${glslFloat(FLOOR_LIGHT.glowRoom)}));
  return terraceHue(tint / weight * kept, ground, glow.y / glow.x);
}
// Lit ground never as bright as what stands on it ('GROUND_CEILING').
vec3 groundUnderCeiling(vec3 c) {
  float bright = dot(c, vec3(0.3, 0.5, 0.2));
  float over = max(0.0, bright - ${glslFloat(GROUND_CEILING.knee)});
  float most = bright - over + ${glslFloat(GROUND_CEILING.room)} * (1.0 - exp(-over / ${glslFloat(GROUND_CEILING.room)}));
  return c * (most / max(bright, 1e-4));
}
// Ground under all the colored light on it, held to what its relief can show ('FLOOR_LIGHT.held').
// 'ground' is as bright as it would be with no body's shade on it, 'shaded' as it is.
vec3 litGround(vec3 light, vec3 ground, vec3 shaded, Terrace at) {
  float bright = max(light.r, max(light.g, light.b));
  if (bright < 1e-4) { return shaded; }
  float above = at.toDown / max(at.toDown + at.toUp, 1e-3);
  float lip = max(0.0, 1.0 - above * ${glslFloat(1 / FLOOR_LIGHT.held.lipShare)}) * at.cut;
  float own = max(ground.r, max(ground.g, ground.b));
  float most = ${glslFloat(FLOOR_LIGHT.held.least)} + ${glslFloat(FLOOR_LIGHT.held.own)} * own
    + ${glslFloat(FLOOR_LIGHT.held.lip)} * lip * lip;
  float kept = most * (1.0 - exp(-bright / most));
  vec3 hue = light / bright;
  vec3 stained = shaded * mix(vec3(1.0), hue, ${glslFloat(FLOOR_LIGHT.held.stain)} * kept / (kept + 0.5 * own + 1e-3));
  return stained + kept * pow(hue, vec3(1.0 + ${glslFloat(FLOOR_LIGHT.held.deepen)} * (1.0 - kept / bright)));
}
float inkKeyShade(vec3 n) {
  return ${glslFloat(CONTOUR_INK.keyShadow)} + ${glslFloat(1 - CONTOUR_INK.keyShadow)}
    * max(0.0, dot(n, ${glslVec3(KEY_LIGHT)})) / ${glslFloat(KEY_LIGHT[2])};
}
// Lifts and tints the ink; returns how much of it the bodies' shade leaves (1: all), which the
// caller applies after the lock, so a hull sits in a dark pocket even on its own lit rail.
float litInkOn(highp uint near, vec2 world, vec3 n, inout vec3 color, inout float alpha) {
  float gain;
  vec3 tint;
  float shade;
  inkLightOn(near, world, n, gain, tint, shade);
  float lift = min(${glslFloat(FLOOR_LIGHT.maxGain)}, ${glslFloat(FLOOR_LIGHT.ambient)} * inkKeyShade(n) + gain);
  float turned = smoothstep(${glslFloat(FLOOR_LIGHT.tint.from)}, ${glslFloat(FLOOR_LIGHT.tint.to)}, gain);
  color = mix(color, tint / max(gain, 1e-4), turned * ${glslFloat(FLOOR_LIGHT.tint.most)});
  alpha *= lift * (1.0 - ${glslFloat(FLOOR_LIGHT.tint.dim * 4)} * turned * (1.0 - turned));
  return 1.0 - shade;
}
float litInk(vec2 world, inout vec3 color, inout float alpha) {
  return litInkOn((1u << uint(u_lightCount)) - 1u, world, vec3(0.0, 0.0, 1.0), color, alpha);
}`;

/** `u_cast` is the building whose shadow steps down the terraces: its middle, radius (0: none) and ground. */
export const CAST_SHADOW_GLSL = `
uniform vec4 u_cast;
// How deep the ground at 'world', on the terrace 'height' lies on, is in the building's shadow.
float castShade(vec2 world, float height) {
  const float interval = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float below = clamp(floor(u_cast.w / interval) - floor(height / interval), -1.0, ${glslFloat(FLOOR_LIGHT.cast.steps)});
  vec2 fall = vec2(${glslFloat(SHADOW_DIRECTION[0])}, ${glslFloat(SHADOW_DIRECTION[1])})
    * (${glslFloat(FLOOR_LIGHT.cast.fall)} + ${glslFloat(FLOOR_LIGHT.cast.step)} * below);
  float away = length(world - u_cast.xy - fall) / u_cast.z;
  return 1.0 - smoothstep(${glslFloat(FLOOR_LIGHT.cast.from)}, ${glslFloat(FLOOR_LIGHT.cast.to)}, away);
}`;

/**
 * For a vertex stage: which of the lights reach into a box round `middle`, one bit each. `axis` is the
 * way its first side runs, `around` half its sides, and `share` how much of each light's reach counts.
 */
export const FLOOR_LIGHT_NEAR_GLSL = `
uniform vec4 u_lights[${LIGHT_VEC4S}];
uniform int u_lightCount;
uint floorLightsNear(vec2 middle, vec2 axis, vec2 around, float share) {
  uint near = 0u;
  for (int i = 0; i < u_lightCount; i++) {
    vec4 light = u_lights[i * 3];
    vec2 off = light.xy - middle;
    vec2 past = max(abs(vec2(dot(off, axis), dot(off, vec2(-axis.y, axis.x)))) - around, 0.0);
    // A body's shade counts as far as it goes.
    float reach = max(light.z * share, min(light.z, u_lights[i * 3 + 1].w));
    if (length(past) < reach) { near |= 1u << uint(i); }
  }
  return near;
}`;

/**
 * GLSL twins of `crowdedAt` and `keptInk`: how crowded levels `spacing` CSS pixels apart are, and how
 * much light a line of `level` keeps there.
 */
const CROWD_GLSL = `
float crowdedAt(float spacing) {
  return 1.0 - smoothstep(${glslFloat(CROWD.to)}, ${glslFloat(CROWD.from)}, spacing);
}
float keptInk(float level, float spacing) {
  if (abs(fract(level) - 0.5) < 0.25) {
    return smoothstep(${glslFloat(CROWD.hairTo)}, ${glslFloat(CROWD.hairFrom)}, spacing);
  }
  float off = abs(level - ${glslFloat(CONTOUR_INDEX_EVERY)} * floor(level / ${glslFloat(CONTOUR_INDEX_EVERY)} + 0.5));
  float kept = off < 0.5 ? ${glslFloat(CROWD.index)} : off > 1.5 ? ${glslFloat(CROWD.middle)} : ${glslFloat(CROWD.side)};
  return mix(1.0, kept, crowdedAt(spacing));
}`;

/** The share of its light a line of `level` keeps where the levels lie `spacing` CSS pixels apart (`CROWD`). */
export function keptInk(level: number, spacing: number): number {
  if (!Number.isInteger(level)) {
    return smoothstep(CROWD.hairTo, CROWD.hairFrom, spacing);
  }
  const off = Math.abs(level - CONTOUR_INDEX_EVERY * Math.round(level / CONTOUR_INDEX_EVERY));
  const kept = off === 0 ? CROWD.index : off === 2 ? CROWD.middle : CROWD.side;
  return 1 + (kept - 1) * crowdedAt(spacing);
}

/** World units between neighbouring levels where the ground has the slope of `sample`. */
export function levelSpacing(sample: Readonly<ReliefSample>): number {
  return TERRAIN.CONTOUR_INTERVAL / Math.max(Math.hypot(sample.slopeX, sample.slopeY), 1e-6);
}

/**
 * GL contour rows carry their level and rail in one float, `rail × stride +
 * level`, so the lock lights only the connected line the ship rides, not every
 * line of the same height. Levels stay well inside ±stride / 2.
 */
const CONTOUR_RAIL_STRIDE = 1024;

export function contourRowKey(level: number, rail: number | undefined): number {
  return (rail ?? 0) * CONTOUR_RAIL_STRIDE + level;
}

/** GLSL: split a contour row key into (level, rail). */
export const CONTOUR_RAIL_GLSL = `
vec2 contourRowLevelRail(float key) {
  float rail = floor((key + ${glslFloat(CONTOUR_RAIL_STRIDE / 2)}) / ${glslFloat(CONTOUR_RAIL_STRIDE)});
  return vec2(key - rail * ${glslFloat(CONTOUR_RAIL_STRIDE)}, rail);
}`;

export const CONTOUR_LOCK_LOOK = {
  /**
   * How far along the rail (gaussian, world units) a lock's light reaches ahead of the ship
   * and behind it on the frame it lands, and how much farther ahead it has run once the ride
   * has charged (`RideSurge.charge`).
   */
  ahead: 420,
  behind: 260,
  rideAhead: 900,
  /**
   * Struck, the whole rail burns at full. The ride then takes it down to this much of that while its
   * pulses come up (`flow`), so the line is a dark wire with light racing on it and never an even tube.
   */
  ridden: 0.46,
  /** The rail ahead of the ship burns this much hotter than the rail behind it, once riding. */
  leadGain: 0.3,
  /** How far the lit line turns to the pilot's color, and how opaque it gets. */
  colorMix: 1,
  opacity: 0.95,
  /**
   * Whatever line is caught, its rail starts from an index line's weight. Then extra core half
   * width (CSS px), glow radius factor and glow strength factor at full lock. Light past full lock
   * goes to the core: the halo widens only by `glowSpill` of it, so a passing flash never lays a
   * wide patch with a front of its own over flat ground.
   */
  widen: 0.95,
  glowGrowth: 1.7,
  glowSpill: 0.25,
  glowGain: 2.5,
  /** Above full lock (the pulse riding over the lit rail) the core runs toward white. */
  hotWhite: 0.75,
  /**
   * While a rail is ridden, or something is about to hit the hull, the rest of the floor steps back:
   * every other line loses this share of its light, and ground brighter than `from` (terrace lips
   * on bright highlands) is pressed down toward it, `press` times as hard as it is brighter. It
   * does so within `seconds` of the lock; a threat alone counts for `threat` of a lock.
   */
  hush: { ink: 0.55, from: 0.1, press: 2.4, seconds: 0.25, threat: 0.8 },
  /** A capture in reach breathes at this strength and rate. */
  candidate: 0.4,
  /** The nearest line a press could not catch yet shows this much, so it is plain which it is. */
  outOfReach: 0.16,
  candidateSwing: 0.1,
  candidateHz: 1.1,
  /** And where the hull would meet it, the line is lit this much more. */
  candidateMark: 0.8,
  /**
   * A rock in the way of a ride: the rail burns over from the pilot's color to the danger color
   * from `warn` world units before the rock and wholly in its last `close`, at least this lit
   * right up to the rock, and dies away under it. That red is purer than the interface's, whose
   * rose on a glowing line would read as a partner's pink; for the same reason a line in danger takes
   * the red `ink` times as fast as it lights, so a dim one is dark red and not its own pale ink's pink.
   */
  block: { warn: 380, close: 90, lit: 1.1, color: hexToRgb('#FF2B1A'), ink: 2.4 },
  /**
   * Wherever a rail's light stops (a rock, or the end of an open line) it dissolves into the plain
   * contour over this many world units, narrowing and dimming together; light that runs both ways
   * round a closed line dissolves as far from where it meets itself.
   */
  taper: 110,
  /**
   * Where the hull meets its line the rail is hottest: the light added there while riding, what
   * the lock's strike adds to it and how fast that cools (seconds), and how far along the rail it
   * spreads (world units). `lit` is how much of its light the line keeps in the hull's own shadow.
   */
  contact: { riding: 0.55, strike: 2.2, coolSeconds: 0.075, spread: 85, lit: 0.7 },
  /**
   * Engage pulse: a packet of light racing out along the rail both ways. Seconds, how far it
   * runs, the length of its sharp front and of the tail it drags, its peak strength, and the
   * floor light it carries over the ground.
   */
  pulseSeconds: 0.6,
  pulseReach: 1500,
  pulseFront: 80,
  pulseTail: 230,
  pulseGain: 1.5,
  /** The light starts out this short either side of the hull and spreads to full in this long (seconds). */
  struck: { reach: 90, seconds: 0.2 },
  pulseLight: { reach: 190, intensity: 1 },
  /**
   * Riding: comets of white-hot light run up the rail from behind, pass under the hull and race on
   * ahead. World units between them and a second they gain on the ship, the length of each one's
   * tail and of the soft edge at its head, and the light the brightest carries once the ride has
   * charged. Near the hull they keep `hull` of it, from `clear` world units off all of it, so none
   * outshines the ship.
   */
  flow: { spacing: 310, speed: 640, tail: 70, head: 96, gain: 1.9, hull: 0.35, clear: 120 },
  /**
   * A released lock drains out along its rail over this long: it goes dark from the ship outward,
   * the edge of the dark this soft (world units).
   */
  releaseSeconds: 0.7,
  /**
   * And its light cracks off down the rail ahead like a whip: how far it runs (world units) and how
   * soon it is most of the way there, and its strength.
   */
  whip: { reach: 1700, ease: 2.1, gain: 2.7 },
  drainEdge: 220,
  /** One that breaks under the ship stutters out in the danger color over this long. */
  breakSeconds: 0.5,
  /**
   * The lock's hit under the hull: sparks thrown both ways along the rail at this speed (world
   * units per second), and at `breakSpeed` of it where the rail breaks.
   */
  burst: { sparks: 36, sparkSpeed: 640, breakSpeed: 0.5 },
  /**
   * Riding a bend grinds sparks and dust off the terrace lip on its outer side: the rail's
   * turn radius (world units) at which they start and at which they pour, how many a second
   * then, and how far ahead and behind the hull the bend is measured.
   */
  grind: { from: 460, full: 110, rate: 150, span: 26, speed: 300 },
} as const;

/** How far (world units) a let-go rail's light has run ahead at 0..1 `age` of its release. */
export function whipReach(age: number): number {
  const { reach, ease } = CONTOUR_LOCK_LOOK.whip;
  return reach * (1 - (1 - age) ** ease);
}

/** The rail a lock lights and how its light runs along it; distances are along the rail. */
export interface ContourFocus {
  /** Contour level and the connected line of it that lights. */
  level: number;
  rail: number;
  /** The ship's distance along the rail, and once round it (0 when the rail is open). */
  along: number;
  loop: number;
  /** An open rail's whole length, at whose ends the light dissolves (0 when it is closed). */
  length: number;
  /** +1 when the ship rides the way distances grow, -1 the other way. */
  way: number;
  /** 0 turns the light off. */
  strength: number;
  /** How far the light reaches ahead of the ship and behind it. */
  ahead: number;
  behind: number;
  /** A rail let go is dark this far from the ship (0: none is), down to this share of its light. */
  dark: number;
  darkShare: number;
  color: Rgb;
  /** How far from the ship the engage pulse has run, and its strength (0 when none runs). */
  pulseReach: number;
  pulseStrength: number;
  /** The share of the pulse that runs back along the rail too; the rest dissolves behind the hull. */
  pulseBack: number;
  /** Extra light where the hull meets the line. */
  contact: number;
  /** How far the ride's comets have run past a multiple of their spacing, and their light (0: none run). */
  flowAt: number;
  flowStrength: number;
  /** How far ahead along the rail a rock's edge stands in the way (0: it is clear). */
  blocked: number;
  /** 0..1: how far the rest of the floor has stepped back for a ridden rail or a threat. */
  hush: number;
}

/** The light on a point of the focused rail, and how far it has turned to the danger color. */
export interface RailLight {
  light: number;
  danger: number;
}

/**
 * Lock strength `along` the focused rail: a gaussian about the ship, longer and hotter ahead of it,
 * hottest where the hull meets the line, plus the engage pulse's packets, each a sharp front
 * dragging a tail back to the ship, and the comets a ride sends ahead of itself. Short of a rock
 * the light turns to the danger color. No light stops on an edge: it dissolves over `taper` at a
 * rock, at an open rail's ends and where it meets itself round a closed one.
 * `CONTOUR_LOCK_GLSL`'s `railLight` is the same expression.
 */
export function railLight(focus: Readonly<ContourFocus>, along: number, out: RailLight): RailLight {
  const look = CONTOUR_LOCK_LOOK;
  let s = (along - focus.along) * focus.way;
  if (focus.loop > 0) {
    s -= Math.round(s / focus.loop) * focus.loop;
  }
  const round = focus.loop > 0 ? focus.loop : 1e6;
  const forward = s < 0 ? s + round : s;
  const back = s < 0 ? -s : round - s;
  const near = Math.exp(-((forward / focus.ahead) ** 2));
  const lead = Math.min(1, forward / look.behind, back / look.behind);
  const riding = Math.max(0, (focus.ahead - look.ahead) / look.rideAhead);
  let ahead = near * (1 + look.leadGain * riding * lead) * focus.strength;
  const rear = Math.exp(-((back / focus.behind) ** 2));
  let behind = rear * focus.strength;
  if (focus.flowStrength > 0) {
    const { spacing, tail, head, hull, clear } = look.flow;
    const run = focus.flowAt - s;
    const past = run - Math.floor(run / spacing) * spacing;
    const off = hull + (1 - hull) * smoothstep(0, clear, Math.abs(s));
    const comet = smoothstep(0, head, past) * Math.exp(-past / tail) * off * focus.flowStrength;
    ahead += s < 0 ? 0 : comet * near;
    behind += s < 0 ? comet * rear : 0;
  }
  let kept = 1;
  out.danger = 0;
  if (focus.blocked > 0) {
    const { warn, close, lit } = look.block;
    const { blocked } = focus;
    const danger = smoothstep(blocked - warn, blocked - close, forward);
    kept = 1 - smoothstep(blocked, blocked + look.taper, forward);
    ahead = Math.max(ahead, danger * lit * Math.min(1, focus.strength)) * kept;
    // Behind the hull the color it has there runs out into the pilot's own.
    const under = smoothstep(blocked - warn, blocked - close, 0) * Math.exp(-((back / close) ** 2));
    out.danger = Math.max(danger * Math.min(1, ahead / Math.max(behind, 1e-4)), under);
  }
  let light = Math.max(ahead, behind) + Math.exp(-((s / look.contact.spread) ** 2)) * focus.contact;
  if (focus.dark > 0) {
    const gate = Math.min(1, Math.max(0, (Math.abs(s) - focus.dark) / look.drainEdge + 1));
    light *= Math.max(focus.darkShare, gate);
  }
  if (focus.pulseStrength > 0) {
    const past = Math.abs(s) - focus.pulseReach;
    const band = past / (past > 0 ? look.pulseFront : look.pulseTail);
    light +=
      Math.exp(-band * band) *
      focus.pulseStrength *
      (s > 0 ? kept : Math.max(focus.pulseBack, smoothstep(-look.taper, 0, s))) *
      smoothstep(0, look.taper, round / 2 - Math.abs(s));
  }
  if (focus.length > 0) {
    light *= smoothstep(0, look.taper, Math.min(along, focus.length - along));
  }
  out.light = light;
  return out;
}

/**
 * The lit look of a contour line at lock strength `lock` (0 off, 1 full, above
 * 1 where the pulse rides over the lit rail) and `danger` (0..1, how far `focusColor` has
 * turned to the danger color), shared by both backends. It writes into `out`, starting from the
 * line's own ink.
 */
export function lockedInk(
  ink: Readonly<ContourInkStyle>,
  lock: number,
  focusColor: Readonly<Rgb>,
  danger: number,
  out: ContourInkStyle
): ContourInkStyle {
  const look = CONTOUR_LOCK_LOOK;
  const lit = Math.min(1, lock);
  const hot = Math.min(1, Math.max(0, lock - 1)) * look.hotWhite;
  const turned = Math.min(1, lock * (1 + (look.block.ink - 1) * danger)) * look.colorMix;
  for (let c = 0; c < 3; c++) {
    const base = ink.color[c] as number;
    const toward = base + ((focusColor[c] as number) - base) * turned;
    out.color[c] = toward + (1 - toward) * hot;
  }
  out.alpha = ink.alpha + (look.opacity - ink.alpha) * lit;
  const { indexHalfWidth, indexGlow } = CONTOUR_INK;
  out.halfWidth = ink.halfWidth + (indexHalfWidth - ink.halfWidth) * lit + look.widen * lock;
  out.glow =
    (ink.glow + (indexGlow - ink.glow) * lit) *
    (1 + look.glowGrowth * (lit + look.glowSpill * (lock - lit)));
  return out;
}

/** 0 in the deepest valleys, 1 on the highest ridges, 0.5 at sea level. */
function elevationTone(height: number): number {
  return 0.5 + 0.5 * Math.tanh(height / RELIEF.elevationScale);
}

export interface ContourInkStyle {
  color: Rgb;
  alpha: number;
  /** CSS px. */
  halfWidth: number;
  /** CSS px. */
  glow: number;
}

/**
 * The ink of contour level `index`: elevation picks the hue, index lines are
 * stronger, and a half-integer index is a hairline between two levels.
 */
export function contourInk(index: number, out: ContourInkStyle): ContourInkStyle {
  const tone = elevationTone(index * TERRAIN.CONTOUR_INTERVAL);
  if (!Number.isInteger(index)) {
    for (let c = 0; c < 3; c++) {
      const low = CONTOUR_INK.low[c] as number;
      out.color[c] = low + ((CONTOUR_INK.high[c] as number) - low) * tone;
    }
    out.alpha = CONTOUR_INK.hairAlpha;
    out.halfWidth = CONTOUR_INK.hairHalfWidth;
    out.glow = 0;
    return out;
  }
  const major = index % CONTOUR_INDEX_EVERY === 0;
  for (let c = 0; c < 3; c++) {
    const low = CONTOUR_INK.low[c] as number;
    out.color[c] = low + ((CONTOUR_INK.high[c] as number) - low) * tone;
  }
  out.alpha = major ? CONTOUR_INK.indexAlpha : CONTOUR_INK.alpha;
  out.halfWidth = major ? CONTOUR_INK.indexHalfWidth : CONTOUR_INK.halfWidth;
  out.glow = major ? CONTOUR_INK.indexGlow : CONTOUR_INK.glow;
  return out;
}

function hash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Seeds of the haze's three octaves and of its hue drift. */
const HAZE_SEEDS = [0x51ed, 0x2a9b, 0x7c13, 0x0b5e] as const;

/** Wispy haze density 0..1 at a world point: three octaves, folded into ridges. */
function hazeDensity(x: number, y: number): number {
  const u = x / RELIEF.hazeScale;
  const v = y / RELIEF.hazeScale;
  const n =
    valueNoise(u, v, HAZE_SEEDS[0]) * 0.55 +
    valueNoise(u * 2.3 + 17.1, v * 2.3 - 4.7, HAZE_SEEDS[1]) * 0.3 +
    valueNoise(u * 5.1 - 9.3, v * 5.1 + 3.9, HAZE_SEEDS[2]) * 0.15;
  return smooth(
    Math.min(1, Math.max(0, (n - RELIEF.hazeFrom) / (RELIEF.hazeTo - RELIEF.hazeFrom)))
  );
}

/**
 * One relief sample: height, slope (height per world unit) and cavity (how far
 * the point sits under its neighbourhood, -1 on a crest to 1 in a full hollow).
 */
export interface ReliefSample {
  height: number;
  slopeX: number;
  slopeY: number;
  cavity: number;
}

/** The relief's unit normal for a slope, steepened by `RELIEF.exaggeration`, gentle ground the most. */
export function reliefNormal(sample: Readonly<ReliefSample>, out: ReliefNormal): ReliefNormal {
  const { exaggeration, gentle, gentleSlope } = RELIEF;
  const steep = (sample.slopeX ** 2 + sample.slopeY ** 2) / gentleSlope ** 2;
  const tilt = exaggeration * (1 + gentle / (1 + steep));
  const x = -sample.slopeX * tilt;
  const y = -sample.slopeY * tilt;
  const length = Math.hypot(x, y, 1);
  out[0] = x / length;
  out[1] = y / length;
  out[2] = 1 / length;
  return out;
}

const shadeNormal: ReliefNormal = [0, 0, 1];

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Where a point sits among the terrace steps around it (see `terraceAt`). */
interface TerraceSample {
  /** Height of the terrace under the point, blended across its edges within one pixel. */
  height: number;
  /** 0..1 shadow cast by the step above it. */
  shadow: number;
  /** 0..1 light on its terrace's lit edge. */
  lip: number;
  /**
   * The light from the foot of its terrace, under the step up, to its brow over the step down, as a
   * share of a level face's: `RELIEF.foot` and `brow`, or on crowded ground the one run across four.
   */
  run: number;
}

/** How a terrace's light climbs from its foot (0) to its brow (1): late, so its open top stays dark. */
function browRise(brow: number): number {
  return (brow * brow * (3 - 2 * brow)) ** RELIEF.plateau;
}

/** The mean of `browRise` across a terrace: what the bands between crowded lines settle to. */
const MEAN_RISE = (() => {
  let sum = 0;
  for (let n = 0; n < 100; n++) {
    sum += browRise((n + 0.5) / 100);
  }
  return sum / 100;
})();

/** 0..1: how crowded levels `spacing` CSS pixels apart are. */
function crowdedAt(spacing: number): number {
  return 1 - smoothstep(CROWD.to, CROWD.from, spacing);
}

/** The light of one flight of steps at a point: up its terrace (`browRise`), in its shadow, on its lip. */
interface StepLight {
  rise: number;
  shadow: number;
  lip: number;
}

/**
 * The light of steps `run` world units apart at a point `above` (0..1) of the way up from one to the
 * next, on ground turned `facing` (-1..1) away from the key light.
 */
function stepLight(
  above: number,
  run: number,
  footprint: number,
  facing: number,
  out: StepLight
): StepLight {
  const { stepShadow, lipWidth } = RELIEF;
  const toUp = (1 - above) * run;
  const toDown = above * run;
  // How much of this pixel lies on the terrace over the edge above, and under the one below.
  const over = Math.max(0, 0.5 - toUp / footprint);
  const under = Math.max(0, 0.5 - toDown / footprint);
  out.rise = browRise((1 - above) * (1 - over - under) + over);
  out.shadow = 0;
  out.lip = 0;
  if (facing > 0) {
    const t = Math.max(0, 1 - toUp / (stepShadow * facing + footprint));
    out.shadow = Math.max(t * t * (1 - over), under);
  } else {
    const width = lipWidth + footprint;
    const t = Math.max(0, 1 - toDown / width);
    out.lip = Math.max(t * t * (1 - under), over) * -facing * (lipWidth / width);
  }
  return out;
}

const eachStep: StepLight = { rise: 0, shadow: 0, lip: 0 };
const everyFourth: StepLight = { rise: 0, shadow: 0, lip: 0 };

/**
 * The terrace steps around a point: the step up (the next contour level, which
 * is the drawn line uphill of it) shadows the point when that step faces away
 * from the key light, and the point's own terrace edge (the line downhill of
 * it) catches a lip of light when it faces the light. Distances to the two
 * steps come from the height and slope. `footprint` is the world size of one
 * pixel or sample: a pixel an edge crosses takes its share of either side, so an edge is as
 * smooth as the line drawn on it, and narrow features widen to the footprint and dim in
 * step, so they neither alias nor vanish. `css` is the world size of a CSS pixel: steps crowded
 * together on the screen give way to one broad step for every four (`CROWD`).
 */
function terraceAt(
  sample: Readonly<ReliefSample>,
  footprint: number,
  css: number,
  out: TerraceSample
): TerraceSample {
  const r = RELIEF;
  const interval = TERRAIN.CONTOUR_INTERVAL;
  const steep = Math.max(1e-6, Math.hypot(sample.slopeX, sample.slopeY));
  const level = sample.height / interval;
  const above = level - Math.floor(level);
  const run = interval / steep;
  const cut = smoothstep(r.stepSlope, r.stepFull, steep);
  const over = Math.max(0, 0.5 - ((1 - above) * run) / footprint);
  const under = Math.max(0, 0.5 - (above * run) / footprint);
  const terrace = (Math.floor(level) + 0.5 + over - under) * interval;
  out.height = sample.height + (terrace - sample.height) * cut;
  const facing = (sample.slopeX * KEY_PLANAR[0] + sample.slopeY * KEY_PLANAR[1]) / steep;
  const four = level / CONTOUR_INDEX_EVERY - Math.floor(level / CONTOUR_INDEX_EVERY);
  const crowd = crowdedAt(run / css);
  const each = stepLight(above, run, footprint, facing, eachStep);
  const broad = stepLight(four, run * CONTOUR_INDEX_EVERY, footprint, facing, everyFourth);
  const band = MEAN_RISE + (broad.rise - MEAN_RISE) * CROWD.band;
  out.run = 1 - r.foot + (r.foot + r.brow) * (each.rise + (band - each.rise) * crowd);
  out.shadow = cut * (each.shadow + (broad.shadow * CROWD.edge - each.shadow) * crowd);
  out.lip = cut * (each.lip + (broad.lip * CROWD.edge - each.lip) * crowd);
  return out;
}

const shadeTerrace: TerraceSample = { height: 0, shadow: 0, lip: 0, run: 1 };

/**
 * The floor's color at world point (`x`, `y`) from its relief sample, before
 * any floor light: terraces tinted by their level, broad slope light from the
 * key, step shadows and lit lips, occlusion in hollows, crest lift and basin
 * haze. `footprint` is the world size of one pixel or sample, `css` of a CSS pixel. `RELIEF_GLSL`'s
 * `shadeRelief` is the same expression with the surface material (grain, swells and
 * bedding) worked in, most of which averages out over one of the twin's samples.
 */
function shadeRelief(
  sample: Readonly<ReliefSample>,
  x: number,
  y: number,
  footprint: number,
  css: number,
  out: Rgb
): Rgb {
  const r = RELIEF;
  const step = terraceAt(sample, footprint, css, shadeTerrace);
  const tone = elevationTone(sample.height + (step.height - sample.height) * r.terrace);
  const n = reliefNormal(sample, shadeNormal);
  const lambert = Math.max(0, n[0] * KEY_LIGHT[0] + n[1] * KEY_LIGHT[1] + n[2] * KEY_LIGHT[2]);
  const key = lambert / KEY_LIGHT[2];
  const hollow = Math.max(0, sample.cavity);
  const crest = Math.max(0, -sample.cavity);
  const occlusion = (1 - r.cavityShade * hollow) * (1 - r.stepShadowShade * step.shadow);
  const light = (r.ambient + r.direct * key) * occlusion * step.run;
  const lift = Math.max(0, key - 1) * occlusion;
  const fill = Math.max(0, 1 - key) * occlusion;
  const haze =
    hazeDensity(x, y) * r.hazeStrength * (r.hazeRidge + (1 - r.hazeRidge) * (1 - tone) ** 2);
  const hue = valueNoise(x / r.hazeHueScale, y / r.hazeHueScale, HAZE_SEEDS[3]);
  for (let c = 0; c < 3; c++) {
    const low = tone < 0.5 ? (r.deep[c] as number) : (r.flank[c] as number);
    const up = tone < 0.5 ? (r.flank[c] as number) : (r.high[c] as number);
    const at = tone < 0.5 ? tone * 2 : tone * 2 - 1;
    let albedo = low + (up - low) * at;
    albedo += ((r.high[c] as number) - albedo) * crest * r.crestLift;
    const cool = r.hazeCool[c] as number;
    out[c] =
      albedo * light +
      (r.keyLift[c] as number) * lift +
      (r.skyFill[c] as number) * fill +
      (r.lip[c] as number) * step.lip +
      haze * (cool + ((r.hazeWarm[c] as number) - cool) * hue);
  }
  return out;
}

/**
 * The relief of one terrain patch, on the terrain surface's own control lattice:
 * four floats per point (control height, slope x and y times `RELIEF.slopeStore`,
 * cavity). Row j, column i sits at (originX + i × cell, originY + j × cell), and
 * the cubic B-spline over the control heights is the surface itself.
 */
export interface FloorRelief {
  readonly samples: Float32Array;
  readonly dim: number;
  readonly originX: number;
  readonly originY: number;
  readonly cell: number;
}

const reliefs = new WeakMap<TerrainHeights, FloorRelief>();

/** Box-blur `source` (dim × dim) by `radius` samples, clamped at the edges, into `out`. */
function boxBlur(source: Float32Array, dim: number, radius: number, out: Float32Array): void {
  const row = new Float32Array(dim * dim);
  const span = radius * 2 + 1;
  for (let j = 0; j < dim; j++) {
    for (let i = 0; i < dim; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += source[j * dim + Math.min(dim - 1, Math.max(0, i + k))] as number;
      }
      row[j * dim + i] = sum / span;
    }
  }
  for (let j = 0; j < dim; j++) {
    for (let i = 0; i < dim; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += row[Math.min(dim - 1, Math.max(0, j + k)) * dim + i] as number;
      }
      out[j * dim + i] = sum / span;
    }
  }
}

/** The baked relief of a patch, computed once per patch and reused while it stays current. */
export function floorReliefFor(terrain: TerrainHeights): FloorRelief {
  const cached = reliefs.get(terrain);
  if (cached) {
    return cached;
  }
  const { dim, originX, originY, cell, heights } = terrain;
  if (heights.length !== dim * dim) {
    throw new Error(`Floor relief needs ${dim * dim} heights, got ${heights.length}`);
  }
  const mean = new Float32Array(dim * dim);
  boxBlur(heights, dim, RELIEF.cavityRadius, mean);
  const samples = new Float32Array(dim * dim * 4);
  for (let j = 0; j < dim; j++) {
    const up = Math.max(0, j - 1);
    const down = Math.min(dim - 1, j + 1);
    for (let i = 0; i < dim; i++) {
      const left = Math.max(0, i - 1);
      const right = Math.min(dim - 1, i + 1);
      const k = j * dim + i;
      const height = heights[k] as number;
      const slopeX =
        ((heights[j * dim + right] as number) - (heights[j * dim + left] as number)) /
        ((right - left) * cell);
      const slopeY =
        ((heights[down * dim + i] as number) - (heights[up * dim + i] as number)) /
        ((down - up) * cell);
      samples[k * 4] = height;
      samples[k * 4 + 1] = slopeX * RELIEF.slopeStore;
      samples[k * 4 + 2] = slopeY * RELIEF.slopeStore;
      samples[k * 4 + 3] = Math.min(
        1,
        Math.max(-1, ((mean[k] as number) - height) / RELIEF.cavityScale)
      );
    }
  }
  const relief: FloorRelief = { samples, dim, originX, originY, cell };
  reliefs.set(terrain, relief);
  return relief;
}

const splineSlopeX = new Float64Array(4);
const splineSlopeY = new Float64Array(4);
const splineX = new Float64Array(4);
const splineY = new Float64Array(4);

/**
 * The control heights as the GL composite reads them: the texel at (i, j) holds the heights
 * at i, i + 1 of row j, then of row j + 1, so four fetches bring in a point's 4 × 4.
 */
export function packFloorControls(relief: FloorRelief): Float32Array {
  const { samples, dim } = relief;
  const packed = new Float32Array(dim * dim * 4);
  for (let j = 0; j < dim; j++) {
    const below = Math.min(dim - 1, j + 1);
    for (let i = 0; i < dim; i++) {
      const right = Math.min(dim - 1, i + 1);
      const at = (j * dim + i) * 4;
      packed[at] = samples[at] as number;
      packed[at + 1] = samples[(j * dim + right) * 4] as number;
      packed[at + 2] = samples[(below * dim + i) * 4] as number;
      packed[at + 3] = samples[(below * dim + right) * 4] as number;
    }
  }
  return packed;
}

/**
 * The relief at a world point: the cubic B-spline over its lattice, as the GL composite
 * reconstructs it (clamped to the patch).
 */
export function reliefAt(
  relief: FloorRelief,
  x: number,
  y: number,
  out: ReliefSample
): ReliefSample {
  const { dim, cell, samples } = relief;
  const u = Math.min(dim - 3, Math.max(1, (x - relief.originX) / cell));
  const v = Math.min(dim - 3, Math.max(1, (y - relief.originY) / cell));
  const i = Math.floor(u);
  const j = Math.floor(v);
  splineWeights(u - i, splineX, 0);
  splineWeights(v - j, splineY, 0);
  splineSlopes(u - i, splineSlopeX);
  splineSlopes(v - j, splineSlopeY);
  out.height = 0;
  out.slopeX = 0;
  out.slopeY = 0;
  const fx = smoothstep(0, 1, u - i);
  const fy = smoothstep(0, 1, v - j);
  const corner = (j * dim + i) * 4 + 3;
  const near = samples[corner] as number;
  const far = samples[corner + dim * 4] as number;
  out.cavity =
    (near + ((samples[corner + 4] as number) - near) * fx) * (1 - fy) +
    (far + ((samples[corner + dim * 4 + 4] as number) - far) * fx) * fy;
  for (let m = 0; m < 4; m++) {
    for (let k = 0; k < 4; k++) {
      const weight = (splineX[k] as number) * (splineY[m] as number);
      const o = ((j - 1 + m) * dim + i - 1 + k) * 4;
      const height = samples[o] as number;
      out.height += weight * height;
      out.slopeX += ((splineSlopeX[k] as number) * (splineY[m] as number) * height) / cell;
      out.slopeY += ((splineX[k] as number) * (splineSlopeY[m] as number) * height) / cell;
    }
  }
  return out;
}

/** The relief shaded on a lattice finer than the bake's, for the Canvas 2D twin. */
export interface ShadedRelief {
  /** RGB8 per sample. */
  readonly colors: Uint8Array;
  readonly dim: number;
  readonly originX: number;
  readonly originY: number;
  readonly cell: number;
}

/** The twin shades this many samples per bake cell along each axis. */
const TWIN_SUBDIVISION = 8;
const shadedImages = new WeakMap<FloorRelief, ShadedRelief>();
const bakeSample: ReliefSample = { height: 0, slopeX: 0, slopeY: 0, cavity: 0 };
const bakeColor: Rgb = [0, 0, 0];

/**
 * The relief shaded once per patch with `shadeRelief`, on a lattice `TWIN_SUBDIVISION` times as fine
 * as the bake, for the Canvas 2D twin, which stretches them as one picture where the GL composite
 * shades per pixel. A ledge must lie under its line, so every sample beside one is shaded; on the
 * open terraces between, every other sample is, and the rest lie between their neighbours.
 */
export function shadedReliefFor(relief: FloorRelief): ShadedRelief {
  const cached = shadedImages.get(relief);
  if (cached) {
    return cached;
  }
  const dim = (relief.dim - 1) * TWIN_SUBDIVISION + 1;
  const cell = relief.cell / TWIN_SUBDIVISION;
  const colors = new Uint8Array(dim * dim * 3);
  /** The terrace each shaded sample lies on. */
  const terraces = new Int32Array(dim * dim);
  const shade = (i: number, j: number) => {
    const x = relief.originX + i * cell;
    const y = relief.originY + j * cell;
    reliefAt(relief, x, y, bakeSample);
    shadeRelief(bakeSample, x, y, cell, 1, bakeColor);
    const at = j * dim + i;
    terraces[at] = Math.floor(bakeSample.height / TERRAIN.CONTOUR_INTERVAL);
    for (const c of [0, 1, 2] as const) {
      colors[at * 3 + c] = Math.round(Math.min(1, bakeColor[c]) * 255);
    }
  };
  for (let j = 0; j < dim; j += 2) {
    for (let i = 0; i < dim; i += 2) {
      shade(i, j);
    }
  }
  for (let j = 0; j < dim; j++) {
    const down = j % 2;
    for (let i = 1 - down; i < dim; i += 2 - down) {
      // The shaded samples round it: two along one axis, or four at the corners.
      const across = i % 2;
      const [a, b] = [(j - down) * dim + i - across, (j - down) * dim + i + across];
      const [c, d] = [(j + down) * dim + i - across, (j + down) * dim + i + across];
      const terrace = terraces[a];
      if (terraces[b] !== terrace || terraces[c] !== terrace || terraces[d] !== terrace) {
        shade(i, j);
        continue;
      }
      const at = (j * dim + i) * 3;
      for (let n = 0; n < 3; n++) {
        colors[at + n] =
          ((colors[a * 3 + n] as number) +
            (colors[b * 3 + n] as number) +
            (colors[c * 3 + n] as number) +
            (colors[d * 3 + n] as number)) >>
          2;
      }
    }
  }
  const shaded: ShadedRelief = {
    colors,
    dim,
    originX: relief.originX,
    originY: relief.originY,
    cell,
  };
  shadedImages.set(relief, shaded);
  return shaded;
}

/** GLSL hash of an integer cell, the same as `hash2` (uint arithmetic wraps modulo 2^32). */
const CELL_HASH_GLSL = `
float cellHash(ivec2 c, uint seed) {
  uint h = uint(c.x) * 374761393u + uint(c.y) * 668265263u + seed;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967296.0;
}`;

/**
 * The haze's noise and its hue's at a world point, for `shadeRelief`. The haze is so wide that the
 * composite works it out at the corners of its tiles alone.
 */
export const HAZE_GLSL = `${CELL_HASH_GLSL}
float valueNoise(vec2 p, uint seed) {
  ivec2 i = ivec2(floor(p));
  vec2 f = p - floor(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = cellHash(i, seed);
  float b = cellHash(i + ivec2(1, 0), seed);
  float c = cellHash(i + ivec2(0, 1), seed);
  float d = cellHash(i + ivec2(1, 1), seed);
  return a + (b - a) * f.x + (c - a) * f.y + (a - b - c + d) * f.x * f.y;
}
vec2 hazeNoise(vec2 world) {
  vec2 p = world / ${glslFloat(RELIEF.hazeScale)};
  return vec2(valueNoise(p, ${HAZE_SEEDS[0]}u) * 0.55
    + valueNoise(p * 2.3 + vec2(17.1, -4.7), ${HAZE_SEEDS[1]}u) * 0.3
    + valueNoise(p * 5.1 + vec2(-9.3, 3.9), ${HAZE_SEEDS[2]}u) * 0.15,
    valueNoise(world / ${glslFloat(RELIEF.hazeHueScale)}, ${HAZE_SEEDS[3]}u));
}`;

/**
 * GLSL twin of the relief: `sampleRelief` rebuilds the terrain surface at a
 * world point from a patch's control heights (a cubic B-spline); `reliefSampleNormal` and `shadeRelief` are
 * `reliefNormal` and `shadeRelief`. `map` is the patch's origin x and y,
 * lattice samples per world unit and 1 / samples per side.
 */
export const RELIEF_GLSL = `${CELL_HASH_GLSL}
${CROWD_GLSL}
// height, slope x, slope y (height per world unit), cavity: the exact surface, from the 4 x 4
// control heights round the point, packed 2 x 2 to a texel of the controls (packFloorControls).
// They are full floats, fetched and never filtered: half floats and filter weights are too
// coarse to put a gentle slope's ledge on its line. The cavity is soft enough for one tap.
vec4 sampleRelief(sampler2D bake, sampler2D controls, vec2 world, vec4 map) {
  vec2 st = (world - map.xy) * map.z;
  vec2 cell = floor(st);
  vec2 f = st - cell;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec4 wx = vec4(1.0 - 3.0 * f.x + 3.0 * f2.x - f3.x, 4.0 - 6.0 * f2.x + 3.0 * f3.x, 1.0 + 3.0 * f.x + 3.0 * f2.x - 3.0 * f3.x, f3.x) / 6.0;
  vec4 wy = vec4(1.0 - 3.0 * f.y + 3.0 * f2.y - f3.y, 4.0 - 6.0 * f2.y + 3.0 * f3.y, 1.0 + 3.0 * f.y + 3.0 * f2.y - 3.0 * f3.y, f3.y) / 6.0;
  vec4 sx = vec4(-1.0 + 2.0 * f.x - f2.x, -4.0 * f.x + 3.0 * f2.x, 1.0 + 2.0 * f.x - 3.0 * f2.x, f2.x) * 0.5 * map.z;
  vec4 sy = vec4(-1.0 + 2.0 * f.y - f2.y, -4.0 * f.y + 3.0 * f2.y, 1.0 + 2.0 * f.y - 3.0 * f2.y, f2.y) * 0.5 * map.z;
  ivec2 at = ivec2(cell) - 1;
  vec4 a = texelFetch(controls, at, 0);
  vec4 b = texelFetch(controls, at + ivec2(2, 0), 0);
  vec4 c = texelFetch(controls, at + ivec2(0, 2), 0);
  vec4 d = texelFetch(controls, at + ivec2(2, 2), 0);
  mat4 rows = mat4(vec4(a.xy, b.xy), vec4(a.zw, b.zw), vec4(c.xy, d.xy), vec4(c.zw, d.zw));
  vec4 across = wx * rows;
  float cavity = texture(bake, (cell + f2 * (3.0 - 2.0 * f) + 0.5) * map.w).w;
  return vec4(dot(across, wy), dot(sx * rows, wy), dot(across, sy), cavity);
}
// One bilinear tap of the half-float bake: enough for a line fragment's normal.
vec4 sampleReliefFast(sampler2D bake, vec2 world, vec4 map) {
  vec4 s = texture(bake, ((world - map.xy) * map.z + 0.5) * map.w);
  return vec4(s.x, s.yz / ${glslFloat(RELIEF.slopeStore)}, s.w);
}
vec3 reliefSampleNormal(vec4 relief) {
  float steep = dot(relief.yz, relief.yz) * ${glslFloat(1 / RELIEF.gentleSlope ** 2)};
  float tilt = ${glslFloat(RELIEF.exaggeration)} * (1.0 + ${glslFloat(RELIEF.gentle)} / (1.0 + steep));
  return normalize(vec3(-relief.yz * tilt, 1.0));
}
float browRise(float brow) { return pow(brow * brow * (3.0 - 2.0 * brow), ${glslFloat(RELIEF.plateau)}); }
// Rise, shadow and lip: the GLSL twin of stepLight.
vec3 stepLight(float above, float run, float footprint, float facing) {
  float toUp = (1.0 - above) * run;
  float toDown = above * run;
  float over = max(0.0, 0.5 - toUp / footprint);
  float under = max(0.0, 0.5 - toDown / footprint);
  float rise = browRise((1.0 - above) * (1.0 - over - under) + over);
  if (facing > 0.0) {
    float t = max(0.0, 1.0 - toUp / (${glslFloat(RELIEF.stepShadow)} * facing + footprint));
    return vec3(rise, max(t * t * (1.0 - over), under), 0.0);
  }
  float width = ${glslFloat(RELIEF.lipWidth)} + footprint;
  float t = max(0.0, 1.0 - toDown / width);
  return vec3(rise, 0.0, max(t * t * (1.0 - under), over) * -facing * ${glslFloat(RELIEF.lipWidth)} / width);
}
// terrace height, shadow, lip and the light from foot to brow: the GLSL twin of terraceAt.
vec4 terraceAt(vec4 relief, float footprint, float css) {
  float steep = max(length(relief.yz), 1e-6);
  float level = relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float above = level - floor(level);
  float run = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / steep;
  float cut = smoothstep(${glslFloat(RELIEF.stepSlope)}, ${glslFloat(RELIEF.stepFull)}, steep);
  float edge = max(0.0, 0.5 - (1.0 - above) * run / footprint) - max(0.0, 0.5 - above * run / footprint);
  float height = mix(relief.x, (floor(level) + 0.5 + edge) * ${glslFloat(TERRAIN.CONTOUR_INTERVAL)}, cut);
  float facing = dot(relief.yz, vec2(${glslFloat(KEY_PLANAR[0])}, ${glslFloat(KEY_PLANAR[1])})) / steep;
  float crowd = crowdedAt(run / css);
  // Between the two ways to draw the steps lies a narrow band; everywhere else only one shows.
  vec3 light = crowd < 1.0 ? stepLight(above, run, footprint, facing) : vec3(0.0);
  if (crowd > 0.0) {
    vec3 broad = stepLight(fract(level * ${glslFloat(1 / CONTOUR_INDEX_EVERY)}), run * ${glslFloat(CONTOUR_INDEX_EVERY)}, footprint, facing);
    broad = vec3(mix(${glslFloat(MEAN_RISE)}, broad.x, ${glslFloat(CROWD.band)}), broad.yz * ${glslFloat(CROWD.edge)});
    light = mix(light, broad, crowd);
  }
  return vec4(height, light.yz * cut, ${glslFloat(1 - RELIEF.foot)} + ${glslFloat(RELIEF.foot + RELIEF.brow)} * light.x);
}`;

/**
 * The two patterns whose light slides over the open ground, added: about 1 on average. They are so
 * broad that the composite reads them at the corners of its tiles, like the haze.
 */
export const SHEEN_CLOUDS_GLSL = `
uniform sampler2D u_grain;
float sheenClouds(vec2 world, vec2 drift) {
  return textureLod(u_grain, world / ${glslFloat(RELIEF.sheenTile)} + vec2(drift.x, 0.0), 5.0).r
    + textureLod(u_grain, world.yx / ${glslFloat(RELIEF.sheenCrossTile)} - vec2(0.0, drift.y), 5.0).r;
}`;

/**
 * The GL composite's `shadeRelief`: the twin's expression with the rock worked in. `u_grain`
 * is `floorGrainTile`; the grain tilts the normal `n` it returns, so the key and the floor
 * lights rake across it alike. Expects `RELIEF_GLSL` before inclusion.
 */
export const FLOOR_MATERIAL_GLSL = `
uniform sampler2D u_grain;
// Smooth noise along one axis: the uneven beds of a cliff face.
float bedNoise(float p) {
  float i = floor(p);
  float f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(cellHash(ivec2(int(i), 7), 911u), cellHash(ivec2(int(i) + 1, 7), 911u), f);
}
// The tile turned by an odd angle: its height, then its slopes turned back to world axes.
vec3 grainAt(vec2 world, mat2 turn, float footprint, float size) {
  vec2 st = turn * world / size;
  // A pixel is as wide as it is tall and its turn keeps lengths, so one level says all a gradient would.
  vec4 texel = textureLod(u_grain, st, log2(footprint * ${glslFloat(GRAIN_SIZE)} / size));
  return vec3(texel.r, (texel.gb * 2.0 - 1.0) * turn);
}
// The fine contours' ink: 'pixel' is the world size of a device pixel, 'css' of a CSS pixel.
float fineContours(vec4 relief, float pixel, float css) {
  float steep = max(length(relief.yz), 1e-6);
  float level = relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float run = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / steep;
  float ink = 0.0;
  float share = 1.0;
  for (float parts = 4.0; parts < 9.0; parts *= 2.0) {
    float shown = smoothstep(${glslFloat(RELIEF.fineFrom)}, ${glslFloat(RELIEF.fineTo)}, run / parts / css);
    if (shown <= 0.0) { break; }
    // Only the odd parts: the even ones belong to the coarser set.
    float at = level * parts * 0.5 + 0.5;
    float off = abs(at - floor(at + 0.5)) * run * 2.0 / parts;
    float halfWidth = ${glslFloat(RELIEF.fineHalfWidth)} * css;
    float line = (1.0 - smoothstep(halfWidth, halfWidth + pixel, off)) + 0.25 * exp(-off * off / (css * css * 9.0));
    ink = max(ink, line * shown * share);
    share = ${glslFloat(RELIEF.fineShare)};
  }
  return ink;
}
// Loose stones that show only by a light raking over them ('LIT_DETAIL'): 'from' is the way it comes
// from along the ground, as long as it is low. A stone's near side burns and its far side falls dark.
float litGravel(vec2 world, vec2 from, float pixel) {
  float seen = 1.0 - smoothstep(${glslFloat(LIT_DETAIL.most * 0.35)}, ${glslFloat(LIT_DETAIL.most)}, pixel);
  if (seen <= 0.0) { return 0.0; }
  vec2 at = world / ${glslFloat(LIT_DETAIL.cell)};
  ivec2 cell = ivec2(floor(at));
  float shown = cellHash(cell, 401u);
  if (shown > ${glslFloat(LIT_DETAIL.share)}) { return 0.0; }
  float size = mix(${glslFloat(LIT_DETAIL.least)}, ${glslFloat(LIT_DETAIL.most)}, pow(shown / ${glslFloat(LIT_DETAIL.share)}, 3.0));
  vec2 room = vec2(0.5) + (vec2(cellHash(cell, 402u), cellHash(cell, 403u)) - 0.5) * 0.4;
  vec2 off = (at - vec2(cell) - room) * ${glslFloat(LIT_DETAIL.cell)} / size;
  // Broken rock, not beads: longer one way than the other, and cut with corners.
  float turn = cellHash(cell, 404u) * 6.2831853;
  vec2 own = vec2(dot(off, vec2(cos(turn), sin(turn))), dot(off, vec2(-sin(turn), cos(turn))) * 1.5);
  float edge = mix(length(own), max(abs(own.x) + abs(own.y) * 0.5, abs(own.y) * 1.2), 0.6);
  float inside = 1.0 - smoothstep(1.0 - pixel / size, 1.0 + pixel / size, edge);
  float toward = dot(off, from);
  float thrown = max(0.0, 1.0 - abs(dot(off, vec2(-from.y, from.x)) / max(length(from), 1e-3))) * smoothstep(0.6, 1.0, -toward) * smoothstep(3.0, 1.0, -toward);
  float flash = shown < ${glslFloat(LIT_DETAIL.glint)} ? ${glslFloat(LIT_DETAIL.flash)} * length(from) : 0.0;
  return seen * mix(-0.6 * thrown, max(toward * 1.8, flash), inside);
}
// The layers in the terrace walls, by the light on them ('LIT_STRATA'): above 0 on a ledge, below in a seam.
float litStrata(vec4 relief, vec2 world, float footprint) {
  float steep = length(relief.yz);
  float wall = smoothstep(${glslFloat(LIT_STRATA.from)}, ${glslFloat(LIT_STRATA.to)}, steep);
  wall *= smoothstep(2.0, 5.0, ${glslFloat(TERRAIN.CONTOUR_INTERVAL / LIT_STRATA.beds)} / max(steep, 1e-6) / footprint);
  if (wall <= 0.0) { return 0.0; }
  // Beds are uneven, and no two terraces are cut alike.
  float bed = relief.x * ${glslFloat(LIT_STRATA.beds / TERRAIN.CONTOUR_INTERVAL)}
    + textureLod(u_grain, world / 900.0, 3.0).r * 1.6;
  float place = fract(bed);
  float strength = 0.35 + 0.65 * cellHash(ivec2(int(floor(bed)), 3), 733u);
  float edge = smoothstep(1.0 - ${glslFloat(LIT_STRATA.edge)}, 1.0, place) * smoothstep(1.0, 0.93, place);
  float seam = 1.0 - smoothstep(0.0, ${glslFloat(LIT_STRATA.edge)}, place);
  return wall * strength * (edge * ${glslFloat(LIT_STRATA.ledge)} - seam * ${glslFloat(LIT_STRATA.seam)});
}
// How bright the drifting sheen makes the ground: 1 on a slope. 'clouds' is sheenClouds.
float floorSheen(vec4 relief, float clouds) {
  float open = 1.0 - smoothstep(${glslFloat(RELIEF.sheenFrom)}, ${glslFloat(RELIEF.sheenTo)}, length(relief.yz));
  return max(0.6, 1.0 + open * (clouds - 1.0) * ${glslFloat(RELIEF.sheenGain)});
}
// n: the relief's normal in, the rock's normal out, for the floor lights to rake across; clouds: hazeNoise.
vec3 shadeRelief(vec4 relief, vec2 world, vec2 clouds, float footprint, float css, inout vec3 n) {
  vec4 step = terraceAt(relief, footprint, css);
  float steep = length(relief.yz);
  float tone = 0.5 + 0.5 * tanh(mix(relief.x, step.x, ${glslFloat(RELIEF.terrace)}) / ${glslFloat(RELIEF.elevationScale)});
  vec3 fine = grainAt(world, mat2(0.921, 0.389, -0.389, 0.921), footprint, ${glslFloat(RELIEF.grainTile)});
  vec3 dust = grainAt(world, mat2(-0.682, 0.731, -0.731, -0.682), footprint, ${glslFloat(RELIEF.grainDustTile)});
  vec3 broad = grainAt(world, mat2(0.326, -0.945, 0.945, 0.326), footprint, ${glslFloat(RELIEF.grainBroadTile)});
  vec3 swell = grainAt(world, mat2(0.809, 0.588, -0.588, 0.809), footprint, ${glslFloat(RELIEF.grainSwellTile)});
  float cliff = smoothstep(${glslFloat(RELIEF.bedFrom)}, ${glslFloat(RELIEF.bedTo)}, steep);
  float ridge = max(0.0, tone * 2.0 - 1.0);
  float rough = mix(${glslFloat(RELIEF.grainFlat)}, 1.0, cliff) * (1.0 - ${glslFloat(RELIEF.grainWorn)} * ridge * ridge);
  float dusty = (1.0 - cliff) * (1.0 - 0.7 * ridge);
  n = normalize(n + vec3(-(fine.yz * rough * ${glslFloat(RELIEF.grainRelief)}
    + dust.yz * dusty * ${glslFloat(RELIEF.grainDustRelief)} + broad.yz * ${glslFloat(RELIEF.grainBroadRelief)}
    + swell.yz * ${glslFloat(RELIEF.grainSwellRelief)}), 0.0));
  float key = max(0.0, dot(n, ${glslVec3(KEY_LIGHT)})) / ${glslFloat(KEY_LIGHT[2])};
  float bedRun = ${glslFloat(TERRAIN.CONTOUR_INTERVAL / RELIEF.beds)} / max(steep, 1e-6);
  cliff *= smoothstep(1.5, 4.0, bedRun / footprint);
  float beds = bedNoise((relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)}) * ${glslFloat(RELIEF.beds)} + (fine.x + broad.x - 1.0) * 1.1);
  float strata = 1.0 + (beds - 0.5) * 2.0 * ${glslFloat(RELIEF.bedContrast)} * cliff;
  float hollow = max(0.0, relief.w);
  float crest = max(0.0, -relief.w);
  float occlusion = (1.0 - ${glslFloat(RELIEF.cavityShade)} * hollow) * (1.0 - ${glslFloat(RELIEF.stepShadowShade)} * step.y);
  float light = (${glslFloat(RELIEF.ambient)} + ${glslFloat(RELIEF.direct)} * key) * occlusion * strata * step.w;
  vec3 albedo = tone < 0.5
    ? mix(${glslVec3(RELIEF.deep)}, ${glslVec3(RELIEF.flank)}, tone * 2.0)
    : mix(${glslVec3(RELIEF.flank)}, ${glslVec3(RELIEF.high)}, tone * 2.0 - 1.0);
  albedo += (${glslVec3(RELIEF.high)} - albedo) * crest * ${glslFloat(RELIEF.crestLift)};
  albedo *= 1.0 + (broad.x - 0.5) * 2.0 * ${glslFloat(RELIEF.grainMottle)}
    + (swell.x - 0.5) * 2.0 * ${glslFloat(RELIEF.grainSwellMottle)};
  float basin = 1.0 - tone;
  float haze = smoothstep(${glslFloat(RELIEF.hazeFrom)}, ${glslFloat(RELIEF.hazeTo)}, clouds.x) * ${glslFloat(RELIEF.hazeStrength)}
    * (${glslFloat(RELIEF.hazeRidge)} + ${glslFloat(1 - RELIEF.hazeRidge)} * basin * basin);
  vec3 fineInk = mix(${glslVec3(CONTOUR_INK.low)}, ${glslVec3(CONTOUR_INK.high)}, tone)
    * (fineContours(relief, footprint, css) * ${glslFloat(RELIEF.fineStrength)} * occlusion);
  return albedo * light + fineInk
    + ${glslVec3(RELIEF.keyLift)} * max(0.0, key - 1.0) * occlusion * strata
    + ${glslVec3(RELIEF.skyFill)} * max(0.0, 1.0 - key) * occlusion
    + ${glslVec3(RELIEF.lip)} * step.z * strata
    + haze * mix(${glslVec3(RELIEF.hazeCool)}, ${glslVec3(RELIEF.hazeWarm)}, clouds.y);
}`;

/**
 * Star dust: a faint sprinkle of stars deep under the floor. One cell of the
 * dust lattice holds at most one star; a hash of the cell picks whether it does,
 * where, how bright and how warm. The dust scrolls at `parallax` of the camera's
 * motion (a point of dust at lattice position p shows at world position
 * p + camera × (1 - parallax)), so the floor visibly slides over it. The GL
 * composite evaluates it per pixel and the 2D twin per visible cell, from the
 * same hash, so the sky costs no per-frame state and is identical on every client.
 */
export const STAR_DUST = {
  /**
   * Lattice units per cell, the share of cells that hold a star, and how far they move for each
   * unit the camera moves (1: fixed to the floor).
   */
  cell: 54,
  presence: 0.4,
  parallax: 0.86,
  /** Star centres keep this share of their cell clear of its edges. */
  margin: 0.18,
  /** Core radius range (CSS px): brighter stars are larger. */
  minRadius: 0.5,
  maxRadius: 1.25,
  /** Brightness spans this range, cubed toward faint so bright stars are rare. */
  minBrightness: 0.1,
  maxBrightness: 0.8,
  /** Share of stars with a warm tint, and the two tints. */
  warmShare: 0.18,
  cool: hexToRgb(PALETTE.STARS),
  warm: [1, 0.88, 0.74] as Rgb,
  /** Soft halo strength relative to the core. */
  halo: 0.22,
  /** Hash seeds for presence, position, brightness and tint. */
  seeds: [0x2f6b, 0x11c9, 0x5ad3, 0x7e41, 0x3b97],
} as const;

export interface DustStar {
  /** Lattice position: add `dustShift` of the camera for its world position. */
  x: number;
  y: number;
  /** CSS px. */
  radius: number;
  brightness: number;
  warm: boolean;
}

/** How far the lattice is shifted for a camera centred on `center` (world units). */
export function dustShift(center: number): number {
  return center * (1 - STAR_DUST.parallax);
}

/** The star in the cell (`cellX`, `cellY`), written to `out`, or false when the cell is empty. */
export function dustStarAt(cellX: number, cellY: number, out: DustStar): boolean {
  const dust = STAR_DUST;
  const [present, seedX, seedY, seedBright, seedTint] = dust.seeds;
  const hash = (seed: number) => hash2(cellX, cellY, seed);
  if (hash(present) >= dust.presence) {
    return false;
  }
  const span = 1 - 2 * dust.margin;
  out.x = (cellX + dust.margin + span * hash(seedX)) * dust.cell;
  out.y = (cellY + dust.margin + span * hash(seedY)) * dust.cell;
  const u = hash(seedBright);
  out.brightness = dust.minBrightness + (dust.maxBrightness - dust.minBrightness) * u * u * u;
  out.radius = dust.minRadius + (dust.maxRadius - dust.minRadius) * u;
  out.warm = hash(seedTint) < dust.warmShare;
  return true;
}

/** Where the sheen's two patterns have slid to at `time`, each in turns of its own tile. */
export function sheenDrift(time: number, out: [number, number]): void {
  out[0] = ((time * RELIEF.sheenSpeed) / RELIEF.sheenTile) % 1;
  out[1] = ((time * RELIEF.sheenSpeed) / RELIEF.sheenCrossTile) % 1;
}

/** How far the light along the index lines has run at `time`, in waves (`CONTOUR_INK.idle`). */
export function idleRun(time: number): number {
  return ((time * CONTOUR_INK.idle.speed) / CONTOUR_INK.idle.wave) % 1;
}

/**
 * GLSL for the contour ink's vertex stage: that light on a point of a line of `level`, 0..1.
 */
export const IDLE_LIGHT_GLSL = `
uniform float u_idleRun;
float idleLight(vec2 world, float level) {
  if (abs(level - ${glslFloat(CONTOUR_INDEX_EVERY)} * floor(level / ${glslFloat(CONTOUR_INDEX_EVERY)} + 0.5)) > 0.1) { return 0.0; }
  // Neighbouring index lines are crossed at odds, so their lights never march in step.
  float turn = level * 0.61;
  float at = dot(world, vec2(cos(turn), sin(turn))) / ${glslFloat(CONTOUR_INK.idle.wave)} + turn - u_idleRun;
  return pow(0.5 + 0.5 * cos(at * 6.2831853), ${glslFloat(CONTOUR_INK.idle.sharp)});
}`;

/**
 * GLSL twin of `dustStarAt`: the dust light at a world point under a camera
 * centred on `center`. Expects `RELIEF_GLSL` (its `cellHash`) before inclusion.
 */
export const STAR_DUST_GLSL = `
// world point, camera centre, world units per device pixel, world units per CSS pixel.
vec3 starDust(vec2 world, vec2 center, float worldPerPixel, float worldPerCss) {
  const float cell = ${glslFloat(STAR_DUST.cell)};
  vec2 lattice = world - center * ${glslFloat(1 - STAR_DUST.parallax)};
  ivec2 c = ivec2(floor(lattice / cell));
  if (cellHash(c, ${STAR_DUST.seeds[0]}u) >= ${glslFloat(STAR_DUST.presence)}) {
    return vec3(0.0);
  }
  float span = ${glslFloat(1 - 2 * STAR_DUST.margin)};
  vec2 centre = (vec2(c) + ${glslFloat(STAR_DUST.margin)}
    + span * vec2(cellHash(c, ${STAR_DUST.seeds[1]}u), cellHash(c, ${STAR_DUST.seeds[2]}u)))
    * cell;
  float u = cellHash(c, ${STAR_DUST.seeds[3]}u);
  float brightness = ${glslFloat(STAR_DUST.minBrightness)}
    + ${glslFloat(STAR_DUST.maxBrightness - STAR_DUST.minBrightness)} * u * u * u;
  float radius = (${glslFloat(STAR_DUST.minRadius)}
    + ${glslFloat(STAR_DUST.maxRadius - STAR_DUST.minRadius)} * u) * worldPerCss / worldPerPixel;
  float d = length(lattice - centre) / worldPerPixel;
  float core = 1.0 - smoothstep(radius - 0.5, radius + 0.5, d);
  core *= min(1.0, radius * 2.0);
  float halo = exp(-(d * d) / (4.0 * radius * radius + 1.0)) * ${glslFloat(STAR_DUST.halo)};
  vec3 tint = cellHash(c, ${STAR_DUST.seeds[4]}u) < ${glslFloat(STAR_DUST.warmShare)}
    ? ${glslVec3(STAR_DUST.warm)} : ${glslVec3(STAR_DUST.cool)};
  return tint * (core + halo) * brightness;
}`;

/**
 * Shared GLSL for the contour lock's light on one line fragment: `railLight` at its distance
 * along the rail, then the same `lockedInk` the 2D twin applies. `focus` is (along, loop, way,
 * strength), `reach` (ahead, behind) and `pulse` (the engage pulse's reach and strength, then how
 * far the comets have run and their strength).
 */
export const CONTOUR_LOCK_GLSL = `
// ends: how far ahead a rock stands, an open rail's length, the light at the hull, the pulse's share back.
// Returns the light; 'danger' is how far it has turned to the danger color.
float railLight(float along, vec4 focus, vec4 reach, vec4 pulse, vec4 ends, out float danger) {
  float s = (along - focus.x) * focus.z;
  if (focus.y > 0.0) { s -= floor(s / focus.y + 0.5) * focus.y; }
  float once = focus.y > 0.0 ? focus.y : 1e6;
  float forward = s < 0.0 ? s + once : s;
  float back = s < 0.0 ? -s : once - s;
  float f = forward / reach.x;
  float b = back / reach.y;
  float near = exp(-f * f);
  float lead = clamp(min(forward, back) / ${glslFloat(CONTOUR_LOCK_LOOK.behind)}, 0.0, 1.0);
  float riding = max(0.0, (reach.x - ${glslFloat(CONTOUR_LOCK_LOOK.ahead)}) / ${glslFloat(CONTOUR_LOCK_LOOK.rideAhead)});
  float ahead = near * (1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.leadGain)} * riding * lead) * focus.w;
  float rear = exp(-b * b);
  float behind = rear * focus.w;
  if (pulse.w > 0.0) {
    float past = mod(pulse.z - s, ${glslFloat(CONTOUR_LOCK_LOOK.flow.spacing)});
    float off = mix(${glslFloat(CONTOUR_LOCK_LOOK.flow.hull)}, 1.0, smoothstep(0.0, ${glslFloat(CONTOUR_LOCK_LOOK.flow.clear)}, abs(s)));
    float comet = smoothstep(0.0, ${glslFloat(CONTOUR_LOCK_LOOK.flow.head)}, past) * exp(-past / ${glslFloat(CONTOUR_LOCK_LOOK.flow.tail)}) * off * pulse.w;
    ahead += s < 0.0 ? 0.0 : comet * near;
    behind += s < 0.0 ? comet * rear : 0.0;
  }
  float kept = 1.0;
  danger = 0.0;
  if (ends.x > 0.0) {
    float from = ends.x - ${glslFloat(CONTOUR_LOCK_LOOK.block.warn)};
    float to = ends.x - ${glslFloat(CONTOUR_LOCK_LOOK.block.close)};
    danger = smoothstep(from, to, forward);
    kept = 1.0 - smoothstep(ends.x, ends.x + ${glslFloat(CONTOUR_LOCK_LOOK.taper)}, forward);
    ahead = max(ahead, danger * ${glslFloat(CONTOUR_LOCK_LOOK.block.lit)} * min(1.0, focus.w)) * kept;
    float close = back / ${glslFloat(CONTOUR_LOCK_LOOK.block.close)};
    danger = max(danger * min(1.0, ahead / max(behind, 1e-4)), smoothstep(from, to, 0.0) * exp(-close * close));
  }
  float touch = s / ${glslFloat(CONTOUR_LOCK_LOOK.contact.spread)};
  float light = max(ahead, behind) + exp(-touch * touch) * ends.z;
  if (reach.z > 0.0) {
    light *= max(reach.w, clamp((abs(s) - reach.z) / ${glslFloat(CONTOUR_LOCK_LOOK.drainEdge)} + 1.0, 0.0, 1.0));
  }
  if (pulse.y > 0.0) {
    float past = abs(s) - pulse.x;
    float band = past / (past > 0.0 ? ${glslFloat(CONTOUR_LOCK_LOOK.pulseFront)} : ${glslFloat(CONTOUR_LOCK_LOOK.pulseTail)});
    light += exp(-band * band) * pulse.y * (s > 0.0 ? kept : max(ends.w, smoothstep(-${glslFloat(CONTOUR_LOCK_LOOK.taper)}, 0.0, s)))
      * smoothstep(0.0, ${glslFloat(CONTOUR_LOCK_LOOK.taper)}, once * 0.5 - abs(s));
  }
  if (ends.y > 0.0) { light *= smoothstep(0.0, ${glslFloat(CONTOUR_LOCK_LOOK.taper)}, min(along, ends.y - along)); }
  return light;
}
// How much wider than its rest a lit rail's halo is.
float haloGrowth(float lock) {
  float lit = min(1.0, lock);
  return 1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGrowth)} * (lit + ${glslFloat(CONTOUR_LOCK_LOOK.glowSpill)} * (lock - lit));
}
// color, alpha, half width (CSS px), glow radius (CSS px); returns the glow strength factor.
float lockedInk(float lock, vec3 focusColor, float danger, inout vec3 color, inout float alpha,
    inout float halfWidth, inout float glow) {
  float lit = min(1.0, lock);
  float hot = clamp(lock - 1.0, 0.0, 1.0) * ${glslFloat(CONTOUR_LOCK_LOOK.hotWhite)};
  float turned = min(1.0, lock * (1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.block.ink - 1)} * danger));
  color = mix(color, focusColor, turned * ${glslFloat(CONTOUR_LOCK_LOOK.colorMix)});
  color = mix(color, vec3(1.0), hot);
  alpha = mix(alpha, ${glslFloat(CONTOUR_LOCK_LOOK.opacity)}, lit);
  halfWidth = mix(halfWidth, ${glslFloat(CONTOUR_INK.indexHalfWidth)}, lit) + ${glslFloat(CONTOUR_LOCK_LOOK.widen)} * lock;
  glow = mix(glow, ${glslFloat(CONTOUR_INK.indexGlow)}, lit) * haloGrowth(lock);
  return 1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGain - 1)} * lit;
}`;
