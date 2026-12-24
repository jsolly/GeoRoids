import { cellWorldBounds, exploredCells } from '../../shared/exploration';
import { RICOCHET_COURT } from '../../shared/ricochetCourt';
import { WORLD } from '../../shared/world';
import type { MapAsset, Position } from '../../shared-types';
import { PlayerManager } from '../entities/player/PlayerManager';
import type { Roid } from '../entities/roid/Roid';
import { isShortcut } from '../input/shortcut';
import { getWorldExploration, isAtlasSyncing } from '../network/worldExploration';
import { releaseBitmap, resizeBitmap } from '../rendering/bitmapBudget';
import { furnaceShortName, type HudRequirement, readObjective } from '../rendering/hud/hudModel';
import { formatRange, type HudRect, shortCount } from '../rendering/hud/hudStyle';
import { requirementIcon, requirementInk } from '../rendering/hud/objectiveCard';
import { formatMapCoordinate } from './mapCoordinates';
import {
  chartedAssets,
  chartedBelt,
  chartedNests,
  drawMapLegendMark,
  isFiniteMapPosition,
  type MAP_LEGEND_KINDS,
  type MapWindow,
  UniverseMapPainter,
} from './universeMapPainter';

export const UNIVERSE_MAP_ZOOM = {
  min: 1,
  max: 48,
  /** The opening view never pulls back further than this, however much the crew has charted. */
  openingMin: 9,
  step: 1.35,
} as const;
/** Dark ground kept round the charted ground in the opening view, in world units. */
const OPENING_MARGIN = 500;

const WORLD_DIAMETER = WORLD.radius * 2;
const BLOCKED_GAMEPLAY_KEYS = new Set([
  'Space',
  'KeyW',
  'KeyS',
  'KeyF',
  'KeyA',
  'KeyD',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'Digit1',
  'Digit2',
  'Digit3',
]);

type MapCanvasDimensions = {
  width: number;
  height: number;
  dpr: number;
};

type MapView = {
  center: Position;
  zoom: number;
};

type OrderKind = HudRequirement['kind'];

/** The crew's whole build order, of which the HUD shows one goal at a time. */
type MapOrder = Readonly<{
  title: string;
  next: string;
  items: readonly Readonly<{
    kind: OrderKind;
    name: string;
    /** What is in and what the level asks for, such as `12/40`. */
    count: string;
    share: number;
    ink: string;
  }>[];
}>;

export type UniverseMapChrome = Readonly<{
  /** How much of the world the window spans, such as `5.0 km across`. */
  span: string;
  centered: boolean;
  atlasSyncing: boolean;
  order: MapOrder;
  locations: readonly string[];
  locationPage: number;
  locationPages: number;
  locationCount: number;
}>;

/** Occlusions are the page's controls over the chart, in canvas-relative CSS pixels. */
export type UniverseMapController = {
  center(): void;
  zoomBy(factor: number): void;
  keydown(event: KeyboardEvent): void;
  setLocationPage(page: number): void;
  setOcclusions(rectangles: readonly HudRect[]): void;
  dispose(): void;
};

const LOCATION_PAGE_SIZE = 24;

let readMapRoids: () => readonly Roid[] = () => [];

export function bindUniverseMapField(source: () => readonly Roid[]): void {
  readMapRoids = source;
}

function clampZoom(zoom: number): number {
  return Math.min(UNIVERSE_MAP_ZOOM.max, Math.max(UNIVERSE_MAP_ZOOM.min, zoom));
}

/** Zoom counts from the whole world fitted to the window's shorter side. */
function mapScale(dimensions: MapCanvasDimensions, zoom: number): number {
  const fitted = Math.max(180, Math.min(dimensions.width, dimensions.height) - 16);
  return (fitted / WORLD_DIAMETER) * zoom;
}

function mapScreenDeltaToWorld(dx: number, dy: number, scale: number): Position {
  const safeScale = scale === 0 ? 1 : scale;
  return { x: dx / safeScale, y: dy / safeScale };
}

/** Keep the window over the world: no side of it drifts past the rim. */
function clampCenter(center: Position, dimensions: MapCanvasDimensions, scale: number): Position {
  const clamp = (value: number, side: number) => {
    const extent = Math.max(0, WORLD.radius - side / 2 / scale);
    return Math.min(extent, Math.max(-extent, value));
  };
  return { x: clamp(center.x, dimensions.width), y: clamp(center.y, dimensions.height) };
}

