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
| Scout, Hauler | `hullRadiusForKit(kitId)` (38, 48) |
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
  crisp changes of tone rather than smooth blends. Round parts of the crew's
  hulls (barrels, bells, canopies) are the exception ([Renderers](#renderers)).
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
  floor. A crew hull instead carries one thin line in its pure crew color along
  the edge the key light strikes, and its far side falls dark. A rock's rim is on
  the key side too: wide and hot there, gone on the far side.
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
| Stars | `#8BA3C7` | Faint star dust deep under the floor (slight parallax), a few warm |
| Contour ink | `#29458A` to `#6BA8CC` | Floor lines, steel blue in valleys to pale teal on ridges, dim until a ship, rock or hearth lights them; every fifth (index) line half again as heavy; faint hairlines between levels |
| Local pilot | `#5EEAD4` | Your hull, engine, trail, shots and contour lock (teal) |
| Teammates | `#7DD3FC`, then `#F9A8D4`, `#BEF264`, `#A5B4FC` | A partner's hull livery, panels, engine light, trail, shots and every HUD mark: the first partner sky blue, later ones pink, lime and periwinkle, one color per pilot for the session |
| Ice | `#A5F3FC` | Ice rocks, shards and ore marks (cyan) |
| Metal | `#FDE68A` | Metal rocks, shards and ore marks (gold) |
| Rubble | `#FDBA74` | Rubble rocks, shards and ore marks (orange) |
| Crystal | `#D8B4FE` | Crystal rocks, shards and ore marks (violet) |
| Plain rock | `#94A3B8` | A rock with no material |
| Shots | The shooter's callsign color, core `#FFF7E6` | Crew lasers, emissive; a ricochet that can hurt a ship turns danger red whoever fired it |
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

A rock's `material` sets its color. Beyond the screen, ore stays a scan reveal
on the radar and in the survey marks; the radar colors an unsurveyed rock's dot
only while that rock is on screen, where the pilot already sees its mineral.

Each mineral has its own outline family, relief and shading, so it reads in
greyscale at 60 px, before color. A rock is cut from planes: side planes give
the outline, a few blocks standing on it give the relief, and V notches open
real concavities. Each rock is cut once from its seed, so no two match:

- **Ice** is a cleaved hexagonal slab with one chipped corner: clear glass webbed
  with cracks under the surface, dark deep inside, frosted toward the light.
- **Metal** is a squared block with a step cut out of every corner: brushed plates
  that carry bands of sky, which slide over them as the rock turns.
- **Rubble** is four or five boulders fused into a lobed lump: a matte, pitted
  skin whose joints run and pool with embers.
- **Crystal** is a star of pointed prisms fanned out of an off-centre root in a
  dark bed, light climbing each from the root to its tip.
- **Plain rock** is an evenly broken slate stone.

In solid black at 20 px the four are a hexagon, a stepped cross, a lobed lump and
a spiked star.

A rock is one solid mass full of light, never an embossed plate. Its key side
(upper left) carries a wide hot rim and bright planes; light falls across the body
to a deep tint of its mineral, where a little of its own light still shows depth.
Every face is chipped into smaller facets along the mineral's grain, and those
into smaller ones: a bigger rock shows more of them, not larger ones. Seams emit:
hairlines on most edges, wide hot runs on a few that pool where they meet, bloom
and light the faces beside them. Body highlights stop below white, which is kept
for hits. No rock carries an outline stroke. Every edge is anti-aliased, and each
rock casts the shadow of its own outline. Bigger rocks rise higher off the floor,
so size reads as mass; a small rock keeps the floor under it dark, so its own glow
never swallows its outline.

A bolt lands on the frame it is drawn reaching a rock and is gone on that frame;
the server's report of the hit, a round trip later, adds nothing. The face it
struck flares in its mineral's own color for about 90 ms, never bleaching toward
white; only a contact spot on the drawn surface, no larger on a giant rock than
on an ordinary one, burns white-hot. Sparks, chips, embers and a puff of dust
spray along the bolt's reflected path with a small ring, more of them and
farther on a bigger or more broken rock. The rock is shoved along the blow,
squashed up to 13% and rocked about its spin, ringing out within about 900 ms,
while a wave of heat runs through its facets from the pit, which glows, smokes
and spits embers until it cools, so mining never goes still between two shots. Every hit, knock and break throws a short light in the mineral's
color onto the rocks, hulls and floor around it, which lifts bright faces more than
dark ones, so a lit rock keeps its dark side. A knock from another rock
flashes at the joint, squeezes sparks, chips and dust out both sides of it, and
wobbles both rocks.

Damage starts where the rock was first struck, shows from the first quarter of its
health, and has its own form in each mineral: ice crazes white and frosts over,
metal dents and tears open along bright lips, crystal snaps its points, rubble
splits and burns hotter. At about 26%, 56% and 80% a visible chunk leaves the
silhouette and tumbles off in dust. A failing rock sheds flakes and embers and
trails vapour. The silhouette only ever pulls inward, so the drawn extent stays
inside the hit size, and no failing rock turns mostly white: a hit must still flash.

A shot-apart rock holds at most 50 ms (the hit-stop), still shaded, with its
fissures blazing and white heat added as a tint; when frames run slower than
about 30 ms there is no hold. Then it bursts: a white-hot heart smaller than the
rock for about 90 ms, a body of fire in its mineral's color, a bright shockwave
racing out to four radii with a slower one behind it, and one to three hundred
sparks. The camera is pushed 6–16 px along the blast by the rock's size, less
when it is far off. Its 15–30 faceted shards are of its own mineral (two or
three big chunks, many splinters), thrown from points across the body with its
velocity and spin plus a kick that is faster for smaller pieces. They trail hot
motes, bounce off the rocks around them, cool, and end by shrinking away or, the
big ones, crumbling to grit; no piece ever turns see-through. A cloud of its
mineral's dust or frost wells up between them: it burns in that color for about
a third of a second, cools into billows lit from the key side, and frays into
gaps over one to two seconds while embers drift. Dust hangs just over the floor,
under every rock, shard, pickup and hull, so it never hides a danger. Every part
of the burst starts already in flight, so even the first frame that draws it, at any frame rate, shows scattered shards
rather than a white blob. A rock under 32 units bursts as if it were that large,
so a small one-shot rock still throws pieces you can see. Rocks the server
splits off are born hot and cool to their mineral. What the break leaves behind,
its shard and its points, is a glowing splinter cut and lit like the rock. A
pickup shot open throws sparks and dust of its mineral, all inside the circle
it shoves. A rock's break carries a bright glass or metal shatter well above any
chip, then up to a second of that mineral's pieces settling: ice tinkles, metal
rings, rubble scatters.
`src/rendering/scene/rockForms.ts` owns the cuts and
`src/rendering/scene/rockMinerals.ts` the materials.

## Kept forms

- **Contour floor.** A lit stage under the action: crisp, thin, smooth lines
  (splined through the marched points, never cell-kinked) with a faint
  glowless hairline halfway between each pair of levels (drawn, never caught)
  and every fifth (index) line half again as heavy. The lines sit about two
  value steps under the actors: away from any light they show about 30% of
  their lit ink. Beneath them the floor is lit terrain, shaded per pixel from
  the same heights: terraces cut at the contour levels, like a layered
  topographic model, tinted by height (indigo basins, navy flanks, a lifted
  teal grey on ridges) and lit by the key light that casts the objects' drop
  shadows. A step facing away from the light shadows the terrace below it, a
  step facing the light catches a thin lip of light, broad slopes facing the
  key warm a little while their far sides take a cool fill, hollows sit in
  soft occlusion, and violet-blue haze pools in the basins under a vignette.
  Line ink on a slope facing the key reads brighter than on its shadowed
  side. Every ship, rock and hearth is a floor light: it lifts the lines
  within its reach (about 300 px round the local ship on desktop, half that
  on a phone) toward full in its own color (teal, sky blue, the mineral
  colors, gold), pools a ground glow that rakes across the relief (slopes
  facing the light catch it, their backs stay dark), and sits in a contact
  shadow. Flashes from blows have light slots of their own, so a hit never puts
  out a rock's light elsewhere. Line widths are screen sized, so they stay crisp at every zoom.
  Lines brighten under a ship within one frame on contour lock: the ridden
  line turns the pilot's color at full brightness, a flash, a ring and
  sparks thrown both ways along the rail mark the landing under the hull, a
  pulse runs out along the rail both ways, the camera eases out a little,
  and it fades over a quarter second on release behind a softer ring; the
  hot spot under the hull stays low so the hull's silhouette and rim read on
  top of the rail. Streamlines are three light ribbons a side, bent along
  the path flown: hot and narrow at the hull, fullest a moment later, then
  tapering and fading in a little over half a second; faster flight lays
  longer, brighter ribbons, and they briefly light the contours they pass.
  Star dust lies deep under the floor and drifts at about 0.86 of the
  camera's motion, so fast and slow flight read differently.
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

Engines blow an additive exhaust ribbon out of each bell in the pilot's callsign
color (green-teal for you, the callsign palette for the crew, deepened so a
wingman's exhaust alone tells the crews apart). It starts as a flame as wide as
the bell round a white-hot core with standing shock diamonds, necks down as it
cools, and thins into a snaking tail. It widens and lengthens with thrust,
flickers, and fades over 200 to 500 ms. Samples are laid from the bells' drawn
positions along a curve through the hull's velocity at both frames and the path
is rounded off, so the ribbon stays on the bells and curls around a turn without
kinks even when frames come slowly; a hard turn shortens it, so a pivot leaves a
thin hook rather than a ring. A spool-up throws a hot puff and sparks out of the
bells.

A hull banks up to 25 degrees into a turn. The near side foreshortens, the key
light slides across the plating from one side to the other, and the soft shadow
on the floor slides toward the wing that dips. The bells' linings heat from amber
to white with thrust and light the plating round them in the pilot's color. The
crew-colored pool under a hull stays faint: the plating, not a halo, is what the
eye reads. Crew-colored beacons on the wingtips, shoulders and tail strobe in
turn. The cargo hold is part of the lit hull, never a flat panel over it: a grid
of crate cells on the deck (four on the Scout's spine, twelve on the Hauler's
deck) that stays crew-tinted steel while empty and lights aft to fore as gold
crates as the hold fills, pulsing while it is full. A shot throws a tongue of
flame off each barrel for about 70 ms, lights the nose plating without washing it
out, and nudges the drawn hull back.
Banking, recoil, engine glow and trails read the ship's heading and motion but
never change them. No automated test guards the bank, recoil or the trails:
check them in the manual browser sanity check at desktop and phone widths on
both renderers.

## HUD and screens

The HUD, title, hangar and menus share the in-world language and its upper-left
light: panels may be filled, shaded and rim-lit. The in-play HUD stays
corner-anchored and quieter than the ships; there is no giant centered score.

- **One set of marks.** The radar and the universe map draw the same solid
  marks, cut out by a dark keyline and lit from the upper left: a pilot is an
  arrow in their color, ore is a cut gem in its mineral's color, danger is a red
  triangle standing on its base, a lit furnace is a campfire in a gold ring, an
  unlit one an amber ring. No line-art glyphs, monospace text or hard-edged fog
  on either.
- **Radar tiers.** Crew, the nearest furnace and threats come first: largest,
  outlined, never overlapped, pinned to the rim beyond range. Then at most six
  gems (three on a phone), the nearest or most valuable deposits, merged where
  they cluster. Everything else is one faint haze. North and the range sit on
  tabs cast into the bezel, never on the plot or loose beside it.
- **World words.** Every name and figure on the playfield goes through one
  layout that hands out places by rank, so text never prints over text or over a
  ship. A word with no free place waits.
- **A partner has one mark.** A crew ship in sight wears its ring and name; one
  past the edge or under a panel wears an edge marker instead, never both. Rings
  stop at a panel's glass.
- **Page controls are slabs.** Everything the page draws over the playfield wears
  `hud-slab` (navy glass, two cut corners, pale upper-left bevel, colored rim)
  and its buttons are `hud-key`, both in `src/styles/theme.css`. Prompts stack
  just above the bottom controls, never over the place they are about.
- **Shapes round objects.** Crew marks are round (hull arcs, rescue beacons); a
  mining target wears four square corners in its mineral's color.
- **Damage in proportion.** The ring, figure, crescent and panel flash grow with
  the share of the hull lost. The screen-edge flash is a thin blink on the side
  the blow came from, gone within a fifth of a second. The one plate that may
  take the top centre is the hull call-out, and only for a heavy blow or a
  critical hull. Nothing green sits inside a red alarm.
- **One beat per payout.** Points, build order and fanfare change on the frame
  the figure lands. A changed item is swept by a slanted band of light and its
  icon swells; flat colored boxes never highlight anything.

No automated test guards these rules: check them in the manual browser sanity
check with three pilots, at desktop and phone widths.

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
  control. Play's live world fades in beneath the stage during the sweep, drawn
  on the stage camera's floor projection, so no frame of the launch is empty.
- **Models.** The same hulls, mounts and modules as play, so the hero model is
  visibly the ship you fly, with the pilot's own refit on it. A stage model may
  have full height and extra facets; in play the same ship keeps the 30% relief
  cap. Each module has its own silhouette and must read as itself in a card, on
  the exploded ship and in flight.
- **Title hulls.** The title and its ship cards raise play's own mesh to full
  height. Up close a bare facet reads as cut paper, so its large facets are cut
  into beveled plates with dark seams, bare-metal plates, louvred vents and two
  gold livery bands (`stagePlating.ts`), over a belly drawn in to a keel; the
  outline and the facets' own planes never move. The live Canvas 2D stage draws
  the same forms uncut and without livery, since it shades every facet on the
  main thread each frame.
- **Hangar models.** The hangar's ships, modules and items come from a denser
  faceted source (`src/rendering/hangar/hero/`) with three scales of detail: the
  silhouette, then panels and hardware, then rivets, seams and stencils.
- **Exploded view.** Modules leave along their mount axes in 3D. A swap flies the
  old module off and the new one in while the rest stay out; only seating the
  modules closes the ship.
- **Title stage.** The model sits on a measured grid with fore and port axis
  labels, in GeoRoids' colors, over the contour floor or the dark backdrop; the
  labels are lines on the deck that turn with the model.
- **Hangar stage.** The model stands on a lit pedestal whose deck is the same
  kind of measured grid, with distances, inside a furnished repair bay: blast
  door, gantries, crates, amber work lamps. The bay falls into haze behind the
  model, so the model stays the brightest and sharpest thing in the frame.
  Callouts sit clear of the model and point to their module with a leader.
- **Light.** The same key direction, fill and rim as play, with emissive trims in
  the identity colors. The title's close camera adds two terms of its own
  (`stageSurface.ts`), the bay's strip lamps mirrored in glossy hulls and an
  underside shade, and its pads' polished decks mirror the ship above them; all
  three fade out as the launch reaches play's light. The hangar's models add
  named finishes (paint, bare metal, copper, glass, foil and so on), a cast
  shadow, a contact shadow and a fixed strip-light reflection, all worked out
  from their geometry. Engine glow stays low enough to see into the nozzle, and a
  seat flash stays at its own mount. Still no depth-of-field blur, photoreal
  textures or physically based material sets.

## Renderers

- **One shading model.** The lighting terms above are pure TypeScript functions
  and constants. The GLSL is string-built from those constants, and the Canvas
  2D twin calls the same functions, so both backends agree on every color.
- **WebGL2 world renderer.** Hand-written raw WebGL2, with no three.js or
  engine. Instanced, vertex-pulled, flat-shaded meshes; instanced particles in
  preallocated rings with closed-form motion; contour lines as SDF capsules from
  the existing terrain patches; a drop-shadow pass; and the post pass. At most
  14 draw calls per frame, plus four small ones per hero hull (its shadow, its
  light for the bloom, its tile and its quad).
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
  the same matrix into its own software depth buffer (`HeroRaster`) and shades
  each pixel with the same functions, at a resolution it lowers to keep moving.
  It leaves out only the deck's mirror image of the model. The inventory and
  module cards are always drawn by the twin, one per frame.
- **HUD layer.** HUD and text live on a separate transparent 2D canvas or in
  Svelte DOM above the GL canvas. Never call `readPixels`, and never
  `drawImage` the GL canvas into a 2D canvas.
- **Resolution.** Phones render at DPR `min(dpr, 2)` with a frame-time governor
  that steps render scale 1.5, 1.25, 1.0, and no MSAA. Desktop uses MSAA only
  when the effective DPR is below 1.5.
- **Hero hulls.** The crew's ships never take the governed scale. Each (up to
  eight, your own first) is lit with 4x MSAA into its own tile at up to three
  times the canvas's pixels, tone-mapped there so bright edges resolve smoothly,
  and laid over the finished world as one filtered quad, your own hull last. The
  first time a model flies, its surface maps are baked once on the GPU from
  straight above: how much open sky each point sees, where edges wear, its
  height, and how the bells and guns light it. A painted map adds plating, panel
  lines, rivets, stencils, hazard bars and soot (`shipDetail.ts`). The hull is
  then lit per pixel by the same key light and materials as everything else,
  with the shade its own parts cast, reflections on steel and glass, and a soft
  floor shadow read from its own silhouette. No outline is drawn round a hull;
  its only edge treatment is the thin crew-colored rim on the lit side. Barrels,
  bells and canopies are shaded smoothly so their highlight slides as the hull
  turns; plates stay flat. The Canvas 2D twin draws the same models and
  materials per facet, without the surface maps.
- **Refits in flight.** A ship is always one mesh. The first time a refit flies,
  its frame, drive, gun and scanner or tow rig are composed into one model with
  the hull (`shipFits.ts`) and baked like any other, so it costs a frame no more
  than a stock hull. Sixteen refits are kept, the longest unflown given up first.
  Modules are cut from the hull's own plates, tubes, collars and enamel, read by
  their plan shape at flight zoom, and stay inside the stock ship's reach at
  every bank, so one scale draws every fit. The exhaust, the muzzle fire and
  their light and soot on the plating follow the fitted bells and guns
  (`shipMounts.ts`).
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
