# Feel spec: Georoids AAA 2.5D overhaul

Presentation feel only. Flight physics, turn rates, speeds, hit sizes and every other rule stay where they are: the server owns them. Today the camera is locked dead-center on the ship at 1:1 with no lag, lead, zoom or shake (`src/rendering/playfieldCamera.ts`), and impacts use a short ease-out pop (`src/rendering/vectorJuice.ts`). Everything below is new presentation on top of the same simulation.

The ranges are starting targets. The lead tunes inside them against recorded reference clips; a critic who wants a value outside a range has to show the clip that justifies it.

## Hard checks (pass or fail)

1. **Input stays instant.** Steering, fire and tool presses show on screen in the same frame they do today; no added smoothing on the local ship's heading or position.
2. **Reduced motion.** With the OS "reduce motion" setting on, or the in-game setting off, camera shake, zoom pulses and hit-stop are off and nothing else breaks.
3. **Nothing hides danger.** Effects never cover an incoming rock, ricochet, spider or the boundary wall for more than one frame at full opacity.
4. **The ship stays readable.** The local ship never leaves the central 30% of the screen and is never drawn under an effect.
5. **Same rules.** `server/`, `server.ts`, `shared/` and `shared-types.ts` keep the same simulation and protocol behavior; any change there is presentation-neutral and called out.

## Targets (tune within range)

| Moment | Target |
| --- | --- |
| Camera follow | Soft lag of 60–120 ms, settling without overshoot |
| Camera lead | Looks ahead along velocity by 8–15% of the short screen side at cruise speed |
| Speed zoom | Pulls out 5–12% at top speed or on contour lock, eases back over 400–800 ms |
| Laser fire | Muzzle flash 40–80 ms; tracer glow fades in 120–250 ms |
| Hit on a durable rock | Spark burst plus a flash on the hit facet within 1 frame; flash 50–100 ms |
| Rock break | Visual-only hit-stop on the rock (not the sim) of 30–60 ms, then faceted fragments and dust living 400–1200 ms |
| Big break or towed-rock smash | Camera shake 4–10 px peak, 150–300 ms, fast decay; layered explosion: flash, fireball, sparks, smoke, debris |
| Tow attach | Cable snap with a 60–120 ms tension pulse; cable sags and swings with the cargo |
| Furnace delivery | Intake swallow 300–600 ms, flame flare, reward pop synchronized with sound |
| Ship death | Short slowdown of effects only (never the sim) 150–300 ms, then breakup with lingering embers |
| Contour lock | Lines brighten under the ship within 1 frame; streamlines trail and fade over 300–600 ms |
| Ship tilt | Bank toward the turn by 10–25 degrees of visual roll; hull lighting follows |
| Engine trail | Grows with thrust, 200–500 ms tail, colored by crew color |

## Slots for John

- `mockups/motion/` holds John's Grok Imagine animations of his target images, if he makes them. They show intended motion, not exact timings.
- `inputs/feel-notes.md` holds John's own words on how flying should feel, if he writes them. His words win over this table.
