/**
 * Nest guards in the scene: the lit body model at its hit radius, eight jointed
 * legs whose toes slide along the drawn isolines, and the infested contours
 * pulsing red inside each guard's influence disc. Every contour read goes
 * through one retained query per guard, so a still guard repeats no index work.
 */
import { SPIDER, spiderHash, spiderHitRadius, spiderScale } from '../../../shared/terrainSpider';
import type { Position, TerrainSpider } from '../../../shared-types';
import { clientPerformance } from '../../diagnostics/performanceMetrics';
import type { ContourLevel } from '../../physics/terrain/contours';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { getTerrainContours } from '../../physics/terrain/terrainSession';
import { createContourQuery } from '../contourSpatialIndex';
import { spiderFootContacts } from '../spiderFootContacts';
import { meshAtlas, SPIDER_MARKINGS } from './meshes';
import { type LineLook, pushLine, pushMesh, type SceneFrame } from './sceneFrame';
import { hexToRgb } from './shading';

/** Render-only variation; size comes from the shared hit-radius scale. */
function spiderLook(id: string) {
  const hash = spiderHash(id);
  return {
    scale: spiderScale(id),
    legSpan: 0.85 + ((hash >>> 19) % 36) / 100,
    marking: SPIDER_MARKINGS[(hash >>> 25) % SPIDER_MARKINGS.length] ?? 'plain',
  };
}

interface SpiderRenderState {
  health: number;
  flashUntil: number;
  infestationCandidates: ReturnType<typeof createContourQuery>;
  footCandidates: ReturnType<typeof createContourQuery>;
}

// One pair of retained contour queries per live spider; departed IDs are pruned
// every frame. Different guards must not replace each other's rectangle.
const renderStates = new Map<string, SpiderRenderState>();

const INFESTED = hexToRgb('#EC3A53');
const LEG_SHADOW = hexToRgb('#170D19');
const LEG_CALM = hexToRgb('#BD596A');
const LEG_HUNTING = hexToRgb('#FF6075');
const BODY_CALM = hexToRgb('#D04C66');
const infestedLook: LineLook = {
  color: INFESTED,
  halfWidth: 0.7,
  glow: 3,
  alpha: 0.7,
  occlusion: 0,
};
const legShadow: LineLook = {
  color: LEG_SHADOW,
  halfWidth: 2.5,
  glow: 0,
  alpha: 0.9,
  occlusion: 1,
};
const legInk: LineLook = { color: LEG_CALM, halfWidth: 0.8, glow: 2, alpha: 1, occlusion: 1 };
const clipped = { ax: 0, ay: 0, bx: 0, by: 0 };

function stateFor(spider: TerrainSpider): SpiderRenderState {
  let state = renderStates.get(spider.id);
  if (!state) {
    state = {
      health: spider.health,
      flashUntil: 0,
      infestationCandidates: createContourQuery(),
      footCandidates: createContourQuery(),
    };
    renderStates.set(spider.id, state);
  }
  return state;
}

/** Clip segment a→b to the disc around (cx, cy) into `clipped`; false when it misses. */
function clipToDisc(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  radius: number
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const a = dx * dx + dy * dy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;
  if (a === 0) {
    return false;
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant <= 0) {
    return false;
  }
  const root = Math.sqrt(discriminant);
  const t0 = Math.max(0, (-b - root) / (2 * a));
  const t1 = Math.min(1, (-b + root) / (2 * a));
  if (t1 <= t0) {
    return false;
  }
  clipped.ax = ax + dx * t0;
  clipped.ay = ay + dy * t0;
  clipped.bx = ax + dx * t1;
  clipped.by = ay + dy * t1;
  return true;
}

/** Longer than any contour segment and its glow, so one that crosses the screen edge still draws. */
const INFESTED_MARGIN = 80;

/** Guards whose isolines this frame already draws: where their discs overlap, a line is drawn once. */
const infestedBefore: Position[] = [];

/** Whether an earlier guard's disc already covers the middle of the clipped piece. */
function alreadyInfested(): boolean {
  const x = (clipped.ax + clipped.bx) / 2;
  const y = (clipped.ay + clipped.by) / 2;
  return infestedBefore.some(
    (guard) => Math.hypot(x - guard.x, y - guard.y) < SPIDER.INFLUENCE_RADIUS
  );
}

