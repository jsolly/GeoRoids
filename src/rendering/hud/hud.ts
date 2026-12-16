import { SPIDER } from '../../../shared/terrainSpider';
import type { LootData } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { getWorldCampaign } from '../../network/worldCampaign';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { canvasManager } from '../canvasSurface';
import { crewCallsigns } from '../crewCallsigns';
import { crewRosterHeight, drawCrewRoster } from './crewRoster';
import { drawEdgeMarkers } from './edgeMarkers';
import { drawEventLine, drawToast } from './eventLine';
import { type HudThreat, type HudThreatSet, PanelClearance } from './hudClearance';
import { HudFx } from './hudFx';
import type { HudLayout } from './hudLayout';
import { HULL_CRITICAL, readHudModel } from './hudModel';
import { HudMotion } from './hudMotion';
import type { HudRect } from './hudStyle';
import { drawMiniMap } from './minimap';
import { drawObjectiveCard } from './objectiveCard';
import { drawPilotPanel, pilotPanelAnchors } from './pilotPanel';
import { ShipTags } from './shipTags';

const motion = new HudMotion();
const fx = new HudFx();
const tags = new ShipTags();
const anchors = { points: { x: 0, y: 0 }, ore: { x: 0, y: 0 } };
const clearance = new PanelClearance();
const panels: HudRect[] = [];
/** The panels whose glass clears over a threat, in `PanelClearance` order. */
const glass: HudRect[] = [];
const PILOT_GLASS = 0;
const OBJECTIVE_GLASS = 1;
const ROSTER_GLASS = 2;
// Spiders vary in size; the HUD clears for the largest so no leg hides under a panel.
const SPIDER_REACH = SPIDER.HIT_RADIUS * 1.38;
const METEOR_REACH = 48;
const spiderThreats: HudThreatSet = { bodies: [], radius: SPIDER_REACH };
const meteorThreats: HudThreatSet = { bodies: [], radius: METEOR_REACH };
const rockThreats: HudThreatSet = { bodies: [], radius: 0 };
const threats: readonly HudThreatSet[] = [spiderThreats, meteorThreats, rockThreats];
const hudViewport = { width: 0, height: 0 };
const NO_METEORS: readonly HudThreat[] = [];

/** Forget the HUD's rolling numbers and trails when a session ends. */
export function resetHud(): void {
  motion.reset();
  fx.reset();
  tags.reset();
  clearance.reset();
  crewCallsigns.reset();
}

/**
 * 0..1 strength of the low-hull warning the world composite breathes at the screen edge, so a
 * critically damaged pilot feels it without the HUD covering the playfield.
 */
export function lowHullPulse(
  ship: { health: number; maxHealth: number; exploding: boolean },
  now: number
): number {
  const ratio = ship.health / Math.max(1, ship.maxHealth);
  if (ship.exploding || ship.health <= 0 || ratio >= HULL_CRITICAL) {
    return 0;
  }
  const depth = 1 - ratio / HULL_CRITICAL;
  return (0.16 + 0.2 * depth) * (0.55 + 0.45 * Math.sin(now / 220));
}

/**
 * The in-play HUD, painted on the HUD canvas after the world: off-screen partner markers first
 * (under the panels), then the radar, the pilot panel, the build order, the crew roster, the
 * event line and notices.
 */
export function drawHud(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  viewport: { width: number; height: number },
  local: Player,
  players: Player[],
  roids: readonly Roid[],
  loot: readonly LootData[],
  pickups: readonly SatellitePickup[],
  now: number
): void {
  const ship = local.ship;
  const model = readHudModel(local, players, roids, Date.now() + ship.furnaceClockOffsetMs);
  fx.observe(model, ship.position, now);
  motion.observe(model, now, fx.heldPoints());

  // Every panel paints in HUD units; on large desktop screens one unit is more than a pixel.
  const { scale } = layout;
  hudViewport.width = viewport.width / scale;
  hudViewport.height = viewport.height / scale;
  const project = (out: { x: number; y: number }, world: { x: number; y: number }) => {
    canvasManager.worldToPresentedScreenInto(out, world, ship.position);
    out.x /= scale;
    out.y /= scale;
  };

  const rosterRect = {
    x: layout.roster.x,
    y: layout.roster.y,
    width: layout.roster.width,
    height: crewRosterHeight(layout.roster, model.crew.length),
  };
  glass.length = 0;
  glass.push(layout.pilot, layout.objective, rosterRect);
  spiderThreats.bodies = getSpiderField().spiders;
  meteorThreats.bodies = getWorldCampaign()?.meteors ?? NO_METEORS;
  rockThreats.bodies = roids;
  clearance.update(
    glass,
    project,
    canvasManager.presentedWorldScale() / scale,
    ship.position,
    ship.velocity,
    threats,
    now
  );

  const radarPad = 8;
  panels.length = 0;
  panels.push(
    layout.pilot,
    layout.objective,
    rosterRect,
    {
      x: layout.miniMap.x - radarPad,
      y: layout.miniMap.y - radarPad - 12,
      width: layout.miniMap.size + radarPad * 2,
      height: layout.miniMap.size + radarPad * 2 + 12,
    },
    layout.controls
  );

  ctx.save();
  try {
    ctx.scale(scale, scale);
    drawEdgeMarkers(
      ctx,
      model.markers,
      project,
      ship.position,
      hudViewport,
      panels,
      layout.compact,
      now
    );

    const others = players.filter((player) => player.id !== local.id);
    drawMiniMap(ctx, layout, ship, roids, loot, pickups, others, now);
    drawPilotPanel(
      ctx,
      layout.pilot,
      model.pilot,
      motion,
      fx,
      layout.compact,
      now,
      clearance.level(PILOT_GLASS)
    );
    drawObjectiveCard(
      ctx,
      layout.objective,
      model.objective,
      layout.compact,
      clearance.level(OBJECTIVE_GLASS)
    );
    drawCrewRoster(ctx, layout, model.crew, now, motion.points(), clearance.level(ROSTER_GLASS));
    drawEventLine(ctx, layout, model.events[0], motion.eventIn(now), now);
    drawToast(ctx, layout, model.toast, motion.toastIn(now), hudViewport.width);
    // Crew tags and flying rewards ride above the panels: a partner under the build order keeps
    // their name, and a reward visibly lands in the counter.
    tags.draw(
      ctx,
      players,
      local.id,
      project,
      canvasManager.presentedWorldScale() / scale,
      hudViewport,
      layout.compact,
      now
    );
    pilotPanelAnchors(layout.pilot, layout.compact, anchors);
    fx.draw(ctx, project, anchors.points, anchors.ore, layout.compact, now);
  } finally {
    ctx.restore();
  }
}
