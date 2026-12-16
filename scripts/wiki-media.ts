import { scannedMaterial } from '../shared/surveyScan';
import type { ShipKitId } from '../shared-types';
import { drawSatelliteHealth } from '../src/entities/satellitePickup/satelliteHealthRenderer';
import { drawSatellitePickupGlow } from '../src/entities/satellitePickup/satellitePickupGlow';
import './wiki-media-fonts';
import './wiki-media-node-shim';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { type CanvasRenderingContext2D, createCanvas } from 'canvas';
import { AsteroidManager } from '../server/core/AsteroidManager';
import type { GameEntity } from '../server/core/EntityManager';
import { GameEngine } from '../server/core/GameEngine';
import { LootManager } from '../server/core/LootManager';
import { RNGService } from '../server/core/RNGService';
import { RockFragments } from '../server/core/RockFragments';
import { SatellitePickupManager } from '../server/core/SatellitePickupManager';
import { SurgeRings } from '../server/core/SurgeRings';
import { WorldIds } from '../server/core/WorldIds';
import { GameStateBroadcaster } from '../server/services/GameStateBroadcaster';
import { stepAsteroidMotion } from '../shared/asteroidMotion';
import {
  ASTEROID_INTERACTIONS,
  layoutReflectiveCluster,
  previewChargedReflections,
  segmentCircleContact,
} from '../shared/asteroidPhenomena';
import { circlesOverlap } from '../shared/combat';
import { DAMAGE, GAME, SATELLITE_PICKUP, SHIP, WIRE_PALETTE } from '../shared/constants/gameplay';
import { CONTOUR_LOCK, contourLockDistance, contourLockSpeed } from '../shared/contourLock';
import { cargoCapacity } from '../shared/economy';
import { SATELLITE_PROFILES } from '../shared/eoSatellites';
import { FURNACES, furnaceReward, TOWN_HEARTH } from '../shared/furnaces';
import { sampleGradient } from '../shared/heightfield';
import {
  blastPush,
  inBlastRadius,
  inLootArmRange,
  isSmallRoid,
  LOOT_BLAST,
} from '../shared/lootBlast';
import { TOW_SPRING } from '../shared/physics/towSpring';
import {
  type AbilityHost,
  type AbilityWorld,
  activateAbilityOnHost,
  predictAbilityOnHost,
  pullHarpoonTarget,
  tickAbilityHost,
  tickTowLine,
} from '../shared/shipAbilities';
import { cruiseVelocity } from '../shared/shipFlight';
import { GROWTH, lootOverlap } from '../shared/shipGrowth';
import { getShipKit, hullRadiusForKit } from '../shared/shipKits';
import { SnapshotDecoder } from '../shared/snapshotProtocol';
import { SURGE, SURGE_LIFETIME_FRAMES, surgeRingRadius } from '../shared/surgeRock';
import { TERRAIN } from '../shared/terrainConfig';
import { getTerrainField, getTerrainSeed } from '../shared/terrainField';
import type { AsteroidData, Position, SatellitePickupTypeId, Velocity } from '../shared-types';
import { PALETTE, TITLE, VISUAL } from '../src/constants';
import { lootScreenRadius } from '../src/entities/loot/lootRenderer';
import { drawRoidInteractionCues } from '../src/entities/roid/roidRenderer';
import { advanceCruiseVelocity } from '../src/entities/ship/cruiseMotion';
import { getKitHullOutline, projectHullPoint } from '../src/entities/ship/hullOutlines';
import { Ship } from '../src/entities/ship/Ship';
import { drawScoutScanFx } from '../src/entities/ship/shipRenderer';
import { applyShipImpactFlash, tickShipImpactFlash } from '../src/entities/ship/shipUtils';
import { steeringTurn } from '../src/input/pointerSteering';
import { extractIsoContours } from '../src/physics/terrain/contours';
import { drawCargoHoldArtwork } from '../src/rendering/cargoHoldRenderer';
import { drawCargoOffloadArtwork } from '../src/rendering/cargoOffloadRenderer';
import type { DrawingContext } from '../src/rendering/drawingContext';
import { asteroidMapInk, drawResourceMapMark } from '../src/rendering/hud/resourceMapMark';
import {
  CanvasSceneRenderer,
  type SceneCanvasContext,
} from '../src/rendering/scene/canvasSceneRenderer';
import { emitHearth } from '../src/rendering/scene/furnaceScene';
import { eoMeshId, type MeshId, meshAtlas, shipMeshId } from '../src/rendering/scene/meshes';
import { emitMineralRock } from '../src/rendering/scene/rockScene';
import { pushLine, pushMesh, SceneFrame } from '../src/rendering/scene/sceneFrame';
import { CREW_LOOK, hexToRgb } from '../src/rendering/scene/shading';
import { StreamlineTrails } from '../src/rendering/scene/streamlines';
import { drawSurgeRingArtwork } from '../src/rendering/surgeRingRenderer';
import { thrusterFlameGeometry } from '../src/rendering/vectorJuice';
import { media } from '../src/wiki/media';
import { RecordingSocket } from './harness/recordingSocket';
import { parkSatellitePickups } from './harness/satellitePickups';
import { recordSatelliteDemo, type SatelliteDemoPanel } from './wiki-satellite-demo';

type RenderContext = DrawingContext & Pick<CanvasRenderingContext2D, 'clip'>;
type MediaId =
  | 'scout'
  | 'hauler'
  | 'movement'
  | 'terrain'
  | 'cargo'
  | 'loot'
  | 'reflection'
  | 'surge'
  | 'satellites'
  | 'pickups'
  | 'survival';

const MEDIA_IDS: readonly MediaId[] = [
  'scout',
  'hauler',
  'movement',
  'terrain',
  'cargo',
  'loot',
  'reflection',
  'surge',
  'satellites',
  'pickups',
  'survival',
];

const WIDTH = 640;
const HEIGHT = 360;
const FPS = 10;
const FRAME_COUNT = 48;
const SIM_TICKS_PER_FRAME = GAME.FPS / FPS;
const SEED = 0x4f9d3c21;
const ENCODER_VERSION = 'Pillow 12.3.0';
const ENCODER_SCRIPT = resolve('scripts/wiki-media-encode.py');
// Committed assets are rendered and verified on this platform only; arm64 and macOS rasterize
// a few pixels differently. CI's wiki-media lane runs here and uploads a regenerated baseline.
const BASELINE_PLATFORM = 'linux-x64';
const HOST_PLATFORM = `${process.platform}-${process.arch}`;
const COMMITTED_OUTPUT = resolve('public/wiki/media');

/**
 * World subjects are lit scene rows painted by the game's Canvas 2D twin, the
 * same renderer the client falls back to without WebGL2. Each frame collects
 * its rows here (screen coordinates double as world coordinates), then
 * `composeFrame` paints the twin under the chrome, tags and HUD cues.
 */
let world = createWorldFrame();
const twin = new CanvasSceneRenderer();

function createWorldFrame(): SceneFrame {
  return new SceneFrame({
    meshes: 512,
    rocks: 256,
    floorLines: 4096,
    lines: 4096,
    ribbonSegments: 1024,
    particles: 2000,
  });
}

function beginWorldFrame(frame: number): void {
  world.begin(
    { centerX: WIDTH / 2, centerY: HEIGHT / 2, zoom: 1, width: WIDTH, height: HEIGHT },
    frame / FPS
  );
}

/** Deterministic flame jitter: media frames must hash identically on every run. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

let flameRandom = seededRandom(SEED);

/** A rock's facet seed follows its outline, so a moving rock keeps its shading. */
function rockSeed(offsets: readonly number[]): number {
  let seed = 0x811c9dc5;
  for (const offset of offsets) {
    seed = Math.imul(seed ^ Math.round(offset * 4096), 0x01000193) >>> 0;
  }
  return seed;
}

function composeFrame(overlay: ReturnType<typeof createCanvas>): ReturnType<typeof createCanvas> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  twin.render(ctx as unknown as SceneCanvasContext, world, 1);
  ctx.drawImage(overlay, 0, 0);
  return canvas;
}

function renderHull(
  ctx: RenderContext,
  x: number,
  y: number,
  radius: number,
  angle: number,
  color: string,
  kitId: ShipKitId
): void {
  pushMesh(world, meshAtlas().entries[shipMeshId(kitId, null)], x, y, radius, -angle, {
    identity: hexToRgb(color),
    gloss: 0.95,
    albedo: 0.8,
    alpha: ctx.globalAlpha,
    lift: 0.35,
  });
}

function renderSegment(
  ctx: RenderContext,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number,
  glow: number
): void {
  pushLine(world, 'air', x1, y1, x2, y2, {
    color: hexToRgb(color),
    halfWidth: width / 2,
    glow: glow * 1.2,
    alpha: ctx.globalAlpha,
    occlusion: 1,
  });
}

function renderPolyline(
  ctx: RenderContext,
  points: readonly Position[],
  color: string,
  width: number,
  glow: number,
  closed: boolean
): void {
  const count = closed ? points.length : points.length - 1;
  for (let index = 0; index < count; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (a && b) {
      renderSegment(ctx, a.x, a.y, b.x, b.y, color, width, glow);
    }
  }
}

function renderRoidCue(
  ctx: RenderContext,
  roid: Pick<AsteroidData, 'phenomenon' | 'surge'>,
  radius: number,
  x: number,
  y: number
): void {
  drawRoidInteractionCues(ctx, roid, radius, x, y);
}

function renderSatellite(
  ctx: RenderContext,
  typeId: SatellitePickupTypeId,
  x: number,
  y: number,
  radius: number,
  angle: number,
  color: string
): void {
  pushMesh(world, meshAtlas().entries[eoMeshId(typeId)], x, y, radius, -angle, {
    identity: hexToRgb(color),
    gloss: 0.8,
    albedo: 0.78,
    alpha: ctx.globalAlpha,
    lift: 0.45,
  });
}

function renderFurnace(x: number, y: number, radius: number, now: number): void {
  emitHearth(world, x, y, radius, now, 2, flameRandom);
}

function renderLoot(
  mesh: MeshId,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number
): void {
  pushMesh(world, meshAtlas().entries[mesh], x, y, radius, 0.4, {
    identity: hexToRgb(color),
    gloss: 0.9,
    albedo: 0.85,
    alpha,
    lift: 0.35,
  });
}

interface Demo {
  id: MediaId;
  posterFrame: number;
  verify: () => void;
  render: (ctx: RenderContext, frame: number) => void;
}

interface RenderedRun {
  root: string;
  frameHashes: Partial<Record<MediaId, string[]>>;
  demos: readonly Demo[];
}

interface AssetManifest {
  frameHashes: string[];
  gifSha256: string;
  posterSha256: string;
}

interface MediaManifest {
  version: 2;
  platform: string;
  seed: number;
  simulationFps: number;
  ticksPerFrame: number;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  encoder: string;
  assets: Partial<Record<MediaId, AssetManifest>>;
}

