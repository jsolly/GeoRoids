import { DOCK_ARM, TOWN_DECK_RADIUS, TOWN_HEARTH, townDockArms } from '../../../shared/furnaces';
import { METEOR } from '../../../shared/meteors';
import { SPIDER } from '../../../shared/terrainSpider';
import type { LootData, Position } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import type { Roid } from '../../entities/roid/Roid';
import { fallingMeteors } from '../../network/meteorField';
import { worldFurnaces } from '../../network/worldExploration';
import { getSpiderField } from '../../physics/terrain/spiderSession';
import { readFieldHints } from '../../ui/fieldHint';
import { radarTipUp } from '../../ui/radarTip';
import type { BlowSources } from '../blowBearing';
import { blowForecast } from '../blowForecast';
import { canvasManager } from '../canvasSurface';
import { crewCallsigns } from '../crewCallsigns';
import { crewLosses } from '../crewLosses';
import { HULL_CRITICAL, localHit } from '../localHit';
import { ownLoss } from '../ownLoss';
import { flightZoom } from '../playfieldCamera';
import { HULL_RING_REACH } from './contourRings';
import { drawCrewHaul, resetCrewHaul } from './crewHaul';
import { CrewRows, crewRosterHeight, drawCrewRoster } from './crewRoster';
import { beginEdgeMarkers, drawEdgeMarkers, panelCovering, resetEdgeMarkers } from './edgeMarkers';
import { drawEventChip, drawToast, eventChipRect, toastRect } from './eventLine';
import { HUD_ARRIVAL, HudArrival } from './hudArrival';
import { HudDamage } from './hudDamage';
import { HudFx, type HudFxShip, type HudHull, hudPayoffQuiet, noteHudEngaged } from './hudFx';
import { HudLabels } from './hudLabels';
import { type HudLayout, type HudPanels, RADAR_CROWN } from './hudLayout';
import { readHudModel } from './hudModel';
import { HudMotion } from './hudMotion';
import { HudStrike } from './hudStrike';
import { HUD_INK, type HudCover, type HudRect, paintKeyGround } from './hudStyle';
import { drawLosses } from './lossFigure';
import { drawMiniMap, radarScanners, radarShown, resetRadar } from './minimap';
import { ObjectiveCard } from './objectiveCard';
import { drawPilotPanel, pilotPanelAnchors, pilotPanelFold } from './pilotPanel';
import { RockTarget } from './rockTarget';
import { type MustSee, SeeThrough } from './seeThrough';
import { ShipTags } from './shipTags';
import { ThreatMarks } from './threatMarks';
import { requestWorldLabels } from './worldLabels';

const motion = new HudMotion();
const arrival = new HudArrival();
const fx = new HudFx();
const damage = new HudDamage();
const strike = new HudStrike();
const tags = new ShipTags();
const threatMarks = new ThreatMarks();
const rockTarget = new RockTarget();
const buildOrder = new ObjectiveCard();
const crewRows = new CrewRows();
const labels = new HudLabels();
const seeThrough = new SeeThrough();
const anchors = { points: { x: 0, y: 0 }, ore: { x: 0, y: 0 }, counterPx: 16 };
const fxShip: HudFxShip = { position: { x: 0, y: 0 }, intake: null, gathering: undefined };
/** Loose ore this close to the hull is about to be picked up, in world units. */
const PICKUP_REACH = 110;
/** The page's tip about the radar, which ends level with it (`.radar-map-hint` in GameShell.svelte). */
const TIP = { width: 284, height: 32 } as const;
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
const radarView = { bounds: { left: 0, right: 0, top: 0, bottom: 0 }, reach: 0 };
const shipAt = { x: 0, y: 0 };
/** Pulses stand still at this phase of their beat while the pilot has motion off. */
const STILL = 0;
/** Your own ring's radius, as `ShipTags` draws it: the shares of the hull and its least size. */
const OWN_RING = { share: 1.35, phone: 17, desktop: 20 } as const;

/** Town Square with its longest arms: words that shout keep off it where they can. */
const TOWN_GROUND = {
  position: TOWN_HEARTH.position,
  r: TOWN_DECK_RADIUS + DOCK_ARM.length * townDockArms(Number.POSITIVE_INFINITY).modules,
};
/** A ship this near the page's tip about the radar puts it away, in HUD units. */
const TIP_ROOM = 48;

