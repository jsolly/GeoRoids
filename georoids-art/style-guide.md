# GeoRoids art canon

## Thesis

GeoRoids is a cooperative mining game played on a flat plane seen from straight
above. Ships, rocks, stations and pickups are lit, faceted, slightly dimensional
objects with subtle shading and rim light, about the depth of Starblast.io and
Sky Force Reloaded. They float over a crisp, glowing topographic contour floor.
The bar is premium indie craft: clean forms, readable color identity, layered
effects with weight. Play is never a tilted 3D scene; only the menu stage
(below) shows true 3D.

## Camera and space

- In play, the projection is orthographic, straight down and north up. The camera may
  follow, lead, zoom and shake within the plane. It never tilts, rolls or uses
  perspective, and nothing uses depth-of-field blur.
- Objects have shallow relief: a model's height is at most 30% of its radius.
  Height feeds shading, shadows and draw order only; it never changes where an
  object is.
- A ship may bank about its forward axis by up to 25 degrees to show a turn. Its
  hull lighting follows the bank. Nothing else rotates out of the plane. The
  bank is drawn only: it never changes where the hull is or how it steers.

## One shape per body

Drawn bounds match hit sizes. Each body has exactly one hit shape, a circle,
and every collision path uses that same circle: ship and rock rams, rock on
rock, towed impacts, lasers, tools, pickups and the broad phase. Drawing uses
it too.

| Body | Hit radius |
| --- | --- |
| Scout, Hauler | `hullRadiusForKit(kitId)` (34, 48) |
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
- **Rocks.** A fresh rock's drawn outline lies between `0.85 × size` and
  `size`, notches included, and its farthest point is exactly `size`. Bolts and
  tools stop at the `size` circle, the same circle a ram uses. Only damage cuts
  deeper, and only inward. A mirror rock is the one exception: its flat faces
  throw bolts back, so bolts and tools meet the very polygon it is drawn as.
- **Ships.** Lit hulls are raised over `src/entities/ship/hullOutlines.ts` and
  normalized (`src/rendering/scene/meshes.ts`) so the farthest hull point sits
  at the hit radius. A bank only rolls a hull about its forward axis, which
  narrows its sideways reach, so a level hull is the widest a ship is drawn.
- **Shots.** The solid core of a bolt is the hit radius; the rest of today's
  14 px ball becomes glow.
- **No automated test guards this.** Every mesh class's drawn extent (the
  extent function the renderers use) must stay inside the band above around the
  radius the server collides with; review a mesh or offset change against these
  bands by hand.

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
| Stars | `#8BA3C7` | Faint world-fixed star dust under the contours, a few warm |
| Contour ink | `#29458A` to `#6BA8CC` | Floor lines, steel blue in valleys to pale teal on ridges, dim until a ship, rock or hearth lights them; every fifth (index) line half again as heavy; faint hairlines between levels |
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

Each mineral has its own outline family, relief and shading, so it reads in
greyscale at 60 px, before color. A rock is cut from planes: side planes give
the outline, a few blocks standing on it give the relief, and V notches open
real concavities. Each rock is cut once from its seed, so no two match:

- **Ice** is a long cleaved slab: parallel terraces in clear blue, one end
  sheared off, frost veils inside and a sharp glint on one face.
- **Metal** is a squared block of folded plates: a corner stepped out, a gouge
  opposite, polished flats that reflect a light band and near-black folds.
- **Rubble** is boulders fused into a lump: a matte, pitted, gritty skin with
  deep clefts between them and embers in one or two.
- **Crystal** is a cluster of pointed prisms fanned out of an off-centre root in
  a near-black bed, lit from the root.
- **Plain rock** is an evenly broken slate stone.

Every rock is shaded in three bands: the planes facing the key light (upper
left) are bright, at least 40% of the body falls to a near-black tint of its
mineral, and a thin rim in the mineral's color runs along the shadow side. Ice
and metal highlights stop below white, which is kept for hits. Hot veins are few
and thick: they run in the clefts, taper toward their ends and pool where they
meet, and whole faces carry none. No rock carries an outline stroke or a mesh of
lines. Outlines and seams are anti-aliased, and each rock casts the shadow of
its own outline. Bigger rocks rise higher off the floor, so size reads as mass.

