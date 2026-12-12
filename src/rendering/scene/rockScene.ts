/**
 * Rocks into the draw list: one rock in its mineral's relief and surface, with
 * the core light, lift, damage, hit pose and facet detail both the live scene
 * and the Wiki media draw it with.
 */

import type { AsteroidMaterial } from '../../../shared-types';
import { ROCK_LIGHT, rockMineralId, rockShape, rockSurface } from './rockMinerals';
import type { RockPose } from './rockPulses';
import { pushRock, type SceneFrame } from './sceneFrame';

/** Rocks float this high over the floor (in units of their radius), growing with size. */
const ROCK_LIFT = { min: 0.17, range: 0.12, fullRadius: 84 } as const;
/**
 * Facet density. Rocks at least `radius` large raise twice as many facets from
 * their outline when their mineral is finely faceted, so size reads as mass; smaller rocks keep at most one outline
 * corner per `radiusPerVertex` of radius (and never fewer than `minVertices`),
 * so a pebble stays a few chunky facets instead of a mesh of slivers.
 */
const ROCK_DETAIL = { radius: 36, radiusPerVertex: 2.5, minVertices: 6 } as const;

interface MineralRock {
  x: number;
  y: number;
  size: number;
  angle: number;
  offsets: readonly number[];
  seed: number;
  material: AsteroidMaterial | undefined;
  /** 0..1 lost health. */
  damage: number;
  surge: boolean;
  /** Real-time clock: a crystal's core breathes with it. */
  nowMs: number;
  /** Hit flash and wobble; omitted for a rock at rest. */
  pose?: RockPose;
  alpha?: number;
}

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
  pushRock(frame, rock.x, rock.y, rock.size, rock.angle, rock.offsets, rock.seed, {
    mineral,
    identity: surface.identity,
    gloss: surface.gloss,
    albedo: surface.albedo,
    glow: core + (rock.surge ? 0.35 : 0),
    // Bigger rocks float higher over the floor, so their shadow falls farther.
    lift: ROCK_LIFT.min + ROCK_LIFT.range * Math.min(1, rock.size / ROCK_LIFT.fullRadius),
    damage: rock.damage,
    flash: pose?.flash ?? 0,
    hitX: pose?.hitX ?? 1,
    hitY: pose?.hitY ?? 0,
    squash: pose?.squash ?? 0,
    vertices: facetVertices(rock.size, rock.offsets.length, rockShape(mineral).fine),
    alpha: rock.alpha ?? 1,
  });
}

function facetVertices(size: number, own: number, fine: boolean): number {
  const wanted = fine && size >= ROCK_DETAIL.radius ? own * 2 : own;
  const room = Math.max(ROCK_DETAIL.minVertices, Math.round(size / ROCK_DETAIL.radiusPerVertex));
  return Math.min(wanted, room);
}
