import { SPIDER } from '../../../shared/terrainSpider';
import type { LootData } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { getWorldCampaign } from '../../network/worldCampaign';
import { worldFurnaces } from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { canvasManager } from '../canvasSurface';
import { crewCallsigns } from '../crewCallsigns';
import { crewRosterHeight, crewRosterRows, drawCrewRoster } from './crewRoster';
import { drawEdgeMarkers } from './edgeMarkers';
import { drawEventLine, drawToast } from './eventLine';
import { type HudThreat, type HudThreatSet, PanelClearance } from './hudClearance';
import { HudDamage } from './hudDamage';
import { HudFx, type HudFxShip, hudPayoffQuiet, noteHudEngaged } from './hudFx';
import type { HudLayout } from './hudLayout';
import { readHudModel } from './hudModel';
import { HudMotion } from './hudMotion';
import type { HudRect } from './hudStyle';
import { HullAlert } from './hullAlert';
import { drawMiniMap } from './minimap';
import { drawObjectiveCard } from './objectiveCard';
import { drawPilotPanel, pilotPanelAnchors } from './pilotPanel';
import { RockTarget } from './rockTarget';
import { ShipTags } from './shipTags';

const motion = new HudMotion();
const fx = new HudFx();
const damage = new HudDamage();
const tags = new ShipTags();
const hullAlert = new HullAlert();
const rockTarget = new RockTarget();
const anchors = { points: { x: 0, y: 0 }, ore: { x: 0, y: 0 }, counterPx: 16 };
const fxShip: HudFxShip = { position: { x: 0, y: 0 }, intake: null };
const payoffSafe: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const clearance = new PanelClearance();
const panels: HudRect[] = [];
/** The panels whose glass clears over a threat, in `PanelClearance` order. */
const glass: HudRect[] = [];
const PILOT_GLASS = 0;
const OBJECTIVE_GLASS = 1;
const ROSTER_GLASS = 2;
const ALERT_GLASS = 3;
/** The gap between the hull call-out and the line it pushes down. */
const ALERT_GAP = 10;
// Spiders vary in size; the HUD clears for the largest so no leg hides under a panel.
const SPIDER_REACH = SPIDER.HIT_RADIUS * 1.38;
const METEOR_REACH = 48;
const spiderThreats: HudThreatSet = { bodies: [], radius: SPIDER_REACH };
const meteorThreats: HudThreatSet = { bodies: [], radius: METEOR_REACH };
const rockThreats: HudThreatSet = { bodies: [], radius: 0 };
const threats: readonly HudThreatSet[] = [spiderThreats, meteorThreats, rockThreats];
const hudViewport = { width: 0, height: 0 };
const radarView = { halfWidth: 0, halfHeight: 0 };
const NO_METEORS: readonly HudThreat[] = [];

/** Forget the HUD's rolling numbers and trails when a session ends. */
export function resetHud(): void {
  motion.reset();
  fx.reset();
  damage.reset();
  tags.reset();
  hullAlert.reset();
  rockTarget.reset();
  clearance.reset();
  crewCallsigns.reset();
}

/**
 * The in-play HUD, painted on the HUD canvas after the world: off-screen partner markers first
 * and the mining readout (under the panels), then the radar, the pilot panel, the build order, the
 * crew roster, the hull call-out, the event line and notices.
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
  fxShip.position = ship.position;
  fxShip.intake = worldFurnaces.intakeAt(ship.position, ship.r)?.position ?? null;
  fx.observe(model, fxShip, now);
  motion.observe(model, now, fx.heldPoints());
  hullAlert.observe(model.pilot, now);
  rockTarget.observe(roids, now);
  if (
    model.pilot.tow !== null ||
    model.events.length > 0 ||
    rockTarget.active() ||
    hullAlert.presence(now) > 0
  ) {
    noteHudEngaged(now);
  }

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
    height: crewRosterHeight(layout.roster, crewRosterRows(model.crew, layout.compact).length),
  };
  glass.length = 0;
  glass.push(layout.pilot, layout.objective, rosterRect);
  const alertPresence = hullAlert.presence(now);
  const alertRect = hullAlert.place(layout, hudViewport.width);
  if (alertPresence > 0) {
    glass.push(alertRect);
  }
  const alertDrop = alertPresence * (alertRect.height + ALERT_GAP);
  spiderThreats.bodies = getSpiderField().spiders;
  meteorThreats.bodies = getWorldCampaign()?.meteors ?? NO_METEORS;
  rockThreats.bodies = roids;
  damage.observe(
    {
      position: ship.position,
      r: ship.r,
      health: model.pilot.health,
      alive: model.pilot.alive,
    },
    threats,
    now
  );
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
  if (alertPresence > 0) {
    panels.push(alertRect);
  }

  ctx.save();
  try {
    ctx.scale(scale, scale);
    damage.drawFrame(
      ctx,
      hudViewport,
      model.pilot.health / model.pilot.maxHealth,
      model.pilot.alive,
      now
    );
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

    rockTarget.draw(
      ctx,
      project,
      canvasManager.presentedWorldScale() / scale,
      panels,
      layout.compact ? layout.topClusterBottom : 0,
      layout.compact,
      now
    );

    const others = players.filter((player) => player.id !== local.id);
    const pxPerWorld = Math.max(1e-6, canvasManager.presentedWorldScale());
    radarView.halfWidth = viewport.width / 2 / pxPerWorld;
    radarView.halfHeight = viewport.height / 2 / pxPerWorld;
    drawMiniMap(ctx, layout, ship, roids, loot, pickups, others, radarView, now);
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
      fx,
      layout.compact,
      now,
      clearance.level(OBJECTIVE_GLASS)
    );
    drawCrewRoster(ctx, layout, model.crew, now, motion.points(), clearance.level(ROSTER_GLASS));
    drawEventLine(ctx, layout, model.events[0], motion.eventIn(now), alertDrop, now);
    hullAlert.draw(
      ctx,
      layout,
      hudViewport.width,
      model.pilot,
      motion,
      canvasManager.camera.allowsMotion(),
      clearance.level(ALERT_GLASS),
      now
    );
    // Nothing sits beside a payout: notices wait until it has landed.
    if (!hudPayoffQuiet(now)) {
      drawToast(ctx, layout, model.toast, motion.toastIn(now), alertDrop, hudViewport.width);
    }
    // Crew tags and flying rewards ride above the panels: a partner under the build order keeps
    // their name, and a reward visibly lands in the counter.
    tags.draw(
      ctx,
      players,
      model.crew,
      local.id,
      project,
      canvasManager.presentedWorldScale() / scale,
      hudViewport,
      panels,
      damage,
      layout.compact,
      now
    );
    pilotPanelAnchors(layout.pilot, layout.compact, anchors);
    payoffSafe.x = 0;
    payoffSafe.y = layout.topClusterBottom + 8;
    payoffSafe.width = hudViewport.width;
    payoffSafe.height = Math.max(40, layout.controls.y - 8 - payoffSafe.y);
    fx.draw(ctx, project, anchors, payoffSafe, anchors.counterPx, layout.compact, now);
  } finally {
    ctx.restore();
  }
}
