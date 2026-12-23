import { SHIP } from '../../shared/constants/gameplay';
import type { LoadoutHost } from '../../shared/loadout';
import { loadoutScanReach } from '../../shared/loadoutStats';
import { isActiveScanner } from '../../shared/surveyScan';
import { getTerrainField } from '../../shared/terrainField';
import type { ContourLockState, ImpactEvent, Position } from '../../shared-types';
import { flushFrameSounds, playHullDamage } from '../audio/worldSounds';
import { clientPerformance } from '../diagnostics/performanceMetrics';
import { LootField } from '../entities/loot/LootField';
import { drawLootLabels } from '../entities/loot/lootRenderer';
import type { Player } from '../entities/player/Player';
import type { RoidBelt } from '../entities/roid/Roid';
import { clearAsteroidLatches, drawRoidsRelative } from '../entities/roid/roidRenderer';
import { drawSurveyProbes } from '../entities/roid/surveyProbeRenderer';
import { SatellitePickupManager } from '../entities/satellitePickup/SatellitePickupManager';
import { drawSatellitePickups } from '../entities/satellitePickup/satellitePickupRenderer';
import { drawHaulerHarpoonRelative, drawShipAtPosition } from '../entities/ship/shipRenderer';
import { shouldDrawShipHull } from '../entities/ship/shipUtils';
import { getWorldCampaign } from '../network/worldCampaign';
import { getWorldExploration, getWorldRemains, worldFurnaces } from '../network/worldExploration';
import { getContourBridges } from '../physics/terrain/contourBridgeSession';
import { findContourCapture } from '../physics/terrain/contourCapture';
import { getRolyPolys } from '../physics/terrain/rolyPolySession';
import { getSpiderField } from '../physics/terrain/spiderSession';
import { drawBeltEncounters, getBeltRecovery } from './beltRenderer';
import { drawCampaign } from './campaignRenderer';
import { canvasManager } from './canvasSurface';
import { drawCargoFullBadges } from './cargoHoldRenderer';
import { drawCargoOffloads } from './cargoOffloadRenderer';
import { drawContourBridges } from './contourBridgeRenderer';
import {
  drawContourLaserTicks,
  type LiveLaserSource,
  liveLaserPositions,
} from './contourLaserRenderer';
import { drawContourLayers } from './contourRenderer';
import { drawContourTrack } from './contourTrackRenderer';
import { crewCallsigns } from './crewCallsigns';
import { drawFurnaceLabels } from './furnaceRenderer';
import { drawHeadingCue } from './headingCueRenderer';
import { drawHud, resetHud } from './hud/hud';
import { hudLayoutForCanvas } from './hud/hudLayout';
import { widestViewZoom } from './playfieldCamera';
import { drawWorldRemains } from './remainsRenderer';
import { drawRicochetCourtLabels } from './ricochetCourtRenderer';
import { drawRolyPolys } from './rolyPolyRenderer';
import { drawRouteWaypoints } from './routeWaypoints';
import { SceneBuilder } from './scene/sceneBuilder';
import { drawShipHeadlights } from './shipLighting';
import { simpleScanNavigation } from './simpleScanNavigation';
import { drawSpiderDanger, drawTerrainSpiders } from './spiderRenderer';
import { drawSurgeRings } from './surgeRingRenderer';

/** Mineral Scan widens the view to the whole scanned disc plus this margin, where it can. */
const SCAN_VIEW_MARGIN = 1.15;

/**
 * Zoom out while the local Scout's scan pulse runs so the full scan area is visible. The long
 * side of the screen stops at the rocks the server sends (`widestViewZoom`), so on a screen
 * longer than `VIEW_REACH` over the scan's reach (1.6:1 for a Deep Array) the ends of the disc
 * across the short side run off screen. They are scanned and charted all the same.
 */
