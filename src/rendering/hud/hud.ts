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
import type { BlowSources } from '../blowBearing';
import { canvasManager } from '../canvasSurface';
import { collisionCourse } from '../collisionCourse';
import { crewCallsigns } from '../crewCallsigns';
import { localHit } from '../localHit';
import { drawCrewHaul, resetCrewHaul } from './crewHaul';
import { CrewRows, crewRosterHeight, drawCrewRoster } from './crewRoster';
import { beginEdgeMarkers, drawEdgeMarkers } from './edgeMarkers';
import { drawEventChip, drawToast, eventChipRect, toastRect } from './eventLine';
import { HUD_ARRIVAL, HudArrival } from './hudArrival';
import { HudDamage } from './hudDamage';
import { HudFx, type HudFxShip, type HudHull, hudPayoffQuiet, noteHudEngaged } from './hudFx';
import { HudLabels } from './hudLabels';
import type { HudLayout, HudPanels } from './hudLayout';
import { HULL_CRITICAL, readHudModel } from './hudModel';
import { HudMotion } from './hudMotion';
import type { HudCover, HudRect } from './hudStyle';
import { drawLosses } from './lossFigure';
import { drawMiniMap, radarScanners, resetRadar } from './minimap';
import { ObjectiveCard } from './objectiveCard';
import { drawPilotPanel, pilotPanelAnchors, pilotPanelFold } from './pilotPanel';
import { RockTarget } from './rockTarget';
import { ShipTags } from './shipTags';
import { ThreatMarks } from './threatMarks';
import { requestWorldLabels } from './worldLabels';

const motion = new HudMotion();
const arrival = new HudArrival();
const fx = new HudFx();
const damage = new HudDamage();
const tags = new ShipTags();
const threatMarks = new ThreatMarks();
const rockTarget = new RockTarget();
const buildOrder = new ObjectiveCard();
const crewRows = new CrewRows();
const labels = new HudLabels();
const anchors = { points: { x: 0, y: 0 }, ore: { x: 0, y: 0 }, counterPx: 16 };
const fxShip: HudFxShip = { position: { x: 0, y: 0 }, intake: null, gathering: undefined };
/** Loose ore this close to the hull is about to be picked up, in world units. */
const PICKUP_REACH = 110;
const payoffSafe: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const pilotRect: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const orderSlot: HudRect = { x: 0, y: 0, width: 0, height: 0 };
const panels: HudRect[] = [];
/** What a crewmate can be hidden behind: every panel, and the pads and the radar themselves. */
const covers: HudCover[] = [];
// Spiders vary in size; the largest is what can strike.
const SPIDER_REACH = SPIDER.HIT_RADIUS * 1.38;
const spiderThreats: BlowSources = { bodies: [], radius: SPIDER_REACH };
const meteorThreats: BlowSources = { bodies: [], radius: METEOR.radius };
const rockThreats: BlowSources = { bodies: [], radius: 0 };
const threats: readonly BlowSources[] = [spiderThreats, meteorThreats, rockThreats];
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
  threatMarks.reset();
  resetCrewHaul();
  rockTarget.reset();
  buildOrder.reset();
  crewRows.reset();
  labels.reset();
  crewCallsigns.reset();
  resetRadar();
}

/** The title's launch is flying the pilot in: the HUD makes its entrance once it lands. */
export function holdHud(): void {
  arrival.hold();
}

/**
 * The in-play HUD, painted on the HUD canvas after the world. Every panel is solid and keeps to a
 * corner. The marks of what is about to strike take their ground first, then the off-screen partner
 * markers and the mining readout (under the panels), then the radar, the pilot panel, the build
 * order, the crew roster, the world event's chip and notices, and last the words on the playfield,
 * which one layout (`HudLabels`) places clear of all of it.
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
  const crash = collisionCourse.imminent();
  threatMarks.listen(crash, collisionCourse.dodgedAt(), ship.position, now);
  rockTarget.observe(roids, now);
  if (
    model.pilot.tow !== null ||
    model.pilot.downed ||
    model.crew.some((member) => member.downed) ||
    model.events.length > 0 ||
    rockTarget.active() ||
    crash !== undefined ||
    model.pilot.health / model.pilot.maxHealth < HULL_CRITICAL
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
  const fold = pilotPanelFold(layout.compact, motion.towRow());
  Object.assign(pilotRect, layout.pilot);
  pilotRect.height -= fold;
  Object.assign(orderSlot, layout.objective);
  if (!layout.compact) {
    // The build order hangs from the pilot panel and closes up with it.
    orderSlot.y -= fold;
  }
  const objectiveRect = buildOrder.place(ctx, orderSlot, layout.compact);
  spiderThreats.bodies = getSpiderField().spiders;
  meteorThreats.bodies = fallingMeteors();
  rockThreats.bodies = roids;
  damage.observe(
    {
      position: ship.position,
      r: ship.r,
      maxHealth: model.pilot.maxHealth,
    },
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
    pilot: pilotRect,
    objective: objectiveRect,
    roster: rosterRect,
    event: eventChipRect(ctx, layout, event, objectiveRect),
    // Nothing sits beside a payout or in the way of a blow: notices wait until it is over.
    notificationY:
      crash !== undefined || hudPayoffQuiet(now)
        ? null
        : toastRect(ctx, layout, model.toast, hudViewport.width),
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
  covers.push(...layout.lowerCover);
  for (const cover of [
    pilotRect,
    objectiveRect,
    rosterRect,
    shown.event,
    shown.notificationY,
    shown.mineralKey,
    shown.rescue,
  ]) {
    if (cover) {
      covers.push(cover);
    }
  }
  labels.begin(panels, underFire(now));
  const worldScale = canvasManager.presentedWorldScale() / scale;
  const ownRing = Math.max(
    ship.r * worldScale * OWN_RING.share,
    layout.compact ? OWN_RING.phone : OWN_RING.desktop
  );

  const crewOnScreen = others
    .filter((player) => !player.ship.exploding)
    .map((player) => {
      const at = { x: 0, y: 0 };
      project(at, player.ship.position);
      return at;
    });

  ctx.save();
  try {
    ctx.scale(scale, scale);
    damage.drawPulse(ctx, hudViewport, now);
    beginEdgeMarkers();
    threatMarks.place(
      labels,
      collisionCourse.threats(),
      project,
      ship.position,
      worldScale,
      hudViewport,
      panels,
      crewOnScreen,
      ownRing,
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
      drawPilotPanel(ctx, pilotRect, model.pilot, motion, fx, crash, layout.compact, now);
    });
    arrival.slide(ctx, objectiveRect, hudViewport.width, HUD_ARRIVAL.objective, now, () => {
      buildOrder.draw(ctx, orderSlot, objective, layout.compact, now);
    });
    arrival.slide(ctx, rosterRect, hudViewport.width, HUD_ARRIVAL.roster, now, () => {
      drawCrewRoster(ctx, layout, crew, now);
    });
    drawEventChip(ctx, layout, event, shown.event, motion.eventIn(now), now);
    drawToast(ctx, layout, model.toast, shown.notificationY, motion.toastIn(now));
    drawCrewHaul(ctx, layout, hudViewport, objectiveRect, project, crash !== undefined, now);
    // The marks of a coming blow stand over the panels they wait beside. Crew rings and flying
    // rewards ride above the panels, so a reward visibly lands in the counter; every word on the
    // playfield then takes its place in one layout.
    threatMarks.draw(ctx, labels, ownRing, layout.compact, now);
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
    pilotPanelAnchors(pilotRect, layout.compact, anchors);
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
