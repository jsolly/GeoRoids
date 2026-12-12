import { afterEach, expect, test, vi } from 'vitest';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { GlSceneRenderer } from '../../../src/rendering/gl/glSceneRenderer';

let hud: HTMLCanvasElement | undefined;
let world: HTMLCanvasElement | undefined;

afterEach(() => {
  canvasManager.destroy();
  hud?.remove();
  world?.remove();
  hud = undefined;
  world = undefined;
  vi.restoreAllMocks();
});

type Configure = Parameters<GlSceneRenderer['configure']>[0];

// A slow phone: the governor steps the render scale down mid-flight. Resizing the
// world canvas or reallocating GPU targets on such a step stalls a frame for
// hundreds of milliseconds, so a step may only change the scene's share of the
// fixed targets.
test('slow frames lower the world render scale without resizing the canvas or its targets', () => {
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
  world = document.createElement('canvas');
  hud = document.createElement('canvas');
  document.body.append(world, hud);
  const configured: Configure[] = [];
  const render = vi.fn();
  vi.spyOn(GlSceneRenderer, 'create').mockImplementation(
    () =>
      ({
        configure: (config: Configure) => configured.push({ ...config }),
        render,
        isContextLost: () => false,
        stats: () => null,
        destroy: vi.fn(),
      }) as unknown as GlSceneRenderer
  );
  canvasManager.initialize(hud, undefined, world);
  const settled = configured.length;
  const first = configured.at(-1);
  expect(first).toMatchObject({ sceneScale: 1, samples: 0 });

  // Ten seconds of 40 ms frames: long enough for every step down.
  let now = 1000;
  for (let frame = 0; frame < 250; frame++) {
    now += 40;
    canvasManager.beginScene({ x: 0, y: 0, vx: 0, vy: 0, cruiseSpeed: 1 }, now);
    expect(canvasManager.presentScene(now)).toBe('webgl2');
  }

  const inFlight = configured.slice(settled);
  const scales = inFlight.map((config) => config.sceneScale);
  expect(scales).toEqual([0.75, 0.625, 0.5]);
  expect(render.mock.calls.at(-1)?.[1]).toBe(1);
  for (const config of inFlight) {
    expect(config.width).toBe(first?.width);
    expect(config.height).toBe(first?.height);
    expect(config.samples).toBe(first?.samples);
    expect(config.bloomDivisor).toBe(first?.bloomDivisor);
  }
  expect(canvasManager.readWorldDiagnostics()?.renderScale).toBe(1);
});
