# GeoRoids judging harness

Tools that let a lead or critic judge any GeoRoids checkout (main or a worktree)
the way a player sees it: real co-op sessions joined through the title screen,
clean frames at named moments, clips with game audio, blind comparison sets,
frame-time numbers and an impaired-network mode. Everything here is plain
Node `.mjs` plus one Bash launcher; no game code or repository config was
changed to make it work.

Run everything from this directory or through `harness.sh`. Output defaults to
`../harness-out/`, which `.gauntlet/aaa-2-5d/.gitignore` keeps out of Git.

## Prerequisites

- The checkout under test needs `node_modules` (`npm ci` in main, or the
  repository's worktree setup for a worktree). `stack.mjs` refuses a checkout
  without `node_modules/.bin/astro`.
- Node 26 on `PATH`, `ffmpeg` and `ffprobe`.
- Playwright and Chromium are preinstalled; never run `playwright install`.
  The repository's own Playwright may expect a browser revision the image does
  not have, so `browser.mjs` picks the first Playwright whose Chromium **and**
  video `ffmpeg` revisions are installed. It tries `HARNESS_PLAYWRIGHT` (a
  directory to resolve `playwright` from), the repository root,
  `/opt/node-tools` and `/opt/node22/lib`. On this image that is
  `/opt/node-tools` Playwright 1.63 with `chromium-1243`. Every summary records
  which one ran.

## Launcher

```bash
bash harness.sh help
bash harness.sh stack start|status|stop [...]
bash harness.sh capture [...]
bash harness.sh blind images|clips [...]
bash harness.sh perf [...]
bash harness.sh netem [...]
bash harness.sh baseline [--client-port 4310] [--checkout DIR] [--out DIR]
```

`baseline` starts a stack, captures every scenario at desktop and phone, runs
both perf cases into `<out>/perf.json`, and stops the stack even on failure.

## 1. Stack: client and server for any checkout

```bash
node stack.mjs start --checkout /path/to/checkout --client-port 4310
node stack.mjs status --client-port 4310
node stack.mjs stop --client-port 4310
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--checkout DIR` | main repository | Checkout to serve: main or any worktree |
| `--client-port N` | 4310 | Client URL `http://127.0.0.1:N/` |
| `--server-port N` | client + 1 | WebSocket game server |
| `--mode built\|dev` | `built` | `built`: `astro build` into a temp dir, served by `serve.mjs`; `dev`: `astro dev` with HMR |
| `--playground 1\|0` | 1 | `GEOROIDS_LOCAL_PLAYGROUND`: lit furnaces, pickups and starting points near Town Square |
| `--netem` | off | Put `netem.mjs` between client and server (see section 6) |
| `--server-log-level L` | `warn` | Server `SERVER_LOG_LEVEL` |

- The server runs `node --import tsx server.ts` inside the checkout with
  `GEOROIDS_WORLD_PATH` pointing at a fresh `world.sqlite` in a new temp
  directory, so every start begins with a new disposable world.
- The client proxies `/ws`, `/logs`, `/debug-reports` and `/health` to the
  server on the same origin, exactly as the Vite dev proxy does. Built mode is
  the default because it matches production bundling and frame cost; dev mode
  is there for quick iteration.
- State lives in `$HARNESS_STATE_ROOT` (default `/tmp/georoids-harness`) under
  `stack-<client-port>/`: `stack.json` records each process group with its
  pid **and** `/proc` start time. `stop` signals only those groups (TERM, then
  KILL after a grace period), never anything found by port, then deletes the
  world and the build output. Logs stay under `logs-<stamp>/`.
- Several stacks run side by side on different ports (one per worktree, say).
  `start` refuses busy ports or a live stack already recorded on that port.

## 2. Sessions and scenarios

`session.mjs` drives one co-op session in a single Chromium:

- an **observer** pilot (recorded) in its own context: `desktop` 1440x900 at
  DPR 1, or `phone` 390x844 at DPR 3 with `isMobile`, `hasTouch` and a phone
  user agent, steering and firing through real CDP touch events;
- **wingmen** (default 2, so 3 pilots in all) in their own contexts at a small
  desktop-layout viewport. They mix Scout and Hauler, fly abreast of the
  observer and can mine alongside it.

Every pilot joins through the real title screen, ship picker and **Enter
Universe** button. The observer turns **Sound** on (it is off by default for
players) and leaves **Music** at its default; wingmen join muted. Real clicks
or taps unlock audio. A join refused because a pilot of the same name from the
previous session is still in its reconnect grace is retried.

`scenarios.mjs` is data: each scenario names the observer's kit, the wingmen's
kits, and a list of steps from `actions.mjs`. Current scenarios and the frames
each saves:

| Scenario | Kit | Frames |
| --- | --- | --- |
| `title-screen` | Hauler | `title`, `picker-hauler`, `picker-scout`, `spawn-fly-in`, `spawn-fly-in-late`, `spawned` |
| `fly-cruise` | Scout | `cruise-a`, `cruise-b` |
| `mine` | Scout | `approach`, `hit`, `break`, `debris` |
| `tow` | Hauler | `aim`, `attach`, `drag-a`, `drag-b` |
| `deliver` | Hauler | `attach`, `approach-furnace`, `delivered`, `reward` |
| `smash` | Hauler | `attach`, `swing`, `impact`, `debris` |
| `take-damage` | Scout | `impact`, `after` |
| `town-square` | Scout | `arrive`, `lap-a`, `lap-b`, `menu` |

To change a mechanic's choreography, edit its action in `actions.mjs`; to add
a moment, add a step or a scenario. `probe.mjs` is the **only** file that
knows the game's internals: UI selectors (`#start-game`, `#ship-hauler`,
`#preference-sound`, `#gameCanvas`, ...) and `readGameState`, which reads the
existing production debug hook `window.gameController` (local player ship,
asteroids near the ship, connected players). If a redesign renames a selector
or moves that hook, fix `probe.mjs` and the rest keeps working.