/** Names step back for this long after a blow on the pilot, then come back over the rest. */
const HUSH_MS = 1000;
const HUSH_END_MS = 1700;

/** 0..1 how much the pilot has just been hit: every other word on the playfield waits. */
function underFire(now: number): number {
  const age = now - localHit.at();
  return Math.max(0, Math.min(1, (HUSH_END_MS - age) / (HUSH_END_MS - HUSH_MS)));
}

/** The bodies no plate may hide, each with the outline it shows through one. */
function mustSee(
  others: readonly Player[],
  goal: { position: Position; radius: number } | null
): MustSee[] {
  const falling = fallingMeteors();
  const meteors = new Set(falling.map(({ id }) => id));
  return [
    ...falling.map(({ id, position, velocity, r }) => ({
      position,
      velocity,
      r,
      ink: HUD_INK.danger,
      danger: blowForecast.threat(id) !== undefined,
    })),
    ...blowForecast
      .threats()
      .filter(({ id }) => !meteors.has(id))
      .map(({ position, velocity, r }) => ({
        position,
        velocity,
        r,
        ink: HUD_INK.danger,
        danger: true,
      })),
    ...(goal ? [{ position: goal.position, r: goal.radius, ink: HUD_INK.furnace }] : []),
    ...others.flatMap(({ id, color, ship }) =>
      ship.exploding
        ? []
        : [
            {
              position: ship.position,
              velocity: ship.velocity,
              r: ship.r,
              ink: crewCallsigns.colorOf(id, color),
              ship,
            },
          ]
    ),
  ];
}

/** Whether something the pilot must see is behind the page's own keys, so they clear too. */
export function keysSeenThrough(): boolean {
  return seeThrough.of('controls').clear > 0;
}

/** What the call or the line after the pilot's own loss says on the screen now, or null. */
export function ownLossWords(now: number): string | null {
  return strike.ownLossWords(now);
}

/** Forget the HUD's rolling numbers and trails when a session ends. */
export function resetHud(): void {
  motion.reset();
  arrival.reset();
  fx.reset();
  damage.reset();
  strike.reset();
  crewLosses.reset();
  tags.reset();
  threatMarks.reset();
  resetCrewHaul();
  rockTarget.reset();
  buildOrder.reset();
  crewRows.reset();
  labels.reset();
  resetEdgeMarkers();
  seeThrough.reset();
  crewCallsigns.reset();
  resetRadar();
}

/** The title's launch is flying the pilot in: the HUD makes its entrance once it lands. */
export function holdHud(): void {
  arrival.hold();
}

