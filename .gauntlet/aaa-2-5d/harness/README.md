# GeoRoids judging harness

Tools that let a lead or critic judge any GeoRoids checkout (main or a worktree)
the way a player sees it: real co-op sessions joined through the title screen,
clean frames at named moments, clips with game audio, blind comparison sets,
frame-time numbers and an impaired-network mode. Every capture runs on a
staged world: a fixed seed and a scene holding only what that capture needs,
so each scenario passes by construction rather than by finding a usable rock.
Everything here is plain Node `.mjs`, one Bash launcher, one optional Python
helper (`onsets.py`) and a runner's setup and workflow (`remote/`); no game code or
repository config was changed to make it work.

This is a manual judging tool, not a test: nothing in `npm test`, the gate or CI
runs it, and nothing merges on its output. Except for `stepped.mjs` (see
"Stepped recordings"), it runs in real time on purpose,
because what it records only exists in real time: clips with the game's audio
placed on the wall clock, frame-time numbers, an impaired network and the
WebGL2 renderer a player sees. Because its timing varies run to run, it
records no verdict: `summary.json` says `"verdict": "none"`, and its runs and
steps carry measurements and notes, never an `ok` or `achieved`. A step whose
note says `timeout` is a capture to look at and re-stage, never a verdict on
the game; the deterministic pass/fail checks are the player scenarios in
`tests/` (`tests/AGENTS.md`).

Run everything from this directory or through `harness.sh`. Output defaults to
`../harness-out/`, which `.gauntlet/aaa-2-5d/.gitignore` keeps out of Git.

## Prerequisites

