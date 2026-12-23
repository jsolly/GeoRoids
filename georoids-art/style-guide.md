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
- **Rocks.** Vertex offsets are normalized so the largest is 1.0 and the
  smallest is at least 0.85, so the faceted rock lies between `0.85 × size`
  and `size`. Lasers and tools stop at the `size` circle, the same circle a ram
  uses. Today offsets reach about 1.32 and lasers and tools trace the offset
  polygon; the change that normalizes the offsets also moves those paths to the
  circle.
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
  the edge the key light strikes, and its far side falls dark.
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

Each mineral also has its own surface, relief and silhouette, so it reads at a
glance in a busy frame without a fresh rock leaving the 0.85–1.0 outline band.
Outline corners sit at seeded, uneven angles, and each rock carries seeded
lumps and a stretch along a seeded axis before it is fitted back into the band,
so no two rocks share a die-like or gem-token outline. No rock carries an
outline stroke on its faces; what changes across a face is drawn per pixel,
from smooth noise rather than pixel-sized speckle, and the silhouette's outer
edge is anti-aliased:

- **Ice** is glassy and translucent: a deep blue-cyan body that leans blue
  (never the local pilot's teal), lit from its heart, lifting toward white at
  the silhouette, a sharp pinpoint glint and fine frosted fractures in pale
  cyan inside. Its outline is smooth and gently stretched.
- **Metal** is a gold nugget: broad polished plates with a soft brushed sheen
  and one hard glint, gold seams between some plates and a fine amber
  crackle. Its outline is round and solid.
- **Rubble** is rough and matte: a coarse grain, a lumpy, chunky outline with
  many corners and a dense network of orange cracks between the chunks.
- **Crystal** is a cut violet gem: few, long sides, a tall ridged point, bright
  violet veins and crackle glowing through a dark body, a breathing emissive
  heart and a violet glow round it.
- **Plain rock** is slate, matte, with dark creases.

Creases fall on a seeded share of inner facet edges, never all of them, so a
rock reads as chunks and plates rather than a mesh; the fine crackle shows only
once a rock is big enough on screen to carry it. Every silhouette carries a
crisp rim in its mineral's color that fades inward over a few pixels, full on
the side away from the key light and never fainter than about a third on the
lit side. Rocks are domed, so the key light rakes across them from upper left
to lower right, and each sits on a soft contact shadow under its foot as well
as its cast shadow. Bigger rocks rise higher off the floor and big plain rocks
cut twice as many facets, so size reads as mass.

A laser chip reports the point on the rim it struck, so a white-hot spot with a
soft bloom burns there on the first frame that draws it, holds about a third of
its life and fades within 90 ms; the facets facing the blow glow with it, a
burst of light blooms on the floor round the rock, sparks and two small chips of
the rock's mineral fly from that point, and the rock is punched about 5%
smaller, knocked a few pixels along the blow, pressed flatter along it and
rocked about its spin, settling within about 150 ms. A knock from another rock
does the same, lighter, with sparks, a flash and a puff of dust in the mineral's
color at the contact. Damage spreads glowing fissures in the mineral's color
outward from where the rock was first struck, across its seeded vein and crackle
networks (cells scattered on a jittered spiral, so the cracks never radiate as
spokes from the centre), dims the surface toward its burning cracks, chips
outline corners inward so the silhouette breaks up, sheds flakes and embers; a
failing rock trails vapour. The silhouette only ever pulls inward, and glows are
light on the floor that never reach solid, so the drawn extent stays inside the
hit size.

A shot-apart rock holds at most 50 ms (the hit-stop), still shaded, with its
fissures blazing and white heat added as a tint; when frames run slower than
about 30 ms there is no hold. Then it shatters: a brief additive spark no wider
than the rock, a glow in its mineral, 15–30 faceted shards of mixed sizes (a
few chunks, many splinters) in its own mineral, thrown from points across the
body with its velocity and spin plus a kick that is faster for smaller pieces,
tumbling and fading over 0.4–1.2 s, a dense spark burst, embers and a tinted
dust cloud that linger 0.6–1.3 s, and a faint shockwave ring. Every part of the burst
starts already in flight, so even the first frame that draws it, at any frame
rate, shows scattered shards rather than a white blob. Rocks the server splits
off are born hot and cool to their mineral. What the break leaves behind, its
shard and its points, keeps and glows in the rock's mineral color. Its sound
carries a bright glass or metal shatter well above any chip.
`src/rendering/scene/rockMinerals.ts` owns the tables.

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
  shadow. Line widths are screen sized, so they stay crisp at every zoom.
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
  control. A ring of light then opens from the ship onto
  play's live world, drawn on the stage camera's floor projection, so the two
  worlds never overlap and no frame of the launch is empty.
- **Models.** The same hulls, mounts and modules as play, so the hero model is
  visibly the ship you fly, with the pilot's own refit on it. A stage model may
  have full height and extra facets; in play the same ship keeps the 30% relief
  cap. Each module has its own silhouette and must read as itself in a card, on
  the exploded ship and in flight.
- **Title hulls.** The title and its ship cards draw the hangar's own hero models
  with the pilot's refit on them, so the ship on the pad, in the hangar and in
  the card is one ship. Both renderers shade every pixel of it.
- **Hangar models.** The hangar's ships, modules and items come from a denser
  faceted source (`src/rendering/hangar/hero/`) with three scales of detail: the
  silhouette, then panels and hardware, then rivets, seams and stencils. Large
  plates also carry access hatches and louvred vents let into the paint
  (`heroLight.ts`), clear of every hard edge, so no panel reads as bare plastic.
  Hard edges are rounded and round parts have twice play's sides. Inventory items
  are small hardware seen close: their shells are separate curved plates with real
  grooves (`Solid.shell`), never the hulls' printed plating.
- **Exploded view.** Modules leave along their mount axes in 3D. A swap flies the
  old module off and the new one in while the rest stay out; only seating the
  modules closes the ship. The turntable opens on a view where no module covers
  another, and a chosen module is framed by its own outline.
- **Held up to compare.** A module card under the pointer shows its part on the
  mount in place of the fitted one: half its own surface, half teal outline, so a
  candidate never passes for what is fitted.
- **Engines as the payoff.** With the modules off their mounts the engine throats
  go cold. When the last module seats they light, flare aft and settle to an
  idle, so a refit ends on the ship waking up.
- **Opening shot.** The bay doors part on the first finished picture, and the
  camera pushes in while the turntable brings the ship round to its three-quarter
  view; every new subject gets a shorter push. Reduced motion skips all of it and
  the flare.
- **A bay at work.** Behind the ship a service drone makes its rounds, a welder
  works in bursts, floor vents breathe steam, and one warm lamp swings so its
  light travels over the hull. All of it stays dimmer than the ship, and none of
  it runs with reduced motion.
- **Title stage.** The model sits on a measured grid with fore and port axis
  labels, in GeoRoids' colors, over the contour floor or the dark backdrop; the
  labels are lines on the deck that turn with the model.
- **Hangar stage.** The model stands on a lit pedestal whose deck is the same
  kind of measured grid, with distances, inside a furnished repair bay: blast
  door with the bay's number over it, gantries, crates, amber work lamps. The bay falls into haze behind the
  model, so the model stays the brightest and sharpest thing in the frame.
  The deck names its axes only under a whole ship; opening the refit puts the
  names out, so no lettering is left half hidden behind a module.
  The pedestal is a dark plinth with one thin steel edge. Its axes are named
  beside their lines in the HUD's lettering (`stencil.ts`), never across them.
  Each callout stands against its own part, on the side that covers least of the
  ship, with a leader too short to cross anything else.
- **Title composition.** One ship is the subject: it fills the hero window, and
  the partner's ship waits behind it, under half its size and in shadow until
  pilots are flying; then its pad lights and it wakes. The foundry on the
  horizon, behind the hero's tail, is the landmark and the only warm light.
  Rocks hang well behind the pads, never between them and the eye. Idle exhaust
  is a glow inside the bells. The menu floats over the stage with no panel
  behind it, and **Enter Universe** is in view, unscrolled, at every size.
- **Title sky.** The stage paints its own sky in both renderers
  (`stageSky.ts`): nebula in the identity colors with dark dust lanes, thickest
  over the horizon, and one great moon, lit from the upper left, whose night
  side burns with contour lines. It stays darker than the hero's lit planes.
- **Launch.** One shot: the bay dims while the engines charge, ignition flashes
  behind the hull and never over it, and the pad holds the ship for half a
  second while the engines swell, lighting the pad, the hull and the partner's
  ship through smoke and sparks. The ship then passes the camera once, and the
  camera falls in close behind it, the ship filling the middle of the shot,
  through rocks, dust and nebula in cool colors onto play's own view. The
  partner's ship flies on the pilot's wing, on phones too, and never crosses
  the hero; it peels away and the speed lines are gone before play's world
  appears. The HUD waits for the landing.
- **Light.** The same key direction, fill and rim as play, with emissive trims
  in the identity colors. The title lights its ship with the hangar's own pass
  (`heroPass.ts`) in a darker mood: one key from the upper left, the shadow
  side near a quarter of its brightness, the foundry's orange along the tail,
  engines and wing edges, and the pad ring's teal under the belly. The fire's
  light runs level with the floor: it rakes edges and flanks and never bleaches
  the tops, which belong to the key. In greyscale
  the hull reads as clear light, middle and dark masses. That mood fades to
  play's light as the launch lands. Hulls are used machines: paint in two or
  three values with rough patches, dirt and shadow in every seam, bare metal at
  leading edges and corners, soot behind the bells, lamps and pilots in the
  cockpit, and red and green navigation lights. The hangar's models add named
  finishes (paint, bare metal, copper, glass, foil and so on), a cast shadow, a
  contact shadow and a fixed strip-light reflection, all worked out from their
  geometry. Engine glow stays low enough to see into the nozzle, and a seat
  flash stays at its own mount. Still no depth-of-field blur, photoreal textures
  or physically based material sets.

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
