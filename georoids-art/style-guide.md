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
- Flight shows about 550 world units across the short side of a desktop window. A
  larger window draws the same stretch bigger, up to 1.85 times (`flightZoom`), so
  a Scout fills about a seventh of the short side; phones and small windows stay at
  one pixel per unit. Above that size the view also comes a tenth nearer to a slow ship and is back at
  flight scale by half of cruise speed (`slowZoomIn`); hit sizes never change with it.
- Objects have shallow relief: a model's height is at most 30% of its radius.
  Height feeds shading, shadows and draw order only; it never changes where an
  object is. The one exception is a crew hull, whose canopy, pods and booms stand to 45%: that is
  what a roll has to show.
- A ship may bank about its forward axis by up to 25 degrees to show a turn. Its
  hull lighting follows the bank. Nothing else rotates out of the plane. The
  bank is drawn only: it never changes where the hull is or how it steers.

## One shape per body

Drawn bounds match hit sizes. Each body has exactly one hit shape, a circle,
and every collision path uses that same circle: ship and rock rams, rock on
rock, towed impacts, lasers, tools, pickups and the broad phase. Drawing uses
it too.

| Body                 | Hit radius                         |
| -------------------- | ---------------------------------- |
| Scout, Hauler        | `hullRadiusForKit(kitId)` (38, 48) |
| Rock                 | `asteroid.size`                    |
| Shot                 | `LASER.HIT_RADIUS` (4)             |
| EO satellite, pickup | `pickup.radius`                    |
| Spider               | `spiderHitRadius(id)`              |
| Belt crawler         | `BELT_CRAWLER.HIT_RADIUS` (12)     |
| Roly-poly            | `ROLY_POLY.radius` (16)            |

- **Solid extent.** A body's farthest solid point, rim included, lies between
  0.95 and 1.0 times its hit radius. Glow, bloom, shadows, trails, particles
  and thin line parts (legs, cables) may extend beyond it; solid geometry may
  not.
- **Rocks.** A rock is solid and rolls, and its farthest point is exactly `size`
  at some turn. At every turn a fresh rock's drawn outline aims for `0.7 × size`
  or more in every direction (`0.62` for crystal), except in a cleft too narrow to shoot into and
  between two points of a crystal, and never passes `size`. Bolts and tools stop
  at the `size` circle, the same circle a ram uses. Only damage cuts deeper, and
  only inward. A mirror rock is the one exception: its flat faces throw bolts
  back, so bolts and tools meet the very polygon it is drawn as, and it turns
  flat instead of rolling.
- **Ships.** Lit hulls are scaled by their baked reach (`reach` in
  `src/rendering/scene/shipBake.ts`) at the bank they hold, so the farthest hull point
  sits at the hit radius whether a ship is level or rolled right over.
- **Shots.** The white head of a bolt is the hit radius; its tail and glow are light.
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
  applies a tonemap shoulder, a light vignette and dither. Bodies escape most of the
  vignette, so a rock flying in from the edge of the screen is seen at once.

## Identity colors

These hexes carry identity and are kept. On a lit object the identity color is
the base color of lit faces; shadowed faces fall toward the ambient, and rims
and emissive parts use the color at full strength. At phone scale a player must
be able to tell owner, teammate and mineral from color alone.

| Role          | Hex                                                              | Use                                                                                                                                                                                                   |
| ------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Void          | `#000011`                                                        | Playfield background                                                                                                                                                                                  |
| Stars         | `#8BA3C7`                                                        | Faint star dust deep under the floor (slight parallax), a few warm                                                                                                                                    |
| Contour ink   | `#29458A` to `#6BA8CC`                                           | Floor lines, steel blue in valleys to pale teal on ridges, dim until a ship, rock or hearth lights them                                                                                               |
| Local pilot   | `#5EEAD4`                                                        | Your hull, engine, trail, shots and contour lock (teal)                                                                                                                                               |
| Teammates     | `#7DD3FC`, then `#F9A8D4`, `#BEF264`, `#A5B4FC`                  | A partner's hull paint under its white markings, engine light, trail, shots and every HUD mark: the first partner sky blue, later ones pink, lime and periwinkle, one color per pilot for the session |
| Ice           | `#A5F3FC`                                                        | Ice rocks, shards and ore marks (cyan)                                                                                                                                                                |
| Metal         | `#FDE68A`                                                        | Metal rocks, shards and ore marks (gold)                                                                                                                                                              |
| Rubble        | `#FDBA74`                                                        | Rubble rocks, shards and ore marks (orange)                                                                                                                                                           |
| Crystal       | `#D8B4FE`                                                        | Crystal rocks, shards and ore marks (violet)                                                                                                                                                          |
| Plain rock    | `#94A3B8`                                                        | A rock with no material                                                                                                                                                                               |
| Shots         | The shooter's callsign color, core `#FFF7E6`                     | Crew lasers, emissive; a ricochet that can hurt a ship turns danger red whoever fired it                                                                                                              |
| Furnace flame | `#FDE68A` over `#E8D5A3`                                         | Golden flame tongues, emissive                                                                                                                                                                        |
| Furnace ring  | `#C4B5FD`                                                        | Intake ring around the hearth                                                                                                                                                                         |
| Conduits      | `#F43F5E` under `#FDE68A`, core `#E8D5A3`                        | Orange fire conduits from a lit furnace to Town Square                                                                                                                                                |
| Town Square   | `#55647A` on `#111C2B`, channels `#FF6B1A`, dock lamps `#1FEBDB` | Docking station: a bowl of dark plates round the hearth, molten channels and docking arms; the same teal lamps mark a dark lot's kerb                                                                 |
| EO satellites | `#C4B5FD`                                                        | The six lilac Earth-observation pickups                                                                                                                                                               |
| Tow cable     | `#E8D5A3`, tip `#FDE68A`                                         | Hauler tow cable and latch                                                                                                                                                                            |
| Roly-poly     | `#82C98F`                                                        | The sage shell of harmless wildlife, matte and never emissive                                                                                                                                         |
| Loot          | `#E8D5A3`                                                        | Shard and salvage pickups                                                                                                                                                                             |
| Surge         | `#7DD3FC`                                                        | Surge rock halo and its released ring                                                                                                                                                                 |
| HUD           | `#E2E8F0`, muted `#64748B`                                       | HUD text and secondary marks                                                                                                                                                                          |
| Danger        | `#F43F5E`                                                        | Damage, warnings and kill flashes only                                                                                                                                                                |
| Health        | `#4ADE80`                                                        | Health bar                                                                                                                                                                                            |
| Title accent  | `#A78BFA`                                                        | Title and menus, never in play                                                                                                                                                                        |

A rock's `material` sets its color. The radar tints every rock's dot by the mineral
it is made of; whether that rock carries ore stays a scan reveal, on the radar (a gem)
and in the survey marks.

Each mineral has its own outlines, relief and shading, so it reads in greyscale at
60 px, before color. A rock is a solid: a few convex blocks run together, finished
all the way round. Each is cut once from its seed in one of its mineral's five
builds, so no two match:

- **Ice** is a chunky berg, nearly round, of a few broad flat faces: alone, two or three frozen
  together, split by a wedge or stepped. Its lit top falls off gradually to a deep blue shadow side
  that still shows its planes, inside a web of white-blue veins from a hair to a thread wide, few of
  them thick; more veins lie deeper and slide against the outer ones as it rolls. Its rim runs all the
  way round, uneven, near white on the key side and over a darker edge, so it stands out on bright
  ground too. Never bubbles, insets or a flat cyan fill.
- **Metal** is a hammered gold nugget: a few heavy squared blocks grown together,
  their corners worn, every face beaten into dents with bright worn ridges between
  them. It has no grain and no planks. It mirrors a sky, so hard glints slip from
  dent to dent as it rolls, and its shade is deep saturated bronze. The dark bands in that sky are
  soft: a narrow one draws a line in every dent, and gold covered in fine lines is wood. The whole nugget has a
  dark side, deepest on a small one: bright all over, it is crumpled foil.
- **Rubble** is boulders fused into a lobed lump: a dark, matte, pitted skin with few seams lit
  while it is whole, a few thick ones branching into threads, never even cells, and a faint cool light under its shadow side. It is
  damage that lights it.
- **Crystal** is a few bold spars: a burst, a sheaf, one great spar with small ones
  round it, a geode's dark cracked shell with points bursting out of it, or blades
  crossed in a star. Gaps show between the points. The
  root they grow from is stone all but black. The spars are dark clear glass: light burns in the
  gaps they part at and a little way up their feet, their middles stay deep violet and their tips go pale, so the
  cluster never looks like folded plastic. One white glint rides the length of a face as it turns through the light.
- **Plain rock** is an evenly broken slate stone.

In solid black at 20 px the four are a rounded block, a stepped cross, a lobed lump and
a spiked cluster, and four crystals side by side have four different outlines.

A rock rolls about an axis that leans far over from the viewer, as far as the
server has turned it, so every pilot sees the same face: facets rise over one edge,
cross the key light, flare and sink behind the other. It never turns in the plane
like a coin, and `ROID.SPIN_MIN` keeps even the heaviest from showing one face for
long.