/**
 * The part of the window the controls leave clear. Each control gives up the edge that costs the
 * chart least: a row its top or bottom, a column its side.
 */
function clearWindow(
  { width, height }: MapCanvasDimensions,
  occlusions: readonly HudRect[]
): { left: number; right: number; top: number; bottom: number } {
  const inset = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const rect of occlusions) {
    const cuts = [
      { edge: 'left', to: rect.x + rect.width, side: width },
      { edge: 'right', to: width - rect.x, side: width },
      { edge: 'top', to: rect.y + rect.height, side: height },
      { edge: 'bottom', to: height - rect.y, side: height },
    ] as const;
    const cost = (cut: (typeof cuts)[number]) => Math.max(0, cut.to - inset[cut.edge]) / cut.side;
    const cheapest = cuts.reduce((best, cut) => (cost(cut) < cost(best) ? cut : best));
    inset[cheapest.edge] = Math.max(inset[cheapest.edge], cheapest.to);
  }
  return inset;
}

/**
 * The view the map opens on and Locate returns to: everything the crew has charted, filling what
 * the controls leave clear of the window, with the pilot in it. A chart too wide for that opens on
 * the pilot instead.
 */
function openingView(dimensions: MapCanvasDimensions, occlusions: readonly HudRect[]): MapView {
  const local = PlayerManager.getInstance().getLocalPlayer()?.ship.position ?? { x: 0, y: 0 };
  let [left, right, top, bottom] = [local.x, local.x, local.y, local.y];
  for (const cell of exploredCells(getWorldExploration())) {
    const { x, y, size } = cellWorldBounds(cell);
    left = Math.min(left, x);
    right = Math.max(right, x + size);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + size);
  }
  const across = right - left + OPENING_MARGIN * 2;
  const down = bottom - top + OPENING_MARGIN * 2;
  const inset = clearWindow(dimensions, occlusions);
  const clearWidth = dimensions.width - inset.left - inset.right;
  const clearHeight = dimensions.height - inset.top - inset.bottom;
  const fitted = Math.min(clearWidth / across, clearHeight / down) / mapScale(dimensions, 1);
  const wide = fitted < UNIVERSE_MAP_ZOOM.openingMin;
  const zoom = wide ? UNIVERSE_MAP_ZOOM.openingMin : clampZoom(fitted);
  const middle = wide ? local : { x: (left + right) / 2, y: (top + bottom) / 2 };
  // The middle of the clear part, not of the window, is where the chart's own middle goes.
  const scale = mapScale(dimensions, zoom);
  return {
    center: {
      x: middle.x + (inset.right - inset.left) / 2 / scale,
      y: middle.y + (inset.bottom - inset.top) / 2 / scale,
    },
    zoom,
  };
}

function readOrder(): MapOrder {
  const { title, next, requirements } = readObjective();
  return {
    title,
    next,
    items: requirements.map((goal) => ({
      kind: goal.kind,
      name: goal.kind === 'points' ? 'Score' : goal.kind,
      count: `${shortCount(Math.min(goal.have, goal.need))}/${shortCount(goal.need)}`,
      share: Math.min(1, goal.have / Math.max(1, goal.need)),
      ink: requirementInk(goal),
    })),
  };
}

/** Paint one goal of the build order as the HUD's own card shows it. */
export function paintOrderIcon(canvas: HTMLCanvasElement, kind: OrderKind): () => void {
  return paintKey(canvas, (ctx) => requirementIcon(ctx, { kind }, 10, 10, 7));
}

export function paintMapLegend(
  canvas: HTMLCanvasElement,
  kind: (typeof MAP_LEGEND_KINDS)[number]
): () => void {
  return paintKey(canvas, (ctx) => drawMapLegendMark(ctx, kind));
}

/** Paint a mark on a 20-unit square. */
function paintKey(
  canvas: HTMLCanvasElement,
  draw: (ctx: CanvasRenderingContext2D) => void
): () => void {
  resizeBitmap(canvas, 40, 40, 'map-legend', 'presentation', true);
  try {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(2, 2);
      draw(ctx);
    }
    return () => releaseBitmap(canvas);
  } catch (error) {
    releaseBitmap(canvas);
    throw error;
  }
}