## 3. Capture: frames and clips with sound

```bash
node capture.mjs --client-port 4310 --out ../harness-out/run-1 \
  --profiles desktop,phone --scenarios all
node capture.mjs --client-port 4310 --out ../harness-out/tow-only \
  --profiles phone --scenarios tow,deliver --image-format png
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--client-port N` or `--url URL` | 4310 | Stack to play |
| `--out DIR` | `../harness-out/capture-<stamp>` | Output root |
| `--profiles` | `desktop,phone` | Observer profiles |
| `--scenarios` | `all` | Comma-separated names |
| `--pilots N` | 3 | Pilots including the observer |
| `--image-format` | `jpeg` | `jpeg` (quality 90) or `png` |
| `--max-clip-s N` | 20 | Longer clips keep their last N seconds |
| `--no-sound` | off | Leave the observer's sound off |
| `--music on\|off` | follows sound | Force the observer's Music checkbox: `--music off` isolates effects, `--no-sound --music on` the score |
| `--keep-raw` | off | Keep Playwright's raw WebM |
| `--headed` | off | Show the browsers |

Output per profile: `<out>/<profile>/frames/<scenario>--<moment>.jpg` (page
screenshots: canvas plus game HUD, no browser chrome),
`<out>/<profile>/clips/<scenario>.mp4` (H.264 + AAC, 25 fps, faststart, no
metadata), and `<out>/summary.json` with each run's steps, how many harness
pilots and ships were on screen at each frame, page errors, the clip's audio
analysis and the browser used. Phone clips are recorded at 780x1688 (half the
DPR 3 backing size).

How the sound is captured: an init script wraps `AudioNode.connect` so every
connection to an `AudioContext`'s speakers is mirrored into a
`MediaStreamAudioDestinationNode`, which a `MediaRecorder` (Opus) records from
the moment the context starts running. At the end the recording is pulled out
as base64 and `ffmpeg` muxes it with Playwright's video. Both streams are
placed on the wall clock (`performance.timeOrigin` for audio, the page-open
time for video), so alignment is within roughly one video frame (+-40 ms) plus
Playwright's screencast latency. A clip is called `audible` when its audio has
more than 5 % of 50 ms windows above -50 dBFS; the game is quiet by design
(sound effects at 0.05 gain), so expect integrated loudness around -40 to
-55 LUFS.

## 4. Blind comparison sets

```bash
# 2 to 4 images: ours plus 1-3 references; labels A-D are shuffled.
node blind.mjs images --ours ../harness-out/baseline/desktop/frames/tow--drag-a.jpg \
  --ref ../mockups/haulers-towing-to-furnace.webp --out ../harness-out/blind/sets
node blind.mjs images --ours ours.jpg --ref r1.webp --ref r2.webp --ref r3.webp \
  --out DIR --layout grid

# Clips: each input may be trimmed with file.mp4@start-end (seconds).
node blind.mjs clips --ours ../harness-out/baseline/desktop/clips/mine.mp4 \
  --ref ../mockups/motion/gemini-gameplay-motion.mp4 --out ../harness-out/blind/clips
```

- Images: every panel is scaled to the same display height (`--height`,
  default 720) and padded to a common width under a bar showing only its
  letter. Two or three inputs go in a row, four in a 2x2 grid
  (`--layout auto|row|grid|stack`). The file is `<out>/<opaque-id>.png` with
  metadata stripped.