- The checkout under test needs `node_modules` (`npm ci` in main, or the
  repository's worktree setup for a worktree). `stack.mjs` refuses a checkout
  without `node_modules/.bin/astro`.
- Node 26 on `PATH`, `ffmpeg` and `ffprobe`.
- Optional, for `onsets.mjs` only: the sound-analysis venv, from the
  repository root `bash scripts/setup-asset-tools.sh --sound`
  (`docs/asset-pipeline.md`).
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
bash harness.sh remote capture|run|fetch [...]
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
| `--seed N` | `0x7ec01d` | World seed every world of this stack starts from |
| `--netem` | off | Put `netem.mjs` between client and server (see section 6) |
| `--server-log-level L` | `warn` | Server `SERVER_LOG_LEVEL` |
| `--live-minutes N` | 120 | How long an unused stack stays up |

- The server is `stage-server.mjs`, run with `node --import tsx` inside the
  checkout: the checkout's own `createServerInstance` on the realtime loop,
  started from `--seed`, with `GEOROIDS_WORLD_PATH` pointing at a fresh
  `world.sqlite` in a new temp directory, so every start begins with a new
  disposable world. It adds three loopback-only `POST` routes (the client proxy
  does not forward them):
  - `/harness/scene {worker, spiders}`, before anyone joins, holds the AI
    Worker fleet and the spider field (nest guards, roamers) unless the
    scenario asks for them, by replacing each one's per-frame `advance` with a
    no-op; it fails if either owner is missing. With `hazard {kind, endsInMs}`
    it also turns the campaign on and sets the clock to `endsInMs` before the
    hazard ends. For a live crew, which takes up to half a minute to join, it
    stops ten minutes short and the stage moves it the rest of the way, so no
    storm runs meanwhile; a stepped crew joins in under a second;
  - `/harness/stage {pilots, rocks, holdField}`, once the crew has joined, puts each
    pilot down at rest by name (`placeActorForTesting`, a new motion epoch the
    page snaps to), removes every awake rock, inserts the scene's rocks (still
    unless a rock gives `velocity` or `spin`, whole unless it gives `damage`,
    with natural outlines from the seed's own deposits), clears loot and parks
    satellite pickups far away, all between two frames. A removed rock regrows
    only beyond 2,800 of every pilot; a drifting deposit regrown there can
    still reach the action on a long run, so a scene that must hold only its
    own rocks all run (the sync run's) sets `holdField`, which also replaces
    the asteroid field's once-a-second `advanceRegions` with a no-op: no
    sector wakes, regrows or recovers a belt slot after the stage. It refuses,
    before it moves anything, a scene in which a rock overlaps a hull or
    another rock, and names both;
  - `/harness/crew {pilots}` says where the server has each pilot, and which
    rocks its hull touches.
- `restartServer` in `stack.mjs` stops only the recorded server group and
  starts it again on a new world from the same seed; `capture.mjs` calls it
  before every scenario.
- The client proxies `/ws`, `/logs`, `/debug-reports` and `/health` to the
  server on the same origin, exactly as the Vite dev proxy does. Built mode is
  the default because it matches production bundling and frame cost; dev mode
  is there for quick iteration.
- State lives in `$HARNESS_STATE_ROOT` (default `/tmp/georoids-harness`) under
  `stack-<client-port>/`: `stack.json` records each process group with its
  pid **and** `/proc` start time. `stop` signals only those groups (TERM, then
  KILL after a grace period), never anything found by port, then deletes the
  world and the build output. Logs stay under `logs-<stamp>/` for a day.
- **Lifetime.** A stack outlives `start`, so a capture, a critic's live play and
  the next capture can use it in turn. Its keeper process (`lifetime.mjs`,
  recorded as `processes.keeper`) stops it in two cases, and then deletes the
  run's folders, logs included, except one that another running process names
  (a build passed as `--dist`, say):
  - a process that uses the stack is killed: `kill`, `timeout`, Ctrl-C or
    SIGKILL. `start` counts while it builds; so does every script that calls
    `restartServer` or `useStack` from `stack.mjs` (capture, sync, bounds, perf,
    and a live-play script of your own). Start the stack again before you retry;
  - nobody has used it for `--live-minutes`. A script that ends by itself, even
    with an error, leaves the stack up and starts that count again. A browser
    opened on the URL by hand does not count as use: give such a session a
    longer `--live-minutes`.
- **Disk.** `start` also clears what earlier runs left: a recorded run whose
  processes or keeper are dead, folders older than an hour that no running
  process names, and logs older than a day. A stack with a live process keeps
  its whole folder. `start` and each recording fail when under 5 GB is free.
- Several stacks run side by side on different ports (one per worktree, say).
  `start` refuses busy ports or a live stack already recorded on that port.

## 2. Sessions and scenarios

`session.mjs` drives one co-op session in a single Chromium:

- an **observer** pilot (recorded) in its own context: `desktop` 1440x900 at
  DPR 1, `wide`, the same desktop at 1600x900 for blind clips against 16:9 games
  (only when named), or `phone` 390x844 at DPR 3 with `isMobile`, `hasTouch` and a phone
  user agent, steering and firing through real CDP touch events;
- **wingmen** (default 2, so 3 pilots in all) in their own contexts at a small
  desktop-layout viewport, only in scenarios that show them. They mix Scout and
  Hauler and either fly abreast of the observer (`follow`) or hold their staged
  spot and fire at their own staged rock (`hold`).

Every pilot joins through the real title screen, ship picker and **Enter
Universe** button. The observer keeps **Sound** and **Music** on, as a new
player has them; whatever `--no-sound` or `--music off` leaves out is switched
off as soon as the title is up. Wingmen join muted. Real clicks
or taps unlock audio. Each scenario gets a fresh server, so no pilot from the
previous session is in its reconnect grace; a refused or slow join fails the
run rather than being retried. With a staged scene, every pilot holds the brake
after joining (thrust is otherwise automatic), the stage is applied, and the
run waits until each pilot sits within 4 of its spot and the observer sees
exactly the staged rocks before the steps start. A pilot that cannot stay on its
spot fails the run at once, with what is in the way: `Staging failed: Lyra cannot
rest at ...: rock ring-7 ...` from the overlap check, or `The staged crew did not
stay put: ...` if something moves a pilot afterwards.

After changing a scene or a hull or rock size, stage every scene without
recording (10 to 35 seconds each on a Mac runner, minutes on one without a
graphics card):

```bash
node capture.mjs --client-port 4310 --stage-only --out ../harness-out/stage
```

It keeps the crew braked until spawn protection has been over for two seconds,
because a protected hull passes through rocks and only then is pushed off one.
It prints where each pilot was asked to be, where the server has it and where its
own page shows it, and exits 1 if any scene failed.

`scenarios.mjs` is data: each scenario names the observer's kit, the wingmen's
kits, how many pilots it needs, its staged scene and a list of steps from
`actions.mjs`. A scene is laid out along the screen's long side (east on
desktop, north on phone) from open ground at (1800, -500), or from Town Square
when the hearth is part of it; steps name staged rocks (`rock: 'cargo'`).
No scenario lets the AI Worker or spiders in. Current scenarios:

| Scenario | Kit | Pilots | Scene | Frames |
| --- | --- | --- | --- | --- |
| `title-screen` | Scout | 3 | not staged (title screen and spawn) | `title`, `picker-hauler`, `picker-scout`, `spawn-fly-in`, `spawn-fly-in-late`, `spawned` |
| `title-rest` | Scout | 1 | not staged (eleven seconds at rest, then the Hauler) | `early`, `middle`, `late`, `hauler` |
| `title-launch-hauler` | Hauler | 3 | not staged (the launch in the Hauler) | `picker-hauler`, `spawned`, `moving` |
| `fly-cruise` | Scout | 3 | ring of rocks at 640 round the cruise | `cruise-a`, `cruise-b` |
| `fly-turns` | Scout | 3 | ring of 10 at 400 | `turn-a`, `turn-b`, `turn-c` |
| `fly-hauler` | Hauler | 3 | ring at 480 | `cruise-a`, `turn-a`, `cruise-b` |
| `satellite` | Scout | 1 | ring at 640; the pilot's own satellite in orbit | `orbit` |
| `contour-lock` | Scout | 3 | crew only, on a band of long rails at (2380, 1000), flying east | `approach`, `locked`, `lock-pulse`, `ride-a`, `ride-b`, `release` |
| `mine` | Scout | 3 | metal r30 ahead; each wingman its own metal rock | `approach`, `hit`, `break`, `debris` |
| `mine-damage` | Scout | 3 | metal r40, health 300, likewise | `approach`, `hit`, `damaged`, `cracked`, `failing`, `break`, `debris` |
| `break-minerals` | Scout | 1 | ice, crystal, rubble and metal r40 on four sides, each mined in turn | `<mineral>`, `<mineral>-break`, `<mineral>-debris` for each |
| `rock-field` | Scout | 3 | about 20 rocks of every mineral and size, spinning, the metal ones damaged, one pair drifting into a knock; colossal ice r90 ahead, health 400 | `field`, `field-knock`, `field-late`, `hit`, `damaged`, `cracked`, `failing`, `break`, `debris` |
| `tow` | Hauler | 1 | ice r34 behind, 110 from the hull | `aim`, `attach`, `drag-a`, `drag-b` |
| `tow-fire` | Hauler | 1 | as `tow`; three bolts are in flight when the cable goes out | `aim`, `attach` |
| `deliver` | Hauler | 1 | ore-bearing rubble r34 behind, hearth 620 ahead | `attach`, `approach-furnace`, `delivered`, `reward` |
| `hud-haul` | Hauler | 3 | ore-bearing crystal r34 behind, scanned by both wingmen, who fly along; hearth 620 ahead | `attach`, `approach-furnace`, `burst`, `pour`, `landed` |
| `smash` | Hauler | 1 | ice r56 behind; metal r50 700 ahead, just off the line | `attach`, `swing`, `impact`, `debris` |
| `take-damage` | Scout | 1 | rubble r40 420 ahead | `impact`, `after` |
| `heavy-damage` | Scout | 1 | a hull at 45; rubble r40 420 ahead | `half`, `impact`, `quarter`, `limping-a`, `limping-b` |
| `hud-crew` | Scout | 3 | ring at 640 | `together`, `split-a`, `split-b` |
| `hud-distress` | Scout | 3 | ring at 640, one wingman at 4% hull, healing | `beside`, `away`, `back` |
| `town-square` | Scout | 3 | crew 900 short of the hearth | `arrive`, `lap-a`, `lap-b`, `menu` |

A rock a wingman mines has to outlast the clip, or the crew sits idle in the
rest of it. Metal, any rock of size 90 and up and, since rocks round 13, any rock of
size 24 and up spends health hit by hit; every other rock breaks on its first
bolt whatever its `health` (`takesManyLaserHits` in `shared/asteroidScale.ts`), so the stage server refuses a
`health` on one. A wingman that loses its rock is reported in `pageErrors`.
`tow-crew`, `deliver-crew`, `smash-crew` and `take-damage-crew` add two mining
wingmen beside the observer's start; they run only by name.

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
| `--client-port N` | 4310 | Stack to play; its game server is restarted before each scenario |
| `--out DIR` | `../harness-out/capture-<stamp>` | Output root |
| `--profiles` | `desktop,phone` | Observer profiles: `desktop`, `wide` (16:9), `phone` |
| `--scenarios` | `all` | Comma-separated names |
| `--pilots N` | 3 | Pilots including the observer |
| `--render-dpr` | `2` | world resolution of the observer page, held whatever the frame rate; `governed` keeps the real quality governor |
| `--image-format` | `jpeg` | `jpeg` (quality 90) or `png` |
| `--max-clip-s N` | 20 | Longer clips keep their last N seconds |
| `--no-sound` | off | Switch the observer's sound off (and its music, unless `--music on`) |
| `--music on\|off` | follows sound | Force the observer's Music checkbox: `--music off` isolates effects, `--no-sound --music on` the score |
| `--keep-raw` | off | Keep Playwright's raw WebM as `clips/<scenario>.raw.webm` |
| `--headed` | off | Show the browsers |
| `--stage-only` | off | Record nothing: stage the scenarios (default: every staged one, crew variants too) and print where each pilot came to rest (section 2) |

Output per profile: `<out>/<profile>/frames/<scenario>--<moment>.jpg` (page
screenshots: canvas plus game HUD, no browser chrome),
`<out>/<profile>/clips/<scenario>.mp4` (H.264 in labelled BT.709 + AAC, 25 fps,
faststart, no metadata), `<out>/<profile>/clips/<scenario>.cues.json` (the cue log, below),
and `<out>/summary.json` with each run's world (seed, worker,
spiders, staged), its steps (measurements and notes, no pass or fail), a
harness `error` if the run itself broke, how many harness
pilots and ships were on screen at each frame, page errors, the clip's audio
analysis, its sync readings and the browser used. Phone clips are recorded at the 390x844 CSS
viewport: Playwright records CSS pixels and never scales up, so a larger size only pads the picture.

