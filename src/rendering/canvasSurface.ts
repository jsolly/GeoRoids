import type { Position } from '../../shared-types';
import { cameraMotionAllowed } from '../constants/user-preferences';
import { clientPerformance } from '../diagnostics/performanceMetrics';
import { suspendTerrainPrefetch } from '../physics/terrain/terrainSession';
import { shouldUseTouchControls } from '../ui/viewportChrome';
import { releaseBitmap, resizeBitmap } from './bitmapBudget';
import { PresentationCamera } from './camera';
import { paintOpaqueBackground } from './canvasBackground';
import { classifyDevice, type DeviceCategory } from './deviceCategory';
import { watchDevicePixelRatio } from './devicePixelRatioWatcher';
import {
  clearHudLayoutCache,
  type HudLayout,
  performanceCollectorSpan,
  refreshHudLayoutForCanvas,
} from './hud/hudLayout';
import {
  PLAYFIELD_CLOSE_SCALE,
  type PlayfieldSize,
  projectWorldToScreenInto,
} from './playfieldCamera';
import { configureRenderQuality, qualityAudience } from './renderQuality';
import { resolveScanDetail } from './scanDetailPolicy';
import type { SceneFrame } from './scene/sceneFrame';
import { SimpleScanRenderer, type SimpleScanScene } from './simpleScanRenderer';
import { forcedWorldBackend, type WorldBackend, WorldRenderer } from './worldRenderer';

/** Placement values only; the shell owns all surrounding DOM styles. */
export interface PlayfieldGeometry {
  readonly width: number;
  readonly height: number;
  readonly touchControls: boolean;
  readonly mobileControlsTop: number;
  /** The connection notice's centre and top edge. */
  readonly noticeX: number;
  readonly noticeY: number;
  /** The radar tip's top edge. */
  /** Screen pixels per HUD unit, which the page's own keys grow by as well. */
  readonly hudScale: number;
  readonly tipY: number;
  readonly mapX: number;
  /** The radar's top and size, so desktop can make the radar itself the map control. */
  readonly radarY: number;
  readonly radarSize: number;
  /** The phone performance collector's left edge and the room it has before the radar. */
  readonly collectorLeft: number;
  readonly collectorRoom: number;
}

/** Time constants for the camera easing out to a wide view and back to flight. */
const CAMERA_ZOOM_OUT_SECONDS = 0.14;
const CAMERA_ZOOM_IN_SECONDS = 0.2;
const SIMPLE_SCAN_MAX_PIXELS = 1_000_000;
const SIMPLE_SCAN_MAX_DIMENSION = 1536;
const SIMPLE_SCAN_DPR = 0.75;

/** Canvas DOM, viewport, and world/screen mapping. Scene composition lives in `canvas.ts`
 * so entity/HUD painters can import this module without forming an import cycle. */
class CanvasManager {
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private resizeHandler: (() => void) | null = null;
  private resizeFrame: number | null = null;
  private stopDevicePixelRatioWatcher: (() => void) | null = null;
  private readonly viewport = { width: 1, height: 1 };
  private devicePixelRatio = 1;
  private zoom = 1;
  /** The camera's speed zoom; times the Scan zoom it gives what the world is drawn at. */
  private cameraZoom = 1;
  private zoomUpdatedAt: number | null = null;
  private readonly screenViewport = { width: 1, height: 1 };
  private worldLayersZoomed = false;
  private world: WorldRenderer | null = null;
  readonly camera = new PresentationCamera();
  /** Local ship minus camera center, in world units: overlay painters add it. */
  private readonly cameraOffset = { x: 0, y: 0 };
  private cameraUpdatedAt: number | null = null;
  /**
   * The title launch's camera while its dive reveals play (`StageLanding`): where the local
   * ship's point lands on screen and at what scale. Play's own camera keeps running under it
   * (the arrival the launch lands on reads that), and takes over when the launch clears this.
   */
  private launchView: { x: number; y: number; scale: number } | null = null;
  private inputMediaQueries: MediaQueryList[] = [];
  private scanDetail: ReturnType<typeof resolveScanDetail> = {
    mode: 'full',
    reason: 'default-full',
  };
  private scanHints: {
    deviceMemory: number | 'unknown';
    hardwareConcurrency: number | 'unknown';
  } = {
    deviceMemory: 'unknown',
    hardwareConcurrency: 'unknown',
  };
  private simpleScanActive = false;
  private deviceCategory: DeviceCategory = 'unknown';
  private touchControls = false;
  private readonly simpleScanRenderer = new SimpleScanRenderer();
  private simpleScanLastStats: ReturnType<SimpleScanRenderer['draw']> | null = null;