function scanCameraZoom(
  ship: Parameters<typeof isActiveScanner>[0] & LoadoutHost,
  width: number,
  height: number
) {
  if (!isActiveScanner(ship)) {
    return 1;
  }
  return Math.min(
    1,
    Math.max(
      widestViewZoom(width, height),
      Math.min(width, height) /
        2 /
        (loadoutScanReach(ship) * SCAN_VIEW_MARGIN * canvasManager.getPlayfieldScale())
    )
  );
}

const laserHosts: LiveLaserSource[] = [{ lasers: [] }];
const liveLaserScratch: Position[] = [];
const sceneBuilder = new SceneBuilder();
let lastSceneAt: number | null = null;

/** A rock broke in view: it holds briefly with its fissures blazing, then shatters, with a short camera kick and hit-stop. */
export function presentRockBreak(
  roid: Parameters<SceneBuilder['queueRockBreak']>[0],
  motion: Parameters<SceneBuilder['queueRockBreak']>[1],
  consumedByFurnace: boolean
): void {
  sceneBuilder.queueRockBreak(roid, motion, consumedByFurnace, performance.now());
}

/** A rock entered the belt: a fragment of a fresh break is born from its burst. */
export function presentRockCreated(roid: Parameters<SceneBuilder['noteRockCreated']>[0]): void {
  sceneBuilder.noteRockCreated(roid, performance.now());
}

/** A laser chipped a durable rock at world point `at`: hit flash, wobble and chips. */
export function presentRockHit(
  roid: Parameters<SceneBuilder['queueRockHit']>[0],
  at: Position
): void {
  sceneBuilder.queueRockHit(roid, at);
}

/** Physical contacts near this pilot: the rocks they touched flash and wobble. */
export function presentRockImpacts(impacts: readonly ImpactEvent[]): void {
  sceneBuilder.queueRockImpacts(impacts);
}

/** Forget remembered health and explosions when the game session ends. */
export function resetWorldScene(): void {
  sceneBuilder.reset();
  resetHud();
  clearAsteroidLatches();
  lastSceneAt = null;
  damagePulse.strength = 0;
  damagePulse.startedAt = Number.NEGATIVE_INFINITY;
}

/** The red screen-edge pulse of a hit fades out over this long. */
const DAMAGE_PULSE_MS = 420;
const damagePulse = { strength: 0, startedAt: Number.NEGATIVE_INFINITY };

function damagePulseAt(now: number): number {
  const fade = 1 - (now - damagePulse.startedAt) / DAMAGE_PULSE_MS;
  return fade > 0 ? damagePulse.strength * fade : 0;
}

/** Build and present the lit world scene (WebGL2 or the 2D twin) under the overlay. */
function presentWorldScene(
  currPlayer: Player,
  roids: ReturnType<RoidBelt['getRoids']>,
  loot: ReturnType<LootField['getAll']>,
  satellitePickups: ReturnType<SatellitePickupManager['getAll']>,
  allPlayers: Player[],
  navigationTarget: ContourLockState | null,
  now: number
): void {
  const ship = currPlayer.ship;
  const frame = canvasManager.beginScene(
    {
      x: ship.position.x,
      y: ship.position.y,
      vx: ship.velocity.x,
      vy: ship.velocity.y,
      cruiseSpeed: SHIP.MAX_VELOCITY,
      locked: ship.contourLock !== null,
    },
    now
  );
  if (!frame) {
    flushFrameSounds(now);
    return;
  }
  const dtMs = lastSceneAt === null ? 0 : Math.min(100, now - lastSceneAt);
  lastSceneAt = now;
  const observing = clientPerformance.enabled;
  const buildStarted = observing ? performance.now() : 0;
  const events = sceneBuilder.build(frame, {
    localPlayer: currPlayer,
    players: allPlayers,
    roids,
    loot,
    pickups: satellitePickups,
    contourFocus:
      navigationTarget === null
        ? null
        : { height: navigationTarget.height, locked: ship.contourLock !== null },
    dtMs,
    nowMs: now,
    launchingLocal: canvasManager.isLaunchViewOn(),
  });
  // Breaks and furnace swallows queued since the last frame sound with the frame that draws them.
  flushFrameSounds(now);
  const camera = canvasManager.camera;
  if (events.localDamage > 0) {
    // The crunch is voiced from the frame that draws the flash, so the two land together.
    if (ship.health > 0 && !ship.exploding) {
      playHullDamage(ship.health / Math.max(1, ship.maxHealth), now);
    }
    camera.shake(Math.min(14, 4 + events.localDamage * 0.4), 260);
    damagePulse.strength = Math.max(
      damagePulseAt(now),
      Math.min(1, 0.35 + events.localDamage * 0.05)
    );
    damagePulse.startedAt = now;
  }
  frame.damagePulse = damagePulseAt(now);
  if (events.rockBreaks > 0) {
    camera.shake(3, 160);
    camera.hitStop(40);
  }
  if (events.localExploded) {
    camera.shake(18, 520);
    camera.slowEffects(450);
  } else if (events.explosions > 0) {
    camera.shake(5, 220);
  }
  const submitStarted = observing ? performance.now() : 0;
  canvasManager.presentScene(now);
  if (observing) {
    const submitted = performance.now();
    clientPerformance.record('sceneBuildMs', submitStarted - buildStarted);
    clientPerformance.record('worldSubmitMs', submitted - submitStarted);
  }
}

