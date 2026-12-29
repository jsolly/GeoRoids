import { RESOURCES } from '../../../shared/economy';
import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import { CIVIC_LOTS, pipeHopToParent } from '../../../shared/furnaces';
import { activeScanners } from '../../../shared/surveyScan';
import type { AsteroidMaterial, Position } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { Ship } from '../../entities/ship/Ship';
import { fallingMeteors } from '../../network/meteorField';
import { getWorldExploration, worldFurnaces } from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { collisionCourse } from '../collisionCourse';
import { vividCallsign } from '../crewCallsigns';
import type { HudLayout } from './hudLayout';
import { HULL_FAILING, type HudMarker } from './hudModel';
import { drawLabel, type Glass, HUD_INK, paintPanel, RESCUE_INK } from './hudStyle';
import { crewArrowReach, drawGemMark, drawPilotMark } from './mapGlyphs';
import {
  drawRadarGrid,
  drawRadarHousing,
  drawRadarLegend,
  drawRadarSweep,
  radarTabReach,
} from './radarBezel';
import {
  drawPriorityMarks,
  type PlacedMark,
  type PriorityMark,
  placePriorityMarks,
} from './radarPriority';
import { RadarRange } from './radarRange';
import { type RadarBounds, RadarRocks } from './radarRocks';
import { asteroidMapInk } from './resourceMapMark';

/**
 * The radar answers three questions in order: where is my crew, where do I go and what will hurt
 * me (first tier, `radarPriority.ts`), each large and in a dark clearing of its own; then, far quieter,
 * where every rock is, with the ore the goal asks for in full color and the known deposits worth
 * flying to as gems (`radarRocks.ts`). Every mark means one thing: a rock the HUD is
 * calling wears the danger triangle instead of its dot. Wrecks, landmarks, loot and every other
 * furnace live on the universe map.
 */
const MARK = {
  desktop: { partner: 13, fallen: 8.5, own: 10, objective: 11, threat: 10 },
  phone: { partner: 12.2, fallen: 7.8, own: 9, objective: 9.6, threat: 9 },
} as const;
/** Dark, empty glass kept round every first-tier mark, so no rock is ever read as part of it. */
const CLEARING = { desktop: 4, phone: 3 } as const;
/** A crewmate this near, in world units, wears a ring in place of a clearing. */
const AT_YOUR_SIDE = 220;
/** A mark beyond the range stands this far inside the rim: a phone's dial is close to the screen's edge. */
const RIM_INSET = { desktop: 4, phone: 6 } as const;
const THREAT_CAP = { desktop: 3, phone: 2 } as const;
/** Spiders closer together than this on the dial are one red triangle, a size larger. */
const THREAT_MERGE_PX = 26;
/** A falling meteor just outside the dial already shows on the bezel. */
const METEOR_WARNING_REACH = 1.5;

const rocks = new RadarRocks();
const range = new RadarRange();
/** What the last painted dial showed, for the page's readout. */
const shown = { range: 0, rocks: 0, onScreen: 0 };

/** The dial as it was last painted: its printed range, the rocks marked, and those on screen. */
export function radarShown(): Readonly<typeof shown> {
  return shown;
}

/** Forget the field when a session ends. */
export function resetRadar(): void {
  rocks.reset();
  range.reset();
  Object.assign(shown, { range: 0, rocks: 0, onScreen: 0 });
}

interface Threat {
  /** The rocks this mark stands for. */
  rocks: string[];
  position: Position;
  distance: number;
  count: number;
  /** On course for this hull: it outranks anything that only sits near. */
  urgent: boolean;
}

function explored(position: Position): boolean {
  const cell = explorationCellAt(position);
  return cell !== null && isCellExplored(getWorldExploration(), cell);
}

/**
 * The dangers worth a mark: what is on course for the hull first, then the nearest live spiders
 * and uncleared nests on charted ground, and meteors falling on somebody else.
 */
function readThreats(center: Position, worldRadius: number, merge: number, cap: number): Threat[] {
  const found: Threat[] = [];
  const add = (position: Position, reach: number, urgent: boolean, rock?: string) => {
    const distance = Math.hypot(position.x - center.x, position.y - center.y);
    if (distance < reach) {
      found.push({
        rocks: rock === undefined ? [] : [rock],
        position,
        distance,
        count: 1,
        urgent,
      });
    }
  };
  const field = getSpiderField();
  for (const spider of field.spiders) {
    if (spider.health > 0 && explored(spider.position)) {
      add(spider.position, worldRadius, false);
    }
  }
  for (const nest of field.nests) {
    if (!nest.cleared && explored(nest.position)) {
      add(nest.position, worldRadius, false);
    }
  }
  for (const meteor of fallingMeteors()) {
    add(
      meteor.position,
      worldRadius * METEOR_WARNING_REACH,
      collisionCourse.threat(meteor.id) !== undefined
    );
  }
  for (const threat of collisionCourse.threats()) {
    if (threat.kind === 'rock' && threat.called) {
      add(threat.position, worldRadius, true, threat.id);
    }
  }
  found.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.distance - b.distance);
  const merged: Threat[] = [];
  for (const threat of found) {
    const near = merged.find(
      (other) =>
        Math.hypot(other.position.x - threat.position.x, other.position.y - threat.position.y) <
        merge
    );
    if (near !== undefined) {
      near.count += 1;
      near.rocks.push(...threat.rocks);
      near.urgent ||= threat.urgent;
    } else if (merged.length < cap) {
      merged.push(threat);
    }
  }
  return merged;
}

