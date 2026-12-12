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
  hull lighting follows the bank.
- Drawn bounds match hit sizes. An object's solid silhouette, rim included,
  traces its shared collision shape: the kit `size` for ships, the server
  vertex offsets for rocks, the pickup radius for pickups. Glow, bloom, shadows,
  trails and particles may extend beyond it; solid geometry may not, and it may
  not fall visibly short of it either.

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

## Kept forms

- **Contour floor.** Crisp glowing lines on the void, never lit or embossed.
  Lines brighten under a ship within one frame on contour lock.
- **Vector structures.** Town Square spokes and docking arms, orange conduits,
  the furnace intake ring, tow cables, scan rings and surge rings stay
  line-drawn with glow. They may gain an emissive core and bloom.
- **Silhouettes.** The Scout is the delta wing with a forward dish; the Hauler
  is the U-shaped cargo yoke with twin towers and two engine bells
  (`src/entities/ship/hullOutlines.ts`). The six EO hulls follow
  `src/entities/satellite/eoOutlines.ts`. Rock outlines follow the server's
  vertex offsets. Lit models are raised and faceted from these outlines, so a
  silhouette stays recognizable at a glance.

See [cooperative ships](cooperative-ships.md) for kit roles and
[EO satellites](eo-satellites/roster-and-briefs.md) for the hardware briefs.

## Effects

Hits, breaks, explosions, towing, deliveries and deaths land with layered
effects: flash, fireball, shockwave ring, sparks, curling smoke and tumbling
faceted debris, plus camera shake where it helps. Effects never cover the local
ship or hide an incoming rock, ricochet, spider or the boundary wall. With
reduced motion, camera shake, zoom pulses and hit-stop are off.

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

| Piece | Tests that change with it |
| --- | --- |
| Render seam and quality tiers | `rendering/mobile-quality-keeps-gameplay-coordinates-and-cues`, `entities/spinning-asteroids-reuse-bounded-silhouette-art`, `performance/gpu-benchmarks-reject-skipped-rendering` |
| Contour floor | `systems/visualPolish` (terrain and contour laser strokes) |
| Scout and Hauler models | `systems/visualPolish` (kit hulls and thrusters) |
| Rocks by mineral | `entities/roidDrawGuard`, `entities/roidInteractionCues`, `entities/furnace-intake-turns-the-roid-outline-red-and-poofs-smoke` |
| Weapons | `systems/visualPolish` (shots and hit rings) |
| Ship death | `systems/visualPolish` (destroyed scout break-up) |
| Tow cable | `entities/haulerHarpoonVfx` |
| Furnace and Town Square | `rendering/furnace-hearth-roars-inside-the-delivery-zone`, `rendering/static-halos-reuse-artwork-without-freezing-fire` |
| Pickups | `systems/lootCreamReadability` |
| HUD and radar | `systems/hudReadability`, `rendering/radar-marks-a-discovered-furnace-as-fire` |

Test paths are under `tests/unit/` and end in `.test.ts`.
