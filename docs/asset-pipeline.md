# Asset pipeline

GeoRoids is 2.5D: play is one flat plane seen straight down through an
orthographic camera, with lit, faceted low-poly objects drawn by the WebGL2
renderer and its Canvas 2D twin, which share one shading model. The menu stage
(the title's hero shot and the hangar and inventory previews) may show true 3D
in perspective, but its models come from the same mesh source and are drawn by
the same two renderers ([art canon](../georoids-art/style-guide.md), "Camera
and space", "Menu stage" and "Renderers").

A tool earns a place here only if its output reaches that pipeline. Each one
below is installed, pinned and checksum-verified by one opt-in script that
repository setup, the hooks, the gate and CI never run:

```bash
bash scripts/setup-asset-tools.sh            # every section
bash scripts/setup-asset-tools.sh --blender  # or --sound, --media
```

It installs outside the checkout, in
`${XDG_CACHE_HOME:-$HOME/.cache}/georoids-asset-tools/` (about 1.6 GB with
every section); delete that directory to remove everything. A rerun skips
finished steps and ends with a receipt of each tool's version and path.
Python tools run through `bash scripts/asset-tools/run.sh <blender|sound>
<script.py> [args…]`, which names the setup command when a venv is missing or
older than its requirements file.

## Tools

| Tool                     | Version                                   | Licence                                        | For                                                                                                              | Used by                                                       |
| ------------------------ | ----------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Headless Blender (`bpy`) | 5.3.1 on CPython 3.13                     | GPL-3.0 (tool only; models made here are ours) | Authoring low-poly models offline                                                                                | `scripts/models/` build scripts                               |
| librosa                  | 1.1.0                                     | ISC                                            | Onset detection in captured audio                                                                                | ad-hoc analysis                                               |
| scipy, soundfile, numpy  | 1.18.1, 0.14.0, 2.5.5                     | BSD-3-Clause                                   | Filters, envelopes, true peak and WAV I/O for sound analysis; simulating the fireballs and carving the rock skin | ad-hoc analysis and `scripts/effects/`                        |
| ffmpeg                   | the system package (6.1 on Ubuntu 24.04)  | LGPL-2.1+ / GPL-2.0+                           | Clip muxing, spectrograms, filmstrips, packing the fireballs and the rock skin                                   | `scripts/effects/`, ad-hoc analysis                           |
| ImageMagick              | the system package (6.9 on Ubuntu 24.04)  | ImageMagick licence                            | Image crops, montages and comparisons                                                                            | manual review                                                 |
| WebGL2 shader check      | Chromium from the repository's Playwright | BSD-3-Clause / Apache-2.0                      | Compiling and linking every program the renderer builds                                                          | `npm run check:shaders` (gate and CI's `scenario-tests` lane) |

- **Blender and sound** each get their own venv on CPython 3.13, which bpy
  5.3.1 requires exactly. Setup uses `python3.13` from PATH when it can make a
  venv, otherwise downloads python-build-standalone 3.13.16 (release
  20261001) and checks its sha256 against the pin in the script
  (`--pinned-python` forces the download). Pip installs with
  `--require-hashes --only-binary=:all:` from
  `scripts/asset-tools/blender-requirements.txt` and
  `scripts/asset-tools/sound-requirements.txt`, which list every transitive
  package with the sha256 of each linux-x64 and macOS arm64 wheel. Only
  those two platforms are supported. To bump a pin, edit `TOOLS` in
  `scripts/asset-tools/lock-requirements.py` and run
  `bash scripts/repo-python.sh scripts/asset-tools/lock-requirements.py`
  with the repository's uv on PATH; never edit a hash by hand. On Linux, bpy
  also needs the X11, GL and xkbcommon runtime libraries; setup installs them
  with APT as root on Debian or Ubuntu and otherwise names the command.
- **ffmpeg and ImageMagick** are system packages. Setup checks for them; on
  Debian or Ubuntu as root it installs them with APT, otherwise it stops with
  the exact install command (`sudo apt-get install -y …` or
  `brew install …`).
- **The shader check** needs no install beyond `npm run browser:install`. It
  bundles the renderer, calls `GlSceneRenderer.create` in headless Chromium
  on SwiftShader, and prints each failing shader's log with the source lines
  it names, so a GLSL error or a varying that does not match across stages
  fails in about a second instead of silently dropping the game to the 2D
  twin.

## Shipped assets

Everything the client serves besides code and pages, and where it came from. A
new asset needs a row here, or a file in a folder that already has one.
"Repository" means the work was made here and is under the repository's
Apache-2.0 licence.

| Files                                                        | What they are                                            | Made by                                                                    | Licence                                                                                                    |
| ------------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `public/audio/sfx/*.mp3` (272)                               | Sound effects                                            | `scripts/sounds/`, from code ([sounds](sounds.md))                         | Repository                                                                                                 |
| `public/audio/music/*.mp3` (90)                              | Title theme, flight score and stingers                   | `scripts/sounds/`, from code and 14 recorded drum hits                     | Repository; the hits are CC0 1.0, each named with its author in [recorded drums](sounds.md#recorded-drums) |
| `public/fonts/chakra-petch-latin-{600,700}-normal.woff2`     | Chakra Petch, Latin subset, for the title, menus and HUD | [The Chakra Petch Project Authors](https://github.com/m4rc1e/Chakra-Petch) | SIL Open Font License 1.1, served beside them as `chakra-petch-OFL.txt`                                    |
| `src/rendering/hangar/hero/meshes/*.bin` (39)                | Hulls, modules, crew and tug of the title and the hangar | `scripts/models/hero/`                                                     | Repository                                                                                                 |
| `src/rendering/scene/play-hulls.bin`                         | The hulls ships wear in play                             | `scripts/models/play/build.ts`, from the meshes above                      | Repository                                                                                                 |
| `src/rendering/scene/fireballs/fireballs.webp`               | The two blasts of broken metal and rubble                | `scripts/effects/fireballs.py`                                             | Repository                                                                                                 |
| `src/rendering/scene/relief/relief.webp`                     | The carved skin of gold and stone                        | `scripts/effects/rock_relief.py`                                           | Repository                                                                                                 |
| `src/rendering/stage/stills/*.webp` (4)                      | The title's pictures while its ships load                | `npm run title:stills`, from the game                                      | Repository                                                                                                 |
| `public/wiki/media/*` (11 GIFs, 11 posters, `manifest.json`) | Field manual demonstrations                              | [`npm run wiki:media`](wiki-maintenance.md#generate-gifs)                  | Repository                                                                                                 |
| `public/wiki/uploads/georoids-first-flight.jpg`              | Field manual picture and link preview                    | A 1440x900 desktop frame of play with a graphics card, cut to 1200x675     | Repository                                                                                                 |
| `public/favicon.ico`                                         | Tab icon                                                 | In the repository since before the overhaul; no outside source is recorded | Repository                                                                                                 |

- Menu and Wiki icons are [Lucide](https://lucide.dev) (ISC), compiled into the
  client from `@lucide/svelte`.
- Everything else on screen (rocks, ground, furnaces, spiders, satellites,
  effects) is geometry and light worked out in code.
- `georoids-art/`, `scripts/wiki-media-fonts/` (Liberation Sans, SIL Open Font
  License 1.1) and `scripts/sounds/drums/` are sources and are not served.
- `npm run assets -- check` compares every sound, Wiki picture and the favicon
  with [the hash manifest](aws-static-assets.md); after a change to one, run
  `npm run assets -- inventory` and commit the manifest.

## Blender models

- Blender is an offline authoring tool. Commit the Python build script under
  `scripts/models/` beside the asset it writes, so anyone can rebuild it with
  `bash scripts/asset-tools/run.sh blender scripts/models/<name>.py`. It is
  not a package dependency, and CI does not run it.
- `scripts/models/hero/` models every hull and module of the menu stage, and the
  crew and tug behind them. `kit.py` holds the shared tools: turned, lofted and
  extruded shapes with real bevels, tubes, recessed lamps, and the bake of open
  sky, edge distance and lamp spill into each corner; `recess.py` cuts and
  furnishes a hull's open bays. `build.py` builds the parts that changed and packs
  each into a file of its own in `src/rendering/hangar/hero/meshes/` (`pack.py`
  owns the layout, `heroMeshes.ts` reads it). A new part also needs its line in
  `loadHeroMeshes.ts`.
- `scripts/models/play/` turns those same hero parts into the hulls ships wear in play. Run
  `npx tsx scripts/models/play/build.ts` (a few seconds, no Blender) after any change to a hero hull or module: it sees every part
  from straight above, drops the detail too small for play (`surface.ts`), and writes
  `src/rendering/scene/play-hulls.bin`, which `playHulls.ts` reads and `shipBake.ts` puts together. Coats are in
  `playCoats.ts`. The script refuses a file over 400 KB. Judge it at play size beside the hangar's ship
  ([crew hulls](../georoids-art/style-guide.md#crew-hulls)), never enlarged.
- Panels, seams, doors, chips and soot are the shader's work (`heroLight.ts`), so
  they cost no triangles. A piece takes panels with `plated=True`, which stores
  where each corner lies on its plate, and `worn=` (0 to 1) says how far its paint
  has rubbed through. `kit.panel` is plated already.
- A screen fetches only the parts it shows, in the background: the title asks for
  both ships as they are fitted (`shipPartNames`) and lets the rest follow after
  its first picture; the hangar asks for all of them. Keep the folder under 3 MB,
  and look at what a change does to one ship's own files as well.
- While the ships load, the title shows a still of its own hero shot
  (`src/rendering/stage/stills/`). After a change to the title's ships, pads or
  view, take them again with `npm run title:stills` and look at them.
- The output feeds the renderer's own mesh format, so the WebGL2 renderer and
  the Canvas 2D twin draw the same facets and drawn bounds still match hit
  sizes.
- Vertex budget: one draw covers a run of meshes of about the same size and
  every mesh in it pays the longest one's vertex count
  (`GlSceneRenderer.drawMeshes`), so keep play meshes close in size to their
  neighbours. Hulls draw apart (`heroHulls.ts`), and menu-stage models may be
  denser in their own draw.
- Export GLB with `export_yup=False`, so Blender's Z stays the canon's height
  axis; node names and `module` extras survive the export.
- The converter culls facets whose normal points down instead of flipping
  them. The menu stage uses real normals and a depth buffer.
- Each build script asserts its vertex and face counts, because some bmesh
  operations (`inset_region` on a concave outline) can silently do nothing. The
  hero parts keep theirs in `scripts/models/hero/counts.json`; after a deliberate
  change, look at the part and rebuild with `--accept`.
- Keep assets small and served same-origin; no CDN. Shipped assets are CC0 or
  made here, except the Chakra Petch font (SIL Open Font License).

## Simulated fireballs

- `scripts/effects/fireballs.py` simulates the two blasts that broken metal and
  rubble go up in and films each from straight above. Rebuild them with
  `bash scripts/asset-tools/run.sh sound scripts/effects/fireballs.py --cells 224`
  (about 25 minutes on four cores; `--cells 112` drafts in two, and `--shots`
  keeps the raw frames so they can be packed again without a new simulation).
  It writes `src/rendering/scene/fireballs/fireballs.webp` and its layout,
  `fireballs.json`; commit both.
- The sheet holds data, not color: 32 frames a blast of how open the smoke is to
  the light, how hot, how deep, and which sides are lit more. Both renderers color
  it (`src/rendering/scene/fireballs.ts`), turned and mirrored for each break.
- The sheet stays under 400 KB. No game waits for it: until it lands, metal and
  rubble go up in a plain burst of burning puffs. A download that fails is logged
  as an error and tried again until it lands, however slow the line
  (`src/rendering/scene/pictureDownloads.ts`).

## Baked rock skin

- `scripts/effects/rock_relief.py` carves the two tiles that gold and stone wear:
  a hammered, torn nugget and broken, chipped rubble, each with detail at three
  sizes. Rebuild them with
  `bash scripts/asset-tools/run.sh sound scripts/effects/rock_relief.py` (about 40
  seconds; the same file every time). It writes
  `src/rendering/scene/relief/relief.webp` and `relief.json`; commit both.
- The sheet holds data, not color: each tile's slope both ways, how deep a point
  lies in a cut, and its tone. Every mineral but ice and crystal wears a tile
  (`src/rendering/scene/rockRelief.ts`). The WebGL2 renderer lights it per pixel; the
  Canvas 2D twin lays its light and shade over each face.
- The sheet stays under 300 KB and is one texture. It loads as the fireballs do;
  until it lands rocks show plain faces.

## Sound analysis

For sound the venv is for judging, not for making: the game's sounds are
rendered by `scripts/sounds/` in TypeScript, from code and a few recorded drum
hits ([recorded drums](sounds.md#recorded-drums)). Use librosa for onsets in a
recorded clip, and scipy and soundfile for band energy, attack and decay, and
true peak beside a spectrogram.

## Considered and rejected

- **Rapier:** it does not fix the netcode timing behind rock disagreement, and
  it conflicts with sector waking.
- **Csound:** sounded no richer than the TypeScript synthesis in `scripts/sounds/`,
  and it adds a native toolchain and a second language.
- **pedalboard in the pipeline:** GPL-3.0 Python whose output is not
  byte-identical; port the needed compressor into `scripts/sounds/dsp.ts`.
- **glslang:** faster than the Chromium check but misses link-time errors
  such as mismatched varyings, which the browser check catches.
- **AI 3D mesh generators:** high-poly output built for textures, not our
  facet shading, with unclear licences; Blender scripts give exact low-poly
  control.
- **Recorded sample packs:** the CC0 pack tested was no better than our
  synthesized effects, and the others are unreachable or not CC0. Single drum hits are the
  exception: a struck skin and a real cymbal beat every synthesized one we tried.
