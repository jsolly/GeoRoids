import { afterEach, expect, test, vi } from 'vitest';
import { SHIP } from '../../../shared/constants/gameplay';
import { TERRAIN } from '../../../shared/terrainConfig';
import { ensureTerrain, getTerrainField } from '../../../shared/terrainField';
import type { ShipKitId } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../../src/constants';
import { Laser } from '../../../src/entities/laser/Laser';
import { lootScreenRadius } from '../../../src/entities/loot/lootRenderer';
import { Player } from '../../../src/entities/player/Player';
import { advanceRemotePlayerShips } from '../../../src/entities/player/remoteLasers';
import { getHaulerEquipment, getKitHullOutline } from '../../../src/entities/ship/hullOutlines';

import { canvasManager } from '../../../src/rendering/canvasSurface';
import { drawContourLaserTicks } from '../../../src/rendering/contourLaserRenderer';
import { visibleContourLayers } from '../../../src/rendering/contourRenderer';
import { meshAtlas } from '../../../src/rendering/scene/meshes';
import { PARTICLE_KIND } from '../../../src/rendering/scene/particles';
import { CREW_LOOK, hexToRgb } from '../../../src/rendering/scene/shading';
import { hexToRgba, laserBoltColor } from '../../../src/utils/colorUtils';
import { buildTestScene, lineRows, meshRows, particleRows } from '../../support/sceneRows';
import { setWindowViewport } from '../../support/viewport';

let restoreViewport = () => {};
let canvas: HTMLCanvasElement | undefined;
let previousCanvas: HTMLElement | null = null;

afterEach(() => {
  canvasManager.destroy();
  if (previousCanvas) {
    canvas?.replaceWith(previousCanvas);
  } else {
    canvas?.remove();
  }
  canvas = undefined;
  previousCanvas = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  restoreViewport();
});

function recordingContext() {
  canvasManager.destroy();
  canvas = document.createElement('canvas');
  canvas.id = 'gameCanvas';
  previousCanvas = document.querySelector('#gameCanvas');
  if (previousCanvas) {
    previousCanvas.replaceWith(canvas);
  } else {
    document.body.append(canvas);
  }
  restoreViewport = setWindowViewport(800, 600);
  canvasManager.initialize(document.querySelector<HTMLCanvasElement>('#gameCanvas'));
  const ctx = canvasManager.requireContext();
  let points: Array<{ x: number; y: number }> = [];
  let arcs: Array<Parameters<CanvasRenderingContext2D['arc']>> = [];
  let closed = false;
  let commands: Array<'move' | 'line'> = [];
  const strokes: Array<{
    points: typeof points;
    arcs: typeof arcs;
    closed: boolean;
    commands: typeof commands;
    color: typeof ctx.strokeStyle;
    width: number;
    alpha: number;
    shadow: typeof ctx.shadowColor;
    blur: number;
  }> = [];
  const begin = ctx.beginPath.bind(ctx);
  const move = ctx.moveTo.bind(ctx);
  const line = ctx.lineTo.bind(ctx);
  const close = ctx.closePath.bind(ctx);
  const arc = ctx.arc.bind(ctx);
  const stroke = ctx.stroke.bind(ctx);
  vi.spyOn(ctx, 'beginPath').mockImplementation(() => {
    points = [];
    commands = [];
    arcs = [];
    closed = false;
    begin();
  });
  vi.spyOn(ctx, 'moveTo').mockImplementation((x, y) => {
    commands.push('move');
    points.push({ x, y });
    move(x, y);
  });
  vi.spyOn(ctx, 'lineTo').mockImplementation((x, y) => {
    commands.push('line');
    points.push({ x, y });
    line(x, y);
  });
  vi.spyOn(ctx, 'closePath').mockImplementation(() => {
    closed = true;
    close();
  });
  vi.spyOn(ctx, 'arc').mockImplementation((...args) => {
    arcs.push(args);
    arc(...args);
  });
  vi.spyOn(ctx, 'stroke').mockImplementation((...args: [] | [Path2D]) => {
    strokes.push({
      points: [...points],
      arcs: [...arcs],
      closed,
      commands: [...commands],
      color: ctx.strokeStyle,
      width: ctx.lineWidth,
      alpha: ctx.globalAlpha,
      shadow: ctx.shadowColor,
      blur: ctx.shadowBlur,
    });
    Reflect.apply(stroke, ctx, args);
  });
  const fill = vi.spyOn(ctx, 'fill');
  return { ctx, strokes, fill };
}