function invariant(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(`wiki-media verification failed: ${message}`);
  }
}

function runSimulationTicks(ticks: number, step: () => void): void {
  for (let tick = 0; tick < ticks; tick += 1) {
    step();
  }
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function copyPosition(position: Position): Position {
  return { x: position.x, y: position.y };
}

function screenPoint(position: Position, scale = 1): Position {
  return {
    x: WIDTH / 2 + position.x * scale,
    y: HEIGHT / 2 + position.y * scale,
  };
}

function assertSubjectBounds(kind: string, screen: Position, radius: number): void {
  invariant(
    screen.x - radius >= 10 &&
      screen.x + radius <= WIDTH - 10 &&
      screen.y - radius >= 70 &&
      screen.y + radius <= HEIGHT - 40,
    `${kind} left the readable play area at (${screen.x.toFixed(1)}, ${screen.y.toFixed(1)})`
  );
}

function drawFrameChrome(
  ctx: RenderContext,
  title: string,
  detail: string,
  frame: number,
  accent: string = TITLE.ACCENT
): void {
  ctx.save();
  ctx.fillStyle = PALETTE.HUD;
  ctx.font = '700 22px Arial';
  ctx.fillText(title, 22, 30);
  ctx.fillStyle = accent;
  ctx.fillRect(22, 40, 74, 2);
  ctx.fillStyle = PALETTE.HUD_MUTED;
  ctx.font = '18px Arial';
  ctx.fillText(detail, 22, 62);
  ctx.font = '16px Arial';
  ctx.fillText(`controlled demonstration · ${((frame + 1) / FPS).toFixed(1)} s`, 22, HEIGHT - 17);
  ctx.restore();
}

function drawTag(
  ctx: RenderContext,
  text: string,
  x: number,
  y: number,
  color: string = PALETTE.HUD
): void {
  ctx.save();
  ctx.font = '600 20px Arial';
  const width = ctx.measureText(text).width + 28;
  const left = Math.max(10, Math.min(x - 12, WIDTH - width - 10));
  ctx.fillStyle = 'rgba(0,0,17,0.84)';
  ctx.fillRect(left, y - 28, width, 36);
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.65;
  ctx.strokeRect(left, y - 28, width, 36);
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.fillText(text, left + 14, y - 5);
  ctx.restore();
}

function drawShip(
  ctx: RenderContext,
  kitId: ShipKitId,
  position: Position,
  angle: number,
  color: string = PALETTE.LOCAL,
  radius = getShipKit(kitId).size / 2,
  thrusting = false
): void {
  const screen = screenPoint(position);
  assertSubjectBounds(`${kitId} hull`, screen, radius);
  renderHull(ctx, screen.x, screen.y, radius, angle, color, kitId);
  if (!thrusting) {
    return;
  }
  const outline = getKitHullOutline(kitId);
  for (const aft of outline.nozzles) {
    const rear = projectHullPoint(screen.x, screen.y, radius, angle, aft);
    const flame = thrusterFlameGeometry(screen.x, screen.y, angle, radius, 0.72, 0.42, rear);
    renderPolyline(ctx, [flame.left, flame.tip, flame.right], PALETTE.LASER_LOCAL, 1.2, 3, false);
    renderPolyline(
      ctx,
      [flame.coreLeft, flame.coreTip, flame.coreRight],
      PALETTE.HUD,
      0.9,
      1.5,
      false
    );
  }
}

function drawRoid(
  ctx: RenderContext,
  rock: Pick<
    AsteroidData,
    | 'position'
    | 'size'
    | 'rotation'
    | 'vertices'
    | 'offsets'
    | 'material'
    | 'health'
    | 'maxHealth'
    | 'phenomenon'
    | 'surge'
  >,
  scale = 1,
  alpha = 1
): void {
  const screen = screenPoint(rock.position, scale);
  const radius = rock.size * scale;
  assertSubjectBounds(`${rock.material} asteroid`, screen, radius);
  const health = rock.maxHealth > 0 ? rock.health / rock.maxHealth : 1;
  emitMineralRock(world, {
    x: screen.x,
    y: screen.y,
    size: radius,
    angle: rock.rotation,
    offsets: rock.offsets,
    seed: rockSeed(rock.offsets),
    material: rock.material,
    damage: 1 - health,
    surge: rock.surge === true,
    nowMs: 0,
    alpha,
  });
  ctx.save();
  const cues: Pick<AsteroidData, 'phenomenon' | 'surge'> = {};
  if (rock.phenomenon !== undefined) {
    cues.phenomenon = rock.phenomenon;
  }
  if (rock.surge === true) {
    cues.surge = true;
  }
  renderRoidCue(ctx, cues, radius, screen.x, screen.y);
  ctx.restore();
}

function drawLaser(
  ctx: RenderContext,
  position: Position,
  velocity: Velocity,
  color: string = PALETTE.LASER_LOCAL
): void {
  const screen = screenPoint(position);
  const speed = Math.hypot(velocity.x, velocity.y) || 1;
  const dx = velocity.x / speed;
  const dy = velocity.y / speed;
  const half = VISUAL.LASER_LENGTH / 2;
  renderSegment(
    ctx,
    screen.x - dx * half,
    screen.y - dy * half,
    screen.x + dx * half,
    screen.y + dy * half,
    color,
    VISUAL.LASER_STROKE_WIDTH,
    VISUAL.LASER_GLOW
  );
}

function drawArrow(
  ctx: RenderContext,
  from: Position,
  velocity: Velocity,
  color: string = PALETTE.LASER_LOCAL,
  scale = 4
): void {
  const start = screenPoint(from);
  const end = { x: start.x + velocity.x * scale, y: start.y + velocity.y * scale };
  renderSegment(ctx, start.x, start.y, end.x, end.y, color, 1.4, 2.5);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  renderSegment(
    ctx,
    end.x,
    end.y,
    end.x - Math.cos(angle - 0.45) * 7,
    end.y - Math.sin(angle - 0.45) * 7,
    color,
    1.2,
    2
  );
  renderSegment(
    ctx,
    end.x,
    end.y,
    end.x - Math.cos(angle + 0.45) * 7,
    end.y - Math.sin(angle + 0.45) * 7,
    color,
    1.2,
    2
  );
}

function drawRing(
  _ctx: RenderContext,
  position: Position,
  radius: number,
  color: string,
  alpha = 0.8
): void {
  const screen = screenPoint(position);
  const look = {
    color: hexToRgb(color),
    halfWidth: VISUAL.LASER_STROKE_WIDTH / 2,
    glow: 6,
    alpha,
    occlusion: 0,
  };
  const segments = Math.max(12, Math.min(64, Math.round(radius / 2)));
  for (let index = 0; index < segments; index += 1) {
    const a = (index / segments) * Math.PI * 2;
    const b = ((index + 1) / segments) * Math.PI * 2;
    pushLine(
      world,
      'air',
      screen.x + Math.cos(a) * radius,
      screen.y + Math.sin(a) * radius,
      screen.x + Math.cos(b) * radius,
      screen.y + Math.sin(b) * radius,
      look
    );
  }
}

function drawCable(
  ctx: RenderContext,
  from: Position,
  to: Position,
  color: string = PALETTE.LOOT
): void {
  const start = screenPoint(from);
  const end = screenPoint(to);
  renderSegment(ctx, start.x, start.y, end.x, end.y, color, 1.5, 2.5);
  pushLine(world, 'air', end.x, end.y, end.x, end.y, {
    color: hexToRgb(PALETTE.LASER_LOCAL),
    halfWidth: 3.5,
    glow: 5,
    alpha: 1,
    occlusion: 1,
  });
}

function makeAbilityHost(kitId: ShipKitId, position: Position, angle = 0): AbilityHost {
  return {
    id: `${kitId}-demo-host`,
    kitId,
    position,
    velocity: { x: 0, y: 0 },
    angle,
    exploding: false,
    health: getShipKit(kitId).maxHealth,
    abilityCooldownFrames: 0,
    abilityActiveFrames: 0,

    harpoonTargetId: null,
    mass: GROWTH.BASE_MASS,
  };
}

function makeAsteroid(
  id: string,
  position: Position,
  size: number,
  material: 'ice' | 'metal' | 'rubble' | 'crystal',
  rotation = 0
): AsteroidData {
  const offsets =
    material === 'ice'
      ? [1, 0.76, 1.08, 0.84, 1, 0.72]
      : material === 'metal'
        ? [0.94, 1, 0.9, 0.97, 0.93, 1, 0.9, 0.98]
        : [1, 0.58, 0.86, 0.72, 1.1, 0.64, 0.95, 0.56, 1.02, 0.74, 0.88, 0.62];
  return {
    id,
    position,
    velocity: { x: 0, y: 0 },
    size,
    jaggedness: material === 'rubble' ? 0.7 : 0.25,
    rotation,
    angularVelocity: 0,
    health: material === 'metal' ? 75 : 100,
    maxHealth: material === 'metal' ? 75 : 100,
    vertices: offsets.length,
    offsets,
    material,
  };
}

function makeScoutDemo(): Demo {
  const host = makeAbilityHost('scout', { x: 0, y: 0 });
  const teammate = makeAbilityHost('hauler', { x: 210, y: 35 });
  const rocks = [
    makeAsteroid('scan-ice', { x: -100, y: -50 }, 26, 'ice'),
    makeAsteroid('scan-metal', { x: 100, y: -35 }, 26, 'metal'),
    makeAsteroid('scan-rubble', { x: 40, y: 75 }, 26, 'rubble'),
  ];
  const activated = predictAbilityOnHost(host, []);
  invariant(
    activated.activated && activated.abilityId === 'surveyScan',
    'Scout scan must activate'
  );
  let classified = false;
  let tagged = false;
  return {
    id: 'scout',
    posterFrame: 10,
    verify: () => {
      invariant(classified && tagged, 'Scan must classify and share minerals');
      runSimulationTicks(host.abilityActiveFrames + 1, () => tickAbilityHost(host));
      const scannedRock = rocks[0];
      if (scannedRock === undefined) {
        throw new Error('Survey fixture must retain its first rock');
      }
      invariant(
        scannedMaterial(host, scannedRock) === undefined &&
          rocks[0]?.surveyedBy?.includes(host.id ?? '') === true,
        'Survey tag did not persist after the visual scan ended'
      );
    },
    render: (ctx, frame) => {
      if (frame > 0) {
        runSimulationTicks(SIM_TICKS_PER_FRAME, () => tickAbilityHost(host));
      }
      drawFrameChrome(
        ctx,
        'SCOUT · MINERAL SCAN',
        'E scan → shared crew radar → persistent delivery tag',
        frame
      );
      const scoutScreen = screenPoint(host.position);
      drawScoutScanFx(ctx, host, scoutScreen.x, scoutScreen.y, hullRadiusForKit('scout'), {
        width: WIDTH,
        height: HEIGHT,
      });
      drawShip(ctx, 'scout', host.position, Math.PI / 2, PALETTE.LOCAL);
      drawShip(ctx, 'hauler', teammate.position, Math.PI, WIRE_PALETTE.REMOTE);
      for (const rock of rocks) {
        const material = rock.surveyedBy?.length ? rock.material : scannedMaterial(host, rock);
        classified ||= material !== undefined;
        if (material !== undefined) {
          rock.surveyedBy ??= [];
          if (!rock.surveyedBy.includes(host.id ?? '')) {
            rock.surveyedBy.push(host.id ?? '');
          }
          tagged = true;
        }
        const point = screenPoint(rock.position);
        drawResourceMapMark(
          ctx,
          'asteroid',
          point.x,
          point.y,
          material ? 5 : 2.5,
          asteroidMapInk(material),
          material
        );
        if (material) {
          drawTag(ctx, material, point.x + 15, point.y + 8, PALETTE.HUD);
        }
      }
      drawTag(
        ctx,
        host.abilityActiveFrames > 0 ? 'SCAN ACTIVE · CREW RADAR' : 'SCAN EXPIRED · TAG KEPT',
        210,
        325
      );
      drawTag(ctx, 'Scout + teammate see the same marks', 330, 110, WIRE_PALETTE.REMOTE);
    },
  };
}

function makeCargoDemo(): Demo {
  const engine = new GameEngine(getTerrainSeed());
  const pilot = engine.addPlayer(
    'cargo-demo',
    'Pilot',
    new RecordingSocket(),
    { x: -(TOWN_HEARTH.radius + hullRadiusForKit('scout') - 1), y: 0 },
    'scout'
  );
  pilot.spawnProtectionTimer = 0;
  pilot.cargo = 400;
  const shipScreen = { x: 350 + pilot.position.x * (55 / TOWN_HEARTH.radius), y: 210 };
  let completedAt = Infinity;
  let acceptedAt = -Infinity;
  let acceptedPoints = 0;
  return {
    id: 'cargo',
    posterFrame: 12,
    verify: () => {
      invariant(pilot.cargo === 0 && pilot.score === 400, 'cargo did not reach the pilot bank');
      invariant(
        engine.snapshots.wholeWorld().settlement.points === 400,
        'cargo settlement credit drifted'
      );
      invariant(Number.isFinite(completedAt), 'cargo completion never appeared');
    },
    render: (ctx, frame) => {
      const now = (frame * 1000) / FPS;
      const before = pilot.bankedCargo ?? 0;
      if (frame > 0) {
        runSimulationTicks(SIM_TICKS_PER_FRAME, () => engine.cargoOffload.advance());
      }
      const accepted = (pilot.bankedCargo ?? 0) - before;
      if (accepted > 0) {
        acceptedAt = now;
        acceptedPoints = accepted;
        if (pilot.cargo === 0) {
          completedAt = now;
        }
      }
      drawFrameChrome(
        ctx,
        'CARGO · FURNACE OFFLOAD',
        'hover → points stream into the fire → bank credits',
        frame,
        PALETTE.LOOT
      );
      renderFurnace(350, 210, 55, now);
      renderHull(
        ctx,
        shipScreen.x,
        shipScreen.y,
        hullRadiusForKit('scout'),
        0,
        PALETTE.LOCAL,
        'scout'
      );
      drawCargoHoldArtwork(ctx, {
        position: shipScreen,
        radius: hullRadiusForKit('scout'),
        angle: 0,
        kitId: 'scout',
        color: PALETTE.LOCAL,
        fraction: pilot.cargo / cargoCapacity(pilot.kitId),
        now,
      });
      if (pilot.cargo > 0 || now - completedAt < 900) {
        drawCargoOffloadArtwork(ctx, {
          ship: shipScreen,
          furnace: { x: 350, y: 210 },
          radius: 55,
          remaining: pilot.cargo,
          fraction: pilot.cargo / 400,
          now,
          pulse: Math.max(0, 1 - (now - acceptedAt) / 300),
          acceptedPoints,
          completionAge: now - completedAt,
          local: true,
          capacity: cargoCapacity(pilot.kitId),
        });
      }
      drawTag(
        ctx,
        `BANK ${pilot.score} · SETTLEMENT ${engine.snapshots.wholeWorld().settlement.points}`,
        320,
        305,
        PALETTE.LOOT
      );
    },
  };
}

function makeHaulerDemo(): Demo {
  const furnace = FURNACES[0];
  if (furnace === undefined) {
    throw new Error('wiki-media verification failed: no furnace destination');
  }
  const anchor = furnace.position;
  const rockRadius = 34;
  const rockX = anchor.x - 190;
  // Stage the Hauler exactly one fresh cable length ahead of the rock, so the cable is taut on
  // contact and the hull never overlaps its cargo, whatever the hull's size.
  const cableLength = hullRadiusForKit('hauler') + rockRadius + TOW_SPRING.HULL_GAP;
  const host = makeAbilityHost('hauler', { x: rockX + cableLength, y: anchor.y }, Math.PI);
  const target = {
    ...makeAsteroid('demo-rock', { x: rockX, y: anchor.y }, rockRadius, 'metal'),
    kind: 'asteroid' as const,
    surveyedBy: ['scout-demo'],
  };
  const scout = makeAbilityHost('scout', { x: anchor.x - 235, y: anchor.y - 62 });
  const scan = predictAbilityOnHost(scout, []);
  invariant(scan.activated && scan.abilityId === 'surveyScan', 'Scout scan did not tag the haul');
  invariant(scannedMaterial(scout, target) === 'metal', 'Scout scan missed the hauled metal');
  const abilityWorld: AbilityWorld = {
    asteroids: [target],
  };
  const bodies = abilityWorld.asteroids;
  const result = activateAbilityOnHost(host, abilityWorld);
  invariant(
    result.activated && result.abilityId === 'harpoon',
    'Hauler E did not latch a nearby rock'
  );
  invariant(host.utilityFlight?.phase === 'outbound', 'Hauler did not shoot a tow line');
  let attachedTicks = 0;
  let sawHullHeldBack = false;
  let sawCargoHauled = false;
  let delivered = false;
  let releasedFrame: number | undefined;
  let targetRotation = 0;
  const targetAngularVelocity = 0.14;
  const targetSpeed = 0.49;
  host.velocity.x = targetSpeed;
  target.velocity.x = targetSpeed;
  return {
    id: 'hauler',
    posterFrame: 4,
    verify: () => {
      invariant(attachedTicks > 0, 'Hauler tow cable did not stay attached');
      invariant(sawCargoHauled, 'the taut cable did not haul the rock');
      invariant(sawHullHeldBack, 'the towed rock did not hold its Hauler back');
      invariant(delivered, 'towed asteroid did not reach a furnace');
      invariant(
        releasedFrame !== undefined && host.harpoonTargetId === null,
        'E did not release after delivery'
      );
      invariant(target.surveyedBy?.includes('scout-demo') === true, 'delivery lost the Scout tag');
      invariant(Math.abs(targetRotation) > 1, 'towed rock did not visibly spin');
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'HAULER · TOW CABLE',
        'Aim + E → contact → tow to furnace → shared score',
        frame,
        '#FDE68A'
      );
      if (frame > 0) {
        runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
          if (!delivered) {
            tickTowLine(host, bodies);
            // The pilot holds the Hauler at cruise; the spring then takes its share of the
            // load off the hull and hands the rest to the rock.
            host.velocity.x = targetSpeed;
            const step = pullHarpoonTarget(host, bodies);
            attachedTicks += host.harpoonTargetId === target.id ? 1 : 0;
            sawCargoHauled ||= step?.state === 'taut' && step.tension > 0;
            sawHullHeldBack ||= host.velocity.x < targetSpeed - 1e-6;
            host.position.x += host.velocity.x;
            target.position.x += target.velocity.x;
            if (
              Math.hypot(
                target.position.x - furnace.position.x,
                target.position.y - furnace.position.y
              ) <= furnace.radius
            ) {
              delivered = true;
              const released = activateAbilityOnHost(host, abilityWorld);
              invariant(
                released.activated && host.harpoonTargetId === null,
                'E did not release the tow cable'
              );
              releasedFrame = frame;
            }
          }
          targetRotation += targetAngularVelocity;
          tickAbilityHost(host);
        });
      }
      const displayScale = 0.62;
      const toScene = (position: Position): Position => ({
        x: (position.x - anchor.x) * displayScale,
        y: (position.y - anchor.y) * displayScale,
      });
      const displayHost = toScene(host.position);
      const sceneTarget = {
        x: target.position.x - anchor.x,
        y: target.position.y - anchor.y,
      };
      const displayTarget = toScene(target.position);
      const displayScout = toScene(scout.position);
      if (!delivered) {
        drawRoid(ctx, { ...target, position: sceneTarget, rotation: targetRotation }, displayScale);
      }
      if (host.utilityFlight) {
        drawCable(ctx, displayHost, toScene(host.utilityFlight.position));
      }
      if (host.harpoonTargetId === target.id && !delivered) {
        drawCable(ctx, displayHost, displayTarget);
      }
      drawShip(
        ctx,
        'hauler',
        displayHost,
        host.utilityFlight ? Math.PI : 0,
        PALETTE.LOCAL,
        hullRadiusForKit('hauler') * displayScale
      );
      drawShip(
        ctx,
        'scout',
        displayScout,
        Math.PI / 2,
        WIRE_PALETTE.REMOTE,
        hullRadiusForKit('scout') * displayScale
      );
      const furnaceScreen = screenPoint({ x: 0, y: 0 });
      renderFurnace(
        furnaceScreen.x,
        furnaceScreen.y,
        furnace.radius * displayScale,
        frame * VISUAL.THRUSTER_FLICKER_MS
      );
      drawTag(
        ctx,
        furnace.name,
        furnaceScreen.x + 35,
        furnaceScreen.y - 20,
        WIRE_PALETTE.SATELLITE
      );
      drawTag(
        ctx,
        delivered
          ? `DELIVERED · ${furnaceReward(target)} points each`
          : host.harpoonTargetId === target.id
            ? 'tow cable active · rock trails behind'
            : 'Aim + E · shoot a tow line',
        310,
        110,
        '#FDE68A'
      );
      drawTag(ctx, 'Scout scan → Hauler tow → furnace → both score', 400, 286, PALETTE.HUD_MUTED);
    },
  };
}

