# GeoRoids art canon

## Thesis

GeoRoids is a cooperative mining game played on a flat plane seen from straight
above. Ships, rocks, stations and pickups are lit, faceted, slightly dimensional
objects with subtle shading and rim light, about the depth of Starblast.io and
Sky Force Reloaded. They float over a crisp, glowing topographic contour floor.
The bar is premium indie craft: clean forms, readable color identity, layered
effects with weight. It is never a tilted 3D scene.

## Camera and space

- The projection is orthographic, straight down and north up. The camera may
  follow, lead, zoom and shake within the plane. It never tilts, rolls or uses
  perspective, and nothing uses depth-of-field blur.
- Objects have shallow relief: a model's height is at most 30% of its radius.
  Height feeds shading, shadows and draw order only; it never changes where an
  object is.
- A ship may bank about its forward axis by up to 25 degrees to show a turn. Its
  hull lighting follows the bank. Nothing else rotates out of the plane.

## One shape per body

Drawn bounds match hit sizes. Each body has exactly one hit shape, a circle,
and every collision path uses that same circle: ship and rock rams, rock on
rock, towed impacts, lasers, tools, pickups and the broad phase. Drawing uses
it too.

| Body | Hit radius |
| --- | --- |
| Scout, Hauler | `hullRadiusForKit(kitId)` (15, 30) |
| Rock | `asteroid.size` |
| Shot | `LASER.HIT_RADIUS` (4) |
| EO satellite, pickup | `pickup.radius` |
| Spider | `spiderHitRadius(id)` |
| Belt crawler | `BELT_CRAWLER.HIT_RADIUS` (12) |
| Roly-poly | `ROLY_POLY.radius` (16) |

- **Solid extent.** A body's farthest solid point, rim included, lies between
  0.95 and 1.0 times its hit radius. Glow, bloom, shadows, trails, particles
  and thin line parts (legs, cables) may extend beyond it; solid geometry may
  not.
- **Rocks.** Vertex offsets are normalized so the largest is 1.0 and the
  smallest is at least 0.85, so the faceted rock lies between `0.85 × size`
  and `size`. Lasers and tools stop at the `size` circle, the same circle a ram
  uses. Today offsets reach about 1.32 and lasers and tools trace the offset
  polygon; the change that normalizes the offsets also moves those paths to the
  circle.
- **Ships.** Lit hulls are scaled from `src/entities/ship/hullOutlines.ts` so
  the farthest hull point sits at the hit radius. Today's outlines reach 1.20×
  (Scout) and 1.32× (Hauler).
- **Shots.** The solid core of a bolt is the hit radius; the rest of today's
  14 px ball becomes glow.
- **Enforced by** `tests/unit/shared/drawn-bounds-match-hit-sizes.test.ts`. It
  measures every mesh class through the extent function the renderers use and
  compares it with the radius the server collides with, within the bands
  above, so it fails if a mesh or the offsets drift outside them. The first
  change that normalizes rock offsets or lands a lit mesh adds it; no such test
  exists today.

## Light

One shading model lights every object. Its constants live in one TypeScript
module; nothing else hard-codes them. The values below are the starting tune.

- **Key light.** One light, fixed to the world, from the upper left of the
  screen, about 35 degrees above the plane. In screen axes (x right, y down,
  z toward the viewer) the direction toward it is `normalize(-0.55, -0.62, 0.58)`.
  It never follows the ship or the camera.
- **Facets.** Faces are flat-shaded: one normal per face, so facet edges read as
  crisp changes of tone rather than smooth blends.
- **Ambient.** A hemisphere term: faces turned sideways get deep navy
  `#080A14`, faces turned toward the viewer get cool slate `#1F2438`.
- **Diffuse.** Lambert from the key light, scaled by 1.15, times the face's base
  color.
- **Specular.** Blinn-Phong in warm white (`1, 0.96, 0.9`). Exponent
  `18 + 40 × gloss`, strength `0.12 + 0.75 × gloss`. Gloss is per material:
  metal and hulls are glossy, rubble is matte.
- **Rim.** Silhouette-edge faces get a rim, strongest on edges facing the lower
  right (away from the key, direction `0.62, 0.78`). Its color is the object's
  identity color mixed 35% toward white. The rim separates the object from the
  floor.
- **Emissive.** Engines, furnace flames, shots, charge cues and lit crystal add
  their identity color unlit; emissive light is what feeds bloom.
- **Hit flash.** A struck face flashes additively toward hot orange
  (`1, 0.42, 0.1`) for 50–100 ms.