A rock is one solid mass full of light, never an embossed plate. Its key side
(upper left) carries a wide hot rim and bright planes; light falls across the body
to a deep tint of its mineral, where a little of its own light still shows depth.
Every face of ice and crystal is chipped into smaller facets along the mineral's grain, and those
into smaller ones: a bigger rock shows more of them, not larger ones. Gold and stone wear a carved skin instead
(`rockRelief.ts`): ledges, chips, pits and cracks of three sizes, so there is something to see at 60, 150 and
400 px and no blank patch is wider than an eighth of the rock. Gold is a hammered, torn nugget, never a cut gem, and its
brightest tenth stays under 0.85 luminance, with small sharp glints on its ledges alone. Rubble is charcoal, warm only where the key
catches it, with molten seams set into it between its plates: a hot core, light on the seam's own walls,
wider where seams meet. The dark side of both takes a cool blue bounce from the floor, and at least three
values of facet stay readable in it. A rock under about 25 units
shows none of that: three values, its big faces and a rim. Gold and rubble, cut of many plates and stones, are lit
as eleven broad planes there and up to about 80 units, each in full light, half light or shade: blurred by 3 px in
grey, a nugget still shows all three. Cut finely it is crumpled foil. The seams of ice and crystal emit:
hairlines on most edges, wide hot runs on a few that pool where they meet, bloom
and light the faces beside them. Body highlights stop below white, which is kept
for hits. Rubble burns red-orange, so yellow light always means metal; gold
stays yellow-bronze in its shade, never brown or grey, its thin far rim included: a pale one
reads as the border of a sticker. Every other mineral has a cool rim along the dark side of its outline. No rock carries an outline stroke; a small ice rock is bright all round its
rim, or it would sink into a blue floor. Every edge is anti-aliased, and each
rock casts the shadow of its own outline. A rock is whole at every angle: the face
lists its shader reads (`rockCells.ts`) must hold every face that can show in their
patch of the view for as far as the rock may turn before they are written again, and
anything that reads a neighbouring face fades out inside `SEAM_REACH`. A list that
misses one shows as a square hole that blinks while the rock turns. Bigger rocks rise higher off the floor,
so size reads as mass; a small rock keeps the floor under it dark, so its own glow
never swallows its outline. Chips and shards cast a fainter one, never a black disc.

A bolt lands on the frame it is drawn reaching a rock and is gone on that frame;
the server's report of the hit, a round trip later, adds nothing. A hot
spot flares round the blow for about 60 ms, brightest where it landed and falling off
across the faces in the mineral's own light, never a face cut out in white: every
chip and crack still shows in it, on a failing rock most of all, whose far side it never reaches. The rock is itself again by 100 ms; the contact spot, no larger
on a giant rock than on an ordinary one, burns white-hot. Up to 24 sparks, chips, embers and a puff of dust
spray along the bolt's reflected path with a small ring, more of them and
farther on a bigger or more broken rock. No two sparks are as long, as thick or as bright, and each starts white,
cools to the mineral's color and swerves as it slows. Gold and rubble throw no dust: they spit a lick of fire that
goes to thin smoke. A small rock is thrown back along the blow, springs through its place and settles in two
or three damped swings, tipped over from the struck side and wrenched round. A big one takes the hit: it is shoved 3 to 5%
of its radius along the shot and leans slowly back within 0.25 s, farther the nearer it is to breaking. No rock
is ever squashed. All of it is drawing (`rockPulses.ts`). A wave of
heat runs through its facets from the pit, which glows, smokes and spits embers
until it cools, so mining never goes still between two shots. Every hit, knock and break throws a short light in the mineral's
color onto the rocks, hulls and floor around it, which lifts bright faces more than
dark ones, so a lit rock keeps its dark side. A knock from another rock
flashes at the joint in both minerals' colors and on both struck faces, squeezes
sparks, chips and dust of both out either side of it, each rock's in its own color on its own side, and tips and spins
both by how fast they closed. The flash is a thin flare
along the plane they meet in, never a disc, and both are pressed against that point while it
lasts, so no gap opens between them. A knock at drifting speed or more leaves a scar that glows
for half a second and then stays for four as pale crushed mineral in a dark ring. How much
of it there is follows the lighter rock's mass as well as the speed they met at.

A rock keeps its body to the end: at every health its lit side, its dark side and its rim are the
strongest things in it, at least half of every face is whole, and in greyscale it still shows three planes. Damage
opens **fissures** (`rockRifts.ts`). Two to four of them run out, one after another, from where the rock
was first struck, jagged and tapering, never an even net. Each is a real cut: two walls that go down into
shade and redden, the mineral's hot light clear only at the bottom, broken by crust, a chipped lip, and the floor showing through where it reaches the
outline. The light stays in the depth and only touches the edges. Away from them the skin has thin
hairlines at most, and its seams go out as the light drains into the wounds.

Each mineral wears in its own way beside them: ice frosts white round the wound; gold and rubble split
near-black with a white-hot to orange core, wider at each state, and notch the outline; gold keeps yellow metal either side of the cut, or a dying nugget passes for rubble; crystal goes
dark and snaps its points, and each crack in it is a sheet of light, white along its middle; rubble burns hotter. At about 24%, 48% and 78% a visible chunk leaves the
silhouette and tumbles off in dust; gold loses a whole slab, so half its health shows in its outline. In its last two hits a rock stands open in two to four slabs that
lean apart, beat with light twice a second, tremble by a hundredth of its size, never under reduced
motion, and leak three times the dust. It breaks into those slabs, along those lines. A player should
name the material and its rough health from a still. The silhouette only ever pulls inward, so the drawn
extent stays inside the hit size, and no failing rock turns wholly white: a hit must still flash.

