import { beltSlotPosition, beltSlots } from '../../shared/asteroidBelt';
import { COOPERATIVE } from '../../shared/cooperativeRules';
import { oreResource } from '../../shared/economy';
import { explorationCellAt, isCellExplored } from '../../shared/exploration';
import { frontierSitesNear } from '../../shared/frontier';
import { CIVIC_LOTS, pipeHopToParent } from '../../shared/furnaces';
import { isAsteroidLit } from '../../shared/glowtoy';
import { RICOCHET_COURT } from '../../shared/ricochetCourt';
import { activeScanners, scannedMaterial } from '../../shared/surveyScan';
import { WORLD } from '../../shared/world';
import type { AsteroidMaterial, ExplorationTile, MapAsset, Position } from '../../shared-types';
import { PALETTE } from '../constants';
import { LootField } from '../entities/loot/LootField';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import type { Roid } from '../entities/roid/Roid';
import { getWorldCampaign } from '../network/worldCampaign';
import { getWorldExploration, getWorldMapAssets, worldFurnaces } from '../network/worldExploration';
import { getSpiderField } from '../physics/terrain/spiderSession';
import { crewCallsigns } from '../rendering/crewCallsigns';
import { drawFurnaceMapMark } from '../rendering/hud/furnaceMapMark';
import { aroundSpots, HudLabels, LABEL_RANK, plateLabel } from '../rendering/hud/hudLabels';
import { furnaceShortName } from '../rendering/hud/hudModel';
import {
  formatRange,
  HUD_INK,
  type HudRect,
  RESCUE_INK,
  valueFont,
} from '../rendering/hud/hudStyle';
import {
  crewArrowReach,
  drawCargoMark,
  drawCourtGlyph,
  drawFoundationGlyph,
  drawGemMark,
  drawPilotMark,
  drawRemainsGlyph,
  drawRescueMark,
  drawSatelliteMark,
  drawThreatMark,
} from '../rendering/hud/mapGlyphs';
import { MapContours } from './mapContours';
import { MapFog } from './mapFog';

/** The window the map shows: its CSS size, the world point at its middle and pixels per unit. */
export interface MapWindow {
  width: number;
  height: number;
  scale: number;
  zoom: number;
  center: Position;
}

/** Marks shrink toward this share of their near size on the widest chart. */
const FAR_MARK = 0.6;
/** The zoom at which marks reach full size: the view the map opens on. */
const NEAR_ZOOM = 24;
/** Ore and cargo closer together on screen than this are one mark. */
const MERGE_PX = 34;
/** Names of places wait until the chart is inside this zoom. */
const PLACE_NAME_ZOOM = 6;
/** Crew and the nearest furnace beyond the window stand this far inside its edge. */
const PIN_INSET = 34;
/** Sector lines keep at least this much screen between them. */
const GRID_MIN_PX = 90;
const CONDUIT_INK = '#FB923C';

const beltPositions = beltSlots().map(beltSlotPosition);
const frontierSites = frontierSitesNear({ x: 0, y: 0 }, COOPERATIVE.expandedOuterRadius);

export function isFiniteMapPosition(value: Position | undefined): value is Position {
  return (
    value !== undefined &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Math.hypot(value.x, value.y) <= WORLD.radius * 1.25
  );
}

function isRevealed(position: Position, exploration: readonly ExplorationTile[]): boolean {
  const cell = explorationCellAt(position);
  return cell !== null && isCellExplored(exploration, cell);
}

/** Landmarks on charted ground. Furnace lots stay on the chart before their ground is explored. */
export function chartedAssets(): MapAsset[] {
  const exploration = getWorldExploration();
  return getWorldMapAssets().filter(
    (asset) =>
      isFiniteMapPosition(asset.position) &&
      (asset.kind === 'furnace' ||
        asset.kind === 'foundation' ||
        isRevealed(asset.position, exploration))
  );
}