How the sound is captured: an init script wraps `AudioNode.connect` so every
connection to an `AudioContext`'s speakers is mirrored into a
`MediaStreamAudioDestinationNode`, which a `MediaRecorder` (Opus) records from
the moment the context starts running. At the end the recording is pulled out
as base64 and `ffmpeg` muxes it with Playwright's video. Both streams are
placed on the page's wall clock, each by its own measurement. The recorder holds
what the audio context rendered, so its first sample is dated by the context's
clock, read as the recording ends (`renderedEpoch`): a machine starting its sound
device for the first time rendered nothing for up to 0.8 s after `start()`. The
video file starts at the first picture the browser delivered, up to seconds from
when the page opened, so the page paints a few marker colours before the game
loads and `video-clock.mjs` finds them in the file; `clip.videoStartErrorMs` is
how far off the old guess was, and null means no marker was found and that guess
was used. Neither marker nor blank page is in the clip. Recordings made before
2026-12-16 have sound 220-620 ms late.
A clip is called `audible` when its audio has
more than 5 % of 50 ms windows above -50 dBFS; the game is quiet by design
(sound effects at 0.05 gain), so expect integrated loudness around -40 to
-55 LUFS.

### Cue log: when each sound starts

Detecting sounds in the mix does not work once the score plays: the 50 ms RMS
onset detector found 1 of 34 known impacts under the score in the tool audit
(29 of 34 with the score muted). So an init script (`installCueLog` in
`browser.mjs`) asks the page instead. It wraps `start` on
`AudioBufferSourceNode` and `AudioScheduledSourceNode` (oscillators) and
records each start's `audioContextTime` (the context time it is scheduled
for), `performanceNow` (when the game called it), `epoch` (the page's wall
clock at the scheduled start) and, for buffers, `bufferDuration`, offset,
playback rate and `sound`, the file name the buffer was fetched from (XHR or
fetch, mapped through `decodeAudioData`). No game code changes. The log is read
when the session closes and saved as `<scenario>.cues.json` beside the clip,
each cue with `t`, seconds from the clip's first frame on the same wall clock
`muxClip` cuts the video and audio on, plus the context's sample rate and
latencies.

`t` is when the game started a sound, not when it is heard in the clip: the
clip's audio trails it by the capture pipeline's own bias (next section) plus
the context latency. Read a cue against the frame at `t` to judge whether a
sound was asked for at the right moment, and against the clip's audio only net
of that bias.

`summary.json` carries `clip.sync.cueLog` (sound starts from the cue log, an
impact's layers within 50 ms merged into one start; silent unlock blips under
20 ms and music beds, which loop or run past 5 s, dropped) beside `clip.sync.rmsOnsets` (the old detector, for comparison
only). Each gives the share of sound starts within 120 ms of a visual flash and,
for each flash with a sound nearby, the signed gap (sound minus flash). These
are readings for a person, not verdicts; a flash is a brightness jump, and not
every impact flashes.

`onsets.mjs` cross-checks a clip with librosa, run through the repository's
sound-analysis venv (`scripts/asset-tools/run.sh sound`):

```bash
node onsets.mjs ../harness-out/run-1/desktop/clips/mine.mp4 [more.mp4 ...]
```

It writes `<scenario>.onsets.json`: librosa's spectral-flux onsets (hop 256,
backtracked; 30 of 34 impacts under the score in the audit) and, with a cue
log beside the clip, how many cue-log starts librosa heard within 60 ms. The
clip's audio trails the cues by the capture's own lag, so it measures that lag
(the median gap from each cue to the nearest onset 0.1 s before to 0.3 s
after) and counts at it as well as at zero lag; it also counts onsets with no
cue (the score, mostly). On a `mine-damage` capture under the score: 26 of 34
cue starts heard at the measured 87 ms lag, 9 at zero lag.