function canvasColor(ctx: CanvasRenderingContext2D, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  const normalized = ctx.strokeStyle;
  ctx.restore();
  return normalized;
}

function pilot(id: string, type: Player['type'] = 'local') {
  return new Player({ id, name: id, type });
}

const KITS: ReadonlyArray<{ id: ShipKitId }> = [{ id: 'scout' }, { id: 'hauler' }];

test('every playable kit draws its lit hull model at its hit radius, heading and crew colour', () => {
  const local = pilot('local-hull');
  const remote = pilot('remote-hull', 'remote');
  remote.ship.position = { x: 120, y: -40 };
  for (const kit of KITS) {
    for (const player of [local, remote]) {
      player.ship.kitId = kit.id;
      player.ship.r = 24;
      player.ship.angle = 0.4;
      player.ship.health = 100;
      player.ship.exploding = false;
    }
    const rows = meshRows(buildTestScene(local, { players: [local, remote] }).frame);
    const id = kit.id === 'scout' ? 'scout' : 'hauler-tow_cable';
    expect(rows.map((row) => row.id)).toEqual([id, id]);
    for (const [index, player] of [local, remote].entries()) {
      expect(rows[index]?.x).toBe(player.ship.position.x);
      expect(rows[index]?.y).toBe(player.ship.position.y);
      expect(rows[index]?.radius).toBeCloseTo(24, 3);
      expect(rows[index]?.angle).toBeCloseTo(-0.4, 6);
    }
    expect(rows[0]?.identity).toEqual(
      [...CREW_LOOK.local.identity].map((v) => expect.closeTo(v, 5))
    );
    expect(rows[1]?.identity).toEqual(
      [...CREW_LOOK.teammate.identity].map((v) => expect.closeTo(v, 5))
    );
  }
});

test.each([
  ['scout', 'tow_cable'],
  ['hauler', 'tow_cable'],
  ['hauler', 'resource_tap'],
  ['hauler', 'boost_coupling'],
] as const)('fast travel retains the %s hull and %s equipment', (kit, utility) => {
  ensureTerrain();
  const traveler = pilot('traveler');
  const ship = traveler.ship;
  ship.kitId = kit;
  ship.haulerUtility = utility;
  ship.health = 100;
  ship.exploding = false;
  ship.angle = 0.7;
  ship.furnaceTransit = {
    sourceId: 'town-square',
    destinationId: 'street-1-0',
    startedAt: 0,
    durationMs: 3000,
  };
  // The lit hull mesh keeps the kit and its fitted utility through fast travel.
  const rows = meshRows(buildTestScene(traveler).frame);
  expect(rows.map((row) => row.id)).toEqual([kit === 'scout' ? 'scout' : `hauler-${utility}`]);
  expect(rows[0]?.radius).toBeCloseTo(ship.r, 3);
  expect(rows[0]?.angle).toBeCloseTo(-ship.angle, 6);
});