/** The first charted slot of the asteroid belt, if the crew has found it. */
export function chartedBelt(): Position | undefined {
  const exploration = getWorldExploration();
  return beltPositions.find((position) => isRevealed(position, exploration));
}

export function chartedNests(): Array<{ position: Position; cleared: boolean }> {
  const exploration = getWorldExploration();
  return getSpiderField().nests.filter(
    (nest) => isFiniteMapPosition(nest.position) && isRevealed(nest.position, exploration)
  );
}

function crewOnMap(): { local: Player | null; crew: readonly Player[] } {
  const manager = PlayerManager.getInstance();
  return { local: manager.getLocalPlayer(), crew: manager.getNonLocalPlayers() };
}

interface Cluster {
  x: number;
  y: number;
  count: number;
}

/** Merge what stands close together on screen; a cluster sits at its members' middle. */
function addToCluster(clusters: Cluster[], x: number, y: number): void {
  const near = clusters.find((other) => Math.hypot(other.x - x, other.y - y) < MERGE_PX);
  if (near === undefined) {
    clusters.push({ x, y, count: 1 });
    return;
  }
  near.x += (x - near.x) / (near.count + 1);
  near.y += (y - near.y) / (near.count + 1);
  near.count += 1;
}

/**
 * Paints the universe map in the HUD's own language: the radar's solid marks at chart size, one
 * smooth shoreline round charted ground, and names placed by the same layout as the playfield's,
 * so nothing prints over anything else. Everything is drawn in screen pixels at every zoom.
 */
export class UniverseMapPainter {
  private readonly fog = new MapFog();
  private readonly contours = new MapContours();
  private readonly charted = (x: number, y: number) => this.fog.charted(x, y);
  private readonly labels = new HudLabels();
  private view: MapWindow = { width: 1, height: 1, scale: 1, zoom: 1, center: { x: 0, y: 0 } };

  paint(
    ctx: CanvasRenderingContext2D,
    view: MapWindow,
    roids: readonly Roid[],
    /** The page's controls over the chart, which no name may slip under. */
    chrome: readonly HudRect[],
    now: number
  ): void {
    this.view = view;
    this.labels.begin(chrome);
    ctx.save();
    this.ground(ctx);
    this.conduits(ctx, now);
    this.ore(ctx, roids);
    this.places(ctx);
    this.dangers(ctx);
    this.furnaces(ctx);
    this.pilots(ctx, chrome);
    this.labels.paint(ctx, view, now);
    ctx.restore();
  }

  dispose(): void {
    this.fog.dispose();
    this.labels.reset();
  }

  private at(position: Position): { x: number; y: number } {
    const { view } = this;
    return {
      x: view.width / 2 + (position.x - view.center.x) * view.scale,
      y: view.height / 2 + (position.y - view.center.y) * view.scale,
    };
  }

  private onScreen(point: { x: number; y: number }, margin = 20): boolean {
    return (
      point.x > -margin &&
      point.y > -margin &&
      point.x < this.view.width + margin &&
      point.y < this.view.height + margin
    );
  }

  /** A mark's size at this zoom: full on the opening view, smaller on the wide chart. */
  private sized(near: number): number {
    const t = Math.max(0, Math.min(1, (this.view.zoom - 1) / (NEAR_ZOOM - 1)));
    return near * (FAR_MARK + (1 - FAR_MARK) * t);
  }