`sound-levels.py` is the one ruler for how loud sounds are against each other. Give it a
stepped clip's `.wav`, with its `.cues.json` beside it:

```bash
python3 sound-levels.py OUT/wide-mine-damage/wide/clips/mine-damage.wav [more.wav ...]
```

It prints the first 200 ms and the tail of each hit, break, smash, hull blow and delivery beside
what came just before it, and the loudness, bands, width and notes of each phrase of the score. The
`sound-session` scenario (about four minutes: cruise, mining, two blows, a haul, a delivery, the
hearth) is the recording to judge the score with. Record it with `--runner mac --minutes 90` (about 45
minutes); at 0.8 s a frame an arm machine needs close to three hours. On the phone the tow can miss.

### Sound/picture offset of the capture itself

```bash
node av-calibrate.mjs --out ../harness-out/av-cal [--busy 4]
```

`av-calibrate.mjs` records a blank page that flashes white and plays a noise
burst in the same animation frame once a second, through the same audio tap,
Playwright video and `muxClip` as a capture, and prints the median gap
(`audioLagS`): -0.02 to 0.02 s on Mac runners, a freshly started one included,
since both streams are placed by measurement (section 3). Clips recorded before
2026-12-23 on this container place sound about 0.06 s after its picture, so read
their flash-to-onset gaps net of that. In a game clip, sound is heard 30-70 ms
after its cue-log `t` (`remote/sound-lag.mjs`).

## Stepped recordings: smooth 60 fps clips from a slow machine

```bash
node stepped.mjs --out ../harness-out/stepped --profiles desktop,phone --scenarios mine \
  --clip-seconds 5
```

`capture.mjs` records in real time, so software rendering leaves its clips a few
distinct pictures a second. `stepped.mjs` runs the same scenarios with the same
pilots on a clock that only the recorder moves: each page's animation frames,
timers, `performance.now`, `Date`, CSS animations, random draws and Web Audio,
the pilots' own waits, and the game server (`createServerInstance({ loop:
'manual' })`). One turn moves everything one 60th of a second, then takes the
picture. A slow machine takes longer; the clip does not change. Nothing in
`src/`, `server/` or `shared/` knows about it: `stepped-page.mjs` (the clock)
and `stepped-audio.mjs` (the sound) go into the page before the game's scripts,
and `stage-server.mjs --client DIR` steps the server and serves the client.

It needs no stack: it builds the client (or takes `--dist DIR`, built with an
empty `VITE_WEBSOCKET_URL`) and starts its own server on `--port` (4330).

| Option | Default | Meaning |
| --- | --- | --- |
| `--profiles`, `--scenarios`, `--pilots`, `--seed`, `--no-sound`, `--music` | as `capture.mjs`; scenario `mine` | What to record |
| `--dpr N` | desktop and wide 1, phone 2 | Device scale of the recorded page |
| `--settle S` | 3 | Seconds a staged scene runs before the scenario starts, so ships have finished appearing and the launch music has faded |
| `--clip-from S` | 0 | Where the clip starts, after the settling |
| `--clip-seconds S` | the scenario's length | Exactly this much clip: cut off or run on |
| `--crf N` | 14 | H.264 quality |

Output is laid out as a capture's: `<profile>/clips/<scenario>.mp4` (BT.709 as
well), its cue log, `<profile>/frames/`, and beside them `<scenario>.wav` (the sound before
AAC, 32-bit float) and `<scenario>.frames.jsonl` (each frame's world step, ships, rocks,
staged rocks' health, bolts and picture hash). `stepped.json` has one report per
run. Its `clip.crewMining` counts the hits each wingman's rock took, with the
clip frames of the first and last and the longest wait between two; `broke` must
be `null`. (In `hud-busy` the wingmen stop mining when the storm comes and fly off, so
there a rock one of them rams after its `lastHit` is no fault.)
Its `clip.motion` says whether time ran evenly: `worldSteps` (the server) and
`clientSteps` (the page's simulation) must be `[1]`,
`samePicture` lists the frames equal to the one before (the hangar's shut doors stand
still while its stage is fitted out, about 16 frames, and that is no fault), and `unevenBoltSteps`
lists each bolt move more than 10 % off that bolt's last one. With both steps
even, such a move is the game's own: a bounce; a dead pilot's bolt, which the
page moves only when a snapshot arrives; or a tool or purchase by any pilot, for
which the server sends a snapshot between two ticks and the page puts every bolt
back where that older snapshot has it.

Two takes of one command usually have the same frames, world and cue times. Not
always: `take-damage` on a phone flies a little differently every time, and a take
can begin one frame later. So check that both `.frames.jsonl` files agree before
comparing two takes, and compare takes from one kind of machine only: there the
pictures decode alike, except that phone takes from two Macs can differ by a
rounding step no eye sees.

Hangar takes on Macs also differ a little in their pictures, below what an eye sees:

- About 30 pixels of the 72 title frames differ by 1 or 2 of 255.
- In `hangar`, one to eight frames around 445-452, while a module card moves, differ
  along that card's edge and bar (over 48 dB PSNR). Why is not known. The checker
  saw it in 8 of 14 takes with the present browser flags and in none of 12 with the
  old one.
- Now and then a clip starts one frame later (`frame` of the first line of
  `<scenario>.frames.jsonl`): 6 of the first 134 hangar takes, none of the last 24.

With the same world the sound is alike
too, but not always bit for bit, so compare it by difference and not by hash. An
RMS level under -80 dB passes (`mine-damage` gave -118 dB or `-inf` on Macs, `-inf`
on Linux arm, and -52 dB between a Mac and Linux arm):

```bash
ffmpeg -hide_banner -i A/desktop/clips/mine.wav -i B/desktop/clips/mine.wav -filter_complex \
  "[1]aeval=-val(0)|-val(1)[b];[0][b]amix=normalize=0,astats=measure_perchannel=none" -f null -
