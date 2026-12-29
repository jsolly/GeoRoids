# Feel spec: Georoids AAA 2.5D overhaul

The server is in scope (John, 2026-12-11), so feel covers both the authoritative simulation and its presentation. Today the camera is locked dead-center on the ship at 1:1 with no lag, lead, zoom or shake (`src/rendering/playfieldCamera.ts`), and impacts use a short ease-out pop (`src/rendering/vectorJuice.ts`). Below, presentation targets sit on top of whatever the simulation becomes.

The ranges are starting targets. The lead tunes inside them against recorded reference clips; a critic who wants a value outside a range has to show the clip that justifies it.

## Hard checks (pass or fail)

1. **Input stays instant.** Steering, fire and tool presses show on screen in the same frame they do today; no added smoothing on the local ship's heading or position.
2. **Reduced motion.** With the OS "reduce motion" setting on, or the in-game setting off, camera shake, zoom pulses and hit-stop are off and nothing else breaks.
3. **Nothing hides danger.** Effects never cover an incoming rock, ricochet, spider or the boundary wall for more than one frame at full opacity.
4. **The ship stays readable.** The local ship never leaves the central 30% of the screen and is never drawn under an effect.
5. **Multiplayer stays in sync.** Every pilot in a co-op session sees the same rocks, debris that matters, tows and deliveries; the local ship's prediction never visibly snaps or rubber-bands at 150 ms latency with 2% packet loss.

## Targets (tune within range)

| Moment | Target |
| --- | --- |
| Camera follow | Soft lag of 60–120 ms, settling without overshoot |
| Camera lead | Looks ahead along velocity by 8–15% of the short screen side at cruise speed |
| Speed zoom | Pulls out 5–12% at top speed or on contour lock, eases back over 400–800 ms |
| Laser fire | Muzzle flash 40–80 ms; tracer glow fades in 120–250 ms |
| Hit on a durable rock | Spark burst plus a flash on the hit facet within 1 frame; flash 50–100 ms |
| Rock break | Visual-only hit-stop on the rock (not the sim) of 30–60 ms, then faceted fragments and dust living 400–1200 ms |
| Big break or towed-rock smash | Camera shake 6–16 px peak, 150–350 ms, fast decay, direction from the impact; layered explosion: white flash, fireball, shockwave ring with screen distortion, sparks, curling smoke, tumbling debris |
| Laser hit on a spider or ship | Impact flare and spark spray along the reflected angle within 1 frame; small 2–4 px shake for the local pilot only |
| Own ship takes damage | Hull flash, 6–12 px directional shake, brief chromatic or vignette pulse (off under reduced motion) |
| Tow attach | Cable snap with a 60–120 ms tension pulse; cable sags and swings with the cargo |
| Furnace delivery | Intake swallow 300–600 ms, flame flare, reward pop synchronized with sound |
| Ship death | Short slowdown of effects only (never the sim) 150–300 ms, then breakup with lingering embers |
| Contour lock | Lines brighten under the ship within 1 frame; streamlines trail and fade over 300–600 ms |
| Ship tilt | Bank toward the turn by 10–25 degrees of visual roll; hull lighting follows |
| Engine trail | Grows with thrust, 200–500 ms tail, colored by crew color |
| Hangar exploded view | Modules fly apart along their mount axes in 400–700 ms with stagger and slight overshoot; hovering a part lifts and lights it; reassembly snaps in 250–450 ms with a click, flash and small shake; the hull drops on its struts within 60 ms of the last seat and comes back up once by 450 ms |

## Physics

John wants advanced physics, and the server is in scope. Put physics that changes play (momentum, collisions, mass, towing forces, fragments that can hit things) in the authoritative simulation, and purely visual physics on the client. Either way:

- Debris and fragments are rigid bodies with mass, spin and drag; they bounce off rocks and ships, then settle and fade.
- Tow cables simulate as a spring rope: slack sags, taut cables stretch and twang, and cargo swings on it.
- Sparks, embers and dust collide with nearby hulls and rocks and get pushed by explosion shockwaves and engine wash.
- Engine trails and smoke curl and drift, and bend around the ship's turn.
- Rocks wobble and flash when hit, and fragments inherit the parent rock's spin and velocity.

## Slots for John

- `mockups/motion/gemini-gameplay-motion.mp4` (10 s) is John's target for juice: a Hauler trading lasers with a spider, impact sparks, a big icy burst with tumbling debris and curling engine smoke. It shows intended energy, not exact timings or camera tilt.
- `inputs/feel-notes.md` holds John's own words on how flying should feel, if he writes them. His words win over this table.
