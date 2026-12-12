import { afterEach, expect, test, vi } from 'vitest';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { GlSceneRenderer } from '../../../src/rendering/gl/glSceneRenderer';
import { logger } from '../../../src/utils/Logger';

let hud: HTMLCanvasElement | undefined;
let world: HTMLCanvasElement | undefined;

afterEach(() => {
  canvasManager.destroy();
  hud?.remove();
  world?.remove();
  hud = undefined;
  world = undefined;
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

function mount(): { hud: HTMLCanvasElement; world: HTMLCanvasElement } {
  world = document.createElement('canvas');
  hud = document.createElement('canvas');
  document.body.append(world, hud);
  return { hud, world };
}

/** The GPU driver boundary only: the world renderer and the 2D twin stay real. */
function fakeGl(lost: { value: boolean }) {
  return {
    configure: vi.fn(),
    render: vi.fn(),
    isContextLost: () => lost.value,
    stats: () => null,
    destroy: vi.fn(),
  } as unknown as GlSceneRenderer;
}

function present(): ReturnType<typeof canvasManager.presentScene> {
  canvasManager.beginScene({ x: 0, y: 0, vx: 0, vy: 0, cruiseSpeed: 1 }, performance.now());
  return canvasManager.presentScene(performance.now());
}

test('a failed WebGL2 factory leaves the HUD canvas painting the 2D twin and reports the cause', () => {
  const canvases = mount();
  const failure = new Error('WebGL2 creation failed');
  vi.spyOn(GlSceneRenderer, 'create').mockImplementation(() => {
    throw failure;
  });
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  canvasManager.initialize(canvases.hud, undefined, canvases.world);
  expect(present()).toBe('canvas2d');
  // The twin paints the void opaque under the overlay.
  const pixel = canvasManager.requireContext().getImageData(1, 1, 1, 1).data;
  expect(pixel[3]).toBe(255);
  expect(error).toHaveBeenCalledExactlyOnceWith(
    'RENDER',
    'WebGL2 world renderer unavailable; using the Canvas 2D twin',
    expect.objectContaining({ name: 'Error', message: failure.message })
  );
});

test('a lost context paints the twin on the next frame and a restored one returns to WebGL2 without a reload', () => {
  const canvases = mount();
  const lost = { value: false };
  const create = vi.spyOn(GlSceneRenderer, 'create').mockImplementation(() => fakeGl(lost));
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  canvasManager.initialize(canvases.hud, undefined, canvases.world);
  expect(present()).toBe('webgl2');

  lost.value = true;
  const loss = new Event('webglcontextlost', { cancelable: true });
  canvases.world.dispatchEvent(loss);
  // Without preventDefault the browser never offers the context back.
  expect(loss.defaultPrevented).toBe(true);
  expect(present()).toBe('canvas2d');
  expect(canvasManager.readWorldDiagnostics()).toMatchObject({
    contextLosses: 1,
    contextRestores: 0,
  });

  lost.value = false;
  canvases.world.dispatchEvent(new Event('webglcontextrestored'));
  expect(create).toHaveBeenCalledTimes(2);
  expect(present()).toBe('webgl2');
  expect(canvasManager.readWorldDiagnostics()).toMatchObject({
    contextLosses: 1,
    contextRestores: 1,
  });
});

test('the diagnostic switch forces the 2D twin without ever creating a WebGL2 context', () => {
  const canvases = mount();
  history.replaceState(null, '', '/?worldRenderer=canvas2d');
  const create = vi.spyOn(GlSceneRenderer, 'create');
  canvasManager.initialize(canvases.hud, undefined, canvases.world);
  expect(present()).toBe('canvas2d');
  expect(create).not.toHaveBeenCalled();
});

test('with WebGL2 drawing the world the HUD canvas is cleared to transparent', () => {
  const canvases = mount();
  vi.spyOn(GlSceneRenderer, 'create').mockImplementation(() => fakeGl({ value: false }));
  canvasManager.initialize(canvases.hud, undefined, canvases.world);
  const context = canvasManager.requireContext();
  context.fillStyle = '#ff0000';
  context.fillRect(0, 0, 4, 4);
  expect(present()).toBe('webgl2');
  expect(Array.from(context.getImageData(1, 1, 1, 1).data)).toEqual([0, 0, 0, 0]);
});