A shot-apart rock holds for 84 ms (the hit-stop; the server's moment does not move), still shaded, while its fissures
open and burn, so a rock that breaks on the first bolt still shows itself failing; when
frames run slower than about 45 ms there is no hold. Then it bursts: a white-hot heart smaller than the
rock for about 90 ms, and a fire or a cloud, whose light on the
rocks around falls from white to its color and burns low until it is out. A fire's is orange, wanders and licks. White never
lies over the pilot's ship for more than a tenth of a second.

A big rock, from 36 units up and fully at 90, throws a burst two to three of its own widths
across, with a wider wash of light. Cold light thrown by a burst only brightens a rock in that rock's own
hue: gold beside breaking ice stays gold, never lime. Fire turns the near side of whatever it lights orange.

Metal and rubble go up in one body of **fire** (`fireballs.ts`), never a heap of puffs: a blast simulated offline
and played back, turned and mirrored so no two look alike. It is one bright soft flame for its first half second, white, then yellow, then orange; then smoke closes over it from
outside in, lit from within by the fire still under it and never cut into cells sharper than itself, the look of lava; then it is charcoal smoke that thins, tears apart from
its edges and drifts on with the pieces. Its edge is soft from the first frame, and it never stands as one solid ball. Its top left is lit and its underside dark
throughout, and after the first white frames smoke gathers in its folds, so the fire always has dark creases in it. The biggest slabs come out of it trailing
burning smoke. Until its film has landed a rock goes up in burning puffs instead, and no game waits for it. An ordinary rock's lasts about a second and a colossal one's just over two, with up to three lesser blasts breaking out
from under the great one.

The cloud of ice, crystal and plain rock is a heap of 13 to 54 puffs of different sizes (`puffs.ts`), never one flat body or a
stain on the floor. Each puff is a small lit ball of billows, bright toward the key and dark away
from it, thrown out with the chunks; it slows, swells and is eaten away from its thin edge inward,
so the last of it is a wisp. Most stay near the middle, so it holds together as one blast and never
flies apart in petals. Burning ones go from white through the mineral's color to dark smoke, the
thick heart last; the side turned back to the burst is lit
by it. One flung out fast is drawn out along its way until it slows. Warm fire whitens through yellow, never pink, and its white heart lights itself. After the first tenth of a second a fire or a cloud is darker than the chunks. It is drawn
under every rock, chunk, pickup and ship, so it hides no danger and no pilot. Two rocks that break against each other
make one blast of both minerals, bigger than either's: the one that burns most is its heart, the
other a shell round it, never puff by puff. Each
mineral goes its own way (`BURST_LOOK`, `SHARD_THROW`):

- **Ice** splits along one plane: a line of light, two great halves thrown straight
  off it and a curtain of glittering slivers between them, in a pale frost mist full of winking glints.
- **Metal** tears: white-hot sparks racing out, a few heavy pieces that stay hot
  longest, tumbling over an orange fire.
- **Rubble** slumps: slow boulders, a spill of embers and a red-orange fire with
  its dark chunks standing out of it. No ring.
- **Crystal** goes off point by point: five small bursts chase each other round it,
  each throwing its own spines of light, in violet dust that sparkles.

The camera is pushed 6–16 px along the blast by the rock's size, less
when it is far off. Its 15–30 faceted shards are of its own mineral (the slabs
it had opened into, many splinters), thrown from points across the body with its
velocity and spin plus a kick that is faster for smaller pieces. They trail hot
motes, bounce off the rocks around them, cool, and end by shrinking away or, the
big ones, crumbling to grit; no piece ever turns see-through. A big piece is a wedge of its parent, crust on one
side and torn, still-cracked raw faces on the other; the server's own fragments show the same bites and
cracks. A hard blow from one of those hurts, and each looks it: it burns and
beats over a pool of its own light. Nothing else in a break hurts: debris has no light under it, is born lit and hot like its parent, goes dim as it cools and casts no
shadow. Crumbs last 300 to 500 ms, splinters about as long, and the last chunk is gone within 1.2 seconds. The cloud
burns for one to two seconds, longest for metal and rubble, while embers drift, a third of them
outliving the smoke. Every part
of the burst starts already in flight, so even the first frame that draws it, at any frame rate, shows scattered shards
rather than a white blob. A rock under 32 units bursts as if it were that large,
so a small one-shot rock still throws pieces you can see. Rocks the server
splits off are born hot and cool to their mineral. What the break leaves behind,
its shard and its points, is a splinter cut and lit like the rock, its own rim and no outline, over a soft pool of light. A
pickup shot open throws sparks and dust of its mineral, all inside the circle
it shoves. A rock's break carries a bright glass or metal shatter well above any
chip, then up to a second of that mineral's pieces settling: ice tinkles, metal
rings, rubble scatters.
`src/rendering/scene/rockBodies.ts` owns the cuts and the roll,
`src/rendering/scene/rockForms.ts` how they are drawn,
`src/rendering/scene/rockRifts.ts` how they come apart and
`src/rendering/scene/rockMinerals.ts` the materials.

## Kept forms

- **Contour floor.** A lit stage under the action: crisp, thin, smooth lines
  (true curves of one splined surface: no corner, chord or kink shows even at
  3x) with a faint glowless hairline halfway between each pair of levels (drawn, never caught),
  finer ones still where the levels lie far apart, so open ground never empties,
  and every fourth (index) line over twice as heavy and paler. The lines sit
  under the actors: away from any light they show about 60% of their lit ink.
  Beneath them the floor is lit rock, shaded per pixel from the same surface, so a
  ledge starts exactly on its line: terraces cut at the contour levels, like a
  layered topographic model, tinted by height (violet-indigo basins, blue flanks, a lifted
  teal on ridges, each a clear step from the next, Town Square's ground included) and lit by the key light that casts the objects' drop
  shadows. A step facing away from the light shadows the terrace below it, a
  step facing the light catches a thin lip of light, and every terrace runs from
  bright at its brow to dark at the foot of the next, on gentle ground as on
  steep, so every screen holds a clear light-to-dark form (about 35 to 40 of
  255 at the median in cruise, hotter on a rail). Broad slopes facing the
  key warm a little while their far sides take a cool fill, hollows sit in
  soft occlusion, and violet-blue haze pools in the basins under a vignette.
  Rock grain catches the key and every floor light, rough on the steep faces,
  worn smooth on ridges and dusted over on flat ground. The rock's own layers band the
  terrace walls, and crystal glints lie on the flats, but only light passing over them shows either.
  Long worn swells, whole terraces wide, give the flattest basin a
  form of its own while soft cloud light slides slowly over it. No line is ever drawn that is not a contour. No large area
  falls to flat black: basins stay a readable indigo.
  Line ink on a slope facing the key reads brighter than on its shadowed
  side. Red lines mean danger and nothing else: warm light turns a line amber or violet, dimming it on the
  way between, never salmon, pink or tan. Each rock tints the ground round it in its
  mineral with the white taken out: amber beside metal and rubble, violet beside crystal, cyan beside ice. Every ship, rock and hearth is a floor light: it lifts the lines
  within its reach (about 300 px round the local ship on desktop, half that
  on a phone) toward full in its own color (teal, sky blue, the mineral
  colors, gold), pools a ground glow that rakes across the relief (slopes
  facing the light catch it, their backs stay dark), and presses the ground and its lines
  down round it in a wide, soft shade with no edge, deepest behind ice, which is the ground's
  own blue. A rock's shadow is dark and close where it stands and falls away from the key. Flashes from blows have light slots of their own, so a hit never puts
  out a rock's light elsewhere. Line widths are screen sized, so they stay crisp at every zoom.
  Lines brighten under a ship within one frame on contour lock: the ridden
  line turns the pilot's color at full brightness, sparks fly both ways
  along the rail, two pulses of light race out along it and light the ledges
  they pass, and the camera eases out a little. Never a disc or a color of
  its own: the rail itself is the effect. Whatever
  line is caught, the rail is the heaviest and hottest on screen: a core that
  runs to white in a halo of the pilot's color. As the ride goes on the rail
  settles to a leaner line that comets race along both ways, white needles faster than the ship, and
  on a tight bend its core burns white and the outside of the corner throws sparks and dust.
  **Letting go is the payoff.** The stored light snaps off as a slingshot: a crack of white runs out
  along the rail, a wave as strong as the lock's crosses the terraces, and the rail is the whip: it bows once, its light runs
  off along it and jumps to the next two or three contours, which carry it on along their own curves. A ring
  opens at the nose. It is over in 0.7 seconds, and nothing straight ever lies on the ground. All of it grows with how long the ride
  lasted, full from three and a half seconds; a ride under half a second lets go quietly.
  A rock in the way shows before it is met: the rail, or the line a press would catch, turns danger red toward it,
  the ground there pulses red and the line breaks, while light runs off the hull and
  down the clear line beside it, the way out. The nose swings once, the short way, down
  the lit rail, banking, in under half a second. As the ride charges the other lines
  and the brightest ground ease down a step, so nothing competes with it; the
  hot spot under the hull stays low so the hull's silhouette and rim read on
  top of the rail. Streamlines are three thin threads a side at the wing, bent along the path
  flown, and beyond them light that streams back down the contours themselves, opening
  outward line by line as the ride goes on, so none ever crosses a line: hot and narrow at the hull, fullest a moment later, then
  tapering and fading in a little over half a second; faster flight lays
  longer, brighter ribbons, a drift hardly any, and they briefly light the contours they pass. Slow,
  cruise and full thrust differ at a glance in a still: a stub at the wing, short curves on the nearest
  lines, a wide fan of long ones; every other line is a thread.
  The rail behind a hull is as smooth a curve as the one ahead.
  They wear the callsign color at well under half the light of the engines' core, a few
  pixels wide, and none shows ahead of the hull's tail: the plume between them stays whole and
  leads.
  **The terrain answers ships at screen scale** (`floorSurge.ts`). Every moving
  hull, crew included, bends and lights the lines just ahead of it, more the
  faster it flies, and pushes a bow wave through the ground in its callsign
  color that opens behind it, with a lit furrow between its arms, and lingers
  up to two seconds: a soft pool at a crawl, two lit ridges trailing the hull at cruise,
  one clear step brighter on a rail. The ridges brighten the ground in its own colors;
  only slopes and lines turn the callsign color. Its engines' light trails it low over the
  ground and rakes the slopes it passed, and a slipstream in its callsign color
  holds for about half a second. A hull flying free plucks
  every contour and hairline it crosses: the line flares in its callsign color
  where it was crossed, the light runs off along that one line both ways, white
  at the head, and all of it dies in just under a second.
  Lines crossed close together ring softer, so tight terrain shimmers and never
  strobes. A lock sends a swell down
  the whole rail both ways, wide enough to bend the relief and light the three
  to five lines beside it. The ride then charges for almost two seconds: the
  glow round the rail widens and runs further ahead in pulses that flow away
  from the ship, a white-hot comet at the head of each. The ridden ground glows
  bluer than the hull, which stands off it in a dark pocket. Contours bow away from a swell and spring back as it passes, and
  a line and its ledge are one thing: whatever moves the ground moves both, and nothing bends a line by itself. Every
  blow rings the ground: a chip a small ripple in the rock's mineral
  color, a break a broad one with a second behind it, wider and higher the bigger the
  rock, a lost hull the widest. Colored light obeys the relief, whoever throws it: it comes
  in low, burns on the slopes, brows and wall feet that face it, lifts level tops
  only in the ground's own color, and stops at walls, which shadow the ground behind them.
  A big break is the brightest light on the floor for a moment: it lights the terraces
  a ship's length and more away before its wave runs out along the contours. It has no edge
  of its own anywhere. The swell is light and
  slope on the ground, never a disc over it, brief and local, and stays under
  every body; reduced motion keeps only light that stays put: the ridden rail's
  glow, the lit furrow and a short glow on each crossed line. A rail lost
  (it ran out, or a blow threw the hull off) flares danger red, stutters and
  sparks. A caught line flashes white
  where the hull meets it, and its light runs out along the rail from there. A rail has no cut end:
  it narrows to the plain contour, rounded, or runs red up to the rock that blocks it. Overlapping floor lights never add up
  to white or grey: their sum has a ceiling, past which it only deepens the color and brightens the
  terrace lips, so the dark side of every step survives.
  Star dust lies deep under the floor as still points that drift at about 0.86 of the
  camera's motion. Nothing on the floor is a loose tick or a thin dashed line: a mark is
  a lit object, a contour or light on the ground.
  **The ground takes force.** A lock plucks the ridden line: it and the lines beside it bow the way the
  hull flew and spring back within a quarter of a second while a bright ripple crosses the
  terraces and sparks burst at the hull. A ride presses the lines beside it aside in a moving bow
  wave of ice-blue crests that grows, wider and higher, over its first four seconds, a release bows the line once, and a big break shoves the same ripple out through the
  relief. Reduced motion keeps the light and moves nothing.
  **The ground is dark.** Level tops stay a deep, saturated blue well below the hulls and rocks
  over them; brows, lips and step shadows carry the form, so every view keeps one clear lit form and
  one deep basin.
  **Three steps of brightness, always:** hulls and rocks, then the ground's lines and lit bands at a
  little over half of that, then the dark between. Near-white belongs to a ridden rail and the line under
  a hull. Where levels crowd together their own steps give way to one shaded slope between index
  lines, and most of the lines between fade, more of them the farther out the view. In a full rock field no
  more than one point of ground in a hundred passes 140 of 255.
  Loose stones show only where a ship's or furnace's light rakes over them, never in unlit ground.
  The line a press of Contour Lock would catch glows softly, the nearest one out of reach fainter, and
  a refused press burns it once in red.
  While a rail is ridden or a rock threatens, every other line steps back. At
  rest a slow light travels along every fourth line.
  **Light goes both ways.** Glowing rubble, a crystal, a break and a hearth's fire throw a pool of their
  color on the ground, brightest on the steps that face them. Warm light lives on the lit lips; the ground
  below them stays blue or violet, never olive or brown. In a crowd the lines away from every ship fall by about half.
- **Town Square.** A solid, lit forge: an octagon of dark plates stepping down like a shallow bowl
  to an open well, low over the ground on a cast shadow. Every plate is worn iron with a hair of steel at its
  edge, rubbed and stained by use, a tone and a tilt of its own and a dark joint to its neighbours, and leans toward the fire,
  so it wears amber on that side; some were relaid in darker, bluer slate. Molten channels run in
  through the docking arms and the middle of each side to the well, whose round steel mouth steps
  down in stone collars, every ring of it smooth, fire in their joints, to black coals. The arms are armoured sleeves
  that taper off the deck under steel clamps to a wide dock with two teal lamps and a pair of jaws,
  and a tender with a teal cell lies moored between each two. The deck's soft shadow breaks at every
  terrace it falls down. All of it burns lower than the flame: orange-edged
  tongues that sway and never repeat, a gold body and a small white heart, never a white blob. Its
  light turns the near terraces and their lips amber, cools to violet on the ground farther out, never
  brown or salmon, and warms hulls that pass.
- **Hearths and the court.** A furnace's intake is ringed by a low kerb of worn stones, every
  fifth a steel post with a teal lamp; an unbuilt lot is the kerb alone, its lamps low. Ricochet
  Court's panels are mirror walls: a cyan blade of light between steel rails, a pylon at each end.
- **Conduits.** Worn pipes lying on the land, their orange fire showing through a slit along the top. A
  steel clamp holds a pipe at the lip of every ledge it crosses; it bends down there, and its small shadow
  falls away from it and comes back. Its fire lights the ledges beside it, and embers and deliveries run along it.
- **Vector structures.** Tow cables, scan rings, surge rings and the fiery
  boundary wall stay line-drawn with glow. They may gain an emissive core and
  bloom.
- **Remains.** Wrecks and nest ruins stay unfilled broken ribs: a ghost of what
  died, drawn in line with no lit hull, so they never read as a live body.
  In a headlight beam a wreck lays one short, soft shadow on the floor, under
  every rock and ship; it never cuts the light with a hard edge.
- **Silhouettes.** The Scout is the delta wing with a forward dish; the Hauler
  is the U-shaped cargo yoke with twin towers and two engine bells: one machine, its cab and
  prongs joined by a broad painted deck, never three strips
  (`src/entities/ship/hullOutlines.ts`). The six EO hulls follow
  `src/entities/satellite/eoOutlines.ts`. Lit models are raised and faceted from
  these outlines, so a silhouette stays recognizable at a glance.
- **Creatures.** Spiders, belt crawlers and roly-polys are lit, faceted bodies.
  Spider and roly-poly legs stay thin lines, crawler eyes are red emissive
  points, and a curled roly-poly is a lit, ridged shell.
- **Roly-polys** are calm, harmless wildlife, quieter than any ship, ore or hazard: no part of one
  emits light. Seven plates of sage armour overlap from a small head with two feelers to the tail,
  each with a worn pale edge and a dark gap under it, and the side away from the key wears a thin
  rim. All its motion is ground covered: a foot that is down stays put while the body passes over
  it, and a ball turns by exactly as far as it rolls, along its way, never sliding. One that stops
  runs on forward by less than a plate, until its head is under it. It shuts in a quarter of a
  second, legs drawn in and back swelling to fill its hit circle, and opens in under half. The head
  is paler than any plate, so the way it faces reads at play size. Under reduced motion it changes
  pose at once, its feet still and its shell unturned (`rolyPolyMesh.ts`, `rolyPolyScene.ts`).

See [cooperative ships](cooperative-ships.md) for kit roles and
[EO satellites](eo-satellites/roster-and-briefs.md) for the hardware briefs.

## Effects

Hits, breaks, explosions, towing, deliveries and deaths land with layered
effects: flash, fireball, shockwave ring, sparks, curling smoke and tumbling
faceted debris, plus camera shake where it helps. Effects never cover the local
ship or hide an incoming rock, ricochet, spider or the boundary wall. With
reduced motion, camera shake, zoom pulses, hit-stop and rock wobble are off;
hit flashes stay.

Engines blow an additive exhaust ribbon out of each bell: orange only at the lip, a dense
white-hot core that tapers to a blade, with faint shock diamonds and never a row of round puffs, then the pilot's callsign color at full strength (teal
for you, the callsign palette for the crew) within a hull length. The gas keeps little of
the ship's own speed, so it lies where it was blown: a cruising ship draws out a plume
longer than its hull and a turn leaves its arc in the world. As it ages the gas widens,
tears into long threads that ride along with it, and dissolves. Both free ends close to a point
at every length, so a flame just lit is a short tongue and never a cut-off bar. The jet
leaves along a heading averaged over a third of a second (never more than 13 degrees
behind), so stick corrections leave it straight and only a real turn curls it, and older gas
spreads into its neighbours, so a weaving nose never lays S-bends. The Hauler's fire is
broader, slower and rougher than the Scout's, and trails heavy smoke (`KIT_WEIGHT` in
`shipScene.ts`). The main bells swing on their mounts to push the tail round a turn (`GIMBAL`). The flame
flickers, and so does the light it throws on the plating and on the contour floor behind the
bells. Contour speed tints it a fifth of the way to violet, never enough to hide whose it
is. It lengthens with thrust, throws a few embers and fades over 200 to 500 ms. When the
engine relights the flame leaps to twice its size, spits sparks and lights the floor, then
settles. Samples are laid from the bells' drawn positions along a curve through the hull's
velocity and the path is smoothed until it bends no tighter than the flame is wide, so it
curls round a turn or a reversal without an elbow, a knot or a star, even when frames come
slowly. A hard turn shortens it, so a pivot leaves a hook rather than a ring. The Scout's centre
engine is the big one, with a short, narrow jet on each side of it; in a turn the engine on the
outside flares and the one on the inside eases. A burning tail throws its color on the rocks and
hulls it passes.