```

The page's own Web Audio graph renders exactly as far as the clock has moved, so
a sound starts on the frame that asks for it, up to 2.7 ms after it (one audio
block). The page is told that the sound card is one frame late: a real screen is
too, and the game then holds no sound back for it. What is left after that is the
game's own: its limiter and clipper take about 11 ms, and its decoded MP3s have
leading silence, so look there before calling a hit late.

**Never launch it with `--disable-frame-rate-limit`.** Until 2026-12-23 it had that
flag, and 24 of 75 hangar takes on Macs stopped for good with `Chromium took no
picture`, at any frame from 10 to 701. Two things met. Playwright turns on
`CDPScreenshotNewSurface`, so each picture needs a new frame from the browser. And
with the flag Chromium 159 sends the next frame only after an answer to the last one:
a GPU that comes free at the wrong moment sends a frame without a time, which is
dropped unanswered, so no other ever comes. Asking for the picture again or
repainting the page does not help. Without the flag a timer sends the next frame
anyway: 59 takes, no stall. (With the flag but `PLAYWRIGHT_LEGACY_SCREENSHOT=1`, 24
takes did not stall either; that hides the lost frame, it does not prevent it.) A picture on a
Mac takes about 30 ms longer than before; Linux arm is as fast as before. A page that
still gives no picture for a minute fails the recording.

**What it cannot show.** Real frame times, stalls, the quality governor and
input lag (every frame takes exactly 1/60 s by construction), and play over a
network (every message arrives by the next frame). Use `perf.mjs`, `sync.mjs`
and `capture.mjs` for those. The pilots also react faster than live ones, whose
waits stretch on a slow machine, so moments fall at other times than in a
capture.

## 4. Blind comparison sets

```bash
# 2 to 4 images: ours plus 1-3 references; labels A-D are shuffled.
node blind.mjs images --ours ../harness-out/baseline/desktop/frames/tow--drag-a.jpg \
  --ref ../mockups/haulers-towing-to-furnace.webp --out ../harness-out/blind/sets
node blind.mjs images --ours ours.jpg --ref r1.webp --ref r2.webp --ref r3.webp \
  --out DIR --layout grid

# Clips: each input may be trimmed with file.mp4@start-end (seconds).
# Record ours with stepped.mjs (60 fps) in the references' shape.
node blind.mjs clips --ours STEPPED/scenarios/desktop/clips/smash.mp4 \
  --ref ../references/cygni/combat-dense-01.mp4 --out ../harness-out/blind/clips
```

- Every input is first brought to one [common format](#common-format), so size,
  shape, frame rate, bitrate, length and file properties say nothing about which
  one is ours.
- Images: equal panels, each under a bar showing only its letter. Two or three
  inputs go in a row, four in a 2x2 grid (`--layout auto|row|grid|stack`).
  `--height` (default 720) is a ceiling: no panel is ever enlarged. The file is
  `<out>/<opaque-id>.png` with metadata stripped.
- Clips: per label `<id>-<L>.mp4` (at most `--max-s` 20 s),
  `<id>-<L>-filmstrip.jpg` (12 timestamped frames, `--frames`),
  `<id>-<L>-audio.png` (spectrogram over waveform); `<id>-filmstrips.jpg`
  stacks the strips; `<id>-summary.md` and `.json` give length, LUFS, loudness
  range, true peak, silent share (`silencedetect` at -50 dB for 250 ms), onset
  rate (50 ms energy rises), visual flashes (sharp brightness rises) and how
  many onsets land within 120 ms of a flash, a rough audio-visual sync signal.
- The critic-facing sync column uses RMS onsets for every label, ours
  included, because only our clips carry a cue log and using it would reveal
  which label is ours. When `--ours` is a capture clip with a cue log, its
  cue-log sync (shifted for any `@start-end` trim) goes into the key as
  `cueSync`.
- The answer key goes to `<out>/../blind-keys/<id>.json` by default, or
  `--key-dir DIR`. Hand critics the output folder only, never the keys folder.
  The command's stdout names the id, labels and common format, not the mapping.
  What was done to each input is in the key alone: per label `changes`, and
  `format` for the set. The set never mentions it.

### Common format

Everything goes down to the poorest input; nothing gains pixels or frames.

| Property | Clips | Images |
| --- | --- | --- |
| Shape | The one every input has; if they differ, a crop to `--shape W:H`. Never padded, because bars show the old shape | Same |
| Size | The smallest input after the crop | 0.9 of the smallest, unless all are equal: then no panel keeps untouched pixels beside resampled ones |
| Frame rate | The lowest true rate; the others keep exactly every n-th frame | - |
| Length | The shortest input, counted from each start | - |
| Picture bits | One rate for all, raised until every clip keeps 0.98 of its picture (SSIM); two-pass H.264 (`--video-kbps N` fixes it) | PNG, colour at half resolution as in video |
| Colour | BT.709, video range, tagged alike | - |
| Sound | The lowest bitrate, sample rate and channel count; nothing above 15 kHz; none at all when one input has none | - |

- **Frame rate.** A 60 fps file can hold a 30 fps game with every frame twice, as
  three CYGNI clips do; the tool measures that and counts it as 30. 60 to 30
  keeps every second frame, so motion stays even. Rates that do not divide (60
  or 30 against 25) are refused, because one clip would judder; old 25 fps
  `capture.mjs` clips therefore need a `stepped.mjs` recording. `--fps N` accepts
  the judder and says whose. `repeatedFrames` in the key is the share of frames
  in the result that show nothing new.
- **Shape.** Inputs of one shape (within 0.5%) are never cropped. Others are
  refused, each named with its shape: a program cannot tell a dim, flickering HUD
  from the world. Record ours at the references' shape, `wide` for the 16:9
  games, which all current reference clips are.
- **Cropping anyway.** `--shape W:H` crops the middle of each input that differs.
  `file.mp4@2-8@x300` puts the left edge of that file's kept window at x 300 in
  its own pixels (images: `file.png@x300`). Each cropped input leaves a lead-only
  `<id>-crop-<n>.jpg` beside the key: six moments (one for an image) with the kept
  window boxed and the cut strips brightened. **Look at it before a critic gets the
  set.** Half a digit or logo at an edge spoils the picture and says "not ours".
- **CYGNI cannot be cropped to 16:10.** Its score, timer and KONAMI mark span about
  x 40 to 1220 of 1280, wider than the 1152 that 16:10 keeps.
- **Phone.** No reference clip is portrait. Crop the landscape footage by eye:
  1. Pass the phone clip's own shape, such as `--shape 780:1688`, so ours stays
     whole. A 720p reference then gives a small set, 332x720.
  2. Look at the crop pictures. The kept window must hold the action through the
     used seconds and touch no HUD, label or logo.
  3. If the middle does not work, move the window with `@x` or pick other seconds,
     and run again.
- **Bits.** `ssim` in the key says how much each clip kept of its picture. The tool
  raises the common bitrate until every clip keeps 0.98, and stops if one can't.
- **Loudness** is left alone, because the audio reviews judge it. Use
  `--match-loudness` when they judge something else, such as the character of
  the sounds, and a louder clip would win by being louder: it turns every clip
  down to the quietest one's integrated loudness. It never turns one up, so
  nothing clips. `gainDb` in the key says by how much.
- **What still tells.** Content: watermarks (CYGNI's KONAMI, Sky Force,
  Starblast), names in a HUD, and cuts in a trailer. References keep the marks of
  their own earlier compression. Choose moments with `@start-end` to avoid what you can.

## 5. Perf: busy co-op frame times

```bash
node perf.mjs --client-port 4310 --case both --out ../harness-out/perf.json
node perf.mjs --client-port 4310 --case phone --seconds 30 --runs 3 --quiet-load 1.5
```

Each case runs a fresh 3-pilot session on the stack's server as it stands (perf
is not staged: rocks, the AI Worker and spiders are those of the seeded world):
the wingmen fly with the observer and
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

## 7. Remote captures: record on GitHub's machines

```bash
# From any checkout of the harness; needs no stack, no browser and no harness.lock here.
node remote/remote.mjs capture --checkout /home/user/wt-p3-rocks \
  --harness /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness \
  --scenarios mine-damage,rock-field --profiles desktop,phone --out DIR
