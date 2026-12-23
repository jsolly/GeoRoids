// Runs the game's real audio runtime (mixer, cues, loops, score) in an offline context.
// usage: tsx sim.ts <desktop|phone> <scenario,...> <outdir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/tmp/claude-0/s/855914813762/scratchpad/audio-r7/nwa/');
const wa = require('node-web-audio-api');
const [, , profile, which, outDir] = process.argv;
mkdirSync(outDir, { recursive: true });
const ROOT = '/home/user/wt-audio';
const LEN: Record<string, number> = { oneshot: 18.5, cruise: 36, fly: 18, mine: 20, tow: 16, haul: 18, smash: 20, deliver: 20, damage: 12, title: 84, launch: 24 };
const scenario = which;
const RATE = 48000;
const g = globalThis as any;
let ctx: any;
let clock = 0;
const intervals: { fn: () => void; ms: number; next: number }[] = [];
g.performance.now = () => clock * 1000 + 5000;
const realSetInterval = g.setInterval;
g.setInterval = (fn: () => void, ms: number) => { const t = { fn, ms, next: clock * 1000 + ms }; intervals.push(t); return t; };
g.clearInterval = (t: any) => { const i = intervals.indexOf(t); if (i >= 0) intervals.splice(i, 1); };
const store = new Map<string, string>();
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
g.document = new EventTarget(); g.document.hidden = false; g.document.body = { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
g.window = new EventTarget(); g.window.location = { pathname: '/', search: '' };
g.matchMedia = (q: string) => ({ matches: q.includes('coarse') && profile === 'phone' });
g.window.matchMedia = g.matchMedia;
g.navigator.getAutoplayPolicy;
Object.defineProperty(g.navigator, 'getAutoplayPolicy', { value: () => 'allowed', configurable: true });
g.fetch = async (u: string) => { const b = readFileSync(`${ROOT}/public${String(u).replace(/^\/?/, '/').replace(/\?.*$/, '')}`); return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
const LENGTH = LEN[scenario]!;
const cues: { t: number; sound: string; calledAtAudioContextTime: number }[] = [];
g.AudioContext = function () {
  ctx = new wa.OfflineAudioContext(2, (LENGTH + 1) * RATE, RATE);
  ctx.realSuspend = ctx.suspend.bind(ctx); ctx.realResume = ctx.resume.bind(ctx);
  Object.defineProperty(ctx, 'state', { get: () => 'running' });
  ctx.suspend = async () => {}; ctx.resume = async () => {};
  const mk = ctx.createBufferSource.bind(ctx);
  ctx.createBufferSource = () => { const s = mk(); const st = s.start.bind(s); s.start = (w = 0, o = 0) => { if (s.buffer && s.buffer.length > 1 && names.has(s.buffer)) cues.push({ t: Math.max(w, ctx.currentTime), sound: names.get(s.buffer)!, calledAtAudioContextTime: ctx.currentTime }); return st(w, o); }; return s; };
  const dec = ctx.decodeAudioData.bind(ctx);
  return ctx;
};
if (process.env.NOMUSIC) store.set('musicOn', 'false'); if (process.env.NOSFX) store.set('soundOn', 'false');
const names = new Map<any, string>();
let seedv = Number(process.env.SEED ?? 12345); Math.random = () => { seedv = (seedv * 1103515245 + 12345) & 0x7fffffff; return seedv / 0x7fffffff; };

const A = (p: string) => import(`${ROOT}/src/audio/${p}`);
const rt = await A('audioRuntime.ts'); const music = await A('music.ts'); const eng = await A('soundEngine.ts');
const loops = await A('shipLoops.ts'); const world = await A('worldSounds.ts'); const bank = await A('soundBank.ts'); const sb = await A('sampleBank.ts'); const mi = await A('musicIntensity.ts');
const spatial = await A('spatialAudio.ts'); const ui = await import(`${ROOT}/src/ui/uiUtils.ts`); const wx = await import(`${ROOT}/src/network/worldExploration.ts`);
const { SHIP } = await import(`${ROOT}/shared/constants/gameplay.ts`);
const V = SHIP.MAX_VELOCITY;
let playOn = scenario !== 'title' && scenario !== 'launch';
const uiSrc: any = ui;
const setPlay = (on: boolean) => { uiSrc.setPlayView(on); };
const PX = profile === 'phone' ? 0.6 : 1;
const view = profile === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const ship: any = { kitId: 'hauler', thrusting: true, angle: 0, contourLocked: false, velocity: { x: 0, y: 0 }, health: 100, exploding: false, position: { x: 0, y: 0 }, towCable: null, lasers: [] };
if (scenario === 'cruise' || scenario === 'mine' || scenario === 'fly') ship.kitId = 'scout';
spatial.bindGameAudio({ getListenerPosition: () => ship.position, getViewport: () => view });
if (playOn) setPlay(true);
music.mountMusic();
rt.activateAudio();
for (const id of [...Object.keys(bank.SFX_ASSETS), ...Object.keys(bank.MUSIC_ASSETS)]) {
  const d = await sb.requestAsset(ctx, id);
  if (!d) throw new Error('no asset ' + id);
  d.buffers.forEach((b: any, i: number) => names.set(b, `${id}-${i + 1}.mp3`));
}
await new Promise((r) => setTimeout(r, 50));
g.document.dispatchEvent(new Event('pointerdown'));
const cue = eng.playCue;
const cargo: any = { position: { x: -200, y: 0 }, velocity: { x: 0, y: 0 }, r: 60, material: 'metal' };
const rocks: any[] = [];
let nearbyFurnace: any[] = [];
wx.worldFurnaces.nearby = () => nearbyFurnace;
const wing = [0, 1].map((i) => ({ id: 'w' + i, ship: { kitId: i ? 'hauler' : 'scout', thrusting: true, velocity: { x: V * 0.9, y: 0 }, health: 100, exploding: false, position: { x: 0, y: 0 }, lasers: [] as any[] } }));
const TS = await import(`${ROOT}/shared/physics/towSpring.ts`);
const rig: any = { hull: { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, invMass: 0, pull: 1 }, cargo: null, out: TS.emptyTowStep(), a: 0 };
const once = new Set<string>();
const at = (t: number, id: string, fn: () => void) => { if (clock >= t && !once.has(id)) { once.add(id); fn(); } };
let heading = 0; let lastShot = -9; let n = 0;
const log: { t: number; ev: string }[] = [];
const mark = (ev: string) => log.push({ t: clock, ev });
function breakRock(id: string, x: number, y: number, size: number, material: string, own: boolean, smash = false, towed = false) {
  world.playRockChip({ asteroidId: id, own, at: { x: 1e6, y: 1e6 } }, g.performance.now());
  mark(`${smash ? 'SMASH' : own ? 'OWN' : 'CREW'} break size ${size}`);
  world.playRockDestroyed({ asteroidId: id, at: { x: ship.position.x + x * PX, y: ship.position.y + y }, material, size, smash, towed }, g.performance.now());
}
function mineRock(t0: number, id: string, chips: number, gap: number, size: number, material: string, own: boolean, dx: number, dy: number) {
  for (let i = 0; i < chips; i++) {
    at(t0 + i * gap - 0.12, `${id}s${i}`, () => cue(own ? 'shot' : 'wing-shot', { kitId: 'scout', at: own ? undefined : { x: ship.position.x + dx * PX * 0.8, y: ship.position.y + dy } } as any));
    at(t0 + i * gap, `${id}h${i}`, () => { if (i === chips - 1) breakRock(id, dx, dy, size, material, own); else { world.playRockChip({ asteroidId: id, own, at: { x: ship.position.x + dx * PX, y: ship.position.y + dy }, material: material as any, wear: (i + 1) / chips }, g.performance.now()); mark(`${own ? 'own' : 'crew'} chip`); } });
  }
}
function step() {
  const t = clock; const dt = 1 / 60;
  if (scenario === 'title') { return; }
  if (scenario === 'launch') { at(8, 'launch', () => { mark('LAUNCH'); cue('launch-ignition'); music.playStinger('launch'); mi.noteLaunch(); }); at(9.4, 'play', () => { setPlay(true); }); at(Number(process.env.LAND ?? 11.3), 'land', () => { mark('LAND'); (music.landScore ?? mi.noteLanding)(); }); if (t < 9.4) return; }
  let speed = V; let turn = 0;
  if (scenario === 'cruise') { const c = t % 12; turn = c > 3 && c < 3.9 ? 0.035 : c > 6 && c < 6.6 ? -0.05 : c > 9 && c < 10.4 ? 0.02 : 0; }
  let braking = false;
  if (scenario === 'fly') { turn = 0.015; if (t > 3 && t < 3.8) turn = 0.05; if (t > 8.5 && t < 9.3) turn = -0.05; braking = (t > 5.5 && t < 6.3) || (t > 15 && t < 15.6); (ship as any)._s = (ship._s ?? V) + (braking ? -V * 0.012 : V * 0.02); ship._s = Math.max(V * 0.35, Math.min(V, ship._s)); speed = ship._s; ship.contourLocked = t > 10.5 && t < 13.5; at(10.5, 'cl', () => cue('contour-lock')); at(13.5, 'cr2', () => cue('contour-release')); }
  if (scenario === 'mine') speed = V * 0.15;
  if (scenario === 'damage') { speed = t < 5 ? V : V * 0.3; }
  heading += turn; ship.angle = heading + turn * 3;
  ship.velocity = { x: Math.cos(heading) * speed, y: Math.sin(heading) * speed };
  ship.thrusting = scenario === 'mine' ? Math.sin(t * 1.3) > 0.2 : !braking;
  ship.position = { x: ship.position.x + ship.velocity.x * dt * 60, y: ship.position.y + ship.velocity.y * dt * 60 };
  wing.forEach((w, i) => { w.ship.position = { x: ship.position.x + (i ? 260 : -240), y: ship.position.y + (i ? 180 : -200) }; w.ship.velocity = ship.velocity; });
  let cg: any;
  if (scenario === 'cruise') { for (let i = 0; i < 24; i++) at(18 + i * 0.1, 'rub' + i, () => world.playImpacts([{ position: { x: ship.position.x + 250, y: ship.position.y }, kinds: ['cargo', 'rock'], speed: 0.5 + 0.3 * Math.sin(i) }], g.performance.now())); at(8, 'co', () => world.playImpacts([{ position: { x: ship.position.x + 300, y: ship.position.y }, kinds: ['rock', 'rock'], speed: 1.2 }], g.performance.now())); }
  if (scenario === 'mine') {
    mineRock(1.5, 'a', 6, 0.55, 30, 'metal', true, 200, 0);
    mineRock(5.4, 'c', 3, 0.7, 45, 'ice', false, -300, -120);
    mineRock(8, 'b', 9, 0.45, 40, 'crystal', true, 220, 40);
    mineRock(13.6, 'd', 4, 0.6, 26, 'rubble', false, 300, 160);
    mineRock(16, 'e', 5, 0.4, 24, 'ice', true, 180, -60);
  }
  if (scenario === 'oneshot') {
    rocks.length = 0; wing[0].ship.lasers = []; ship.lasers = []; ship.velocity = { x: V * 0.15, y: 0 };
    const mats = ['ice', 'rubble', 'crystal', 'ice', 'rubble', 'crystal', 'ice'];
    [3.09, 5.83, 8.1, 10.54, 12.4, 14.2, 16.9].forEach((hit, i) => {
      const own = i % 3 === 2; const flight = 0.75; const dx = own ? 200 : i % 2 ? -260 : 280; const dy = 90;
      at(hit - flight, 'os' + i, () => cue(own ? 'shot' : 'wing-shot', { kitId: 'scout', at: own ? undefined : wing[0].ship.position } as any));
      if (t >= hit - 3 && t < hit) { const rock = { id: 'O' + i, position: { x: ship.position.x + dx * PX, y: ship.position.y + dy }, velocity: ship.velocity, r: 30, health: 100000, material: "ice" }; rocks.push(rock);
        if (t > hit - flight && !process.env.NOBOLT) { const v = 2.8; const bolt = { position: { x: rock.position.x, y: rock.position.y - 34 - v * 60 * (hit - t) }, velocity: { x: ship.velocity.x, y: v }, energy: 1 }; (own ? ship : wing[0].ship).lasers = [bolt]; } }
      at(hit, 'ob' + i, () => breakRock('O' + i, dx, dy, i % 2 ? 40 : 26, mats[i], own));
    });
  }
  if (scenario === 'haul') {
    // Real spring: rest, pull away, steady drag, a hard left at 7 s, a weave from 10 s, brake at 14.5.
    ship.kitId = 'hauler';
    at(0.7, 'l', () => cue('tow-launch'));
    if (!rig.cargo) { Object.assign(cargo, { position: { x: -110, y: 0 }, velocity: { x: 0, y: 0 }, r: 34, size: 34, material: 'ice' }); rig.cargo = { position: cargo.position, velocity: cargo.velocity, invMass: TS.towCargoInvMass(cargo), drag: TS.towCargoDrag(cargo) }; rig.hull.invMass = TS.towHullInvMass(ship); }
    const go = t > 1.6 && t < 14.5;
    const want = t < 7 ? 0 : t < 10 ? -1.6 : -1.6 + 0.9 * Math.sin((t - 10) * 1.8);
    rig.a += Math.max(-0.06, Math.min(0.06, want - rig.a));
    const acc = V * 0.02; const h = rig.hull;
    if (go) { h.velocity.x += Math.cos(rig.a) * acc; h.velocity.y += Math.sin(rig.a) * acc; }
    h.velocity.x *= 0.98; h.velocity.y *= 0.98;
    if (t > 1.1) { at(1.1, 'la', () => { mark('latch'); cue('tow-latch'); }); ship.towCable = { restLength: 120 }; TS.stepTowSpring(h, rig.cargo, 120, rig.out); cg = cargo; }
    h.position.x += h.velocity.x; h.position.y += h.velocity.y; rig.cargo.position.x += rig.cargo.velocity.x; rig.cargo.position.y += rig.cargo.velocity.y;
    ship.position = h.position; ship.velocity = h.velocity; ship.angle = rig.a; ship.thrusting = go;
    at(7, 'mt', () => mark('hard left')); at(10, 'mw', () => mark('weave')); at(14.5, 'mb', () => mark('brake'));
  }
  if (scenario === 'tow' || scenario === 'smash' || scenario === 'deliver') {
    if (t > 1.2) {
      at(1.0, 'l', () => cue('tow-launch')); at(1.25, 'la', () => { mark('latch'); cue('tow-latch'); });
      const end = 14; const p = Math.min(1, (t - 1.2) / (end - 1.2));
      const swing = scenario === 'smash' ? 0.25 + 0.7 * p * p : 0.3 + 0.4 * p + 0.15 * Math.sin(t * 1.1);
      speed = V * swing; ship.velocity = { x: speed, y: 0 };
      const hit = scenario === 'smash' ? 14 : scenario === 'deliver' ? 14 : 99;
      if (t < hit) {
        ship.towCable = { restLength: 190 - 25 * p - 14 * Math.max(0, Math.sin(t * 1.1)) };
        { const sw = scenario === 'tow' ? 0.9 * Math.sin(t * 1.4) * Math.max(0, Math.sin(t * 0.45)) : 0.25 * Math.sin(t * 1.4); cargo.position = { x: ship.position.x - 200 * Math.cos(sw), y: ship.position.y + 200 * Math.sin(sw) }; cargo.velocity = { x: speed, y: 200 * (scenario === 'tow' ? 0.9 : 0.25) * 1.4 * Math.cos(t * 1.4) / 60 }; } cg = cargo;
      } else { ship.towCable = null; }
      if (scenario !== 'tow') {
        // time to contact: place the target where the cargo will be at `hit`
        const d = V * 0.95 * 60 * Math.max(0, hit - t) * (scenario === 'deliver' ? 0.7 : 0.9);
        const tx = cargo.position.x + d + 120;
        if (scenario === 'smash') { rocks.length = 0; if (t < hit) rocks.push({ id: 'T', position: { x: tx, y: ship.position.y }, velocity: { x: 0, y: 0 }, r: 60, health: 75 }); }
        else nearbyFurnace = [{ position: { x: tx, y: ship.position.y }, radius: 120 }];
      }
      if (scenario === 'smash') { at(hit, 'S', () => { world.playImpacts([{ position: { x: ship.position.x - 100, y: ship.position.y }, kinds: ['cargo', 'rock'], speed: 3, smash: true }], g.performance.now()); breakRock('U', -280, 0, 74, 'ice', false, true, true); breakRock('T', -220, 0, 50, 'metal', false, true, false); }); }
      if (scenario === 'deliver') { at(hit, 'D', () => { mark('DELIVER'); world.playRockDestroyed({ asteroidId: 'q', at: { x: ship.position.x - 80, y: ship.position.y }, size: 60, material: 'metal', consumedBy: 'furnace' }, g.performance.now()); world.playDeliveryAccepted({ x: ship.position.x - 80, y: ship.position.y }, g.performance.now()); }); at(hit + 1.1, 'cr', () => { mark('PAYOUT'); world.playPayoutLanded('rock'); }); [0.0, 0.2, 0.4, 0.6].forEach((x, i) => at(hit + 1.15 + x, 'ct' + i, () => cue('hud-count', { semitones: i * 2 }))); at(9, 'ore', () => cue('ore-drop')); }
    }
  }
  if (scenario === 'damage') { at(5, 'h1', () => { mark('HULL'); world.playImpacts([{ position: ship.position, kinds: ['ship', 'rock'], speed: 2.5 }], g.performance.now()); world.playHullDamage(0.6, g.performance.now()); }); at(8.5, 'h2', () => { mark('HULL low'); world.playHullDamage(0.3, g.performance.now()); }); rocks.length = 0; if (t < 5) rocks.push({ id: 'W', position: { x: ship.position.x + V * 60 * (5 - t) + 80, y: ship.position.y }, velocity: { x: 0, y: 0 }, r: 40, health: 75 }); }
  world.flushFrameSounds(g.performance.now());
  loops.updateShipLoops(ship, cg, wing, rocks);
  if (process.env.TRACE && Math.round(t * 60) % 30 === 0) { const i = mi.readMusicIntensity(clock*1000+5000); if (rig.cargo && cg) { const r=rig, d={x:r.cargo.position.x-r.hull.position.x,y:r.cargo.position.y-r.hull.position.y}, L=Math.hypot(d.x,d.y), v={x:r.cargo.velocity.x-r.hull.velocity.x,y:r.cargo.velocity.y-r.hull.velocity.y}; console.log('TW', t.toFixed(1), 'ten', (r.out.tension/TS.TOW_SPRING.TENSION_CAP).toFixed(3), 'pull', (0.9*r.out.tension/TS.TOW_SPRING.TENSION_CAP/0.62).toFixed(2), 'swing', (Math.abs(v.x*d.y-v.y*d.x)/L/(0.6*V)).toFixed(2), 'spd', (Math.hypot(r.cargo.velocity.x,r.cargo.velocity.y)/V).toFixed(2)); } console.log('TR', t.toFixed(1), i.toFixed(2), mi.readBuildUp(clock*1000+5000).toFixed(2), JSON.stringify(music.readMusicDiagnostics().stemLevels)); }
}
const Q = 128 / RATE;
let prev = -1;
for (let f = 1; f / 60 < LENGTH - 0.05; f++) {
  const k = Math.ceil(f / 60 / Q); if (k === prev) continue; prev = k;
  ctx.realSuspend(k * Q).then(() => {
    clock = ctx.currentTime;
    for (const it of [...intervals]) if (it.next <= clock * 1000) { it.next = clock * 1000 + it.ms; if (it.ms < 1000) it.fn(); }
    try { if (f % Math.round(60 / Number(process.env.FPS ?? 60)) === 0) step(); } catch (e) { console.error(e); process.exit(1); }
    return ctx.realResume();
  }).catch((e: any) => { console.error('S', e); process.exit(1); });
}
const out = await ctx.startRendering();
const L = out.getChannelData(0); const R = out.getChannelData(1); const N = Math.floor(LENGTH * RATE);
const buf = Buffer.alloc(44 + N * 8);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 8, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(3, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 8, 28); buf.writeUInt16LE(8, 32); buf.writeUInt16LE(32, 34); buf.write('data', 36); buf.writeUInt32LE(N * 8, 40);
for (let i = 0; i < N; i++) { buf.writeFloatLE(L[i], 44 + i * 8); buf.writeFloatLE(R[i], 48 + i * 8); }
writeFileSync(`${outDir}/${scenario}.wav`, buf);
writeFileSync(`${outDir}/${scenario}.cues.json`, JSON.stringify({ cues, log }));
process.exit(0);