function priorityMarks(
  ship: Ship,
  markers: readonly HudMarker[],
  otherPlayers: readonly Player[],
  threats: readonly Threat[],
  laden: boolean,
  compact: boolean,
  worldRadius: number
): PriorityMark[] {
  const own = MARK[compact ? 'phone' : 'desktop'];
  const clearing = CLEARING[compact ? 'phone' : 'desktop'];
  const marks: PriorityMark[] = [];
  for (const marker of markers) {
    if (marker.kind === 'fallen-partner') {
      marks.push({
        kind: 'fallen',
        position: marker.position,
        size: own.fallen,
        // No clearing, so it stands nearer the place itself among the living.
        ground: own.fallen,
        ink: vividCallsign(marker.color),
        heading: 0,
        urgent: false,
        optional: false,
      });
      continue;
    }
    if (marker.kind !== 'partner' && marker.kind !== 'downed-partner') {
      continue;
    }
    const downed = marker.kind === 'downed-partner';
    const failing = !downed && marker.health < HULL_FAILING;
    const partner = otherPlayers.find((player) => player.id === marker.id);
    const beyond = marker.distance >= worldRadius;
    const open = marker.distance < AT_YOUR_SIDE;
    marks.push({
      kind: 'partner',
      position: marker.position,
      size: own.partner,
      ground: crewArrowReach(own.partner) + (open ? 0 : clearing),
      ink: downed ? RESCUE_INK : vividCallsign(marker.color),
      // In range the arrow flies the way they fly; on the bezel it points at them.
      heading:
        beyond || !partner
          ? Math.atan2(marker.position.y - ship.position.y, marker.position.x - ship.position.x)
          : -partner.ship.angle,
      urgent: downed || failing,
      open,
      downed,
      optional: false,
    });
  }
  const goal = worldFurnaces.nearest(ship.position);
  // A load's furnace stays marked right up to the intake; an empty ship over it needs no pointer.
  if (
    laden ||
    Math.hypot(goal.position.x - ship.position.x, goal.position.y - ship.position.y) > goal.radius
  ) {
    marks.push({
      kind: 'objective',
      position: goal.position,
      size: own.objective,
      ground: own.objective + clearing,
      ink: HUD_INK.furnace,
      heading: 0,
      urgent: laden,
      optional: false,
    });
  }
  for (const threat of threats) {
    const swell = threat.count > 1 ? 1.25 : 1;
    marks.push({
      kind: 'threat',
      position: threat.position,
      size: own.threat * swell,
      ground: own.threat * swell + clearing,
      ink: HUD_INK.danger,
      heading: 0,
      urgent: threat.urgent,
      rocks: threat.rocks,
      optional: true,
    });
  }
  return marks;
}

