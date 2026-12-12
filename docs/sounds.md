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
| `scripts/sounds/dsp.ts` | Seeded RNG, oscillators, noise, biquads, envelopes, stereo widening, short algorithmic reverb, look-ahead limiter |
| `scripts/sounds/instruments.ts` | Reusable layers: transients, bodies, tails, sub-bass drops, plucks, pads, drums |
| `scripts/sounds/sfx.ts` | One recipe per effect asset; each variant uses its own seed |
| `scripts/sounds/music.ts` | Title theme, the three adaptive score layers and the stingers |
| `scripts/sounds/loudness.ts` | ITU-R BS.1770 K-weighted loudness (integrated and momentary maximum) |
| `scripts/sounds/generate.ts` | Renders, normalizes, limits and encodes every asset in `src/audio/soundBank.ts` |

Synthesis is plain arithmetic with seeded randomness, and the encoder is LAME
compiled to WebAssembly (`wasm-media-encoders`), so the output bytes are the same
on Linux, macOS, Windows and CI. Assets are 48 kHz stereo VBR MP3 at
`public/audio/sfx/<id>-<variant>.mp3` and `public/audio/music/<id>-<variant>.mp3`.

Each effect is stacked the way a sound designer would build it: a bright
transient for the attack, a pitched or noisy body, a filtered tail, a sub-bass
drop under big events, stereo width and a short room. Loudness is normalized
before encoding: one-shots to a momentary maximum of -15 LUFS, ship loops to -18
LUFS, score layers to -15 LUFS and stingers to -13 LUFS, with a -1.2 dBFS
ceiling enforced by the limiter. The previous palette sat near -45 LUFS in busy
play. In three-pilot harness captures the new mix sits near -19 LUFS
(momentary median) while cruising, -15 to -17 LUFS integrated while mining,
smashing or taking damage, and big events peak near -10 LUFS momentary, so
action rises clearly above the bed.

`src/audio/soundBank.ts` is the catalog: every asset id, its kind (one-shot,
loop, score layer, stinger, title) and its variant count. Adding an asset means a
catalog entry plus a recipe, then rendering only that id with `--only`.
`scripts/assets/references.ts` reads the same catalog, so the static-asset
manifest (`npm run assets -- inventory`) follows it.

## Playing sounds

Gameplay code never touches Web Audio directly. It names a cue:

```ts
import { playCue } from '../audio/soundEngine';

playCue('rock-break', { at: rock.position, material: rock.material });
playCue('shot', { at: laser.position, kit: ship.kitId });
playCue('ui-confirm');
```

`src/audio/cues.ts` maps each cue to its asset (which may depend on the
mineral, hull or impact intensity), bus, level, voice budget, pitch and level
jitter, flam guard (`minIntervalMs`), steal priority and optional music duck.
Helpers in `src/audio/worldSounds.ts` (`playRockDestroyed`, `playDeliveryReward`,
`playSettlementMilestone`, `playShipDestroyed`) combine cues with stingers.
`src/audio/music.ts` exports `playStinger(kind)` for `delivery`, `milestone`,
`death`, `discovery` and `build-complete`.

Cues already reserved for coming features: `trap-warning` (a telegraphed hazard
arming), `impact` (body-to-body contact; `intensity` above 0.7 plays a full
break), and the `discovery` and `build-complete` stingers. They are rendered and budgeted; wire them by calling
`playCue` or `playStinger` from the owning event.

## Cue inventory

| Event | Cue | Character |
| --- | --- | --- |
| Laser fire | `shot` | Scout: tight bright chirp; Hauler: heavier bolt with a low thump; 4 takes each |
| Mining hit on a deposit | `mining-hit` | Per mineral: ice glassy tick, crystal bell, metal clank, rubble thud |
| Rock break | `rock-break` | Per-mineral shatter with a debris tail; big rocks add `big-explosion` |
| Towed rock smashed into another | `tow-smash` | Layered impact, sub drop and long tail |
| Towed rock breaks on the line | `tow-snap` | Cable whip and recoil over the rock's own break |
| Ship destruction | `ship-death` | Deepest blast in the set; the local pilot also hears the `death` stinger |
| Local hull damage | `hull-damage` | Short metallic knock with a low punch |
| Respawn | `respawn` | Rising shimmer as the hull assembles |
| Tow launch, latch, release | `tow-launch`, `tow-latch`, `tow-release` | Cable whip, clamp seat, unclamp |
| Tow under load | loop | Creaking cable strain that follows the cable's pull on its cargo (`towCablePull` in `shared/towCable.ts`) |
| Furnace intake | `furnace-swallow` | Roaring gulp; the reward plays `furnace-reward` and the `delivery` stinger |
| Settlement level reached | stinger | `milestone` fanfare |
| Resource Tap ejection and pickup | `tap-eject`, `loot-pickup` | Crystal phrase (see Resource orchestration) |
| Loot break | `loot-break` | Light glassy burst |
| Satellite collect, equip, break | `satellite-collect`, `satellite-equip`, `satellite-break` | Confirming arpeggio, seated click, crunch |
| Contour lock, release, flick, blocked flick | `contour-*` | Magnetic clunk, soft release, swish, dull refusal |
| Boost Coupling ignition | `boost` | Rocket ignition with a rising tail |
| Scout scan | `scan` | Sweeping sonar ping |
| Engine | loop | One loop per hull class; level, pitch and brightness follow thrust and speed |
| Interface | `ui-tick`, `ui-select`, `ui-confirm` | Overlay toggles, ship selection, Enter Universe |
| Permanent disconnect | `connection-lost` | Quiet two-note warning, once |