/**
 * The in-play HUD, painted on the HUD canvas after the world. Every panel keeps to a corner, and is
 * solid until a danger, a goal or a crewmate passes behind it. The marks of what is about to strike take their ground first, then the off-screen partner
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
  now: number
): void {
  const ship = local.ship;
  const others = players.filter((player) => player.id !== local.id);
  crewLosses.observe(
    others.filter((player) => player.botRole === undefined),
    now
  );
  const model = readHudModel(
    local,
    players,
    roids,
    Date.now() + ship.furnaceClockOffsetMs,
    now,
    radarShown().range
  );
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
  strike.observe(model, now);
  motion.observe(model, now, fx.heldPoints());
  arrival.observe(now);
  const fielded = arrival.has(HUD_ARRIVAL.field, now);
  const objective = fx.buildOrder(model.objective, now);
  const laden = model.pilot.tow !== null || model.pilot.cargo > 0;
  buildOrder.observe(objective, model.pilot.tow?.material ?? null, fx.orderKinds(), now);
  const crash = blowForecast.next();
  /** The pilot's own loss is being told: nothing else speaks over it. */
  const telling = ownLoss.call(now) !== null;
  threatMarks.listen(crash, blowForecast.dodgedAt(), ship.position, now);
  rockTarget.observe(roids, now);
  if (
    model.pilot.tow !== null ||
    model.pilot.downed ||
    model.crew.some((member) => member.downed || member.loss !== null) ||
    model.events.length > 0 ||
    rockTarget.active() ||
    crash !== undefined ||
    telling ||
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
  const listed = new Set(crew.slice(0, layout.roster.maxRows).map(({ id }) => id));
  const fold = pilotPanelFold(layout.compact, motion.towRow());
  Object.assign(pilotRect, layout.pilot);
  pilotRect.height -= fold;
  Object.assign(orderSlot, layout.objective);
  if (!layout.compact) {
    // The build order hangs from the pilot panel and closes up with it.
    orderSlot.y -= fold;
  }
  const objectiveRect = buildOrder.place(orderSlot, layout.compact);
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
  const event = model.events[0];
  const radarRight = layout.miniMap.x + layout.miniMap.size;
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
    event: eventChipRect(ctx, layout, event, pilotRect),
    // Nothing sits beside a payout, the pilot's own loss or in the way of a blow: notices wait until it is over.
    notificationY:
      crash !== undefined || telling || hudPayoffQuiet(now)
        ? null
        : toastRect(ctx, layout, model.toast, hudViewport.width),
    miniMap: radarRect,
    mineralKey: radarScanners(ship, others).length > 0 ? layout.mineralKey : null,
    controls: layout.controls,
    prompt: readFieldHints().length > 0 ? layout.prompt : null,
    rescue: model.pilot.downed ? layout.rescue : null,
    tip: radarTipUp()
      ? { x: radarRight - TIP.width, y: layout.tipY, width: TIP.width, height: TIP.height }
      : null,
  };
  panels.length = 0;
  for (const panel of Object.values(shown)) {
    if (panel) {
      panels.push(panel);
    }
  }
  covers.length = 0;
  covers.push(...layout.keys, layout.radarGlass);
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
  const tipGround = {
    x: radarRight - TIP.width - TIP_ROOM,
    y: layout.tipY - TIP_ROOM,
    width: TIP.width + TIP_ROOM * 2,
    height: TIP.height + TIP_ROOM * 2,
  };
  const hush = underFire(now);
  const worldScale = canvasManager.presentedWorldScale() / scale;
  const ownRing = Math.max(
    ship.r * worldScale * OWN_RING.share,
    layout.compact ? OWN_RING.phone : OWN_RING.desktop
  );
  const hullShare = model.pilot.health / model.pilot.maxHealth;
  // Everything said at the ship stands outside the rings of a critical hull.
  const ownReach = ownRing * (hullShare < HULL_CRITICAL ? HULL_RING_REACH : 1);
  project(shipAt, ship.position);
  labels.begin(panels, hush, { ...shipAt, r: ownReach });

  const goal = laden ? worldFurnaces.nearest(ship.position) : null;
  seeThrough.observe(
    {
      pilot: pilotRect,
      objective: objectiveRect,
      roster: rosterRect,
      event: shown.event,
      radar: layout.radarGlass,
      controls: layout.controls,
    },
    mustSee(others, goal),
    project,
    worldScale,
    now
  );
  const moves = canvasManager.camera.allowsMotion();
  const beat = moves ? now : STILL;

  const crewOnScreen = others
    .filter((player) => !player.ship.exploding)
    .map((player) => {
      const at = { x: 0, y: 0 };
      project(at, player.ship.position);
      return at;
    });

  if (crewOnScreen.some(({ x, y }) => panelCovering(x, y, 0, [tipGround]) !== null)) {
    // Its words would lie over a ship or the name beside it.
    noteHudEngaged(now);
  }

  const dangersOnScreen = blowForecast.threats().map(({ position }) => {
    const at = { x: 0, y: 0 };
    project(at, position);
    return at;
  });
  const strikeBodies = [...crewOnScreen, ...dangersOnScreen].filter(
    ({ x }) => x > 0 && x < hudViewport.width
  );

  /** What a strike's words should cross the least of: the rocks, and Town Square with its arms. */
  const groundOnScreen = () =>
    [...roids, TOWN_GROUND].map(({ position, r }) => {
      const at = { x: 0, y: 0, r: r * worldScale };
      project(at, position);
      return at;
    });

  ctx.save();
  try {
    ctx.scale(scale, scale);
    damage.drawPulse(ctx, hudViewport, now);
    for (const key of layout.keys) {
      paintKeyGround(ctx, key, seeThrough.of('controls'));
    }
    beginEdgeMarkers();
    threatMarks.place(
      labels,
      blowForecast.threats(),
      project,
      ship.position,
      worldScale,
      hudViewport,
      panels,
      crewOnScreen,
      ownReach,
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
        layout.balance,
        listed,
        layout.compact,
        ownLoss.crewPulse(now, moves),
        beat
      );
    }

    rockTarget.draw(
      ctx,
      labels,
      project,
      worldScale,
      panels,
      layout.compact ? layout.topClusterBottom : 0,
      shipAt,
      layout.compact,
      now
    );

    radarView.bounds.left = ship.position.x - shipAt.x / worldScale;
    radarView.bounds.top = ship.position.y - shipAt.y / worldScale;
    radarView.bounds.right = radarView.bounds.left + hudViewport.width / worldScale;
    radarView.bounds.bottom = radarView.bounds.top + hudViewport.height / worldScale;
    radarView.reach =
      Math.max(viewport.width, viewport.height) / 2 / flightZoom(viewport.width, viewport.height);
    arrival.slide(ctx, radarRect, hudViewport.width, HUD_ARRIVAL.radar, now, () => {
      drawMiniMap(
        ctx,
        layout,
        ship,
        roids,
        others,
        model.markers,
        { towing: model.pilot.tow !== null, laden },
        buildOrder.wanted(),
        radarView,
        seeThrough.of('radar'),
        now,
        moves ? now : null
      );
    });
    arrival.slide(ctx, pilotRect, hudViewport.width, HUD_ARRIVAL.pilot, now, () => {
      drawPilotPanel(
        ctx,
        pilotRect,
        model.pilot,
        motion,
        fx,
        blowForecast.price(now),
        layout.compact,
        moves,
        now,
        seeThrough.of('pilot')
      );
    });
    arrival.slide(ctx, objectiveRect, hudViewport.width, HUD_ARRIVAL.objective, now, () => {
      buildOrder.draw(ctx, orderSlot, objective, layout.compact, now, seeThrough.of('objective'));
    });
    arrival.slide(ctx, rosterRect, hudViewport.width, HUD_ARRIVAL.roster, now, () => {
      drawCrewRoster(ctx, layout, crew, beat, seeThrough.of('roster'));
    });
    drawEventChip(
      ctx,
      layout,
      event,
      shown.event,
      motion.eventIn(now),
      now,
      seeThrough.of('event')
    );
    drawToast(ctx, layout, model.toast, shown.notificationY, motion.toastIn(now));
    const held = crash !== undefined || telling;
    drawCrewHaul(ctx, layout, hudViewport, objectiveRect, project, held, now);
    const drawStrike = () =>
      strike.draw(
        ctx,
        labels,
        layout,
        hudViewport,
        strikeBodies,
        { ...shipAt, r: ownReach },
        groundOnScreen,
        moves,
        now
      );
    if (!telling) {
      drawStrike();
    }
    // The marks of a coming blow stand over the panels they wait beside. Crew rings and flying
    // rewards ride above the panels, so a reward visibly lands in the counter; every word on the
    // playfield then takes its place in one layout.
    threatMarks.draw(ctx, labels, ownReach, layout.compact, now);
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
        hush,
        moves,
        layout.compact,
        now
      );
      if (!telling) {
        // The call says what the last blow took once it took the ship.
        drawLosses(
          ctx,
          labels,
          project,
          ship,
          ownReach,
          damage.hitBearing(),
          moves,
          layout.compact,
          now
        );
      }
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
        fx.paying(),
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
          if (
            player === local ||
            (at.x > 0 && at.x < hudViewport.width && at.y > 0 && at.y < hudViewport.height)
          ) {
            hulls.push({ ...at, r: player === local ? ownReach : player.ship.r * worldScale });
          }
        }
      }
    }
    payoffSafe.x = 0;
    payoffSafe.y = layout.topClusterBottom + 8;
    payoffSafe.width = hudViewport.width;
    // Side by side at the foot of a phone, the keys and the radar's north tab both bound it.
    const foot = layout.compact
      ? Math.min(layout.controls.y, layout.miniMap.y - RADAR_CROWN)
      : layout.controls.y;
    payoffSafe.height = Math.max(40, foot - 8 - payoffSafe.y);
    fx.draw(
      ctx,
      labels,
      project,
      { ...anchors, panels: [pilotRect, objectiveRect], goal: objectiveRect },
      (kind) => buildOrder.cell(orderSlot, kind, layout.compact),
      (playerId) => others.find((player) => player.id === playerId)?.ship.position ?? null,
      hulls,
      payoffSafe,
      anchors.counterPx,
      layout.compact,
      now
    );
    if (telling) {
      drawStrike();
    }
    labels.paint(ctx, hudViewport, now);
  } finally {
    ctx.restore();
  }
}
