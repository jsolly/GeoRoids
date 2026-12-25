/**
 * Rocks into the draw list: one rock in its mineral's cut and surface, with the
 * core light, lift, damage, lost chunks and hit pose both the live scene and
 * the Wiki media draw it with.
 */

import type { AsteroidMaterial } from '../../../shared-types';
import { rollTurn, type Turn, turnAbout, turnBoth, turned, type Vec3 } from './rockBodies';
import { rockForms, rockWearStage, sampleRock } from './rockForms';
import { ROCK_LIGHT, rockFailing, rockMineralId, rockSurface } from './rockMinerals';
import type { RockPose } from './rockPulses';
import { rockFault } from './rockRifts';
import { pushLine, pushRock, type SceneFrame } from './sceneFrame';
import { SHADING } from './shading';

/** Rocks float this high over the floor (in units of their radius), growing with size. */
const ROCK_LIFT = { min: 0.17, range: 0.12, fullRadius: 84 } as const;
/**
 * A flying piece that still hurts: it burns along its rim for as long as it flies, between these
 * heats, inside a heavy black outline this share of its radius wide. Debris that only looks like
 * one has neither.
 */
const ROCK_THREAT = { heat: [0.42, 0.7], beats: 3, outline: 0.14 } as const;

interface MineralRock {
  x: number;
  y: number;
  size: number;
  /** How far the server has turned it: it rolls that far about its own leaning axis. */
  angle: number;
  seed: number;
  /** A mirror rock's outline: the polygon bolts bounce off (others are cut from their seed). */
  mirror?: readonly number[];
  material: AsteroidMaterial | undefined;
  /** 0..1 lost health. */
  damage: number;
  surge: boolean;
  /** Real-time clock: a crystal's core breathes with it. */
  nowMs: number;
  /** Hit flash and wobble; omitted for a rock at rest. */
  pose?: RockPose;
  /** 0..1 white heat: held before it shatters, or a fragment just born. */
  heat?: number;
  /** A piece of a broken rock that hurts what it meets. */
  threat?: boolean;
  /** Body direction of the first blow, where damage fissures open (omitted: a seeded fault). */
  struck?: Readonly<Vec3>;
  alpha?: number;
  /** Reduced motion: a failing rock does not tremble. */
  still?: boolean;
}

type RockShape = Pick<MineralRock, 'seed' | 'material' | 'damage' | 'mirror' | 'struck'>;

/** The row of the form a rock is drawn with: its cut, less the chunks damage has knocked out. */
export function mineralRockForm(rock: RockShape): number {
  return rock.mirror
    ? rockForms.mirror(rock.seed, rock.mirror)
    : rockForms.rock(
        rock.seed,
        rockMineralId(rock.material),
        rockWearStage(rock.damage),
        rockFault(rock.seed, rock.struck)
      );
}

/** The light beating in a rock about to go, as heat; none in any other. */
function rockFailHeat(damage: number, nowMs: number, seed: number): number {
  const failing = rockFailing(damage);
  if (failing === 0) {
    return 0;
  }
  const beat = 0.5 + 0.5 * Math.sin((nowMs / 1000) * ROCK_LIGHT.failBeats * Math.PI * 2 + seed);
  const [low, high] = ROCK_LIGHT.failHeat;
  return failing * (low + (high - low) * beat ** 1.6);
}

function threatHeat(nowMs: number, seed: number): number {
  const beat = 0.5 + 0.5 * Math.sin((nowMs / 1000) * ROCK_THREAT.beats * Math.PI * 2 + seed);
  return ROCK_THREAT.heat[0] + (ROCK_THREAT.heat[1] - ROCK_THREAT.heat[0]) * beat;
}

/** Rocks from this radius on light the floor under them fully. */
const HALO_FULL_SIZE = 48;
const haloColor: [number, number, number] = [0, 0, 0];

