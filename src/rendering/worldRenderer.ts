/**
 * Owns the world backend: the WebGL2 scene renderer on the world canvas, or the
 * Canvas 2D twin painting the same scene into the HUD canvas when WebGL2 is
 * missing, forced off (`?worldRenderer=canvas2d`) or its context is lost. A lost
 * context switches to the twin on the next frame and a restored one switches
 * back, without a reload and without a second animation loop: the game's own
 * EventLoop frame calls `present` either way.
 */

import { boundedDiagnosticError } from '../../shared/stateDiagnostics';
import { logger } from '../utils/Logger';
import { type GlFrameStats, GlSceneRenderer } from './gl/glSceneRenderer';
import { QualityGovernor } from './qualityGovernor';
import { CanvasSceneRenderer } from './scene/canvasSceneRenderer';
import type { SceneCanvasContext } from './scene/canvasStyle';
import { FIREBALL_FILM } from './scene/fireballs';
import { floorGrainSteps } from './scene/floorGrain';
import { meshAtlas } from './scene/meshes';
import { fetchPicture } from './scene/pictureDownloads';
import { unpackPicture } from './scene/pictures';
import { puffTileSteps } from './scene/puffs';
import { RELIEF_PICTURE, unpackRelief } from './scene/rockRelief';
import { type SceneCapacity, type SceneDroppedRows, SceneFrame } from './scene/sceneFrame';

export type WorldBackend = 'webgl2' | 'canvas2d';

/** Particle caps: phones keep fewer live sparks than desktops. */
const PARTICLE_CAPS = { desktop: 3000, phone: 1800 } as const;
/** MSAA only pays off when the world's backbuffer ratio is below this. */
const MSAA_BELOW_DPR = 1.5;
const MSAA_SAMPLES = 4;

function sceneCapacity(phone: boolean): SceneCapacity {
  return {
    meshes: 512,
    rocks: 768,
    // A crowded field beside Town Square has needed 7,332 floor lines: twice that, so none is dropped.
    floorLines: 16384,
    lines: 2048,
    ribbonSegments: 8192,
    surges: 4096,
    heaves: 1024,
    particles: phone ? PARTICLE_CAPS.phone : PARTICLE_CAPS.desktop,
  };
}

/** `?worldRenderer=canvas2d` forces the 2D twin for diagnostics and fallback checks. */
export function forcedWorldBackend(search: string): WorldBackend | null {
  return new URLSearchParams(search).get('worldRenderer') === 'canvas2d' ? 'canvas2d' : null;
}

export class WorldRenderer {
  readonly frame: SceneFrame;
  private readonly twin = new CanvasSceneRenderer();
  private readonly governor = new QualityGovernor();
  private gl: GlSceneRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private readonly phone: boolean;
  private contextLost = false;
  private losses = 0;
  private restores = 0;
  private cssWidth = 1;
  private cssHeight = 1;
  private devicePixelRatio = 1;
  private fixedScale = false;
  private lastPresentAt: number | null = null;
  private lastBackend: WorldBackend = 'canvas2d';
  /** Rows the frame had no room for, summed over every presented frame. */
  private readonly dropped: SceneDroppedRows = {
    meshes: 0,
    hulls: 0,
    rocks: 0,
    lines: 0,
    ribbons: 0,
    surges: 0,
    heaves: 0,
  };
  private droppedReported = false;
  /** A WebGL2 renderer is still to come, or being built: the Canvas 2D twin paints until it stands. */
  private awaited = false;
  private building: Iterator<unknown, void> | null = null;
  private buildRequest = 0;
  /** Files of the pictures that have landed: whichever renderer draws next unpacks them again. */
  private film: Blob | null = null;
  private relief: Blob | null = null;
  private readonly closed = new AbortController();
  private readonly onLost = (event: Event): void => {
    // Without preventDefault the browser never offers a restore.
    event.preventDefault();
    this.contextLost = true;
    this.losses += 1;
    logger.warn('RENDER', 'WebGL2 context lost; painting the world with the Canvas 2D twin');
    void this.showPictures();
  };
  private readonly onRestored = (): void => {
    this.restores += 1;
    this.dropGl();
    this.contextLost = false;
    this.frame.particles.clear();
    this.awaited = true;
    this.begin();
  };

  constructor(phone: boolean) {
    this.phone = phone;
    this.frame = new SceneFrame(sceneCapacity(phone));
    void this.fetchPictures();
  }