/** World chrome the lit scene does not own, painted on the HUD canvas over it. */
function drawWorldLayers(
  ctx: CanvasRenderingContext2D,
  currPlayer: Player,
  roids: ReturnType<RoidBelt['getRoids']>,
  loot: ReturnType<LootField['getAll']>,
  satellitePickups: ReturnType<SatellitePickupManager['getAll']>,
  allPlayers: Player[]
): void {
  const currShip = currPlayer.ship;
  const localId = currPlayer.id;

  drawShipHeadlights(
    currShip.position,
    allPlayers.map((player) => player.ship),
    currShip
  );
  drawRouteWaypoints(currShip.position);
  drawContourBridges(currShip.position);
  drawWorldRemains(currShip.position);
  drawRolyPolys(currShip.position);
  drawRicochetCourtLabels(currShip.position);
  drawTerrainSpiders(currShip.position, currPlayer.id, currShip.health > 0 && !currShip.exploding);

  let laserHostCount = 1;
  const localLaserHost = laserHosts[0];
  if (localLaserHost) {
    localLaserHost.lasers = currShip.lasers;
  }
  for (const player of allPlayers) {
    if (player.id !== localId && shouldDrawShipHull(player.ship)) {
      const host = laserHosts[laserHostCount];
      if (host) {
        host.lasers = player.ship.lasers;
      } else {
        laserHosts.push({ lasers: player.ship.lasers });
      }
      laserHostCount++;
    }
  }
  laserHosts.length = laserHostCount;
  drawContourLaserTicks(currShip.position, liveLaserPositions(laserHosts, liveLaserScratch));

  drawRoidsRelative(currShip, roids);
  drawBeltEncounters(currShip.position, roids);
  if (roids.length > 0) {
    drawSurveyProbes(roids, currShip.position);
  }
  drawSurgeRings(currShip.position);
  drawSatellitePickups(satellitePickups, currShip.position);

  for (const player of allPlayers) {
    const isLocal = player.id === localId;
    const ship = isLocal ? currShip : player.ship;
    drawHaulerHarpoonRelative(ship, currShip.position);
  }

  for (const player of allPlayers) {
    const isLocal = player.id === localId;
    const ship = isLocal ? currShip : player.ship;
    if (shouldDrawShipHull(ship)) {
      drawShipAtPosition(ship, currShip.position);
    }
  }

  drawCampaign(currShip.position, Date.now() + currShip.furnaceClockOffsetMs);
  drawCargoFullBadges(allPlayers, currShip.position);
  drawCargoOffloads(allPlayers, currShip.position);

  drawLootLabels(currShip.position, loot);
  drawFurnaceLabels(currShip.position);

  drawHeadingCue(ctx, currShip);
}

