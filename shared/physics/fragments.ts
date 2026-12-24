import type { AsteroidData, BreakDebris, RockFragment, Velocity } from '../../shared-types';
import { MATERIAL_OUTLINES } from '../asteroidMaterials';
import { containAsteroidPosition } from '../asteroidMotion';

/**
 * Tumbling fragments a break throws out. A rock at least `MIN_PARENT_SIZE`
 * across breaks into a ring of real bodies the server simulates: they carry the
 * parent's drift and spin, fly out on a radial burst, knock into rocks, ships
 * and each other, settle, and are gone after `LIFETIME_FRAMES`. Anything
 * smaller than a fragment (dust, sparks, chips) is the browser's own cosmetic
 * debris, drawn from the break event. Units follow the belt: px, px per tick
 * and rad per tick.
 */
export const FRAGMENT = {
  /** Breaks of smaller rocks throw only cosmetic debris. */
  MIN_PARENT_SIZE: 22,
  /** Two fragments, one more per this many px of radius past the minimum, up to `MAX_PER_BREAK`. */
  SIZE_STEP: 12,
  MAX_PER_BREAK: 5,
  /** A fragment's radius as a share of its parent's, before the per-piece variation. */
  SIZE_RATIO: 0.24,
  MIN_SIZE: 5,
  /** Fragments start on a ring this share of the parent's radius out from its centre. */
  SPAWN_RADIUS: 0.62,
  /** Outward speed the break adds to each fragment. */
  BURST_SPEED: 2,
  /** Spin the burst adds, signed per piece so the ring's added spin sums to zero. */
  TUMBLE: 0.05,
  /** Share of speed and of spin a fragment loses each tick: it settles instead of drifting on. */
  LINEAR_DRAG: 0.02,
  ANGULAR_DRAG: 0.015,
  /** A fragment lives this many frames: three seconds. */
  LIFETIME_FRAMES: 180,
  /** Over its last frames it shrinks to `FADE_FLOOR` of its size, so it never pops out whole. */
  FADE_FRAMES: 30,
  FADE_FLOOR: 0.3,
  /** Live fragments one 2,000 px sector may hold; a break past it throws fewer, or none. */
  SECTOR_CAP: 24,
  /** Live fragments the whole world may hold. */
  WORLD_CAP: 96,
} as const;

/** Whether a rock row is a transient break fragment rather than a deposit. */
export function isRockFragment(rock: { fragment?: RockFragment | undefined }): boolean {
  return rock.fragment !== undefined;
}

/**
 * Whether `rock` is there to be met on server tick `tick`: a fragment only from
 * the break that throws it until its time is up. Late poses and pages that fly
 * behind the server meet rocks as they stood ticks ago, and a fragment run back
 * past its break would sit inside its parent, on top of its siblings; a page
 * flies ahead of the server too, past the end of a fragment it still hears of.
 */
export function rockThereAt(rock: { fragment?: RockFragment | undefined }, tick: number): boolean {
  const { fragment } = rock;
  return (
    !fragment || (tick > fragment.expiresAt - FRAGMENT.LIFETIME_FRAMES && tick < fragment.expiresAt)
  );
}

/** How many fragments a break of a rock of radius `size` throws, before the caps. */
export function fragmentCount(size: number): number {
  if (size < FRAGMENT.MIN_PARENT_SIZE) {
    return 0;
  }
  return Math.min(
    FRAGMENT.MAX_PER_BREAK,
    2 + Math.floor((size - FRAGMENT.MIN_PARENT_SIZE) / FRAGMENT.SIZE_STEP)
  );
}

/** The parts of a broken rock its fragments inherit. */
type FragmentParent = Pick<
  AsteroidData,
  'position' | 'velocity' | 'angularVelocity' | 'rotation' | 'size' | 'jaggedness' | 'material'
>;