A hull banks up to 25 degrees into a turn: about 15 in a wide cruising turn, right over in a
snap, and back to level over about 300 ms. The Hauler rolls in and settles at half the Scout's pace. Seen straight down a hull hides its height,
so while it rolls its height counts for nearly twice as much: the spine slides toward the
inside of the turn, the side that dips narrows and goes into shade, and the side that
rises comes nearer (`HULL_LOOM`), so it widens, lights and shows the hull's flank, whichever way the ship heads. The shadow on the floor slides toward the
wing that dips, and one bar of light sweeps across the plates while the canopy's reflection slides. The bells' linings soak up heat
with thrust, amber to white, and cool over
about half a second after it ends. The Hauler's claw hangs on a loose boom that trails through a turn
and swings once past as the ship settles (`BOOM_SWING`); no hit is ever judged on it. An engine never goes out: at rest a short flame in the
pilot's color burns in every bell, its hot core breathes slowly (steady under reduced motion) and warms the plating round it, the hull rocks a few
degrees on its lift, the claw's boom flexes and the nozzles twitch in their joints (`HOVER`), so a stopped ship is still a
live one. Turning on the spot, a short jet of cold gas stands on opposite sides of nose and tail (`TRIM_JET`), and as thrust cuts
a few pale wisps curl off the hot bells. In a hard, fast turn two dim threads of
vapour in the pilot's color hang on the wingtips and fade there (`VAPOUR`); none is ever loose in the air
or ahead of the hull. Behind the bells the fire falls on the floor in the pilot's color and rises
with thrust (`POOL_FIRE`). The
crew-colored pool under a hull stays faint. Under your own it is faintest and deep blue, fire and wake
included (`FLOOR_LIGHT.localCast`): a quiet floor, never a green one, is what a teal ship stands off. Where a partner crosses your ship, their flame and flash
dim (`YIELD_DEPTH`); their hull never does. Two amber strobes on the wings glow low and blink
twice every second and a half, whoever flies the ship and never two ships in step (`STROBE`). With
reduced motion they burn steadily. The cargo hold is
part of the lit hull, never a flat panel over it: nine cells on the Hauler's deck that
lie dark while empty and light aft to fore as gold crates as the hold fills,
pulsing while it is full. A shot is one line:
a flash blooms on the lip of every barrel and lights the plating beside it, fire runs from each in to a point in the open ahead of the nose, a lesser flash marks it,
amber round a small white heart, for about 90 ms with a blade of flame thrown on ahead, and
the bolt leaves from it. The barrels slide back in their housings. The shot lights the floor and kicks the drawn hull
back, and its light falls on every hull and rock near, as a passing bolt's does in its
pilot's color. The burning grains it spits are in that color too. The Hauler rocks back slower and takes longer to settle. The bolt is a lance: a
white-hot head, a long tapering tail in the shooter's color, and a soft streak of light on
the floor; the Hauler's is the longer and thicker one.

