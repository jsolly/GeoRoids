# Judge bundle manifest: Georoids AAA 2.5D overhaul (lead only)

Lead-only index. Never pass this file, folder names or file names to a blind critic.

| Path or URL | Role | Source | What it shows | What John likes |
| --- | --- | --- | --- | --- |
| `references/cygni/` | reference | [CYGNI: All Guns Blazing](https://store.steampowered.com/app/1248080/CYGNI_All_Guns_Blazing/) (KeelWorks, 2024) | Gameplay frames: detailed lit ships, layered explosions, dense effects | The overall look; "best-looking shoot 'em up" level of lit ships and explosions |
| `references/sky-force-reloaded/` | reference | [Sky Force Reloaded](https://store.steampowered.com/app/667600/Sky_Force_Reloaded/) (Infinite Dreams) | Gameplay frames: top-down, crisp shaded ships, bright readable effects, mobile-grade performance | The look; clean top-down depth that stays readable |
| `references/starblast/` | reference | [Starblast.io](https://starblast.io/) | Browser gameplay: three.js low-poly lit ships, top-down camera, asteroid mining | Browser anchor: proves the depth level runs in a tab; flat-plane play with lit 3D-ish ships |
| `references/starfield-ui/ship-systems.webp` | reference (UI only) | Starfield (Bethesda, 2023), John's screenshot | Ship systems screen: big lit ship model on a measured grid with FORE/PORT axis labels, system power bars, ship overview stats, key hints | The ship inventory screen's juice: hero ship model, measured grid, crisp stat panels. Inspiration, don't copy |
| `references/starfield-ui/inventory-item-preview.webp` | reference (UI only) | Starfield, John's screenshot | Inventory list with a large lit item preview and stat deltas in green/red arrows | Equipment list, item preview and compare-to-equipped deltas |
| `references/georoids-baseline/` | baseline (ours, current) | Local build of `main` at `353f98f` | Desktop and mobile: title, in-game after Enter Universe, combat (Hauler on desktop, Scout on mobile) | The thing to beat. Keep its signature elements |
| `mockups/in-game-scout-on-contours.webp` | mockup | John's Grok Imagine run | Scout in a gold selection ring on a glowing blue contour floor; faceted crystal rocks lit by mineral color; AI Worker; red vector spider nest; furnace bottom-left; settlement HUD | Closest to the in-game target: vector contours kept, objects lit and faceted |
| `mockups/town-square-in-game.webp` | mockup | John's Grok Imagine run | Town Square as thin lit vector spokes with golden flame; orange conduits; mineral crystals; detailed furnace | In-game hub look: vector structure plus lit objects |
| `mockups/town-square-illustrated.webp` | mockup | John's Grok Imagine run | Illustrated top-down hub, furnaces on orange conduits, reflective rock cluster bouncing a laser, crew-bridge streaks | Clean illustrated readability; mineral colors |
| `mockups/haulers-towing-to-furnace.webp` | mockup | John's Grok Imagine run | Teal and blue Haulers towing glowing-vein rocks into a ringed furnace; explosion; key-hint HUD | Lit ships, tow lines and explosion energy (more painterly than the target depth) |
| `mockups/title-hangar.webp` | mockup | John's Grok Imagine run | Gold-and-teal title panel, Scout and Hauler cards with stat bars, contour background, furnace emblem | Title and menu direction |
| `mockups/in-game-scout-scan-contours-2.webp` | mockup | John's Grok Imagine run | Scout with long engine trail and scan cone over faint contours; mineral crystals glow by color; red vector spider web | In-game look: crystals, trails, vector spider |
| `mockups/in-game-hauler-spider-combat.webp` | mockup | John's Grok Imagine run | Hauler firing at a spider in a red web; laser trails and impact sparks; lit furnace; vector reflective rocks | Combat juice and effect energy |
| `mockups/town-square-spokes-lit.webp` | mockup | John's Grok Imagine run | Town Square as lit 3D spokes and golden core, ships docking | Lit hub richness (deeper than the target depth) |
| `mockups/title-contour-field-bg.webp` | mockup | John's Grok Imagine run | Current title panel over a glowing contour-river asteroid field with 3D ships | Title background energy; 3D ships in the backdrop fit the menu stage |
| `mockups/title-hangar-car-hauler-OFF-TARGET.webp` | mockup | John's Grok Imagine run | Glossy hangar; 3D Scout and Hauler on lit pedestals; Hauler drawn as a ground vehicle | Menu-stage direction (John, 2026-12-15): 3D lit ships on pedestals in perspective are on target for the title, plus the gold logo and button polish. Still off-target: the Hauler as a car, photoreal rocks and the painted city |
| `mockups/motion/gemini-gameplay-motion.mp4` | mockup (motion) | John's Gemini video, re-encoded to 720p | 10 s: Hauler vs spider, lasers, impact sparks, big icy burst, tumbling debris, curling smoke | Juicy effects, advanced-looking physics, screen shake |
| `feel.md` | spec | Derived from the current camera and juice code plus the reference games | Presentation-only feel: hard checks and tunable timing ranges | John asked for help telling the loop how it should feel and move |
| `inputs/feel-notes.md` | input (slot) | John's words, if written | How flying should feel | His words win over `feel.md` |

Status: `references/cygni/`, `references/sky-force-reloaded/` and `references/starblast/` are captured by the lead at loop start (public commit approved by John).