/**
 * Fragment `index` of `count` thrown by `parent`, as a rock row named `id`
 * that lives until `expiresAt`. The ring starts at the parent's own heading, so
 * the pieces come off its faces. Each piece keeps the velocity its point on the
 * spinning parent had (drift plus spin times lever arm) and the parent's spin,
 * then the burst pushes it straight out and turns it a little. The ring is even,
 * so over the whole ring the burst, the lever arms and the added spin cancel:
 * the pieces carry exactly the parent's drift and spin between them. No random
 * draw: the same break always throws the same pieces.
 */
export function fragmentRow(
  parent: FragmentParent,
  index: number,
  count: number,
  id: string,
  expiresAt: number
): AsteroidData {
  const step = (Math.PI * 2) / count;
  const around = (index + 0.5) * step;
  const angle = parent.rotation + around;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const lever = parent.size * FRAGMENT.SPAWN_RADIUS;
  const spin = parent.angularVelocity;
  const variation = 0.85 + (0.15 * ((index * 2) % 3)) / 2;
  const size = Math.max(FRAGMENT.MIN_SIZE, parent.size * FRAGMENT.SIZE_RATIO * variation);
  const material = parent.material ?? 'rubble';
  const outline = MATERIAL_OUTLINES[material];
  const offsets = outline.map((_, at) => outline[(at + index) % outline.length] ?? 1);
  return {
    id,
    position: containAsteroidPosition(
      parent.position.x + cos * lever,
      parent.position.y + sin * lever
    ),
    velocity: {
      x: parent.velocity.x - spin * lever * sin + cos * FRAGMENT.BURST_SPEED,
      y: parent.velocity.y + spin * lever * cos + sin * FRAGMENT.BURST_SPEED,
    },
    size,
    jaggedness: parent.jaggedness,
    rotation: angle,
    angularVelocity: spin + FRAGMENT.TUMBLE * Math.sin(around),
    health: 1,
    maxHealth: 1,
    vertices: offsets.length,
    offsets,
    material,
    ore: null,
    fragment: { expiresAt, size },
  };
}

/**
 * One tick of a fragment settling: it bleeds speed and spin. Both sides run it
 * after the belt step (`shared/physics/rockStep.ts`), so a predicted fragment
 * slows exactly as the server's does.
 */
export function settleFragment(body: { velocity: Velocity; angularVelocity: number }): void {
  body.velocity.x *= 1 - FRAGMENT.LINEAR_DRAG;
  body.velocity.y *= 1 - FRAGMENT.LINEAR_DRAG;
  body.angularVelocity *= 1 - FRAGMENT.ANGULAR_DRAG;
}

/** Undo one tick of `settleFragment`. */
export function unsettleFragment(body: { velocity: Velocity; angularVelocity: number }): void {
  body.velocity.x /= 1 - FRAGMENT.LINEAR_DRAG;
  body.velocity.y /= 1 - FRAGMENT.LINEAR_DRAG;
  body.angularVelocity /= 1 - FRAGMENT.ANGULAR_DRAG;
}

/** The radius a fragment has on server tick `frame`: whole until its last frames, then shrinking. */
export function fragmentSizeAt(fragment: RockFragment, frame: number): number {
  const remaining = fragment.expiresAt - frame;
  if (remaining >= FRAGMENT.FADE_FRAMES) {
    return fragment.size;
  }
  const left = Math.max(0, remaining) / FRAGMENT.FADE_FRAMES;
  return fragment.size * (FRAGMENT.FADE_FLOOR + (1 - FRAGMENT.FADE_FLOOR) * left);
}

/** What a broken rock tells every browser for its cosmetic debris. */
export function breakDebris(
  rock: Pick<AsteroidData, 'velocity' | 'angularVelocity' | 'size' | 'material'>
): BreakDebris {
  return {
    velocity: { x: rock.velocity.x, y: rock.velocity.y },
    spin: rock.angularVelocity,
    size: rock.size,
    ...(rock.material ? { material: rock.material } : {}),
  };
}
