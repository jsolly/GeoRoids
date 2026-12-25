import { cargoCapacity } from '../../../shared/economy';
import { EQUIPMENT, isEquipmentId } from '../../../shared/equipment';
import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import { CIVIC_LOTS, TOWN_HEARTH } from '../../../shared/furnaces';
import { TAP_SALVAGE_LABELS } from '../../../shared/navigationSalvage';
import { RICOCHET_COURT } from '../../../shared/ricochetCourt';
import type { LootData, Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import { isProminentLoot } from '../../entities/loot/lootRenderer';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import { readToolCycleNotice, TOOL_CYCLE_NOTICE_MS } from '../../input/toolCycleNotice';
import { getWorldExploration, worldFurnaces } from '../../network/worldExploration';
import { formatPoints } from '../../utils/formatPoints';
import { getBeltRecovery } from '../beltRenderer';
import { partnerHidden } from './edgeMarkers';
import { crateIcon } from './hudIcons';
import { aroundSpots, type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
import { furnaceShortName } from './hudModel';
import { HUD_INK, type HudCover } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** Subtitle ink under a furnace's name: the furnace ring's lilac, lifted for contrast. */
const FURNACE_USE_INK = '#D6CCFF';
const SUPPLY_INK = '#78DDDC';
const COURT_INK = '#A9D9F5';

const at = { x: 0, y: 0 };

export interface LabelScene {
  ctx: CanvasRenderingContext2D;
  labels: HudLabels;
  project: WorldToScreen;
  /** HUD units per world unit. */
  worldScale: number;
  viewport: { width: number; height: number };
  /** The chrome a ship, and whatever it wears, disappears behind. */
  covers: readonly HudCover[];
  compact: boolean;
}

/** Whether a world point, `reach` HUD units across, could show a label; projects into `at`. */
function onScreen(scene: LabelScene, position: Position, reach: number): boolean {
  scene.project(at, position);
  return (
    at.x > -reach &&
    at.y > -reach &&
    at.x < scene.viewport.width + reach &&
    at.y < scene.viewport.height + reach
  );
}

/** Names a place: its name over the ring, and what it is for under the name. */
function requestPlace(
  scene: LabelScene,
  id: string,
  rank: number,
  position: Position,
  radius: number,
  name: string,
  use: string,
  inks: { name: string; use: string; rim: string }
): void {
  const reach = radius * scene.worldScale;
  if (!onScreen(scene, position, reach + 60)) {
    return;
  }
  const px = scene.compact ? 12.5 : 13.5;
  const plate = plateLabel(
    scene.ctx,
    [
      { text: name, px, ink: inks.name },
      { text: use, px: scene.compact ? 11 : 11.5, ink: inks.use },
    ],
    inks.rim
  );
  scene.labels.request({
    id,
    rank,
    width: plate.width,
    height: plate.height,
    // Over the ring or under it, and nowhere else: a place's name holds still.
    spots: aroundSpots(at.x, at.y, reach + 8, plate.width, plate.height, 'above').slice(0, 2),
    steady: true,
    paint: plate.paint,
  });
}

/**
 * The names of places and pickups on the playfield, and each hold at work. The names all go through one layout
 * (`HudLabels`), so a furnace's name gives way to a crewmate's and nothing prints over anything.
 */
export function requestWorldLabels(
  scene: LabelScene,
  players: readonly Player[],
  roids: readonly Roid[],
  loot: readonly LootData[],
  viewer: Position,
  /** The pilot has a rock on the cable or ore in the hold to bring in. */
  laden: boolean,
  /** A payout's figure is still in the sky: the names of places and pickups wait until it lands. */
  paying: boolean,
  now: number
): void {
  if (!paying) {
    requestFurnaces(scene, viewer, laden);
    requestPickups(scene, roids, loot);
  }
  drawHolds(scene, players);
  requestWarnings(scene);
  requestToolNotice(scene, viewer, now);
  if (!paying && onScreen(scene, RICOCHET_COURT.center, 0)) {
    const plate = plateLabel(
      scene.ctx,
      [
        { text: RICOCHET_COURT.name, px: 13, ink: COURT_INK },
        { text: 'Bank shots, fly through', px: 11, ink: HUD_INK.text },
      ],
      COURT_INK
    );
    scene.labels.request({
      id: 'court',
      rank: LABEL_RANK.landmark,
      width: plate.width,
      height: plate.height,
      spots: [
        { x: at.x, y: at.y - 100 * scene.worldScale },
        { x: at.x, y: at.y + 100 * scene.worldScale },
      ],
      steady: true,
      paint: plate.paint,
    });
  }
}

function requestFurnaces(scene: LabelScene, viewer: Position, laden: boolean): void {
  const reach = Math.hypot(scene.viewport.width, scene.viewport.height) / scene.worldScale;
  const exploration = getWorldExploration();
  for (const furnace of worldFurnaces.nearby(viewer, reach)) {
    const cell = explorationCellAt(furnace.position);
    if (cell === null || !isCellExplored(exploration, cell)) {
      continue;
    }
    requestPlace(
      scene,
      `furnace:${furnace.id}`,
      LABEL_RANK.furnace,
      furnace.position,
      furnace.radius,
      furnaceShortName(furnace.id, furnace.name),
      // With a load every furnace says the same thing; without one, what else it is for.
      laden ? 'DELIVER HERE' : furnace.id === TOWN_HEARTH.id ? 'STORE' : 'DELIVERY ZONE',
      {
        name: HUD_INK.text,
        use: laden ? HUD_INK.furnace : FURNACE_USE_INK,
        rim: HUD_INK.furnace,
      }
    );
  }
  for (const lot of CIVIC_LOTS) {
    if (
      worldFurnaces.isLit(lot.id) ||
      Math.hypot(lot.position.x - viewer.x, lot.position.y - viewer.y) > reach
    ) {
      continue;
    }
    requestPlace(
      scene,
      `lot:${lot.id}`,
      LABEL_RANK.furnace,
      lot.position,
      lot.radius,
      lot.name,
      `SCORE ${formatPoints(lot.cost)}`,
      { name: HUD_INK.text, use: FURNACE_USE_INK, rim: HUD_INK.muted }
    );
  }
}

/** The hold's crate at the ship's shoulder: this many HUD units across, half of it. */
const CRATE = { desktop: 8, phone: 7 } as const;

/**
 * A hold emptying into a furnace, as a crate at the ship's own shoulder that drains as the ore
 * goes. No words: how much is left is the crate's level. The pilot panel says how full a hold is.
 */
function drawHolds(scene: LabelScene, players: readonly Player[]): void {
  const { ctx, compact } = scene;
  const half = compact ? CRATE.phone : CRATE.desktop;
  for (const player of players) {
    const { ship } = player;
    if (
      player.cargo <= 0 ||
      ship.health <= 0 ||
      ship.exploding ||
      ship.furnaceTransit ||
      !onScreen(scene, ship.position, 80) ||
      partnerHidden(at.x, at.y, ship.r * scene.worldScale, scene.viewport, scene.covers) !== null
    ) {
      continue;
    }
    if (worldFurnaces.intakeAt(ship.position, ship.r) === undefined) {
      continue;
    }
    const level = Math.min(1, player.cargo / cargoCapacity(ship.kitId));
    const reach = Math.max(ship.r * scene.worldScale * 0.95, compact ? 15 : 19) + half;
    const x = at.x - reach * 0.76;
    const y = at.y - reach * 0.76;
    scene.labels.reserve(x, y, half * 2 + 6, half * 2 + 6, LABEL_RANK.crewName - 1);
    const tall = half * 0.8;
    ctx.save();
    ctx.fillStyle = 'rgba(3, 8, 20, 0.86)';
    ctx.fillRect(x - half - 2, y - tall - 2, half * 2 + 4, tall * 2 + 4);
    // The ore left, settling down the crate, with a bright top while it pours.
    const top = y + tall - tall * 2 * level;
    ctx.fillStyle = PALETTE.LOOT;
    ctx.globalAlpha = 0.8;
    ctx.fillRect(x - half, top, half * 2, tall * 2 * level);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x - half, top, half * 2, 1.5);
    // The same crossed crate that marks ORE on the pilot panel.
    crateIcon(ctx, x, y, half, level > 0.55 ? '#FFF3D6' : PALETTE.LOOT);
    ctx.restore();
  }
}

function pickupName(drop: LootData): string {
  if (isEquipmentId(drop.kind)) {
    return EQUIPMENT[drop.kind].name.toUpperCase();
  }
  return drop.salvage ? TAP_SALVAGE_LABELS[drop.salvage] : 'TAP CANISTER';
}

function requestPickups(
  scene: LabelScene,
  roids: readonly Roid[],
  loot: readonly LootData[]
): void {
  const named = (id: string, text: string, ink: string, position: Position, radius: number) => {
    const reach = radius * scene.worldScale + 6;
    if (!onScreen(scene, position, reach)) {
      return;
    }
    const plate = plateLabel(scene.ctx, [{ text, px: 11, ink }], ink);
    scene.labels.request({
      id,
      rank: LABEL_RANK.pickup,
      width: plate.width,
      height: plate.height,
      spots: aroundSpots(at.x, at.y, reach, plate.width, plate.height),
      paint: plate.paint,
    });
  };
  for (const drop of loot) {
    if (isProminentLoot(drop)) {
      named(`loot:${drop.id}`, pickupName(drop), PALETTE.LOOT, drop.position, 28);
    }
  }
  for (const roid of roids) {
    if (roid.supply) {
      named(
        `supply:${roid.id}`,
        `SUPPLY, ${roid.supply.value} ORE`,
        SUPPLY_INK,
        roid.position,
        roid.r
      );
    }
  }
}

/** Rocks about to grow back: keep out of the ring. */
function requestWarnings(scene: LabelScene): void {
  for (const warning of getBeltRecovery()) {
    const reach = warning.size * scene.worldScale + 14;
    if (!onScreen(scene, warning.position, reach)) {
      continue;
    }
    const plate = plateLabel(
      scene.ctx,
      [{ text: 'REFORMING, KEEP CLEAR', px: 11.5, ink: HUD_INK.warning }],
      HUD_INK.warning
    );
    scene.labels.request({
      id: `reform:${warning.position.x}:${warning.position.y}`,
      rank: LABEL_RANK.warning,
      width: plate.width,
      height: plate.height,
      spots: aroundSpots(at.x, at.y, reach, plate.width, plate.height, 'above'),
      paint: plate.paint,
    });
  }
}

/** Fade the note over its last stretch so it leaves without a pop. */
const TOOL_NOTICE_FADE_MS = 400;

/** Answers each scroll under your ship: the tool now equipped, or that there is no other. */
function requestToolNotice(scene: LabelScene, viewer: Position, now: number): void {
  const notice = readToolCycleNotice();
  const age = now - notice.at;
  if (notice.count === 0 || age < 0 || age >= TOOL_CYCLE_NOTICE_MS) {
    return;
  }
  scene.project(at, viewer);
  const ink = notice.changed ? PALETTE.LOCAL : HUD_INK.label;
  const plate = plateLabel(scene.ctx, [{ text: notice.message, px: 12.5, ink }], ink);
  const fade = Math.min(1, (TOOL_CYCLE_NOTICE_MS - age) / TOOL_NOTICE_FADE_MS);
  scene.labels.request({
    id: 'tool-notice',
    rank: LABEL_RANK.toolNotice,
    width: plate.width,
    height: plate.height,
    spots: aroundSpots(at.x, at.y, scene.compact ? 30 : 36, plate.width, plate.height),
    paint: (ctx, x, y) => {
      ctx.globalAlpha *= fade;
      plate.paint(ctx, x, y);
    },
  });
}