/** Add one rock in its mineral's look. */
export function emitMineralRock(frame: SceneFrame, rock: MineralRock): void {
  const mineral = rockMineralId(rock.material);
  const surface = rockSurface(mineral);
  const breath = (rock.nowMs / 1000) * ((Math.PI * 2) / ROCK_LIGHT.pulsePeriod) + rock.seed;
  // A crystal's core breathes; damage lets more of its light out.
  const core =
    surface.core *
    (1 - surface.pulse + surface.pulse * (0.5 + 0.5 * Math.sin(breath))) *
    (1 + rock.damage * 0.8);
  const pose = rock.pose;
  const flash = pose?.flash ?? 0;
  // The halo breathes with the core it shines from, and a hit adds a burst of light.
  const breathing = surface.core > 0 ? core / surface.core : 1;
  // A small rock keeps its floor dark, or its own light swallows its outline.
  const share = 0.4 + 0.6 * Math.min(1, rock.size / HALO_FULL_SIZE);
  const halo = surface.halo * breathing * share + flash * ROCK_LIGHT.flashHalo;
  if (halo > 0.01) {
    // The halo is light on the floor under the rock, never part of its body: it is drawn
    // beneath the facets and fades well below solid, so the drawn extent stays the hit size.
    const grey = Math.min(surface.identity[0], surface.identity[1], surface.identity[2]) * 0.6;
    const hot = flash / Math.max(halo, 1e-6);
    for (let c = 0; c < 3; c++) {
      const own = (surface.identity[c] as number) - grey;
      haloColor[c] = own + ((SHADING.flashColor[c] as number) - own) * hot * 0.5;
    }
    pushLine(frame, 'floor', rock.x, rock.y, rock.x, rock.y, {
      color: haloColor,
      halfWidth: 0,
      glow: rock.size * ROCK_LIGHT.haloReach,
      alpha: halo * (rock.alpha ?? 1),
      occlusion: 0,
    });
  }
  const heat = Math.max(
    rock.heat ?? 0,
    rockFailHeat(rock.damage, rock.nowMs, rock.seed),
    rock.threat === true ? threatHeat(rock.nowMs, rock.seed) : 0
  );
  // A blow punches the body a few percent smaller, then it recoils: only ever inward. The
  // trembling of a rock about to go takes the room it needs the same way.
  const shake = rock.still === true ? 0 : rockFailing(rock.damage) * ROCK_LIGHT.failTremble;
  const shrunk =
    (1 - (pose?.punch ?? 0)) * (1 - shake) * (rock.threat === true ? 1 - ROCK_THREAT.outline : 1);
  const size = rock.size * shrunk;
  const form = mineralRockForm(rock);
  const scorch = pose?.scorch ?? 0;
  let turn = rollTurn(rock.seed, rock.angle, rock.mirror !== undefined);
  if (pose && pose.tip !== 0 && !rock.mirror) {
    // Tipped over the way the blow pushed: its near side goes down where it was struck.
    turn = turnBoth(turnAbout([-pose.pushY, pose.pushX, 0], pose.tip), turn);
    turn = turnBoth(turnAbout([0, 0, 1], pose.wrench), turn);
  }
  rockForms.face(form, turn, size);
  const hit =
    pose && (flash > 0 || scorch !== 0)
      ? surfacePoint(form, turn, pose.hit, scorch < 0 ? DENT_INSET : HIT_INSET)
      : null;
  const pressed = pose && pose.pin > 0.05 ? pose.pin * pressRoom(form, pose, shrunk) : 0;
  const beats = rock.nowMs * 0.001 * Math.PI * 2;
  const x =
    rock.x + rock.size * (shake * Math.sin(beats * 17 + rock.seed) - pressed * (pose?.pushX ?? 0));
  const y =
    rock.y +
    rock.size * (shake * Math.sin(beats * 23 + rock.seed * 2) * 0.7 - pressed * (pose?.pushY ?? 0));
  if (rock.threat === true) {
    // The outline is the piece's own shadow shape at its hit size, the lit piece a little inside
    // and over it.
    pushRock(frame, x, y, size / (1 - ROCK_THREAT.outline), turn, {
      form,
      mineral,
      seed: rock.seed,
      glow: 0,
      lift: 0,
      damage: 0,
      heat: -1,
      alpha: rock.alpha ?? 1,
    });
  }
  pushRock(frame, x, y, size, turn, {
    form,
    mineral,
    seed: rock.seed,
    glow: core + (rock.surge ? 0.35 : 0),
    // Bigger rocks float higher over the floor, so their shadow falls farther.
    lift: ROCK_LIFT.min + ROCK_LIFT.range * Math.min(1, rock.size / ROCK_LIFT.fullRadius),
    damage: rock.damage,
    flash: hit ? flash : 0,
    scorch: hit ? scorch : 0,
    ...(hit ? { hit } : {}),
    squash: pose?.squash ?? 0,
    heat,
    ...(rock.struck ? { struck: rock.struck } : {}),
    alpha: rock.alpha ?? 1,
  });
}

/** A blow lands this far inside the outline. */
const HIT_INSET = 0.05;
/** The dent of a knock lies this far in, where the eye sees into it. */
const DENT_INSET = 0.24;

/** Where body direction `way` comes out of the drawn rock, `inset` radii inside its outline, in view axes; null once it has rolled out of sight. */
function surfacePoint(
  form: number,
  turn: Readonly<Turn>,
  way: Readonly<Vec3>,
  inset: number
): Vec3 | null {
  const [x, y, z] = turned(turn, way[0], way[1], way[2]);
  const flat = Math.hypot(x, y);
  if (z < -0.5 || flat < 1e-3) {
    return null;
  }
  const reach = rockForms.reach(form, Math.atan2(y, x)) - inset;
  const at: [number, number] = [(x / flat) * reach, (y / flat) * reach];
  return [...at, sampleRock(rockForms.form(form), at[0], at[1]).height];
}

/** View angles either side of a contact the pressed body must still fit the hit circle at (radians). */
const PRESS_FAN = [-1.4, -1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05, 1.4] as const;

/** How far (radii) a body drawn `shrunk` can move toward what it met before its outline leaves the hit circle. */
function pressRoom(form: number, pose: Readonly<RockPose>, shrunk: number): number {
  const toward = Math.atan2(-pose.pushY, -pose.pushX);
  let room = 1;
  for (const aside of PRESS_FAN) {
    const reach = rockForms.reach(form, toward + aside) * shrunk;
    const across = reach * Math.sin(aside);
    // The body is pressed flatter along the blow as well.
    const along = reach * Math.cos(aside) * (1 - pose.squash);
    room = Math.min(room, Math.sqrt(1 - across * across) - along);
  }
  return Math.max(0, room);
}