/** Lit furnaces' conduits to Town Square, as faint threads that lead home without a mark. */
function drawConduitThreads(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  center: Position,
  scale: number,
  worldRadius: number
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  for (const lot of CIVIC_LOTS) {
    if (!worldFurnaces.isLit(lot.id)) {
      continue;
    }
    const hop = pipeHopToParent(lot.id);
    if (hop.length < 2 || !polylineNear(hop, center, worldRadius)) {
      continue;
    }
    ctx.beginPath();
    for (const [index, point] of hop.entries()) {
      const x = cx + (point.x - center.x) * scale;
      const y = cy + (point.y - center.y) * scale;
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Whether any part of a polyline passes within `reach` of `center`. */
function polylineNear(points: readonly Position[], center: Position, reach: number): boolean {
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (!start || !end) {
      continue;
    }
    const abx = end.x - start.x;
    const aby = end.y - start.y;
    const lengthSquared = abx * abx + aby * aby;
    const along =
      lengthSquared === 0
        ? 0
        : ((center.x - start.x) * abx + (center.y - start.y) * aby) / lengthSquared;
    const t = Math.max(0, Math.min(1, along));
    if (Math.hypot(center.x - start.x - abx * t, center.y - start.y - aby * t) <= reach) {
      return true;
    }
  }
  return false;
}

/** A load on the cable: a dashed gold course from your arrow to the furnace it is bound for. */
function drawCourse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  own: number,
  goal: PlacedMark,
  now: number
): void {
  const length = Math.hypot(goal.x - cx, goal.y - cy);
  const cos = (goal.x - cx) / Math.max(1e-6, length);
  const sin = (goal.y - cy) / Math.max(1e-6, length);
  const from = own + 3;
  const to = length - goal.r - 2;
  if (to <= from) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = HUD_INK.furnace;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.setLineDash([4, 5]);
  ctx.lineDashOffset = -((now / 45) % 9);
  ctx.beginPath();
  ctx.moveTo(cx + cos * from, cy + sin * from);
  ctx.lineTo(cx + cos * to, cy + sin * to);
  ctx.stroke();
  ctx.restore();
}

/** While a Mineral Scan reads the radar, a small lit plate beside it keys the mineral colors. */
function drawMineralKey(ctx: CanvasRenderingContext2D, { mineralKey, compact }: HudLayout): void {
  const { x, y, height } = mineralKey;
  const row = (height - 10) / RESOURCES.length;
  ctx.save();
  paintPanel(ctx, mineralKey, { rim: HUD_INK.local, cut: 6 });
  for (const [index, material] of RESOURCES.entries()) {
    const cy = y + 5 + row * index + row / 2;
    drawGemMark(ctx, x + 12, cy, 5, material);
    drawLabel(ctx, material, x + 23, cy, compact ? 11 : 10, asteroidMapInk(material));
  }
  ctx.restore();
}

/** The scanners whose pulses this pilot's radar reads now, their own and the crew's. */
export function radarScanners(ship: Ship, others: readonly Player[]) {
  return activeScanners(
    ship,
    others.map((player) => player.ship)
  );
}

export function drawMiniMap(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  ship: Ship,
  roids: readonly Roid[],
  otherPlayers: readonly Player[],
  /** The points of interest the HUD is tracking: the radar shows the crew among them. */
  markers: readonly HudMarker[],
  /** Whether the pilot is hauling a load or carrying ore, so the furnace calls for it. */
  load: { towing: boolean; laden: boolean },
  /** The ore the crew's goal asks for next. */
  wanted: AsteroidMaterial | null,
  /** The stretch of the world on screen, and how far it shows from the ship in plain flight. */
  view: { bounds: RadarBounds; reach: number },
  /** The dangers passing behind the dial. */
  behind: Glass,
  /** Frame time in milliseconds. */
  now: number,
  /** The same for what only beats or turns, or null while the pilot has motion off. */
  beat: number | null
): void {
  const { x, y, size } = layout.miniMap;
  const { compact } = layout;
  const radius = size / 2;
  const cx = x + radius;
  const cy = y + radius;
  const center = ship.position;
  let farthest: number | null = null;
  for (const marker of markers) {
    if (marker.kind === 'partner' || marker.kind === 'downed-partner') {
      farthest = Math.max(farthest ?? 0, marker.distance);
    }
  }
  range.observe(farthest, view.reach, now);
  const worldRadius = range.radius(now);
  const scale = radius / worldRadius;
  const own = MARK[compact ? 'phone' : 'desktop'].own;
  const rim = radius - RIM_INSET[compact ? 'phone' : 'desktop'];
  const scanners = radarScanners(ship, otherPlayers);
  if (scanners.length > 0) {
    drawMineralKey(ctx, layout);
  }

  const threats = readThreats(
    center,
    worldRadius,
    THREAT_MERGE_PX / scale,
    THREAT_CAP[compact ? 'phone' : 'desktop']
  );
  const placed = placePriorityMarks(
    priorityMarks(
      ship,
      markers,
      otherPlayers,
      threats,
      load.towing || load.laden,
      compact,
      worldRadius
    ),
    { cx, cy, radius, rim, center, worldRadius, own, tabs: radarTabReach(radius, compact) }
  );
  const reserved = [...placed.filter((mark) => mark.open !== true), { x: cx, y: cy, r: own + 1 }];

  drawRadarHousing(ctx, cx, cy, radius, ship.color, behind);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  drawConduitThreads(ctx, cx, cy, center, scale, worldRadius);
  drawRadarGrid(ctx, cx, cy, radius);
  if (beat !== null) {
    drawRadarSweep(ctx, cx, cy, radius, ship.color, beat);
  }
  const counted = rocks.draw(
    ctx,
    roids,
    {
      center,
      worldRadius,
      scale,
      cx,
      cy,
      radius,
      compact,
      scanners,
      screen: view.bounds,
      called: new Set(placed.flatMap((mark) => mark.rocks ?? [])),
      wanted,
    },
    reserved,
    now
  );
  Object.assign(shown, counted, { range: range.figure() });
  const goal = placed.find((mark) => mark.kind === 'objective');
  if (load.towing && goal !== undefined) {
    drawCourse(ctx, cx, cy, own, goal, beat ?? 0);
  }
  ctx.restore();

  // The first tier paints last and unclipped, so a pinned mark sits whole on the bezel.
  drawRadarLegend(ctx, cx, cy, radius, range.figure(), 1 - range.turn(now));
  if (!ship.exploding) {
    drawPilotMark(ctx, cx, cy, own, -ship.angle, HUD_INK.local, true);
  }
  drawPriorityMarks(ctx, placed, beat ?? 0);
}