test('each Hauler utility carries its own attachment in the lit hull model', () => {
  const atlas = meshAtlas().entries;
  const counts = new Set(
    (['tow_cable', 'resource_tap', 'boost_coupling'] as const).map((utility) => {
      const entry = atlas[`hauler-${utility}`];
      // Every model is normalized so its drawn extent is the hit radius.
      expect(entry.extent).toBe(1);
      return entry.count;
    })
  );
  expect(counts.size).toBe(3);
  for (const utility of ['tow_cable', 'resource_tap', 'boost_coupling'] as const) {
    const equipment = getHaulerEquipment(utility).flatMap((line) => line.points);
    const along = equipment.map((point) => point.f);
    const across = equipment.map((point) => point.p);
    expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(0.3);
    expect(Math.max(...across) - Math.min(...across)).toBeGreaterThan(0.3);
  }
});

test('local and remote shots draw as glowing air streaks along their flight, then hits burst into sparks and a ring', () => {
  const shooter = pilot('shooter');
  const local = new Laser({ x: 30, y: 60 }, { x: 3, y: 4 }, 0, 0);
  const bounced = new Laser({ x: -20, y: 80 }, { x: 0, y: -5 }, 0, 0);
  bounced.bounceCount = 1;
  shooter.ship.lasers.push(local, bounced);
  const { frame } = buildTestScene(shooter);
  const streaks = lineRows(frame, 'air');
  expect(streaks).toHaveLength(2);
  for (const [index, shot] of [local, bounced].entries()) {
    const streak = streaks[index];
    if (!streak) {
      throw new Error('Shot drew no streak');
    }
    // The streak ends on the shot and trails straight back along its velocity.
    expect(streak.bx).toBeCloseTo(shot.position.x, 4);
    expect(streak.by).toBeCloseTo(shot.position.y, 4);
    const heading = Math.atan2(streak.by - streak.ay, streak.bx - streak.ax);
    expect(heading).toBeCloseTo(Math.atan2(shot.velocity.y, shot.velocity.x), 4);
  }
  expect(streaks[0]?.color).toEqual(
    [...hexToRgb(PALETTE.LASER_LOCAL)].map((v) => expect.closeTo(v, 5))
  );
  expect(streaks[1]?.color).toEqual(
    [...hexToRgb(laserBoltColor(PALETTE.LASER_LOCAL, 1))].map((v) => expect.closeTo(v, 5))
  );
  expect(particleRows(frame)).toHaveLength(0);

  local.updateExplodeTime();
  shooter.ship.lasers.length = 0;
  shooter.ship.lasers.push(local);
  const hit = buildTestScene(shooter).frame;
  const burst = particleRows(hit);
  expect(
    burst.filter((particle) => particle.kind === PARTICLE_KIND.spark).length
  ).toBeGreaterThanOrEqual(6);
  const ring = burst.find((particle) => particle.kind === PARTICLE_KIND.ring);
  expect(ring?.x).toBe(local.position.x);
  expect(ring?.y).toBe(local.position.y);
});

test('moving pilots repaint shots from live rows without allocating artwork', () => {
  const surfaces: HTMLCanvasElement[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = create(tag, options);
    if (element instanceof HTMLCanvasElement) {
      surfaces.push(element);
    }
    return element;
  });
  const shooter = pilot('mover');
  shooter.ship.lasers.push(new Laser({ x: 0, y: 0 }, { x: 1, y: 0 }, 0, 0));
  const scene = buildTestScene(shooter);
  for (const position of [
    { x: 10, y: 20 },
    { x: -10, y: 5 },
  ]) {
    shooter.ship.position = position;
    buildTestScene(shooter, { frame: scene.frame, builder: scene.builder });
    expect(lineRows(scene.frame, 'air')).toHaveLength(1);
  }
  expect(surfaces).toHaveLength(0);
});