  private ground(ctx: CanvasRenderingContext2D): void {
    const { view } = this;
    ctx.fillStyle = '#04070F';
    ctx.fillRect(0, 0, view.width, view.height);
    if (this.fog.draw(ctx, getWorldExploration(), view)) {
      this.contours.rechart();
    }
    this.contours.draw(ctx, view, this.charted);

    const step =
      [1, 5, 10]
        .map((sectors) => sectors * WORLD.sectorSize)
        .find((s) => s * view.scale >= GRID_MIN_PX) ?? 20 * WORLD.sectorSize;
    const halfWidth = view.width / 2 / view.scale;
    const halfHeight = view.height / 2 / view.scale;
    ctx.strokeStyle = 'rgba(148, 197, 233, 0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (
      let x = Math.ceil((view.center.x - halfWidth) / step) * step;
      x <= view.center.x + halfWidth;
      x += step
    ) {
      const at = Math.round(this.at({ x, y: 0 }).x) + 0.5;
      ctx.moveTo(at, 0);
      ctx.lineTo(at, view.height);
    }
    for (
      let y = Math.ceil((view.center.y - halfHeight) / step) * step;
      y <= view.center.y + halfHeight;
      y += step
    ) {
      const at = Math.round(this.at({ x: 0, y }).y) + 0.5;
      ctx.moveTo(0, at);
      ctx.lineTo(view.width, at);
    }
    ctx.stroke();

    // The world's rim, a lit wall with the void beyond it.
    const home = this.at({ x: 0, y: 0 });
    ctx.beginPath();
    ctx.arc(home.x, home.y, WORLD.radius * view.scale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 197, 233, 0.16)';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  /** Lit furnaces' conduits, in the orange they burn in the world, embers running home. */
  private conduits(ctx: CanvasRenderingContext2D, now: number): void {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const width = this.sized(3);
    ctx.beginPath();
    for (const lot of CIVIC_LOTS) {
      if (!worldFurnaces.isLit(lot.id)) {
        continue;
      }
      for (const [index, point] of pipeHopToParent(lot.id).entries()) {
        const at = this.at(point);
        if (index === 0) {
          ctx.moveTo(at.x, at.y);
        } else {
          ctx.lineTo(at.x, at.y);
        }
      }
    }
    ctx.strokeStyle = 'rgba(2, 5, 14, 0.8)';
    ctx.lineWidth = width + 4;
    ctx.stroke();
    ctx.strokeStyle = CONDUIT_INK;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#FFEDD5';
    ctx.lineWidth = width * 0.6;
    ctx.setLineDash([5, 43]);
    ctx.lineDashOffset = -((now / 28) % 48);
    ctx.stroke();
    ctx.restore();
  }