export function drawGame(currPlayer: Player, currRoidBelt: RoidBelt, allPlayers: Player[]): void {
  const currShip = currPlayer.ship;
  const ctx = canvasManager.getContext();
  const canvas = canvasManager.getCanvas();

  if (!ctx || !canvas) {
    return;
  }

  const now = performance.now();
  const viewport = canvasManager.getViewportSize();
  crewCallsigns.update(currPlayer.id, allPlayers);
  canvasManager.easeZoomToward(scanCameraZoom(currShip, viewport.width, viewport.height), now);
  const roids = currRoidBelt.getRoids();
  const loot = LootField.getInstance().getAll();
  const satellitePickups = SatellitePickupManager.getInstance().getAll();
  const localId = currPlayer.id;
  const navigable = !currShip.exploding && currShip.health > 0 && !currShip.furnaceTransit;
  // Resolve against the genuine flight viewport, before world painters enlarge it for Scan.
  const navigationTarget = navigable
    ? (currShip.contourLock ?? findContourCapture(currShip.position, currShip.angle))
    : null;

  let hudStarted = 0;
  if (canvasManager.usesSimpleScan()) {
    const spiders = getSpiderField();
    canvasManager.drawSimpleScan(
      {
        localPlayer: currPlayer,
        players: allPlayers,
        roids,
        loot,
        lootBlast: LootField.getInstance().getBlast(),
        pickups: satellitePickups,
        spiders,
        recovery: getBeltRecovery(),
        rolyPolys: getRolyPolys(),
        bridges: getContourBridges(),
        remains: getWorldRemains(),
        campaign: getWorldCampaign(),
        terrain: getTerrainField(),
        furnaces: worldFurnaces,
        exploration: getWorldExploration(),
      },
      now
    );
    // Accurate nearby capture/hop lines remain visible over the coarse distant terrain.
    const localLines = navigable
      ? simpleScanNavigation(currShip.position, viewport, canvasManager.getPlayfieldScale())
      : [];
    canvasManager.beginWorldLayers(ctx);
    let localLayersCompleted = false;
    try {
      drawContourLayers(
        ctx,
        currShip.position,
        canvasManager.getViewportSize(),
        canvasManager.getPlayfieldScale(),
        localLines
      );
      if (navigable) {
        drawContourTrack(currShip.position, navigationTarget, currShip.contourLock !== null);
      }
      localLayersCompleted = true;
    } finally {
      canvasManager.endWorldLayers(ctx, !localLayersCompleted);
    }
    drawSpiderDanger(ctx, viewport, currShip.position, spiders, localId, navigable);
    drawHeadingCue(ctx, currShip);
  } else {
    presentWorldScene(currPlayer, roids, loot, satellitePickups, allPlayers, navigationTarget, now);
    if (canvasManager.isLaunchViewOn()) {
      // Under the title launch's dive only the lit world shows; the HUD and the world's
      // overlays arrive with the landing, on play's own camera.
      return;
    }
    hudStarted = clientPerformance.enabled ? performance.now() : 0;
    // Always close the zoomed layer so a painter failure cannot leave the HUD viewport inflated.
    canvasManager.beginWorldLayers(ctx);
    let worldLayersCompleted = false;
    try {
      drawWorldLayers(ctx, currPlayer, roids, loot, satellitePickups, allPlayers);
      worldLayersCompleted = true;
    } finally {
      canvasManager.endWorldLayers(ctx, !worldLayersCompleted);
    }
  }

  drawHud(
    ctx,
    hudLayoutForCanvas(viewport),
    viewport,
    currPlayer,
    allPlayers,
    roids,
    loot,
    satellitePickups,
    now
  );
  if (hudStarted > 0) {
    clientPerformance.record('hudPaintMs', performance.now() - hudStarted);
  }
}
