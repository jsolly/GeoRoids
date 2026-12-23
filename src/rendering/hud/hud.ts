import { SPIDER } from '../../../shared/terrainSpider';
import type { LootData } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { getWorldCampaign } from '../../network/worldCampaign';
import { worldFurnaces } from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { readFieldHints } from '../../ui/fieldHint';
import { canvasManager } from '../canvasSurface';
import { crewCallsigns } from '../crewCallsigns';
import { crewRosterHeight, crewRosterRows, drawCrewRoster } from './crewRoster';
import { drawEdgeMarkers } from './edgeMarkers';
import { drawEventLine, drawToast, eventLineRect, toastRect } from './eventLine';
import { HUD_ARRIVAL, HudArrival } from './hudArrival';
import { type HudThreat, type HudThreatSet, PanelClearance } from './hudClearance';
import { HudDamage } from './hudDamage';
import { HudFx, type HudFxShip, hudPayoffQuiet, noteHudEngaged } from './hudFx';
import { HudLabels } from './hudLabels';
import type { HudLayout, HudPanels } from './hudLayout';
import { readHudModel } from './hudModel';
import { HudMotion } from './hudMotion';
import type { HudCover, HudRect } from './hudStyle';
import { HullAlert } from './hullAlert';
import { drawMiniMap, radarScanners, resetRadar } from './minimap';
import { ObjectiveCard } from './objectiveCard';
import { drawPilotPanel, pilotPanelAnchors } from './pilotPanel';
import { RockTarget } from './rockTarget';
import { ShipTags } from './shipTags';
import { requestWorldLabels } from './worldLabels';

const motion = new HudMotion();
const arrival = new HudArrival();
const fx = new HudFx();
const damage = new HudDamage();
const tags = new ShipTags();
const hullAlert = new HullAlert();
const rockTarget = new RockTarget();
const buildOrder = new ObjectiveCard();
const labels = new HudLabels();
/** A load this close to its furnace opens the build order. */
const ARRIVAL_RANGE = 700;
const anchors = { points: { x: 0, y: 0 }, ore: { x: 0, y: 0 }, counterPx: 16 };
const fxShip: HudFxShip = { position: { x: 0, y: 0 }, intake: null };
const payoffSafe: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const clearance = new PanelClearance();
const panels: HudRect[] = [];
/** The opaque chrome a crewmate can be hidden behind; `panels` is the ground words keep clear of. */
const covers: HudCover[] = [];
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
  arrival.reset();
  fx.reset();
  damage.reset();
  tags.reset();
  hullAlert.reset();
  rockTarget.reset();
  buildOrder.reset();
  labels.reset();
  clearance.reset();
  crewCallsigns.reset();
  resetRadar();
}

