/**
 * Furnaces, Town Square and their orange conduits as scene rows: lit hearth
 * models, the docking deck and arms, the stone kerbs of their intakes, a golden
 * fire roaring off each grate, and the pipelines (with their running
 * embers and delivery pulses) back to Town Square. Work stays local: only
 * furnaces, foundations and pipe segments near the view are emitted.
 */

import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import {
  CIVIC_LOTS,
  pipeHopToParent,
  pipeToTownSquare,
  TOWN_HEARTH,
} from '../../../shared/furnaces';
import { sampleHeight } from '../../../shared/heightfield';
import { getTerrainField } from '../../../shared/terrainField';
import type { Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import { activeFurnacePipePulses, furnacePipeFrame } from '../../fx/furnacePipePulse';
import { getSettlement, getWorldExploration, worldFurnaces } from '../../network/worldExploration';
import { payoutMoment } from '../payoutMoment';
import { FLOOR_LIGHT } from './floorLook';
import { meshAtlas } from './meshes';
import { PARTICLE_KIND } from './particles';
import {
  type LineLook,
  pushBurstLight,
  pushFloorLight,
  pushLine,
  pushMesh,
  pushRibbonSegment,
  type RibbonKnot,
  ribbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { hexToRgb } from './shading';

const CONDUIT_GLOW = hexToRgb('#FB923C');
const CONDUIT_CORE = hexToRgb(PALETTE.LASER_LOCAL);
const EMBER_A = hexToRgb(PALETTE.LASER_LOCAL);
const EMBER_B = hexToRgb(PALETTE.LOOT);
const FURNACE_LOOK = {
  identity: hexToRgb('#FB923C'),
  gloss: 0.5,
  albedo: 0.55,
  // It stands on the floor, under its own flames.
  depthBias: -30,
} as const;
/** The light a hearth throws across the floor: far redder than its flames, to be amber on teal ground. */
const HEARTH_LIGHT = hexToRgb('#FF420A');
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
  dark: 0.78,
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
/** Town Square's octagonal deck, as a share of its intake radius. */
const DECK_SHARE = 1.6;
/**
 * A docking arm: its width in intake radii, and a module's length in widths; `half` is half
 * the breadth its sleeve covers. `lamp` is the teal its
 * dock throws on the floor, `moored` how far off the deck the tenders lie and `pod` their size, all
 * in intake radii.
 */
const ARM = {
  width: 0.4,
  length: 2.5,
  half: 0.28,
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
/** World units between embers riding a lit conduit, and their speed share. */
const EMBER_SPACING = 28;
const EMBER_SPEED = 0.85;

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

const conduitGlow: LineLook = {
  color: CONDUIT_GLOW,
  halfWidth: 2.2,
  glow: 7,
  alpha: 0.42,
  occlusion: 0.4,
};
const conduitCore: LineLook = {
  color: CONDUIT_CORE,
  halfWidth: 0.7,
  glow: 0,
  alpha: 0.5,
  occlusion: 0.3,
};
const emberLook: LineLook = { color: EMBER_A, halfWidth: 1.8, glow: 6, alpha: 0.8, occlusion: 0 };
const pulseLook: LineLook = {
  color: CONDUIT_CORE,
  halfWidth: 1.6,
  glow: 10,
  alpha: 1,
  occlusion: 0,
};
const segmentStart = { x: 0, y: 0 };
const segmentEnd = { x: 0, y: 0 };
const ember = { x: 0, y: 0 };
const frontierSegments = new Set<string>();

type FurnaceSceneRandom = () => number;

/** How far Town Square and the light of its fire's own deck reach from the middle. */
function townReach(radius: number, level: number): number {
  return radius * (DECK_SHARE * 1.3 + ARM.width * ARM.length * dockArms(level).modules);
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
    const footprint = town ? townReach(furnace.radius, level) : furnace.radius * 1.4;
    if (!frame.isVisible(furnace.position.x, furnace.position.y, footprint)) {
      continue;
    }
    const { x, y } = furnace.position;
    if (town) {
      emitTownSquare(frame, x, y, furnace.radius, level);
    }
    const place = town
      ? {
          shade: furnace.radius * DECK_SHARE * FOOTING.deck,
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
  pushFloorLight(frame, x, y, {
    shade: { radius: place.shade, depth: FOOTING.dark },
    color: HEARTH_LIGHT,
    reach:
      (FLOOR_LIGHT.hearth.reach + radius * FLOOR_LIGHT.hearth.reachPerRadius) *
      place.reach *
      (1 + PAYOUT_FLARE.reach * flare),
    intensity:
      FLOOR_LIGHT.hearth.intensity * place.spill * flicker * (1 + PAYOUT_FLARE.intensity * flare),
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

/** How many arms Town Square has at `level`, and how many modules long each is. */
function dockArms(level: number): { arms: number; modules: number } {
  return {
    arms: Math.min(12, 2 + level * 2),
    modules: 1 + Math.min(2, Math.floor(Math.max(0, level) / 3)),
  };
}

/** Whether Town Square's deck or one of its arms lies over the floor at a point. */
export function underTownSquare(x: number, y: number): boolean {
  const { position, radius } = TOWN_HEARTH;
  const dx = x - position.x;
  const dy = y - position.y;
  const out = Math.hypot(dx, dy);
  const deck = radius * DECK_SHARE * Math.cos(Math.PI / 8);
  if (out < deck) {
    return true;
  }
  const { arms, modules } = dockArms(getSettlement().level);
  if (out > deck + radius * ARM.width * ARM.length * modules) {
    return false;
  }
  const between = (Math.PI * 2) / arms;
  const off = Math.atan2(dy, dx);
  return Math.abs(Math.sin(off - Math.round(off / between) * between)) * out < radius * ARM.half;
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
  const deck = radius * DECK_SHARE;
  pushMesh(frame, atlas['town-deck'], x, y, deck, Math.PI / 8, { ...DECK_LOOK, lift: 0.13 });
  frame.cast.x = x;
  frame.cast.y = y;
  frame.cast.radius = deck;
  frame.cast.ground = sampleHeight(getTerrainField(), x, y);
  const { arms, modules } = dockArms(level);
  const width = radius * ARM.width;
  const length = width * ARM.length;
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

function hearthRadiusAt(point: Position): number {
  if (point.x === TOWN_HEARTH.position.x && point.y === TOWN_HEARTH.position.y) {
    return TOWN_HEARTH.radius;
  }
  for (const lot of CIVIC_LOTS) {
    if (lot.position.x === point.x && lot.position.y === point.y) {
      return lot.radius;
    }
  }
  return 0;
}

/**
 * Write the part of segment a→b outside both end hearths into `segmentStart`/`segmentEnd`.
 * Returns false when nothing of it is left, so a pipe meets each rim and never crosses a hearth.
 */
function trimToRims(a: Position, b: Position, trimA: number, trimB: number): boolean {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length <= trimA + trimB) {
    return false;
  }
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  segmentStart.x = a.x + ux * trimA;
  segmentStart.y = a.y + uy * trimA;
  segmentEnd.x = b.x - ux * trimB;
  segmentEnd.y = b.y - uy * trimB;
  return true;
}

function segmentNear(center: Position, a: Position, b: Position, reach: number): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lengthSquared = abx * abx + aby * aby;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((center.x - a.x) * abx + (center.y - a.y) * aby) / lengthSquared));
  const dx = center.x - (a.x + abx * t);
  const dy = center.y - (a.y + aby * t);
  return dx * dx + dy * dy <= reach * reach;
}

/** One lit conduit run: a glowing orange pipe with a hot core and embers riding it. */
function emitConduit(
  frame: SceneFrame,
  points: readonly Position[],
  nowMs: number,
  center: Position,
  reach: number
): void {
  const last = points.length - 1;
  let travelled = 0;
  for (let i = 1; i <= last; i++) {
    const a = points[i - 1] as Position;
    const b = points[i] as Position;
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    const startTravel = travelled;
    travelled += span;
    if (!segmentNear(center, a, b, reach)) {
      continue;
    }
    const trimA = i === 1 ? hearthRadiusAt(a) : 0;
    const trimB = i === last ? hearthRadiusAt(b) : 0;
    if (!trimToRims(a, b, trimA, trimB)) {
      continue;
    }
    pushLine(
      frame,
      'floor',
      segmentStart.x,
      segmentStart.y,
      segmentEnd.x,
      segmentEnd.y,
      conduitGlow
    );
    pushLine(
      frame,
      'floor',
      segmentStart.x,
      segmentStart.y,
      segmentEnd.x,
      segmentEnd.y,
      conduitCore
    );
    // Embers march from the furnace toward Town Square along the whole run.
    const phase = ((nowMs / 1000) * EMBER_SPACING * EMBER_SPEED) % EMBER_SPACING;
    const first = Math.ceil((startTravel + trimA - phase) / EMBER_SPACING);
    for (let k = first; k * EMBER_SPACING + phase <= travelled - trimB; k++) {
      const along = k * EMBER_SPACING + phase - startTravel;
      const t = span > 0 ? along / span : 0;
      ember.x = a.x + (b.x - a.x) * t;
      ember.y = a.y + (b.y - a.y) * t;
      if (!frame.isVisible(ember.x, ember.y, 4)) {
        continue;
      }
      emberLook.color = k % 2 === 0 ? EMBER_A : EMBER_B;
      pushLine(frame, 'floor', ember.x, ember.y, ember.x, ember.y, emberLook);
    }
  }
}

/** Lit furnaces' pipelines back to Town Square, plus any delivery light racing along one. */
function emitConduits(frame: SceneFrame, center: Position, reach: number, nowMs: number): void {
  for (const lot of CIVIC_LOTS) {
    if (!worldFurnaces.isLit(lot.id)) {
      continue;
    }
    const hop = pipeHopToParent(lot.id);
    if (hop.length >= 2) {
      emitConduit(frame, hop, nowMs, center, reach);
    }
  }
  // Frontier routes span tens of thousands of units and share their trunk: only
  // segments near the view emit, each shared segment once.
  frontierSegments.clear();
  for (const site of worldFurnaces.frontierHearths()) {
    const route = pipeToTownSquare(site.id);
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1] as Position;
      const b = route[i] as Position;
      if (!segmentNear(center, a, b, reach)) {
        continue;
      }
      const key =
        a.x < b.x || (a.x === b.x && a.y < b.y)
          ? `${a.x},${a.y}:${b.x},${b.y}`
          : `${b.x},${b.y}:${a.x},${a.y}`;
      if (frontierSegments.has(key)) {
        continue;
      }
      frontierSegments.add(key);
      const trimA = i === 1 ? site.radius : hearthRadiusAt(a);
      const trimB = hearthRadiusAt(b);
      if (
        !clipToReach(a, b, center, reach) ||
        !trimToRims(segmentStart, segmentEnd, trimA, trimB)
      ) {
        continue;
      }
      pushLine(
        frame,
        'floor',
        segmentStart.x,
        segmentStart.y,
        segmentEnd.x,
        segmentEnd.y,
        conduitGlow
      );
      pushLine(
        frame,
        'floor',
        segmentStart.x,
        segmentStart.y,
        segmentEnd.x,
        segmentEnd.y,
        conduitCore
      );
    }
  }
  // A delivery lights its whole run back to Town Square; like the standing
  // trail it stops at every hearth rim it passes, and its head hides inside one.
  for (const pulse of activeFurnacePipePulses(nowMs)) {
    const lit = furnacePipeFrame(pulse, nowMs);
    if (!lit) {
      continue;
    }
    pulseLook.alpha = lit.alpha;
    for (let i = 1; i < pulse.points.length; i++) {
      const a = pulse.points[i - 1] as Position;
      const b = pulse.points[i] as Position;
      if (
        segmentNear(center, a, b, reach) &&
        trimToRims(a, b, hearthRadiusAt(a), hearthRadiusAt(b))
      ) {
        pushLine(
          frame,
          'floor',
          segmentStart.x,
          segmentStart.y,
          segmentEnd.x,
          segmentEnd.y,
          pulseLook
        );
      }
    }
    if (frame.isVisible(lit.head.x, lit.head.y, 8) && !insideHearth(lit.head, pulse.points)) {
      pulseLook.halfWidth = 5;
      pushLine(frame, 'floor', lit.head.x, lit.head.y, lit.head.x, lit.head.y, pulseLook);
      pulseLook.halfWidth = 1.6;
    }
  }
}

function insideHearth(point: Position, run: readonly Position[]): boolean {
  for (const stop of run) {
    const radius = hearthRadiusAt(stop);
    if (radius > 0 && Math.hypot(point.x - stop.x, point.y - stop.y) < radius) {
      return true;
    }
  }
  return false;
}

/** Clip an axis-aligned frontier segment to the square of half-size `reach` around `center`. */
function clipToReach(a: Position, b: Position, center: Position, reach: number): boolean {
  const clampX = (value: number) => Math.max(center.x - reach, Math.min(center.x + reach, value));
  const clampY = (value: number) => Math.max(center.y - reach, Math.min(center.y + reach, value));
  segmentStart.x = clampX(a.x);
  segmentStart.y = clampY(a.y);
  segmentEnd.x = clampX(b.x);
  segmentEnd.y = clampY(b.y);
  return segmentStart.x !== segmentEnd.x || segmentStart.y !== segmentEnd.y;
}
