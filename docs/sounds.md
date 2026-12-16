# Sound design

Every shipped sound effect and every bar of music is original GeoRoids
synthesis, rendered offline by `scripts/sounds/` and covered by the repository's
Apache-2.0 license. No sample pack, external service or runtime CDN is involved.

## Offline pipeline

```sh
npm run sounds:generate                            # render every asset into public/audio
npm run sounds:generate -- --only laser-scout,title
npm run sounds:generate -- --verify                # re-render; fail on any byte change
npm run sounds:generate -- --wav /tmp/georoids-wav # also write float WAVs to audition
```

| Module | Role |
| --- | --- |
| `scripts/sounds/dsp.ts` | Seeded RNG, oscillators, noise, biquads, envelopes, stereo widening, short algorithmic reverb, feed-forward compressor, look-ahead limiter |
| `scripts/sounds/instruments.ts` | Reusable layers: transients, bodies, tails, sub-bass drops, plucks, pads, drums |
| `scripts/sounds/sfx.ts` | One recipe per effect asset; each variant uses its own seed |
| `scripts/sounds/music.ts` | Title theme, the four score stems and the chord-matched stingers |
| `scripts/sounds/loudness.ts` | ITU-R BS.1770 K-weighted loudness (integrated and momentary maximum) |
| `scripts/sounds/generate.ts` | Renders, normalizes, limits and encodes every asset in `src/audio/soundBank.ts` |

Synthesis is plain arithmetic with seeded randomness, and the encoder is LAME
compiled to WebAssembly (`wasm-media-encoders`), so the output bytes are the same
on Linux, macOS, Windows and CI. Assets are 48 kHz stereo VBR MP3 at
`public/audio/sfx/<id>-<variant>.mp3` and `public/audio/music/<id>-<variant>.mp3`.