  /** Classified ore as gems, clusters merged and sized; everything else as faint dust. */
  private ore(ctx: CanvasRenderingContext2D, roids: readonly Roid[]): void {
    const { local, crew } = crewOnMap();
    const exploration = getWorldExploration();
    const scanners = local
      ? activeScanners(
          local.ship,
          crew.map((player) => player.ship)
        )
      : [];
    const deposits = new Map<AsteroidMaterial, Cluster[]>();
    const surges: Array<{ x: number; y: number }> = [];
    ctx.fillStyle = 'rgba(176, 200, 224, 0.32)';
    ctx.beginPath();
    for (const roid of roids) {
      const at = this.at(roid.position);
      if (
        !isAsteroidLit(roid) ||
        roid.health <= 0 ||
        !this.onScreen(at) ||
        !isRevealed(roid.position, exploration)
      ) {
        continue;
      }
      if (roid.surge === true) {
        surges.push(at);
      }
      const material =
        roid.surveyedBy && roid.surveyedBy.length > 0
          ? (oreResource(roid) ?? undefined)
          : scanners
              .map((scanner) => scannedMaterial(scanner, roid))
              .find((value) => value !== undefined);
      if (material === undefined) {
        const r = Math.max(1.2, Math.min(3, roid.r * this.view.scale));
        ctx.moveTo(at.x + r, at.y);
        ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
        continue;
      }
      const clusters = deposits.get(material) ?? [];
      deposits.set(material, clusters);
      addToCluster(clusters, at.x, at.y);
    }
    ctx.fill();
    for (const [material, clusters] of deposits) {
      for (const { x, y, count } of clusters) {
        drawGemMark(ctx, x, y, this.sized(5.5 + Math.min(4, 1.5 * Math.sqrt(count - 1))), material);
      }
    }
    ctx.strokeStyle = PALETTE.SURGE;
    ctx.lineWidth = 2;
    for (const at of surges) {
      ctx.beginPath();
      ctx.arc(at.x, at.y, this.sized(12), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Cargo, satellites, wrecks, the court and the belt. */
  private places(ctx: CanvasRenderingContext2D): void {
    const exploration = getWorldExploration();
    const cargo: Cluster[] = [];
    const addCargo = (position: Position) => {
      const at = this.at(position);
      if (this.onScreen(at)) {
        addToCluster(cargo, at.x, at.y);
      }
    };
    for (const asset of chartedAssets()) {
      if (asset.kind === 'wreckage') {
        addCargo(asset.position);
        continue;
      }
      const at = this.at(asset.position);
      if (!this.onScreen(at)) {
        continue;
      }
      if (asset.kind === 'satellite') {
        const size = this.sized(8);
        drawSatelliteMark(ctx, at.x, at.y, size);
        this.nameLandmark(ctx, asset.id, asset.name, at, size, '#D8CCFF');
      } else if (asset.kind === 'ship-remains' || asset.kind === 'nest-remains') {
        const size = this.sized(7);
        drawRemainsGlyph(ctx, at.x, at.y, size);
        this.nameLandmark(ctx, asset.id, asset.name, at, size, '#B6C4D6');
      }
    }
    for (const drop of LootField.getInstance().getAll()) {
      // Mined cargo already has persistent landmark entries.
      if (
        (drop.kind === 'shard' || drop.kind === 'tap') &&
        isFiniteMapPosition(drop.position) &&
        isRevealed(drop.position, exploration)
      ) {
        addCargo(drop.position);
      }
    }
    for (const [index, { x, y, count }] of cargo.entries()) {
      const size = this.sized(6.5 + Math.min(3, count * 0.4));
      drawCargoMark(ctx, x, y, size);
      if (count > 1) {
        this.nameLandmark(ctx, `cargo:${index}`, `×${count}`, { x, y }, size, HUD_INK.cargo);
      }
    }

    const court = this.at(RICOCHET_COURT.center);
    if (this.onScreen(court)) {
      const size = this.sized(11);
      drawCourtGlyph(ctx, court.x, court.y, size);
      this.nameLandmark(ctx, 'court', RICOCHET_COURT.name, court, size + 2, '#E2E8F0');
    }

    const belt = beltPositions
      .filter((position) => isRevealed(position, exploration))
      .map((position) => this.at(position))
      .filter((at) => this.onScreen(at));
    ctx.fillStyle = 'rgba(253, 186, 116, 0.75)';
    ctx.beginPath();
    for (const at of belt) {
      ctx.moveTo(at.x + 2.5, at.y);
      ctx.arc(at.x, at.y, 2.5, 0, Math.PI * 2);
    }
    ctx.fill();
    const middle = belt[Math.floor(belt.length / 2)];
    if (middle !== undefined) {
      this.nameLandmark(ctx, 'belt', 'Asteroid belt', middle, 6, '#FDBA74');
    }
  }

  private dangers(ctx: CanvasRenderingContext2D): void {
    const size = this.sized(9);
    const mark = (position: Position, cleared: boolean) => {
      const at = this.at(position);
      if (this.onScreen(at)) {
        drawThreatMark(ctx, at.x, at.y, size, cleared ? PALETTE.CLEARED_NEST : HUD_INK.danger);
      }
    };
    const campaign = getWorldCampaign();
    if (campaign) {
      for (const site of frontierSites) {
        const cleared = campaign.cleared.includes(site.id);
        if (!cleared || !campaign.commissioned.includes(site.id)) {
          mark(site.position, cleared);
        }
      }
    }
    for (const nest of chartedNests()) {
      mark(nest.position, nest.cleared);
    }
  }

  private furnaces(ctx: CanvasRenderingContext2D): void {
    const local = crewOnMap().local?.ship.position ?? this.view.center;
    const nearest = worldFurnaces.nearest(local);
    for (const asset of chartedAssets()) {
      if (asset.kind !== 'furnace' && asset.kind !== 'foundation') {
        continue;
      }
      const at = this.at(asset.position);
      if (!this.onScreen(at)) {
        continue;
      }
      const lit = asset.kind === 'furnace';
      const size = this.sized(lit ? 11 : 7);
      if (lit) {
        ctx.beginPath();
        ctx.arc(at.x, at.y, size * 1.45, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20, 10, 2, 0.88)';
        ctx.fill();
        ctx.strokeStyle = HUD_INK.furnace;
        ctx.lineWidth = 2;
        ctx.stroke();
        drawFurnaceMapMark(ctx, at.x, at.y, size);
      } else {
        drawFoundationGlyph(ctx, at.x, at.y, size);
      }
      this.labels.reserve(
        at.x,
        at.y,
        size * 2.4,
        size * 2.4,
        lit ? undefined : LABEL_RANK.landmark
      );
      const near =
        Math.hypot(asset.position.x - nearest.position.x, asset.position.y - nearest.position.y) <
        1;
      if (!lit) {
        this.nameLandmark(
          ctx,
          asset.id,
          furnaceShortName(asset.id, asset.name),
          at,
          // Past the ground reserved for the mark itself, or the name never finds a place.
          size * 1.2 + 4,
          '#C9B88A'
        );
      } else if (asset.name && (near || this.view.zoom >= PLACE_NAME_ZOOM)) {
        this.plate(ctx, {
          id: `place:${asset.id}`,
          rank: LABEL_RANK.furnace + (near ? 1 : 0),
          lines: [furnaceShortName(asset.id, asset.name)],
          ink: HUD_INK.furnace,
          at,
          reach: size * 1.45 + 4,
        });
      }
    }
  }

  /** You and your crew, over everything; a partner off the chart is pinned to its edge. */
  private pilots(ctx: CanvasRenderingContext2D, chrome: readonly HudRect[]): void {
    const { local, crew } = crewOnMap();
    for (const player of [...crew, ...(local ? [local] : [])]) {
      const { ship } = player;
      if (!isFiniteMapPosition(ship.position)) {
        continue;
      }
      const you = player === local;
      const downed = (ship.downedUntil ?? 0) > 0;
      const ink = downed
        ? RESCUE_INK
        : crewCallsigns.colorOf(player.id, you ? PALETTE.LOCAL : ship.color);
      const world = this.at(ship.position);
      const at = this.pinned(world, chrome);
      const off = at.x !== world.x || at.y !== world.y;
      const size = this.sized(12);
      if (downed) {
        drawRescueMark(ctx, at.x, at.y, size, ink);
      } else {
        const bearing = off ? Math.atan2(world.y - at.y, world.x - at.x) : -ship.angle;
        drawPilotMark(ctx, at.x, at.y, size, bearing, ink, you);
      }
      const reach = crewArrowReach(size);
      this.labels.reserve(at.x, at.y, reach * 2, reach * 2);
      const range =
        local && !you
          ? formatRange(
              Math.hypot(
                ship.position.x - local.ship.position.x,
                ship.position.y - local.ship.position.y
              )
            )
          : '';
      this.plate(ctx, {
        id: `pilot:${player.id}`,
        rank: LABEL_RANK.crewName + (you ? 0 : 1),
        lines: [you ? 'You' : player.name, ...(downed ? ['RESCUE'] : range ? [range] : [])],
        ink,
        at,
        reach: reach + 4,
      });
    }
  }

  /** A point held inside the window, clear of the controls round its edge. */
  private pinned(
    point: { x: number; y: number },
    chrome: readonly HudRect[]
  ): { x: number; y: number } {
    const { width, height } = this.view;
    if (this.onScreen(point, -8)) {
      return point;
    }
    const x = Math.max(PIN_INSET, Math.min(width - PIN_INSET, point.x));
    let y = Math.max(PIN_INSET, Math.min(height - PIN_INSET, point.y));
    for (const panel of chrome) {
      const inside =
        x > panel.x - PIN_INSET &&
        x < panel.x + panel.width + PIN_INSET &&
        y > panel.y - PIN_INSET &&
        y < panel.y + panel.height + PIN_INSET;
      if (inside) {
        y =
          panel.y + panel.height / 2 < height / 2
            ? panel.y + panel.height + PIN_INSET
            : panel.y - PIN_INSET;
      }
    }
    return { x, y };
  }

  private plate(
    ctx: CanvasRenderingContext2D,
    name: {
      id: string;
      rank: number;
      lines: readonly string[];
      ink: string;
      at: { x: number; y: number };
      reach: number;
    }
  ): void {
    const plate = plateLabel(
      ctx,
      name.lines.map((text, index) =>
        index === 0 ? { text, px: 13, ink: name.ink } : { text, px: 12, ink: HUD_INK.text }
      ),
      name.ink
    );
    this.labels.request({
      id: name.id,
      rank: name.rank,
      width: plate.width,
      height: plate.height,
      spots: aroundSpots(name.at.x, name.at.y, name.reach, plate.width, plate.height),
      paint: plate.paint,
    });
  }

  /** A quiet name with no plate, for places that are not going anywhere. */
  private nameLandmark(
    ctx: CanvasRenderingContext2D,
    id: string,
    text: string,
    at: { x: number; y: number },
    size: number,
    ink: string
  ): void {
    this.labels.reserve(at.x, at.y, size * 2, size * 2, LABEL_RANK.landmark);
    if (this.view.zoom < PLACE_NAME_ZOOM || text === '') {
      return;
    }
    const font = valueFont(12, 600);
    ctx.font = font;
    const width = ctx.measureText(text).width + 4;
    this.labels.request({
      id: `place:${id}`,
      rank: LABEL_RANK.landmark,
      width,
      height: 15,
      spots: aroundSpots(at.x, at.y, size + 3, width, 15).slice(0, 4),
      paint: (target, x, y) => {
        target.font = font;
        target.textAlign = 'center';
        target.textBaseline = 'middle';
        target.lineJoin = 'round';
        target.lineWidth = 4;
        target.strokeStyle = 'rgba(2, 5, 14, 0.85)';
        target.strokeText(text, x, y);
        target.fillStyle = ink;
        target.fillText(text, x, y);
      },
    });
  }
}

export const MAP_LEGEND_KINDS = [
  'You',
  'Crew',
  'Furnace',
  'Build site',
  'Ore',
  'Cargo',
  'Satellite',
  'Danger',
  'Court',
] as const;
type MapLegendKind = (typeof MAP_LEGEND_KINDS)[number];

const LEGEND_MARKS: Record<MapLegendKind, (ctx: CanvasRenderingContext2D) => void> = {
  You: (ctx) => drawPilotMark(ctx, 9.5, 10, 7, -Math.PI / 2, PALETTE.LOCAL, true),
  Crew: (ctx) => drawPilotMark(ctx, 10, 10, 7, -Math.PI / 2, HUD_INK.teammate, false),
  Furnace: (ctx) => drawFurnaceMapMark(ctx, 10, 10, 8),
  'Build site': (ctx) => drawFoundationGlyph(ctx, 10, 10, 6.5),
  Ore: (ctx) => {
    drawGemMark(ctx, 6, 10, 4.5, 'ice');
    drawGemMark(ctx, 14, 10, 4.5, 'metal');
  },
  Cargo: (ctx) => drawCargoMark(ctx, 10, 10, 7),
  Satellite: (ctx) => drawSatelliteMark(ctx, 10, 10, 7),
  Danger: (ctx) => drawThreatMark(ctx, 10, 11, 7),
  Court: (ctx) => drawCourtGlyph(ctx, 10, 10, 6.5),
};

/** Paint one legend key: the very mark the chart uses, on a 20-unit square. */
export function drawMapLegendMark(ctx: CanvasRenderingContext2D, kind: MapLegendKind): void {
  LEGEND_MARKS[kind](ctx);
}