A bolt lands on the frame it is drawn reaching a rock and is gone on that frame;
the server's report of the hit, a round trip later, adds nothing. The face it
struck flares, with a white-hot spot on the drawn surface, for about 90 ms, and
sparks and two chips spray along the bolt's reflected path. The rock is shoved
along the blow, squashed 4–6% and rocked about its spin, ringing out within
about 650 ms, and the pit glows for about 600 ms. Every hit, knock and break
throws a short light in the mineral's color onto the rocks, hulls and floor
around it. A knock from another rock does the same as a hit, lighter, with a
puff of dust.

Damage opens hot cracks from where the rock was first struck and, at about 40%,
70% and 85%, knocks a visible chunk out of the silhouette. The chunk tumbles off
in dust, and the gap left is dark with a glow inside. A failing rock sheds flakes
and embers and trails vapour. The silhouette only ever pulls inward, so the drawn
extent stays inside the hit size.

A shot-apart rock holds at most 50 ms (the hit-stop), still shaded, with its
fissures blazing and white heat added as a tint; when frames run slower than
about 30 ms there is no hold. Then it shatters: a brief additive spark no wider
than the rock, a glow in its mineral, 15–30 faceted shards of mixed sizes in its
own mineral (two or three big chunks parting to separate sides, many splinters), thrown from points across the
body with its velocity and spin plus a kick that is faster for smaller pieces,
tumbling and fading over 0.4–1.8 s, a dense spark burst, embers and a cloud of
its mineral's dust that lingers 1–2 s, and a faint shockwave ring. Every part of the burst
starts already in flight, so even the first frame that draws it, at any frame
rate, shows scattered shards rather than a white blob. A rock under 32 units
bursts as if it were that large, so a small one-shot rock still throws pieces
you can see. Rocks the server splits
off are born hot and cool to their mineral. What the break leaves behind, its
shard and its points, is a glowing splinter cut and lit like the rock. Its sound
carries a bright glass or metal shatter well above any chip, then up to a second
of that mineral's pieces settling: ice tinkles, metal rings, rubble scatters.
`src/rendering/scene/rockForms.ts` owns the cuts and
`src/rendering/scene/rockMinerals.ts` the materials.

## Kept forms

- **Contour floor.** A lit stage under the action: crisp, thin, smooth lines
  (splined through the marched points, never cell-kinked) with a faint
  glowless hairline halfway between each pair of levels (drawn, never caught)
  and every fifth (index) line half again as heavy. The lines sit about two
  value steps under the actors: away from any light they show about 30% of
  their lit ink. The void beneath carries an elevation gradient (deep navy in
  valleys, a lifted teal grey on ridges), a hillshade lit by the same key
  light that casts the objects' drop shadows, nebula haze and a vignette.
  Every ship, rock and hearth is a floor light: it lifts the lines within its
  reach (about 300 px round the local ship on desktop, half that on a
  phone) toward full in its own color
  (teal, sky blue, the mineral colors, gold), pools a soft ground glow, and
  sits in a contact shadow. Line widths are screen sized, so they stay crisp
  at every zoom. Lines brighten under a ship within one frame on contour lock:
  the ridden line turns the pilot's color at full brightness, a pulse runs out
  along it both ways, the camera eases out a little, and it fades over a
  quarter second on release; the hot spot under the hull stays low so the
  hull's silhouette and rim read on top of the rail. Streamlines are three
  tapered ribbons a side along the path flown that fade in a little over half
  a second and briefly light the contours they pass.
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

