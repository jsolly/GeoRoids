import { METEOR } from '../../../shared/meteors';
import { SPIDER } from '../../../shared/terrainSpider';
import type { LootData } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { fallingMeteors } from '../../network/meteorField';
import { worldFurnaces } from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { readFieldHints } from '../../ui/fieldHint';
import { canvasManager } from '../canvasSurface';
import { collisionCourse } from '../collisionCourse';
import { crewCallsigns } from '../crewCallsigns';
import { localHit } from '../localHit';
import { drawCrewHaul, resetCrewHaul } from './crewHaul';
import { CrewRows, crewRosterHeight, drawCrewRoster } from './crewRoster';
import { beginEdgeMarkers, drawEdgeMarkers } from './edgeMarkers';
import { drawEventLine, drawToast, eventLineRect, toastRect } from './eventLine';
import { HUD_ARRIVAL, HudArrival } from './hudArrival';
import { type HudThreatSet, PanelClearance } from './hudClearance';
import { HudDamage } from './hudDamage';
import { HudFx, type HudFxShip, type HudHull, hudPayoffQuiet, noteHudEngaged } from './hudFx';
import { HudLabels, LABEL_RANK } from './hudLabels';
import type { HudLayout, HudPanels } from './hudLayout';
import { readHudModel } from './hudModel';
import { HudMotion } from './hudMotion';
import type { HudCover, HudRect } from './hudStyle';
import { HullAlert } from './hullAlert';
import { IncomingAlert } from './incomingAlert';
import { drawLosses } from './lossFigure';
import { drawMiniMap, radarScanners, resetRadar } from './minimap';
import { ObjectiveCard } from './objectiveCard';
import { drawPilotPanel, pilotPanelAnchors, pilotPanelFold } from './pilotPanel';
import { RockTarget } from './rockTarget';
import { ShipTags } from './shipTags';
import { ThreatWarning } from './threatWarning';
import { requestWorldLabels } from './worldLabels';

const motion = new HudMotion();
const arrival = new HudArrival();
const fx = new HudFx();
const damage = new HudDamage();
const tags = new ShipTags();
const hullAlert = new HullAlert();
const incoming = new IncomingAlert();
const warning = new ThreatWarning();
const rockTarget = new RockTarget();
const buildOrder = new ObjectiveCard();
const crewRows = new CrewRows();
const labels = new HudLabels();
const anchors = { points: { x: 0, y: 0 }, ore: { x: 0, y: 0 }, counterPx: 16 };
const fxShip: HudFxShip = { position: { x: 0, y: 0 }, intake: null, gathering: undefined };
/** Loose ore this close to the hull is about to be picked up, in world units. */
const PICKUP_REACH = 110;
const payoffSafe: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const clearance = new PanelClearance();
const pilotRect: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const orderSlot: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const panels: HudRect[] = [];
/** The opaque chrome a crewmate can be hidden behind; `panels` is the ground words keep clear of. */
const covers: HudCover[] = [];
/** The panels whose glass clears over a threat, in `PanelClearance` order. */
const glass: HudRect[] = [];
const PILOT_GLASS = 0;
const OBJECTIVE_GLASS = 1;
const ROSTER_GLASS = 2;
/** The gap between the top call-out and the line it pushes down. */
const ALERT_GAP = 10;
// Spiders vary in size; the HUD clears for the largest so no leg hides under a panel.
const SPIDER_REACH = SPIDER.HIT_RADIUS * 1.38;
const spiderThreats: HudThreatSet = { bodies: [], radius: SPIDER_REACH };
const meteorThreats: HudThreatSet = { bodies: [], radius: METEOR.radius };
const rockThreats: HudThreatSet = { bodies: [], radius: 0 };
const threats: readonly HudThreatSet[] = [spiderThreats, meteorThreats, rockThreats];
/** A crewmate under a panel clears it too: the glass never hides the crew. */
const crewShips: HudThreatSet = { bodies: [], radius: 0, crew: true };
const seenThrough: readonly HudThreatSet[] = [...threats, crewShips];
const hudViewport = { width: 0, height: 0 };
const radarView = { halfWidth: 0, halfHeight: 0 };
/** Your own ring's radius, as `ShipTags` draws it: the shares of the hull and its least size. */
const OWN_RING = { share: 1.35, phone: 17, desktop: 20 } as const;

/** Names step back for this long after a blow on the pilot, then come back over the rest. */
const HUSH_MS = 1000;
const HUSH_END_MS = 1700;

