import { WIRE_PALETTE } from '../../../shared/constants/gameplay';
import { oreResource, RESOURCES } from '../../../shared/economy';
import { EXPLORATION_GRID, explorationCellAt, isCellExplored } from '../../../shared/exploration';
import { CIVIC_LOTS, pipeHopToParent } from '../../../shared/furnaces';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { RICOCHET_COURT } from '../../../shared/ricochetCourt';
import { SURVEY_PROBE } from '../../../shared/surveyProbe';
import { activeScanners, scannedMaterial } from '../../../shared/surveyScan';
import { WORLD } from '../../../shared/world';
import type { ExplorationTile, LootData, LootKind, Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import type { Ship } from '../../entities/ship/Ship';
import { getWorldCampaign } from '../../network/worldCampaign';
import {
  getWorldExploration,
  getWorldMapAssets,
  worldFurnaces,
} from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { hexToRgba } from '../../utils/colorUtils';
import { logger } from '../../utils/Logger';
import { crewCallsigns } from '../crewCallsigns';
import { drawRemainsMark, isRemains } from '../remainsRenderer';
import { drawCourtMapMark } from '../ricochetCourtRenderer';
import {
  drawFoundationMapMark,
  drawFurnaceMapMark,
  MINIMAP_FURNACE_MARK_SIZE,
} from './furnaceMapMark';
import type { HudLayout } from './hudLayout';
import { drawLabel, HUD_INK, paintPanel } from './hudStyle';
import { drawRadarGrid, drawRadarHousing, drawRadarLegend, drawRadarSweep } from './radarBezel';
import {
  addResourceMapPath,
  asteroidMapInk,
  drawResourceMapMark,
  drawSurgeMapRing,
} from './resourceMapMark';

const LOOT_MARK_KINDS = [
  'shard',
  'tap',
  'silk',
  'resource_tap',
  'boost_coupling',
  'survey_probe',
] satisfies readonly LootKind[];

// These marks stay visible at the radar's world scale without borrowing the
// much larger playfield silhouettes.
const MINIMAP_ROID_SIZE = 2.5;
const MINIMAP_LOOT_SIZE = 4;
const MINIMAP_ORBITER_SIZE = 4;
/** A rock with no surveyed material, from the art canon. */
const UNSURVEYED_ROCK_INK = '#94A3B8';

interface MiniMapGeometry {
  readonly center: Position;
  readonly radius: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly exploration: readonly ExplorationTile[];
  readonly projection: { x: number; y: number };
}

function projectPosition(geometry: MiniMapGeometry, position: { x: number; y: number }): boolean {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return false;
  }
  return (
    projectLocalToMiniMapInto(
      geometry.projection,
      geometry.center,
      geometry.radius,
      geometry.x,
      geometry.y,
      geometry.size,
      position.x,
      position.y
    ) !== null
  );
}

function projectLocalToMiniMapInto(
  out: { x: number; y: number },
  center: Position,
  radius: number,
  miniMapX: number,
  miniMapY: number,
  miniMapSize: number,
  worldX: number,
  worldY: number,
  tolerance = 10
): { x: number; y: number } | null {
  const normalizedX = (worldX - center.x) / radius;
  const normalizedY = (worldY - center.y) / radius;
  const x = miniMapX + miniMapSize / 2 + normalizedX * (miniMapSize / 2);
  const y = miniMapY + miniMapSize / 2 + normalizedY * (miniMapSize / 2);

  if (
    x < miniMapX - tolerance ||
    x > miniMapX + miniMapSize + tolerance ||
    y < miniMapY - tolerance ||
    y > miniMapY + miniMapSize + tolerance
  ) {
    return null;
  }
  out.x = x;
  out.y = y;
  return out;
}

function isExploredPosition(
  geometry: MiniMapGeometry,
  position: { x: number; y: number }
): boolean {
  const cell = explorationCellAt(position);
  return cell !== null && isCellExplored(geometry.exploration, cell);
}

const EXPLORED_RADAR_ALPHA = 0.18;