  private publishGeometry: ((geometry: PlayfieldGeometry) => void) | undefined;

  initialize(
    canvas: HTMLCanvasElement | null,
    publishGeometry?: (geometry: PlayfieldGeometry) => void,
    worldCanvas: HTMLCanvasElement | null = null
  ): void {
    if (this.canvas) {
      this.destroy();
    }
    if (!canvas) {
      throw new Error('The game canvas is missing.');
    }
    this.canvas = canvas;
    this.publishGeometry = publishGeometry;
    const memory =
      'deviceMemory' in navigator && typeof navigator.deviceMemory === 'number'
        ? navigator.deviceMemory
        : null;
    const cores = navigator.hardwareConcurrency;
    this.scanHints = { deviceMemory: memory ?? 'unknown', hardwareConcurrency: cores || 'unknown' };
    const deviceHints = {
      userAgent: navigator.userAgent,
      coarsePointer: window.matchMedia('(pointer: coarse)').matches,
      deviceMemory: memory,
      hardwareConcurrency: cores,
    };
    this.deviceCategory = classifyDevice(deviceHints);
    this.scanDetail = resolveScanDetail(window.location.search, deviceHints);
    // The HUD canvas is transparent above the WebGL2 world; the 2D twin paints it opaque.
    this.context = canvas.getContext('2d', { alpha: worldCanvas !== null });
    if (!this.context) {
      this.destroy();
      throw new Error('A canvas rendering context is unavailable.');
    }
    const forced = forcedWorldBackend(window.location.search);
    this.world = new WorldRenderer(deviceHints.coarsePointer);
    this.world.attach(worldCanvas, forced);
    this.camera.reset();
    this.camera.setMotionAllowed(cameraMotionAllowed());
    this.resizeHandler = () => {
      if (this.resizeFrame !== null) {
        return;
      }
      if (typeof window.requestAnimationFrame !== 'function') {
        this.handleCanvasResize();
        return;
      }
      this.resizeFrame = window.requestAnimationFrame(() => {
        this.resizeFrame = null;
        this.handleCanvasResize();
      });
    };
    window.addEventListener('resize', this.resizeHandler);
    window.visualViewport?.addEventListener('resize', this.resizeHandler);
    window.visualViewport?.addEventListener('scroll', this.resizeHandler);
    const onResize = this.resizeHandler;
    this.inputMediaQueries = ['(pointer: coarse)', '(hover: none)'].map((query) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', onResize);
      return media;
    });

    this.stopDevicePixelRatioWatcher = watchDevicePixelRatio(() => {
      this.handleCanvasResize();
    });

