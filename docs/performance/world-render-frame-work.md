# World renderer main-thread frame work

This note records the main-thread JavaScript work per frame of the WebGL2 world
renderer (render track, step F3a) against `gauntlet/aaa-2-5d` before it, in a
busy three-pilot phone scene under a 4x CPU throttle. Performance is a light
guardrail for this step, not a target: the work must not regress and must show no
recurring hitches. The raw per-run summaries are in the
[receipt](world-render-frame-work-receipt.json).

## Method

- Two harness stacks in built mode (`.gauntlet/aaa-2-5d/harness/stack.mjs`), one
  per checkout: the render branch at `0969db5` and `gauntlet/aaa-2-5d` at
  `0f1a221`, each with a fresh disposable playground world.
- One Chromium session per run with three joined pilots. The observer is a Scout
  at 390x844, DPR 3, touch profile; the two wingmen follow it and fire, and the
  observer cruises a 240-unit circle while firing.
- After 6 s of play, CDP `Emulation.setCPUThrottlingRate` 4, 1.5 s settle, then
  `window.georoidsPerformance.read(true)` clears the window and 25 s are recorded
  from `?performance=collect`.
- Metrics are the game's own: `play.frameCpuMs` is EventLoop update plus render
  (scene build, GL submission and HUD paint) on the main thread. On the branch,
  `play.sceneBuildMs`, `play.worldSubmitMs` and `play.hudPaintMs` split render.
- Each run held `flock` on the shared harness lock, and branch and baseline runs
  alternated (four each) because the 4-core machine is shared: the one-minute
  load average was 6 to 8.5 throughout.
- This machine has no GPU (SwiftShader), so frame intervals of about 170 to
  320 ms describe the software rasterizer, not a phone. Only main-thread JS work
  transfers.

## Results

`play.frameCpuMs`, milliseconds, per run:

| Run | Checkout | Frames | p50 | p95 | p99 | Max |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | baseline | 81 | 14.9 | 29.7 | 37.1 | 37.1 |
| 2 | baseline | 95 | 15.0 | 39.4 | 77.1 | 77.1 |
| 3 | baseline | 92 | 11.7 | 21.7 | 32.8 | 32.8 |
| 4 | baseline | 124 | 12.4 | 29.7 | 83.4 | 84.9 |
| 1 | branch | 123 | 11.5 | 35.2 | 51.8 | 75.0 |
| 2 | branch | 151 | 8.7 | 17.0 | 21.1 | 21.9 |
| 3 | branch | 149 | 9.2 | 17.8 | 25.8 | 44.3 |
| 4 | branch | 163 | 7.7 | 18.6 | 35.2 | 59.5 |

Across runs the median p50 falls from 13.7 to 9.0 ms, the median p95 from 29.7
to 18.2 ms and the median p99 from 57.1 to 30.5 ms, and the branch completes
more frames in the same 25 s. Neither checkout showed a frame above 85 ms. The
previous review round measured a p99 of 182.6 ms on this branch, from governor
steps that resized the world canvas; those spikes are gone.

Branch render split, milliseconds (range of the four runs):

| Part | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| Scene build (`sceneBuildMs`) | 0.6 to 1.1 | 3.4 to 11.1 | 4.1 to 30.8 |
| GL submission (`worldSubmitMs`) | 0.2 to 0.6 | 2.3 to 3.1 | 3.4 to 5.5 |
| HUD paint (`hudPaintMs`) | 3.9 to 4.5 | 8.6 to 15.2 | 13.0 to 32.1 |
| Update (`updateMs`) | 2.5 to 3.0 | 5.8 to 12.9 | 9.9 to 29.6 |

HUD paint is now the largest part of render work. Scene build stays near 1 ms
except when the camera reaches new terrain patches and the contour layers for
them are built, which is the existing patch-local terrain work.

## Hitch fixes in this step

- **No resize during play.** The world canvas and every GPU target keep one size
  for a viewport and DPR. A governor step (1.5, 1.25, 1.0) only lowers the share
  of the fixed scene target the frame draws into; the bright pass and composite
  read that share through a clamped sub-rectangle. MSAA follows the capped DPR,
  not the step, so the sample count never changes in play.
  `tests/unit/rendering/a-render-scale-step-never-resizes-the-world-canvas.test.ts`
  drives a slow phone through every step and fails if any step changes the
  backing size, samples or bloom divisor.
- **HUD DPR cap.** Every backbuffer, the HUD canvas included, stops at DPR 2. A
  DPR-3 phone used to clear and repaint a 1170x2532 HUD every frame; it now
  paints 780x1688.
- **Radar fog raster.** The minimap's exploration fog is one nearest-neighbour
  image of a one-pixel-per-cell raster, rebuilt only when the ship leaves its
  margin or exploration changes, instead of one fill per cell each frame.

## Diagnostics

Performance recordings carry the three render-split metrics and the renderer's
`droppedRows` counters (scene rows left out because a frame buffer was full).
`WorldRenderer.diagnostics()` reports the same counters, and the first non-zero
count in a session is logged as an error. All four runs above reported zero
dropped meshes, rocks and lines.