const MOVEMENT_TURN_START_FRAME = 12;
const MOVEMENT_TURN_END_FRAME = 18;
const MOVEMENT_BRAKE_FRAME = 30;

function makeMovementDemo(): Demo {
  const state = new Ship({ position: { x: -500, y: 160 } });
  state.angle = 0;
  const positions: Position[] = [copyPosition(state.position)];
  const speeds: number[] = [0];
  const angles: number[] = [0];
  const totalTicks = FRAME_COUNT * SIM_TICKS_PER_FRAME;
  for (let tick = 0; tick < totalTicks; tick++) {
    const frame = tick / SIM_TICKS_PER_FRAME;
    // Thrust is automatic until the pilot holds the brake.
    state.thrusting = frame < MOVEMENT_BRAKE_FRAME;
    state.angularVelocity =
      frame >= MOVEMENT_TURN_START_FRAME && frame < MOVEMENT_TURN_END_FRAME
        ? steeringTurn(state.angle, Math.PI / 6, (SHIP.TURN_SPEED * Math.PI) / (180 * GAME.FPS))
        : 0;
    state.update();
    if ((tick + 1) % SIM_TICKS_PER_FRAME === 0) {
      positions.push(copyPosition(state.position));
      speeds.push(Math.hypot(state.velocity.x, state.velocity.y));
      angles.push(state.angle);
    }
  }
  return {
    id: 'movement',
    posterFrame: 20,
    verify: () => {
      invariant(positions.length === FRAME_COUNT + 1, 'movement frame count changed');
      invariant((speeds[10] ?? 0) > 0, 'automatic thrust did not accelerate');
      invariant((angles[20] ?? 0) > 0, 'steering did not turn the nose');
      invariant(
        (speeds[MOVEMENT_BRAKE_FRAME - 1] ?? 0) > 0,
        'releasing steering stopped propulsion'
      );
      invariant(speeds.at(-1) === 0, 'holding the brake did not stop the ship');
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'MOVEMENT · ALWAYS-ON THRUST',
        'steer → turn · release → keep flying · hold brake → stop',
        frame,
        PALETTE.LOCAL
      );
      const position = positions[frame + 1] ?? state.position;
      const trailStart = positions[Math.max(0, frame - 9)] ?? position;
      const displayScale = 0.3;
      const a = screenPoint(trailStart, displayScale);
      const b = screenPoint(position, displayScale);
      renderSegment(ctx, a.x, a.y, b.x, b.y, PALETTE.LOCAL, 1, 2);
      drawShip(
        ctx,
        'scout',
        { x: position.x * displayScale, y: position.y * displayScale },
        angles[frame + 1] ?? 0,
        PALETTE.LOCAL,
        getShipKit('scout').size / 2,
        frame + 1 < MOVEMENT_BRAKE_FRAME
      );
      drawTag(
        ctx,
        frame < MOVEMENT_TURN_START_FRAME
          ? 'automatic thrust'
          : frame < MOVEMENT_TURN_END_FRAME
            ? 'steer · turning'
            : frame < MOVEMENT_BRAKE_FRAME
              ? 'released · still flying'
              : (speeds[frame + 1] ?? 0) > 0
                ? 'holding brake'
                : 'braked · holding position',
        350,
        112,
        PALETTE.LOCAL
      );
      drawTag(ctx, `speed ${speeds[frame + 1]?.toFixed(2) ?? '0.00'}`, 470, 286, PALETTE.HUD_MUTED);
    },
  };
}