Each effect is stacked the way a sound designer would build it: a bright
transient for the attack, a pitched or noisy body, a filtered tail, a sub-bass
drop under big events, stereo width and a short room. Physical impacts are not
baked into one file: they ship as separate layers that the game assembles per
event (see [Layered impacts](#layered-impacts)), so a break, a towed-rock smash
and a hull hit are different sets of sounds rather than one recipe at three
levels. No effect is compressed: each keeps the decay it was built with, so
a hit is loudest on its first frames and its body, blast and sub fall about
10 dB within 200 ms (a held-up body made every break a one-second plateau in
the mix). Stingers pass a gentle compressor (10 ms attack, 3:1) that thickens
the chord and keeps its swell. Loudness is normalized before
encoding: one-shots to a momentary maximum of -15 LUFS, ship loops to -18 LUFS,
the four score stems together to -15 LUFS integrated (so their balance survives)
and stingers to -13 LUFS, with a -1.2 dBFS ceiling enforced by the limiter.
The score stems are also high-passed at 100 Hz (24 dB per octave) before they
are levelled, and the cruise pad carries no sustained sub at all (the pulse
stem's moving bass brings weight only when play heats up), so the music never
holds a drone under the bar: the low end belongs to impacts, and a smash's sub
is not buried in the bass line. The same rule holds for effects (`lowEndFloor`
in `generate.ts`): the impact sub, the blast, the hull plate, the furnace's
swallow and a parting tow line keep everything above 40 Hz, mining chips and
material bodies keep a little punch above 70 Hz, and every other one-shot
(crack, debris, shatter, shots, tow launch and latch, pickups, contour, the
interface) is cut at 110 Hz, so a run of chips or a cable latch never piles up
a sub block. The engine loops sit above 75 Hz (Hauler) and 95 Hz (Scout) and
the tow strain above 90 Hz, so the low end is quiet until something breaks.
The impact sub drops from 84-100 Hz to 41-54 Hz rather than gliding below
40 Hz, where small speakers play nothing and the subsonic clean-up would remove
it, and is saturated a little so a phone speaker hints at it through its
second harmonic.

`src/audio/soundBank.ts` is the catalog: every asset id, its kind (one-shot,
loop or stinger) and its variant count, plus the score's tempo, bar length and
chord progression, which the renderer and `src/audio/music.ts` share. Adding an asset means a
catalog entry plus a recipe, then rendering only that id with `--only`.
`scripts/assets/references.ts` reads the same catalog, so the static-asset
manifest (`npm run assets -- inventory`) follows it.

## Playing sounds

Gameplay code never touches Web Audio directly. It names a cue:

```ts
import { playCue } from '../audio/soundEngine';

playCue('rock-break', { at: rock.position, material: rock.material });
playCue('shot', { at: laser.position, kit: ship.kitId });
playCue('launch-ignition');
```

`src/audio/cues.ts` maps each cue to its asset or its `layers` (either may
depend on the mineral, hull or impact intensity), bus, level, voice budget, pitch and level
jitter, flam guard (`minIntervalMs`), steal priority, optional music duck and
`reach` (how far it carries). The events that matter most take their level,
duck, reach and priority from one rung of `LOUDNESS_LADDER`, loudest first:

| Rung | Cues | Level | Score duck | Reach |
| --- | --- | --- | --- | --- |
| `smash` | `tow-smash` | -12 dB | 10 dB for 0.4 s | 2.2x |
| `delivery` | `furnace-swallow` (`furnace-reward` -17 dB, 0.35 s later) | -12.5 dB | 8 dB for 0.4 s | 2x |
| `break` | `rock-break` (a rock someone else broke 7 dB down) | -11.5 dB | 8 dB for 0.3 s | 1.8x |
| `damage` | `hull-damage`, `ship-death` | -13 dB | 7 dB for 0.3 s (death 9 dB for 0.8 s) | local |
| `attach` | `tow-latch` (`tow-snap` -17, `tow-launch` -20, `tow-release` -22) | -16 dB | none | 1.2x |
| `chip` | `mining-hit` | -15 dB | none | 1x |
| `shot` | `shot` | -16.5 dB | none | 1x |

The rungs are set so the composites' peaks land in this order: smash, the
furnace's swallow, a break the pilot landed, the pilot's own hull hit, a
wingman's break, the latch, a chip, a shot, each about 2-3 dB under the one
above, and so that only a smash's first milliseconds reach the master
limiter. That second rule is what makes an impact a spike: when every break
drove the limiter 15 dB deep, it held each event's tail at the same ceiling
for a second, so a break, a smash, a delivery and a hull hit all peaked alike
and none of them decayed. A break now stands about 20 dB over the score at
mid intensity and is 12-13 dB down 150 ms later. The score's lows duck twice
as deep as the broadband figure, up to 18 dB (see [Mix](#mix)). Cues off the
ladder (pickups, satellites, contour, boost, the interface) stay at or under
the latch.
Helpers in `src/audio/worldSounds.ts` (`playRockDestroyed`, `playDeliveryReward`,
`playSettlementMilestone`, `playShipDestroyed`) combine cues with stingers.
`src/audio/music.ts` exports `playStinger(kind)` for `launch`, `break`, `smash`,
`delivery`, `milestone`, `death`, `discovery` and `build-complete`.

Physics contacts arrive in the server's `impacts` broadcast and play through
`playImpacts`: a hull or towed cargo striking anything plays `impact`, a knock
whose weight follows the blow (a crushing hit at full level), and loose rocks
clattering into each other play the quieter `rock-knock`, 9 dB under the knock
and at most one every 0.4 s, so the playground rocks round Town Square tick now
and then instead of chattering under every spawn. Neither moves the
score: a wingman bumping rocks in formation is not combat, and a blow that
hurts the pilot already arrives as `hull-damage`. Only the hardest contact of each kind in a broadcast is heard; breaks,
smashes and hull damage arrive as their own events and layer over the knock.

### Layered impacts

A physical impact is assembled from layers that start on the same frame, each
picking its own take and its own random pitch, so no two breaks repeat one
shape:

| Layer | Asset | Content |
| --- | --- | --- |
| Crack | `impact-crack` (6 takes) | A sub-millisecond click and a crushed 2-6 kHz snap with a spray of crackle |
| Body | `body-<mineral>` (4 takes each) | The struck rock's voice at 150-600 Hz: dull rubble thud, ringing inharmonic metal, glassy ice, chiming crystal bell |
| Sub | `impact-sub` (4 takes) | A sine drop from about 90 Hz to 41-54 Hz, the weight a speaker moves air with |
| Debris | `debris-<mineral>` (4 takes each) | 300-900 ms of gravel, metal clinks, ice ticks or crystal glints thinning out across the stereo field |
| Shatter | `shatter-metal`, `shatter-glass` (3 takes each) | The smash's extra layer: metal crumpling (metal, rubble) or a burst of glass (ice, crystal), with a short hall |
| Blast | `boom` (3 takes) | A fireball roar falling from bright to dark, a shockwave whoosh and a long rumble |
| Hull | `hull-plate` (4 takes) | Plate modes crushed into a metallic crunch, a sliding scrape and a short electrical buzz |

Every layer is rendered to the same momentary loudness. The sets lead with
the crack, 3 dB over the body (5 dB on a smash), so the first 20 ms are the
loudest of the event; the sub sits 3-5 dB under the body (level with it on a
smash, which also adds the blast at the body's level) and peaks within 20 ms
of the hit; the debris and shatter tails play 6-12 dB under it, so they read
as the rock coming apart after the blow rather than as more blow.

A layer may bend with the event's `intensity`, which a break carries as the
square root of the rock's share of a colossal one (so an ordinary 30-unit
mining break still plays at 0.58, with most of a big break's weight): `sizePitch` lowers a big rock's body by up to 5 semitones and
slows (lengthens) its debris tail, `sizeGainDb` lifts a big rock's sub and
tail, and `minIntensity` lets only rocks of 80 units or more throw the blast.
The sets differ by event:

| Event | Layers |
| --- | --- |
| `rock-break` | crack, body, sub, debris (and the blast for a big rock) |
| `tow-smash` | crack, body pitched 3-7 semitones lower, deeper sub, shatter, debris, blast |
| `hull-damage` | crack, hull plate, sub, a few metal clinks |
| `ship-death` | crack, hull plate a fourth down, sub, metal shatter, blast, metal debris |
| `impact` | body (and the crack for a hard blow) |

A future physics event (a cable reaching tension, a derelict hull struck) is a
new `layers` row in `cues.ts` over the same assets.

Cues already reserved for coming features: `trap-warning` (a telegraphed hazard
arming) and the `discovery` and `build-complete` stingers. They are rendered and
budgeted; wire them by calling `playCue` or `playStinger` from the owning event.

## Cue inventory

| Event | Cue | Character |
| --- | --- | --- |
| Laser fire | `shot`, `wing-shot` | A bit-crushed noise blast and click lead, over a doubled chirp that drops an octave and a half in about 30 ms, an FM ring and a small recoil kick; Hauler: wider, saturated bolt with a low air body; 4 takes each; other pilots' shots a layer back |
| Mining hit on a deposit | `mining-hit`, `wing-hit` | Per mineral: ice glassy tick, crystal bell, metal clank, rubble thud; 4 takes; rises up to 5 semitones as the deposit wears. The pilot's own chip is layered: an `impact-crack` joins once the deposit has worn a quarter of the way and grows 10 dB louder by its last chip, and the mineral's `debris` trickles in 130 ms after the hit, so each chip is two sound starts and a failing rock audibly cracks up toward its break; a wingman's chip is the tick alone |
| Rock break | `rock-break` | Crack, mineral body, sub and mineral debris, lower and longer for a bigger rock; rocks of 80 units or more add the blast; voiced from the frame that draws the shatter; the score answers with a `break` accent on the same frame, the musical tail of the hit; a rock someone else broke plays 7 dB down with no accent |
| Body contact | `impact`, `rock-knock` | Hull or cargo knock on the struck mineral's body, scaled by the blow; quiet clatter between loose rocks |
| Towed rock smashed into another | `tow-smash` | Every break layer heavier and lower, plus a metal crumple or glass burst and the blast. The server marks both rocks of a cargo smash (`cause: 'smash'` on `asteroidDestroy`), and the cue's 150 ms flam guard voices the pair as one blow |
| Towed rock breaks on the line | `tow-snap` | Cable whip and recoil over the rock's own break |
| Ship destruction | `ship-death` | Hull plate, metal shatter and the blast over the sub; the local pilot also hears the `death` stinger |
| Local hull damage | `hull-damage` | Dented hull plate, crack, sub and a few metal clinks, played from the frame that draws the red edge flash (`src/rendering/canvas.ts`), so sound and flash land together; further blows within 0.9 s (a hull ground against a rock) crunch 9 dB back through `CueOptions.levelDb`, so the first blow is the one heard; dulls the world and the score through a 1.2 kHz low-pass for 0.25 s that opens over half a second (at most once a second) and ducks the score 7 dB |
| Low hull | `hull-alarm` | Three soft, filtered pulses, 14 dB under the hit, sounded once as the hull falls past 40% and again, a step higher, past 20%; a hit on a repaired or respawned hull re-arms both lines |
| Respawn | `respawn` | A rising swell into a warm chord as the hull assembles, sealed by a sub thump and a burst of short inharmonic glints that thin out within a quarter second (no held tone) |
| Tow launch, latch, release | `tow-launch`, `tow-latch`, `tow-release` | Cable whip, clamp seat, unclamp |
| Tow under load | loop, `tow-creak` | Creaking cable strain that follows the cable's pull on its cargo (`towTension` in `shared/physics/towSpring.ts`); a `tow-creak` (a groan bending down, a stick-slip crackle and the line singing) as the line snaps taut past 40% pull, and another each time load worth 0.45 s at full tension builds up while the cargo drags, counted in presented time so the rhythm holds at any frame rate (load is the pull, or while the cargo moves a third plus the rest scaled by its share of top speed when that is more, so a slow haul groans about every 1.2 s and a fast swing every half second, louder as it pulls harder); the strain loop swells with both pull and cargo speed, so a haul is a run of strains |
| Towed rock gaining speed | loop | `tow-riser`, an endlessly rising Shepard glissando over a sixteenth-note rush of air; silent below 20% of a hull's top speed, then louder and climbing faster up to 90%, so a swing builds tension toward the smash. It peaks under the score (`0.1` of its rendered level), so the smash still lands 12 dB over the bed it ends. It has no key, so it never clashes with the score |
| Furnace intake | `furnace-swallow` | A roaring flare with crackle on the frame the rock vanishes, over the impact sub and a fireball a layer back, then an updraft sweeping up the stack; the finished delivery plays `furnace-reward` (a register clack and bright coin chord, a warm brass C major stab and a rising music-box chime, with no noise layer, so it never sounds like a smash), a `reward-glitter` cascade of coin glints, and the `delivery` stinger, all 0.35 s after the swallow's hit (`REWARD_DELAY_SECONDS`), so the hit falls away before the reward rises with the HUD's +N |
| Lit furnace nearby | loop | `furnace-roar`, swelling and brightening as the ship nears the rim, panned to the furnace's side, silent beyond 700 units past the rim |
| Settlement level reached | stinger | `milestone` fanfare |
| Resource Tap ejection and pickup | `tap-eject`, `loot-pickup` | Crystal phrase (see Resource orchestration) |
| Loot break | `loot-break` | Light glassy burst |
| Satellite collect, equip, break | `satellite-collect`, `satellite-equip`, `satellite-break` | Confirming arpeggio, seated click, crunch |
| Contour lock, release, flick, blocked flick | `contour-*` | Magnetic clunk, soft release, swish, dull refusal |
| Riding a contour rail | loop | `contour-hum`, a magnetic hum on the rail's chord shimmering eight times a second with sparse electric ticks, for as long as the lock holds, rising in pitch and brightness with speed |
| Boost Coupling ignition | `boost` | Rocket ignition with a rising tail |
| Scout scan | `scan` | Sweeping sonar ping |
| Engine | loop | One loop per hull class: a pitched turbine on whole harmonics of the hull's note (Scout 110 Hz, Hauler 55 Hz), a plasma thrum pulsing six (Scout) or four (Hauler) times a second, a narrow band of air and a low roar; level, pitch and brightness follow thrust and speed and lean up through a turn, about 15 dB from a braked idle to a full-speed bank, so the engine is the always-present voice of flight rather than a seasoning; a taut tow line makes it labour (up to about 2.6 dB louder, 10% lower and brighter with the cable's pull, most under thrust), so the cargo's weight is heard in the hull's own voice |
| Flight air | loop | `flight-air`, a wide two-band rush of air and a thin hiss: silent at rest, then louder, brighter and higher with the square of the hull's speed, and leaning in through a turn |
| Hard bank | `bank-whoosh` | Air folding over the hull: a band of noise sweeping up and back down within a third of a second, with a low push; 4 takes. A turn past 55% of a full-rate turn (the nose's or the flight path's) at more than 30% of top speed throws one, placed 160 units off the side the hull turns toward, so it pans with the bank; it re-arms once the turn eases under 25%, at most one every 0.9 s, so a steady orbit is one whoosh and not a train |
| Engine relight | `thrust-burst` | A chuff of burning gas, a low-mid thump and a hiss tailing into the running engine, when thrust returns after a brake held at least 0.22 s; 3 takes |
| Rock skimming past | `pass-by` | Air torn by the pass, its band rising as the rock closes and falling as it recedes, a faint whistle gliding with it and a low push of air; 4 takes, each swelling for 0.3 s to its loudest; from the rock's motion relative to the hull the game predicts the nearest point of each pass and, when it lies within 420 units (rim to rim) at more than 25% of top speed, starts the take 0.3 s ahead of it at the rock, up to 14 dB quieter for a slow or distant pass, once per pass |
| Wingmen | loop | The two loudest other pilots on screen play their hull's engine loop, well under the pilot's own, panned and dulled by distance |
| Interface | `ui-hover`, `ui-tick`, `ui-confirm` | Title-screen hover glints (once per control), overlay toggles, and the HUD's credits counter taking a reward (click, thump, rising whoosh and bell dyad) |
| Ship pick | `select-scout`, `select-hauler` | Each hull answers in its own voice: the Scout a light latch and a bright two-note chirp, the Hauler heavy servos, a clamp and one deep engine rev |
| Enter Universe | `launch-ignition` | Engine spool-up under a rising whoosh, then the ignition: crack, crunch, sub thump, shockwave and a roaring burn, landing at `LAUNCH_SWELL_SECONDS` with the title launch's white flash and the `launch` stinger's downbeat |
| Permanent disconnect | `connection-lost` | Quiet two-note warning, once |

Automatic thrust and ordinary steering are heard only through the engine and
air loops (a hard bank and an engine relight add their one-shots);
regeneration, map pan/zoom, ordinary snapshot updates
and repeated clicks on the equipped tool stay silent. Rewards, resource notes,
damage, equip and coupling ignition follow authoritative notifications or state
changes; duplicate and stale events cannot replay their cues. Local shots and
predicted boundary death answer input immediately. The server includes the hit
rock's `material` and `wear` (the share of its health spent once the chip
landed, read when the hit is applied) and the `shooterId` in `asteroidHit`, so a
chip on a metal deposit clanks, each chip rings higher than the last, and a
wingman's chip plays as `wing-hit` a layer behind the pilot's own.

## Who is in front

The local pilot's own gun and chips play at full weight and drive the score. A
wingman's laser (`wing-shot`, 5 dB down) and chips (`wing-hit`, 5 dB down) are
the same voices a layer back and only nudge the score toward its pulse, so a
crew firing beside a cruising pilot reads as company, and the pilot's own
trigger is the loudest gun in the mix. Breaks follow the chip: each chip's
`shooterId` marks whether the pilot landed the rock's last blow
(`noteRockChip`), and a rock the pilot did not break plays its break 7 dB
down (`WING_BREAK_DB`) with no stinger. A towed-rock smash is everyone's moment
and always plays in front, attenuated only by distance.

A break and a furnace swallow arrive between frames, but their shatter is drawn
on the next presented scene, so `playRockDestroyed` holds the sound and
`flushFrameSounds` voices it from the frame that draws it, the way the hull
crunch is voiced from the frame that draws the red flash. A held sound older
than 250 ms (a hidden tab, a stalled scene) is dropped rather than played late.
A built frame reaches the screen about one frame period later, so these
frame-synced sounds (the break or smash with its stinger and duck, the
swallow, the hull crunch) start `framePresentationDelay()` seconds late
(`CueOptions.delaySeconds`): 0.6 of the measured frame period (averaged over
about ten frames), the part of a frame left for drawing and compositing after
its scene is built, less the audio output's own latency, at most 0.15 s. At
60 Hz this is about nothing; on a slow phone drawing ten frames a second it
keeps the crack from leading its flash. The share is measured: on the harness's
phone capture the smash's sound led its flash by 35 ms with no hold and
trailed it by 63 ms holding a whole period.

## Mix

```text
world loops ───────── beds ─ carve ──────────────────────┐
world effects ─────── sfx ─ bite ─────────────────────────┤
score stems ─ layers ─ music ─ lows ─ side-chain ─ carve ─┤
stingers ──────────── accents ────────────────────────────┴─ muffle ─┐
own hull hit ─────── focus ─ bite ───────────────────────────────────┼─ master ─ weight ─ limiter ─ trim ─ soft clip ─ speakers
interface ─────────── ui ────────────────────────────────────────────┘
```

`src/audio/mixer.ts` builds the graph. The master sits 15 dB up. The score is
a bed: the `music` bus sits 7.5 dB down (the side-chain takes up to 6 dB more
under the effects), so a smash's loudest moment stands
about 20 dB over the arrangement at mid intensity, while the title theme (which
plays alone) sets its own level on that bus. Stingers play on `accents`, at the
same 7.5 dB down, each at its own level, and no impact ducks them: a break's
stinger sits about 11 dB under its hit as the musical tail, and when it rode
the ducked score bus it bloomed only as the duck let go, a quarter second
after the flash. A 20:1 limiter above -1.5 dBFS with a 50 ms release is a safety, not a
level: the ladder keeps everything but a smash's first milliseconds under it,
and a crack's peak is left to the clipper, which has no memory (a -4 dBFS
limiter with a 120 ms release caught every crack and held the body under it,
so each break swelled for a tenth of a second after its own hit);
`trim` takes back exactly the makeup gain Web Audio's
compressor adds (so the quiet cruise bed is not lifted toward a smash), and a
4x-oversampled soft clipper is linear to -5.5 dBFS and bends into a -2.5 dBFS
ceiling. The decibel and a half under the usual -1 dBTP is for lossy
re-encoding: an Opus recording of the game overshoots a hard-held ceiling by up
1.5 dB or more on a sharp hit, so effects keep their clicks at a millisecond
or more of attack (the furnace reward's 0.4 ms register clack overshot by 3
dB). There is no glue compressor: it narrowed the distance between cruising
and a smash. `muffle` is a shared low-pass over the world and the score that
idles open; `hull-damage` closes it to 1.2 kHz for 0.25 s, at most once a
second, and it opens over about half a second (time constant 0.16 s), so the
world swells back rather than switching on; a hull scraping along a rock never
buries the mix, while the
pilot's own hit (`focus`) and the interface stay crisp. Big events side-chain
every bed by their rung's depth, the whole score and the world's loops on
`beds` (engines, tow strain, furnace roar) alike: it closes within about 10 ms
(time constant 4 ms), so the bed is already down on the hit's first frame,
holds, then opens with a 130 ms time constant (about 400 ms back to full). The
same side-chain cuts the score's `lows` shelf (under 280 Hz) twice as deep, up
to 18 dB, so the impact's sub drop and body own the low end for their moment
without the whole score pumping. A break's stinger sounds on
the frame of the event too, as the musical tail of the hit; a delivery's waits
0.35 s and a death's 0.7 s (the respawn delay is 0.3 s, so the death's
explosion, the respawn swell 3 dB under it and the stinger arrive one after
another rather than as one plateau); only milestones, builds and discoveries
wait for the score's grid.
Stingers duck the stems (`layers`) by their own depth from the moment they
land; overlapping ducks keep the deepest depth and the latest release. A big
outcome (a smash, a delivery, a milestone, a discovery, a build finishing)
drops the band instead (`dropAndReturn` in `src/audio/music.ts`): every stem
falls to 8% of its level within about 30 ms of the stinger landing, so the
accent speaks over near silence, then on the first downbeat at least 0.8 s
later the whole arrangement, drums and lead included, slams back in about
3 dB over its full-intensity level and holds two bars before the intensity
model settles it, so the score punctuates the moment rather than only
thickening.

On phones and tablets (a coarse pointer) the lows leaving `weight` under
100 Hz also feed a saturator whose upper harmonics, kept between 200 and
560 Hz, are mixed back in at 0.55 of the dry level: a handset speaker plays
nothing at an impact sub's 41-54 Hz, but the ear rebuilds the missing
fundamental from its harmonics, so a smash still thumps there. Both edges
are fourth-order and the curve is nearly straight at a quiet bed's level, so
only a loud sub adds harmonics and the score's bass passes untouched.

The score also rides under the moment-to-moment effects, the way a mix
engineer's side-chain compressor would hold a score under gunfire. The
one-shots on `sfx` and `focus` (never the looping beds, which would hold the
score down for as long as the pilot flies) are rectified inside the audio
graph, smoothed by two 3 Hz low-passes (a rise and fall of about a tenth of a
second) and shaped into a cut on the score of up to 6 dB: a lone laser takes
about 2 dB, a mining burst 4-5 dB and a break all of it, on top of its rung's
duck. Because it runs at audio rate in the graph, it follows every shot and
chip without any script on the frame loop, and the score swells back between
them, so the effects are the rhythm and the score breathes under them.

On phones and tablets the effects (`sfx` and `focus`) also pass a 3 dB
presence lift at 2.5 kHz (`bite`), where a handset speaker is loudest, so a
crack, a chip and a shot bite there, and the score is high-passed at 160 Hz,
lows a handset cannot play that would only cloud the effects' harmonics.

Two fixed tone stages set the mix's balance against the reference games'
clips, which carry 5-8 dB more of their energy under 120 Hz and 4-5 dB less
between 120 and 500 Hz than this mix did. `carve`, a broad 4 dB dip at 320 Hz
(Q 0.8) on the world's loops and the score, keeps their low-mid hum out of the
band where an impact's body speaks; `weight`, a 4 dB shelf under 90 Hz on the
master, gives the whole mix its sub-bass floor ahead of the limiter.

`src/audio/soundEngine.ts` plays each voice through its own gain, optional
low-pass and stereo panner:

- **Placement.** World cues are culled outside the viewport, attenuated with a
  smoothstep falloff, panned by screen position (at most 80% to one side) and
  muffled by a low-pass as they recede. A cue's `reach` stretches that falloff,
  so a smash at the far side of the screen still lands nearly full while a chip
  there is faint. Cues without a position play centred.
- **Variation.** Each cue picks a take that differs from its last one (round
  robin across 4 takes for shots and hits) and applies its own pitch jitter (±1
  semitone for shots, ±1.5 for mining hits, ±1.6 for each break layer) and
  level jitter, so repeated shots never play the same take at the same pitch
  twice in a row. A layered cue draws a take and a pitch per layer. A
  cue with a `rise` also climbs with its `progress`, which is how worn deposits
  and a failing hull sound more urgent.
- **Budgets.** Each cue has a voice limit (a new voice replaces that cue's
  oldest), a flam guard merges near-identical hits on one frame, and the engine
  never exceeds 32 voices. When full, a cue takes over the oldest voice of the
  lowest priority not above its own, with a 30 ms fade; a stray shot cannot
  displace a ship death.
- **Loading.** Assets decode once per context. A cue whose file is still loading
  is skipped, never replayed late. MP3 encoder delay is trimmed by onset
  detection, and loops play inside a padded region so they wrap seamlessly.

`src/audio/spatialAudio.ts` owns the placement plan and `withoutWorldAudio`, which
applies a reconnect baseline without replaying events the pilot missed.

## Adaptive score

The title screen loops a 16-bar theme at 100 BPM: a bell statement of the hook
over a pad, then bass, drums and the lead melody, and a breakdown back to the
bells. It opens on a downbeat, a soft blast and crash under the pad with
the hook stated on bells, so it never fades in from silence; the bass pulse,
a plucked arpeggio and the kick join on bar 2, a tom fill leads into bar 5,
and the full kit and lead drop in with a crash about 10 seconds in. It has no hat grid:
its time is kept by the bass, the kick and claps and the bells, so the
in-game drums' hats are new when play heats up. It plays at about
-19 LUFS, about 2 dB under a flight scene, so Enter Universe's `launch`
swell (played 10 dB hotter than the theme) is the loudest moment of the
session's start. It also opens with the
page wherever the browser allows: a browser that reports its policy
(`navigator.getAutoplayPolicy`) is taken at its word, Chromium (which cannot
say) gets its audio context at once and starts it the moment its policy
permits, at load where autoplay is allowed or on the first touch otherwise,
and WebKit, which unlocks audio only for a context created inside a gesture,
waits for that touch. Enter Universe plays the `launch`
swell, fades the title over 1.2 seconds and schedules the flight score on the
swell's downbeat, the instant the launch ignites (`LAUNCH_SWELL_SECONDS` after
the click), whether or not the server has answered the join yet; the score's
stems swell in over about a second, so the hand-over has no gap, and a failed
join brings the title theme back.

The flight score is one 16-bar arrangement at 120 BPM (Am F C G Am F Dm G, two
bars per chord) rendered as four stems that start on the same sample and loop
together forever: `score-pad` (pad and bell arpeggio), `score-pulse` (bass
and a sixteenth-note pluck), `score-drums` and `score-lead` (the hook, its
double, stabs and risers). Only their levels move.

`src/audio/musicIntensity.ts` reduces play to one intensity from 0 to 1. Cues
heard at a meaningful level (the pilot's own shots 0.36 and mining hits 0.4,
which keep the pulse going and no more, a wingman's 0.3, breaks 0.72, a latch 0.6, damage 0.95, a towed smash 1) hold
their level for 2 to 4 seconds and then fall away over 2.5 seconds; the
strongest source wins, plus a small bonus when two overlap. Held states keep a floor while true: a towed rock (0.5), other pilots on screen (0.08 for one, 0.12 for
two or more, under the pulse: flying in company is still a calm pad), a travel route (0.36) and any `pushMusicThreat()` holder such as a
hunting spider (1). Pair every push with `clearMusicThreat()`
(`src/audio/musicThreat.ts`); counts nest and leaving the playfield clears them.
New events play a cue and give it a row in `CUE_ENERGY` (level, seconds held).

Every 250 ms `src/audio/music.ts` maps intensity to stem levels: the pad always
plays, the pulse (bass and a plucked arpeggio, with no tick of its own) fades
in between 0.14 and 0.3, the drums (the only stem with hats, kept light) between
0.42 and 0.55 and the lead between 0.62 and 0.8. A cruise therefore has no hat
grid at all: its movement is the engine, the air and the pass-bys. The pad sits 9.5 dB forward of its written
balance so it carries a cruise alone. A towed rock's swing is a build rather
than a louder band (`readBuildUp`): from 20% of a hull's top speed to 90% the
drums and lead fade almost out and the pulse and pad thin while the tow riser
climbs, so the smash lands as a drop and the band swells back in on the hit.
The score does not get louder as play
heats up: every stem plays at 0.85 of its written level divided by 1 plus 0.3
for each other stem that has come in, so a lone pad fills a calm cruise, the
full arrangement lands a little under it and tension comes from the
arrangement, not the fader. The bed under a mining run is therefore no louder
than the bed under a cruise, and a break or a smash stands over it. A stem coming in swells up from the
next beat over about half a second, so it enters in time without a block
step; one leaving fades over a couple of seconds. A surge does not wait for the quarter-second
look: a cue that lifts intensity by 0.15 or more re-reads the score at once,
and a rise of 0.25 or more brings the new stems in on the next eighth note, so
the band answers a break or a hit within about a quarter second.

The `delivery` stinger is a fanfare rather than a ping: a brass section
chord (detuned saws whose filter blooms open over 80 ms, with a square an
octave down) across three octaves on the beat, with a boom, a crash and the
root in the bass, two syncopated answering stabs an octave up, a sixteenth-note
run up the chord and a high bell and shimmer on beat four.

Stingers are voiced in the chord sounding when they land. A break's (at most
one every 0.9 seconds, and only for breaks heard at half level or more) and a
delivery's sound with the event, as the musical tail of its impact (the
delivery's 0.35 s after the swallow's hit, with the reward chord), because a
payoff that waits for the beat lands after the flash has faded. A death's
waits 0.7 s, past the explosion and the respawn swell. A milestone or build
waits for the next beat, and a discovery for the next bar. A towed rock's
smash has its own `smash` stinger rather than a louder break's: a low brass
chord slammed on the hit over the root and a crash (the smash's own blast is
the boom), a falling
three-tom answer and a second brass blast on the next beat, so the drop the
swing built toward lands as the band's biggest hit and never repeats the
mining break's accent. Breaks, smashes, deliveries
and discoveries have one rendering per chord. Stingers and the stems are
preloaded on entering flight so the first delivery is heard. Music off stops
every stem and stinger without muting effects. The diagnostics panel reports the current intensity and stem levels.