- Clips: per label `<id>-<L>.mp4` (re-encoded, at most `--max-s` 20 s),
  `<id>-<L>-filmstrip.jpg` (12 timestamped frames, `--frames`),
  `<id>-<L>-audio.png` (spectrogram over waveform); `<id>-filmstrips.jpg`
  stacks the strips; `<id>-summary.md` and `.json` give length, LUFS, loudness
  range, true peak, silent share (`silencedetect` at -50 dB for 250 ms), onset
  rate (50 ms energy rises), visual flashes (sharp brightness rises) and how
  many onsets land within 120 ms of a flash, a rough audio-visual sync signal.
- The answer key goes to `<out>/../blind-keys/<id>.json` by default, or
  `--key-dir DIR`. Hand critics the output folder only, never the keys folder.
  The command's stdout names the id and labels, not the mapping.

## 5. Perf: busy co-op frame times

```bash
node perf.mjs --client-port 4310 --case both --out ../harness-out/perf.json
node perf.mjs --client-port 4310 --case phone --seconds 30 --runs 3 --quiet-load 1.5
```

Each case runs a fresh 3-pilot session: the wingmen fly with the observer and
fire at rocks, and the observer cruises and fires, so the scene has ships,
bolts, debris and snapshots from three pilots. After `--warmup` (6 s) the
throttle is applied and the observer's native `requestAnimationFrame`
timestamps and `longtask` entries are recorded for `--seconds` (default 25).

| Case | Observer | CPU throttle |
| --- | --- | --- |
| `phone` | 390x844, DPR 3, touch, mobile UA | CDP `Emulation.setCPUThrottlingRate` 4 |
| `desktop` | 1440x900, DPR 1 | none |

The report gives fps, frame interval p50/p95/p99/max, the share of intervals
over 16.7, 20, 25 and 33.3 ms, long-task count and time, local-ship snap
frames and motion jerk p99 (to check prediction under netem), and the
environment: browser version, Chromium flags, headless or not, GPU feature
status, WebGL renderer, DPR, canvas backing size and CPU count. Recording is
off while measuring. Crew counts include only harness pilots (the server's AI
Workers are players too). Each run records the machine's load average at its
start and end; `--quiet-load N` waits (up to 5 minutes) before each run for the
1-minute load average to fall to N, because another stack or test run on the
same machine moves these numbers by several times.

Methodology follows `benchmarks/README.md` and
`docs/mobile-performance-research.md`: rAF intervals observe main-thread
scheduling, not GPU completion; the 4x factor is a CPU slowdown, not a model
of any phone; and the repository treats frames over 25 ms and p99 as the
headline jank signals. **Headless caveat:** headless Chromium here rasterizes
with SwiftShader or the CPU (the report's `webglRenderer` and `gpu` fields
show which), with every pilot's renderer sharing the same 4 cores. Absolute
numbers are therefore pessimistic and noisy; compare a branch against a
baseline measured on the same machine in the same session, and repeat with
`--runs 3` before trusting a small difference. Chromium flags used for every
harness browser: `--disable-background-timer-throttling`,
`--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`
(so hidden wingman contexts keep running and never stall the shared world) and
`--autoplay-policy=no-user-gesture-required` (audio can start without waiting
for a gesture; the observer still clicks).

## 6. Netem: impaired network

```bash
node stack.mjs start --client-port 4330 --netem --delay 150 --jitter 30 --loss 0.02
node perf.mjs --client-port 4330 --case desktop --out ../harness-out/perf-netem.json
node capture.mjs --client-port 4330 --scenarios tow,deliver --out ../harness-out/netem
node stack.mjs stop --client-port 4330
```

`netem.mjs` is a TCP proxy placed between the client's `/ws` proxy and the game
server. Each direction is delayed by `--delay` ms one way (default 150) plus
uniform `--jitter` (default 30). TCP cannot lose bytes, so `--loss` (default
0.02) is modelled the way a lost segment reaches the application: that chunk
and everything queued behind it stall for `--stall` ms (default 2 x delay +
100), order preserved. Statistics are written to the stack's log directory.
It can also run standalone:
`node netem.mjs --listen 4320 --target 127.0.0.1:4311`.

## Concurrency and worktrees

Give each stack its own `--client-port` (the server and netem ports follow at
+1 and +2) and pass the matching `--client-port` to `capture.mjs` and
`perf.mjs`. Frame-time numbers from runs that overlap on the same machine are
not comparable; run perf alone.

## Remove at cleanup

No repository configuration was edited. Biome, Markdownlint, Knip, ts-prune,
yamllint, gitleaks and Semgrep pass with the harness in place. Cleanup is:

- delete `.gauntlet/aaa-2-5d/harness/` and `.gauntlet/aaa-2-5d/harness-out/`;
- delete `.gauntlet/aaa-2-5d/.gitignore` (it only ignores `harness-out/`);
- remove leftover state in `/tmp/georoids-harness` (stopped stacks keep only
  their logs there).

## Phone touch input

The phone observer drives the game's own touch gestures through CDP
`Input.dispatchTouchEvent`, which is stateful: `touchStart` presses listed
points it does not hold yet, `touchMove` moves held points, and `touchEnd`
releases **the listed points** (all of them when the list is empty).
`pilot.mjs` therefore lifts a finger by sending only that finger with
`touchEnd`, gives every press a fresh id, and taps in-flight controls through
its own `tapAt`/`tapElement` instead of Playwright's `tap()`, whose empty
`touchEnd` would lift the held steer and brake fingers too. Sending the
fingers that stay down with `touchEnd` (as the harness once did) lifted the
steering finger instead of the brake: the brake stuck on, the ship stopped,
and phone `mine`, `deliver`, `smash` and `take-damage` failed.

Other phone rules the pilot follows: a steering finger lands only on the game
canvas (never on a HUD prompt), is held at least 320 ms so lifting it is never
a tap (a stray shot), and is lifted before a canvas tap, since a second
canvas finger turns a tap into a beam charge. The brake finger rests on its
own button, which canvas gestures ignore, so it stays down through taps. The
game only counts a finger lifted within 250 ms as a tap, by the touch events'
own timestamps, and each CDP touch waits for a busy software-WebGL frame, so a
tap carries explicit timestamps 40 ms apart, as a touchscreen stamps contact
times in hardware. The game's 500 ms long press on the ship (the tool picker)
runs on a real timer, though, so a lift delivered late can still open the
picker and hold the hull; flight then closes any such overlay with its Close
button and step reports count it (`strayOverlaysClosed`).

Step reports say why a mechanic was not achieved: `tow` lists each throw
(`latched`, `missed`, `tool did not fire`, `rock gone before the throw` with
where it was last seen), `deliver` lists each lost tow, and `mine` names the
rocks it gave up on (broken before the first bolt, or a dozen bolts without
damage). Hauls stop `towStandoff` from a rock (150 desktop, 130 phone),
braking early in proportion to speed, and throw from a standstill. `smash`
asks for a rock of r 34 or more and settles for r 24 (`fallbackMinR`) when
none is found. A hauler whose cargo parks it on a furnace intake rim turns
aside once to be released, as a player would. With nothing suitable in reach,
`mine`, `tow`, `smash` and `ram` search: they head for a matching rock the
client already holds out to its asteroid interest circle, and fly outward
blind only when there is none (the ground around settlements is bare). Rocks
knock each other about now, so `tow` only picks rocks drifting under 0.5
px/tick. The cargo shatters only on a hard blow (`IMPACT.CARGO_SMASH`), so each
`smash` pass is a straight run: back off to a run-up point, fly past the
target's flank at cruise and hold the line, so the cargo trailing on its cable
meets the target's edge at speed.

## Known limitations

- A hull held against a rock can be pinned by the game itself: the server
  resolves the contact on every tick and each impulse starts a new motion
  epoch, which snaps the client back to the server's pose before any of its
  poses can land (`ContactCombat` → `PlayerMotionService.applyExternalImpulse`).
  The ship then ignores steering for many seconds, so a haul times out. `tow`
  reports the epoch count it saw (`motionEpochs`) and names the pin in its
  reason; it is a game fault, not a harness one, and is not worked around.

- Choreography is scripted against today's mechanics. Pilots act through real
  input, but the harness decides when to fire, tow and brake by reading
  `window.gameController`; a scenario whose mechanic changes needs its action
  updated, and every summary run reports `ok` false with a reason when a step
  could not be achieved.
- Moments are timing-based, so two runs never produce identical frames. Rocks,
  other pilots' positions and AI Workers differ run to run.
- Audio is taken from the page's Web Audio graph. Sound played outside Web
  Audio (an `<audio>` element not routed through a context) would be missed;
  today the game uses Web Audio for everything.
- Audio and video alignment is approximate (see section 3); `syncScore` is a
  heuristic, not a measurement of latency.
- Perf is headless software rendering on a shared 4-core machine; see the
  caveat in section 5. It does not establish phone GPU behaviour.
- The phone observer emulates touch with CDP on a desktop Chromium; it proves
  layout and gesture paths, not a real phone's browser.
- Wingmen use a small desktop-layout viewport to keep three renderers cheap;
  they do not exercise touch controls.
