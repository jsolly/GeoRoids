# GeoRoids cooperative ships

The playable roster is Scout and Hauler. Scout uses the delta-wing
scout with a forward dish; Hauler uses the cargo yoke with twin towers
and two engine bells. Runtime and SVG geometry live in
`src/entities/ship/hullOutlines.ts`.
The silhouette pack is `georoids-art/ships-v2/{scout,hauler}.svg`.
Each lit hull model is assembled over that outline (`src/rendering/scene/shipModels.ts`)
and lit as the [art canon](style-guide.md) describes: crew-colored paint over steel
frames and dark insets, ceramic nose cones and caps, a glass canopy or cab, and
recessed engine bells. The Scout is a capsule fuselage between two nacelles on its
delta wing, with barrels in the wing roots; the Hauler is a cargo barge trussed to
two armored towers, each with an outboard engine. The Scout's outer wing panels and
nacelle bands and the Hauler's tower panels and engine bands are enamelled in the
pilot's callsign color, so two teammates differ without their labels. Scout
play-scale is `SHIP.SIZE` (76 world units, about 76 px at zoom 1 on a
1440x900 screen); the Hauler is 96, about 1.25 times that. `hullRadiusForKit` (half the kit `size`) is the one hit circle for
draw, collision and latch, and the lit hull's farthest point sits on it
([one shape per body](style-guide.md#one-shape-per-body)).

| Kit | Hull | Role |
| --- | --- | --- |
| Scout | Delta-wing scout with a forward dish | Nimble exploration and radar mineral scan |
| Hauler | U-shaped cargo yoke with twin towers | Tow cargo to furnaces; stronger mining lasers |

All players share one crew. Ownership colors identify the
local pilot (teal) and other players (sky). Kit silhouettes identify
their jobs. There are no faction marks or enemy colors on the crew scoreboard.

## Harpoon (Hauler only)

- Only the Hauler kit may activate or draw harpoon
- Latch one nearby rock (forward hemisphere preferred, else nearest in range)
- Preserve cable length and tow the rock; press E again to release
- Deliver to a revealed furnace for shared Hauler and Scout rewards
- Tether VFX is Hauler only — cream line `#E8D5A3` + amber tip `#FDE68A`
- Never draw the cream harpoon cable on Scout

See `shared/shipAbilities.ts` for the shared rules, `src/entities/ship/harpoonField.ts`
for the client asteroid field, and `drawHaulerHarpoonVfx` in
`src/entities/ship/shipRenderer.ts`.

## Scout scan

Surveyed radar asteroids share one rock mark drawn in their mineral color. The active scan shows a hull ring and clears shared fog farther than
passive exploration. The local radar shows nearby contacts; the full-screen
universe map shows revealed furnaces and valuable drops across the world.

## EO satellite pickups

The six collectible hulls use the hardware outlines in `eo-satellites/`: Landsat 7, Terra, Aqua, GOES-16, ENVISAT and WorldView-3. Their common neutral lilac hull (`#C4B5FD`) distinguishes them from crew ships. Geometry lives in `src/entities/satellite/eoOutlines.ts`; the SVGs use the same paths. The runtime treats these as orbiting pickups rather than firing NPCs.

The source pack contained briefs but no EO vector assets. Codex completed the hardware drawings from those briefs during the September 7 takeover. The recovered UFO discs are historical references and are not the active renderer.

## Mineral asteroids

Ice has clean crystal facets and straight spreading shards. Metal has compact plated facets, survives three Scout shots or two Hauler shots, shows progressive cracks and yields a denser shard. Rubble has a broken perimeter and separates into three unequal fragments when large enough. Fragment size and the field cap bound growth. Each material is lit in its mineral color from the [art canon](style-guide.md): cyan ice, gold metal, orange rubble and violet crystal. All remain readable beneath the survey overlay.

`personality-roids/` contains the matching SVGs and a play-scale contact sheet. The server owns composition, health, fragments and rewards; clients render the same material after join or reconnect.