/** The isolines a nest guard has infested, clipped to its influence disc, pulse on the floor. */
function emitInfestedContours(
  frame: SceneFrame,
  spider: TerrainSpider,
  time: number,
  levels: readonly ContourLevel[],
  state: SpiderRenderState
): void {
  const { x, y } = spider.position;
  const radius = SPIDER.INFLUENCE_RADIUS;
  infestedLook.alpha = 0.7 + 0.15 * Math.sin(time * 3);
  for (let ordinal = 0; ordinal < levels.length; ordinal++) {
    const segments = state.infestationCandidates(levels, ordinal, {
      x,
      y,
      width: radius * 2,
      height: radius * 2,
      scale: 1,
      pad: 0,
    });
    for (const segment of segments) {
      if (
        frame.isVisible(segment.ax, segment.ay, INFESTED_MARGIN) &&
        clipToDisc(segment.ax, segment.ay, segment.bx, segment.by, x, y, radius) &&
        !alreadyInfested()
      ) {
        pushLine(frame, 'floor', clipped.ax, clipped.ay, clipped.bx, clipped.by, infestedLook);
      }
    }
  }
}

/**
 * A nest guard: its lit body model at its hit radius, and eight jointed legs whose
 * toes slide along the very isolines drawn as terrain while the knees flex above.
 */
function emitSpider(
  frame: SceneFrame,
  spider: TerrainSpider,
  time: number,
  levels: readonly ContourLevel[],
  state: SpiderRenderState
): void {
  const variant = spiderLook(spider.id);
  const radius = spiderHitRadius(spider.id);
  const shudder = Math.min(1, (spider.shudderFrames ?? 0) / 12);
  // The shudder shakes the drawn body only; the simulated pose never moves.
  const x = spider.position.x + Math.sin(time * 95) * 4 * shudder;
  const y = spider.position.y + Math.cos(time * 77) * 3 * shudder;
  const angle = spider.angle + Math.sin(time * 85) * 0.13 * shudder;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const unit = variant.scale;
  const hunting = spider.phase === 'hunting';
  const speed = hunting ? 24 : 12;
  const feet = spiderFootContacts(
    spider,
    levels,
    time,
    unit * variant.legSpan,
    state.footCandidates
  );
  legInk.color = hunting ? LEG_HUNTING : LEG_CALM;
  for (const side of [-1, 1]) {
    for (let leg = 0; leg < 4; leg++) {
      const foot = feet[(side === -1 ? 0 : 4) + leg];
      if (!foot) {
        continue;
      }
      const gait = Math.sin(time * speed + leg * Math.PI + side) * 5;
      const rootX = (0.35 - leg * 0.2) * radius;
      const rootY = side * 0.15 * radius;
      const dx = foot.x - x;
      const dy = foot.y - y;
      const footX = dx * cosine + dy * sine;
      const footY = -dx * sine + dy * cosine;
      const kneeX = (rootX + footX) / 2 + ((1.5 - leg) * 5 + gait) * unit;
      const kneeY = (rootY + footY) / 2 + side * (12 + Math.abs(gait)) * unit;
      const worldRootX = x + rootX * cosine - rootY * sine;
      const worldRootY = y + rootX * sine + rootY * cosine;
      const worldKneeX = x + kneeX * cosine - kneeY * sine;
      const worldKneeY = y + kneeX * sine + kneeY * cosine;
      for (const look of [legShadow, legInk]) {
        pushLine(frame, 'floor', worldRootX, worldRootY, worldKneeX, worldKneeY, look);
        pushLine(frame, 'floor', worldKneeX, worldKneeY, foot.x, foot.y, look);
      }
    }
  }
  const flashUntil = spider.health < state.health ? time + 0.18 : state.flashUntil;
  state.health = spider.health;
  state.flashUntil = flashUntil;
  pushMesh(frame, meshAtlas().entries[`spider-${variant.marking}`], x, y, radius, angle, {
    identity: hunting ? LEG_HUNTING : BODY_CALM,
    gloss: 0.6,
    albedo: 0.42,
    flash: time < flashUntil ? 1 : shudder * 0.6,
    lift: 0.2,
  });
}

/** Emit every nest guard near the view into the scene. */
export function emitTerrainSpiders(frame: SceneFrame): void {
  const field = getSpiderField();
  const view = frame.view;
  const time = performance.now() / 1000;
  const liveIds = new Set(field.spiders.map((spider) => spider.id));
  for (const id of renderStates.keys()) {
    if (!liveIds.has(id)) {
      renderStates.delete(id);
    }
  }
  const radius = Math.hypot(view.width, view.height) / (2 * view.zoom);
  const center = { x: view.centerX, y: view.centerY };
  const levels = getTerrainContours(center, radius + 32 / view.zoom);
  let visibleSpiders = 0;
  infestedBefore.length = 0;
  for (const spider of field.spiders) {
    if (spider.crawler) {
      continue;
    }
    if (
      Math.hypot(center.x - spider.position.x, center.y - spider.position.y) >=
      radius + SPIDER.INFLUENCE_RADIUS
    ) {
      continue;
    }
    visibleSpiders++;
    const state = stateFor(spider);
    emitInfestedContours(frame, spider, time, levels, state);
    infestedBefore.push(spider.position);
    emitSpider(frame, spider, time, levels, state);
  }
  clientPerformance.recordVisibleSpiders(visibleSpiders);
}