## Terrain spiders

Nearby spiders play sparse ominous tones; being hunted adds a descending
stinger and a faster pulse. These tones are synthesized live on the effect bus,
follow Sound Effects and stop on mute, hidden tabs and session cleanup. A hunted
pilot holds one threat reference, independently of Sound Effects, so every
score stem comes in while Music is on.

## Satellite orbit

Only the local pilot's orbiting satellite plays a soft C4/C5 chime once per
revolution. Each chime lasts 0.65 seconds with silence between passes. The
authoritative orbit angle drives an HRTF panner and a subtle ±18-cent pitch
movement. Two oscillators share the game's context without per-frame node
allocation. Stored, broken, loose and remote satellites stay silent. Muting, tab
hiding, loss of orbit and connection reset stop both oscillators; joining,
unmuting and reconnecting wait for the next pass without replaying missed chimes.

## Resource orchestration

Extraction and collection share an activity clock and compatible notes, with
separate lower accompaniment and upper melody positions. Each accepted event
sounds immediately; simultaneous pickups form a chord instead of queuing a
delayed tune. Pickups cycle through four composed three-note answers with a
bounded register. After 1.4 seconds without an audible resource note the phrase
restarts. Resource notes use exact semitone playback ratios.

The server emits `tapEjected` for each created canister before collection
notifications and snapshots. Existing loot in join and reconnect snapshots does
not play an ejection. Resetting the network session, muting or hiding the tab
clears the phrase. Muted, offscreen, still-loading and voice-limited notes do not
advance the melody. No sound delays simulation, input or collection.

