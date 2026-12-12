import { afterEach, expect, test, vi } from 'vitest';
import { canvasManager } from '../../../src/rendering/canvasSurface';
import { meshAtlas } from '../../../src/rendering/scene/meshes';
import { pushMesh } from '../../../src/rendering/scene/sceneFrame';
import { logger } from '../../../src/utils/Logger';

let hud: HTMLCanvasElement | undefined;

afterEach(() => {
  canvasManager.destroy();
  hud?.remove();
  hud = undefined;
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

/** Build one frame holding `meshes` hull rows, then paint it with the 2D twin. */
function presentCrowdedFrame(meshes: number): void {
  const frame = canvasManager.beginScene(
    { x: 0, y: 0, vx: 0, vy: 0, cruiseSpeed: 1 },
    performance.now()
  );
  if (!frame) {
    throw new Error('Expected a scene frame');
  }
  const hull = meshAtlas().entries.scout;
  for (let i = 0; i < meshes; i++) {
    pushMesh(frame, hull, i % 40, Math.floor(i / 40), 12, 0, {
      identity: [0.4, 0.8, 1],
      gloss: 0.5,
      albedo: 0.6,
    });
  }
  expect(canvasManager.presentScene(performance.now())).toBe('canvas2d');
}

test('a frame with more entities than rows reports the missing ones once and keeps counting them', () => {
  hud = document.createElement('canvas');
  document.body.append(hud);
  history.replaceState(null, '', '/?worldRenderer=canvas2d');
  const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  canvasManager.initialize(hud);
  const capacity = canvasManager.beginScene(
    { x: 0, y: 0, vx: 0, vy: 0, cruiseSpeed: 1 },
    performance.now()
  )?.capacity.meshes;
  if (capacity === undefined) {
    throw new Error('Expected a scene frame');
  }

  presentCrowdedFrame(capacity);
  expect(canvasManager.readWorldDiagnostics()?.droppedRows).toEqual({
    meshes: 0,
    rocks: 0,
    lines: 0,
  });
  expect(error).not.toHaveBeenCalled();

  presentCrowdedFrame(capacity + 7);
  expect(canvasManager.readWorldDiagnostics()?.droppedRows).toEqual({
    meshes: 7,
    rocks: 0,
    lines: 0,
  });
  expect(error).toHaveBeenCalledExactlyOnceWith(
    'RENDER',
    'Scene frame full; entities were left out of the drawn world',
    undefined,
    expect.objectContaining({ droppedMeshes: 7, droppedRocks: 0, droppedLines: 0 })
  );

  // Later overflows keep counting without repeating the error.
  presentCrowdedFrame(capacity + 3);
  expect(canvasManager.readWorldDiagnostics()?.droppedRows.meshes).toBe(10);
  expect(error).toHaveBeenCalledTimes(1);
});
