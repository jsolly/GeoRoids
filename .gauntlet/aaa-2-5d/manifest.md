# Judge bundle manifest: Georoids AAA 2.5D overhaul (lead only)

Lead-only index. Never pass this file, folder names or file names to a blind critic.

| Path or URL | Role | Source | What it shows | What John likes |
| --- | --- | --- | --- | --- |
| `references/cygni/` | reference | [CYGNI: All Guns Blazing](https://store.steampowered.com/app/1248080/CYGNI_All_Guns_Blazing/) (KeelWorks, 2024) | Gameplay frames: detailed lit ships, layered explosions, dense effects | The overall look; "best-looking shoot 'em up" level of lit ships and explosions |
| `references/sky-force-reloaded/` | reference | [Sky Force Reloaded](https://store.steampowered.com/app/667600/Sky_Force_Reloaded/) (Infinite Dreams) | Gameplay frames: top-down, crisp shaded ships, bright readable effects, mobile-grade performance | The look; clean top-down depth that stays readable |
| `references/starblast/` | reference | [Starblast.io](https://starblast.io/) | Browser gameplay: three.js low-poly lit ships, top-down camera, asteroid mining | Browser anchor: proves the depth level runs in a tab; flat-plane play with lit 3D-ish ships |
| `references/georoids-baseline/` | baseline (ours, current) | Local build of `main` at `353f98f` | Desktop and mobile: title, in-game after Enter Universe, combat (Hauler on desktop, Scout on mobile) | The thing to beat. Keep its signature elements |
| `mockups/in-game-scout-on-contours.webp` | mockup | John's Grok Imagine run | Scout in a gold selection ring on a glowing blue contour floor; faceted crystal rocks lit by mineral color; AI Worker; red vector spider nest; furnace bottom-left; settlement HUD | Closest to the in-game target: vector contours kept, objects lit and faceted |
| `mockups/town-square-in-game.webp` | mockup | John's Grok Imagine run | Town Square as thin lit vector spokes with golden flame; orange conduits; mineral crystals; detailed furnace | In-game hub look: vector structure plus lit objects |
| `mockups/town-square-illustrated.webp` | mockup | John's Grok Imagine run | Illustrated top-down hub, furnaces on orange conduits, reflective rock cluster bouncing a laser, crew-bridge streaks | Clean illustrated readability; mineral colors |
| `mockups/haulers-towing-to-furnace.webp` | mockup | John's Grok Imagine run | Teal and blue Haulers towing glowing-vein rocks into a ringed furnace; explosion; key-hint HUD | Lit ships, tow lines and explosion energy (more painterly than the target depth) |
| `mockups/title-hangar.webp` | mockup | John's Grok Imagine run | Gold-and-teal title panel, Scout and Hauler cards with stat bars, contour background, furnace emblem | Title and menu direction |
| `feel.md` | spec | Derived from the current camera and juice code plus the reference games | Presentation-only feel: hard checks and tunable timing ranges | John asked for help telling the loop how it should feel and move |
| `mockups/motion/` | mockup (slot) | John's Grok Imagine animations, if made | Intended motion | - |
| `inputs/feel-notes.md` | input (slot) | John's words, if written | How flying should feel | His words win over `feel.md` |

Status: `references/cygni/`, `references/sky-force-reloaded/` and `references/starblast/` are captured by the lead at loop start (public commit approved by John).