## Mobile audio lifecycle

Sound Effects and Music both start on; each checkbox's choice is saved in the
browser. One realtime `AudioContext` serves effects, loops, the orbit chime and
music. It is created only inside a trusted user gesture with Sound Effects or
Music on;
entering with both off creates no audio resources and requests no files.
Muting effects closes the effect and interface buses and stops their voices;
hiding the tab or turning both settings off suspends the context. Delayed loads
or resumes cannot undo a mute.

iOS WebKit can reject `AudioContext.resume()` with `InvalidStateError: Failed to
start the audio device` after a background stall or reconnect. An interrupted
context is not resumed from visibility alone; touch-end and keyboard gestures
retry synchronously, even while an earlier resume is pending. A visible, enabled
context can report `running` while its clock is stalled, so the runtime checks
clock progress outside the simulation loop and replaces a stalled context on the
next trusted gesture. Recovery rebuilds the mixer and restarts the current music
with both preferences intact, without reconnecting the player or replaying old
cues. Diagnostics record clock progress, recovery state, the sample bank and the
score's layer levels.

These choices follow [MDN's Web Audio best practices](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices)
and its [shared-context recommendation](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext).
Desktop mobile emulation is not evidence of physical-phone audio.

## Tests

The only tests are player scenarios (`tests/AGENTS.md`), and no scenario plays
audio: a held page starts with sound and music off, because decoding and the
audio clock run on the machine's time rather than the game's. The server half
of the audio contract is a scenario:
`tests/server/a-chip-tells-the-crew-its-mineral-shooter-and-wear.test.ts`
chips a colossal metal deposit twice and checks that the shooter and a watching
crewmate are both told the mineral, the shooter and a wear that climbs. Every
other rule on this page is held by its owning module and by listening: the
harness under `.gauntlet/` records three-pilot sessions with sound, and
`npm run sounds:generate -- --verify` fails when a recipe and its committed
asset disagree.
