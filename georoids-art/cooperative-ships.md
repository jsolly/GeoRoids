# GeoRoids cooperative ships

The playable roster is Scout and Hauler. Scout uses the delta-wing
scout with a forward dish; Hauler uses the cargo yoke with twin towers
and two engine bells. Runtime and SVG geometry live in
`src/entities/ship/hullOutlines.ts`.
The silhouette pack is `georoids-art/ships-v2/{scout,hauler}.svg`.
The lit hull is not drawn from that outline: it is the hangar's own hero model
(`scripts/models/play/`) with the pilot's fitted modules, seen from straight above
(`src/rendering/scene/shipBake.ts`) and
lit as the [art canon](style-guide.md#crew-hulls) describes. Its painted plates take the pilot's
callsign color, so two teammates differ without their labels. The Scout
is `SHIP.SIZE` (76 world units) across and the Hauler 96, about 1.25 times that; the
[camera](style-guide.md#camera-and-space) says how large that is on a screen. `hullRadiusForKit` (half the kit `size`) is the one hit circle for
draw, collision and latch, and the lit hull's farthest point sits on it
([one shape per body](style-guide.md#one-shape-per-body)).

| Kit    | Hull                                 | Role                                          |
| ------ | ------------------------------------ | --------------------------------------------- |
| Scout  | Delta-wing scout with a forward dish | Nimble exploration and radar mineral scan     |
| Hauler | U-shaped cargo yoke with twin towers | Tow cargo to furnaces; stronger mining lasers |

All players share one crew. Ownership colors identify the
local pilot (teal) and each other player, one color apiece. Kit silhouettes identify
their jobs. There are no faction marks or enemy colors on the crew scoreboard.

## Harpoon (Hauler only)

- Only the Hauler kit may activate or draw harpoon
- The line flies out where the ship aims and holds the first rock or spider it meets; a miss reels back
- The cable is a damped spring: cargo swings, settles and holds the Hauler back; press E again to release
- Deliver to a revealed furnace for shared Hauler and Scout rewards
- Tether VFX is Hauler only — cream line `#E8D5A3` + amber tip `#FDE68A`
- Never draw the cream harpoon cable on Scout

See `shared/shipAbilities.ts` for the shared rules, `src/entities/ship/harpoonField.ts`
for the client asteroid field, and `drawHaulerHarpoonVfx` in
`src/entities/ship/shipRenderer.ts`.

## Scout scan

Surveyed ore wears a cut gem in its mineral's color on the radar. The active scan widens the camera to its range and clears shared fog farther than
passive exploration. The local radar shows nearby contacts; the full-screen
universe map shows revealed furnaces and valuable drops across the world.

## EO satellite pickups

The six collectible hulls use the hardware outlines in `eo-satellites/`: Landsat 7, Terra, Aqua, GOES-16, ENVISAT and WorldView-3. Their common neutral lilac hull (`#C4B5FD`) distinguishes them from crew ships. Geometry lives in `src/entities/satellite/eoOutlines.ts`; the SVGs use the same paths. The runtime treats these as orbiting pickups rather than firing NPCs.

The source pack contained briefs but no EO vector assets. Codex completed the hardware drawings from those briefs during the September 7 takeover. The recovered UFO discs are historical references and are not the active renderer.

## Mineral asteroids

The [art canon](style-guide.md#identity-colors) describes each mineral's shape and light: a berg of deep blue ice, a hammered gold nugget, a charcoal lump with molten seams and a cluster of violet spars. Metal takes three Scout shots or two Hauler shots, fissures as it fails and yields a denser shard. Large rubble separates into three unequal fragments. Fragment size and the field cap bound growth. All remain readable beneath the survey overlay.

`personality-roids/` keeps the retired outline rocks as SVGs, with a play-scale contact sheet. The server owns composition, health, fragments and rewards; clients render the same material after join or reconnect.