  /**
   * Attach to the world canvas, where `begin` builds the renderer; `null` (or a forced twin) paints
   * into the HUD canvas instead.
   */
  attach(canvas: HTMLCanvasElement | null, forced: WorldBackend | null): void {
    this.canvas = canvas;
    if (!canvas || forced === 'canvas2d') {
      return;
    }
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.awaited = true;
  }

  /**
   * Build the WebGL2 renderer, a step each frame, so the page answers meanwhile. Call it once, when
   * the graphics card has nothing else under way: every question about a program waits its turn there.
   */
  begin(): void {
    if (this.canvas && this.awaited && !this.building) {
      this.building = this.build(this.canvas);
      this.buildStep();
    }
  }

  /** The renderer that will paint the world from now on is there. */
  stands(): boolean {
    return !this.awaited;
  }

  private *build(canvas: HTMLCanvasElement): Generator<unknown, void> {
    // Worked out once and kept.
    meshAtlas();
    yield;
    yield* floorGrainSteps();
    yield* puffTileSteps();
    const gl = GlSceneRenderer.create(canvas, this.frame.capacity);
    this.gl = gl;
    yield;
    yield* gl.programsReady();
    this.configureTargets();
    yield;
    yield* this.warm(gl);
  }

  private buildStep(): void {
    try {
      if (this.building?.next().done === false) {
        this.buildRequest = window.requestAnimationFrame(() => this.buildStep());
        return;
      }
    } catch (error) {
      this.gl?.destroy();
      this.gl = null;
      logger.error(
        'RENDER',
        'WebGL2 world renderer unavailable; using the Canvas 2D twin',
        boundedDiagnosticError(error, 'Unknown browser failure')
      );
    }
    this.building = null;
    this.awaited = false;
    void this.showPictures();
  }

  /** Nothing waits for these: until each lands the world is drawn without it. */
  private async fetchPictures(): Promise<void> {
    const { signal } = this.closed;
    await Promise.all([
      fetchPicture(RELIEF_PICTURE, signal).then((relief) => {
        this.relief = relief;
        return this.showRelief();
      }),
      fetchPicture(FIREBALL_FILM, signal).then((film) => {
        this.film = film;
        return this.showFilm();
      }),
    ]);
  }

  /** Hand every picture that has landed to the renderer that draws now. */
  private async showPictures(): Promise<void> {
    this.frame.filmed = false;
    await Promise.all([this.showRelief(), this.showFilm()]);
  }

  private async showFilm(): Promise<void> {
    if (!this.film || (this.awaited && !this.contextLost)) {
      return;
    }
    try {
      const sheet = await unpackPicture(FIREBALL_FILM, this.film);
      if (this.gl && !this.contextLost) {
        this.gl.takeFireballs(sheet);
        sheet.close();
      } else {
        this.twin.takeFireballs(sheet);
      }
      this.frame.filmed = true;
    } catch (error) {
      this.onUnpackFailed(error);
    }
  }

  private async showRelief(): Promise<void> {
    if (!this.relief || (this.awaited && !this.contextLost)) {
      return;
    }
    try {
      const texels = await unpackRelief(this.relief);
      if (this.gl && !this.contextLost) {
        this.gl.takeRelief(texels);
      } else {
        this.twin.takeRelief(texels);
      }
    } catch (error) {
      this.onUnpackFailed(error);
    }
  }

  private onUnpackFailed(error: unknown): void {
    logger.error(
      'RENDER',
      'A picture could not be unpacked; the world is drawn without it',
      boundedDiagnosticError(error, 'Unknown decoding failure')
    );
  }

  /** Let go of the WebGL2 renderer, finished or not. */
  private dropGl(): void {
    window.cancelAnimationFrame(this.buildRequest);
    this.building = null;
    this.gl?.destroy();
    this.gl = null;
  }