# Any script or shell command from the target tree; files it leaves in --collect land in DIR.
node remote/remote.mjs run --checkout /home/user/wt-p3-rocks --out DIR --collect results \
  -- 'mkdir -p results; npx astro sync --config config/app/astro.ts > results/sync.log 2>&1'
# Your own scratch script, unedited, playing or probing the live game.
node remote/remote.mjs play --checkout /home/user/wt-p3-rocks --client-port 4470 \
  --files SCRATCH/critic-p3r4 --out DIR -- node play2.mjs desktop
```

`capture` gives every scenario and profile its own machine, all at once, waits,
and leaves `DIR` as `capture.mjs` would have: frames, clips, cue logs and one
merged `summary.json`. It passes on every other `capture.mjs` option except
`--client-port`. An option, value, scenario or profile that nothing knows, or a
name given twice, is an error before anything is pushed. It
prints a line per job and exits 1 with the end of the log of any job that
failed, or that sent no files back even if GitHub calls it a success. Several
agents can run it at the same moment, into the same folder too. If it is cut
off, the `fetch RUN_ID --out DIR` line it printed collects the files.

- **Everything sent is public.** A capture commit holds the target's tree
  (`--commit REV`, or `--checkout DIR` with its uncommitted tracked edits)
  without `.gauntlet/` or its workflows, plus the harness's scripts from
  `--harness` (default: the one you run; for `play`, the lead checkout's, because
  scratch scripts name that one) with their edits. The scripts in `remote/`
  always come from the folder you run. Untracked files stay
  here unless `--add` names them. `--dry-run` lists what would go.
- Commits go on top of `gauntlet/aaa-2-5d-capture-runs`, never forced, built on
  a private index, so no working tree or index in use changes. The branch holds
  no workflow but `remote/workflow.yml`, so a push starts nothing else. Files
  stay on GitHub for 2 days.
- `play` runs a command in the first `--files` folder, on Linux unless `--runner
  mac`, with the checkout, the lead harness, `/opt/pw-browsers`,
  `/opt/node-tools` and the scratch files at the paths they have here, and the
  same empty folders to write in. There is one harness there: the checkout's own
  path holds the lead's too, and the command names the scripts that differ from
  the ones here (`--harness DIR` sends another). `live-slot.sh` and
  `gate-slot.sh` just run their command. `--client-port N` starts the stack
  there; `--build FOLDER` builds the client into a scratch folder for scripts
  that serve one.
- `play` on Linux runs on `x64` and draws WebGL with Mesa's lavapipe, whatever
  swiftshader flags the script passes, because Chromium's own software WebGL
  cannot carry three pages (table below). Its pictures look the same but are not
  the same pixels, so `capture` and `run`, and with them the stepped recordings,
  keep Chromium's own.
- `play` sends only scripts, and data files beside one that names them. It
  lists what goes and what stays. Python venvs, packages, other checkouts,
  scripts named like a verdict, findings, a critique, secrets or credentials, and
  data files also when named like a report, notes or a key stay; scripts named
  `report`, `notes` or `keys` do go. A script or command that holds what looks
  like a key is refused. That check catches honest mistakes only: read the list.
- `play` returns to `DIR` what the script wrote, laid out as in its folder.
  Files it wrote elsewhere in `/tmp`, in `os.tmpdir()`, under `/home/user` (the
  checkout and the lead checkout, git-ignored files too) or in its home folder
  land in `DIR/elsewhere/` under their full path. Not returned: links,
  `node_modules`, `.git`, the checkout's `dist` and `.astro`, hidden files of the
  home folder, and anything elsewhere. `remote-logs/play.log` holds what it
  printed. The command exits with the script's exit code, or 124 at
  `--minutes`. `DIR` must be new or empty, unless it is the script's own folder.
- `run` sets `HARNESS_DIR`. `--each a,b` runs the command once per word, each on
  its own machine, as `$REMOTE_CASE`, into `DIR/<word>/`. Use `--runner x64` for
  what needs Linux, such as the `e2e` suite: `npm run build && TEST_SUITE=e2e npx
  vitest run --config config/testing/vitest.ts tests/game/flight.test.ts`.
- `run --beside DIR|REV` sends a second build too, for comparing two on one
  machine: the command finds it, ready to start, in `$BESIDE_DIR`. Both builds
  use one `node_modules`, so their `package-lock.json` must be the same.
- `--stack-args` needs the `=` form, because its value starts with a dash:
  `--stack-args='--netem --delay 150'`.
- A job whose install failed, or that GitHub stopped at its own limit, returns
  no files, `remote-logs/` included: what the command prints is all there is.
- `summary.json` gains `run.remote` (machine, load, target) and, per clip,
  `picture` (different pictures a second, longest hold) and `soundLagMs` (how
  far the sound trails the cue log). `picture.mjs` and `sound-lag.mjs` measure
  any clip.
- Every job, failed ones too, returns `DIR/remote-logs/<job>.json` and its
  stack's logs in `DIR/remote-logs/<job>/`; the end of `server.log` is also
  printed when it fails. `--minutes N` (default 15) limits the job's own work:
  at the limit the runner stops it and returns the frames, collected files and
  logs written so far, but no clip or summary. GitHub's own limit is 30 minutes
  later, to leave room for installing; a job it stops returns nothing.
- A free account runs five Mac jobs at a time, shared by every agent, so ask
  only for the scenarios you will look at; the rest queue.

The Macs are the default because they alone have a graphics card (WebGL2 through
Metal). Measured on 2026-12-23, 3 pilots with sound, different pictures a second
in the finished clip (which holds at most 25):

| Machine | WebGL2 | desktop `mine-damage` / `rock-field` | phone `mine-damage` / `rock-field` | Outcome |
| --- | --- | --- | --- | --- |
| `mac` (macos-15, 3 cores) | Metal | 13.6-17.1 / 18.6-19.8 | 19.7-22.9 / 22.3-23.0 | every moment recorded |
| `arm` (ubuntu-24.04-arm, 4 cores) | SwiftShader | 1.2 / - | 2.5 / - | rock never broke |
| `x64` (ubuntu-24.04, 4 cores) | SwiftShader | 1.0 / - | 1.3 / - | rock never broke |
| this container, same day | SwiftShader | 1.8 / - | 2.7 / - | rock never broke or broke early |

What `play` gets on Linux: one browser with three pages of the live game (1440x900,
390x844 at 3x, 844x390 at 2x), measured the same day. "Third page" is the time
until its Enter button works; frames are per second and page once all three play.

| WebGL drawn by | `x64`: third page / frames | `arm`: third page / frames |
| --- | --- | --- |
| Chromium's SwiftShader, scripts' flags obeyed | over 120 s / - | over 120 s / - |
| the same, their swiftshader flags dropped | 40 s / 0.2-0.3 | 68 s / 0.2-0.4 |
| Mesa's lavapipe, flags dropped (what `play` uses) | 14-18 s / 0.8-1.8 | 20-28 s / 0.7-0.8 |

At one frame a second a script can click and take pictures, but it cannot judge
motion or fly well: use `--runner mac` for that, and for a script that moves the
crew with `Session.stage` in the middle of play, which can fail there with "The
staged crew did not stay put".

Before judging a clip from a Mac:

- Cut its first 1 to 1.5 seconds; they stutter in every clip.
- A desktop clip shows only about 15 different pictures a second (20 at best,
  table above), so it proves nothing about the game's smoothness.
- `soundLagMs` compares the sound with the cue log, not with the picture. It can
  reach 180 ms while sound and picture still agree to about 80 ms, so it is no
  evidence that they are out of step.

The extra pilots' pages skip their draw calls (`remote/undrawn-crew.mjs`; nobody
sees those pages, and their game, input and network run as always), which gives
the recorded page more room: 19.7 pictures a second on average against 16.4 with
`--draw-crew`, which turns that off. HUD
text without a web font uses the Mac's system font, so compare stills of text
only with stills from the same kind of machine.

## 8. Frame times: one build against another

```bash
# --checkout is the new build and --beside the old one, each a folder or (--commit) a revision.
node remote/remote.mjs run --checkout /home/user/wt-p3-rocks --beside gauntlet/aaa-2-5d \
  --runner mac --minutes 60 --out DIR --collect times \
  -- 'node "$HARNESS_DIR/frame-times.mjs" --new . --old "$BESIDE_DIR" --out times'