- **Drop shadow.** Each solid object casts a soft shadow onto the floor, offset
  down and right, away from the light, by about its relief height. Shadow
  opacity stays at or below 0.35, so contour lines remain readable beneath it.
- **Post.** A bright pass blooms emissive and specular peaks only; its threshold
  sits above the contour ink, so the floor never washes out. One composite
  applies a tonemap shoulder, a light vignette and dither.

## Identity colors

These hexes carry identity and are kept. On a lit object the identity color is
the base color of lit faces; shadowed faces fall toward the ambient, and rims
and emissive parts use the color at full strength. At phone scale a player must
be able to tell owner, teammate and mineral from color alone.

| Role | Hex | Use |
| --- | --- | --- |
| Void | `#000011` | Playfield background |
| Stars | `#8BA3C7` | Sparse world-fixed star points |
| Contour ink | `#686868` | Topographic floor lines; index lines stronger |
| Local pilot | `#5EEAD4` | Your hull, engine, trail and contour lock (teal) |
| Teammates | `#7DD3FC` | Every other pilot's hull, engine and trail (sky blue) |
| Ice | `#A5F3FC` | Ice rocks, shards and ore marks (cyan) |
| Metal | `#FDE68A` | Metal rocks, shards and ore marks (gold) |
| Rubble | `#FDBA74` | Rubble rocks, shards and ore marks (orange) |
| Crystal | `#D8B4FE` | Crystal rocks, shards and ore marks (violet) |
| Plain rock | `#94A3B8` | A rock with no material |
| Shots | `#FDE68A`, core `#FFF8E1` | Crew lasers, emissive |
| Furnace flame | `#FDE68A` over `#E8D5A3` | Golden flame tongues, emissive |
| Furnace ring | `#C4B5FD` | Intake ring around the hearth |
| Conduits | `#F43F5E` under `#FDE68A`, core `#E8D5A3` | Orange fire conduits from a lit furnace to Town Square |
| Town Square | `#91A7C0` on `#111C2B` | Docking station, spokes and docking arms |
| EO satellites | `#C4B5FD` | The six lilac Earth-observation pickups |
| Tow cable | `#E8D5A3`, tip `#FDE68A` | Hauler tow cable and latch |
| Loot | `#E8D5A3` | Shard and salvage pickups |
| Surge | `#7DD3FC` | Surge rock halo and its released ring |
| HUD | `#E2E8F0`, muted `#64748B` | HUD text and secondary marks |
| Danger | `#F43F5E` | Damage, warnings and kill flashes only |
| Health | `#4ADE80` | Health bar |
| Title accent | `#A78BFA` | Title and menus, never in play |

A rock's `material` sets its color. Ore stays a scan reveal on the radar and in
the survey marks; it never recolors a rock the pilot has not surveyed.

Each mineral also has its own surface and relief, so it reads at a glance in a
busy frame without leaving the 0.85–1.0 outline band:

- **Ice** is glassy: a deep blue-cyan body that leans blue (never the local
  pilot's teal), high gloss, bright frosted cyan edges and a faint cold core.
- **Metal** is a gold nugget with a metallic sheen: broad polished plates whose
  highlights take its own color, with dark seams between them.
- **Rubble** is rough and matte: low gloss, coarse tone jitter, dark creases and
  a lumpy, chunky crown.
- **Crystal** is a cut violet gem: a tall ridged point, saturated violet light
  along every edge and a breathing emissive core.
- **Plain rock** is slate, matte, with dark creases.

Bigger rocks rise higher off the floor, and big ice, rubble and plain rock cut
twice as many facets, so size reads as mass; metal and crystal keep their broad
faces. A hit flashes the struck side, chips fly from that face and the
rock rocks about its spin and settles; a knock from another rock does the same,
lighter. Damage dims the surface and opens glowing seams in the mineral's color
along inner facet edges, more with each hit a deposit survives; the silhouette
never cracks. `src/rendering/scene/rockMinerals.ts` owns the tables.

## Kept forms

- **Contour floor.** Crisp glowing lines on the void, never lit or embossed.
  Lines brighten under a ship within one frame on contour lock.
- **Vector structures.** Town Square spokes and docking arms, orange conduits,
  the furnace intake ring, tow cables, scan rings, surge rings and the fiery
  boundary wall stay line-drawn with glow. They may gain an emissive core and
  bloom.
- **Remains.** Wrecks and nest ruins stay unfilled broken ribs: a ghost of what
  died, drawn in line with no lit hull, so they never read as a live body.
- **Silhouettes.** The Scout is the delta wing with a forward dish; the Hauler
  is the U-shaped cargo yoke with twin towers and two engine bells
  (`src/entities/ship/hullOutlines.ts`). The six EO hulls follow
  `src/entities/satellite/eoOutlines.ts`. Rock outlines follow the normalized
  vertex offsets. Lit models are raised and faceted from these outlines, so a
  silhouette stays recognizable at a glance.
- **Creatures.** Spiders, belt crawlers and roly-polys are lit, faceted bodies.
  Spider and roly-poly legs stay thin lines, crawler eyes are red emissive
  points, and a curled roly-poly is a lit, ridged shell.

See [cooperative ships](cooperative-ships.md) for kit roles and
[EO satellites](eo-satellites/roster-and-briefs.md) for the hardware briefs.

## Effects

Hits, breaks, explosions, towing, deliveries and deaths land with layered
effects: flash, fireball, shockwave ring, sparks, curling smoke and tumbling
faceted debris, plus camera shake where it helps. Effects never cover the local
ship or hide an incoming rock, ricochet, spider or the boundary wall. With
reduced motion, camera shake, zoom pulses, hit-stop and rock wobble are off;
hit flashes stay.

## HUD and screens

The HUD, title, hangar and menus share the in-world language and its upper-left
light: panels may be filled, shaded and rim-lit. The in-play HUD stays
corner-anchored and quieter than the ships; there is no giant centered score.
Radar marks keep their meaning: a scanned mineral is one rock mark in its
mineral color, and a furnace is a three-tongue campfire in fire colors.

## Renderers

- **One shading model.** The lighting terms above are pure TypeScript functions
  and constants. The GLSL is string-built from those constants, and the Canvas
  2D twin calls the same functions, so both backends agree on every color.
- **WebGL2 world renderer.** Hand-written raw WebGL2, with no three.js or
  engine. Instanced, vertex-pulled, flat-shaded meshes; instanced particles in
  preallocated rings with closed-form motion; contour lines as SDF capsules from
  the existing terrain patches; a drop-shadow pass; and the post pass. At most
  12 draw calls per frame.
- **Post budget.** Bright pass at half resolution on desktop and quarter
  resolution on phones, at most two blur mips, one composite. Use RGBA16F only
  when a float color-buffer extension exists, else RGBA8.
- **Canvas 2D twin.** The same draw list, painted per facet with the same
  shading functions. It draws the Wiki media under node-canvas and Cairo,
  deterministically (no `Math.random` and no time outside the scene clock),
  starts the game when WebGL2 is missing, and takes over on
  `webglcontextlost` without starting a second animation loop.
- **HUD layer.** HUD and text live on a separate transparent 2D canvas or in
  Svelte DOM above the GL canvas. Never call `readPixels`, and never
  `drawImage` the GL canvas into a 2D canvas.
- **Resolution.** Phones render at DPR `min(dpr, 2)` with a frame-time governor
  that steps render scale 1.5, 1.25, 1.0, and no MSAA. Desktop uses MSAA only
  when the effective DPR is below 1.5.
- **Particles.** About 3000 live particles on desktop and 1800 on phones.
- **Frame budget.** A busy co-op scene holds 60 fps at a 390×844 phone viewport
  under 4× CPU throttle and at 1440×900 unthrottled. Main-thread JavaScript per
  frame (update plus render submission) stays at or below 8 ms p95 at 390×844
  under 4× throttle.

## Out of bounds

- A tilted camera, perspective distortion, camera roll or depth-of-field blur
- Bloom that washes out the contour floor or covers the local ship
- The same color for the local pilot and teammates, or crew colors on rocks
- Photoreal textures, or a painted nebula that competes with the floor
- Placeholder art, copied reference assets, or a look that copies a reference
- Mixed visual languages: a screen left in the retired outline look after its
  piece lands

## Moving from the outline look

The renderer that draws today's thin outlines is replaced piece by piece.
Tests that pin outline drawing stay until the code they pin is replaced; the
change that replaces it ports each assertion to the new seam (draw-list rows and
shading-model outputs) in the same commit. No test is skipped or deleted to get
there.

| Piece | Lit or line | Tests that change with it |
| --- | --- | --- |
| Render seam and quality tiers | — | `rendering/mobile-quality-keeps-gameplay-coordinates-and-cues`, `rendering/scan-easing-reuses-the-lit-scene-geometry`, `rendering/scanning-pilots-see-the-lit-scene-widen-with-live-foreground`, `entities/spinning-asteroids-draw-from-bounded-scene-rows`, `performance/gpu-benchmarks-reject-skipped-rendering`, `rendering/bitmap-allocation-keeps-one-budget` |
| Mineral Scan view | Lit (the same scene, wider zoom) | `rendering/low-end-devices-use-simplified-scan`, `rendering/simplified-scan-keeps-live-hazards-visible`, `rendering/simplified-scan-keeps-local-navigation-exact`, `rendering/simplified-scan-restores-flight-resources`, `rendering/scout-scan-recovers-after-a-world-painter-fails`, `rendering/scanning-pilots-repaint-loot-and-lasers-from-scene-rows`, `rendering/scan-camera-paints-are-retained-in-performance-recordings`, `rendering/scout-scan-widens-the-camera-then-returns-to-flight` (the separate bounded scan canvas goes; scan draws the lit scene at the scan zoom) |
| WebGL2 backend and context loss | — | `rendering/world-renderer-failures-fall-back-to-the-2d-twin-and-recover` (today's rear-renderer fallback becomes: `webglcontextlost` hands the frame to the Canvas 2D twin, reports the cause once, and starts no second loop) |
| Drawn bounds | — | Adds `shared/drawn-bounds-match-hit-sizes`; `systems/playfieldCamera` (asteroid outline offsets) moves to the normalized offsets |
| Contour floor | Line | `systems/visualPolish` (terrain and contour laser strokes), `rendering/contours-follow-the-camera-without-dropping-lines`, `ui/titleTerrain` (the title floor stays stroked lines) |
| Scout and Hauler models | Lit | `systems/visualPolish` (`every playable kit draws its outlined hull…`, thrusters), `rendering/ship-light-casts-wreck-shadows-and-colors-speed`, `rendering/ship-deployment-assembles-existing-hull-parts`, `rendering/ship-cargo-bays-fill-with-crates-as-the-hold-fills`, `entities/hullOutlines` (the outline bake stays the silhouette source the meshes are raised from) |
| Rocks by mineral | Lit | `entities/roidDrawGuard`, `rendering/struck-rocks-flash-wobble-and-crack-by-mineral`, `entities/roidInteractionCues`, `entities/furnace-intake-breaks-the-rock-in-danger-red-and-poofs-smoke`, `systems/playfieldCamera` |
| Weapons | Lit core, glow | `systems/visualPolish` (shots and hit rings), `systems/contourLaser`, `rendering/contour-shots-follow-the-current-pilots` |
| Ship death | Lit debris | `systems/visualPolish` (destroyed scout break-up) |
| Tow cable | Line | `entities/haulerHarpoonVfx` |
| Furnace and Town Square | Lit hearth, line spokes and conduits | `rendering/furnace-hearth-roars-inside-the-delivery-zone`, `rendering/furnaces-and-the-court-paint-live-from-scene-rows`, `rendering/fire-pipes-meet-the-furnace-rim`, `rendering/delivery-lights-the-pipe-back-to-town-square`, `rendering/a-dark-furnace-hides-its-pipeline-until-it-is-lit` |
| Pickups and EO satellites | Lit | `systems/lootCreamReadability`, `entities/tapLootRenderer`, `rendering/deployed-satellite-shows-health-like-a-ship` (its health capsule stays a line) |
| Tools, scan and surge rings | Line, emissive | `entities/scout-scan-vfx`, `rendering/launched-tools-draw-cables-probes-and-fading-dust`, `rendering/probe-beacon-shows-scan-radius-and-health`, `rendering/surge-rings-spread-dense-contours-from-the-broken-rock` |
| Creatures | Lit bodies, line legs | `rendering/nest-spiders-reuse-independent-contour-work`, `entities/spider-feet-traverse-existing-contours`, `rendering/belt-crawlers-show-red-eyes-without-canvas-blur` (belt crawlers), `rendering/neutral-wildlife-has-walking-and-curled-silhouettes` (roly-polys), `rendering/wildlife-asks-the-motion-preference-once-a-frame` |
| Remains | Line | `rendering/remains-draw-broken-ribs-without-solid-hulls` keeps its no-fill assertion; it moves to the remains draw-list rows |
| Boundary wall | Line, emissive | `rendering/arena-wall-appears-as-the-camera-approaches` |
| HUD and radar | Lit panels, line marks | `systems/hudReadability`, `rendering/radar-marks-a-discovered-furnace-as-fire`, `rendering/map-minerals-keep-one-rock-silhouette` (radar mineral marks stay one outline per mineral) |

Each `expect(fill).not.toHaveBeenCalled()` in a Lit row ports to an assertion
that the object's draw-list row uses the shared shading model. Line rows keep
their no-fill assertions.

Test paths are under `tests/unit/` and end in `.test.ts`.
