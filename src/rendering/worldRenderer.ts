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
import { CanvasSceneRenderer, type SceneCanvasContext } from './scene/canvasSceneRenderer';
import { type SceneCapacity, SceneFrame } from './scene/sceneFrame';

export type WorldBackend = 'webgl2' | 'canvas2d';

/** Particle caps: phones keep fewer live sparks than desktops. */
const PARTICLE_CAPS = { desktop: 3000, phone: 1800 } as const;
/** MSAA only pays off when the world renders below this backing ratio. */
const MSAA_BELOW_DPR = 1.5;
const MSAA_SAMPLES = 4;

function sceneCapacity(phone: boolean): SceneCapacity {
  return {
    meshes: 512,
    rocks: 768,
    floorLines: 4096,
    lines: 768,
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
  private lastPresentAt: number | null = null;
  private lastBackend: WorldBackend = 'canvas2d';
  private readonly onLost = (event: Event): void => {
    // Without preventDefault the browser never offers a restore.
    event.preventDefault();
    this.contextLost = true;
    this.losses += 1;
    logger.warn('RENDER', 'WebGL2 context lost; painting the world with the Canvas 2D twin');
  };
  private readonly onRestored = (): void => {
    this.restores += 1;
    this.gl?.destroy();
    this.gl = null;
    this.contextLost = false;
    this.frame.particles.clear();
    this.createGl();
  };

  constructor(phone: boolean) {
    this.phone = phone;
    this.frame = new SceneFrame(sceneCapacity(phone));
  }

  /** Attach to the world canvas; `null` (or a forced twin) paints into the HUD canvas instead. */
  attach(canvas: HTMLCanvasElement | null, forced: WorldBackend | null): void {
    this.canvas = canvas;
    if (!canvas || forced === 'canvas2d') {
      return;
    }
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.createGl();
  }

  private createGl(): void {
    if (!this.canvas) {
      return;
    }
    try {
      this.gl = GlSceneRenderer.create(this.canvas, this.frame.capacity);
      this.configureTargets();
    } catch (error) {
      this.gl = null;
      logger.error(
        'RENDER',
        'WebGL2 world renderer unavailable; using the Canvas 2D twin',
        boundedDiagnosticError(error, 'Unknown browser failure')
      );
    }
  }

  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void {
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    if (devicePixelRatio !== this.devicePixelRatio) {
      this.devicePixelRatio = devicePixelRatio;
      this.governor.configure(devicePixelRatio);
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

  private configureTargets(): void {
    if (!this.gl || this.contextLost) {
      return;
    }
    const scale = this.governor.scale();
    this.gl.configure({
      width: Math.max(1, Math.round(this.cssWidth * scale)),
      height: Math.max(1, Math.round(this.cssHeight * scale)),
      samples: !this.phone && scale < MSAA_BELOW_DPR ? MSAA_SAMPLES : 0,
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
    const gl = this.gl;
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
  } {
    return {
      backend: this.lastBackend,
      renderScale: this.governor.scale(),
      contextLosses: this.losses,
      contextRestores: this.restores,
      gl: this.gl?.stats() ?? null,
      particles: this.frame.particles.liveCount(this.frame.time),
      particleCap: this.frame.capacity.particles,
    };
  }

  destroy(): void {
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    }
    this.gl?.destroy();
    this.gl = null;
    this.canvas = null;
    this.contextLost = false;
    this.lastPresentAt = null;
  }
}