function hexChannels(hex: string): [number, number, number] {
  const raw = hex.startsWith('#') ? hex.slice(1) : hex;
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

/** One solid color. Translucent tiles double-paint their overlap and read as a grid. */
function solidRadarChannels(tint: string, alpha: number): [number, number, number] {
  const [backR, backG, backB] = hexChannels(PALETTE.BG);
  const [tintR, tintG, tintB] = hexChannels(tint);
  const mix = (back: number, front: number) => Math.round(back + (front - back) * alpha);
  return [mix(backR, tintR), mix(backG, tintG), mix(backB, tintB)];
}

/** Cells of margin the fog raster keeps around the radar so ordinary flight reuses it. */
const FOG_MARGIN_CELLS = 6;

/**
 * The radar's exploration fog as a raster of one pixel per exploration cell,
 * rebuilt only when the ship leaves its margin or the explored set changes.
 * Each frame draws it with one smoothed image draw, so the charted area reads as
 * a soft-edged region rather than a staircase of cells, without one fill per cell.
 */
class RadarFogRaster {
  private canvas: HTMLCanvasElement | null = null;
  private exploration: readonly ExplorationTile[] | null = null;
  private col0 = 0;
  private row0 = 0;
  private span = 0;

  draw(ctx: CanvasRenderingContext2D, geometry: MiniMapGeometry): void {
    const { cellSize } = EXPLORATION_GRID;
    const half = WORLD.radius;
    const minCol = Math.floor((geometry.center.x - geometry.radius + half) / cellSize);
    const maxCol = Math.floor((geometry.center.x + geometry.radius + half) / cellSize);
    const minRow = Math.floor((geometry.center.y - geometry.radius + half) / cellSize);
    const maxRow = Math.floor((geometry.center.y + geometry.radius + half) / cellSize);
    const span = Math.ceil((2 * geometry.radius) / cellSize) + 2 + 2 * FOG_MARGIN_CELLS;
    if (
      !this.canvas ||
      this.exploration !== geometry.exploration ||
      this.span !== span ||
      minCol < this.col0 ||
      minRow < this.row0 ||
      maxCol >= this.col0 + span ||
      maxRow >= this.row0 + span
    ) {
      this.rebuild(
        minCol - FOG_MARGIN_CELLS,
        minRow - FOG_MARGIN_CELLS,
        span,
        geometry.exploration
      );
    }
    const canvas = this.canvas;
    if (!canvas) {
      return;
    }
    const scale = geometry.size / (geometry.radius * 2);
    const x =
      geometry.x + geometry.size / 2 + (this.col0 * cellSize - half - geometry.center.x) * scale;
    const y =
      geometry.y + geometry.size / 2 + (this.row0 * cellSize - half - geometry.center.y) * scale;
    const extent = span * cellSize * scale;
    ctx.save();
    try {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, 0, 0, span, span, x, y, extent, extent);
    } finally {
      ctx.restore();
    }
  }

  private rebuild(
    col0: number,
    row0: number,
    span: number,
    exploration: readonly ExplorationTile[]
  ): void {
    const { cells } = EXPLORATION_GRID;
    const canvas = this.canvas ?? document.createElement('canvas');
    if (canvas.width !== span || canvas.height !== span) {
      canvas.width = span;
      canvas.height = span;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('The radar fog raster needs a 2D canvas context.');
    }
    const image = ctx.createImageData(span, span);
    const data = image.data;
    const explored = solidRadarChannels(WIRE_PALETTE.REMOTE, EXPLORED_RADAR_ALPHA);
    const fog = hexChannels(PALETTE.BG);
    for (let row = 0; row < span; row++) {
      const gridRow = row0 + row;
      for (let col = 0; col < span; col++) {
        const gridCol = col0 + col;
        // Cells beyond the world edge stay transparent, as they were never painted.
        if (gridRow < 0 || gridCol < 0 || gridRow >= cells || gridCol >= cells) {
          continue;
        }
        const ink = isCellExplored(exploration, gridRow * cells + gridCol) ? explored : fog;
        const o = (row * span + col) * 4;
        data[o] = ink[0];
        data[o + 1] = ink[1];
        data[o + 2] = ink[2];
        data[o + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    this.canvas = canvas;
    this.exploration = exploration;
    this.col0 = col0;
    this.row0 = row0;
    this.span = span;
  }
}

const radarFog = new RadarFogRaster();

/** Draw the shared exploration mask behind known world marks. */
function drawExplorationFog(ctx: CanvasRenderingContext2D, geometry: MiniMapGeometry): void {
  radarFog.draw(ctx, geometry);
}

/**
 * A pilot on the radar: a filled arrow in their callsign color, pointing where they fly, with a
 * dark outline so it stays readable over rock marks and the fog. Yours is larger and teal.
 */
function drawPilotArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  /** Canvas bearing: 0 = east, y down. */
  bearing: number,
  ink: string
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  chevronPath(ctx, x, y, size, bearing);
  ctx.strokeStyle = 'rgba(0, 0, 10, 0.85)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.fill();
  ctx.restore();
}

function chevronPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  bearing: number
): void {
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  const at = (fx: number, fy: number) =>
    ctx.lineTo(x + fx * cos * size - fy * sin * size, y + fx * sin * size + fy * cos * size);
  ctx.beginPath();
  ctx.moveTo(x + cos * size, y + sin * size);
  at(-0.75, 0.8);
  at(-0.3, 0);
  at(-0.75, -0.8);
  ctx.closePath();
}

/** A partner beyond the radar's range rides its rim, pointing out toward them. */
function drawPilotEdgeMark(
  ctx: CanvasRenderingContext2D,
  geometry: MiniMapGeometry,
  position: Position,
  color: string
): void {
  const dx = position.x - geometry.center.x;
  const dy = position.y - geometry.center.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) {
    return;
  }
  const bearing = Math.atan2(dy, dx);
  const radius = Math.max(8, geometry.size / 2 - 8);
  const x = geometry.x + geometry.size / 2 + Math.cos(bearing) * radius;
  const y = geometry.y + geometry.size / 2 + Math.sin(bearing) * radius;
  drawPilotArrow(ctx, x, y, RADAR_PARTNER_SIZE, bearing, color);
}