/** The title's launch is flying the pilot in: the HUD makes its entrance once it lands. */
export function holdHud(): void {
  arrival.hold();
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
  arrival.observe(now);
  const fielded = arrival.has(HUD_ARRIVAL.field, now);
  const objective = fx.buildOrder(model.objective, now);
  const laden = model.pilot.tow !== null || model.pilot.cargo > 0;
  const hearth = worldFurnaces.nearest(ship.position);
  const arriving =
    laden &&
    Math.hypot(hearth.position.x - ship.position.x, hearth.position.y - ship.position.y) <
      hearth.radius + ARRIVAL_RANGE;
  // The list the load came in under stays open until its payout lands in it.
  buildOrder.observe(objective, arriving || fx.orderHeld(), now);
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
    height: crewRosterHeight(layout.roster, crewRosterRows(model.crew).length),
  };
  glass.length = 0;
  const objectiveRect = buildOrder.place(layout.objective, layout.compact);
  glass.push(layout.pilot, objectiveRect, rosterRect);
  const alertPresence = hullAlert.presence(now);
  const alertRect = hullAlert.place(layout, hudViewport.width);
  if (alertPresence > 0) {
    glass.push(alertRect);
  }
  // Notices step clear of the call-out for as long as any of it shows, never sliding through it.
  const alertDrop = alertPresence > 0 ? alertRect.height + ALERT_GAP : 0;
  spiderThreats.bodies = getSpiderField().spiders;
  meteorThreats.bodies = getWorldCampaign()?.meteors ?? NO_METEORS;
  rockThreats.bodies = roids;
  damage.observe(
    {
      position: ship.position,
      r: ship.r,
      health: model.pilot.health,
      maxHealth: model.pilot.maxHealth,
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

  const others = players.filter((player) => player.id !== local.id);
  const event = model.events[0];
  const radarPad = 8;
  const radarRect: HudRect = {
    x: layout.miniMap.x - radarPad,
    y: layout.miniMap.y - radarPad - 12,
    width: layout.miniMap.size + radarPad * 2,
    height: layout.miniMap.size + radarPad * 2 + 12,
  };
  const shown: HudPanels = {
    pilot: layout.pilot,
    objective: objectiveRect,
    roster: rosterRect,
    event: eventLineRect(ctx, layout, event, alertDrop),
    // Nothing sits beside a payout: notices wait until it has landed.
    notificationY: hudPayoffQuiet(now)
      ? null
      : toastRect(ctx, layout, model.toast, alertDrop, hudViewport.width),
    miniMap: radarRect,
    mineralKey: radarScanners(ship, others).length > 0 ? layout.mineralKey : null,
    controls: layout.controls,
    prompt: readFieldHints().length > 0 ? layout.prompt : null,
  };
  panels.length = 0;
  for (const panel of Object.values(shown)) {
    if (panel) {
      panels.push(panel);
    }
  }
  covers.length = 0;
  covers.push(layout.pilot, objectiveRect, rosterRect, ...layout.lowerCover);
  if (shown.mineralKey) {
    covers.push(shown.mineralKey);
  }
  if (alertPresence > 0) {
    panels.push(alertRect);
    covers.push(alertRect);
  }
  labels.begin(panels);
  const worldScale = canvasManager.presentedWorldScale() / scale;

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
    if (fielded) {
      drawEdgeMarkers(
        ctx,
        labels,
        model.markers,
        project,
        ship.position,
        hudViewport,
        worldScale,
        panels,
        covers,
        layout.compact,
        now
      );
    }

    rockTarget.draw(
      ctx,
      labels,
      model.crew,
      project,
      worldScale,
      panels,
      layout.compact ? layout.topClusterBottom : 0,
      layout.compact,
      now
    );

    const pxPerWorld = Math.max(1e-6, canvasManager.presentedWorldScale());
    radarView.halfWidth = viewport.width / 2 / pxPerWorld;
    radarView.halfHeight = viewport.height / 2 / pxPerWorld;
    arrival.slide(ctx, radarRect, hudViewport.width, HUD_ARRIVAL.radar, now, () => {
      drawMiniMap(
        ctx,
        layout,
        ship,
        { roids, loot, pickups },
        others,
        model.markers,
        { towing: model.pilot.tow !== null, laden },
        radarView,
        now
      );
    });
    arrival.slide(ctx, layout.pilot, hudViewport.width, HUD_ARRIVAL.pilot, now, () => {
      drawPilotPanel(
        ctx,
        layout.pilot,
        model.pilot,
        motion,
        fx,
        { rock: rockTarget.mining(now), streak: rockTarget.streak(now) },
        layout.compact,
        now,
        clearance.level(PILOT_GLASS)
      );
    });
    arrival.slide(ctx, objectiveRect, hudViewport.width, HUD_ARRIVAL.objective, now, () => {
      buildOrder.draw(
        ctx,
        layout.objective,
        objective,
        model.pilot.tow?.material ?? null,
        layout.compact,
        now,
        clearance.level(OBJECTIVE_GLASS)
      );
    });
    arrival.slide(ctx, rosterRect, hudViewport.width, HUD_ARRIVAL.roster, now, () => {
      drawCrewRoster(ctx, layout, model.crew, now, clearance.level(ROSTER_GLASS));
    });
    drawEventLine(ctx, layout, event, shown.event, motion.eventIn(now), now);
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
    drawToast(ctx, layout, model.toast, shown.notificationY, motion.toastIn(now));
    // Crew rings and flying rewards ride above the panels, so a reward visibly lands in the
    // counter; every word on the playfield then takes its place in one layout.
    if (fielded) {
      tags.draw(
        ctx,
        players,
        model.crew,
        local.id,
        project,
        worldScale,
        hudViewport,
        covers,
        labels,
        damage,
        alertPresence > 0,
        layout.compact,
        now
      );
      requestWorldLabels(
        {
          ctx,
          labels,
          project,
          worldScale,
          viewport: hudViewport,
          compact: layout.compact,
        },
        players,
        roids,
        loot,
        ship.position,
        now
      );
    }
    pilotPanelAnchors(layout.pilot, layout.compact, anchors);
    payoffSafe.x = 0;
    payoffSafe.y = layout.topClusterBottom + 8;
    payoffSafe.width = hudViewport.width;
    payoffSafe.height = Math.max(40, layout.controls.y - 8 - payoffSafe.y);
    fx.draw(ctx, labels, project, anchors, payoffSafe, anchors.counterPx, layout.compact, now);
    labels.paint(ctx, hudViewport, now);
  } finally {
    ctx.restore();
  }
}