    this.handleCanvasResize();
    clientPerformance.setRendererObservation(
      worldCanvas !== null && forced === null ? 'webgl2' : 'canvas',
      () => ({
        backend: this.getRendererBackend(),
        gpuStats: this.world?.diagnostics().gl ?? null,
        droppedRows: this.world?.diagnostics().droppedRows ?? null,
      })
    );
  }

  private viewportSize(): { width: number; height: number } {
    const vv = window.visualViewport;
    return {
      width: Math.max(1, Math.round(vv?.width ?? window.innerWidth)),
      height: Math.max(1, Math.round(vv?.height ?? window.innerHeight)),
    };
  }

  private currentDevicePixelRatio(): number {
    const dpr = window.devicePixelRatio;
    return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  }

  private applyViewportSize(): boolean {
    if (!this.canvas) {
      return false;
    }
    const { width, height } = this.viewportSize();
    const deviceDpr = this.currentDevicePixelRatio();
    const touchControls = shouldUseTouchControls();
    this.touchControls = touchControls;
    const quality = configureRenderQuality(
      window.location.search,
      qualityAudience(this.deviceCategory, touchControls)
    );
    const flightDpr = quality.maxDpr === 'native' ? deviceDpr : Math.min(deviceDpr, quality.maxDpr);
    const dpr = this.simpleScanActive
      ? Math.min(
          flightDpr,
          SIMPLE_SCAN_DPR,
          Math.sqrt(SIMPLE_SCAN_MAX_PIXELS / (width * height)),
          SIMPLE_SCAN_MAX_DIMENSION / Math.max(width, height)
        )
      : flightDpr;
    const backingWidth = Math.max(
      1,
      this.simpleScanActive ? Math.floor(width * dpr) : Math.round(width * dpr)
    );
    const backingHeight = Math.max(
      1,
      this.simpleScanActive ? Math.floor(height * dpr) : Math.round(height * dpr)
    );
    const backingSizeChanged =
      this.canvas.width !== backingWidth || this.canvas.height !== backingHeight;
    const devicePixelRatioChanged = this.devicePixelRatio !== dpr;

    this.viewport.width = width;
    this.viewport.height = height;

    this.syncPlayfieldChrome(
      width,
      height,
      refreshHudLayoutForCanvas(this.viewport),
      touchControls
    );

    resizeBitmap(this.canvas, backingWidth, backingHeight, 'playfield');

    const cssWidth = `${width}px`;
    const cssHeight = `${height}px`;
    if (this.canvas.style.width !== cssWidth) {
      this.canvas.style.width = cssWidth;
    }
    if (this.canvas.style.height !== cssHeight) {
      this.canvas.style.height = cssHeight;
    }
    this.world?.resize(
      width,
      height,
      Math.min(deviceDpr, flightDpr),
      quality.source === 'diagnostic'
    );

    if (backingSizeChanged || devicePixelRatioChanged) {
      this.restorePresentationContext();
    }
    this.devicePixelRatio = dpr;
    clientPerformance.setGraphicsSettings({
      deviceDpr,
      flightEffectiveDpr: flightDpr,
      maxDpr: quality.maxDpr,
      source: quality.source,
      touchControls,
      cssWidth: width,
      cssHeight: height,
      flightBackingWidth: Math.max(1, Math.round(width * flightDpr)),
      flightBackingHeight: Math.max(1, Math.round(height * flightDpr)),
      scanDetail: this.scanDetail.mode,
      deviceCategory: this.deviceCategory,
      scanDetailReason: this.scanDetail.reason,
      scanDeviceMemory: this.scanHints.deviceMemory,
      scanLogicalCores: this.scanHints.hardwareConcurrency,
      simpleScanDprCap: SIMPLE_SCAN_DPR,
      simpleScanPixelCap: SIMPLE_SCAN_MAX_PIXELS,
      simpleScanMaxDimension: SIMPLE_SCAN_MAX_DIMENSION,
      presentationPolicy: 'visible-canvas-simple-scan-v1',
    });
    clientPerformance.setPresentation({
      mode: this.simpleScanActive ? 'simple-scan' : 'flight',
      cssWidth: width,
      cssHeight: height,
      backingWidth,
      backingHeight,
      dprX: backingWidth / width,
      dprY: backingHeight / height,
    });
    return backingSizeChanged || devicePixelRatioChanged;
  }

  /** Publishes the DOM chrome's placement from the HUD layout just refreshed for this size. */
  private syncPlayfieldChrome(
    width: number,
    height: number,
    hud: HudLayout,
    touchControls: boolean
  ): void {
    const { miniMap, scale } = hud;
    const collector = performanceCollectorSpan(hud);
    this.publishGeometry?.({
      width,
      height,
      touchControls,
      mobileControlsTop: (hud.topClusterBottom + 10) * scale,
      noticeX: hud.notice.centerX * scale,
      noticeY: hud.notice.y * scale,
      hudScale: scale,
      tipY: hud.tipY * scale,
      mapX: miniMap.x * scale,
      radarY: miniMap.y * scale,
      radarSize: miniMap.size * scale,
      collectorLeft: collector.left,
      collectorRoom: collector.room,
    });
  }

  private handleCanvasResize(): void {
    if (this.canvas && this.context) {
      const changed = this.applyViewportSize();

      if (changed) {
        this.simpleScanRenderer.reset();
        this.context.imageSmoothingEnabled = true;
        this.context.imageSmoothingQuality = 'high';
      }
    }
  }

  destroy(): void {
    this.simpleScanRenderer.reset();
    this.simpleScanLastStats = null;
    this.simpleScanActive = false;
    this.touchControls = false;
    suspendTerrainPrefetch(false);
    this.publishGeometry = undefined;
    this.stopDevicePixelRatioWatcher?.();
    this.stopDevicePixelRatioWatcher = null;
    if (this.resizeFrame !== null) {
      window.cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = null;
    }
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
      window.visualViewport?.removeEventListener('resize', this.resizeHandler);
      window.visualViewport?.removeEventListener('scroll', this.resizeHandler);
      for (const media of this.inputMediaQueries) {
        media.removeEventListener('change', this.resizeHandler);
      }
      this.resizeHandler = null;
    }
    this.inputMediaQueries = [];
    clientPerformance.setRendererObservation('canvas', null);
    clientPerformance.setPresentation(null);
    this.world?.destroy();
    this.world = null;
    this.camera.reset();
    this.cameraOffset.x = 0;
    this.cameraOffset.y = 0;
    this.cameraUpdatedAt = null;
    this.cameraZoom = 1;
    this.launchView = null;
    clientPerformance.setScanScene('flight');
    if (this.canvas) {
      releaseBitmap(this.canvas);
    }
    this.canvas = null;
    this.context = null;
    this.viewport.width = 1;
    this.viewport.height = 1;
    this.devicePixelRatio = 1;
    this.zoom = 1;
    this.zoomUpdatedAt = null;
    this.worldLayersZoomed = false;
    this.scanDetail = { mode: 'full', reason: 'default-full' };
    this.deviceCategory = 'unknown';
    configureRenderQuality('', 'desktop');
    clearHudLayoutCache();
  }

  private get presentationZoom(): number {
    return this.zoom * this.cameraZoom;
  }

  /** Settles once the world has every picture it draws with, or has given up on it. */
  whenReady(): Promise<void> {
    return this.world?.filmed ?? Promise.resolve();
  }

  /** Have the world's WebGL2 renderer built (`WorldRenderer.begin`): the Canvas 2D twin paints until it stands. */
  buildWorld(): void {
    this.world?.begin();
  }

  worldStands(): boolean {
    return this.world?.stands() ?? false;
  }

  getRendererBackend(): 'canvas' | 'webgl2' {
    return this.world?.backend() === 'webgl2' ? 'webgl2' : 'canvas';
  }

  /** World backend, render scale, context-loss counts and GL frame statistics. */
  readWorldDiagnostics() {
    return this.world?.diagnostics() ?? null;
  }

  /**
   * Advance the presentation camera toward the local ship and open this frame's
   * scene. The ship's own pose is never smoothed: only the framing moves.
   */
  beginScene(
    target: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      cruiseSpeed: number;
      locked: boolean;
    },
    now: number
  ): SceneFrame | null {
    const world = this.world;
    if (!world) {
      return null;
    }
    const dt = this.cameraUpdatedAt === null ? 0 : now - this.cameraUpdatedAt;
    this.cameraUpdatedAt = now;
    const view = this.camera.update(
      target,
      dt,
      this.viewport.width,
      this.viewport.height,
      this.zoom
    );
    this.cameraZoom = view.zoom / this.zoom;
    this.cameraOffset.x = target.x - view.centerX;
    this.cameraOffset.y = target.y - view.centerY;
    let centerX = view.centerX;
    let centerY = view.centerY;
    let zoom = view.zoom * PLAYFIELD_CLOSE_SCALE;
    const launch = this.launchView;
    const rect = launch ? this.canvas?.getBoundingClientRect() : undefined;
    if (launch && rect && rect.width > 0) {
      zoom = launch.scale;
      centerX = target.x - (launch.x - rect.left - rect.width / 2) / zoom;
      centerY = target.y - (launch.y - rect.top - rect.height / 2) / zoom;
    }
    world.frame.begin(
      {
        centerX,
        centerY,
        zoom,
        width: this.viewport.width,
        height: this.viewport.height,
      },
      view.effectsTime
    );
    return world.frame;
  }

  /** The title launch steers the world's camera under its dive; null hands it back to play. */
  setLaunchView(view: { x: number; y: number; scale: number } | null): void {
    this.launchView = view;
  }

  /** The title launch is still flying the pilot in over play's world. */
  isLaunchViewOn(): boolean {
    return this.launchView !== null;
  }

  /** Paint the built scene: WebGL2 under a cleared HUD, or the 2D twin into the HUD canvas. */
  presentScene(now: number): WorldBackend | null {
    const world = this.world;
    const context = this.context;
    if (!world || !context) {
      return null;
    }
    return world.present(context, this.devicePixelRatio, now);
  }

  /** Where the local ship sits relative to the screen center, in CSS pixels (input reads this). */
  shipScreenOffset(): Readonly<{ x: number; y: number }> {
    return this.camera.shipScreenOffset();
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.canvas;
  }

  getContext(): CanvasRenderingContext2D | null {
    return this.context;
  }

  getViewportSize(): Readonly<PlayfieldSize> {
    return this.viewport;
  }

  clearPlayfield(): void {
    const ctx = this.context;
    const canvas = this.canvas;
    if (!ctx || !canvas) {
      return;
    }
    paintOpaqueBackground(ctx);
  }

  /**
   * Where play draws the local ship, in client CSS pixels, and how many CSS pixels one world
   * unit spans there: the title's launch lands its ship on this. Null before the playfield
   * has a laid-out canvas.
   */
  localShipView(): { x: number; y: number; scale: number } | null {
    const rect = this.canvas?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const scale = PLAYFIELD_CLOSE_SCALE * this.presentationZoom;
    return {
      x: rect.left + rect.width / 2 + this.cameraOffset.x * scale,
      y: rect.top + rect.height / 2 + this.cameraOffset.y * scale,
      scale,
    };
  }

  requireCanvas(): HTMLCanvasElement {
    if (!this.canvas) {
      throw new Error('Canvas not initialized');
    }
    return this.canvas;
  }

  requireContext(): CanvasRenderingContext2D {
    if (!this.context) {
      throw new Error('Canvas context not initialized');
    }
    return this.context;
  }

  /** Apply the same projection to painters that retain paths in world coordinates. */
  applyWorldTransform(ctx: CanvasRenderingContext2D, center: Position): void {
    const viewport = this.getViewportSize();
    const scale = this.getPlayfieldScale();
    ctx.translate(viewport.width / 2, viewport.height / 2);
    ctx.scale(scale, scale);
    ctx.translate(-center.x + this.cameraOffset.x, -center.y + this.cameraOffset.y);
  }

  /**
   * Ease the camera toward `target` in log space. Flight is 1 or closer (`flightZoom`); below 1
   * the view is scanning. The first frame starts there.
   */
  easeZoomToward(target: number, now: number): void {
    const dtSeconds =
      this.zoomUpdatedAt === null ? 0 : Math.max(0, (now - this.zoomUpdatedAt) / 1000);
    const seconds = target < this.zoom ? CAMERA_ZOOM_OUT_SECONDS : CAMERA_ZOOM_IN_SECONDS;
    const blend = this.zoomUpdatedAt === null ? 1 : 1 - Math.exp(-Math.min(dtSeconds, 1) / seconds);
    this.zoomUpdatedAt = now;
    const next = Math.exp(Math.log(this.zoom) + (Math.log(target) - Math.log(this.zoom)) * blend);
    // Retire simplified art once the returning view is visually back at flight scale.
    const snapTolerance = this.scanDetail.mode === 'simple' && target >= 1 ? 0.02 : 0.002;
    this.zoom = Math.abs(next - target) < snapTolerance ? target : next;
    clientPerformance.setScanScene(
      target < 1 ? (this.zoom === target ? 'wide' : 'enter') : this.zoom < 1 ? 'return' : 'flight'
    );
    const scanning = target < 1 || this.zoom < 1;
    const simple = this.scanDetail.mode === 'simple' && scanning;
    if (simple !== this.simpleScanActive) {
      this.simpleScanActive = simple;
      suspendTerrainPrefetch(simple);
      this.applyViewportSize();
      if (!simple) {
        this.simpleScanRenderer.reset();
      }
    }
    if (scanning && !simple) {
      clientPerformance.count('fullScanFrames');
    }
  }

  usesSimpleScan(): boolean {
    return this.simpleScanActive;
  }

  getDeviceCategory(): DeviceCategory {
    return this.deviceCategory;
  }

  readSimpleScanDiagnostics() {
    return {
      active: this.simpleScanActive,
      mode: this.scanDetail.mode,
      reason: this.scanDetail.reason,
      presentation: 'visible-canvas',
      backingWidth: this.canvas?.width ?? 0,
      backingHeight: this.canvas?.height ?? 0,
      lastFrame: this.simpleScanLastStats,
    };
  }

  private restorePresentationContext(): void {
    if (!this.context || !this.canvas) {
      return;
    }
    this.context.setTransform(
      this.canvas.width / this.viewport.width,
      0,
      0,
      this.canvas.height / this.viewport.height,
      0,
      0
    );
    this.context.imageSmoothingEnabled = true;
    this.context.imageSmoothingQuality = 'high';
  }

  private recordSimpleScanTerrainBuild(): void {
    if (this.simpleScanLastStats?.terrainBuilt) {
      clientPerformance.count('simpleScanTerrainBuilds');
      clientPerformance.record('simpleScanTerrainBuildMs', this.simpleScanLastStats.terrainBuildMs);
    }
  }

  /** Paint the live world directly into the bounded visible canvas. */
  drawSimpleScan(scene: SimpleScanScene, now: number): void {
    const context = this.requireContext();
    const view = {
      viewport: this.viewport,
      viewer: scene.localPlayer.ship.position,
      worldScale: this.getPlayfieldScale() * this.zoom,
      zoom: this.zoom,
      now,
      serverNow: Date.now() + scene.localPlayer.ship.furnaceClockOffsetMs,
    };
    context.save();
    try {
      this.simpleScanLastStats = this.simpleScanRenderer.draw(context, view, scene);
      this.recordSimpleScanTerrainBuild();
      clientPerformance.count('simpleScanDirectFrames');
    } finally {
      context.restore();
    }
    clientPerformance.recordVisibleSpiders(this.simpleScanLastStats?.visibleSpiders ?? 0);
    clientPerformance.count('simpleScanFrames');
  }

  /**
   * World painters keep drawing at scale 1 into a larger virtual viewport; the context
   * transform shrinks it onto the real screen. Pair with `endWorldLayers` before the HUD.
   * The zoom is presentation only: update-time rules that read the viewport (contour
   * capture, audio culling) deliberately stay at flight scale during a scan.
   */
  beginWorldLayers(ctx: CanvasRenderingContext2D): void {
    if (this.presentationZoom === 1) {
      return;
    }
    this.worldLayersZoomed = true;
    this.screenViewport.width = this.viewport.width;
    this.screenViewport.height = this.viewport.height;
    this.viewport.width = this.screenViewport.width / this.presentationZoom;
    this.viewport.height = this.screenViewport.height / this.presentationZoom;
    ctx.save();
    this.applyScanTransform(ctx);
  }

  private applyScanTransform(ctx: CanvasRenderingContext2D): void {
    ctx.translate(this.screenViewport.width / 2, this.screenViewport.height / 2);
    ctx.scale(this.presentationZoom, this.presentationZoom);
    ctx.translate(-this.viewport.width / 2, -this.viewport.height / 2);
  }

  endWorldLayers(ctx: CanvasRenderingContext2D, painterFailed = false): void {
    if (this.worldLayersZoomed) {
      this.worldLayersZoomed = false;
      ctx.restore();
      this.viewport.width = this.screenViewport.width;
      this.viewport.height = this.screenViewport.height;
    }
    if (painterFailed) {
      // Frames start at the DPR transform established by applyViewportSize.
      // Restore it without querying Canvas state. Painters own balanced save
      // scopes on exceptions so their styles and clips also leave with them.
      this.restorePresentationContext();
    }
  }

  /** Whether the last viewport sizing chose phone controls; read per frame without media queries. */
  usesTouchControls(): boolean {
    return this.touchControls;
  }

  getPlayfieldScale(): number {
    return PLAYFIELD_CLOSE_SCALE;
  }

  worldToScreenInto(
    out: { x: number; y: number },
    worldPos: Position,
    shipPos: Position
  ): { x: number; y: number } {
    const scale = PLAYFIELD_CLOSE_SCALE;
    projectWorldToScreenInto(out, worldPos, shipPos, this.viewport, scale);
    // Overlay painters project around the local ship; the camera frames it off-center.
    out.x += this.cameraOffset.x * scale;
    out.y += this.cameraOffset.y * scale;
    return out;
  }

  /** CSS pixels per world unit on the real screen, with the Scan zoom applied. */
  presentedWorldScale(): number {
    return PLAYFIELD_CLOSE_SCALE * this.presentationZoom;
  }

  /**
   * Where a world point lands on the real screen, in CSS pixels, with the camera's speed and
   * Scan zoom applied: for HUD painters, which draw after the world layers have closed.
   */
  worldToPresentedScreenInto(
    out: { x: number; y: number },
    worldPos: Position,
    shipPos: Position
  ): { x: number; y: number } {
    const scale = this.presentedWorldScale();
    out.x = this.viewport.width / 2 + (worldPos.x - shipPos.x + this.cameraOffset.x) * scale;
    out.y = this.viewport.height / 2 + (worldPos.y - shipPos.y + this.cameraOffset.y) * scale;
    return out;
  }

  worldToScreen(worldPos: Position, shipPos: Position): Readonly<Position> {
    return this.worldToScreenInto({ x: 0, y: 0 }, worldPos, shipPos);
  }
}

export const canvasManager = new CanvasManager();