Automatic thrust, steering, regeneration, map pan/zoom, ordinary snapshot updates
and repeated clicks on the equipped tool stay silent. Rewards, resource notes,
damage, equip and coupling ignition follow authoritative notifications or state
changes; duplicate and stale events cannot replay their cues. Local shots and
predicted boundary death answer input immediately. The server includes the hit
rock's `material` in `asteroidHit`, so a chip on a metal deposit clanks.

## Mix

```text
world/local effects ─ sfx ──┐
interface clicks ──── ui ───┤
score layers ─ layers ─┐    ├─ master ─ glue compressor ─ limiter ─ speakers
stingers ──────────── music ┘
```

`src/audio/mixer.ts` builds the graph. A gentle glue compressor (2:1 above -12
dBFS) takes a couple of dB off busy moments and a brick-wall limiter keeps the
output below about -1 dBFS. Big events duck the whole score (ship death 10 dB,
towed smash 9 dB, big explosion 8 dB, a rock break 4 dB) and stingers duck the
looping layers by 9 dB; overlapping ducks keep the deepest depth and the latest
release.

`src/audio/soundEngine.ts` plays each voice through its own gain, optional
low-pass and stereo panner:

- **Placement.** World cues are culled outside the viewport, attenuated with a
  smoothstep falloff, panned by screen position (at most 80% to one side) and
  muffled by a low-pass as they recede. Cues without a position play centred.
- **Variation.** Each cue picks a take that differs from its last one and
  applies its own pitch and level jitter, so repeated shots never play the same
  take at the same pitch twice in a row.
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

The title screen plays the title theme. After Enter Universe, three 16-bar
layers at 100 BPM (`score-cruise`, `score-work`, `score-threat`) start on one
sample-accurate time and keep running while flying; only their levels move.

`src/audio/musicIntensity.ts` turns what the pilot hears into two levels. Nearby
mining hits, breaks, extraction and tow activity raise **work**; damage, death,
big explosions and smashes raise **threat**. Each activity decays on its own over
5 to 7 seconds. Held states keep a floor: an attached tow (work 0.85), a travel
route (work 0.6), and any `pushMusicThreat()` holder such as a hunting spider
(threat 1). Pair every push with `clearMusicThreat()`
(`src/audio/musicThreat.ts`); counts nest and leaving the playfield clears them.

Every 250 ms `src/audio/music.ts` glides the layers toward their targets: the
cruise layer sits about 3 dB back while nothing happens, lifts with the work
groove and dips under threat, work and threat rise in 0.7 seconds and
fall over 2.2 seconds, and levels below about -40 dB settle to silence. Stingers
and the score are preloaded on entering flight so the first delivery is heard.
Music off stops every layer and stinger without muting effects.

## Terrain spiders

Nearby spiders play sparse ominous tones; being hunted adds a descending
stinger and a faster pulse. These tones are synthesized live on the effect bus,
follow Sound Effects and stop on mute, hidden tabs and session cleanup. A hunted
pilot holds one threat reference, independently of Sound Effects, so the score's
threat layer rises while Music is on.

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

One realtime `AudioContext` serves effects, loops, the orbit chime and music. It
is created only inside a trusted user gesture with Sound Effects or Music on;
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

`tests/support/fakeWebAudio.ts` is a recording Web Audio double: it decodes
fetched URLs into fake buffers and lets a test ask which sources actually reach
the speakers, and through which gains, filters and panners. The audio scenarios
in `tests/unit/audio/` drive the real engine with it:
`game-events-play-placed-varied-and-budgeted-sounds.test.ts`,
`adaptive-score-follows-what-the-crew-is-doing.test.ts`,
`one-audio-session-survives-phones-tabs-and-stalled-clocks.test.ts`,
`the-ship-hums-and-its-tow-cable-creaks-and-snaps.test.ts` and
`pickups-and-extraction-form-a-crystal-phrase.test.ts`.