const TERRAIN_LOCK_START_FRAME = 14;
const TERRAIN_CROSSING_START_FRAME = 30;
const TERRAIN_TURN_PER_TICK = (SHIP.TURN_SPEED * Math.PI) / (180 * GAME.FPS);

/** Nose angle whose cruiseVelocity (canvas y-down) points along `(dirX, dirY)`. */
function headingForDirection(dirX: number, dirY: number): number {
  return Math.atan2(-dirY, dirX);
}

function headingAlongContour(gradientX: number, gradientY: number, preferredAngle: number): number {
  const magnitude = Math.hypot(gradientX, gradientY);
  if (magnitude <= 0) {
    return preferredAngle;
  }
  const tangentA = headingForDirection(-gradientY, gradientX);
  const tangentB = headingForDirection(gradientY, -gradientX);
  const preferred = cruiseVelocity(preferredAngle, 1);
  const alignment = (angle: number) => {
    const heading = cruiseVelocity(angle, 1);
    return heading.x * preferred.x + heading.y * preferred.y;
  };
  return alignment(tangentA) >= alignment(tangentB) ? tangentA : tangentB;
}

function headingAcrossContour(gradientX: number, gradientY: number, fallback: number): number {
  return Math.hypot(gradientX, gradientY) <= 0
    ? fallback
    : headingForDirection(-gradientX, -gradientY);
}

function makeTerrainDemo(): Demo {
  const field = getTerrainField();
  let start: Position | undefined;
  let startSteepness = 0;
  for (let x = -2400; x <= 2400; x += 80) {
    for (let y = -2400; y <= 2400; y += 80) {
      const gradient = sampleGradient(field, x, y);
      const steepness = Math.hypot(gradient.x, gradient.y);
      if (steepness > startSteepness) {
        start = { x, y };
        startSteepness = steepness;
      }
    }
  }
  if (start === undefined || startSteepness < TERRAIN.TRAVEL_STEEP_GRADIENT) {
    throw new Error('wiki-media verification failed: terrain field has no steep contour');
  }
  const contours = extractIsoContours(field);
  const cruise = SHIP.MAX_VELOCITY;
  const initialGradient = sampleGradient(field, start.x, start.y);
  const state = new Ship({ kitId: 'scout', position: copyPosition(start) });
  state.angle = headingAlongContour(initialGradient.x, initialGradient.y, 0);
  const gradients: number[] = [Math.hypot(initialGradient.x, initialGradient.y)];
  let sawContourFollow = false;
  let sawNormalCrossing = false;
  let sawRailGuidance = false;
  let maxRailSpeed = 0;
  let maxContourSpeed = 0;
  const terrainWakes = new StreamlineTrails();
  return {
    id: 'terrain',
    posterFrame: 24,
    verify: () => {
      invariant(contours.length > 0, 'terrain contour extraction returned no levels');
      invariant(sawContourFollow, 'terrain demo did not ride a contour');
      invariant(maxContourSpeed > cruise * 1.5, 'terrain demo did not gain contour speed');
      invariant(sawNormalCrossing, 'terrain demo did not return to normal crossing speed');
      invariant(sawRailGuidance, 'terrain demo did not capture and follow a real visible rail');
      invariant(
        maxRailSpeed > maxContourSpeed * 1.1,
        'rail guidance did not exceed free contour cruise'
      );
      invariant(
        Math.abs(maxRailSpeed - contourLockSpeed(cruise)) < 0.01,
        'rail did not reach its shared speed limit'
      );
      invariant(
        gradients.some((gradient) => gradient > 0.0001),
        'terrain gradient samples were flat'
      );
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'TERRAIN · CONTOUR TRAVEL',
        'follow · lock for more speed · release to cross',
        frame,
        PALETTE.CONTOUR
      );
      if (frame === TERRAIN_LOCK_START_FRAME) {
        invariant(
          state.toggleContourLock(),
          'terrain demo could not capture its nearest visible contour'
        );
      }
      if (frame === TERRAIN_CROSSING_START_FRAME) {
        state.releaseContourLock();
      }
      if (frame > 0) {
        runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
          const gradient = sampleGradient(field, state.position.x, state.position.y);
          if (state.contourLock) {
            state.update();
            maxRailSpeed = Math.max(maxRailSpeed, Math.hypot(state.velocity.x, state.velocity.y));
            sawRailGuidance ||=
              state.contourLock !== null &&
              contourLockDistance(state.position, state.contourLock) <= CONTOUR_LOCK.railTolerance;
            return;
          }
          const desired =
            frame < TERRAIN_LOCK_START_FRAME
              ? headingAlongContour(gradient.x, gradient.y, state.angle)
              : headingAcrossContour(gradient.x, gradient.y, state.angle);
          state.angle += steeringTurn(state.angle, desired, TERRAIN_TURN_PER_TICK);
          advanceCruiseVelocity(state, cruise);
          state.position.x += state.velocity.x;
          state.position.y += state.velocity.y;
          const speed = Math.hypot(state.velocity.x, state.velocity.y);
          const magnitude = Math.hypot(gradient.x, gradient.y);
          if (magnitude > TERRAIN.TRAVEL_FLAT_GRADIENT && speed > 0) {
            const heading = cruiseVelocity(state.angle, 1);
            const tangentAlignment = Math.abs(
              heading.x * (-gradient.y / magnitude) + heading.y * (gradient.x / magnitude)
            );
            if (
              frame < TERRAIN_LOCK_START_FRAME &&
              tangentAlignment > 0.92 &&
              speed > cruise * 0.95
            ) {
              sawContourFollow = true;
            }
            if (frame < TERRAIN_LOCK_START_FRAME) {
              maxContourSpeed = Math.max(maxContourSpeed, speed);
            } else if (tangentAlignment < 0.05 && Math.abs(speed / cruise - 1) < 0.01) {
              sawNormalCrossing = true;
            }
          }
        });
        const gradient = sampleGradient(field, state.position.x, state.position.y);
        gradients.push(Math.hypot(gradient.x, gradient.y));
      }
      const contourScale = 0.18;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 72, WIDTH, HEIGHT - 112);
      ctx.clip();
      for (const level of contours) {
        for (const segment of level.segments) {
          const a = screenPoint(
            { x: segment.ax - state.position.x, y: segment.ay - state.position.y },
            contourScale
          );
          const b = screenPoint(
            { x: segment.bx - state.position.x, y: segment.by - state.position.y },
            contourScale
          );
          if (
            (a.y < 72 && b.y < 72) ||
            (a.y > HEIGHT - 40 && b.y > HEIGHT - 40) ||
            (a.x < 0 && b.x < 0) ||
            (a.x > WIDTH && b.x > WIDTH)
          ) {
            continue;
          }
          renderSegment(
            ctx,
            a.x,
            a.y,
            b.x,
            b.y,
            PALETTE.CONTOUR,
            state.contourLock?.height === level.height ? 2 : level.index % 3 === 0 ? 1.1 : 0.65,
            state.contourLock?.height === level.height ? 0.95 : 0.5
          );
        }
      }
      ctx.restore();
      drawShip(
        ctx,
        'scout',
        { x: 0, y: 0 },
        state.angle,
        PALETTE.LOCAL,
        getShipKit('scout').size / 2,
        true
      );
      // The world scrolls under the fixed ship at the contour scale; its wakes scroll with it.
      const wakeX = state.position.x * contourScale;
      const wakeY = state.position.y * contourScale;
      const screen = screenPoint({ x: 0, y: 0 });
      terrainWakes.record(
        'scout',
        frame / FPS,
        state.contourLock
          ? 1
          : Math.max(
              0,
              Math.min(
                1,
                (Math.hypot(state.velocity.x, state.velocity.y) / cruise - 1) /
                  TERRAIN.CONTOUR_SPEED_BONUS
              )
            ),
        wakeX,
        wakeY,
        state.angle,
        getShipKit('scout').size / 2,
        CREW_LOOK.local.identity
      );
      terrainWakes.emit(world, screen.x - wakeX, screen.y - wakeY);
      drawTag(
        ctx,
        `speed ${(Math.hypot(state.velocity.x, state.velocity.y) / cruise).toFixed(2)}×`,
        370,
        112,
        PALETTE.CONTOUR
      );
      drawTag(
        ctx,
        frame < TERRAIN_LOCK_START_FRAME
          ? 'free flight · follow for a speed bonus'
          : frame < TERRAIN_CROSSING_START_FRAME
            ? 'contour locked · faster automatic guidance'
            : 'released · steer across at normal cruise',
        320,
        286,
        PALETTE.HUD_MUTED
      );
    },
  };
}

