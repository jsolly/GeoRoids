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
- Flight shows about 720 world units across the short side of a desktop window. A
  larger window draws the same stretch bigger, up to 1.4 times (`flightZoom`), so
  a Scout fills about a tenth of the short side; phones and small windows stay at
  one pixel per unit.
- Objects have shallow relief: a model's height is at most 30% of its radius.
  Height feeds shading, shadows and draw order only; it never changes where an
  object is. The one exception is the Hauler's two tail fins, which stand to 45%:
  edge-on lines while she is level, they lean over and show their pale flanks when
  she rolls.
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
  floor. A crew hull is lit harder ([Crew hulls](#crew-hulls)). A rock's rim is on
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
| Teammates | `#7DD3FC`, then `#F9A8D4`, `#BEF264`, `#A5B4FC` | A partner's hull paint under its white markings, engine light, trail, shots and every HUD mark: the first partner sky blue, later ones pink, lime and periwinkle, one color per pilot for the session |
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
while a wave of heat runs through its facets from the pit, which glows until the
next shot. Every hit, knock and break throws a short light in the mineral's
color onto the rocks, hulls and floor around it. A knock from another rock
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
big ones, crumbling to grit; no piece ever turns see-through. Billows of fire
well up between the shards and are gone within about half a second, then embers
and a cloud of its mineral's dust or frost, lit and shaded in billows, linger
for one to two seconds. Every part of the burst starts already in flight, so
even the first frame that draws it, at any frame rate, shows scattered shards
rather than a white blob. A rock under 32 units bursts as if it were that large,
so a small one-shot rock still throws pieces you can see. Rocks the server
splits off are born hot and cool to their mineral. What the break leaves behind,
its shard and its points, is a glowing splinter cut and lit like the rock. Its
sound carries a bright glass or metal shatter well above any chip, then up to a
second of that mineral's pieces settling: ice tinkles, metal rings, rubble
scatters.
`src/rendering/scene/rockForms.ts` owns the cuts and
`src/rendering/scene/rockMinerals.ts` the materials.

## Kept forms

- **Contour floor.** A lit stage under the action: crisp, thin, smooth lines
  (true curves of one splined surface: no corner, chord or kink shows even at
  3x) with a faint
  glowless hairline halfway between each pair of levels (drawn, never caught),
  finer ones still where the levels lie far apart, so open ground never empties,
  and every fifth (index) line half again as heavy. The lines sit about two
  value steps under the actors: away from any light they show about 30% of
  their lit ink. Beneath them the floor is lit rock, shaded per pixel from the
  same surface, so a ledge starts exactly on its line: terraces cut at the contour levels, like a layered
  topographic model, tinted by height (indigo basins, navy flanks, a lifted
  teal grey on ridges) and lit by the key light that casts the objects' drop
  shadows. A step facing away from the light shadows the terrace below it, a
  step facing the light catches a thin lip of light, broad slopes facing the
  key warm a little while their far sides take a cool fill, hollows sit in
  soft occlusion, and violet-blue haze pools in the basins under a vignette.
  Rock grain catches the key and every floor light, rough on the steep faces,
  worn smooth on ridges and dusted over on flat ground; strata band the steep
  faces, and long worn swells, whole terraces wide, give the flattest basin a
  form of its own. No line is ever drawn that is not a contour. No large area
  falls to flat black: basins stay a readable indigo.
  Line ink on a slope facing the key reads brighter than on its shadowed
  side. Every ship, rock and hearth is a floor light: it lifts the lines
  within its reach (about 300 px round the local ship on desktop, half that
  on a phone) toward full in its own color (teal, sky blue, the mineral
  colors, gold), pools a ground glow that rakes across the relief (slopes
  facing the light catch it, their backs stay dark), and sits in a contact
  shadow. Line widths are screen sized, so they stay crisp at every zoom.
  Lines brighten under a ship within one frame on contour lock: the ridden
  line turns the pilot's color at full brightness, sparks fly both ways
  along the rail, two pulses of light race out along it and light the ledges
  they pass, and the camera eases out a little. Never a disc or a color of
  its own: the rail itself is the effect. As the ride goes on the rail ahead
  burns brighter and further, hard bends grind sparks and dust off the
  terrace lip, and it fades over a quarter second on release behind a soft
  ring; the
  hot spot under the hull stays low so the hull's silhouette and rim read on
  top of the rail. Streamlines are two to seven light ribbons a side, more with speed and as the ride charges, bent along
  the path flown: hot and narrow at the hull, fullest a moment later, then
  tapering and fading in a little over half a second; faster flight lays
  longer, brighter ribbons, and they briefly light the contours they pass.
  They burn in a light of their own, ice white at the wing cooling to the
  violet of contour speed with a trace of the callsign color, and the exhaust
  dims while a rail is held, so rail (teal), streamlines (violet) and plume
  never blur into one.
  **The terrain answers ships at screen scale** (`floorSurge.ts`). Every moving
  hull, crew included, pushes a bow wave through the ground in its callsign
  color that opens behind it and lingers about half a second: hardly there at a
  crawl, plain at cruise, broad and bright on a rail. A hull flying free plucks
  every contour it crosses: a packet of light in its callsign color runs off
  along that one line both ways, white at the head, and dies in under a second.
  Lines crossed close together ring softer, so tight terrain shimmers and never
  strobes. A lock sends a swell down
  the whole rail both ways, wide enough to bend the relief and light the three
  to five lines beside it. The ride then charges for almost two seconds: the
  glow round the rail widens and runs further ahead in pulses that flow away
  from the ship, a white-hot comet at the head of each, and extra streamlines
  fan out. Contours bow away from a swell and spring back as it passes. Every
  blow rings the ground once: a chip a small ripple in the rock's mineral
  color, a break a broad one, a lost hull the widest. The swell is light and
  slope on the ground, never a disc over it, brief and local, and stays under
  every body; reduced motion keeps only the ridden rail's steady glow. A rail lost
  (it ran out, or a blow threw the hull off) flares amber, stutters and
  sparks; one let go only fades.
  Star dust lies deep under the floor and drifts at about 0.86 of the
  camera's motion, and sparse motes adrift over it stream by at 1.2; both
  stretch along the motion with speed, so fast and slow flight read differently.
- **Vector structures.** Town Square spokes and docking arms, orange conduits,
  the furnace intake ring, tow cables, scan rings, surge rings and the fiery
  boundary wall stay line-drawn with glow. They may gain an emissive core and
  bloom.
- **Remains.** Wrecks and nest ruins stay unfilled broken ribs: a ghost of what
  died, drawn in line with no lit hull, so they never read as a live body.
  In a headlight beam a wreck lays one short, soft shadow on the floor, under
  every rock and ship; it never cuts the light with a hard edge.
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
the bell round a core with standing shock diamonds that burns down from near
white through gold to orange, in an orange sheath that cools to the pilot's
color within two hull radii at any speed, so the flame never outshines or
outgrows its hull. It necks down, then spreads into
a soft tail that weaves on two beats and sways wider the longer it runs, so even
a fast straight run never leaves a ruled line. Contour speed tints it a fifth of
the way to violet, never enough to hide whose it is. It widens and lengthens with thrust, flickers,
throws a few embers wide (more in a hard turn), and fades over 200 to 500 ms.
Nothing glows at a bend: the bells' halos live for one frame. Samples are laid from the bells' drawn
positions along a curve through the hull's velocity at both frames and the path
is rounded off, so the ribbon stays on the bells and curls around a turn without
kinks even when frames come slowly; a hard turn shortens it, so a pivot leaves a
thin hook rather than a ring. A spool-up throws a small puff of the crew's flame
and sparks out of the bells.

A hull banks up to 25 degrees into a turn. The near side foreshortens, the key
light slides across the plating from one side to the other, and the soft shadow
on the floor slides toward the wing that dips. The bells' linings heat from amber
to white with thrust. The crew-colored pool under a hull stays faint: the
plating, not a halo, is what the eye reads. Crew-colored beacons on the wingtips, shoulders and tail strobe in
turn. The cargo hold is part of the lit hull, never a flat panel over it: a grid
of crate cells on the deck (four on the Scout's spine, twelve on the Hauler's
deck) that stays crew-tinted steel while empty and lights aft to fore as gold
crates as the hold fills, pulsing while it is full. A shot throws a tongue of
flame off each barrel for about 70 ms, lights the nose plating and the floor
under it, and nudges the drawn hull back.

### Crew hulls

A crew hull is the brightest, highest-contrast thing in the frame: in greyscale
the eye must land on it before any ring, name or trail. Its numbers live in
`src/rendering/scene/shipLight.ts`, which both renderers read.

- **Value.** The key is over three times a rock's and the sky light under half,
  and the hull's broad form (its blurred height) turns its flat decks, so each
  pod and barrel has a lit side and a side near black. Only canopies, winch
  steel and ceramic noses carry a tight highlight.
- **Rim.** Furnace amber (`1, 0.55, 0.22`) glows inward from the outline on the
  side away from the key, against the teal floor; a fainter one in the crew color
  runs along the side the key strikes. Each is a soft ramp at least 2.5 canvas
  pixels wide, so it never breaks into dots on a small hull.
- **Fire.** The bells spill orange light onto nozzles and inner pods, which dies
  to almost nothing when the ship coasts.
- **Roll.** The lights turn 1.7 times as far as the hull, the side that rises
  brightens by up to half and the side that drops falls to a quarter, and the
  Hauler's tall fins lean across her pods, so a bank reads on her flat yoke too.
- **Paint.** Lit enamel levels off with its three channels scaled together, so the
  hard key never bleaches a pilot's color to white; only highlights go white.
- **Pilot.** The whole hull is painted in the pilot's callsign color, never two
  pilots' colors at once: bright enamel on wings and nacelles (Scout) or towers
  and shoulders (Hauler), a deeper clear coat on the rest, broken by steel and
  ceramic. A crew reads with every label hidden.
- **Livery.** Broad white blocks over that color, the same on every ship of a kit:
  a panel across each wing, a band round each nacelle and nose and a stripe down
  the spine (Scout); a block round each tower with the hull number cut through it
  and a stripe across the deck (Hauler). They are big enough
  to read at flight zoom and never outweigh the pilot's color.
- **Labels.** A sound ship (90% hull or more) wears no ring, and a hit's ring is
  as loud as the blow: a graze shows its figure and a faint thin ring, never a
  hull arc. A partner's name sits under their hull and moves above it, or fades,
  rather than cover yours. The heading chevron stays at half strength.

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
- **One danger mark.** What is about to hit the pilot is the danger red
  (`#F43F5E`) and a triangle standing on its base, in the world, at the screen
  edge and on the radar alike; nothing else pairs the two. A crash is called
  before it lands: at least a second of red line from the body to where the hull
  meets it, the seconds left, the screen edge warming on that side, one plate at
  the top and a tone that climbs. The warning is the loudest thing the HUD
  says, so it is louder than the hit's own report, and it goes the moment the
  course clears. Only a blow that costs a real share of the hull is called in
  full; a lighter knock gets the line and triangle alone.
- **Meteors are bodies.** A meteor is a solid, lit, burning rock drawn at its hit
  size with a tapering tail behind its flight, never a ring or an outline.
- **Radar tiers.** Crew, the nearest furnace and threats come first: largest,
  outlined, never overlapped, pinned to the rim beyond range. Then at most six
  gems (three on a phone), the nearest or most valuable deposits, merged where
  they cluster. Every other rock is a faint disc scaled to its size over a soft haze, so a
  busy field looks busy; one on course for the hull turns red. North and the range sit on
  tabs cast into the bezel, never on the plot or loose beside it.
- **World words.** Every name and figure on the playfield goes through one
  layout that hands out places by rank, so text never prints over text or over a
  ship. A word with no free place waits. A place's name keeps to one side of it
  and moves only when that side stays blocked.
- **A partner has one mark.** A crew ship in sight wears its ring and name; one
  past the edge or under a panel wears an edge marker instead, never both, and
  the panel's glass clears over it. The build order can wait, so it stands aside
  altogether and the ship under it keeps its ring and name. A partner's hull arc shows only while they are
  hurt; the pilot's own is always there.
- **Page controls are slabs.** Everything the page draws over the playfield wears
  `hud-slab` (navy glass, two cut corners, pale upper-left bevel, colored rim)
  and its buttons are `hud-key`, both in `src/styles/theme.css`. Prompts stack
  just above the bottom controls, never over the place they are about.
- **One lit key for a rescue.** The act of a moment (reviving a crewmate) is one key in its
  mark's color, in the thumb's reach, that fills as the hold runs. It carries a verb and a name,
  never a paragraph of instructions on the playfield.
- **Shapes round objects.** Crew marks are round (hull arcs, rescue beacons); a
  mining target wears four square corners in its mineral's color.
- **Damage in proportion.** The ring, figure, crescent and panel flash grow with
  the share of the hull lost. The heaviest blows freeze the frame and jolt the camera away from
  the hit. A blow is
  reported once: at the ship, and in the pilot panel. The one hull plate that may
  take the top centre is for a critical hull. Nothing green sits inside a red alarm.
- **One beat per payout.** Points, build order and fanfare change on the frame
  the figure lands. A changed item is swept by a slanted band of light and its
  icon swells; its gauge fills from the old level to the new, white over the share
  just won. Richer loads pay out larger, with more stars and a name over the
  figure. Flat colored boxes never highlight anything.
- **Quiet at rest.** What has not changed is not written: a ready tool, a full
  count or a loadout belongs to its button, not to a second line of small text.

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
  control. The two worlds are never on screen together: the ship runs into a bank
  of cloud (`stageVeil.ts`), the stage goes unseen behind it, and the cloud tears
  open along the ship's heading on play's live world, which play draws on the
  stage camera's floor projection.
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
  go cold. As they seat, the turntable brings the tail quarter toward the player,
  and the drive fires a one-second test burn in its own color and shape: amber for
  the Kestrel, a long blue-white jet for the Torch, a short green wash for the Vane
  (`enginePlume.ts`, shared with flight). The burn lights the hull and the deck and
  leaves smoke; the camera stands back for it, then pushes in. The ship holds that
  pose for a moment, and the turntable gathers speed over about a second.
- **Sparks.** No two alike: a few long bright streaks among many short dull ones,
  cooling from white to ember as they fall, bouncing once on the deck. A seat's
  flash is a real light on the hull round its mount.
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
  The bay floor is one dark sealed slab with a few joints and lanes, lit only by
  pools from its lamps; it carries no plates, relief or repeated grates.
  The deck names its axes only under a whole ship; opening the refit puts the
  names out, so no lettering is left half hidden behind a module, and a name that
  a panel would cut fades out as the turntable carries it there.
- **Cockpits.** Behind the glass sits a pilot with a visor, harness and seat, at
  consoles with rows of switches and lit screens (`cabin()` in `heroLight.ts`),
  drawn from one table in both renderers. No loose lights stand in for a cabin.
- **Pedestal and names.** The pedestal is a dark plinth with one thin steel edge. Its axes are named
  beside their lines in the HUD's lettering (`stencil.ts`), never across them.
  Each callout stands against its own part, on the side that covers least of the
  ship, with a leader too short to cross anything else. The module in hand is named
  over the stage instead, so nothing is written across it. An open slot's cards
  replace the figures in the side column; no panel stands under the module.
  Teal marks what the ship carries and violet what is on offer, everywhere.
- **Title composition.** One ship is the subject: it fills the hero window, and
  the partner's ship waits behind it and to one side, under half its size and in
  shadow until pilots are flying; then its pad lights and it wakes. The foundry
  behind the hero's tail is the landmark and the only warm light; on a phone,
  whose shot is too tall for the horizon, a small one stands past the partner's pad
  so its fire is in frame. Rocks hang well behind the pads, clear of the menu's
  column, cut and veined as play's rocks are, and the air dims the far ones. When
  the ships change places they pass on the hero's side of that column. Idle exhaust is a glow inside the bells. The menu floats
  over the stage with no panel behind it, and **Enter Universe** is in view,
  unscrolled, at every size. Nothing lies over the hero or the furnace; on an
  upright phone only the partner's tag and a small turn sign sit in the shot.
- **Title at rest.** The pads are at work while the pilot chooses (`IDLE` in
  `stageScene.ts`): steam vents, a welder's arc lights the hull and drops sparks
  on the deck, and a freighter passes far off. Every eight seconds or so something
  larger moves the whole shot: in turn, the foundry's melt flares and washes the
  hull and the floor in its light, and the partner's ship lifts off its pad, hangs
  on its jets and sets down.
- **Title sky.** The stage paints its own sky in both renderers
  (`stageSky.ts`): nebula in the identity colors with dark dust lanes, thickest
  over the horizon, and one great moon, lit from the upper left, whose night
  side burns with contour lines. It stays darker than the hero's lit planes.
- **Launch.** One shot, never cut: the ship lifts, folds its legs and swings its
  engines to the lens, low behind one shoulder, while the stage dims and the
  bells redden. The dark before the hit is a third of a second, with the hull's
  edges still readable. The bells are the picture when they light. The ignition
  burns in layers: a core past white in each bell, a gold and orange fireball,
  and teal only once the thrust clears. It lights the whole hull, the pad and
  the partner's ship, and throws the hull's hard shadow across the pad. The hit
  kicks the lens and drives a ring of light and a ring of dust out over the deck.
  Exhausts are tapered, flickering plumes with shock diamonds, in true
  perspective past the lens; sparks of several sizes and speeds bounce off the
  deck and cool from white to red; smoke rolls out along the pad, lit by the
  fire, and hot gas stands in front of its own smoke. The hit glows round the
  bells for a few frames, but no full-screen flash or tint ever stands in for
  that light, and every gradient is dithered. The ship strains against the pad,
  then shoots away; the camera turns after it and falls in close behind, the ship
  in the middle of the shot, through rocks, dust and nebula in cool colors, into
  a bank of cloud with lit, torn edges whose nearest rags whip over the hull, and
  onto play's own view. The partner's ship flies on the pilot's wing, on phones
  too, and never crosses the hero; it peels away as play's world comes up. Town
  Square's fire rises ahead of the ship as it nears, and the ship stops over its
  spot on a retro burst, and in the flash of its last kick play's own hull takes
  over in one cut: the hull keeps its paint to the end, and the two are never
  drawn over each other. Touchdown is play's: a ring of light and swell runs out
  through the contours, dust rolls off the floor, the hearths near it flare and
  ring back, and the view gives once and settles (`touchDown` in
  `sceneBuilder.ts`). The landing is the pilot's alone for a beat; then the HUD
  slides in from the edges one panel at a time, the marks over the field last
  (`hudArrival.ts`). Callouts sit clear of the model and point to their module
  with a leader.
- **Light.** The same key direction, fill and rim as play, with emissive trims
  in the identity colors. The title lights its ship with the hangar's own pass
  (`heroPass.ts`) in a darker mood: one hard warm key from the foundry's side, behind the tail,
  that rakes the hull and sweeps it slowly at rest (`KEY` in `stageScene.ts`, one bearing
  a ship so its broad flank falls into shade); about
  a third of the hull in real shadow, which a cool skylight keeps off black, where the cockpit, the engine throats and the
  running lights do the glowing; one thin cold edge from the moon down the far
  side; and the pad ring's teal under the belly. The partner's ship stands under a
  sky-blue lamp with its cockpit lit, and both come up while other pilots fly. The fire's
  light runs level with the floor: it rakes edges and flanks and never bleaches
  the tops, which belong to the key. In greyscale
  the hull reads as clear light, middle and dark masses. That mood fades to
  play's light as the launch lands. Hulls are used machines: paint in two or
  three values with rough patches, dirt and shadow in every seam, bare metal at
  leading edges and corners, soot behind the bells, lamps and pilots in the
  cockpit, and red and green navigation lights. The hangar's models add named
  finishes (paint, bare metal, copper, glass, foil and so on), a cast shadow, a
  contact shadow and a fixed strip-light reflection, all worked out from their
  geometry. Each finish has one value and one roughness and never fades into
  another across a panel: wear is hard-edged chips through primer to steel, ragged
  seam dirt and streaks, in runs with sound paint between them. A highlight narrower
  than a pixel is spread, never sparkled, so tubes, ribs and wing edges are unbroken
  lines (`spreadBy`). Engine glow stays low enough to see into the nozzle, and a seat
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
  height, and how the bells and guns light it. A painted map adds white livery, plating,
  panel lines, rivets, stencils, hazard bars and soot (`shipDetail.ts`). The hull is
  then lit per pixel by the same key light and materials as everything else,
  with the shade its own parts cast, reflections on steel and glass, and a soft
  floor shadow read from its own silhouette. No outline is drawn round a hull;
  its only edge treatment is its two thin rims ([Crew hulls](#crew-hulls)). Barrels,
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