  /** `fixedScale` holds the render scale at `devicePixelRatio` whatever the frame rate. */
  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number, fixedScale: boolean): void {
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    if (devicePixelRatio !== this.devicePixelRatio || fixedScale !== this.fixedScale) {
      this.devicePixelRatio = devicePixelRatio;
      this.fixedScale = fixedScale;
      this.governor.configure(devicePixelRatio, fixedScale);
    }
    if (this.canvas) {
      const width = `${cssWidth}px`;
      const height = `${cssHeight}px`;
      if (this.canvas.style.width !== width) {
        this.canvas.style.width = width;
      }
      if (this.canvas.style.height !== height) {
        this.canvas.style.height = height;
      }
    }
    this.configureTargets();
  }

  /**
   * Draw every program once, while nothing shows this canvas, so the driver compiles them then: a
   * software GPU otherwise stalls the title launch for a second on play's first full frame. Play
   * hands the graphics card nothing more until that is done.
   */
  private warm(gl: GlSceneRenderer): Generator<false, void> {
    this.frame.begin(
      {
        centerX: 0,
        centerY: 0,
        zoom: 1,
        width: this.cssWidth,
        height: this.cssHeight,
      },
      0
    );
    return gl.warm(this.frame, this.governor.scale());
  }

  private configureTargets(): void {
    if (!this.gl || this.contextLost) {
      return;
    }
    const top = this.governor.top();
    // MSAA follows the capped ratio, not the governed step, so a step never
    // changes the sample count and never reallocates a target.
    this.gl.configure({
      width: Math.max(1, Math.round(this.cssWidth * top)),
      height: Math.max(1, Math.round(this.cssHeight * top)),
      sceneScale: this.governor.scale() / top,
      samples: !this.phone && top < MSAA_BELOW_DPR ? MSAA_SAMPLES : 0,
      bloomDivisor: this.phone ? 4 : 2,
    });
  }

  /**
   * Paint the built frame. With WebGL2 the HUD canvas is cleared to transparent;
   * with the twin the scene is painted opaque into the HUD canvas.
   */
  present(
    hud: SceneCanvasContext & Pick<CanvasRenderingContext2D, 'clearRect'>,
    hudPixelRatio: number,
    now: number
  ): WorldBackend {
    const interval = this.lastPresentAt === null ? 0 : now - this.lastPresentAt;
    this.lastPresentAt = now;
    this.countDroppedRows();
    const gl = this.awaited ? null : this.gl;
    if (gl && !this.contextLost && !gl.isContextLost()) {
      if (this.governor.observe(interval)) {
        this.configureTargets();
      }
      gl.render(this.frame, this.governor.scale());
      hud.save();
      hud.setTransform(1, 0, 0, 1, 0, 0);
      hud.clearRect(
        0,
        0,
        Math.round(this.cssWidth * hudPixelRatio),
        Math.round(this.cssHeight * hudPixelRatio)
      );
      hud.restore();
      this.lastBackend = 'webgl2';
      return 'webgl2';
    }
    this.twin.render(hud, this.frame, hudPixelRatio);
    this.lastBackend = 'canvas2d';
    return 'canvas2d';
  }

  /**
   * A full frame drops entities rather than overrunning its buffers. That is a
   * capacity bug, not a quality choice, so the first one in a session is an error.
   */
  private countDroppedRows(): void {
    const frame = this.frame;
    if (
      frame.droppedMeshes +
        frame.droppedHulls +
        frame.droppedRocks +
        frame.droppedLines +
        frame.droppedRibbons +
        frame.droppedSurges +
        frame.droppedHeaves ===
      0
    ) {
      return;
    }
    this.dropped.meshes += frame.droppedMeshes;
    this.dropped.hulls += frame.droppedHulls;
    this.dropped.rocks += frame.droppedRocks;
    this.dropped.lines += frame.droppedLines;
    this.dropped.ribbons += frame.droppedRibbons;
    this.dropped.surges += frame.droppedSurges;
    this.dropped.heaves += frame.droppedHeaves;
    if (this.droppedReported) {
      return;
    }
    this.droppedReported = true;
    logger.error(
      'RENDER',
      'Scene frame full; entities were left out of the drawn world',
      undefined,
      {
        droppedMeshes: frame.droppedMeshes,
        droppedHulls: frame.droppedHulls,
        droppedRocks: frame.droppedRocks,
        droppedLines: frame.droppedLines,
        droppedRibbons: frame.droppedRibbons,
        droppedSurges: frame.droppedSurges,
        droppedHeaves: frame.droppedHeaves,
        capacity: { ...frame.capacity },
      }
    );
  }

  backend(): WorldBackend {
    return this.lastBackend;
  }

  diagnostics(): {
    backend: WorldBackend;
    renderScale: number;
    contextLosses: number;
    contextRestores: number;
    gl: Readonly<GlFrameStats> | null;
    particles: number;
    particleCap: number;
    droppedRows: SceneDroppedRows;
  } {
    return {
      backend: this.lastBackend,
      renderScale: this.governor.scale(),
      contextLosses: this.losses,
      contextRestores: this.restores,
      gl: this.gl?.stats() ?? null,
      particles: this.frame.particles.liveCount(this.frame.time),
      particleCap: this.frame.capacity.particles,
      droppedRows: { ...this.dropped },
    };
  }

  destroy(): void {
    this.closed.abort();
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    }
    this.dropGl();
    this.awaited = false;
    this.canvas = null;
    this.contextLost = false;
    this.lastPresentAt = null;
  }
}