function drawLootDiamond(
  _ctx: RenderContext,
  position: Position,
  radius: number,
  color: string,
  alpha = 1,
  scale = 1
): void {
  const screen = screenPoint(position, scale);
  const screenRadius = lootScreenRadius(radius, scale);
  if (screenRadius === null) {
    return;
  }
  renderLoot('loot-gem', screen.x, screen.y, screenRadius, color, alpha);
}

function makeLootDemo(): Demo {
  const displayScale = 0.28;
  const lootManager = new LootManager(new RNGService(0x55aa1122), new WorldIds(), () => 0);
  const firstDrop = lootManager.spawnShard({ x: 0, y: 0 }, 0, 0.4);
  const secondDrop = lootManager.spawnShard({ x: 60, y: 0 }, 0, 0.25);
  const rock = makeAsteroid('loot-rock', { x: 44, y: 0 }, 22, 'rubble');
  // Start just outside the arm range, far enough in that the Scout hull stays on screen.
  const shooterStart = { x: -940, y: 0 };
  const approachLength = -400 - shooterStart.x;
  let armed = false;
  let detonated = false;
  let collected = false;
  let firstRemoved = false;
  let secondVisible = false;
  let explosionFrame = -1;
  let contactFrame = -1;
  const blastVelocity = blastPush(firstDrop.position, rock.position);
  invariant(isSmallRoid(rock.size), 'loot demonstration rock left the small-roid band');
  invariant(
    inBlastRadius(firstDrop.position, rock.position, rock.size),
    'loot blast did not reach the nearby rock'
  );
  invariant(
    !inLootArmRange(shooterStart, firstDrop.position),
    'loot arm setup started inside the arm range'
  );
  let magnetized = false;
  const parkedCollector = { x: -20, y: 0 };
  const shipPositionAt = (frame: number): Position => {
    if (frame <= 12) {
      return { x: shooterStart.x + (frame * approachLength) / 12, y: 0 };
    }
    if (frame >= 24) {
      return parkedCollector;
    }
    return { x: -400 + (frame - 12) * 35, y: 0 };
  };
  const collectorAt = (position: Position): GameEntity =>
    ({
      exploding: false,
      health: 100,
      position,
    }) as GameEntity;
  return {
    id: 'loot',
    posterFrame: 26,
    verify: () => {
      invariant(armed, 'loot arm range was never reached');
      invariant(detonated, 'loot blast never triggered');
      invariant(firstRemoved && contactFrame >= 0, 'loot shot did not remove the first drop');
      invariant(collected, 'remaining shard was never collected');
      invariant(rock.position.x > 44, 'loot blast did not push the small rock');
      invariant(magnetized, 'remaining shard never magnetized toward the hull');
      invariant(lootManager.get(secondDrop.id) === undefined, 'collected shard remained in loot');
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'LOOT · ARM + COLLECT',
        'laser hits shard → blast pushes rock → remaining shard magnetizes',
        frame,
        PALETTE.LOOT
      );
      const shooter = shipPositionAt(frame);
      armed ||= inLootArmRange(shooter, firstDrop.position);
      if (detonated) {
        runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
          rock.position.x += rock.velocity.x;
          rock.position.y += rock.velocity.y;
        });
      }
      if (frame >= 8 && frame <= 12 && !firstRemoved) {
        const shotOrigin = shipPositionAt(8);
        const previous = { x: shotOrigin.x + (frame - 9) * 150, y: 0 };
        const current = { x: shotOrigin.x + (frame - 8) * 150, y: 0 };
        const contact = segmentCircleContact(
          previous,
          current,
          firstDrop.position,
          firstDrop.radius
        );
        if (contact !== undefined && armed) {
          const removed = lootManager.remove(firstDrop.id);
          if (removed !== undefined) {
            firstRemoved = true;
            detonated = inBlastRadius(removed.position, rock.position, rock.size);
            if (detonated) {
              rock.velocity = { ...blastVelocity };
              explosionFrame = frame;
              contactFrame = frame;
            }
          }
        }
      }
      if (detonated && frame >= 24) {
        secondVisible = true;
      }
      let liveSecond = lootManager.get(secondDrop.id);
      if (secondVisible && !collected && liveSecond) {
        runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
          lootManager.expire(frame, [collectorAt(shooter)]);
        });
        liveSecond = lootManager.get(secondDrop.id);
        if (liveSecond && liveSecond.position.x < secondDrop.position.x) {
          magnetized = true;
        }
        if (
          liveSecond &&
          lootOverlap(shooter, hullRadiusForKit('scout'), liveSecond.position, liveSecond.radius)
        ) {
          const removed = lootManager.remove(secondDrop.id);
          if (removed !== undefined) {
            collected = true;
            liveSecond = undefined;
          }
        }
      }
      const displayRockPosition = {
        x: rock.position.x * displayScale,
        y: rock.position.y * displayScale,
      };
      drawRoid(ctx, rock, displayScale);
      drawArrow(
        ctx,
        displayRockPosition,
        { x: rock.velocity.x * displayScale, y: rock.velocity.y * displayScale },
        PALETTE.LOOT,
        5
      );
      if (frame >= 8 && frame <= 12 && !firstRemoved) {
        const shotOrigin = shipPositionAt(8);
        const current = { x: shotOrigin.x + (frame - 8) * 150, y: 0 };
        drawLaser(
          ctx,
          { x: current.x * displayScale, y: current.y * displayScale },
          { x: 150 * displayScale, y: 0 }
        );
      }
      if (frame === contactFrame) {
        drawLaser(ctx, { x: 0, y: 0 }, { x: 150 * displayScale, y: 0 });
      }
      if (!firstRemoved) {
        drawLootDiamond(ctx, firstDrop.position, firstDrop.radius, PALETTE.LOOT, 1, displayScale);
      }
      if (secondVisible && !collected && liveSecond) {
        drawLootDiamond(ctx, liveSecond.position, liveSecond.radius, PALETTE.LOOT, 1, displayScale);
      }
      const blastAge = frame - explosionFrame;
      if (detonated && blastAge >= 0 && blastAge <= 12) {
        drawRing(
          ctx,
          { x: 0, y: 0 },
          Math.min(LOOT_BLAST.RADIUS * displayScale, (blastAge + 1) * 12),
          PALETTE.DANGER,
          Math.max(0, 0.8 - blastAge * 0.06)
        );
      }
      const shipRadius = hullRadiusForKit('scout');
      drawShip(
        ctx,
        'scout',
        { x: shooter.x * displayScale, y: shooter.y * displayScale },
        0,
        PALETTE.LOCAL,
        shipRadius,
        frame >= 8 && frame <= 12
      );
      drawTag(
        ctx,
        collected
          ? 'shard collected · flight unchanged'
          : detonated
            ? 'blast pushed the rock'
            : armed
              ? 'laser can reach the shard'
              : 'approach the shard',
        332,
        112,
        PALETTE.LOOT
      );
      let growthTag = 'laser removes the first shard';
      if (collected) {
        growthTag = 'hull size unchanged';
      } else if (magnetized) {
        growthTag = 'shard pulling toward the hull';
      } else if (secondVisible) {
        growthTag = 'new shard ahead';
      }
      drawTag(ctx, growthTag, 350, 286, PALETTE.HUD_MUTED);
    },
  };
}

function makeSurgeDemo(): Demo {
  const displayScale = 0.45;
  const origin = { x: 0, y: 0 };
  const rock: AsteroidData = {
    ...makeAsteroid('surge-rock', copyPosition(origin), 34, 'ice', 0.4),
    surge: true,
  };
  const placements: Array<{ id: string; kitId: ShipKitId; start: Position; angle: number }> = [
    { id: 'shooter', kitId: 'scout', start: { x: -125, y: 15 }, angle: 0 },
    { id: 'hauler', kitId: 'hauler', start: { x: 115, y: -45 }, angle: Math.PI },
    // Up and left of the rock, so its push never carries it under the caption.
    { id: 'wing', kitId: 'scout', start: { x: -50, y: -58 }, angle: -Math.PI / 2 },
    {
      id: 'outside',
      kitId: 'scout',
      start: { x: SURGE.maxRadius + 50, y: 30 },
      angle: Math.PI,
    },
  ];
  const crew = placements.map(({ id, kitId, start, angle }) => {
    const ship = new Ship({ kitId, position: copyPosition(start) });
    ship.angle = angle;
    const actor = {
      id,
      kitId,
      health: 100,
      exploding: false,
      position: ship.position,
      velocity: ship.velocity,
    } as GameEntity;
    return { id, kitId, ship, actor };
  });
  const pushes = new Map<string, number>();
  let surgeTick = 0;
  const rings = new SurgeRings({
    actors: { getHumanPlayers: () => crew.map((member) => member.actor) },
    motion: {
      // The client adds the kick and adopts its speed as the knockback allowance.
      kick: (actorId, _now, delta) => {
        const member = crew.find((candidate) => candidate.id === actorId);
        invariant(member !== undefined, `surge pushed an unknown ship ${actorId}`);
        const velocity = {
          x: member.actor.velocity.x + delta.x,
          y: member.actor.velocity.y + delta.y,
        };
        member.actor.velocity = { ...velocity };
        member.ship.velocity = { ...velocity };
        member.ship.knockbackVelocityLimit = Math.hypot(velocity.x, velocity.y);
        pushes.set(actorId, (pushes.get(actorId) ?? 0) + 1);
      },
    },
  });
  const field = new AsteroidManager(
    new RNGService(0x5e4e),
    new WorldIds(),
    new RockFragments(() => surgeTick),
    undefined,
    (destroyed) => rings.ignite(destroyed)
  );
  field.addAsteroid(rock);
  const shotStart = { x: -105, y: 13 };
  const shotDirection = { x: 105 / Math.hypot(105, 13), y: -13 / Math.hypot(105, 13) };
  let broken = false;
  let ringTicks = -1;
  let maxPushedSpeed = 0;
  const display = (position: Position): Position => ({
    x: position.x * displayScale,
    y: position.y * displayScale,
  });
  return {
    id: 'surge',
    posterFrame: 11,
    verify: () => {
      invariant(broken, 'surge rock never broke');
      invariant(ringTicks >= SURGE_LIFETIME_FRAMES, 'surge ring did not reach full size');
      for (const member of crew) {
        const expected = member.id === 'outside' ? 0 : 1;
        invariant(
          (pushes.get(member.id) ?? 0) === expected,
          `${member.id} was pushed ${pushes.get(member.id) ?? 0} times`
        );
      }
      invariant(
        maxPushedSpeed <= SURGE.maxShipSpeed + 1e-9,
        'a pushed ship exceeded the surge speed cap'
      );
      invariant(field.getAsteroid(rock.id) === undefined, 'broken surge rock remained');
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'SURGE ROCK · ONE RING',
        'break the rock → its ring pushes each nearby pilot outward once',
        frame,
        PALETTE.SURGE
      );
      runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
        surgeTick += 1;
        if (!broken && surgeTick === 8 * SIM_TICKS_PER_FRAME) {
          const outcome = field.registerLaserHit(rock.id, 'shooter');
          invariant(outcome.outcome === 'destroyed', 'surge rock survived its laser hit');
          broken = true;
          ringTicks = 0;
        }
        for (const member of crew) {
          member.actor.position = member.ship.position;
          member.actor.velocity = member.ship.velocity;
        }
        rings.advance(surgeTick);
        if (ringTicks >= 0) {
          ringTicks += 1;
        }
        for (const member of crew) {
          maxPushedSpeed = Math.max(
            maxPushedSpeed,
            pushes.has(member.id) ? Math.hypot(member.ship.velocity.x, member.ship.velocity.y) : 0
          );
          member.ship.update();
        }
      });
      if (!broken) {
        drawRoid(ctx, rock, displayScale);
      }
      if (ringTicks > 0 && ringTicks < SURGE_LIFETIME_FRAMES) {
        drawSurgeRingArtwork(
          ctx,
          screenPoint(origin, displayScale),
          surgeRingRadius(ringTicks) * displayScale,
          ringTicks / SURGE_LIFETIME_FRAMES,
          displayScale
        );
      }
      if (frame >= 4 && frame < 8) {
        const travelled = (frame - 3) * 22;
        drawLaser(
          ctx,
          display({
            x: shotStart.x + shotDirection.x * travelled,
            y: shotStart.y + shotDirection.y * travelled,
          }),
          shotDirection
        );
      }
      for (const member of crew) {
        const at = display(member.ship.position);
        drawShip(
          ctx,
          member.kitId,
          at,
          member.ship.angle,
          member.id === 'outside' ? PALETTE.HUD_MUTED : PALETTE.LOCAL,
          member.ship.r
        );
        if (
          pushes.has(member.id) &&
          Math.hypot(member.ship.velocity.x, member.ship.velocity.y) > 0.2
        ) {
          drawArrow(ctx, at, member.ship.velocity, PALETTE.SURGE, 5);
        }
      }
      let tag = 'crew gathers around a ringed rock';
      if (broken && ringTicks < SURGE_LIFETIME_FRAMES) {
        tag = 'ring front pushes each pilot once';
      } else if (broken) {
        tag = 'push fades back to cruise · outside pilot untouched';
      } else if (frame >= 4) {
        tag = 'one laser hit breaks it';
      }
      drawTag(ctx, tag, 330, 286, PALETTE.HUD_MUTED);
    },
  };
}

