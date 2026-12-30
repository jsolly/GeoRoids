# Sound design

Every shipped sound effect and every bar of music is an original GeoRoids
composition, rendered offline by `scripts/sounds/` and covered by the repository's
Apache-2.0 license. The score, every loop and every layer are written in code. The drums are
struck from single recorded hits (see [Recorded drums](#recorded-drums)); everything else is
synthesized. No loop, sample pack or runtime CDN is involved.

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
| `scripts/sounds/instruments.ts` | Reusable layers: transients, bodies, tails, sub-bass drops, basses, plucks, pads, leads |
| `scripts/sounds/drums.ts` | The kit: each stroke resampled, layered and shaped from the recorded hits in `scripts/sounds/drums/` |
| `scripts/sounds/sfx.ts` | One recipe per effect asset; each variant uses its own seed |
| `scripts/sounds/harmony.ts` | The theme (`theme`), the voicing of every chord the music uses, and the step grid |
| `scripts/sounds/score.ts` | The five sections of the flight score, phrase by phrase, and the kit's bars as 16-character strings |
| `scripts/sounds/music.ts` | Title theme, the first tap's hit, drum fills and the chord-matched stingers |
| `scripts/sounds/loudness.ts` | ITU-R BS.1770 K-weighted loudness (integrated and momentary maximum) |
| `scripts/sounds/generate.ts` | Renders, normalizes, limits and encodes every asset in `src/audio/soundBank.ts` |

Synthesis and resampling are plain arithmetic with seeded randomness, and the encoder is LAME
compiled to WebAssembly (`wasm-media-encoders`), so the output bytes are the same
on Linux, macOS, Windows and CI. Assets are 48 kHz VBR MP3, stereo but for each score phrase's `kit`, at
`public/audio/sfx/<id>-<variant>.mp3` and `public/audio/music/<id>-<variant>.mp3`.

Each effect is stacked the way a sound designer would build it: a bright
transient for the attack, a pitched or noisy body, a filtered tail, a sub-bass
drop under big events, stereo width and a short room. Physical impacts are not
baked into one file: they ship as separate layers that the game assembles per
event (see [Layered impacts](#layered-impacts)), so a break, a towed-rock smash
and a hull hit are different sets of sounds rather than one recipe at three
levels. No effect is compressed: each keeps the decay it was built with, so
a hit is loudest on its first frames, its sub is gone within 200 ms and its
roar falls away under a second of rubble. Stingers pass a gentle compressor (10 ms attack, 3:1) that thickens
the chord and keeps its swell. Loudness is normalized before
encoding: one-shots to a momentary maximum of -15 LUFS, ship loops to -18 LUFS,
each score section to -14.5 LUFS integrated with one gain for all its phrases and layers (so their balance survives)
and stingers to -13 LUFS, with a -1.2 dBFS ceiling enforced by the limiter.
Loops are cleaned under 32 Hz and nothing else is cut: the score owns a real
kick and bass line, as the reference games' scores do, warm and soft in open space and
hard while the pilot is working or in danger, and it hands the low end over to
impacts at run time (the breath and the duck, see [Mix](#mix)). Effects are cut by their job (`lowEndFloor`
in `generate.ts`): the push of the pilot's own blow on a rock, the boom under a break, a smash's drop and roll, the blast, the hull
struck or lost, the furnace's swallow, a tow line parting and a
contour rail catching the hull keep
everything above 34 Hz, material bodies keep their punch above
70 Hz, and every other one-shot (a chip's voice and knock, crack, burst, debris, shots, tow launch,
pickups, the interface) is cut at 110 Hz, so a crew's chips never pile
up a sub block for the break to climb over. The engine loops sit above 75 Hz (Hauler) and 95 Hz (Scout),
the Hauler's pistons above 70 Hz (held at 45 Hz they were two fifths of all the sound in a cruise), and
the tow strain, a worn rock's groan and the scrape above 110-140 Hz; only the
drag of a towed rock reaches down to 38 Hz.
The break's boom falls from 106 Hz to 44 Hz over about a second, driven
so a phone speaker hears it through its harmonics. Pads, bells,
plucks, debris, rushes of air and the title are decorrelated into the sides above
220 Hz (`surround` in `dsp.ts`), and the score's air above 4 kHz a second time
(`AIR_WIDTH` in `music.ts`), while every low, kick, snare and bass stays mono, so the mix surrounds
the player and still folds down cleanly.

### Recorded drums

A recorded sound may ship when it is a single hit or a one-shot, its licence allows it (CC0, CC-BY with its
credit shipped, or a royalty-free licence that allows redistribution inside a game; never a non-commercial one)
and it is listed here. Loops, layers and the score stay in code. The drums are one-shots from
[Freesound](https://freesound.org), all CC0 1.0, so none needs a credit; they are listed because a source should be
known. Each is trimmed, mono, 16-bit and 48 kHz in `scripts/sounds/drums/`. They are inputs to the
render and never ship by themselves.

| File | Sound | Author |
| --- | --- | --- |
| `kick-punch.wav` | [Kick - Attack](https://freesound.org/people/TechGeekMusic/sounds/353395/) | TechGeekMusic |
| `kick-deep.wav` | [Kick - Proper Bottom](https://freesound.org/people/TechGeekMusic/sounds/353396/) | TechGeekMusic |
| `snare.wav` | [Punchy Snare](https://freesound.org/people/WillOlis/sounds/240434/) | WillOlis |
| `snare-tape.wav` | [TapeSnare_22](https://freesound.org/people/alexthegr81/sounds/212240/) | alexthegr81 |
| `clap.wav` | [Clap](https://freesound.org/people/PopoMagoo/sounds/612833/) | PopoMagoo |
| `hat-closed-1.wav` | [HH Cl 04](https://freesound.org/people/pomeroyjoshua/sounds/513361/) | pomeroyjoshua |
| `hat-closed-2.wav` | [HH Cl 02](https://freesound.org/people/pomeroyjoshua/sounds/513363/) | pomeroyjoshua |
| `hat-open.wav` | [HH Op 03](https://freesound.org/people/pomeroyjoshua/sounds/513383/) | pomeroyjoshua |
| `shaker.wav` | [Shaker-04](https://freesound.org/people/crosley_bendix/sounds/842885/) | crosley_bendix |
| `tom-low.wav` | [Fractanimal_Acoustic_Drum_Kit_Low_Tom_1](https://freesound.org/people/johnnydekk/sounds/581467/) | johnnydekk |
| `tom-mid.wav` | [Fractanimal_Acoustic_Drum_Kit_High_Tom_1](https://freesound.org/people/johnnydekk/sounds/581465/) | johnnydekk |
| `tom-high.wav` | [Fractanimal_Acoustic_Drum_Kit_Mid_Tom_2](https://freesound.org/people/johnnydekk/sounds/581462/) | johnnydekk |
| `crash.wav` | [crash 1](https://freesound.org/people/DreStortion/sounds/493687/) | DreStortion |
| `rim.wav` | [sidestick2](https://freesound.org/people/stomachache/sounds/44864/) | stomachache |

`src/audio/soundBank.ts` is the catalog: every asset id, its kind (one-shot,
loop, stinger or score phrase) and its variant count. `src/audio/scoreSheet.ts` holds the score as data, tempo, form and the
chord of every bar, which the renderer and the game share. Adding an asset means a
catalog entry plus a recipe, then rendering only that id with `--only`. A section's three layers share one gain, so name all three
(`score-work-kit,score-work-bed,score-work-lift`) whenever one changes.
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

| Rung | Cues | Level | Bed duck | Reach |
| --- | --- | --- | --- | --- |
| `smash` | `tow-smash` | -6.5 dB, over hotter layers, with its own sub drop and no level jitter | 14 dB for 0.6 s | 3x, so it is barely quieter at the edge of the screen |
| `delivery` | `furnace-swallow` (`furnace-reward` -20 dB, as the payout lands) | -13 dB | 14 dB for 0.4 s | 3x |
| `damage` | `hull-damage`, `cargo-spill`, `ship-death` | -15.5 dB (a spill -18.1) | 12 dB for 0.16 s (death 12 dB for 1.2 s) | local (death 2.2x) |
| `break` | `rock-break` (a rock someone else broke is `wing-break`, -26 dB, off the ladder) | -18 dB, 2.5 dB less for a rock that went on the first shot | 12 dB for 0.2 s, half of that depth within 1.1 s of the last break | 1.8x |
| `attach` | `tow-latch`, `tow-creak`, `tow-twang`, `tow-snap`, `tow-launch`, `tow-release` | -17 to -23.5 dB each | 8 dB for 0.1 s on the launch, 12 dB for 0.18 s on the latch, 4 dB for 0.12 s on the twang, none for a creak | 1.2x |
| `chip` | `mining-hit`, `fragment-pop` | -22 dB | none | 1x |
| `shot` | `shot` (`wing-shot` -33) | -22.5 dB | none | 1x |

The `smash`, `delivery` and `break` levels go with hot layer gains (`SMASH_LAYERS`
and its neighbours), so a rung's level alone does not say how loud it lands.
The output ceiling decides the top of the ladder: a smash already fills it in its
first tenth of a second, so turning a smash up only flattens it. It stands over a
break by what a break does not have, a drop to 36 Hz and two seconds of roll, which
put it about 6 dB up over its first 400 ms, and by holding the break lower.

**The top 6 dB belong to four events: a smash, the pilot's own break, a blow to the hull and a delivery.** Played alone, at the most
the game ever asks of it, every other sound in play stands at least 6 dB under a smash (the loudest tenth of a second of each,
K-weighted), so nothing small can wear out the ear the big ones need. A new cue is checked against that before its level is
settled. The launch and the ship's own loss, which nothing else plays beside, are the only others let in.

**The order is judged with everything under 250 Hz filtered out**, because that is
what a phone or a laptop plays: peak level in 50 ms windows, through the whole
mix. There a smash stands well over a laser shot, a break the pilot
landed clear of it, a deposit's chips a dB or two over it,
and no interface sound reaches a break. Judged full-range instead, a sub drop makes any
event look big: when the sub carried 80-90% of a break's first 150 ms, a break
was no louder than a laser on a laptop. So a layer's weight comes from its 120-600 Hz
noise as well as its boom. Cues off the
ladder (pickups, satellites, contour, boost, the interface) stay at or under
the latch.
Helpers in `src/audio/worldSounds.ts` (`playRockDestroyed`, `playDeliveryAccepted`,
`playPayoutLanded`, `playSettlementMilestone`, `playShipDestroyed`,
`playShipRespawned`) combine cues with stingers.
`src/audio/music.ts` exports `playStinger(kind)` for `launch`, `break`, `smash`,
`delivery`, `milestone`, `hurt`, `death`, `discovery` and `build-complete`.

Physics contacts arrive in the server's `impacts` broadcast and play through
`playImpacts`: a hull or towed cargo striking anything plays `impact`, a knock
whose weight follows the blow (a crushing hit at full level), and loose rocks
clattering into each other play the quieter `rock-knock`, up to 9 dB fainter
the gentler the clash and with a crack over it for a hard one, and at most one every 1.2 s. Only a real blow knocks: a
speed change of 0.35 px per tick or more for a hull or cargo, 0.5 for loose
rocks. A contact that goes on at the same spot (another within 170 units and
0.65 s) is a rub instead: one `rock-scrape` loop, panned to the contact and as
loud and bright as it presses, holds until 0.35 s after the last touch
(`src/audio/rockLoops.ts`), so grinding along a rock is a single sound and never
a run of knocks.
Knocks wait for the frame that draws them, and a knock within 220 units of a
rock breaking on that frame is part of the break and stays silent. Neither moves the
score: a wingman bumping rocks in formation is not combat, and a blow that
hurts the pilot already arrives as `hull-damage`. Only the hardest contact of each kind in a broadcast is heard; breaks,
smashes and hull damage arrive as their own events and layer over the knock.

### Layered impacts

A physical impact is assembled from layers that start on the same frame, each
picking its own take and its own random pitch, so no two breaks repeat one
shape:

| Layer | Asset | Content |
| --- | --- | --- |
| Front | `impact-front` (4 takes) | The first 25 ms of anything that matters: a square slap of the whole band from a 170 Hz fist to 9 kHz grit, pinned flat for 12-16 ms and gone |
| Crack | `impact-crack` (6 takes) | A sub-millisecond click and a crushed 2-6 kHz snap with a spray of crackle |
| Burst | `burst-<mineral>` (4 takes each) | The rock coming apart, all noise: a roar at 120-600 Hz driven hard into distortion, eight chunks letting go over the first 200 ms, a bit-crushed 1-6 kHz crunch on the same sample, and rubble thinning out across the field. The minerals differ in pitch, length and tail (`BURST` in `sfx.ts`): ice snaps at 480 Hz with splinters and is gone in a third of a second, rubble slumps at 215 Hz and slides for more than a second, metal roars at 180 Hz, tears and leaves its slab ringing, crystal bursts at 340 Hz and its lattice shimmers on for a second |
| Body | `body-<mineral>` (4 takes each) | The struck rock's pitched voice at 150-600 Hz: dull rubble thud, ringing inharmonic metal, glassy ice, chiming crystal bell |
| Boom | `break-boom` (4 takes) | The only drop in mining: a driven sine falling from 106 to 44 Hz over 1.1 s, with a push in the chest on its front |
| Shatter | `shatter-<mineral>` (3 takes each) | What the ear names the mineral by: ice is an edge at 3-10 kHz, a pane letting go in four bursts, eleven shards tinkling lower and three glass partials that ring on for a third of a second, crystal a strummed chime of root, fifth and ninth that the game tunes to the score's chord, rubble six dry crunches of gravel, metal a plate ringing after the blow |
| Fall | `collapse-<mineral>` (3 takes each) | The rock coming down: 1.8 s of pieces of its own mineral falling across the whole field, loudest at the first of them and thinning out from there |
| Sub | `impact-sub` (4 takes) | A push of air from about 100 to 50 Hz, gone in 200 ms, on the first frame of a hull blow and of a smash's burst, 110 ms into a tow clamp and under a furnace's swallow |
| Debris | `debris-<mineral>` (4 takes each) | 300-900 ms of gravel, metal clinks, ice ticks or crystal glints thinning out across the stereo field |
| Blast | `boom` (3 takes) | A fireball of distorted noise falling from bright to dark, a shockwave whoosh and a rolling rumble |
| Drop | `smash-drop` (3 takes) | Under a smash and nothing else: a driven sine falling from 98 to 36 Hz in a tenth of a second, deepest about 80 ms after the burst and gone a third of a second later |
| Roll | `smash-roll` (3 takes) | The smash's own tail: a grinding rumble down to 45 Hz, eleven boulder knocks slowing and spreading across the field, and gravel after them, 2.8 s in all |
| Chip knock | `chip-knock` (4 takes) | One short dry knock in a deposit's chest, 150-420 Hz |
| Chip thump | `chip-thump` (4 takes) | Under the pilot's own hits only: a push at 60-100 Hz, 50 ms long, growing 6 dB and sinking 5 semitones as the rock gives |
| Hull shard | `hull-shard` (3 takes) | The bite of a hull hit, 1-5 kHz in its first 50 ms: plate torn under a burst of canopy glass, then a few pieces falling away to the sides |
| Hull hit | `hull-hit` (3 takes) | Bent steel falling a fourth as it rings, a fluttering two-tone alarm falling with it, and the flat thud of a plate, 94 Hz and its overtones at one pitch from first to last |
| Collapse | `ship-collapse` (2 takes) | A slam, the reactor's whine running down three octaves, six bulkheads going one after the other, each lower and later, and the hull sagging |
| Hull | `hull-plate` (4 takes) | Plate modes crushed into a metallic crunch, a sliding scrape and a short electrical buzz on one note |
| Groan | `hull-groan` (3 takes) | The frame taking the load for a second after the blow: a stick-slip buzz bending down through the plate, and sparks spitting across the field |

Every layer is rendered to the same momentary loudness. **Noise leads and every
layer starts on the same sample.** The crack, the burst, the blast and the sub
land together on the frame that draws the burst, whatever the frame rate: the rock
holds its last crack in silence for 84 ms first (`rockBreakHoldMs`), and a slow frame,
which draws no such hold, has the burst and the sound on the break's first frame.
Only the mineral's `shatter` follows them, by 14 ms, so the crack is heard clean first. A smash is the exception, because its crack runs
through both rocks as they touch: a dry crack on that frame, and everything with weight 80 ms later (`SMASH_BURST_MS`), as they burst. A blow is a spike, not a block: distortion squares off
whatever envelope went into it, so each driven layer is shaped again after it
(`blow` in `sfx.ts`), full for 35-50 ms and then falling. Over all of it stands the `impact-front`: a hit's first 20 ms are
3 to 7 dB louder than the 100 ms after them, and from there it only falls. A smash adds its drop, a second, brighter burst, the blast and the
roll, which starts 220 ms in as the blow lets go of the ceiling, and it goes on breaking: a third burst with a front of its own at 330 ms, the
rock's fall from 420 ms and a second, lower blast at 700 ms, so it is the deepest and longest sound in the game as well as the loudest.

**Only a rock's blow slides.** A drop from high to low is what a break and a smash say, so the other great blows have a low end of
their own: the cable's clamp is a short dry knock with one push of weight behind it, the hull's plate holds one note over a push that is
gone in 200 ms, and the furnace's swallow climbs.

**A break is as big as its rock.** A small rock's body lands at about -14 dB, a middling one's at -12 and a boulder's at -10 to
-11, whichever mineral it is; ice and crystal, which have no roar to be heard by, throw their glass 7 dB harder
and stand on a boom 2.5 dB bigger (`mineralGainDb`). A rock that took several blows (`tough`) lands 2.5 dB over one that went on the first shot, a colossal one
(`COLOSSAL_DB`) 5 dB over that, and a smash over them all: only those two hold the output ceiling. The crack is over in 30 ms, the boom
speaks at 50-120 Hz for a quarter of a second, and the shatter says which mineral it was.

**Breaks in a row climb.** Breaks of the pilot's own within 1.1 s of each other are a run (`voiceOwnBreak` in
`worldSounds.ts`): each is 0.35 dB louder than the last for seven, the crack, burst and boom rise two to four semitones, and
a crystal's chime steps up the score's chord. In a run only the first break clears the band; the rest take half
the duck (`duckRestSeconds`, `REPEAT_DUCK`), each cuts the tail of the one before and at most two boom at once, so ten breaks in three seconds are ten breaks over
a band that is still playing. A tumbling piece of a rock already broken is `fragment-pop`, a snap and its grit at a chip's level,
never a break.

**A break lands in a gap of its own making.** A chip's voice keeps one level from first to last, and the push under it stays 5 dB
or more below the boom's. The break steps every bed down 12 dB on its own frame and cuts
whatever chips, shots and cracks still sound (`chokes`). Everything else in the world dips 6 dB for 0.15 s (`clears`), and no
wingman's cue starts inside that. Nothing goes quiet before an ordinary break: the drums play up to it.

**The biggest blows get a breath.** A smash, a colossal rock's break and a contact that will crush the hull are preceded by a
moment in which the mix steps back (`openHole` in `soundEngine.ts`): at most 0.2 s for a rock and 0.15 s for the hull. The world's loops drop 14 dB, the tails of
creaks, whooshes and wingmen are cut and no wingman's cue starts inside it, but the score is only heard from behind a wall, 5 dB down
under a 1.1 kHz low-pass: with nothing there at all it was taken for a dropout. `shipLoops.ts` opens it from the course both bodies hold
(`updateSmashHole`, `updateBreakHole`, and `hullApproach`, which works out what the ram will cost by the game's own rule and leaves out a knock of 25 hull or less), once per
approach. If the contact never comes everything returns over the ordinary release, so a miss closes softly.

A layer may bend with the event's `intensity`, which a break carries as the
square root of the rock's share of a colossal one (so an ordinary 30-unit
mining break still plays at 0.58, with most of a big break's weight): `sizePitch` lowers a big rock's body by up to 5 semitones and
slows (lengthens) its fall, `sizeGainDb` lifts a big rock's boom and
blast, and `minIntensity` lets only rocks of 80 units or more throw the blast.
The sets differ by event:

| Event | Layers |
| --- | --- |
| `rock-break` | front, crack, burst, boom, the mineral's shatter, fall (and the blast for a big rock) |
| `fragment-pop` | crack, the mineral's voice higher, debris |
| `wing-break` | burst, fall and the boom of a bigger rock, dulled and to the side |
| `tow-smash` | crack and shard; 80 ms on, front, sub, drop, the mineral's burst lower, a brighter metal burst, blast, roll, then a third burst, the fall and a second blast |
| `mining-hit` | the mineral's voice, chip knock, chip thump, and with wear a crack and debris |
| `tow-twang` | string, crack, a ring of metal, and with a big jump a push of air |
| `tow-creak` | creak, and with a heavy cargo a dull stone shoulder leaning on it |
| `hull-damage` | sub, front, hull shard, hull hit, hull plate, groan and sparks |
| `ship-death` | collapse, hull plate and groan pitched down |
| `impact` | body (and the crack for a hard blow) |

A future physics event (a derelict hull struck, a trap closing) is a
new `layers` row in `cues.ts` over the same assets.

Cues already reserved for coming features: the `discovery` and `build-complete`
stingers. They are rendered and budgeted; wire them by calling `playCue` or `playStinger` from the owning event.

## Cue inventory

| Event | Cue | Character |
| --- | --- | --- |
| Laser fire | `shot`, `wing-shot` | The opposite shape of everything it hits: tight, bright and over in a tenth of a second, with a pitch that only climbs, a fifth in 20 ms. A spark of 2-6 kHz, the band the score leaves open, stands on its first 10 ms, with a bit-crushed noise blast and a hard 3-8 kHz snap, over a doubled bolt, an FM ring and a dry recoil knock at one pitch; the falling sweep belongs to impacts. Hauler: lower, wider, saturated, with a low air body; 4 takes each; other pilots' shots two layers back (see [Who is in front](#who-is-in-front)) |
| Mining hit on a deposit | `mining-hit`, `wing-hit` | The mineral is plain on every hit: ice a glassy ping and splinters, metal an anvil with a beating ring, crystal a bell and sparkle, rubble three dry clacks and gravel; 4 takes each. A chip's voice keeps one level for the life of the deposit and wear is heard in pitch, brightness and weight: it rises up to 5 semitones, the push under it grows 6 dB, an `impact-crack` joins once a quarter is worn and grows 10 dB by the last chip, and the mineral's `debris` trickles in 130 ms after the hit, while the band leans in. A wingman's chip is the mineral's voice alone |
| Worn deposit between shots | loop, `rock-stress` | A deposit more than 20% worn goes on by itself for 4 s after each chip: `rock-groan`, a stone groan that grips and slips, swells and climbs with the wear, and dry cracks with a trickle of pebbles come every 1.15 s at first and three times a second near the break. A wingman's deposit sits 7 dB back and never over the pilot's own (`src/audio/rockLoops.ts`) |
| Rock break | `rock-break`, `wing-break` | A crack and a distorted burst of rock and grit on one sample over a deep boom, the mineral's own shatter, then well over a second of the rock coming down in pieces of its own mineral; lower and longer for a bigger rock; rocks of 80 units or more add the blast; voiced from the frame that draws the burst; the score answers with a quiet `break` accent 90 ms later, rising out of the noise as its musical tail. A rock someone else broke plays `wing-break`: see [Who is in front](#who-is-in-front) |
| Body contact | `impact`, `rock-knock` | Hull or cargo knock on the struck mineral's body, scaled by the blow; quiet clatter between loose rocks, with a crack on a hard one, at most one every 1.2 s; a contact that keeps rubbing is one `rock-scrape` loop |
| Crash on course (HUD warning) | `threat-tone`, `threat-clear`, `meteor-burst` | One short two-tone pip, repeated by `ThreatWarning.listen` while a *loud* blow is on course (a meteor, or a rock that would down the pilot or spill at least 150 ore, at most one rock every 9 s; `src/rendering/blowForecast.ts`): every 620 ms when it is first called, closing to 95 ms, and climbing fourteen semitones by the hit. A meteor that goes by plays `threat-clear`, a light flick and chime, as the held breath let go; one that lands plays `meteor-burst`, a blast and crack over rubble |
| Towed rock smashed into another | `tow-smash` | A dry crack on the frame the rocks touch and, 80 ms on, as they burst, a drop to 36 Hz that no other event has, two bursts, the lower one the mineral's own and the other torn metal, and the blast on one sample, then two seconds of boulders rolling away. The server marks both rocks of a cargo smash (`cause: 'smash'` on `asteroidDestroy`), and the cue's 150 ms flam guard voices the pair as one blow |
| Towed rock breaks on the line | `tow-snap` | Cable whip and recoil over the rock's own break |
| Ship destruction | `ship-death` | A machine coming down rather than a blast: a slam, the reactor running down three octaves and bulkheads going one by one, then the frame groaning; the local pilot also hears the `death` stinger run the band down, and the score stays out until the ship respawns |
| Local hull damage | `hull-damage` | Plate torn and glass thrown over a push of air in the first 50 ms, bent steel and a tripped alarm falling over the flat thud of a plate, then a second of the frame groaning and spitting sparks, with the `hurt` stinger under it, played from the frame that rings the ship red (`src/rendering/canvas.ts`), so sound and ring land together; further blows within 0.9 s (a hull ground against a rock) are only `hull-scuff`, a crunch of the plate that ducks the beds 9 dB for a tenth of a second and neither muffles nor moves the score, so the first blow is the one heard; dulls the world and the score through a 1.4 kHz low-pass for 0.14 s that opens over half a second (at most once a second) and ducks the score 12 dB. A ram on the ship's present course that will cost more than 25 hull opens a breath before it (see [Layered impacts](#layered-impacts)) |
| Ore spilled from the hold | `cargo-spill` | The hold takes a blow before the hull does, so this is what a laden pilot hears instead of `hull-damage` (both when the blow reaches the hull): a hollow crate splitting over the crack and sub, then nine pieces of ore knocking lower and further apart as they tumble away, on the same loudness rung and voiced from the frame that throws the figure |
| Low hull | `hull-alarm` | Three soft, filtered pulses, well under the hit, sounded once as the hull falls past 35%, with the HUD's strike, and again, a step higher, past 20%; a hit on a repaired or respawned hull re-arms both lines |
| Respawn | `respawn` | A rising swell into a warm chord as the hull assembles, sealed by a sub thump and a burst of short inharmonic glints that thin out within a quarter second (no held tone) |
| Tow launch, latch, release | `tow-launch`, `tow-latch`, `tow-release` | A light cable whip as the band steps back; two steel jaws a breath apart round a dry knock, the click of the lock and the rock's weight landing a tenth of a second after it; unclamp |
| Tow under load | loops, `tow-creak`, `tow-twang` | The cable is heard for its strain and for nothing else: a straight, steady tow is a murmur under the drums, and every sound of it says what the pilot is doing to the line. The world's loops give up 10 dB under 210 Hz for as long as cargo hangs there (`thinBeds`), and neither tow loop has anything under 200 Hz, so the score's kick and bass lead the haul. `tow-strain`: one bowed groan, most of it between 600 Hz and 3 kHz, where a phone plays it too; it swells at once when the load changes, passes an even pull or swings across the line, and lets go within half a second (`stir` and `tight` in `shipLoops.ts`). Its pitch (most of an octave) and brightness climb with the cable's pull (`towTension` in `shared/physics/towSpring.ts`) and sink under a heavier rock. `tow-drag`: stone shouldering through dust at 200-600 Hz, lower and up to three times louder the heavier the cargo (each doubling of `density x size²` is one step). Both let go as the cargo closes on its target and no creak falls in the last second, so the smash lands in open space. `tow-twang`: the line going taut with a jerk, a crack, a thick steel string struck hard and the cargo's weight arriving, whenever it takes a load at least 30% of full over its last quarter second. A `tow-creak` comes each time enough strain has built up: one of eight gestures (groans down and up, a low one that barely moves, a heave there and back, a cry, two sighs, a slow climb, a shudder), bowed and never clicked, each swelling in and letting go over a fifth of a second. It is higher the tighter the line, lower the heavier the cargo, and 13 dB quieter on a line with no strain than at its limit, where it is still 12 dB under a smash. Waits between them are worth 1.5 to 3.4 s of full strain, and about four times that on a steady line, drawn afresh each time so it never ticks like a clock and counted in presented time so it holds at any frame rate |
| Towed rock closing on a target | loop | `tow-riser`, an endlessly rising Shepard glissando over a sixteenth-note rush of air: from the cargo's course the game predicts the frame it strikes a rock or reaches a furnace's intake, and over the last 110 frames (1.8 s) the riser climbs faster and brightens, barely louder, while the score's lows and kit fall away, so the hit is a drop. A fast swing with nothing ahead has a hint of it. It has no key, so it never clashes with the score |
| Furnace intake | `furnace-swallow` | A roaring flare with crackle on the frame the rock vanishes, a throat that climbs from 44 to 150 Hz as the rock goes down and shuts with a gulp, then an updraft sweeping up the stack; the `delivery` stinger sounds a quarter second later, as the payout's figure reaches the top of its count over the furnace (`playPayoutFanfare`), and the figure landing in the credits counter plays `furnace-reward` (a register clack and bright coin chord, a warm brass major stab and a rising music-box chime, moved to the chord the score is playing, with no noise layer, so it never sounds like a smash), and a `reward-glitter` cascade of coin glints under the end of the chord. The figure is heard all the way: `payout-count`, a coin for each of seven steps as it counts itself out over 0.34 s, climbing two octaves of the score's chord, `payout-stamp`, a die struck into metal on the frame it stands at its full amount (with a push of air under a rich haul), and `payout-flight`, a shimmer that climbs for as long as it flies to the counter. The points and the build order change on that same frame; a crewmate's delivery plays the quieter `hud-crew-credit` when it fills your build order. The band is out between them (see [Mix](#mix)) |
| Lit furnace nearby | loop | `furnace-roar`, swelling and brightening as the ship nears the rim, panned to the furnace's side, silent beyond 700 units past the rim |
| Ore banked at a hearth | `ore-drop` | A scoop of ore landing in the tray as the hold empties, well under a delivery and with no fanfare: `furnace-reward` and its stinger belong to delivered rocks |
| Settlement level reached | stinger | `milestone` fanfare |
| Resource Tap ejection and pickup | `tap-eject`, `loot-pickup` | Crystal phrase; a pickup has six strikes, from a glassy bell to a dull one with grit, never the same twice running, and climbs a note for each piece in a row (see Resource orchestration) |
| Loot break | `loot-break` | Light glassy burst |
| Satellite collect, equip, break | `satellite-collect`, `satellite-equip`, `satellite-break` | Confirming arpeggio, seated click, crunch |
| Contour lock, release, break, flick, blocked flick | `contour-*` | Bright snap over a heavy coupling clunk with a low end that briefly ducks the score, so the catch is felt; a hard crack on the frame the pilot lets go, the line twanging away down the rail, the held speed bursting out past the hull and sparks raining off into a long wide tail, as loud as the ride was long: next to nothing under half a second and all of it from 3.5 s (`playContourRelease`); a crack, a falling twang and loose sparks when the rail is lost; swish; dull refusal |
| Riding a contour rail | loop | `contour-hum`, a magnetic hum on the rail's chord shimmering eight times a second with sparse electric ticks, for as long as the lock holds, rising in pitch, level and brightness with the hull's share of the rail's top speed, swelling as the ride charges over its first two seconds and straining upward through a bend |
| Boost Coupling ignition | `boost` | Rocket ignition with a rising tail |
| Scout scan | `scan` | Sweeping sonar ping |
| Engine | loop | One loop per hull class: a plasma thrum on the hull's note (Scout 110 Hz, Hauler 55 Hz: an A, reached at full speed under thrust, so a cruise is in tune with the score). The Scout is a smooth flutter under a turbine's whistle at 2.5 kHz; the Hauler chugs, seven strokes a second, and the pilot's own has a second loop under it, `engine-heft`: big pistons, each a thump falling from 160 to 85 Hz with a knock at 300 Hz a phone can play, that swell with thrust and a loaded line and fall away the moment the brake is on, so either hull is known by its engine alone. All of it sits over a trace of air and roar; level, pitch and brightness follow thrust and speed, lean up as a turn is made (a turn held on settles to a quarter of that within a second, so a long curve never sings over the score, and the hands' small corrections are evened out over a tenth of a second) and dig in on a contour lock, every new demand (throttle, turn, lock) past those of the last second or two makes it surge before it settles within a second, and on a straight it hunts a little, like a turbine holding its speed, and a brake drops it to a low, dull idle, so the hands are always heard. It is a purr under the score, never a held note or a bed of noise; a taut tow line drags it down (up to 18% lower and 4 dB quieter), so the cable's strain is the voice of a haul |
| Flight air | loop | `flight-air`, a wide two-band rush of air and a thin hiss: silent at rest, then a rush under the engine that rises with the square of the hull's speed and leans in through a turn |
| Hard bank | `bank-whoosh` | Air folding over the hull: a band of noise sweeping up and back down, with a low push; 4 takes of different shapes (a flick, a long lean, a low heave, a bright slice). A turn past 80% of a full-rate turn (the nose's or the flight path's) at more than 50% of top speed throws one, under the pilot's own hits, placed 160 units off the side the hull turns toward, so it pans with the bank; it re-arms once the turn eases under 45% (a steady curve holds about 30%), at most one every 5 s, louder for a harder and faster turn, so a steady orbit is one whoosh and not a train |
| Engine on and off | `thrust-on`, `thrust-off` | Each hull has its own: the Scout's turbine lights with a tick and shoots up a fifth on a bright jet, and runs down a sixth with a sigh; the Hauler coughs twice in the chest before its big burner opens behind the second, and chokes with its valves clapping shut. 3 takes on, 2 off, each time the throttle opens or closes off a contour rail; as it opens the score's lows dip 3 dB for 0.2 s so it is heard |
| Rock skimming past | `pass-by` | Air torn by the pass, its band rising as the rock closes and falling as it recedes, a faint whistle gliding with it and a low push of air; 6 takes that differ in length, height, body and flutter, each swelling for 0.3 s to its loudest and pitched by the rock's size, a boulder a full octave under a pebble; from the rock's motion relative to the hull the game predicts the nearest point of each pass and, when it lies within 340 units (rim to rim) at more than 40% of top speed, starts the take 0.3 s ahead of it at the rock, up to 14 dB quieter for a slow or distant pass and 8 dB quieter still while cargo hangs on the line, once per pass and at most one every 1.8 s, always under the pilot's own hits |
| Wingmen | loop | The two loudest other pilots on screen play their hull's engine loop, well under the pilot's own, panned and dulled by distance |
| Interface | `ui-hover`, `ui-tick`, `ui-confirm` | Title-screen hover glints (once per control), overlay toggles, and the HUD's credits counter (`src/rendering/hud/hudFx.ts`) taking a payout. On its land frame comes `hud-credit` (a small click, thump and bell dyad, well under the reward chord it lands with) for a delivery or banked ore, then `hud-count` ticks climbing seven semitones while the counter rolls; points earned in the field land as one light `hud-ore` tick |
| Ship pick | `select-scout`, `select-hauler` | Each hull answers in its own voice, no louder than the theme it plays over: the Scout a light latch and a bright two-note chirp, the Hauler heavy servos, a clamp and one deep engine rev |
| Hangar | `hangar-door`, `hangar-explode`, `hangar-unlatch`, `hangar-seat`, `hangar-dock`, `hangar-lock`, `hangar-swap`, `hangar-select`, `item-foil`, `item-metal`, `item-ore`, loop `hangar-hum` | The bay doors parting; opening the hull: a rush of air and a clank per module unlatching, each a step lower; reassembly: a rising servo whine that hushes the score by 20 dB and the hum almost to nothing, and stops just short, then `hangar-lock` as the last module lands, the ones before it unheard in that hush: one heavy blow of metal with a long tail over `hangar-mass`, a push from about 100 Hz down to 37 Hz with a deck ringing low under it, the loudest beat in the hangar, then `hangar-ignite` as the engines light (the Hauler's `thrust-on` takes); fitting a module: a swap stinger as the old part leaves, then `hangar-dock` as the new one is home, the same metal without the push; choosing a slot: `ui-confirm`; choosing an inventory item: what it is made of, no louder than a tick (foil creaking for a satellite or silk, a steel knock for a tool, dry stones for an ore pod); a low hangar bed loops while the screen is open. The hum stays far under the refit's own sounds, and the score stands back for as long as the hangar is open (see [Mix](#mix)), and ducks further for a moment under the unlatch, the swap and the lock |
| Enter Universe | `launch-ignition` | Engine spool-up, then `LAUNCH_HUSH_SECONDS` of dark in which only the coals tick alight in the bells, then the ignition: crack, sub thump and a roaring burn, landing at `LAUNCH_SWELL_SECONDS` with the engines' flash at the lens and the `launch` stinger's downbeat; the hull shoots away, and through the clouds (`LAUNCH_CLOUD_SECONDS`) the wind climbs from a rush to a scream round the engines and one rising line, swelling into the landing |
| The launch sets the ship down | `launch-landing` | One low, clear hit as the ship stops and the band comes back, just before the HUD slides in. A launch cut short, or a join with no launch, plays none |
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

The local pilot's own gun and chips play at full weight and bring the score's
drums in. A wingman's laser (`wing-shot`) is 13 dB and chips (`wing-hit`) 9 dB
under them and up to 12 dB more with distance (`farDb`), dulled by a low-pass of their own (`toneHz`) before distance takes
more, spread over 3 semitones and 5 dB either way, held back by up to 170 ms at
random (`swayMs`) and left out altogether four times in ten (`skips`), so a crewmate firing on a steady trigger reads as company and
never as a clock. A break is the pilot's own when the server says so: `asteroidDestroy`
names who broke the rock (`breakerId`), on its first hit or its last, by shot, ram or swung
cargo. A rock the pilot did not break plays `wing-break`: its burst, its
fall and, the bigger the rock, the weight of its boom, at least 10 dB under the pilot's own and up to 12 dB more with distance, dulled, at least 45% to the side it is on (`side`),
one at a time, with no duck or stinger, so a crew at work is distant weight and never the pilot's news. A towed-rock smash is everyone's moment
and always plays in front, attenuated only by distance.

A mining chip, a break and a furnace swallow arrive between frames, but their
flash is drawn on the next presented scene, so `playRockChip` and
`playRockDestroyed` hold the sound and
`flushFrameSounds` voices it from the frame that draws it (a break's burst, not
the crack it holds before), the way the hull
crunch is voiced from the frame that draws the red flash. A held sound older
than 600 ms (a hidden tab, a stalled scene) is dropped rather than played late.
A built frame reaches the screen about one frame period later, so these
frame-synced sounds (the chip, the break or smash with its stinger and duck, the
swallow, the hull crunch) start `framePresentationDelay()` seconds late
(`CueOptions.delaySeconds`): 0.9 of the measured frame period (averaged over
about five frames, gaps past 600 ms left out as stalls), less the audio
output's own latency, at most 0.5 s. At 60 Hz this is about nothing; on a slow
phone drawing ten frames a second it keeps the crack from leading its flash.
The share is measured: over 41 hits in the harness's desktop and phone captures
the frame showed one whole period after its scene was built. The score's
breath lets go, and its band comes back in, at that same delayed moment, so the
bass never returns ahead of the hit.

## Mix

```text
world loops ───────── beds ─ pump ─ thin ─ carve ─ note ─ width ─┐
world effects ─────── sfx ────────────────────────────────┤
air past the hull ─── air ──────────────────────── width ─┤
score ─ layers ─ music ─ breath ─ lows ─ hole ─ settled ─ side-chain ─ carve ─ width ┤
stingers ──────────── accents ──────────────────── width ─┴─ muffle ─┐
own hull hit ─────── focus ──────────────────────────────────────────┼─ master ─ weight ─ limiter ─ trim ─ soft clip ─ guard ─ speakers
interface ─────────── ui ────────────────────────────────────────────┘
```

`src/audio/mixer.ts` builds the graph. The master sits 14 dB up. The `music`
bus sits 7.5 dB down and the score plays at the level of the section it is in
(`SECTION_LEVEL`, see [Adaptive score](#adaptive-score)).

**The breath.** The score's `breath` is a 24 dB per octave high-pass that idles
at 20 Hz. As a payoff the game can see coming gets near (`build` in `readScoreState`, see
[Adaptive score](#adaptive-score)), `holdBreath` climbs it to 240 Hz, taking the
kick, the bass and the warmth out of the bed, and snaps it open (time constant
12 ms) on the hit; a build that comes to nothing lets go over about a second. The impact's thump lands in an empty low end, and the groove
returning under the debris is the drop.

**Behind a sheet.** While any overlay covers the game (ship tools, the hangar, the
town store, the map), `settleScore` stands the score 9 dB back behind a 900 Hz low-pass,
whatever section it is in, and lets it up again as the sheet closes.

Stingers play on `accents`, at the
same 7.5 dB down, each at its own level, and no impact ducks them: a break's
stinger sits well under its hit as the musical tail, and when it rode
the ducked score bus it bloomed only as the duck let go, a quarter second
after the flash. A 20:1 limiter above -1.5 dBFS with a 50 ms release is a safety, not a
level: the ladder keeps everything but a smash's first milliseconds under it,
and a crack's peak is left to the clipper, which has no memory (a -4 dBFS
limiter with a 120 ms release caught every crack and held the body under it,
so each break swelled for a tenth of a second after its own hit);
`trim` takes back exactly the makeup gain Web Audio's
compressor adds (so the quiet bed of open space is not lifted toward a smash), and a
4x-oversampled soft clipper is linear to -6 dBFS and bends into a -3.8 dBFS
ceiling. Its oversampling filter rings over that on the first sample of a square front, so a plain clipper after it (`guard`)
holds the output under -3.5 dBFS. The margin under the usual -1 dBTP is for lossy
re-encoding: an Opus recording of the game overshoots a hard-held ceiling by up
1.5 dB or more on a sharp hit, so effects keep their clicks at a millisecond
or more of attack (the furnace reward's 0.4 ms register clack overshot by 3
dB). There is no glue compressor: it narrowed the distance between cruising
and a smash. `muffle` is a shared low-pass over the world and the score that
idles open; `hull-damage` closes it to 1.4 kHz for 0.14 s, at most once a
second, and it opens over about half a second (time constant 0.16 s), so the
world swells back rather than switching on; a hull scraping along a rock never
buries the mix, while the
pilot's own hit (`focus`) and the interface stay crisp. Big events side-chain
every bed by their rung's depth, the whole score and the world's loops on
`beds` (engines, tow strain, furnace roar) alike: it closes within about 10 ms
(time constant 4 ms), so the bed is already down on the hit's first frame,
holds, then opens with a 130 ms time constant (about 400 ms back to full). The
same side-chain cuts the score's `lows` shelf (under 280 Hz) twice as deep, up
to 24 dB, so the impact's sub drop and body own the low end for their moment
without the whole score pumping. A break's stinger starts 90 ms after its hit and a
smash's 120 ms, so noise leads and the band's chord rises out of it; a delivery's sounds
as its payout has counted itself out, a quarter second after the swallow, and a death's 120 ms after the collapse, which it runs down with;
only milestones, builds and discoveries
wait for the score's grid.
Stingers duck the score (`layers`) by their own depth from the moment they
land; overlapping ducks keep the deepest depth and the latest release. A big
outcome (a smash, a delivery, a milestone, a discovery, a build finishing)
drops the band instead (`dropAndReturn` in `src/audio/music.ts`): the score
falls to 8% of its level within about 30 ms of the stinger landing, so the
accent speaks over near silence, then on the first half bar at least 0.8 s
later the whole band comes back at the head of a phrase, every layer full, led in by a beat of
falling toms and snare that ends in a crash on the landing (`score-fill`), and
plays on for two bars, so the score punctuates the moment, celebrates it and lets go.
A delivery is the end of the work, not the start of more: its chord rings alone for at least
1.6 s and the band comes back calm, swelling up under the last of it. The return stays under the hit it stopped for: its first kick is
never louder than the smash it answers. A death stops the band the same way and
keeps it out for at least 2.6 s and until the ship is whole again
(`resumeScoreAfterDeath`), when open space swells back.
A delivery does it in two steps: the band stops on the
swallow's hit (`holdBandForDelivery`), and the stinger, as the HUD's figure finishes counting,
sets the return. If no payout
comes, the band comes back on the first half bar 2.5 s after the hit.

On phones and tablets (a coarse pointer) the lows leaving `weight` under
130 Hz also feed a saturator whose upper harmonics, kept between 150 and
900 Hz, are mixed back in at 0.32 of the dry level: a handset speaker plays
nothing at a kick's or an impact sub's 41-54 Hz, but the ear rebuilds the
missing fundamental from its harmonics, so the groove and a smash still thump
there. The lows themselves stay in, for headphones and larger speakers, and
the title and the score play within about 1.5 LU of their desktop level.

The score also rides under the moment-to-moment effects, the way a mix
engineer's side-chain compressor would hold a score under gunfire. The
one-shots on `sfx` and `focus` (never the looping beds, which would hold the
score down for as long as the pilot flies) are rectified inside the audio
graph, smoothed by two 3 Hz low-passes (a rise and fall of about a tenth of a
second) and shaped into a cut on the score of up to 5 dB: a lone laser takes about 1 dB, a mining burst 3-4 dB and a break all of it, on top of its rung's
duck. The same key pulls the score's `lows` shelf down by up to 9 dB more, so a
kick that lands on the pilot's own mining hit steps out of its way. Because it runs at audio rate in the graph, it follows every shot and
chip without any script on the frame loop, and the score swells back between
them, so the effects are heard over drums that never stop for them.
The whooshes of flying (`pass-by`, `bank-whoosh`, `thrust-on`, `thrust-off`) play on `air` instead, which is
heard the same and keys nothing: a pilot passes a rock every second or two, and
while they keyed it open space lost its kick and bass for seconds at a time.

On phones and tablets the effects (`sfx`, `air` and `focus`) also pass `handsetVoice`: a 3 dB
presence lift at 2.5 kHz, where a handset speaker is loudest, so a
crack, a chip and a shot bite there, and a 3.5 dB lift at 260 Hz, the lowest it can
still move, so a hit, a dented hull and a smash keep a body.

**The kick leads the engines.** The hulls' engines hold an A at 110 Hz, where a kick and a bass speak. `note`, a fixed 6 dB dip at 112 Hz,
takes the world's loops out of the way there, and `pump` pushes them down up to 6 dB more on every kick: the drums also feed `beat`, which
nobody hears, and a follower on what it holds under 150 Hz drives the dip.

Two fixed tone stages set the mix's balance against the reference games'
clips. `carve`, a broad dip at 320 Hz (Q 0.7; 8 dB on the world's loops, 4 dB
on the score), keeps their low-mid hum out of the band where an impact's body
speaks; `weight`, a 4 dB shelf under 90 Hz on the
master, gives the whole mix its sub-bass floor ahead of the limiter. `width` raises whatever
differs between the two channels of the score, its accents, the world's loops and the air of flying by 90% above 220 Hz.
The world's one-shots never pass it: an impact's attack and its sub stay in the middle of their own place, and only
its tail spreads, by as much as it was rendered with. The kit is stored in mono, so `src/audio/overheads.ts` gives it
sides of its own: three short echoes of what it plays over 700 Hz, added to one side and taken from the other, which leave the kick and
every body in the middle. The sides sit about 4 dB under the middle in open space and 6 to 9 dB under it at work, on a tow and in a fight,
inside the reference games' 3-10 dB, and nothing in the middle changes, so the
mix still folds down to one speaker cleanly.

`src/audio/soundEngine.ts` plays each voice through its own gain, optional
low-pass and stereo panner:

- **Placement.** World cues are culled outside the viewport, attenuated with a
  smoothstep falloff, panned by screen position (at most 80% to one side, less the farther
  its cue reaches, so a smash at the screen's edge still fills both channels) and
  muffled by a low-pass as they recede. A cue's `reach` stretches that falloff,
  so a smash at the far side of the screen still lands nearly full while a chip
  there is faint. Cues without a position play centred.
- **Variation.** Each cue picks a take that differs from its last one (round
  robin across 4 takes for shots and hits) and applies its own pitch jitter (±1
  semitone for shots, ±1.5 for mining hits, ±1.6 for each break layer (a crystal's chime takes none: it is a note), ±3 for a wingman's fire) and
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
  is skipped, never replayed late. An MP3 opens with the encoder's delay and up to 20 ms of
  faint pre-echo, so each one-shot plays from just ahead of its attack (`onsetSeconds` in
  `sampleBank.ts`) and every layer of an impact lands on one sample; loops play inside a padded region so they wrap seamlessly.

`src/audio/spatialAudio.ts` owns the placement plan and `withoutWorldAudio`, which
applies a reconnect baseline without replaying events the pilot missed.

## Adaptive score

The title screen loops a 32-bar theme at 100 BPM, 77 seconds before anything
repeats. It opens on the theme itself, sung in octaves by the lead over a blast, a crash, the
kit, the bass and brass stabs, so the tune is known inside two seconds; bars 3-4 pull
back to the bells and a plucked arpeggio, a tom fill leads into bar 5, and
the full kit and lead drop in again with a crash about 10 seconds in. Bars 15-16
break down to the bells; bars 17-20 state a second tune in half time under a
riser; the hook then returns doubled with stabs for ten bars, and the last two
bars fall back to the opening. It has no hat grid:
its time is kept by the bass, the kick and claps and the bells, so the
in-game drums' hats are new when play heats up. It plays at about -17 LUFS, level with quiet work and well under danger, so the loudest
thing in a session is something the player does in it. Enter Universe's `launch` hit
stands about 8 dB over it and falls away within a second, so the score's first bar is
heard arriving under it. It also opens with the page wherever the browser allows: a
browser that reports its policy (`navigator.getAutoplayPolicy`) is taken at its word,
Chromium (which cannot say) gets its audio context at once and starts it the moment its
policy permits, at load where autoplay is allowed or on the first touch otherwise, and
WebKit, which unlocks audio only for a context created inside a gesture, waits for that
touch. That first tap lands on a hit of its own (`title-hit`, a fiftieth of the theme's size, fetched as the page opens and
decoded first): the theme's first chord in full brass over a low blast, and the theme comes in on one of its bars. Enter Universe plays the `launch` swell, fades the title over 1.5 seconds and
schedules the flight score on the swell's downbeat, the instant the launch ignites
(`LAUNCH_SWELL_SECONDS` after the click), whether or not the server has answered the
join yet; the score swells in, so the hand-over has no gap,
and a failed join brings the title theme back. The launch plays the open space section with
its breath held (`LAUNCH_BUILD`, from `noteLaunch`), so the ship's flight is heard over
a thin band; if a slow machine or a late server keeps it in the air more than half a bar
past its landing, the breath lets go and the drums carry the wait. The world's own
effects and loops, other pilots' breaks above all, are shut out of the mix for the whole
flight (`holdWorld` in `mixer.ts`) and swell in about half a second after the landing's
hit. The landing, a bar and a half after the ignition (`LAUNCH_DONE`, `landScore`),
opens the breath and leads the band in with a fill. The `launch-ignition` effect carries
the ship itself: the press (a breaker thrown, a thump and the reactor catching), then
the hit, a roar that climbs for `LAUNCH_HOLD_SECONDS` while the pad
holds the ship, and its pass as it tears free.

The flight score is five written sections, each 64 s long at 120 BPM: an A idea and its
answer, a B idea and its answer, eight bars apiece. The keys are related and the tempo is one, so any section can
follow any other on a bar line. `src/audio/scoreSheet.ts` holds the chord of every bar, and `scripts/sounds/score.ts` writes the parts.

| Section | Writing | Level with play over it | What starts it, and for how long |
| --- | --- | --- | --- |
| `explore` | A minor, a groove to tap to: a deep kick that leans into each half bar and then falls in on every beat, rim and clap, a hat on the off-beat, a bass moving in eighths and, under it, the root held at 37-65 Hz (`floorLine`), all under a wide pad. A lead says the theme once in front of it, rests for longer than it sang, and says it again on another chord, with far bells repeating its last three notes; speed, and a crew heard at work near by, open a plucked run, a soft shaker and glints of metal | about -15 LUFS | Nothing else is happening |
| `home` | C major, a walking groove over long low roots: the theme whole and warm, lead over brass and bells, on every chord of the way in | about -14 | The hull, laden or not, within 1,000 units of a lit furnace's rim (until 1,500) after time away from one |
| `work` | D minor over the full kit from the first hit: a riff, sixteenth hats and the theme cut in half and thrown across the beat, one half a bar; the lift brings in the other half, so a chain of breaks puts the tune together | about -13 | The pilot's own chips and breaks (4 bars after the last) and a towed smash nearby (4) |
| `haul` | D minor, half time and heavy: the deepest kick, a big snare that lands late on three, toms, hats on the half beat, a bass that leans and long dragged roots at 37-65 Hz, under the theme at half its pace; as the furnace comes near a second backbeat, a riff and open hats tighten it to full time | about -14 | Cargo on the pilot's line, for as long as it hangs there and 2 bars after |
| `danger` | E against F, a flat second that never resolves: a kick on every beat, a galloping bass, brass stabs and a lead that keeps falling back to the note it started from, until its third phrase throws the theme back at the pilot, bent out of its key | about -12, with 5 dB more low end than open space | A hull hit or spilled cargo (2.5 bars), and a `pushMusicThreat()` holder such as a hunting spider, until 2.5 bars after it lets go |

**One theme ties the game together**, six notes in a 3-3-2: up a fourth, two steps back to where it began, a dip under it and home (E A G E D E
in the title's A minor). It starts on a minor chord's fifth or a major chord's third, so it is the same tune on every chord there is, and
`theme` in `harmony.ts` is the only place it is written. The title sings it whole and answers it; every section has its own way with it (above); the `delivery` stinger pays with it.
In open space it is heard for less than half of any phrase: a tune the player waits for is one they hum.

Each phrase is stored as three files that start on the same sample and ring on for a bar under the next phrase: `kit` (every drum, mono; on a haul the bass too),
`bed` (bass, harmony, tune and air) and `lift` (what the band adds as the moment asks for more).

**The drums carry the pulse.** `score.ts` writes the kit as bars of sixteen characters, a dot for a rest and 1 to 9 for how hard
the stroke lands, with a few milliseconds of late or loose timing per voice. The kit is brought up over the balance its section was
rendered with, most of all when working, hauling and in danger, and the band makes the room (`KIT_LEAN`, `BAND_LEAN` in `music.ts`),
because the pilot's own shots and breaks fill the same highs the hats live in. Every pass of a section keeps one breather, a phrase
of eight bars without its kit (`BREATHER` in `scoreSheet.ts`).

**No section repeats itself exactly for at least three minutes.** `planPhrase` counts the phrases a section has
played, for the whole flight: each of three passes through the four phrases rests other layers for other bars, and the drum fills
between phrases run on a cycle of five. A section that comes back goes on where its form left off, at the head of its next idea.

**The score follows this pilot**, never the crew around them: with three pilots and the
workers in one field somebody is always breaking a rock, and a score that answered
all of them played its drums without end. They only bring open space's plucks and percussion up. Only a tow smash nearby is everyone's. Shots alone and a crash
warning move nothing. `src/audio/scoreState.ts` decides; danger comes before mining, mining before the haul, and the
haul before the hearth, so a delivery run tightens all the way to the furnace and the homecoming follows it. A new event plays a cue and gives it
a row in `CUE_SECTION`. Pair every `pushMusicThreat()` with `clearMusicThreat()`
(`src/audio/musicThreat.ts`); counts nest and leaving the playfield clears them.

A step up comes in on the very next beat: the kit is there a beat after the first chip or the latch, and danger brings a slam of
its own (`score-slam`). The event that starts a section wakes the score at once. Every
step down or across waits for the bar line, and the section before it rings out under it. The score
looks every 250 ms otherwise. Four readings move the levels inside a section:

- **lift**, how much of that layer plays: speed and hard turns in open space, and up to 45% more for a crew heard firing, chipping and breaking near by; at work how worn the rock under the laser is, and a step more with each break in a chain, full at three;
  on a haul how near the furnace is; how near the hearth is on the way home. A smash, breaks in a row (two within 8 s, a rock of
  80 units or more counting as two), a landing and a big outcome's return fill it for 2-3 bars;
- **strain**, how hard the line pulls on how heavy a rock. The pads and the lead lean back up to 3 dB for it, the kit never does;
- **build**, how near a collision the game can see coming is: towed cargo on
  course to strike a rock or enter a furnace within 110 frames, or the hull on
  course to ram a rock within 45. The approach to a furnace on a haul adds a third of it over the last seconds;
- **a sheet over the game**, which stands the whole score back (see [Mix](#mix)), danger included.

**Decoded music stays under 80 MB.** A decoded phrase is about 17 MB, so `src/audio/scoreShelf.ts` holds three at most: the
one playing, the one that follows it (decoded only once its own predecessor has rung out) and the
one danger would open with. Flight's stingers take about 25 MB more; the title and the launch's swell are let go when flight begins.
The first section is fetched under the title and play never waits for it. Once a section sounds, the other
phrases' files (10 MB in all) come in behind it one at a time and are kept compressed. A phrase that cannot be loaded is logged as an error and asked for again after 16 s;
until then the section playing plays on, repeating its last phrase if its own next one is missing.

Over the second half of a build the breath closes on the score's lows, and the drums and lift
step back by a third. The cue that resolves it (a smash, a swallow, a hull hit, the rock breaking) opens
everything on its own frame. Each approach holds the breath once: after its hit, or
2.6 s without one, the band plays on until the way ahead has been clear, so a hull
rubbing along a rock never keeps the low end out. An ordinary haul with nothing ahead keeps its kick
and bass, and a rock that goes in a blow or two is heard through its break's duck alone.

The `delivery` stinger is a fanfare rather than a ping: the theme in brass and bells over a chord across three octaves, with a boom, a crash and the
root in the bass, a sixteenth-note run up the chord and a high bell and shimmer on beat four.

Stingers are voiced in the chord sounding when they land, from the same table the score was written on: four chords are rendered and the rest are one of them
a few semitones away (`stingerVoicing`). A break's (at most
one every 0.9 seconds, and only for breaks heard at half level or more) sounds just behind the event, as the musical tail of its impact, and a delivery's as
the payout's figure reaches the top of its count over the furnace, a quarter second after the swallow, because a payoff that waits
for the beat lands after its picture has passed. A hull hit's `hurt` (at most
one every 4 s) is brass barking the root with a tritone over it and bending a tone down:
the only accent that leaves the key, so it is never taken for a reward. A
`death` runs the band's last chord down like a tape losing power. A milestone or build
waits for the next beat, and a discovery for the next bar. A towed rock's
smash has its own `smash` stinger rather than a louder break's: a low brass
chord slammed just behind the hit over the root and a crash (the smash's own blast is
the boom), a falling
three-tom answer and a second brass blast on the next beat, so the drop the
swing built toward lands as the band's biggest hit and never repeats the
mining break's accent. Breaks, smashes, deliveries,
hull hits and discoveries are voiced this way. Flight's stingers are
decoded behind its first phrase so the first delivery is heard; discoveries and builds load when first asked for. Music off stops
the score and every stinger without muting effects. The diagnostics panel reports the section, phrase and layer levels and what the shelf holds.

## Terrain spiders

Nearby spiders play sparse ominous tones; being hunted adds a descending
stinger and a faster pulse. These tones are synthesized live on the effect bus,
follow Sound Effects and stop on mute, hidden tabs and session cleanup. A hunted
pilot holds one threat reference, independently of Sound Effects, so the score
plays its danger section while Music is on.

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
separate lower accompaniment and upper melody positions. Ore banked in a row climbs the
pentatonic scale of the chord the score is playing (C major without music), one step a note, and stays at its top. Notes stand at least
75 ms apart, so a heap of ore is a quick run up the scale and never a chord; the run is
at most 230 ms behind the ore, and what lands past that is heard in the notes already due. After 1.4 seconds without an audible resource note the phrase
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
