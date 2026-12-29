/**
 * Furnaces and Town Square as scene rows: lit hearth models, the docking deck and arms, the stone
 * kerbs of their intakes, and a golden fire roaring off each grate. `conduits.ts` draws the pipes
 * between them. Work stays local: only furnaces and foundations near the view are emitted.
 */

import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import {
  CIVIC_LOTS,
  DOCK_ARM,
  TOWN_DECK_RADIUS,
  TOWN_HEARTH,
  townDockArms,
} from '../../../shared/furnaces';
import { sampleHeight } from '../../../shared/heightfield';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import { getSettlement, getWorldExploration, worldFurnaces } from '../../network/worldExploration';
import { payoutMoment } from '../payoutMoment';
import { emitConduits } from './conduits';
import { FLOOR_LIGHT } from './floorLook';
import { meshAtlas } from './meshes';
import { PARTICLE_KIND } from './particles';
import {
  pushBurstLight,
  pushFloorLight,
  pushMesh,
  pushRibbonSegment,
  type RibbonKnot,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

const EMBER_A = hexToRgb(PALETTE.LASER_LOCAL);
const FURNACE_LOOK = {
  identity: hexToRgb('#FB923C'),
  gloss: 0.5,
  albedo: 0.55,
  // It stands on the floor, under its own flames.
  depthBias: -30,
} as const;
/**
 * The fire's light on the floor: amber close in, and out past that the violet it turns blue ground,
 * which reaches `reach` as far. Mixed on one light the two would lie brown on the rock.
 */
const HEARTH_LIGHT = {
  near: { color: [1, 0.6, 0.1] as Rgb, reach: 0.6, intensity: 1.3 },
  far: { color: [0.5, 0.2, 1] as Rgb, reach: 1.15, intensity: 0.55 },
} as const;
/** What a hearth stands in: how wide it shades the floor (world units), and how much further and brighter it lights it. */
interface HearthPlace {
  shade: number;
  reach: number;
  spill: number;
  /** How hard it lights what stands by it. */
  key: number;
  /** Whether a kerb rings its intake; Town Square's deck stands there instead. */
  kerb: boolean;
}
/**
 * The shade under a hearth, and under Town Square's deck, in radii of each, and how dark it is. The
 * town's fire lights the terraces out past its deck: it reaches `reach` and burns `spill` times as far and bright.
 */
const FOOTING = {
  hearth: 1.8,
  deck: 1.5,
  dark: 0.6,
  reach: 1.2,
  spill: 2.4,
  key: 1.05,
} as const;
/** The fire's light on hulls and rocks that come near: its near side in amber, from this far. */
const HEARTH_KEY = { color: hexToRgb('#FF8A2A'), reach: 240, reachPerRadius: 1.5, intensity: 1.15 };
/** Hulls fly over the settlement: its deck and arms draw this far under every body (world units). */
const DECK_LOOK = {
  identity: hexToRgb('#55647A'),
  gloss: 0.7,
  albedo: 0.46,
  // Its lamps burn lower than the fire they stand round.
  glow: 0.62,
  depthBias: -60,
} as const;

/** The hearth model's drawn radius as a share of the furnace intake radius. */
const HEARTH_SHARE = 0.42;
/**
 * A docking arm: `lamp` is the teal its dock throws
 * on the floor, `moored` how far off the deck the tenders lie and `pod` their size, all in intake
 * radii.
 */
const ARM = {
  lamp: { reach: 1.1, intensity: 0.75 },
  moored: 0.4,
  pod: 0.24,
} as const;
const LAMP_LIGHT = hexToRgb('#22E0D0');
/** How low the lamps of a lot nobody has built on burn. */
const DARK_LOT_GLOW = 0.45;
/** Where the grate sits below the furnace centre, in intake radii. */
const MOUTH_DROP = 0.32;
/** The draft may surge most of the way up the intake, never past its ring (in radii above centre). */
const FLAME_APEX = 0.97;

/**
 * A blast-furnace draft: a column of gold roaring up the intake inside an orange edge, two licks
 * curling off its base, and a small white heart on the grate. Each tongue is one light ribbon whose
 * reach breathes on three detuned clocks, so the fire never repeats a pose. No blue in the edge and
 * the body, so they stay orange and gold where they lie over each other; only `heat` turns white.
 */
const FLAME_EDGE = [1, 0.3, 0.03] as const;
const FLAME_BODY = [1, 0.56, 0.06] as const;
const FLAME_TONGUES = [
  {
    color: FLAME_EDGE,
    height: 1.42,
    halfWidth: 0.2,
    lean: 0,
    curl: 0.05,
    phase: 0.31,
    alpha: 0.85,
    heat: 0,
  },
  {
    color: FLAME_EDGE,
    height: 0.86,
    halfWidth: 0.11,
    lean: -0.17,
    curl: -0.24,
    phase: 3.27,
    alpha: 0.8,
    heat: 0,
  },
  {
    color: FLAME_EDGE,
    height: 0.78,
    halfWidth: 0.105,
    lean: 0.18,
    curl: 0.26,
    phase: 5.02,
    alpha: 0.8,
    heat: 0,
  },
  {
    color: FLAME_BODY,
    height: 1.0,
    halfWidth: 0.115,
    lean: 0,
    curl: -0.03,
    phase: 1.43,
    alpha: 0.8,
    heat: 0.3,
  },
  {
    color: FLAME_BODY,
    height: 0.52,
    halfWidth: 0.055,
    lean: -0.16,
    curl: -0.16,
    phase: 3.27,
    alpha: 0.7,
    heat: 0.2,
  },
  {
    color: FLAME_BODY,
    height: 0.48,
    halfWidth: 0.055,
    lean: 0.17,
    curl: 0.18,
    phase: 5.02,
    alpha: 0.7,
    heat: 0.2,
  },
  {
    color: FLAME_BODY,
    height: 0.34,
    halfWidth: 0.075,
    lean: 0,
    curl: 0,
    phase: 2.07,
    alpha: 0.7,
    heat: 1,
  },
] as const;
type FlameTongue = (typeof FLAME_TONGUES)[number];

/** Pieces to a tongue, how far its tip sways (shares of its reach), and how its gas breaks up. */
const FLAME = { cuts: 9, sway: 0.13, churn: 0.35, billows: 2.6, rise: 2.4 } as const;

/** Of the embers `emit` allows, the share that leaves the fire, and how long one flies. */
const FLAME_EMBER = { share: 0.35, seconds: 0.7, size: 1.5, alpha: 0.8 } as const;

/** Breath of one tongue at effects time `seconds`: 0.38..1.3 of its full reach. */
function flameRoar(phase: number, seconds: number): number {
  return (
    0.84 +
    Math.sin(seconds * 4.61 + phase) * 0.26 +
    Math.sin(seconds * 7.93 + phase * 1.7) * 0.12 +
    Math.sin(seconds * 1.27 + phase * 2.3) * 0.08
  );
}

/** How far a tongue reaches above the grate, in world units, capped inside the intake. */
function flameReach(radius: number, heightScale: number, roar: number): number {
  return Math.min(radius * heightScale * roar, radius * (MOUTH_DROP + FLAME_APEX));
}

type FurnaceSceneRandom = () => number;

/** How far Town Square and the light of its fire's own deck reach from the middle. */
function townReach(level: number): number {
  return TOWN_DECK_RADIUS * 1.3 + DOCK_ARM.length * townDockArms(level).modules;
}

/** Emit every nearby furnace, foundation and conduit. `emit`: embers each fire may throw this frame. */
export function emitFurnaces(
  frame: SceneFrame,
  nowMs: number,
  emit: number,
  random: FurnaceSceneRandom
): void {
  const view = frame.view;
  const center = { x: view.centerX, y: view.centerY };
  const reach = Math.hypot(view.width, view.height) / view.zoom + 200;
  emitConduits(frame, center, reach, nowMs);
  emitFoundations(frame, center, reach);
  const exploration = getWorldExploration();
  for (const furnace of worldFurnaces.nearby(center, reach)) {
    const cell = explorationCellAt(furnace.position);
    if (cell === null || !isCellExplored(exploration, cell)) {
      continue;
    }
    const town = furnace.id === TOWN_HEARTH.id;
    const level = getSettlement().level;
    const footprint = town ? townReach(level) : furnace.radius * 1.4;
    if (!frame.isVisible(furnace.position.x, furnace.position.y, footprint)) {
      continue;
    }
    const { x, y } = furnace.position;
    if (town) {
      emitTownSquare(frame, x, y, furnace.radius, level);
    }
    const place = town
      ? {
          shade: TOWN_DECK_RADIUS * FOOTING.deck,
          reach: FOOTING.reach,
          spill: FOOTING.spill,
          key: FOOTING.key,
          kerb: false,
        }
      : undefined;
    emitHearth(frame, x, y, furnace.radius, nowMs, emit, random, place);
  }
}

/** How much further and brighter the richest payout makes the hearth that paid it. */
const PAYOUT_FLARE = { reach: 0.6, intensity: 1.5 } as const;

/** One lit hearth standing in `place`: the kerb round its intake, the stove model and its flames. */
export function emitHearth(
  frame: SceneFrame,
  x: number,
  y: number,
  radius: number,
  nowMs: number,
  emit: number,
  random: FurnaceSceneRandom,
  place: HearthPlace = {
    shade: radius * HEARTH_SHARE * FOOTING.hearth,
    reach: 1,
    spill: 1,
    key: 1,
    kerb: true,
  }
): void {
  const flicker = 0.92 + 0.08 * Math.sin(frame.time * 9 + x * 0.01);
  // A payout answered: the hearth that paid flares over the floor while the HUD counts it.
  const flare = payoutMoment.glowAt({ x, y }, nowMs);
  const lit =
    (FLOOR_LIGHT.hearth.reach + radius * FLOOR_LIGHT.hearth.reachPerRadius) *
    place.reach *
    (1 + PAYOUT_FLARE.reach * flare);
  const burning =
    FLOOR_LIGHT.hearth.intensity * place.spill * flicker * (1 + PAYOUT_FLARE.intensity * flare);
  const { near, far } = HEARTH_LIGHT;
  pushFloorLight(frame, x, y, {
    shade: { radius: place.shade, depth: FOOTING.dark },
    color: near.color,
    reach: lit * near.reach,
    intensity: burning * near.intensity,
    pool: FLOOR_LIGHT.hearth.pool,
  });
  pushFloorLight(frame, x, y, {
    color: far.color,
    reach: lit * far.reach,
    intensity: burning * far.intensity,
    pool: FLOOR_LIGHT.hearth.pool,
  });
  pushBurstLight(
    frame,
    x,
    y,
    HEARTH_KEY.reach + radius * HEARTH_KEY.reachPerRadius,
    HEARTH_KEY.intensity * place.key * flicker,
    HEARTH_KEY.color
  );
  if (place.kerb) {
    emitKerb(frame, x, y, radius, 0.7 + 0.15 * Math.sin(nowMs / 850));
  }
  pushMesh(
    frame,
    meshAtlas().entries['furnace-hearth'],
    x,
    y,
    radius * HEARTH_SHARE,
    frame.time * 0.15,
    {
      ...FURNACE_LOOK,
      glow: 0.85 + 0.15 * Math.sin(frame.time * 9 + x * 0.01),
      lift: 0.12,
    }
  );
  emitFlames(frame, x, y, radius, emit, random);
}

const flameKnots = [ribbonKnot(), ribbonKnot()] as [RibbonKnot, RibbonKnot];

/** One tongue of the fire: a ribbon that swells off the grate and thins to a swaying tip. */
function emitTongue(
  frame: SceneFrame,
  x: number,
  mouthY: number,
  radius: number,
  tongue: FlameTongue
): void {
  const { time } = frame;
  const reach = flameReach(radius, tongue.height, flameRoar(tongue.phase, time));
  const sideAt = (t: number) =>
    tongue.lean * radius +
    (tongue.curl * t * t +
      FLAME.sway *
        t *
        (Math.sin(time * 5.3 + tongue.phase - t * 3.4) * 0.7 +
          Math.sin(time * 9.1 + tongue.phase * 2.1 - t * 6.2) * 0.3)) *
      reach;
  let [from, to] = flameKnots;
  for (let n = 0; n <= FLAME.cuts; n++) {
    const t = n / FLAME.cuts;
    const side = sideAt(t);
    const slope = (sideAt(t + 0.02) - sideAt(t - 0.02)) / (0.04 * reach);
    const square = Math.hypot(1, slope);
    to.x = x + side;
    to.y = mouthY - t * reach;
    to.nx = 1 / square;
    to.ny = slope / square;
    // Round at the grate, fullest a quarter of the way up, a point at the tip.
    to.halfWidth = tongue.halfWidth * radius * Math.sqrt(Math.min(1, t * 3.6)) * (1 - t) ** 0.62;
    to.heat = tongue.heat * Math.max(0, 1 - t * 1.5);
    const [r, g, b] = tongue.color;
    to.r = r;
    to.g = g * (1 - 0.45 * t);
    to.b = b;
    to.alpha = tongue.alpha * Math.min(1, t * 7);
    to.along = t * FLAME.billows - time * FLAME.rise + tongue.phase * 7;
    to.churn = FLAME.churn * (1 - tongue.heat);
    if (n > 0) {
      pushRibbonSegment(frame, from, to);
    }
    [from, to] = [to, from];
  }
}

/** The fire of one hearth, with an ember flying off it now and then. */
function emitFlames(
  frame: SceneFrame,
  x: number,
  y: number,
  radius: number,
  emit: number,
  random: FurnaceSceneRandom
): void {
  const mouthY = y + radius * MOUTH_DROP;
  for (const tongue of FLAME_TONGUES) {
    emitTongue(frame, x, mouthY, radius, tongue);
  }
  for (let n = 0; n < emit; n++) {
    if (random() > FLAME_EMBER.share) {
      continue;
    }
    const life = FLAME_EMBER.seconds * (0.7 + random() * 0.6);
    const reach = radius * (MOUTH_DROP + FLAME_APEX) * (0.6 + random() * 0.4);
    frame.particles.spawn({
      x: x + (random() - 0.5) * radius * 0.3,
      y: mouthY,
      vx: ((random() - 0.5) * radius * 0.4) / life,
      vy: -reach / life,
      t0: frame.time,
      life,
      size0: FLAME_EMBER.size,
      size1: FLAME_EMBER.size * 0.4,
      r: EMBER_A[0],
      g: EMBER_A[1],
      b: EMBER_A[2],
      a: FLAME_EMBER.alpha,
      kind: PARTICLE_KIND.glow,
      drag: 0,
      seed: random(),
      curl: radius * 0.08,
    });
  }
}

/** The octagonal deck, its docking arms (more as the settlement grows) and the tenders moored between them. */
function emitTownSquare(
  frame: SceneFrame,
  x: number,
  y: number,
  radius: number,
  level: number
): void {
  const atlas = meshAtlas().entries;
  const deck = TOWN_DECK_RADIUS;
  pushMesh(frame, atlas['town-deck'], x, y, deck, Math.PI / 8, { ...DECK_LOOK, lift: 0.13 });
  frame.cast.x = x;
  frame.cast.y = y;
  frame.cast.radius = deck;
  frame.cast.ground = sampleHeight(getTerrainField(), x, y);
  const { count: arms, modules } = townDockArms(level);
  const { width, length } = DOCK_ARM;
  for (let i = 0; i < arms; i++) {
    // North-up: the first arm points due east whatever the camera does.
    const angle = (i * Math.PI * 2) / arms;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // Each arm grows out of the deck's straight side in its way, wherever along it that is.
    const offSide = angle - Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
    const side = (deck * Math.cos(Math.PI / 8)) / Math.cos(offSide);
    for (let m = 0; m < modules; m++) {
      const mesh = atlas[m === modules - 1 ? 'dock-arm' : 'dock-sleeve'];
      const along = side - 2 + length * (m + 0.5);
      pushMesh(frame, mesh, x + cos * along, y + sin * along, width / mesh.sourceScale, angle, {
        ...DECK_LOOK,
        lift: 0.3,
      });
    }
    // The dock's lamps light the terraces under it.
    const tip = side - 2 + length * (modules - 0.2);
    pushFloorLight(frame, x + cos * tip, y + sin * tip, {
      color: LAMP_LIGHT,
      reach: radius * ARM.lamp.reach,
      intensity: ARM.lamp.intensity,
    });
    const between = angle + Math.PI / arms;
    const moored = deck + radius * ARM.moored;
    const podX = x + Math.cos(between) * moored;
    const podY = y + Math.sin(between) * moored;
    pushMesh(frame, atlas['dock-pod'], podX, podY, radius * ARM.pod, between, {
      ...DECK_LOOK,
      lift: 0.5,
    });
  }
}

/** The kerb round a hearth's intake; it catches the fire inside it, and its lamps burn at `glow`. */
function emitKerb(frame: SceneFrame, x: number, y: number, radius: number, glow: number): void {
  pushMesh(frame, meshAtlas().entries['hearth-kerb'], x, y, radius, 0, {
    ...DECK_LOOK,
    glow,
    lift: 0.03,
  });
}

/** Dark lots: the kerb alone, its lamps low, with no flame until a Scout builds one. */
function emitFoundations(frame: SceneFrame, center: Position, reach: number): void {
  for (const lot of CIVIC_LOTS) {
    if (worldFurnaces.isLit(lot.id)) {
      continue;
    }
    if (Math.hypot(lot.position.x - center.x, lot.position.y - center.y) > reach) {
      continue;
    }
    if (frame.isVisible(lot.position.x, lot.position.y, lot.radius)) {
      emitKerb(frame, lot.position.x, lot.position.y, lot.radius, DARK_LOT_GLOW);
    }
  }
}