### Crew hulls

A crew hull is the highest-contrast thing in the frame: in greyscale the eye must land on it
before any ring, name or trail. It should look built, never molded. Its numbers live in `src/rendering/scene/shipLight.ts`, which both
renderers read.

- **One ship.** The hull in play is the hangar's own hero model seen from straight above
  (`scripts/models/play/`), with the modules its pilot has fitted (`src/rendering/scene/shipBake.ts`). There
  is no second model and no second paint plan: change the hero, run the script, and both change. A
  stranger shown the two at one size must say they are the same ship.
- **Small detail goes, paint stays.** A hull in play is 75 to 230 px long, so a patch of paint narrower than
  about three texels gives its place to the coat round it and leaves only a trace of its shade, facets
  are evened, and the edges of raised plates are rounded wide enough to catch the light
  (`DETAIL` in `scripts/models/play/surface.ts`). A hull that sparkles needs more of that, never less paint.
- **Livery.** The hero's: crew paint is the largest single plate, cream and bare metal are a quarter to a
  third of the hull, orange marks the fin tips and boom ends, open bays are dark with copper and pipework in them,
  and the bells are copper with a stained lip. A partner's marking crosses each wing or boom
  (`PILOT_MARKS`); your own ship wears none.
- **Seams.** Never ink. A seam is a darker tone of its own paint.
- **Materials.** Painted plate has a soft, broad highlight; bare metal is
  tight and bright; dark machinery has a sheen and no more; glass has one hard glint that slides with the roll.
- **Highlights.** All of them slide as the hull turns and banks. Steel is dark with a bright streak on the
  key's side.
- **Cockpit.** A clear bubble in a dark frame with someone in it: sky blue toward the nose, the pilot's pale
  helmet and orange shoulders under the glass (`PILOT`), and one short, hard, pale reflection on
  the key's side that moves with the heading and the roll. The helmet sits deeper than the glass, so a roll slides one over the other.
- **Value.** The hull is the brightest solid thing near the middle of the screen, engines idle or not.
  Measured in recorded frames as linear luminance, level and banked: half of it at 0.2 or more, its top tenth at 0.5 or
  more, and no more than about a quarter under 0.05. Lit cream is near 0.7 and never pure white. One
  side is still lit and the other shaded (`SHIP_LIGHT.ridge`, `crossFade`), but the shaded side keeps its paint.
- **Rim.** Light has a direction. A thin band of light in the pilot's color lies inside the outline that faces away from
  the key, where the hull is dark, and none on the lit side: never an even outline.
- **Contact.** Blocks sit on each other: the open-sky shade of the bake darkens the foot of a cab, pod or wing, and the
  key throws a short shadow off it that turns with the heading. The recesses between modules go near black.
- **Fire.** The bells throw amber light over the rear third of the hull. With the thrust cut their hot metal still
  warms the plates round them (`bellIdle`, `ENGINE_TRAIL.embers`): idle is not off.
- **Shadow.** The hull's own silhouette lies on the floor, thrown to one side by the key and reaching about a
  tenth of the ship past it (`HULL_SHADOW`). It is ship-shaped at every heading, never a blob.
- **Calm.** For two ship lengths round a ship the floor's colours lean a third of the way to one slate tone, relief and
  brightness all but kept (`shipPool.ts`), so the ship is the one strong colour there. It has no visible edge, and where two meet the deeper one counts.
- **World light.** A furnace, a rock bursting, a passing bolt, a partner's flame or a blow
  lights the side of the hull that faces it,
  strongly, for as long as it burns; the far side keeps its shade. Its own color shows whole on metal, cream
  and glass, and half on crew paint (`burstCrew`). The key and the ship's own fire never bleach that paint: past
  `holdFrom` it is turned back into its pilot's color, and no crowd of fires lifts it past `burstMost`. No flash, fire or
  smoke is ever drawn over a hull.
- **Damage.** A blow turns the struck side white-hot for a tenth of a second and throws sparks and
  light off it; the drawn hull rolls away from the blow and rings back level, and the engines
  cough (`JOLT`). Damage is local: a torn plate with fire along its edges, in a halo of char,
  on the first plating the last blow met, and up to three older ones that open at fixed places as the hull
  fails (`WOUND`). Everything between them keeps the pilot's color to the last. The wound smokes
  below four fifths of a hull, and spits sparks below half.
- **Protection.** A hull under spawn protection stays solid: the shield lives in the HUD's bubble
  round it.
- **Crossing.** Your own ship is always on top. A partner under it keeps their full colour, and both hulls wear
  a faint line of light in their pilot's color along their outlines (`CROSSING_RIM`), growing as one slides over the other, and the
  upper lays a shadow on the lower (`CONTACT`), so two ships never merge.
  Never a black outline and never a dimmed hull.
- **Roll.** A bank must read as a roll, not as a change of brightness. The side that rises comes nearer and is
  drawn larger, the side that drops smaller (`HULL_LOOM`), taller parts slide across lower ones and show
  their lit flanks, and one bar of light sweeps over the plates from the raised tip inward (`gleam*`). The lights
  turn 1.7 times as far as the hull, and the dropped side falls to half its light and no lower (`rollFloor`).
- **Paint.** Lit crew planes sit near 0.5 to 0.8 of full brightness, whoever flies, and hold their hue all the way up.
- **Pilot.** Crew paint is the pilot's callsign color, never two pilots' colors at once. A crew
  reads with every label hidden. An AI Worker flies in bone (`#D2C6B0`), which no pilot wears.
- **Marking.** Each pilot also wears a marking of their own, in their color across the cream
  block of both wings or prongs (`PILOT_MARKS`): plain cream, a bar, a half block, a slash or two
  bars, so wingmen tell apart without hue. It goes with the callsign color.
- **Labels.** A sound ship (90% hull or more) wears no ring. A hit's ring is one thin line that
  swells with the blow and never hides the hull, which tells the blow itself. A hurt hull's arc is a 2 px line
  that drops to under half strength about a second and a half after the hit, until the hull is
  critical. A partner's
  name takes the first side of their hull that is clear of their exhaust, their line of fire
  and every other hull, and fades while they fly at your side. The heading chevron is a thin
  teal stroke at under a third of full strength, with no dark outline.

Banking, recoil, engine glow, damage and trails read the ship's heading and motion but
never change them. No automated test guards the bank, recoil, scorch or trails:
check them in the manual browser sanity check at desktop and phone widths on
both renderers.

## HUD and screens

The HUD, title, hangar and menus share the in-world language and its upper-left
light: panels may be filled, shaded and rim-lit. The in-play HUD stays
corner-anchored and quieter than the ships; there is no giant centered score.

- **One face.** Title, menus, hangar, HUD, map and nameplates are all set in Chakra
  Petch (`--font-display` for the page, `hudStyle.ts` for the canvas), in its two
  shipped weights, never in the visitor's system font. Its digits differ in width,
  so a figure that changes many times a second is set from its left edge.
- **One set of marks.** The radar and the universe map draw the same solid
  marks, cut out by a dark keyline and lit from the upper left: a pilot is an
  arrow in their color, ore is a cut gem in its mineral's color, danger is a red
  triangle standing on its base, a lit furnace is a campfire in a gold ring, an
  unlit one an amber ring. No line-art glyphs, monospace text or hard-edged fog
  on either.
- **One fact, one place.** Hull is the panel's bar and the ship's ring. Its figure never
  leaves the panel, where the eye has learned it; critical, it stands on a red plate there
  and by the ship as well, the one figure said twice. A tool's charge
  is on its own key, a tow on the cable and one row, a partner's range in the roster.
  Before adding a mark, find the one that already says it.