function makeReflectionDemo(): Demo {
  const center = { x: 0, y: 0 };
  const cluster = layoutReflectiveCluster(center).map((placement, index) => {
    const rock = makeAsteroid(
      `reflector-${index}`,
      placement.position,
      ASTEROID_INTERACTIONS.reflectiveSize,
      'metal',
      placement.rotation
    );
    rock.vertices = 6;
    rock.offsets = [1, 0.8, 1, 1, 0.8, 1];
    rock.phenomenon = {
      kind: 'reflective',
      clusterId: 'demo-cluster',
      energy: 0,
      maxEnergy: ASTEROID_INTERACTIONS.reflectiveEnergy,
    };
    return rock;
  });
  const laneAngle = (Math.PI * 3) / 10;
  const laneRadius = 260;
  const start = {
    x: center.x + Math.cos(laneAngle) * laneRadius,
    y: center.y + Math.sin(laneAngle) * laneRadius,
  };
  const direction = { x: -Math.cos(laneAngle), y: -Math.sin(laneAngle) };
  const preview = previewChargedReflections(start, direction, cluster, 800, 1);
  invariant(preview.impacts.length >= 1, 'reflection preview found no impact');
  invariant(preview.impacts.length >= 3, 'reflection preview did not chain three impacts');
  invariant(preview.finalDirection.x < 0, 'reflection did not reverse the laser direction');
  const displayScale = 0.58;
  const pathLengths = preview.segments.map((segment) =>
    Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y)
  );
  const pathAt = (distance: number): { position: Position; direction: Position } => {
    let remaining = Math.max(0, Math.min(distance, preview.traveledDistance));
    for (const [index, segment] of preview.segments.entries()) {
      const length = pathLengths[index] ?? 0;
      if (length <= 1e-9) {
        continue;
      }
      const dx = segment.end.x - segment.start.x;
      const dy = segment.end.y - segment.start.y;
      if (remaining > length && index < preview.segments.length - 1) {
        remaining -= length;
        continue;
      }
      const fraction = Math.min(1, remaining / length);
      return {
        position: {
          x: segment.start.x + dx * fraction,
          y: segment.start.y + dy * fraction,
        },
        direction: { x: dx / length, y: dy / length },
      };
    }
    return { position: { ...center }, direction: preview.finalDirection };
  };
  return {
    id: 'reflection',
    posterFrame: 11,
    verify: () =>
      invariant(preview.segments.length >= 4, 'reflection path lacks a chained segment'),
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'REFLECTIVE ASTEROID',
        'aim through the entry gap → chain three ricochets',
        frame,
        PALETTE.LASER_LOCAL
      );
      for (const rock of cluster) {
        drawRoid(ctx, rock, displayScale);
      }
      const progress = frame / (FRAME_COUNT - 1);
      const distance = progress * preview.traveledDistance;
      for (const segment of preview.segments) {
        const startPoint = screenPoint(segment.start, displayScale);
        const endPoint = screenPoint(segment.end, displayScale);
        ctx.save();
        ctx.globalAlpha = 0.18;
        renderSegment(
          ctx,
          startPoint.x,
          startPoint.y,
          endPoint.x,
          endPoint.y,
          PALETTE.HUD_MUTED,
          1.2,
          0.5
        );
        ctx.restore();
      }
      let remaining = distance;
      let impactIndex = 0;
      for (const [index, segment] of preview.segments.entries()) {
        const length = pathLengths[index] ?? 0;
        if (length <= 1e-9 || remaining <= 0) {
          break;
        }
        const fraction = Math.min(1, remaining / length);
        const endpoint = {
          x: segment.start.x + (segment.end.x - segment.start.x) * fraction,
          y: segment.start.y + (segment.end.y - segment.start.y) * fraction,
        };
        const startPoint = screenPoint(segment.start, displayScale);
        const endPoint = screenPoint(endpoint, displayScale);
        renderSegment(
          ctx,
          startPoint.x,
          startPoint.y,
          endPoint.x,
          endPoint.y,
          PALETTE.LASER_LOCAL,
          2,
          3.5
        );
        if (fraction >= 1 && segment.asteroidId) {
          const impact = preview.impacts[impactIndex];
          impactIndex += 1;
          if (impact) {
            drawRing(
              ctx,
              { x: impact.point.x * displayScale, y: impact.point.y * displayScale },
              8 * displayScale,
              PALETTE.LASER_LOCAL,
              0.8
            );
          }
        }
        remaining -= length;
        if (fraction < 1) {
          break;
        }
      }
      const head = pathAt(distance);
      drawLaser(
        ctx,
        { x: head.position.x * displayScale, y: head.position.y * displayScale },
        head.direction
      );
      drawTag(ctx, 'entry gap → chain ricochets', 340, 112, PALETTE.LASER_LOCAL);
      drawTag(ctx, 'each bounce raises shot energy', 370, 286, PALETTE.HUD_MUTED);
    },
  };
}

function makeSatellitesDemo(): Demo {
  const recording = recordSatelliteDemo(FRAME_COUNT, SIM_TICKS_PER_FRAME);
  invariant(recording.length === FRAME_COUNT, 'satellite recording length changed');
  invariant(recording[0]?.length === 6, 'satellite recording lost a profile');
  invariant(
    new Set(SATELLITE_PROFILES.map((profile) => profile.typeId)).size === 6,
    'satellite pickup hulls are not all represented'
  );
  return {
    id: 'satellites',
    posterFrame: 12,
    verify: () => {
      invariant(
        recording.every((panels) => panels.length === 6),
        'satellite recording does not keep all profiles visible'
      );
      invariant(
        recording.every((panels) =>
          panels.every((panel, index) => {
            const first = recording[0]?.[index]?.pickup;
            return (
              first &&
              panel.pickup.position.x === first.position.x &&
              panel.pickup.position.y === first.position.y &&
              panel.pickup.angle === first.angle
            );
          })
        ),
        'loose satellite hardware must remain stationary'
      );
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'EO SATELLITES',
        'stationary pickups · collect to deploy',
        frame,
        WIRE_PALETTE.SATELLITE
      );
      const panels: readonly SatelliteDemoPanel[] = recording[frame] ?? [];
      const displayScale = 0.3;
      for (const [index, panel] of panels.entries()) {
        const { pickup } = panel;
        const profile = SATELLITE_PROFILES.find((candidate) => candidate.typeId === pickup.typeId);
        if (profile === undefined) {
          continue;
        }
        const column = index % 2;
        const row = Math.floor(index / 2);
        const panelOrigin = {
          x: column === 0 ? -185 : 105,
          y: -85 + row * 80,
        };
        const position = {
          x: panelOrigin.x + pickup.position.x * displayScale,
          y: panelOrigin.y + pickup.position.y * displayScale,
        };
        const screen = screenPoint(position);
        drawSatellitePickupGlow(ctx, pickup, screen, 17);
        renderSatellite(ctx, pickup.typeId, screen.x, screen.y, 17, pickup.angle, pickup.color);
        ctx.save();
        ctx.fillStyle = PALETTE.HUD;
        ctx.font = '700 18px Arial';
        ctx.fillText(profile.displayName, screen.x - 55, screen.y - 22);
        ctx.restore();
      }
      drawTag(ctx, 'six collectible hulls', 410, 315, PALETTE.HUD_MUTED);
    },
  };
}

interface PickupView {
  typeId: SatellitePickupTypeId;
  position: Position;
  angle: number;
  radius: number;
  color: string;
  state: 'loose' | 'stored' | 'orbiting' | 'broken';
  health: number;
  maxHealth: number;
}

function drawPickup(ctx: RenderContext, pickup: PickupView, scale = 1): void {
  const screen = screenPoint(pickup.position, scale);
  const radius = Math.max(6, pickup.radius * scale);
  drawSatellitePickupGlow(ctx, pickup, screen, radius);
  renderSatellite(ctx, pickup.typeId, screen.x, screen.y, radius, pickup.angle, pickup.color);
  drawSatelliteHealth(ctx, pickup, screen, radius);
}