function accessibleLocations(assets: readonly MapAsset[]): string[] {
  const local = PlayerManager.getInstance().getLocalPlayer();
  const crew = PlayerManager.getInstance().getNonLocalPlayers();
  const players = local ? [local, ...crew] : crew;
  const knownBelt = chartedBelt();
  const locations = [
    ...(knownBelt !== undefined
      ? [{ name: 'Asteroid belt · rich mining / surface crawlers', position: knownBelt }]
      : []),
    { name: `${RICOCHET_COURT.name} · bank-shot dueling`, position: RICOCHET_COURT.center },
    ...assets.map((asset) => ({
      name: `${furnaceShortName(asset.id, asset.name)} (${asset.kind})`,
      position: asset.position,
    })),
    ...chartedNests().map((nest) => ({
      name: nest.cleared ? 'Cleared spider nest' : 'Spider nest · guarded resource',
      position: nest.position,
    })),
    ...players
      .filter((player) => isFiniteMapPosition(player.ship.position))
      .map((player) => ({
        name: `${player.name}${player.type === 'local' ? ' (you)' : ' (crew)'}`,
        position: player.ship.position,
      })),
  ];
  return locations.map(
    ({ name, position }) =>
      `${name}: X ${formatMapCoordinate(position.x)}, Y ${formatMapCoordinate(position.y)}`
  );
}