/** 0..1 how much the pilot has just been hit: every other word on the playfield waits. */
function underFire(now: number): number {
  const age = now - localHit.at();
  return Math.max(0, Math.min(1, (HUSH_END_MS - age) / (HUSH_END_MS - HUSH_MS)));
}

/** Forget the HUD's rolling numbers and trails when a session ends. */
export function resetHud(): void {
  motion.reset();
  arrival.reset();
  fx.reset();
  damage.reset();
  tags.reset();
  hullAlert.reset();
  incoming.reset();
  warning.reset();
  resetCrewHaul();
  rockTarget.reset();
  buildOrder.reset();
  crewRows.reset();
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
 * The in-play HUD, painted on the HUD canvas after the world: the warning before a crash first,
 * so it owns the edge of the screen, then the off-screen partner markers and the mining readout
 * (under the panels), then the radar, the pilot panel, the build order, the crew roster, the top
 * call-out, the event line and notices.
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
  const orb = loot.find(
    ({ position }) =>
      Math.hypot(position.x - ship.position.x, position.y - ship.position.y) < PICKUP_REACH
  );
  if (orb) {
    fxShip.gathering = orb.mineral;
  }
  fx.observe(model, fxShip, now);
  motion.observe(model, now, fx.heldPoints());
  arrival.observe(now);
  const fielded = arrival.has(HUD_ARRIVAL.field, now);
  const objective = fx.buildOrder(model.objective, now);
  const laden = model.pilot.tow !== null || model.pilot.cargo > 0;
  buildOrder.observe(objective, model.pilot.tow?.material ?? null, fx.orderKinds(), now);
  hullAlert.observe(model.pilot, now);
  const crash = collisionCourse.imminent();
  incoming.observe(crash, ship.position, model.pilot.alive, hullAlert.presence(now) > 0, now);
  warning.listen(crash, collisionCourse.dodgedAt(), ship.position, now);
  rockTarget.observe(roids, now);
  if (
    model.pilot.tow !== null ||
    model.pilot.downed ||
    model.crew.some((member) => member.downed) ||
    model.events.length > 0 ||
    rockTarget.active() ||
    hullAlert.presence(now) > 0 ||
    incoming.presence(now) > 0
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

  const crew = crewRows.read(model.crew, layout.roster.maxRows, now);
  const rosterRect = {
    x: layout.roster.x,
    y: layout.roster.y,
    width: layout.roster.width,
    height: crewRosterHeight(layout.roster, crew.length),
  };
  const fold = pilotPanelFold(layout.compact, motion.statusRow());
  Object.assign(pilotRect, layout.pilot);
  pilotRect.height -= fold;
  Object.assign(orderSlot, layout.objective);
  if (!layout.compact) {
    // The build order hangs from the pilot panel and closes up with it.
    orderSlot.y -= fold;
  }
  glass.length = 0;
  const objectiveRect = buildOrder.place(orderSlot, layout.compact);
  glass.push(pilotRect, objectiveRect, rosterRect);
  // One plate at the top: the call before a crash takes the hull's place while it is up.
  const called = incoming.presence(now);
  const alertPresence = Math.max(called, hullAlert.presence(now));
  const alertRect = (called > 0 ? incoming : hullAlert).place(layout);
  // Notices step clear of the call-out for as long as any of it shows, never sliding through it.
  const alertDrop = alertPresence > 0 ? alertRect.height + ALERT_GAP : 0;
  spiderThreats.bodies = getSpiderField().spiders;
  meteorThreats.bodies = fallingMeteors();
  rockThreats.bodies = roids;
  crewShips.bodies = players
    .filter((player) => player.id !== local.id && !player.ship.exploding)
    .map(({ ship: { position, r } }) => ({ position, r }));
  damage.observe(
    {
      position: ship.position,
      r: ship.r,
      maxHealth: model.pilot.maxHealth,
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
    seenThrough,
    fx.fillingOrder(now) ? OBJECTIVE_GLASS : -1,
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
  // On an upright phone the call before a crash has the band to itself: the storm's clock can wait.
  const shared = layout.compact && layout.callout.y > layout.pilot.y;
  const eventShown = !shared || called === 0;
  const eventDrop = layout.compact && (called > 0 || !shared) ? 0 : alertDrop;
  const shown: HudPanels = {
    pilot: pilotRect,
    objective: objectiveRect,
    roster: rosterRect,
    event: eventShown ? eventLineRect(ctx, layout, event, eventDrop) : null,
    callout: alertPresence > 0 ? alertRect : null,
    // Nothing sits beside a payout: notices wait until it has landed.
    notificationY: hudPayoffQuiet(now)
      ? null
      : toastRect(ctx, layout, model.toast, alertDrop, hudViewport.width),
    miniMap: radarRect,
    mineralKey: radarScanners(ship, others).length > 0 ? layout.mineralKey : null,
    controls: layout.controls,
    prompt: readFieldHints().length > 0 ? layout.prompt : null,
    rescue: model.pilot.downed ? layout.rescue : null,
  };
  panels.length = 0;
  for (const panel of Object.values(shown)) {
    if (panel) {
      panels.push(panel);
    }
  }
  covers.length = 0;
  // Not the build order: it stands aside for a ship under it (`ObjectiveCard`).
  covers.push(pilotRect, rosterRect, ...layout.lowerCover);
  for (const cover of [shown.mineralKey, shown.rescue, shown.callout]) {
    if (cover) {
      covers.push(cover);
    }
  }
  // A build order that has stood aside gives its ground to the name of the crewmate under it.
  const orderAside = clearance.level(OBJECTIVE_GLASS) > 0.5;
  labels.begin(
    orderAside ? panels.filter((panel) => panel !== objectiveRect) : panels,
    underFire(now)
  );
  if (orderAside) {
    labels.reserve(
      objectiveRect.x + objectiveRect.width / 2,
      objectiveRect.y + objectiveRect.height / 2,
      objectiveRect.width,
      objectiveRect.height,
      LABEL_RANK.oreGain
    );
  }
  const worldScale = canvasManager.presentedWorldScale() / scale;
  const ownRing = Math.max(
    ship.r * worldScale * OWN_RING.share,
    layout.compact ? OWN_RING.phone : OWN_RING.desktop
  );

  ctx.save();
  try {
    ctx.scale(scale, scale);
    hullAlert.drawEdge(ctx, hudViewport, model.pilot);
    warning.drawFrame(ctx, hudViewport, crash, ship.position, now);
    beginEdgeMarkers();
    warning.drawThreats(
      ctx,
      labels,
      collisionCourse.threats(),
      project,
      ship.position,
      worldScale,
      hudViewport,
      panels,
      ownRing,
      incoming.counting(),
      layout.compact,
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
    arrival.slide(ctx, pilotRect, hudViewport.width, HUD_ARRIVAL.pilot, now, () => {
      drawPilotPanel(
        ctx,
        pilotRect,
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
        orderSlot,
        objective,
        layout.compact,
        now,
        clearance.level(OBJECTIVE_GLASS)
      );
    });
    arrival.slide(ctx, rosterRect, hudViewport.width, HUD_ARRIVAL.roster, now, () => {
      drawCrewRoster(ctx, layout, crew, now, clearance.level(ROSTER_GLASS));
    });
    drawEventLine(ctx, layout, event, shown.event, motion.eventIn(now), now);
    hullAlert.draw(
      ctx,
      layout,
      model.pilot,
      motion,
      canvasManager.camera.allowsMotion(),
      called > 0,
      now
    );
    incoming.draw(ctx, layout, canvasManager.camera.allowsMotion(), now);
    drawToast(ctx, layout, model.toast, shown.notificationY, motion.toastIn(now));
    drawCrewHaul(ctx, layout, hudViewport, objectiveRect, project, alertDrop, now);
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
        layout.compact,
        now
      );
      drawLosses(
        ctx,
        labels,
        project,
        ship,
        ownRing,
        damage.hitBearing(),
        canvasManager.camera.allowsMotion(),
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
          covers,
          compact: layout.compact,
        },
        players,
        roids,
        loot,
        ship.position,
        laden,
        now
      );
    }
    pilotPanelAnchors(ctx, pilotRect, motion.points(), layout.compact, anchors);
    const hulls: HudHull[] = [];
    if (fx.earning(now)) {
      for (const player of [local, ...others]) {
        if (!player.ship.exploding) {
          const at = { x: 0, y: 0 };
          project(at, player.ship.position);
          hulls.push({ ...at, r: player === local ? ownRing : player.ship.r * worldScale });
        }
      }
    }
    payoffSafe.x = 0;
    payoffSafe.y = layout.topClusterBottom + 8;
    payoffSafe.width = hudViewport.width;
    payoffSafe.height = Math.max(40, layout.controls.y - 8 - payoffSafe.y);
    fx.draw(
      ctx,
      labels,
      project,
      anchors,
      (kind) => buildOrder.cell(orderSlot, kind, layout.compact),
      (playerId) => others.find((player) => player.id === playerId)?.ship.position ?? null,
      hulls,
      payoffSafe,
      anchors.counterPx,
      layout.compact,
      now
    );
    labels.paint(ctx, hudViewport, now);
  } finally {
    ctx.restore();
  }
}