function drawShipHealthCapsule(ctx: RenderContext, ship: Ship): void {
  const screen = screenPoint(ship.position);
  const width = ship.r * 2.4;
  const y = screen.y - ship.r - 10;
  const left = screen.x - width / 2;
  const fraction = Math.max(0, Math.min(1, ship.health / ship.maxHealth));
  ctx.save();
  ctx.lineWidth = VISUAL.HEALTH_CAPSULE_HEIGHT;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = PALETTE.HUD_MUTED;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(left + width, y);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = PALETTE.HEALTH;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(left + width * fraction, y);
  ctx.stroke();
  ctx.restore();
}

function makeSurvivalDemo(): Demo {
  const ship = new Ship({ position: { x: -92, y: 0 }, kitId: 'scout' });
  ship.angle = 0;
  const rock = makeAsteroid('survival-rock', { x: 130, y: 0 }, 32, 'rubble', 0.35);
  rock.velocity = { x: -1.4, y: 0 };
  let impacted = false;
  let impactFrame = -1;
  let postImpactTicks = 0;
  const initialHealth = ship.health;

  return {
    id: 'survival',
    posterFrame: 34,
    verify: () => {
      invariant(impacted && impactFrame >= 0, 'asteroid never reached the survival ship');
      invariant(
        ship.health === initialHealth - DAMAGE.ASTEROID_COLLISION,
        'environmental impact used the wrong damage amount'
      );
      invariant(!ship.exploding, 'one environmental impact should leave the ship alive');
      invariant(postImpactTicks > 0, 'survival scene did not continue after impact');
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'SURVIVAL · ASTEROID IMPACT',
        'environmental hit → 25 HP → keep flying',
        frame,
        PALETTE.DANGER
      );
      runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
        if (!impacted) {
          const next = stepAsteroidMotion(rock.position, rock.velocity);
          rock.position = next.position;
          rock.velocity = next.velocity;
          if (circlesOverlap(ship.position, ship.r, rock.position, rock.size)) {
            ship.takeDamage(DAMAGE.ASTEROID_COLLISION);
            applyShipImpactFlash(ship);
            ship.velocity = { x: 0.85, y: 0 };
            impacted = true;
            impactFrame = frame;
            // Keep the rock in view after contact while the ship clears the hazard.
            rock.velocity = { x: -0.15, y: 0 };
          }
        } else {
          ship.position.x += ship.velocity.x;
          const next = stepAsteroidMotion(rock.position, rock.velocity);
          rock.position = next.position;
          rock.velocity = next.velocity;
          postImpactTicks += 1;
          tickShipImpactFlash(ship);
        }
      });
      drawRoid(ctx, rock);
      drawShip(ctx, 'scout', ship.position, ship.angle, PALETTE.LOCAL, ship.r, impacted);
      drawShipHealthCapsule(ctx, ship);
      if (ship.impactFlashFrames > 0) {
        const progress = 1 - ship.impactFlashFrames / SHIP.IMPACT_FLASH_FRAMES;
        drawRing(ctx, ship.position, ship.r * (1.15 + progress * 0.55), PALETTE.DANGER, 0.85);
      }
      if (impacted) {
        drawArrow(ctx, ship.position, ship.velocity, PALETTE.LOCAL, 22);
      }
      drawTag(
        ctx,
        impacted ? `SURVIVES · ${ship.health}/${ship.maxHealth} HP` : 'asteroid approaching',
        365,
        112,
        impacted ? PALETTE.HEALTH : PALETTE.DANGER
      );
      drawTag(
        ctx,
        impacted
          ? `asteroid impact · ${DAMAGE.ASTEROID_COLLISION} HP · flight continues`
          : 'environmental hazard · steer clear or take one hit',
        340,
        286,
        PALETTE.HUD_MUTED
      );
    },
  };
}

function makePickupsDemo(): Demo {
  const manager = new SatellitePickupManager(new RNGService(0x7a11ce55));
  const created = manager.createPickups(2);
  const first = created[0];
  if (first === undefined) {
    throw new Error('wiki-media verification failed: pickup manager did not create Landsat 7');
  }
  const owner = {
    id: 'pilot',
    position: { x: 0, y: 0 },
    radius: hullRadiusForKit('scout'),
    health: 100,
    exploding: false,
  };
  manager.collect(first.id, owner);
  manager.equipSpares([owner]);
  const collected = manager.getPickup(first.id);
  invariant(
    collected?.state === 'orbiting' && collected.ownerId === 'pilot',
    'collected pickup did not deploy into orbit'
  );
  let sawOrbiting = false;
  let sawDamaged = false;
  let interceptedShot = false;
  const impactFrame = 12;
  return {
    id: 'pickups',
    posterFrame: 14,
    verify: () => {
      const current = manager.getPickup(first.id);
      invariant(sawOrbiting, 'pickup orbit did not run');
      invariant(interceptedShot && sawDamaged, 'pickup did not intercept a laser shot');
      invariant(
        current !== undefined && current.state === 'orbiting',
        'damaged pickup stopped orbiting'
      );
      invariant(
        current !== undefined &&
          Math.abs(
            current.health -
              (current.maxHealth -
                DAMAGE.LASER_HIT -
                (FRAME_COUNT * SIM_TICKS_PER_FRAME * current.maxHealth) /
                  SATELLITE_PICKUP.LIFETIME_FRAMES)
          ) < 1e-8,
        'pickup health changed by the wrong amount'
      );
    },
    render: (ctx, frame) => {
      drawFrameChrome(
        ctx,
        'SATELLITE PICKUPS',
        'collect Landsat 7 → it orbits and scans until health runs out',
        frame,
        WIRE_PALETTE.SATELLITE
      );
      runSimulationTicks(SIM_TICKS_PER_FRAME, () => {
        manager.update([owner]);
        if (!interceptedShot && frame >= impactFrame) {
          const damaged = manager.damage(first.id, DAMAGE.LASER_HIT);
          interceptedShot = damaged !== null;
        }
        const current = manager.getPickup(first.id);
        sawOrbiting ||= current?.state === 'orbiting';
        sawDamaged ||= current !== undefined && current.health < current.maxHealth;
      });
      const pickups = manager.getAllPickups();
      const firstPickup = pickups.find((pickup) => pickup.id === first.id);
      if (firstPickup) {
        if (firstPickup.state === 'orbiting') {
          drawRing(
            ctx,
            { x: 0, y: 0 },
            Math.max(
              SATELLITE_PICKUP.ORBIT_RADIUS,
              owner.radius + firstPickup.radius + SATELLITE_PICKUP.ORBIT_GAP
            ),
            WIRE_PALETTE.SATELLITE,
            0.28
          );
        }
        const pickupScale = 1.35;
        if (frame <= impactFrame && firstPickup.state === 'orbiting') {
          const shotProgress = Math.min(1, frame / impactFrame);
          const shotPosition = {
            x: firstPickup.position.x - 120 + shotProgress * 120,
            y: firstPickup.position.y,
          };
          drawLaser(
            ctx,
            { x: shotPosition.x * pickupScale, y: shotPosition.y * pickupScale },
            { x: 1, y: 0 },
            PALETTE.LASER_LOCAL
          );
        }
        drawPickup(ctx, firstPickup, pickupScale);
      }
      const loose = pickups.find((pickup) => pickup.id !== first.id);
      if (loose) {
        drawPickup(ctx, loose, 0.35);
      }
      drawShip(ctx, 'scout', { x: 0, y: 0 }, 0, PALETTE.LOCAL, getShipKit('scout').size / 2);
      drawTag(
        ctx,
        firstPickup?.state === 'orbiting'
          ? `${firstPickup.name} orbit · ${Math.ceil(firstPickup.health)}/${firstPickup.maxHealth} HP`
          : firstPickup?.state === 'loose'
            ? `${firstPickup.name} released`
            : `${firstPickup?.name ?? 'Landsat 7'} collected`,
        340,
        112,
        WIRE_PALETTE.SATELLITE
      );
      drawTag(
        ctx,
        'deploys on pickup · orbiting hardware can be damaged',
        320,
        286,
        PALETTE.HUD_MUTED
      );
    },
  };
}

function buildDemos(): Demo[] {
  return [
    makeScoutDemo(),
    makeHaulerDemo(),
    makeMovementDemo(),
    makeTerrainDemo(),
    makeCargoDemo(),
    makeLootDemo(),
    makeReflectionDemo(),
    makeSurgeDemo(),
    makeSatellitesDemo(),
    makePickupsDemo(),
    makeSurvivalDemo(),
  ];
}

function verifyCoverage(): void {
  const metadataIds = Object.keys(media).sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0
  );
  const expectedIds = [...MEDIA_IDS].sort();
  invariant(
    JSON.stringify(metadataIds) === JSON.stringify(expectedIds),
    'media metadata IDs do not match generator IDs'
  );
  for (const id of MEDIA_IDS) {
    const entry = media[id];
    if (entry === undefined) {
      throw new Error(`wiki-media verification failed: missing metadata for ${id}`);
    }
    for (const source of entry.sources) {
      invariant(existsSync(resolve(source)), `missing cited source ${source}`);
    }
  }
}