test('local and remote kit engines trail exhaust aft from every nozzle only while burning and alive', () => {
  const local = pilot('local-thrust');
  const remote = pilot('remote-thrust', 'remote');
  for (const kit of KITS) {
    for (const player of [local, remote]) {
      const ship = player.ship;
      ship.kitId = kit.id;
      ship.r = 20;
      ship.angle = 0;
      ship.position = player === local ? { x: 0, y: 0 } : { x: 90, y: -40 };
      // The local engine follows thrust intent; a teammate's follows its cruise.
      ship.thrusting = true;
      ship.velocity = { x: player === local ? 0 : SHIP.MAX_VELOCITY, y: 0 };
      ship.exploding = false;
      ship.health = 100;
      const outline = getKitHullOutline(kit.id);
      const scene = buildTestScene(local, {
        players: [player],
        dtMs: 100,
        time: 1,
      });
      const exhaust = particleRows(scene.frame).filter(
        (particle) => particle.kind === PARTICLE_KIND.trail
      );
      // Every nozzle puffs, each puff streams aft from behind the hull.
      expect(exhaust.length).toBeGreaterThanOrEqual(outline.nozzles.length);
      for (const particle of exhaust) {
        expect(particle.x).toBeLessThan(ship.position.x);
        expect(particle.vx - ship.velocity.x * 60 * 0.15).toBeLessThan(0);
      }
      const nozzleSides = new Set(
        exhaust.map((particle) => Math.sign(Math.round(particle.y - ship.position.y)))
      );
      expect(nozzleSides.size).toBe(new Set(outline.nozzles.map((n) => Math.sign(n.p))).size);

      // Engines off (and a teammate at rest): the burn spools down and nothing new lights.
      ship.thrusting = false;
      ship.velocity = { x: 0, y: 0 };
      for (let step = 1; step <= 6; step++) {
        buildTestScene(local, {
          players: [player],
          dtMs: 100,
          time: 1 + step * 0.1,
          frame: scene.frame,
          builder: scene.builder,
        });
      }
      const spawned = scene.frame.particles.spawned;
      buildTestScene(local, {
        players: [player],
        dtMs: 100,
        time: 1.7,
        frame: scene.frame,
        builder: scene.builder,
      });
      expect(scene.frame.particles.spawned).toBe(spawned);

      // A destroyed hull never burns, however hard its pilot holds thrust.
      ship.thrusting = true;
      ship.exploding = true;
      ship.health = 0;
      const wreck = buildTestScene(local, { players: [player], dtMs: 100, time: 1 }).frame;
      expect(
        particleRows(wreck).filter((particle) => particle.kind === PARTICLE_KIND.trail)
      ).toHaveLength(0);
    }
  }
});

test('a destroyed scout bursts once into fire, sparks, smoke, a shock ring and a flash', () => {
  const victim = pilot('destroyed-scout');
  const ship = victim.ship;
  ship.kitId = 'scout';
  ship.r = 20;
  ship.exploding = true;
  ship.explodeTime = SHIP.EXPLODE_DURATION_FRAMES / 2;
  const scene = buildTestScene(victim);
  const burst = particleRows(scene.frame);
  const kinds = new Set(burst.map((particle) => particle.kind));
  for (const kind of [
    PARTICLE_KIND.fire,
    PARTICLE_KIND.spark,
    PARTICLE_KIND.smoke,
    PARTICLE_KIND.ring,
    PARTICLE_KIND.flash,
  ]) {
    expect(kinds.has(kind)).toBe(true);
  }
  expect(meshRows(scene.frame)).toHaveLength(0);
  const ring = burst.find((particle) => particle.kind === PARTICLE_KIND.ring);
  expect(ring?.x).toBe(ship.position.x);
  // The burst is spawned once; later frames of the same explosion only age it.
  const later = buildTestScene(victim, { frame: scene.frame, builder: scene.builder });
  expect(particleRows(later.frame)).toHaveLength(burst.length);
});

test('remote ship lifecycle advances on the shared update clock', () => {
  const remote = pilot('remote-visual', 'remote');
  const updateLifecycle = vi.spyOn(remote.ship, 'updateLifecycle');
  advanceRemotePlayerShips([remote]);
  expect(updateLifecycle).toHaveBeenCalledOnce();
});