/** Radar arrows: partners and the local pilot, in radar pixels. */
const RADAR_PARTNER_SIZE = 6;
const RADAR_LOCAL_SIZE = 7.5;

function canDrawAsteroidOnMiniMap(roid: Roid): boolean {
  return (
    isAsteroidLit(roid) &&
    Number.isFinite(roid.position.x) &&
    Number.isFinite(roid.position.y) &&
    Number.isFinite(roid.r) &&
    roid.r > 0 &&
    Number.isFinite(roid.health) &&
    roid.health > 0
  );
}

function drawAsteroidMarks(
  ctx: CanvasRenderingContext2D,
  roids: readonly Roid[],
  geometry: MiniMapGeometry,
  scanners: ReturnType<typeof activeScanners>
): void {
  if (roids.length === 0) {
    return;
  }

  const { projection } = geometry;
  // Unsurveyed rocks are soft filled dots in the plain-rock grey, sized by the rock, so the belt
  // reads as a field of bodies; ore color stays a survey or scan reveal (art canon).
  const pxPerUnit = geometry.size / (geometry.radius * 2);
  ctx.save();
  ctx.beginPath();
  ctx.fillStyle = hexToRgba(UNSURVEYED_ROCK_INK, 0.7);
  for (const roid of roids) {
    if (
      canDrawAsteroidOnMiniMap(roid) &&
      !(roid.surveyedBy && roid.surveyedBy.length > 0 && roid.material !== undefined) &&
      !scanners.some((scanner) => scannedMaterial(scanner, roid) !== undefined) &&
      isExploredPosition(geometry, roid.position) &&
      projectPosition(geometry, roid.position)
    ) {
      const r = Math.max(1.4, Math.min(MINIMAP_ROID_SIZE + 1, roid.r * pxPerUnit));
      ctx.moveTo(projection.x + r, projection.y);
      ctx.arc(projection.x, projection.y, r, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  drawSurgeMarks(ctx, roids, geometry);
  const hasSurveyedDeposits = roids.some(
    (roid) => (Array.isArray(roid.surveyedBy) && roid.surveyedBy.length > 0) || Boolean(roid.probe)
  );
  if (scanners.length === 0 && !hasSurveyedDeposits) {
    ctx.restore();
    return;
  }
  for (const roid of roids) {
    if (
      !canDrawAsteroidOnMiniMap(roid) ||
      !isExploredPosition(geometry, roid.position) ||
      !projectPosition(geometry, roid.position)
    ) {
      continue;
    }
    const material =
      roid.surveyedBy && roid.surveyedBy.length > 0
        ? (oreResource(roid) ?? undefined)
        : scanners
            .map((scanner) => scannedMaterial(scanner, roid))
            .find((value) => value !== undefined);
    const x = projection.x,
      y = projection.y;
    if (material !== undefined) {
      // A revealed deposit glows in its mineral color under its mark, so ore pops off the radar.
      const ink = asteroidMapInk(material);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(ink, 0.22);
      ctx.fill();
      drawResourceMapMark(ctx, 'asteroid', x, y, 4.5, ink, material);
    }
    if (roid.probe && roid.probe.health > 0) {
      drawProbePulse(ctx, x, y, roid.probe.attachedAt);
    }
  }
  ctx.restore();
}

/** A surge rock wears a contour ring on the radar so a crew can gather around it. */
function drawSurgeMarks(
  ctx: CanvasRenderingContext2D,
  roids: readonly Roid[],
  geometry: MiniMapGeometry
): void {
  const { projection } = geometry;
  for (const roid of roids) {
    if (
      roid.surge !== true ||
      !canDrawAsteroidOnMiniMap(roid) ||
      !isExploredPosition(geometry, roid.position) ||
      !projectPosition(geometry, roid.position)
    ) {
      continue;
    }
    drawSurgeMapRing(ctx, projection.x, projection.y, MINIMAP_ROID_SIZE);
  }
}

function drawProbePulse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  attachedAt: number
): void {
  const phase =
    (Math.max(0, Date.now() - attachedAt) % SURVEY_PROBE.PULSE_MS) / SURVEY_PROBE.PULSE_MS;
  ctx.save();
  ctx.strokeStyle = PALETTE.LOCAL;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 1 - phase * 0.65;
  ctx.beginPath();
  ctx.arc(x, y, 5 + phase * 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawLootMarks(
  ctx: CanvasRenderingContext2D,
  loot: readonly LootData[],
  geometry: MiniMapGeometry
): void {
  if (loot.length === 0) {
    return;
  }

  const { projection } = geometry;
  for (const kind of LOOT_MARK_KINDS) {
    let painted = false;
    for (const drop of loot) {
      if (
        drop.kind !== kind ||
        !isExploredPosition(geometry, drop.position) ||
        !projectPosition(geometry, drop.position)
      ) {
        continue;
      }
      if (!painted) {
        ctx.save();
        ctx.strokeStyle = PALETTE.LOOT;
        ctx.lineWidth = 1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
      }
      addResourceMapPath(ctx, drop.kind, projection.x, projection.y, MINIMAP_LOOT_SIZE);
      painted = true;
    }
    if (painted) {
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawLoosePickupMarks(
  ctx: CanvasRenderingContext2D,
  pickups: readonly SatellitePickup[],
  geometry: MiniMapGeometry
): void {
  if (pickups.length === 0) {
    return;
  }

  const { projection } = geometry;
  let painted = false;
  for (const pickup of pickups) {
    if (
      pickup.state !== 'loose' ||
      !isExploredPosition(geometry, pickup.position) ||
      !projectPosition(geometry, pickup.position)
    ) {
      continue;
    }
    if (!painted) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(WIRE_PALETTE.SATELLITE, 0.95);
      ctx.lineWidth = 1;
      ctx.beginPath();
    }
    addResourceMapPath(ctx, 'satellite', projection.x, projection.y, MINIMAP_ORBITER_SIZE);
    painted = true;
  }
  if (painted) {
    ctx.stroke();
    ctx.restore();
  }
}

function drawOrbiterMarks(
  ctx: CanvasRenderingContext2D,
  pickups: readonly SatellitePickup[],
  geometry: MiniMapGeometry
): void {
  if (pickups.length === 0) {
    return;
  }

  const { projection } = geometry;
  let painted = false;
  for (const pickup of pickups) {
    if (
      pickup.state !== 'orbiting' ||
      !isExploredPosition(geometry, pickup.position) ||
      !projectPosition(geometry, pickup.position)
    ) {
      continue;
    }
    if (!painted) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(WIRE_PALETTE.SATELLITE, 0.95);
      ctx.lineWidth = 1;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
    }
    addResourceMapPath(ctx, 'satellite', projection.x, projection.y, MINIMAP_ORBITER_SIZE);
    ctx.moveTo(projection.x + 6, projection.y);
    ctx.ellipse(projection.x, projection.y, 6, 2, -0.5, 0, Math.PI * 2);
    painted = true;
  }
  if (painted) {
    ctx.stroke();
    ctx.restore();
  }
}

function drawTowMarkers(
  ctx: CanvasRenderingContext2D,
  geometry: MiniMapGeometry,
  localShip: Ship,
  otherShips: readonly Ship[],
  roids: readonly Roid[]
): void {
  const haulers = [localShip, ...otherShips].filter(
    (candidate) => candidate.kitId === 'hauler' && candidate.harpoonTargetId !== null
  );
  if (haulers.length === 0) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = PALETTE.LOOT;
  ctx.fillStyle = PALETTE.LASER_LOCAL;
  ctx.lineWidth = 1.25;
  for (const hauler of haulers) {
    const targetId = hauler.harpoonTargetId;
    if (targetId === null) {
      continue;
    }
    const target = roids.find((roid) => roid.id === targetId);
    const targetPosition = target?.position ?? hauler.harpoonLatchPos;
    if (!targetPosition) {
      continue;
    }
    if (!projectPosition(geometry, hauler.position)) {
      continue;
    }
    const haulerX = geometry.projection.x;
    const haulerY = geometry.projection.y;
    if (!projectPosition(geometry, targetPosition)) {
      continue;
    }
    const targetX = geometry.projection.x;
    const targetY = geometry.projection.y;

    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(haulerX, haulerY);
    ctx.lineTo(targetX, targetY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(targetX, targetY, 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(targetX, targetY, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

const MINIMAP_PIPE_SCREEN: Array<{ x: number; y: number }> = [];

function polylineHitsRadar(
  points: readonly { x: number; y: number }[],
  center: { x: number; y: number },
  radius: number
): boolean {
  const reach = radius * radius;
  for (const point of points) {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    if (dx * dx + dy * dy <= reach) {
      return true;
    }
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (!start || !end) {
      continue;
    }
    const abx = end.x - start.x;
    const aby = end.y - start.y;
    const lengthSquared = abx * abx + aby * aby;
    const t =
      lengthSquared === 0
        ? 0
        : Math.max(
            0,
            Math.min(1, ((center.x - start.x) * abx + (center.y - start.y) * aby) / lengthSquared)
          );
    const dx = center.x - (start.x + abx * t);
    const dy = center.y - (start.y + aby * t);
    if (dx * dx + dy * dy <= reach) {
      return true;
    }
  }
  return false;
}

/**
 * A lit furnace's conduit to Town Square on the radar: a calm orange line with gold embers
 * flowing toward the town, the same reading as the conduit in the world but quiet enough that it
 * never looks like a hazard trace.
 */
function strokeRadarConduit(
  ctx: CanvasRenderingContext2D,
  points: readonly { x: number; y: number }[],
  count: number,
  now: number
): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(253, 186, 116, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let index = 0; index < count; index++) {
    const point = points[index];
    if (!point) {
      continue;
    }
    if (index === 0) {
      ctx.moveTo(point.x, point.y);
    } else {
      ctx.lineTo(point.x, point.y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([2, 10]);
  ctx.lineDashOffset = -((now / 40) % 12);
  ctx.strokeStyle = 'rgba(253, 230, 138, 0.95)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

/** Conduits only after the furnace is lit, clipped to the radar disc. */
function drawLitFurnacePipes(ctx: CanvasRenderingContext2D, geometry: MiniMapGeometry): void {
  const now = performance.now();
  for (const lot of CIVIC_LOTS) {
    if (!worldFurnaces.isLit(lot.id)) {
      continue;
    }
    const hop = pipeHopToParent(lot.id);
    if (hop.length < 2 || !polylineHitsRadar(hop, geometry.center, geometry.radius)) {
      continue;
    }
    while (MINIMAP_PIPE_SCREEN.length < hop.length) {
      MINIMAP_PIPE_SCREEN.push({ x: 0, y: 0 });
    }
    for (let index = 0; index < hop.length; index += 1) {
      const world = hop[index];
      const screen = MINIMAP_PIPE_SCREEN[index];
      if (!world || !screen) {
        continue;
      }
      const normalizedX = (world.x - geometry.center.x) / geometry.radius;
      const normalizedY = (world.y - geometry.center.y) / geometry.radius;
      screen.x = geometry.x + geometry.size / 2 + normalizedX * (geometry.size / 2);
      screen.y = geometry.y + geometry.size / 2 + normalizedY * (geometry.size / 2);
    }
    strokeRadarConduit(ctx, MINIMAP_PIPE_SCREEN, hop.length, now);
  }
}

/** Furnace destinations become useful landmarks only after the crew reveals them. */
function drawFurnaceMarks(ctx: CanvasRenderingContext2D, geometry: MiniMapGeometry): void {
  const { projection } = geometry;
  ctx.save();
  drawLitFurnacePipes(ctx, geometry);
  ctx.lineWidth = 1;
  for (const furnace of worldFurnaces.nearby(geometry.center, geometry.radius)) {
    if (!isExploredPosition(geometry, furnace.position)) {
      continue;
    }
    const dx = furnace.position.x - geometry.center.x;
    const dy = furnace.position.y - geometry.center.y;
    const distance = Math.hypot(dx, dy);
    if (distance > geometry.radius) {
      continue;
    }
    if (!projectPosition(geometry, furnace.position)) {
      continue;
    }
    drawFurnaceMapMark(ctx, projection.x, projection.y, MINIMAP_FURNACE_MARK_SIZE);
  }
  for (const lot of CIVIC_LOTS) {
    if (worldFurnaces.isLit(lot.id)) {
      continue;
    }
    const dx = lot.position.x - geometry.center.x;
    const dy = lot.position.y - geometry.center.y;
    const lotDistance = Math.hypot(dx, dy);
    if (lotDistance > geometry.radius) {
      continue;
    }
    if (!projectPosition(geometry, lot.position)) {
      continue;
    }
    drawFoundationMapMark(ctx, projection.x, projection.y, MINIMAP_FURNACE_MARK_SIZE);
  }
  ctx.restore();
}

/** While a Mineral Scan reads the radar, a small lit plate beside it keys the mineral colors. */
function drawScanLegend(
  ctx: CanvasRenderingContext2D,
  radarX: number,
  radarY: number,
  radarSize: number,
  compact: boolean
): void {
  const row = compact ? 12 : 14;
  const width = compact ? 58 : 70;
  const height = RESOURCES.length * row + 10;
  const x = radarX >= width + 16 ? radarX - width - 14 : radarX + radarSize + 14;
  const y = radarY + radarSize / 2 - height / 2;
  ctx.save();
  paintPanel(ctx, { x, y, width, height }, { rim: HUD_INK.local, cut: 6, opacity: 0.8 });
  for (const [index, material] of RESOURCES.entries()) {
    const cy = y + 5 + row * index + row / 2;
    const ink = asteroidMapInk(material);
    drawResourceMapMark(ctx, 'asteroid', x + 11, cy, compact ? 3.5 : 4, ink, material);
    drawLabel(ctx, material, x + 20, cy, compact ? 7.5 : 8.5, ink);
  }
  ctx.restore();
}

/**
 * Threats in radar range, in the danger red: live spiders on charted ground as small dots, and
 * falling meteors as pulsing diamonds ringed in red wherever they are, so an event's danger shows
 * before it reaches the screen.
 */
function drawDangerMarks(ctx: CanvasRenderingContext2D, geometry: MiniMapGeometry, now: number) {
  ctx.save();
  ctx.fillStyle = HUD_INK.danger;
  ctx.strokeStyle = HUD_INK.danger;
  ctx.globalAlpha = 0.85;
  for (const spider of getSpiderField().spiders) {
    if (
      spider.health > 0 &&
      isExploredPosition(geometry, spider.position) &&
      projectPosition(geometry, spider.position)
    ) {
      ctx.beginPath();
      ctx.arc(geometry.projection.x, geometry.projection.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const pulse = 0.6 + 0.4 * Math.sin(now / 150) ** 2;
  ctx.lineWidth = 1;
  for (const meteor of getWorldCampaign()?.meteors ?? []) {
    if (!projectPosition(geometry, meteor.position)) {
      continue;
    }
    const { x, y } = geometry.projection;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(x, y - 3.4);
    ctx.lineTo(x + 3.4, y);
    ctx.lineTo(x, y + 3.4);
    ctx.lineTo(x - 3.4, y);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.55 * pulse;
    ctx.beginPath();
    ctx.arc(x, y, 4 + 3 * pulse, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawMiniMap(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  ship: Ship,
  roids: readonly Roid[],
  loot: readonly LootData[],
  pickups: readonly SatellitePickup[],
  otherPlayers: readonly Player[],
  /** Frame time in milliseconds; it turns the radar sweep. */
  now: number
): void {
  const { x: miniMapX, y: miniMapY, size: miniMapSize } = layout.miniMap;
  const centerX = miniMapX + miniMapSize / 2;
  const centerY = miniMapY + miniMapSize / 2;
  const geometry: MiniMapGeometry = {
    center: ship.position,
    radius: WORLD.minimapRadius,
    x: miniMapX,
    y: miniMapY,
    size: miniMapSize,
    exploration: getWorldExploration(),
    projection: { x: 0, y: 0 },
  };

  const scanners = activeScanners(
    ship,
    otherPlayers.map((player) => player.ship)
  );
  if (scanners.length > 0) {
    drawScanLegend(ctx, miniMapX, miniMapY, miniMapSize, layout.compact);
  }

  const radius = miniMapSize / 2;
  drawRadarHousing(ctx, centerX, centerY, radius, ship.color);
  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  try {
    drawExplorationFog(ctx, geometry);
    drawRadarGrid(ctx, centerX, centerY, radius);
    drawRadarSweep(ctx, centerX, centerY, radius, ship.color, now);
    drawAsteroidMarks(ctx, roids, geometry, scanners);
    drawLootMarks(ctx, loot, geometry);
    drawLoosePickupMarks(ctx, pickups, geometry);
    drawOrbiterMarks(ctx, pickups, geometry);
    drawTowMarkers(
      ctx,
      geometry,
      ship,
      otherPlayers.map((player) => player.ship),
      roids
    );
    drawFurnaceMarks(ctx, geometry);
    if (projectPosition(geometry, RICOCHET_COURT.center)) {
      drawCourtMapMark(ctx, geometry.projection.x, geometry.projection.y, 7);
    }
    for (const asset of getWorldMapAssets()) {
      if (isRemains(asset) && projectPosition(geometry, asset.position)) {
        drawRemainsMark(
          ctx,
          geometry.projection.x,
          geometry.projection.y,
          5,
          asset.kind === 'nest-remains'
        );
      }
    }
    const spiderField = getSpiderField();
    for (const spider of spiderField.spiders) {
      if (
        spider.health > 0 &&
        spider.probe &&
        spider.probe.health > 0 &&
        isExploredPosition(geometry, spider.position) &&
        projectPosition(geometry, spider.position)
      ) {
        drawProbePulse(ctx, geometry.projection.x, geometry.projection.y, spider.probe.attachedAt);
      }
    }
    drawDangerMarks(ctx, geometry, now);
    for (const nest of spiderField.nests) {
      if (isExploredPosition(geometry, nest.position) && projectPosition(geometry, nest.position)) {
        drawResourceMapMark(
          ctx,
          'nest',
          geometry.projection.x,
          geometry.projection.y,
          8,
          nest.cleared ? PALETTE.CLEARED_NEST : PALETTE.DANGER
        );
      }
    }

    // The pilot hulls are deliberately last: they must remain readable over
    // dense rock, loot, and pickup fields.

    for (const player of otherPlayers) {
      if (player.ship.exploding || player.botRole !== undefined) {
        continue;
      }
      const ink = crewCallsigns.colorOf(player.id, player.color);
      if (!projectPosition(geometry, player.ship.position)) {
        drawPilotEdgeMark(ctx, geometry, player.ship.position, ink);
        continue;
      }
      drawPilotArrow(
        ctx,
        geometry.projection.x,
        geometry.projection.y,
        RADAR_PARTNER_SIZE,
        -player.ship.angle,
        ink
      );
    }

    if (!ship.exploding && projectPosition(geometry, ship.position)) {
      drawPilotArrow(
        ctx,
        geometry.projection.x,
        geometry.projection.y,
        RADAR_LOCAL_SIZE,
        -ship.angle,
        HUD_INK.local
      );
    }
  } catch (error: unknown) {
    logger.error(
      'RENDERING',
      'Error drawing mini map',
      error instanceof Error ? error : new Error(String(error))
    );
  }

  ctx.restore();
  drawRadarLegend(ctx, centerX, centerY, radius, geometry.radius, layout.compact);
}