function verifyCrewToolDemonstrations(): void {
  const engine = new GameEngine(getTerrainSeed());
  try {
    const scoutSocket = new RecordingSocket();
    const haulerSocket = new RecordingSocket();
    const scout = engine.addPlayer('media-scout', 'Scout', scoutSocket, { x: 0, y: 0 }, 'scout');
    const hauler = engine.addPlayer(
      'media-hauler',
      'Hauler',
      haulerSocket,
      { x: 100, y: 0 },
      'hauler'
    );
    scout.spawnProtectionTimer = 0;
    hauler.spawnProtectionTimer = 0;
    for (const rock of engine.asteroidManager.getAllAsteroids()) {
      engine.asteroidLifecycle.remove(rock.id);
    }
    parkSatellitePickups(engine.satellitePickupManager);
    const rock: AsteroidData = {
      ...makeAsteroid('media-ore', { x: 200, y: 0 }, 34, 'metal'),
      ore: 'metal',
    };
    engine.asteroidLifecycle.insert(rock);
    const resolveFlight = () => {
      for (let frame = 0; frame < 100; frame++) {
        if (![scout, hauler].some((pilot) => pilot.utilityFlight?.phase === 'outbound')) {
          return;
        }
        engine.toolFlights.advance();
      }
      throw new Error('wiki-media verification failed: tool flight did not resolve');
    };
    invariant(engine.abilities.use(scout.id), 'authoritative Scout scan did not launch');
    resolveFlight();
    invariant(rock.surveyedBy?.includes(scout.id) === true, 'authoritative scan did not tag metal');
    const broadcaster = new GameStateBroadcaster(engine);
    broadcaster.negotiateSnapshot(scoutSocket);
    broadcaster.negotiateSnapshot(haulerSocket);
    broadcaster.broadcastGameState();
    for (const socket of [scoutSocket, haulerSocket]) {
      const raw = socket.sent.at(-1);
      invariant(raw !== undefined, 'crew demonstration recipient received no snapshot');
      const decoded = new SnapshotDecoder('live').readMessage(raw, { acceptSnapshots: true });
      invariant(decoded.kind === 'snapshot', 'crew demonstration snapshot was rejected');
      const received = decoded.state.asteroids.find((row) => row.id === rock.id);
      invariant(
        received?.material === 'metal' && received.surveyedBy?.includes(scout.id) === true,
        'nearby crew recipient did not receive the surveyed metal'
      );
    }
    invariant(engine.abilities.use(hauler.id), 'authoritative Hauler tow did not launch');
    resolveFlight();
    invariant(hauler.harpoonTargetId === rock.id, 'authoritative tow did not attach');
    const furnace = FURNACES[0];
    invariant(furnace !== undefined, 'crew demonstration has no furnace');
    // Arrange the illustrated arrival; the real engine consumes and pays it.
    rock.position = { ...furnace.position };
    hauler.position = { x: furnace.position.x + 100, y: furnace.position.y };
    const before = [scout.score, hauler.score] as const;
    engine.furnaceDeliveries.advance();
    invariant(
      scout.score === before[0] + 540 && hauler.score === before[1] + 540,
      'authoritative furnace did not pay both pilots the illustrated 540 points'
    );
    invariant(
      engine.asteroidManager.getAsteroid(rock.id) === undefined,
      'delivery did not consume the rock'
    );
    invariant(hauler.harpoonTargetId === null, 'delivery did not release the tow');
    invariant(
      engine.furnaceDeliveries.drainDeliveries().length === 1,
      'delivery receipt was not emitted once'
    );
    engine.furnaceDeliveries.advance();
    invariant(
      scout.score === before[0] + 540 &&
        hauler.score === before[1] + 540 &&
        engine.furnaceDeliveries.drainDeliveries().length === 0,
      'the same illustrated arrival paid twice'
    );
  } finally {
    engine.stopGameLoop();
  }
}

function renderRun(root: string): RenderedRun {
  verifyCrewToolDemonstrations();
  const demos = buildDemos();
  const frameHashes: Partial<Record<MediaId, string[]>> = {};
  for (const demo of demos) {
    const directory = join(root, demo.id);
    mkdirSync(directory, { recursive: true });
    const hashes: string[] = [];
    world = createWorldFrame();
    flameRandom = seededRandom(SEED);
    for (let frame = 0; frame < FRAME_COUNT; frame += 1) {
      beginWorldFrame(frame);
      const overlay = createCanvas(WIDTH, HEIGHT);
      demo.render(overlay.getContext('2d'), frame);
      const canvas = composeFrame(overlay);
      const png = canvas.toBuffer('image/png');
      const path = join(directory, `frame-${String(frame).padStart(2, '0')}.png`);
      writeFileSync(path, png);
      hashes.push(sha256(png));
    }
    demo.verify();
    frameHashes[demo.id] = hashes;
  }
  return { root, frameHashes, demos };
}

function encodeGif(python: string, frames: string, output: string): void {
  const result = spawnSync(python, [ENCODER_SCRIPT, frames, output, '--fps', String(FPS)], {
    encoding: 'utf8',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${ENCODER_SCRIPT} failed (${result.status}): ${result.stderr}`);
  }
}

function parseArgs(): { output: string; python: string; verifyOnly: boolean } {
  let output = COMMITTED_OUTPUT;
  let python = process.env['WIKI_MEDIA_PYTHON'] ?? 'python3';
  let verifyOnly = false;
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--output') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0) {
        throw new Error('--output needs a directory');
      }
      output = resolve(value);
      index += 1;
    } else if (arg === '--python') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0) {
        throw new Error('--python needs an executable path');
      }
      python = value;
      index += 1;
    } else if (arg === '--verify') {
      verifyOnly = true;
    } else {
      throw new Error(`Unknown wiki-media option: ${arg}`);
    }
  }
  return { output, python, verifyOnly };
}

function cleanOutput(output: string): void {
  mkdirSync(output, { recursive: true });
  for (const name of readdirSync(output)) {
    if (name.endsWith('.gif') || name.endsWith('.png') || name === 'manifest.json') {
      rmSync(join(output, name), { force: true });
    }
  }
}

function verifyExistingOutput(output: string, expectedManifest: MediaManifest): void {
  invariant(existsSync(output), `missing media output directory ${output}`);
  const expected = new Set<string>(['manifest.json']);
  for (const id of MEDIA_IDS) {
    expected.add(`${id}.gif`);
    expected.add(`${id}.png`);
  }
  for (const name of expected) {
    invariant(existsSync(join(output, name)), `missing generated asset ${join(output, name)}`);
  }
  for (const name of readdirSync(output)) {
    if (
      (name.endsWith('.gif') || name.endsWith('.png') || name === 'manifest.json') &&
      !expected.has(name)
    ) {
      throw new Error(`wiki-media verification failed: stale asset ${join(output, name)}`);
    }
  }
  let actualManifest: MediaManifest;
  try {
    actualManifest = JSON.parse(
      readFileSync(join(output, 'manifest.json'), 'utf8')
    ) as MediaManifest;
  } catch (error) {
    throw new Error(
      `wiki-media verification failed: unreadable manifest (${error instanceof Error ? error.message : JSON.stringify(error)})`,
      { cause: error }
    );
  }
  invariant(
    actualManifest.version === expectedManifest.version &&
      actualManifest.platform === expectedManifest.platform &&
      actualManifest.seed === expectedManifest.seed &&
      actualManifest.simulationFps === expectedManifest.simulationFps &&
      actualManifest.ticksPerFrame === expectedManifest.ticksPerFrame &&
      actualManifest.width === expectedManifest.width &&
      actualManifest.height === expectedManifest.height &&
      actualManifest.fps === expectedManifest.fps &&
      actualManifest.frameCount === expectedManifest.frameCount &&
      actualManifest.encoder === expectedManifest.encoder,
    'existing manifest metadata is stale'
  );
  for (const id of MEDIA_IDS) {
    const expectedAsset = expectedManifest.assets[id];
    const actualAsset = actualManifest.assets[id];
    if (expectedAsset === undefined || actualAsset === undefined) {
      throw new Error(`wiki-media verification failed: missing manifest asset ${id}`);
    }
    invariant(
      JSON.stringify(actualAsset) === JSON.stringify(expectedAsset),
      `existing manifest asset is stale for ${id}`
    );
    invariant(
      sha256(readFileSync(join(output, `${id}.gif`))) === expectedAsset.gifSha256,
      `existing GIF bytes are stale for ${id}`
    );
    invariant(
      sha256(readFileSync(join(output, `${id}.png`))) === expectedAsset.posterSha256,
      `existing poster bytes are stale for ${id}`
    );
  }
}

function main(): void {
  verifyCoverage();
  const { output, python, verifyOnly } = parseArgs();
  if ((verifyOnly || output === COMMITTED_OUTPUT) && HOST_PLATFORM !== BASELINE_PLATFORM) {
    throw new Error(
      `wiki-media baseline belongs to ${BASELINE_PLATFORM}; this host is ${HOST_PLATFORM}. Preview with --output <dir>, or commit the baseline from CI's wiki-media lane (docs/wiki-maintenance.md).`
    );
  }
  invariant(existsSync(ENCODER_SCRIPT), `missing encoder ${ENCODER_SCRIPT}`);
  const tempRoot = mkdtempSync(join(tmpdir(), 'georoids-wiki-media-'));
  try {
    const runA = renderRun(join(tempRoot, 'run-a'));
    const runB = renderRun(join(tempRoot, 'run-b'));
    const gifsA = join(tempRoot, 'gifs-a');
    const gifsB = join(tempRoot, 'gifs-b');
    mkdirSync(gifsA, { recursive: true });
    mkdirSync(gifsB, { recursive: true });
    const assetManifests: Partial<Record<MediaId, AssetManifest>> = {};
    const demos = runA.demos;

    for (const id of MEDIA_IDS) {
      const framesA = runA.frameHashes[id];
      const framesB = runB.frameHashes[id];
      if (framesA === undefined || framesB === undefined) {
        throw new Error(`wiki-media verification failed: missing frame hashes for ${id}`);
      }
      invariant(
        JSON.stringify(framesA) === JSON.stringify(framesB),
        `${id} frames are not reproducible`
      );
      const gifA = join(gifsA, `${id}.gif`);
      const gifB = join(gifsB, `${id}.gif`);
      encodeGif(python, join(runA.root, id), gifA);
      encodeGif(python, join(runB.root, id), gifB);
      const gifBytesA = readFileSync(gifA);
      const gifBytesB = readFileSync(gifB);
      invariant(sha256(gifBytesA) === sha256(gifBytesB), `${id} GIF encoding is not reproducible`);
      const demo = demos.find((candidate) => candidate.id === id);
      if (demo === undefined) {
        throw new Error(`wiki-media verification failed: missing demo for ${id}`);
      }
      const posterPath = join(
        runA.root,
        demo.id,
        `frame-${String(demo.posterFrame).padStart(2, '0')}.png`
      );
      const posterBytes = readFileSync(posterPath);
      assetManifests[id] = {
        frameHashes: framesA,
        gifSha256: sha256(gifBytesA),
        posterSha256: sha256(posterBytes),
      };
    }

    const manifest: MediaManifest = {
      version: 2,
      platform: HOST_PLATFORM,
      seed: SEED,
      simulationFps: GAME.FPS,
      ticksPerFrame: SIM_TICKS_PER_FRAME,
      width: WIDTH,
      height: HEIGHT,
      fps: FPS,
      frameCount: FRAME_COUNT,
      encoder: ENCODER_VERSION,
      assets: assetManifests,
    };
    if (verifyOnly) {
      verifyExistingOutput(output, manifest);
    } else {
      cleanOutput(output);
      for (const demo of demos) {
        const gif = join(gifsA, `${demo.id}.gif`);
        const posterPath = join(
          runA.root,
          demo.id,
          `frame-${String(demo.posterFrame).padStart(2, '0')}.png`
        );
        const gifBytes = readFileSync(gif);
        const posterBytes = readFileSync(posterPath);
        writeFileSync(join(output, `${demo.id}.gif`), gifBytes);
        writeFileSync(join(output, `${demo.id}.png`), posterBytes);
      }
      writeFileSync(join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    process.stdout.write(
      `${verifyOnly ? 'wiki media verified' : 'wiki media generated'}: ${MEDIA_IDS.length} GIFs + ${MEDIA_IDS.length} posters\n`
    );
    process.stdout.write(`output: ${output}\n`);
    process.stdout.write(
      `seed: ${SEED} · ${WIDTH}x${HEIGHT} · ${FRAME_COUNT} frames · ${FPS} fps · ${GAME.FPS} Hz simulation · ${SIM_TICKS_PER_FRAME} ticks/frame\n`
    );
    process.stdout.write(`encoder: ${ENCODER_VERSION}\n`);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