/** Owns only canvas pixels, geometry and gestures. Opening and closing belong to runtime overlay state. */
export function mountUniverseMap(
  canvas: HTMLCanvasElement,
  onChrome: (chrome: UniverseMapChrome) => void
): UniverseMapController {
  resizeBitmap(canvas, canvas.width, canvas.height, 'map');
  const listenerScope = new AbortController();
  const { signal } = listenerScope;
  let disposed = false;
  let frameRequest: number | null = null;
  let dimensions: MapCanvasDimensions = { width: 1, height: 1, dpr: 1 };
  const view: MapView = { center: { x: 0, y: 0 }, zoom: UNIVERSE_MAP_ZOOM.openingMin };
  /** The opening view as last framed; while the pilot has not moved off it, it follows the chart. */
  let home: MapView | null = null;
  let framedFor = '';
  const mapPointers = new Map<number, Position>();
  let occlusions: readonly HudRect[] = [];
  const painter = new UniverseMapPainter();
  let nextChromeAt = 0;
  let previousChrome = '';
  let locationPage = 0;

  function publishChrome(): void {
    const now = performance.now();
    if (disposed || now < nextChromeAt) {
      return;
    }
    nextChromeAt = now + 100;
    const locations = accessibleLocations(chartedAssets());
    const locationPages = Math.max(1, Math.ceil(locations.length / LOCATION_PAGE_SIZE));
    locationPage = Math.min(locationPage, locationPages - 1);
    const chrome: UniverseMapChrome = {
      span: `${formatRange(dimensions.width / mapScale(dimensions, view.zoom))} across`,
      centered: isHome(),
      atlasSyncing: isAtlasSyncing(),
      order: readOrder(),
      locations: locations.slice(
        locationPage * LOCATION_PAGE_SIZE,
        (locationPage + 1) * LOCATION_PAGE_SIZE
      ),
      locationPage,
      locationPages,
      locationCount: locations.length,
    };
    const signature = JSON.stringify(chrome);
    if (signature !== previousChrome) {
      previousChrome = signature;
      onChrome(chrome);
    }
  }

  function mapCanvasToWorld(x: number, y: number, scale: number): Position {
    const delta = mapScreenDeltaToWorld(x - dimensions.width / 2, y - dimensions.height / 2, scale);
    return {
      x: view.center.x + delta.x,
      y: view.center.y + delta.y,
    };
  }

  function isHome(): boolean {
    return (
      home !== null &&
      Math.abs(view.zoom - home.zoom) < 0.01 &&
      Math.hypot(view.center.x - home.center.x, view.center.y - home.center.y) < 1
    );
  }

  /** The saved chart and the controls arrive after the map opens, and a window turns: frame each once. */
  function followChart(): void {
    const controls = occlusions.map(({ x, y, width, height }) =>
      [x, y, width, height].map(Math.round)
    );
    const frame = `${dimensions.width}x${dimensions.height}:${isAtlasSyncing()}:${controls.join()}`;
    if (frame !== framedFor && (home === null || isHome())) {
      goHome();
    }
    framedFor = frame;
  }

  function setViewCenter(center: Position): void {
    if (disposed) {
      return;
    }
    view.center = clampCenter(center, dimensions, mapScale(dimensions, view.zoom));
  }

  function setViewZoom(zoom: number, anchor?: { x: number; y: number }): void {
    const nextZoom = clampZoom(zoom);
    if (nextZoom === view.zoom) {
      return;
    }

    if (anchor) {
      const anchorWorld = mapCanvasToWorld(anchor.x, anchor.y, mapScale(dimensions, view.zoom));
      view.zoom = nextZoom;
      const nextScale = mapScale(dimensions, view.zoom);
      const nextAnchorWorld = mapCanvasToWorld(anchor.x, anchor.y, nextScale);
      view.center = clampCenter(
        {
          x: view.center.x + (anchorWorld.x - nextAnchorWorld.x),
          y: view.center.y + (anchorWorld.y - nextAnchorWorld.y),
        },
        dimensions,
        nextScale
      );
    } else {
      view.zoom = nextZoom;
      setViewCenter(view.center);
    }
  }

  function resizeCanvas(): void {
    if (disposed) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || window.innerWidth || 800));
    const height = Math.max(1, Math.round(rect.height || window.innerHeight || 600));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    if (
      dimensions.width === width &&
      dimensions.height === height &&
      dimensions.dpr === dpr &&
      canvas.width === Math.round(width * dpr) &&
      canvas.height === Math.round(height * dpr)
    ) {
      return;
    }
    resizeBitmap(canvas, Math.round(width * dpr), Math.round(height * dpr), 'map');
    dimensions = { width, height, dpr };
    setViewCenter(view.center);
  }

  function renderMap(): void {
    if (disposed) {
      return;
    }
    resizeCanvas();
    followChart();
    publishChrome();
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }
    context.setTransform(dimensions.dpr, 0, 0, dimensions.dpr, 0, 0);
    const chart: MapWindow = {
      width: dimensions.width,
      height: dimensions.height,
      scale: mapScale(dimensions, view.zoom),
      zoom: view.zoom,
      center: view.center,
    };
    painter.paint(context, chart, readMapRoids(), occlusions, performance.now());
  }

  function renderLoop(): void {
    if (disposed) {
      frameRequest = null;
      return;
    }
    renderMap();
    frameRequest = window.requestAnimationFrame(renderLoop);
  }

  function startRenderLoop(): void {
    if (frameRequest === null) {
      frameRequest = window.requestAnimationFrame(renderLoop);
    }
  }

  function stopRenderLoop(): void {
    if (frameRequest !== null) {
      window.cancelAnimationFrame(frameRequest);
      frameRequest = null;
    }
  }

  function releaseMapPointers(): void {
    const captured = [...mapPointers.keys()];
    mapPointers.clear();
    for (const id of captured) {
      if (canvas.hasPointerCapture?.(id)) {
        canvas.releasePointerCapture(id);
      }
    }
  }

  function handleMapKeydown(ev: KeyboardEvent): void {
    if (disposed || isShortcut(ev)) {
      return;
    }
    if (ev.code === 'Home') {
      ev.preventDefault();
      ev.stopPropagation();
      goHome();
      return;
    }
    if (ev.target instanceof HTMLButtonElement) {
      ev.stopPropagation();
      return;
    }

    let panX = 0;
    let panY = 0;
    const panStep =
      (Math.min(dimensions.width, dimensions.height) / mapScale(dimensions, view.zoom)) * 0.08;
    switch (ev.code) {
      case 'ArrowLeft':
        panX = -panStep;
        break;
      case 'ArrowRight':
        panX = panStep;
        break;
      case 'ArrowUp':
        panY = -panStep;
        break;
      case 'ArrowDown':
        panY = panStep;
        break;
      case 'Equal':
      case 'NumpadAdd':
        setViewZoom(view.zoom * UNIVERSE_MAP_ZOOM.step);
        break;
      case 'Minus':
      case 'NumpadSubtract':
        setViewZoom(view.zoom / UNIVERSE_MAP_ZOOM.step);
        break;
      default:
        if (!BLOCKED_GAMEPLAY_KEYS.has(ev.code)) {
          return;
        }
        break;
    }
    if (panX !== 0 || panY !== 0) {
      const pan = mapScreenDeltaToWorld(panX, panY, 1);
      setViewCenter({ x: view.center.x + pan.x, y: view.center.y + pan.y });
    }
    ev.preventDefault();
    ev.stopPropagation();
  }

  function canvasPoint(ev: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    };
  }

  function goHome(): void {
    const opening = openingView(dimensions, occlusions);
    view.zoom = opening.zoom;
    setViewCenter(opening.center);
    home = { center: { ...view.center }, zoom: view.zoom };
  }

  function mapGesture(): { center: Position; distance: number } | undefined {
    const contacts = [...mapPointers.values()];
    const first = contacts[0];
    if (!first) {
      return undefined;
    }
    const second = contacts[1];
    return second
      ? {
          center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
          distance: Math.hypot(second.x - first.x, second.y - first.y),
        }
      : { center: first, distance: 0 };
  }

  function onPointerDown(ev: PointerEvent): void {
    if (disposed || (ev.button !== 0 && ev.pointerType !== 'touch')) {
      return;
    }
    const point = canvasPoint(ev);
    if (point == null) {
      return;
    }
    mapPointers.set(ev.pointerId, point);
    canvas.setPointerCapture?.(ev.pointerId);
    ev.preventDefault();
  }

  function onPointerMove(ev: PointerEvent): void {
    if (disposed || !mapPointers.has(ev.pointerId)) {
      return;
    }
    const point = canvasPoint(ev);
    const before = mapGesture();
    if (!before) {
      return;
    }
    mapPointers.set(ev.pointerId, point);
    const after = mapGesture();
    if (!after) {
      return;
    }
    if (before.distance > 0 && after.distance > 0) {
      setViewZoom((view.zoom * after.distance) / before.distance, before.center);
    }
    const pan = mapScreenDeltaToWorld(
      after.center.x - before.center.x,
      after.center.y - before.center.y,
      mapScale(dimensions, view.zoom)
    );
    setViewCenter({ x: view.center.x - pan.x, y: view.center.y - pan.y });
    ev.preventDefault();
  }

  function onPointerUp(ev: PointerEvent): void {
    if (disposed || !mapPointers.delete(ev.pointerId)) {
      return;
    }
    if (canvas.hasPointerCapture?.(ev.pointerId)) {
      canvas.releasePointerCapture(ev.pointerId);
    }
  }

  function onWheel(ev: WheelEvent): void {
    if (disposed) {
      return;
    }
    const point = canvasPoint(ev);
    const direction = ev.deltaY < 0 ? UNIVERSE_MAP_ZOOM.step : 1 / UNIVERSE_MAP_ZOOM.step;
    setViewZoom(view.zoom * direction, point);
    ev.preventDefault();
  }

  let observer: ResizeObserver | undefined;
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    listenerScope.abort();
    observer?.disconnect();
    stopRenderLoop();
    releaseMapPointers();
    occlusions = [];
    releaseBitmap(canvas);
    painter.dispose();
  };
  try {
    canvas.addEventListener('pointerdown', onPointerDown, { signal });
    canvas.addEventListener('pointermove', onPointerMove, { signal });
    canvas.addEventListener('pointerup', onPointerUp, { signal });
    canvas.addEventListener('pointercancel', onPointerUp, { signal });
    canvas.addEventListener('lostpointercapture', onPointerUp, { signal });
    canvas.addEventListener('wheel', onWheel, { passive: false, signal });
    observer = new ResizeObserver(() => {
      if (!disposed) {
        renderMap();
      }
    });
    observer.observe(canvas);
    window.addEventListener('resize', renderMap, { signal });
    resizeCanvas();
    renderMap();
    startRenderLoop();
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    center() {
      if (!disposed) {
        goHome();
      }
    },
    zoomBy(factor) {
      if (!disposed) {
        setViewZoom(view.zoom * factor);
      }
    },
    keydown: handleMapKeydown,
    setLocationPage(page) {
      if (!disposed) {
        locationPage = Math.max(0, Math.floor(page));
      }
    },
    setOcclusions(rectangles) {
      if (!disposed) {
        occlusions = rectangles;
      }
    },
    dispose,
  };
}