```

`frame-times.mjs` plays both builds on one GitHub Mac, taken turn about, six
times each (`--takes`), and films nothing. For each case it prints the middle,
lowest and highest take of each build: frames a second, frame time p50, p95 and
p99, longest frame, long page tasks, and the page's own work a frame and a second.
`DIR/comparison.md` holds the tables and `DIR/takes.json` every take.

**What it proves:** that one build is slower than the other. It says so only
where every take of one build lies beyond every take of the other. No difference
does not prove the builds equal: the headline names how much more page work a
frame these takes could have missed, and the last column says it for each row.

**What it cannot tell you:** a player's frame rate. This is a virtual Mac with
three cores that also runs the server and the crew. It is no phone and no
player's computer.

- The cases are `desktop-perf` and `desktop-smash-crew` unless `--cases` names
  others. `desktop-perf` and `phone-perf` are section 5's flight by **one pilot
  alone**, because three full pages do not fit on this Mac, and without its 4x
  processor slowdown on a phone, which hid real changes. Any other case is a
  capture profile and a staged scenario, with that scenario's crew.
- The other pilots in a staged scene are real game pages of the same build, joined
  and flown by the harness as in every capture. Nobody sees them, so they draw
  nothing and run at half the frame rate. The report says how often each fired.
- Read the two page-work rows first: they move even while every frame still fits
  in 16.7 ms. **Page work a second** is the steadier one, because the work a frame
  takes swings with the frame rate from take to take. It is frames a second times work
  a frame, so it gets no verdict when the frame rates themselves differ: a build that
  draws fewer frames would look better. Go by frames a second and frame times then.
- **Page work a second cannot help once the page's thread is full** (`perf.mjs`'s
  phone with its 4x slowdown did 913 ms of work a second). It can rise no further, and
  page work a frame then only follows the frame rate; look at frames a second. The
  headline says so when it happens.
- **How small a change shows** is in the headline of each run. On 2026-12-24 a build
  against itself could have hidden 2.4 to 4.1 ms of page work a frame in
  `desktop-perf` and 1.1 to 1.2 ms in `desktop-smash-crew`. A copy that wasted 6 ms a frame
  was called worse by page work a second in all four runs of the first and both of
  the second; page work a frame alone missed one. `phone-perf` and
  `phone-smash-crew` were only tried with 8 ms, which showed. Frames a second never
  told the builds apart.
- Slower work on the graphics card shows only once frames come late, and those rows
  swing widely from take to take.
- A take whose scene missed a step, such as a smash whose cargo broke on a stray
  rock before it reached the target, showed other work than a whole one. It is
  thrown out, listed with its step and length, and tried again at once: up to
  five tries for each take asked for, over the whole case. The report also gives
  the length of the takes it kept.
- It refuses to run without a graphics card, and exits 1 if any take failed or a
  case ran out of tries before it had every take. A difference is not a failure.
- Now and then two equal builds will still seem to differ (at most 1 case in 57 by
  chance alone). Run a surprising result again.

## Concurrency and worktrees

Give each stack its own `--client-port` (the server and netem ports follow at
+1 and +2) and pass the matching `--client-port` to `capture.mjs` and
`perf.mjs`. Frame-time numbers from runs that overlap on the same machine are
not comparable; run perf alone.

## Remove at cleanup

No repository configuration was edited. Biome, Markdownlint, Knip, ts-prune,
yamllint, gitleaks and Semgrep pass with the harness in place. Cleanup is:

- delete `.gauntlet/aaa-2-5d/harness/` and `.gauntlet/aaa-2-5d/harness-out/`
  (the sound venv lives outside the checkout and belongs to
  `scripts/setup-asset-tools.sh`, which stays);
- delete `.gauntlet/aaa-2-5d/.gitignore` (it only ignores `harness-out/`);
- remove leftover state in `/tmp/georoids-harness` (stopped stacks keep their
  logs there for a day).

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

In a stepped recording every finger move draws one frame of the page's own before
the picture is taken. Chromium keeps a move for the next drawn frame, and the one
`Page.captureScreenshot` draws has the page's scale taken off: the page was told the
finger was at half its place (DPR 2), and a finger then held still stayed there, so
ships stopped turning short of the target. A finger the page does not have where it
was sent now stops the recording.

Step reports carry what the action measured and, when a moment did not
happen, a `note` saying why; they record no pass or fail. The staged rocks sit where
the action needs them, so no step searches for a rock, picks among candidates
or retries a throw: `tow` turns onto the cargo from rest and throws once
(re-tapping the tool only when the first tap left no sign of firing after
2 s, since a tap while the line is out recalls it) and reports `latched`,
`missed` or `tool did not fire` with the aim error and gap. `mine` fires at
its staged rock and reports the rock if it gave up; `deliver` and `smash` line
up and make one straight run (the cargo shatters only on a hard blow,
`IMPACT.CARGO_SMASH_IMPULSE`, so `smash` passes the target's flank at cruise); `ram`
flies into its staged wall.

## Known limitations

- The sync run judges only a machine that keeps up. A run in which any pilot's page drew
  fewer than 10 frames a second over its slowest 3 s ends as `machine too slow` (exit 4),
  whatever its rocks did. Exit 0 is `in step`, 2 `out of step`, 3 `plan not run` and 1
  `not measured`. Run it on GitHub's Macs: `remote.mjs play --runner mac
  "--stack-args=--netem --delay 75 --loss 0.02"` with `sync.mjs --world-renderer webgl2`.
  Those Macs are shared and now and then stall for some seconds, which refuses about four
  runs in ten: `slowestStretches` in `sync.json` then names the same moment for every page. Run
  it again.
- The hull measurement (`bounds.mjs`) needs a machine that draws fast as well, or it runs out
  of time before it has met every heading and bank, and fails. Run it on GitHub's Macs:
  `remote.mjs play --runner mac "--stack-args=--mode dev"`.
- The sync run judges a rock only once every pilot has heard of its last
  contact. Ticks still in flight are reported beside the verdict with their own
  worst spread (tens of px at 150 ms one way) and never fail the run: nobody
  can draw a crewmate's ram before the news of it arrives. The bound on that
  spread is in the 3-pilot scenario of
  `tests/server/rams-under-latency-keep-every-pilot-in-step.test.ts`.
- A sync run whose page drew from a snapshot over a second staler than usual exits
  4 with no verdict, whatever it measured: netem never holds a message that long,
  so the machine starved the page. Run it again on a faster one.
- The sync run holds the asteroid field (`holdField`), so it says nothing about
  rocks waking or regrowing. What once showed there as a 34.8 px spread on a
  drifting deposit was the coast past the newest snapshot giving up after half
  a second; the stalled-crewmate scenario in the same test file covers it.
- Choreography is scripted against today's mechanics. Pilots act through real
  input, but the harness decides when to fire, tow and brake by reading
  `window.gameController`; a scenario whose mechanic changes needs its action
  updated, and a step's `note` says when its moment did not happen.
- Moments are timing-based, so two runs never produce frame-identical
  pictures, but the world is the same: same seed, same staged pilots and rocks,
  no AI Worker or spiders. Holding those two is the only server internal the
  harness reaches beyond the engine's test hooks; perf and `title-screen` are
  not staged.
- Audio is taken from the page's Web Audio graph. Sound played outside Web
  Audio (an `<audio>` element not routed through a context) would be missed;
  today the game uses Web Audio for everything.
- Audio and video alignment is approximate (see section 3); `syncScore` is a
  heuristic, not a measurement of latency. The cue log records when the page
  started each sound, which is exact on the page's clock but says nothing
  about the clip's audio placement. Sounds started outside Web Audio source
  nodes (an `<audio>` element) are not in it.
- Perf is headless software rendering on a shared 4-core machine; see the
  caveat in section 5. It does not establish phone GPU behaviour.
- The phone observer emulates touch with CDP on a desktop Chromium; it proves
  layout and gesture paths, not a real phone's browser.
- Wingmen use a small desktop-layout viewport to keep three renderers cheap;
  they do not exercise touch controls.