- **Danger rides with the threat.** What is about to hit the pilot is the danger red
  (`#F43F5E`): on the struck side of the rock, and as a triangle standing on its base
  on the radar and the map. Red is the reader's own danger, or a partner under a quarter of
  their hull, whose marks all beat red at once: their row, their ring, the arrow at the edge
  and the radar. Any lesser trouble of theirs is their own color or amber, and so is a
  storm's countdown. A shove that hurts
  nobody (a shot drop's shock front) burns ember, and a furnace takes a rock in gold: a
  reward never flashes red. A blow that matters (any meteor, or a rock that would down
  the pilot or knock 150 ore out of the hold) is called before it lands, with one round
  mark beside the body: an arrow at it, the seconds left, and a ring that fills cyan,
  yellow, orange, red. The mark waits at the edge where the body will come in, follows
  it down, and always stands to one side of its track. What the blow would take is hatched
  and pulses at the end of the bar it would come off, with the amount beside that bar and
  never on it. Hatching alone means "may lose"; solid red there is already lost. A tone climbs. No sentence says any of
  it. Rocks that would only down the pilot together count as one blow, and calls keep
  seconds apart and never open with too little time left to steer, so a thick field
  never cries wolf.
- **Nothing covers a threat.** Panels, pads and keys keep to the corners, outside the
  eight lanes to the ship, and no plate stands at the top centre while a blow is
  coming. Words and crew markers settle clear of the body, its trail and its path.
- **Words stand on solid ground.** A plate never thins, on the canvas or under a key. A
  meteor, a called rock, a crew ship or the furnace a tow is bound for shows behind one as a
  clean outline in its own color at half strength, cut off short of anything written. The radar
  draws only a danger's outline, in full. A partner with next to nothing of their ship in sight
  behind a panel or a key is also marked at the edge.
- **Marks at the edge never touch.** Each is one block (ring, distance, hull tag) that reserves
  its whole size and slides along the edge past panels, keys and other blocks, never inward.
  A partner who needs help keeps the place nearest their bearing, then the living, then a
  wreck. A partner with a roster row, which says their distance, shows what they are doing
  there or nothing; everyone else always says their distance, corners included.
- **Three things at the ship.** At most three labels stand round the pilot's own hull: the
  marks of a coming blow, then what the last one took, then what was picked up. The rest
  wait or stay in the corner panel, and no near miss is praised within a second of a hit.
- **The edge of the screen flashes once.** It lights on the side a blow came from, in
  proportion to it, and is dark again within half a second. It never stays lit.
- **One strike a scare.** A hull that turns critical is called once, in the
  upper third, for under a second with the hull alarm: a contour ring closes on the words, breaks
  with them and gathers round the ship. It cannot come again until the hull has recovered. A
  partner destroyed is called once too, smaller, with their name between two thin lines. Nothing
  is filled in behind either, so what it crosses keeps its contrast; the words open where they
  cross the least rock and stay off Town Square, and slide clear of a ship that comes in on them.
  With motion off both only light and fade.
- **Your own loss comes before everything.** At no hull left the critical call goes at once and
  **SHIP LOST** takes its place in the same broken ring, larger, with the ore that went with the
  ship under it. It stands over the cut to Town Square, in the middle of the upper third, and moves
  for nothing; notices and crew news wait. Then **BACK AT TOWN SQUARE** stands there between two
  thin teal lines while the arrows to the crew pulse once. The new hull's gauge fills in green, not
  from red. With motion off all of it only lights and fades, and the gauge is full at once.
- **One line a hit.** What a blow took is one line at the ship, hull then ore, small enough
  to cover no ship; the critical plate and the names of places wait for it and for a payout.
- **Rank by size.** Hull is the largest thing on the HUD by far, then the goal, then
  the rest. Credits are small at rest and grow only while they are being paid. Secondary text on a desktop is never under 14 units; take a row away before
  shrinking a word.
- **Meteors are bodies.** A meteor is a solid, lit, burning rock drawn at its hit
  size with a tapering tail behind its flight, never a ring or an outline.
- **The radar never lies.** Every rock on screen is on it, always, and every rock in
  range, but for one case: on a phone zoomed out over a crowded field, plain rocks off the screen
  thin out toward the rim, never the wanted ore, a gem or a danger. A dot in the way of a larger mark steps to the edge of
  its clearing.
- **The radar ranks.** Crew, where one was just lost, the nearest furnace and threats come
  first: largest, outlined, each in a dark clearing of its own, never overlapped, held inside
  the rim beyond range, and never touching the pilot's own arrow. A partner within 220 m wears a
  thin ring in place of the clearing, so the rocks round you both stay in sight. Then at most six gems (three
  on a phone), the nearest or most valuable known deposits; a rock the HUD calls wears the red
  triangle. Then the ore the goal asks for, as plain dots in full color. Every other rock is a
  flat dot at two fifths of its mineral's color, with no outline or shine and never over half a
  crew arrow; dots that touch are one patch in the color most of it has. Judge it in a field of
  fifty rocks, in color and in grey: both partners and any danger are found in half a second.
  North and the range sit on tabs cast into the bezel, never on the plot or loose beside it.
- **The range follows the crew.** The dial tightens in fixed steps when the crew is close and
  widens when one leaves, slowly, with the figure lit as it changes. A step is taken
  back only well past the point that caused it, so it never hunts at a limit, and it never
  shows less than the screen does.
- **One goal at a time.** The build order on the HUD names the next thing to bring,
  how much is missing and its gauge, always in the same places, on a phone too; the
  universe map lists all of it.
- **World words.** Every name and figure on the playfield goes through one
  layout that hands out places by rank, so text never prints over text or over a
  ship. A word with no free place waits. A place's name keeps to one side of it
  and moves only when that side stays blocked. Names step back to a third of their
  strength for a second after a blow on the pilot, a rescue call excepted.
- **A partner has one mark.** Their range is said once, in the roster, whose row
  stays, in the place it first took, while they are down, respawning or cut off. A crew
  ship in sight wears its name, and a hull arc while it is hurt
  ([Crew hulls](#crew-hulls)); one past the edge or under a panel wears a disc there in
  their color instead, never both, with two letters of their name and an arrow. A
  downed one's carries the medic's cross. A partner under a quarter of their hull has the
  whole row, the ring and the name beat red, with the hull they have left at each, one rounded
  number everywhere. The row leads with a small mark for what they are doing: help, towing,
  mining, riding, or their ship at half strength.
- **A partner lost is the loudest crew news.** Their row is solid red and counts down to
  their return, a broken hull in their color marks where they fell on the field and the radar
  until they fly again, and one call says it. At the edge it is a small mark with its distance
  and no letters, and it goes beyond the radar's range.
- **Yours is teal and says YOU.** With several ships down at once, your own wreck keeps your
  color and your name for it; the partners' are amber.
- **A blow on you hushes the crew.** For that beat partners' rings go out, and what it took
  is written where no ship or wreck is.
- **The contour ring is the HUD's own mark.** An uneven ring of contour line, cut into pieces and
  never filled. Broken and red it is your hull giving way: it breaks with **HULL CRITICAL** and
  stays round the ship, a piece for each share of hull left, and breaks a last time with
  **SHIP LOST**. Whole and gold it is a payout closing
  on its figure. It says those two things and frames nothing else.
- **Quiet when nothing is wrong.** Hull and the current goal lead. An empty gauge and credits at
  rest stand at half strength and come back the moment they change.
- **Page controls are slabs.** Everything the page draws over the playfield wears
  `hud-slab` (solid navy, two cut corners, pale upper-left bevel, colored rim)
  and its buttons are `hud-key`, both in `src/styles/theme.css`. The ship's own four
  are equal tiles on every device: a picture, one word and, on a desktop, the key. A tile
  that goes dark waits half a second first, so none ever flickers. Prompts stack
  at the foot of the screen, never over the place they are about. A key that is on
  has a lit outline, never a lit body.
- **One lit key for a rescue.** The act of a moment (reviving a crewmate) is one key in its
  mark's color, in the thumb's reach, that fills as the hold runs. It carries a verb and a name,
  never a paragraph of instructions on the playfield.
- **Shapes round objects.** Crew marks are round (hull arcs, rescue beacons); a
  mining target wears four square corners in its mineral's color.
- **Damage in proportion.** The ring, figure, crescent and panel flash grow with
  what was lost. The hold pays for a blow before the hull does, so lost ore is
  told exactly as loudly as lost hull: a large red figure at the ship naming its
  gauge, ore bursting out, the gauge's lost cells burning down and a sound of its
  own. Nothing is ever lost without a number. The heaviest blows freeze the frame and
  jolt the camera away from the hit. A blow is reported once: at the ship, and in the
  pilot panel's bar.
- **One beat per payout.** Points, build order and fanfare change on the frame
  the figure lands. A changed item is swept by a slanted band of light and its
  icon swells; its gauge fills from the old level to the new, white over the share
  just won. Richer loads pay out larger, with more stars and a name over the
  figure. Flat colored boxes never highlight anything.
- **A payout shows where it goes.** Gold flies to the points; the ore itself, as
  nuggets of its mineral, flies into that mineral's place in the build order, and
  a barren rock throws none. Everyone in view whom the haul paid gets a
  smaller gold figure by their ship, so a shared haul looks shared. The whole
  figure, caption included, stays on screen when the furnace is at its edge and
  clear of every hull, the pilot's own first. The hearth that paid flares while the
  figure stands.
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
  A worker makes the stage and paints both cards (`stageKit.worker.ts`), so the menu
  answers from the moment it shows, and both cards change over together; a refit never holds the
  page either.
  A still of the same shot stands in until the stage is drawn. WebGL2 without a graphics
  card holds the stage still but for what the pilot asks of it, and moves it again for the
  launch. A pilot who enters before the stage is drawn waits on the still, which fills the
  screen under one word. Drawn within four seconds, the ship lifts off once its picture is up; not
  drawn by then, play begins without it. Once play is there, any key or tap goes straight to it, as
  in flight. Either way play begins only once the pilot's own hull is baked, so nobody arrives
  without a ship. The page sets up one canvas at a time: play's world waits for that first picture,
  or for the pilot to enter without it.
- **Hangar models.** The hangar's hulls and modules are modelled in Blender
  (`scripts/models/hero/`) and stand up to a camera a hand's breadth away: round
  parts are round, edges are bevelled, ends are closed, and structure shows under
  the skins at every gap. Detail keeps to three scales: large calm painted areas,
  then panel breaks and a few fittings that each do something (a filler, a
  walkway, a grab rail), then machinery only where parts meet. Panels part at a
  thin groove; no dark outline runs round every plate. Soft shadow is baked into
  each corner and bounced light keeps the underside readable. Lamps sit in a
  recess with a white-hot core, and spill their color on the metal round them.
  Inventory items and the bay come from the TypeScript modeller (`solid.ts`).
- **Hangar livery.** Teal covers most of a hull's top as one calm plane. Cream takes one or
  two big blocks: the Scout's flanks and outer wings, the Hauler's noses and sponsons. Amber
  marks only the tips. Machinery, intakes and seams stay dark; small patches of a second color
  never break up a painted panel.
- **Close-up plating.** Near the camera a calm plane shows it is several sheets (`heroPlates.ts`):
  each has a tone and a gloss of its own, up to a tenth of the plane's brightness as seen; a few were
  replaced and stand further off. Seams come in three weights, some step aside on a slant, and one
  sheet of a pair stands proud of the other. Rows of rivets, doors with hinges and latches, vents
  and small patches of equipment gather on some sheets while others stay quiet. All of it is
  height, lit by the bay's own lamps, never a drawn black line.
- **Close-up wear.** Grime runs aft from seams and vents, coolant weeps down the flanks and dust
  lies on what faces up. Paint chips through primer to bare metal where something rubs it:
  leading edges, hatch rims, wing roots, the nose. Soot licks forward from the bells, and small
  service text names what a crew handles. All of it is shaded, not modelled, and melts into the
  plane as a pixel covers more of it, so at play size a hull is still its three or four planes.
- **Open recesses.** Each hull leaves two or three plates off: behind the cockpit or bridge, at the
  wing root or nose, and by the engine mount. A worn frame rims the opening; inside, a lamp shows
  ribs, pipes, bottles and boxes. They sit inside a plane and never cut the silhouette.
- **Inventory hardware.** Satellites, pods and tools take the same care as a hull: real instruments
  of different shapes and finishes rather than rows of equal boxes, foil creased like sheet, and the
  tell-tale part (a panel, a dish, a radar) turned so nothing hides it. The two ore pods are shown at
  one scale: the Scout's is a small drum, the Hauler's a caged crate of three bays. The ore in
  them is the belt's four minerals in their own colors, breaking out of dull stone.
- **The bay.** A few big marks (the bay's number on the floor and the doors, the lane out) break up
  its large planes. Every mark has a clean edge, and a hose's shadow is as crisp where it lies on the
  floor, softening only as far as it hangs over it. It stays darker and calmer than the ship.
- **Closer.** The wheel or a pinch brings the camera in, eased, toward what is under it, from the
  whole ship down to its rivets, and never shows more bay than the whole view did. Choosing a part
  or opening the ship steps back out. Looked down on from high up, the ship stands in a pool of light.
- **Exploded view.** Modules leave along their mount axes in 3D. Each lets go on its own beat: the
  clamp flashes and lights the metal round it, spits a few sparks and breathes out vapour. Each ship
  has its own opening turn, from which no module covers the hull or another module; the axes in
  `hangarModel.ts` were found for it, so check a new module's outline from there. A chosen module is
  framed by its own outline.
- **A fit is seen home.** The camera frames the module and its empty mount on the hull together. The
  old module lets go and is hoisted out at the top; the new one swings in from the open side at the
  right, or is there already if it was held up, then runs down its beam and locks home with a clunk,
  a flash at the joint, sparks and a small kick, all within a second. It stands there a beat before the camera closes on
  it, and floats out again as the camera turns to another module or the open ship. The rest stay
  out; only seating the modules closes the ship. Reduced motion shows it home at once.
- **Light, never a wash.** What is pointed at, held up or just seated is shown by light that falls on
  its own paint: a lit edge, a bar of light crossing it, a hot glow at the joint. Its colors stay
  readable in every frame.
- **Held up to compare.** A module card under the pointer, or tapped, shows its
  real part afloat off the mount while the fitted one goes home, in its own finishes, with a
  thin teal rim and one bar of light that crosses it as it arrives. Only the
  card's **Fit** key commits.
- **The part in hand.** The camera reaches a chosen part in about half a second
  and keeps it inside the free stage the whole way, lit from the pilot's side. Each
  slot has a side and height that shows it best, and a part that reads better from
  another has its own (`hangarStage.ts`); a pilot who has turned the ship by hand
  keeps their own angle. Pointed at, a part lifts well clear and its edges burn within a tenth
  of a second. A
  callout fades in only when its part has settled.
- **Engines as the payoff.** With the modules off their mounts the engine throats
  go cold. As they seat, the turntable brings the tail quarter toward the player,
  and the drive fires a one-second test burn in its own color and shape: amber for
  the Kestrel, a long blue-white jet for the Torch, a short green wash for the Vane
  (colors in `enginePlume.ts`, shared with flight; shapes in `hangarFire.ts`). Each has a white-hot
  core and standing shock diamonds. On the contact frame the hull drops on its struts and comes
  back up once. The bay lights drop for the burn while the ship keeps her key and her fill and rim
  come up, so she and her flame are the brightest things in the room. Thick, round smoke rolls out
  over the turntable and off its lip, bright on the side the engines burn and thinning out where it
  meets the deck, never cut off by it; it stays low, so the ship reads through all of it. The camera
  stands back, then pushes in as the lights come up. The ship turns home to its three-quarter view, holds
  it for a moment, and the turntable gathers speed over about a second.
- **Sparks.** No two alike: a few big bright ones on curved trails among many short dull ones,
  cooling from white to ember as they fall and bouncing on the deck, each hop lower. The last seat
  also knocks off a few flakes of metal that tumble and glint. A seat's flash is a real light on the
  hull round its mount.
- **Opening shot.** The bay doors part on the first finished picture, and the
  camera pushes in while the turntable brings the ship round to its three-quarter
  view; every new subject gets a shorter push. Reduced motion skips all of it and
  the flare.
- **A bay at work.** Behind the ship a service drone makes its rounds, the
  bay's tug hauls crates past the blast door, the ground crew go about their work, a
  welder works in bursts, floor vents breathe steam, and one warm lamp swings so its
  light travels over the hull. Whatever stands on the floor stands in its own pool of
  shade. All of it stays dimmer than the ship, and none of it runs with reduced motion. The tug and
  the drone leave while the hull is open, so nothing passes behind its parts and their labels.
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
- **Cockpits.** Behind clear glass sits a suited pilot, modelled in Blender (`crew.py`) and
  posed by `heroCrew.ts`: a folded orange suit, harness, chest box, hoses and fingered gloves, in a tub
  of consoles, levers and cables that stays mostly in shadow, in the screens' own electric blue. A person sits behind each visor: smoked glass, graded, that mirrors
  the panel below the nose and clears above it on a modelled brow, nose and blinking eyes (`heroFace.ts`),
  mostly in shade and lit from below by the panel. A face is never flat paint, and the mirror
  stops at bare skin (`GRADED`): the panel's charts lie beside and under the face, for anything lit over a
  mouth reads as teeth. The lit screens glow on
  the visor, chest and gloves. The pilot looks about, turns to the viewer when its ship is chosen, and
  shoves the throttle at launch; the shot cuts to the bells on that frame, and they answer. The glass is bright only at grazing
  angles, with one highlight that slides and light smudges. Nothing in the cab may touch the glass,
  which would cut it off. Joints wear flat ribbed guards, not domes, which read as balls. Under the
  Scout's nose glass the hood ends at the panel, and the dish's gyro, rams, cooler and cable looms
  lie open on their deck. A visor mirrors the panel at about twice its size, so its pictures read.
- **Pedestal and names.** The pedestal is a dark plinth with one thin steel edge. Its axes are named
  beside their lines in the HUD's lettering (`stencil.ts`), never across them.
  Each module has one callout, which counts its parts; it stands against one of them, on the side that covers least of the
  ship and none of another module, with a leader too short to cross anything else. The module in hand is named
  over the stage instead, so nothing is written across it. An open slot's cards
  replace the figures in the side column; no panel stands under the module.
  The title's gold marks the choice and the act: the open tab, a part held up, **Fit** and
  **Open refit**. Teal marks what the ship carries. Lilac is left to the satellites.
  Figures stand on the title's block bars, ten to a bar.
- **Title composition.** One ship is the subject: it fills the hero window, and
  the partner's ship waits behind it and to one side, under half its size and in
  shadow until pilots are flying; then its pad lights and it wakes. The foundry
  behind the hero's tail is the landmark and the only warm light; on a phone,
  whose shot is too tall for the horizon, a small one stands past the partner's pad
  so its fire is in frame. Rocks hang well behind the pads, clear of the menu's
  column, cut and veined as play's rocks are, and the air dims the far ones. When
  the ships change places they pass well to the right of that column in one unbroken
  move: where a ship faces, its paint and its light go only by how far round its pad has
  come, it turns its nose the way it goes and swings back in, and the one leaving keeps
  its rim light the whole way. A hull is in the shot at every moment of it, and the pad stops with a
  thud: the ship rides down on its legs, dust rolls off the deck and the lens takes a knock. Idle exhaust is a glow inside the bells. The menu floats
  over the stage with no panel behind it, and **Enter Universe** is in view,
  unscrolled, at every size. Nothing lies over the hero or the furnace; on an
  upright phone only a small turn sign sits in the shot, and the partner stands farther back.
- **Title pads.** The decks are bare steel plates bolted down edge to edge, some rolled
  with a tread, scuffed in long arcs and burnt under the bells (`heroDeck.ts`). They hold up in the
  cockpit shot, and never show stretched streaks, and the ship stands on its own
  crisp image in them (`PAD_MIRROR`) over a hard shadow. The hangar's deck keeps its
  fresh coat.
- **Quiet floor.** The contour lines fade with distance from the hero, and a darker
  pool of floor lies behind it (`FLOOR_INK.shade`), so its outline reads in a thumbnail.
- **Title at rest.** Left alone, the lens never stands still: it swings slowly round the
  ship, so the ship, the partner's pad, the moon and the foundry slide past each other.
  A hand on the ship stills it, and ship and lens are home within a second of letting go. The crew
  works the ship: the dish searches the sky, the guns track, the bells swing through
  their stops, and the pilot looks down at the panels, over a shoulder and up at the
  viewer (`LOOKS_ROUND`). The pads are at work while the pilot chooses (`IDLE` in
  `stageScene.ts`): steam vents, a welder's arc lights the hull and drops sparks
  on the deck, and a freighter passes far off. Every eight seconds or so something
  larger moves the whole shot: in turn, the foundry's melt flares and washes the
  hull and the floor in its light, and the partner's ship lifts off its pad, hangs
  on its jets and sets down.
- **Title sky.** The stage paints its own sky in both renderers
  (`stageSky.ts`): nebula in the identity colors with dark dust lanes, thickest
  over the horizon, and one great moon, lit from the upper left, whose night
  side burns with contour lines. It stays darker than the hero's lit planes.
- **Launch.** Two shots with one cut, on the frame the throttle goes home. On the press the lens
  pushes in on the canopy from high above and ahead, over the panel's hood to the crew's hands. The crew read the panel, then look up and ahead so the visors carry it through the hold.
  The lens is never square to a visor and never nearer than the crew's detail holds, with the Hauler's bumper out of the shot, and rides there while the stage dims and the hand shoves the throttle home.
  The hull stays lit, and its edges read to the last frame. The cut lands on dark
  bells, the ship up off its pad with its engines to the lens, low behind one shoulder and close, in
  silence. A coal-red glow catches deep in the main bell, the side bells follow, and all go white
  together on the sound's hit, 0.4 s after the cut (`catches`, `hit`): the peak is never the first frame.
  The blast throws the lens back, and from there the hull only ever shrinks: no hover, no hang. **Ignition is light, not a
  picture of fire:** a small white-hot core at each bell falls through orange to deep red within
  about a hull length (`stageFire.ts`), in thin, clear plumes with the pad and hull readable behind
  them. Each bell is full of its own light, never cut off by its wall. The air behind goes deep red,
  not yellow, and a few soft ember and rose discs drift in the lens. After the first instant fire covers at most a quarter of the frame, and it never hides or
  bleaches the hull, on the hit's own frames too (`LIT_MOST`): teal keeps its hue in the body and warms toward cream and gold only at its rim.
  The burst sweeps orange light over the hull, the pad, the smoke and the partner's ship, throws the
  hull's hard shadow across the pad, then eases. The hit kicks the lens and drives a ring of light
  and a ring of dust out over the deck; smoke rolls off its edge and the air shimmers over it
  (`stageShimmer.ts`), under the hull and never across it.
  The jets stay tapered and flickering, with shock diamonds, in true perspective past the lens; fine sparks of several sizes and speeds bounce off the
  deck and cool from white to red, and hot gas stands in front of its own smoke. The hit glows round the
  bells for a few frames, but no full-screen flash or tint ever stands in for
  that light, and every gradient is dithered. The ship strains against the pad,
  then shoots away; the camera turns after it and falls in close behind, the ship
  in the middle of the shot, through rocks that whip past close by and catch
  the fire's light, streaks, dust and nebula in cool colors, under a light rumble, into
  the clouds, and onto play's own view. The clouds are three decks of lit cloud banks
  hung over the floor at their own heights (`stageVeil.ts`): moonlit blue-white above,
  deep blue in their own shade, amber over Town Square's fire. They slide past at their
  own speeds, take the ship's shadow and the light of its jets, turn a bright edge to the key, roll off
  before white, and part from round it with torn edges, the low
  deck first. Torn wisps stream between the ship and the lens, thinnest over the hull, and one
  blurred rock whips by: this is the fastest part of the trip. The banks never smear, and no hole shows bare black before play is under it. The partner's ship flies on the pilot's wing, on phones
  too, and never crosses the hero; it peels away as play's world comes up. Town
  Square's fire rises ahead of the ship as it nears, and the ship keeps
  its speed until it stands on its bells and brakes over its spot, throwing dust out
  round it. **One hull flies the whole way:** play's hull is baked from the same model,
  and the stage brings its own down onto play's size, heading, place and light, then
  gives way to play's there within a tenth of a second, inside the touchdown flash (`TOUCHDOWN`).
  The two match in place, size, light side and value, so the flash hides a seam and never a
  different ship. Touchdown is play's: a ring of light and swell runs out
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
  17 draw calls per frame, plus four small ones per hero hull (its shadow, its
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
- **Hero hulls.** The crew's ships never take the governed scale. A hull and its fitted
  modules are baked in a worker (`shipBake.worker.ts`) into four 512-texel pictures: paint
  and coverage; crew share, gloss, metal and glass; normal and height; fire light and open
  sky, which also names the module each texel belongs to. The pilot's own hull is baked before
  any other, once the title is dressed or they enter, and again with each part they fit, and the
  title and the hangar's doors wait for it: the pilot never sees their ship in another hull, and a bake that fails is
  told as an error. A crewmate's refit is asked for while they are still well off screen; until it
  is ready they fly the stock hull. Each frame every
  ship near the view, your own first, is lit from its pictures into its own tile at up to three times
  the canvas's pixels (`shipLight.ts`), then laid over the finished world as one filtered quad,
  your own hull last. A rolled hull is found by marching the height picture, so its parts
  hide one another. The Canvas 2D twin lights the same pictures by the same rules on the
  processor, a few poses a second.
- **Showing a refit.** As control returns after a launch or a docked refit, one bar of light runs
  over the parts just fitted and the engines flare once (`REFIT_SHOWN`); not with Motion off.
- **Refits in flight.** Sixteen refits are kept, the longest unflown given up first. One scale
  draws every fit that stays inside its stock hull's reach. The exhaust, the muzzle fire and
  their light on the plating follow the bells and barrels found on the fitted modules.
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
- Mixed visual languages: anything left in, or drawn anew in, the retired
  outline look

## Lit or line

Each piece below is drawn lit or as a line. No automated test guards how any piece
draws: the scenario suites read what the canvas draws from the frames the server
sends, never from pixels or the renderer's draw list, because what a GPU, driver
or the Canvas 2D twin rasterizes differs by machine. Check a changed piece in the
manual browser sanity check ([tests/AGENTS.md](../tests/AGENTS.md)) at desktop
and phone widths, on the WebGL2 renderer and on the Canvas 2D twin.

| Piece                       | Lit or line                                        |
| --------------------------- | -------------------------------------------------- |
| Mineral Scan view           | Lit (the same scene, wider zoom)                   |
| Contour floor               | Line                                               |
| Scout and Hauler models     | Lit                                                |
| Rocks by mineral            | Lit                                                |
| Weapons                     | Lit core, glow                                     |
| Ship death                  | Lit debris                                         |
| Tow cable                   | Line                                               |
| Furnace and Town Square     | Lit hearth, deck, docking arms, kerbs and conduits |
| Pickups and EO satellites   | Lit                                                |
| Tools, scan and surge rings | Line, emissive                                     |
| Creatures                   | Lit bodies, line legs                              |
| Remains                     | Line                                               |
| Boundary wall               | Line, emissive                                     |
| HUD and radar               | Lit panels, line marks                             |
