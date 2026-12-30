# GeoRoids art canon

[`style-guide.md`](style-guide.md) is the canon: flat-plane top-down play with
lit, faceted, slightly dimensional objects, the kept identity colors, the one
shading model and the renderer rules. [`cooperative-ships.md`](cooperative-ships.md)
covers the two player kits, Scout and Hauler, and
[`eo-satellites/roster-and-briefs.md`](eo-satellites/roster-and-briefs.md) the
six Earth-observation pickups.

## Silhouette packs

`src/entities/ship/hullOutlines.ts` traces the hangar yoke and delta-wing
drawings. The two `ships-v2/*.svg` files and the runtime use those contours.
The six EO SVGs and `eo-satellites/runtime-contact.png` derive from
`src/entities/satellite/eoOutlines.ts`. The mineral SVGs and
`personality-roids/runtime-contact.png` keep the shapes of the retired outline
rocks; the game now draws carved bodies (`src/rendering/scene/rockForms.ts`).
The ship and pickup SVGs are silhouette and hit-shape references; the lit look
comes from the renderer, not from the files.

## History

The source pack was recovered from Game Director on September 7, 2026. Its ZIP
SHA-256 is `33ba9fd279504d8862fadb3bc7b5add13a4abf8f2a4fc32ea2a36dfd47c01bb2`,
and the ZIP keeps its exact bytes. Its outline-era prompt sheets, palette notes
and acceptance record were retired with that look; Git history keeps them.
`reviews/`, the v1 ship sheets, the UFO files and `gauntlet/progress.md` are
screenshots and logs of the retired look, not instructions.