test('terrain contours reach the scene as finite patch-local layers and laser ticks stay muted', () => {
  const { ctx, strokes } = recordingContext();
  const prior = getTerrainField();
  try {
    ensureTerrain(TERRAIN.DEFAULT_SEED, { cx: 0, cy: 0, radius: 3100 });
    const layers = visibleContourLayers(
      { x: -303, y: 337 },
      canvasManager.getViewportSize(),
      canvasManager.getPlayfieldScale()
    );
    const segments = layers.flatMap((layer) => [...layer.segments]);
    expect(segments.length).toBeGreaterThan(0);
    expect(
      segments.every(
        (segment) =>
          Number.isFinite(segment.ax) &&
          Number.isFinite(segment.ay) &&
          Number.isFinite(segment.bx) &&
          Number.isFinite(segment.by)
      )
    ).toBe(true);
    // Patch-local: every candidate lies near the view, never across the whole world.
    expect(segments.every((segment) => Math.hypot(segment.ax + 303, segment.ay - 337) < 2000)).toBe(
      true
    );
    drawContourLaserTicks({ x: -2100, y: 700 }, [{ x: -2100, y: 700 }]);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]?.points).toHaveLength(2);
    expect(strokes[0]?.color).toBe(
      canvasColor(ctx, hexToRgba(PALETTE.CONTOUR, VISUAL.CONTOUR_LASER_ALPHA))
    );
    expect(VISUAL.CONTOUR_LASER_STROKE_WIDTH).toBeLessThanOrEqual(VISUAL.LASER_STROKE_WIDTH);
    expect(lootScreenRadius(20, 1)).toBeGreaterThan(0);
    expect(lootScreenRadius(Number.POSITIVE_INFINITY, 1)).toBeNull();
  } finally {
    ensureTerrain(prior.seed, { cx: prior.cx, cy: prior.cy, radius: prior.radius });
  }
});

test('touch input targets the game canvas while the title terrain stays passive', async () => {
  vi.resetModules();
  const { InputManager } = await import('../../../src/core/services/InputManager');
  const listeners: Array<() => void> = [];
  const add = window.EventTarget.prototype.addEventListener;
  vi.spyOn(window.EventTarget.prototype, 'addEventListener').mockImplementation(function (
    this: EventTarget,
    type,
    listener,
    options
  ) {
    add.call(this, type, listener, options);
    listeners.push(() => this.removeEventListener(type, listener, options));
  });
  const titleTerrain = document.createElement('canvas');
  titleTerrain.id = 'title-terrain';
  document.body.appendChild(titleTerrain);
  const bodyClass = document.body.className;
  try {
    const { ConnectionManager } = await import('../../../src/network/services/ConnectionManager');
    const { PlayerManager } = await import('../../../src/entities/player/PlayerManager');
    const network = ConnectionManager.getInstance();
    PlayerManager.getInstance({ networkPort: network, combatNetwork: network.combatNetwork });
    const inputCanvas = document.querySelector<HTMLCanvasElement>('#gameCanvas');
    if (!inputCanvas) {
      throw new Error('Input fixture requires its canvas');
    }
    InputManager.getInstance().initializeListeners(inputCanvas);
    const gameCanvas = document.querySelector('#gameCanvas');
    if (!gameCanvas) {
      throw new Error('expected both canvases in the play shell');
    }
    expect(gameCanvas.tagName).toBe('CANVAS');
    expect(titleTerrain.tagName).toBe('CANVAS');
    const gameTouch = new Event('touchstart', { cancelable: true });
    const titleTouch = new Event('touchstart', { cancelable: true });
    gameCanvas.dispatchEvent(gameTouch);
    titleTerrain.dispatchEvent(titleTouch);
    expect(gameTouch.defaultPrevented).toBe(true);
    expect(titleTouch.defaultPrevented).toBe(false);
  } finally {
    for (const remove of listeners) {
      remove();
    }
    titleTerrain.remove();
    document.body.className = bodyClass;
    vi.resetModules();
  }
});
