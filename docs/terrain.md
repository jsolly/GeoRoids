# Contour travel

The arena contains a seeded heightfield of hills, valleys, and saddles. Smooth multi-scale noise and Gaussian landmarks create the contour geometry used by ships and spider feet. The displayed contours and travel gradient use the same heightfield; there is no separate physical elevation remapping. Height is an internal geometry value with no elevation labels; the floor's look below only tints by it. Spider influence can still turn nearby segments red.

Ships gain speed when their heading follows the local contour tangent, in either direction. The bonus scales with gradient strength and squared tangent alignment. Crossing perpendicular to the lines keeps normal cruise; the flat starter area has no bonus. There is no climb penalty, downhill drift, or terrain force on stationary ships. Local pilots and their server movement validation share the same contour field and speed ceiling. Both kits share the same baseline regardless of cargo or saved hull mass. Contour Lock catches a nearby visible line and follows its curves at stronger speed without charge or cooldown. Steering input is ignored while locked; the pilot must use the lock control again to release. Physical contact also releases the lock, even when hull protection prevents damage. Lasers pass through invulnerable hulls without releasing the lock.

A longer curved contour route can compete with a shorter direct crossing. Laser motion is unchanged, and short contour highlights under shots remain decorative.

`shared/passages.ts` preserves the two seeded warped families of interconnected cuts as geometry only. Their smooth proximity profile reshapes the heightfield used by both contour extraction and travel; the starter area and world edge smoothly disable these cuts. There is no separate passage speed multiplier or route membership. Existing seeds and saved progress remain unchanged.

`shared/boundary.ts` owns the frozen circular world bounds, ship boundary checks,
asteroid pose admission, and swept laser impacts. Asteroid drift uses
`WORLD.radius` directly; it has no separately configurable field radius.

`shared/heightfield.ts` defines the seeded heightfield and sampled gradient. `terrainConfig.ts` controls feature size, contour density, and travel strength. `terrainTravel.ts` calculates the shared travel velocity. The room seed in snapshots keeps clients and the server on the same terrain: `shared/terrainField.ts` holds that seeded field for both sides, and the client derives contour patches from it in `src/physics/terrain/terrainSession.ts`, discarding them when a reconnect applies a different seed. The homepage uses a fixed terrain preview with denser, muted lines and no stars.

The floor (`src/rendering/scene/floorLook.ts`, drawn by both the WebGL2 renderer and its Canvas 2D twin) marches each patch's lockable levels and, from the same height grid, a hairline halfway between each pair (`marchHeightGrid` with phase 0.5). Hairlines are drawn faint and glowless and never reach Contour Lock or hops, which read only `getTerrainContours`. Each cell visits only the levels its corners span, so marching costs the grid plus the lines rather than grid times levels. The patch's heights are baked once, with the patch (usually in its prefetch), into a floor tint: elevation, a hillshade lit by the scene's key light, and a world-fixed nebula haze; star dust is hashed per world cell. Contour Lock lights the caught level around the ship on the frame the lock lands, pulses out along it and fades over a quarter second on release; streamlines trail a riding ship along the path it flew, sampled by distance so a ship turning in place leaves none, and fade within half a second.

No automated test covers terrain, contour, the floor's look, Contour Lock's light, streamlines or homepage terrain now: a scenario never reads pixels (`tests/AGENTS.md`), so these are judged by eye at desktop and phone sizes. Desktop/mobile contour travel is a manual observation.

Deploy both the Vercel client and Railway server. Both import this terrain model, so a client-only release leaves them using different physics.