Engines blow a tapered, additive exhaust ribbon out of each bell in the crew
color (teal for you, sky blue for teammates), white-hot at the bell. It grows
with thrust, fades over 200 to 500 ms and is sampled from the bells' drawn
positions between frames, so it stays on the bells and curls around a turn
without kinks. A hull banks up to 25 degrees into a turn, and its key light and
crew-colored rim slide across the facets as it rolls; your own ship carries the
brightest rim and a crew-colored underglow. A shot flares at the gun
hardpoints for about 70 ms, lights the nose and nudges the drawn hull back.
Banking, recoil, engine glow and trails read the ship's heading and motion but
never change them. No automated test guards the bank, recoil or the trails:
check them in the manual browser sanity check at desktop and phone widths on
both renderers.

## HUD and screens

The HUD, title, hangar and menus share the in-world language and its upper-left
light: panels may be filled, shaded and rim-lit. The in-play HUD stays
corner-anchored and quieter than the ships; there is no giant centered score.
Radar marks keep their meaning: a scanned mineral is one rock mark in its
mineral color, and a furnace is a three-tongue campfire in fire colors.

## Menu stage

The title screen's hero shot and the hangar and inventory previews (the ship,
its modules and equipment items) are the menu stage. They may show true 3D, the
way Starfield's ship and inventory screens do (John, 2026-12-15). Nothing in
play uses it.

- **Camera.** A perspective camera with a 30 to 45 degree field of view, looking
  down at the model from 20 to 70 degrees of elevation. In the hangar the
  player turns the model freely around its vertical axis and tilts it within
  that elevation range; the title drifts slowly on its own. The title's
  transition into the fly-in may sweep the camera from the stage view down to
  the play camera, and it ends exactly on the play camera before the pilot has
  control.
- **Models.** The same faceted ships, modules and items as play, from the same
  mesh source, so the hero model is visibly the ship you fly. A stage model may
  have full height and extra facets; in play the same ship keeps the 30% relief
  cap. The exploded view moves modules along their mount axes in 3D.
- **Stage.** The model sits on a measured grid with fore and port axis labels,
  in GeoRoids' colors, over the contour floor or the dark backdrop.
- **Light.** The same light rig and shading functions as play: upper-left key,
  fill, rim light, emissive trims in the identity colors. Still no
  depth-of-field blur, photoreal textures or physically based material sets.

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
- **Menu stage in both backends.** WebGL2 draws the stage with a perspective
  matrix and a depth buffer. The Canvas 2D twin projects the same facets with
  the same matrix and paints them back to front with the same shading
  functions, so the stage matches with or without WebGL2.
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

- In play, a tilted camera, perspective distortion or camera roll; anywhere,
  depth-of-field blur
- Bloom that washes out the contour floor or covers the local ship
- The same color for the local pilot and teammates, or crew colors on rocks
- Photoreal textures, or a painted nebula that competes with the floor
- Placeholder art, copied reference assets, or a look that copies a reference
- Mixed visual languages: a screen left in the retired outline look after its
  piece lands

## Moving from the outline look

The renderer that draws today's thin outlines is replaced piece by piece; each
piece below is drawn lit or as a line. No automated test guards how any piece
draws: the scenario suites read what the canvas draws from the frames the server
sends, never from pixels or the renderer's draw list, because what a GPU, driver
or the Canvas 2D twin rasterizes differs by machine. Check a changed piece in the
manual browser sanity check ([tests/AGENTS.md](../tests/AGENTS.md)) at desktop
and phone widths, on the WebGL2 renderer and on the Canvas 2D twin.

| Piece | Lit or line |
| --- | --- |
| Render seam and quality tiers | — |
| Mineral Scan view | Lit (the same scene, wider zoom) |
| WebGL2 backend and context loss | — |
| Drawn bounds | — |
| Contour floor | Line |
| Scout and Hauler models | Lit |
| Rocks by mineral | Lit |
| Weapons | Lit core, glow |
| Ship death | Lit debris |
| Tow cable | Line |
| Furnace and Town Square | Lit hearth, line spokes and conduits |
| Pickups and EO satellites | Lit |
| Tools, scan and surge rings | Line, emissive |
| Creatures | Lit bodies, line legs |
| Remains | Line |
| Boundary wall | Line, emissive |
| HUD and radar | Lit panels, line marks |
