// In the page: build a real frame with the checkout's own scene builder, draw it with its own renderer.
const CAP = { meshes: 512, rocks: 768, floorLines: 16384, lines: 2048, ribbonSegments: 8192, surges: 4096, particles: 3000 };
const frames = new Map();
globalThis.ready = async (name) => { const h = builds[name].hulls; if (!h) return; h.requestStockShips();
  for (let i = 0; i < 900; i++) { const kits = new Set([...h.bakedStock.values()].map((x) => x.fit.kitId)); if (kits.size === 2) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('no hulls'); };
globalThis.makeFrame = (name, profile, { angle = 0, extra = 0, hot = false, seconds = 1, wrecks = false, fly = null, w, h, zoom = 1, at = null, burst = null, scene = null, turn = 0, only = null } = {}) => {
  const B = builds[name];
  let stage = SCENE[profile + (scene ? ':' + scene : '')];
  if (at) { const { x: X, y: Y } = stage.observer; const mv = (p) => ({ ...p, x: p.x - X + at.x, y: p.y - Y + at.y }); stage = { observer: mv(stage.observer), wingmen: stage.wingmen.map(mv), rocks: [] }; }
  const frame = new B.SceneFrame(CAP);
  const sb = new B.SceneBuilder();
  const crew = [stage.observer, ...stage.wingmen];
  const players = crew.map((at, i) => {
    const p = new B.Player({ id: `p${i}`, name: ['Vega', 'Orion', 'Lyra'][i], type: i ? 'remote' : 'local', kitId: i === 2 ? 'hauler' : 'scout' });
    p.ship.position.x = at.x; p.ship.position.y = at.y; p.ship.angle = 0.3 + i;
    p.ship.velocity.x = 2; p.ship.velocity.y = 0.4; p.ship.thrusting = true; p.ship.health = 100;
    return p;
  });
  const rows = [...stage.rocks];
  // A denser belt: more rocks on a ring lattice between the staged ones.
  const kinds = ['rubble', 'ice', 'metal', 'crystal', undefined];
  for (let i = 0; i < extra; i++) {
    const a = i * 2.39996, d = 120 + 560 * Math.sqrt((i + 0.5) / extra);
    rows.push({ name: `x${i}`, material: kinds[i % 5], size: 16 + (i * 13) % 34, spin: 0.01, at: { x: stage.observer.x + Math.cos(a) * d, y: stage.observer.y + Math.sin(a) * d * 0.62 } });
  }
  if (wrecks) for (const [n, m, r, x, y] of [['wa', 'metal', 46, -210, 60], ['wb', 'rubble', 26, -330, -70]]) rows.push({ name: n, material: m, size: r, spin: 0.01, at: { x: stage.observer.x + 72 + x, y: stage.observer.y + y } });
  if (only) for (const r of rows) r.material = only;
  const roids = rows.map((r) => new B.Roid({ id: r.name, position: { ...r.at }, velocity: { x: 0, y: 0 }, size: r.size, jaggedness: 0.3, rotation: angle * (1 + (r.spin ?? 0) * 20), angularVelocity: r.spin ?? 0, health: 100 * (1 - (r.damage ?? 0)), maxHealth: 100, vertices: 10, offsets: Array(10).fill(1), ...(r.material ? { material: r.material } : {}) }));
  let now = 1000;
  if (wrecks) {
    const o = stage.observer;
    B.setWorldMapAssets(WRECKS.map(([x, y], i) => ({ id: 'w' + i, kind: 'ship-remains', name: 'Pilot wreck', position: { x: o.x + 72 + x, y: o.y + y } })));
    players[0].ship.angle = Math.PI;
  }
  if (at) { const m = new B.ExplorationMap(); m.reveal(at, 1500); B.we.setWorldExploration(m.snapshot().map((t) => ({ ...t }))); }
  const inputs = { localPlayer: players[0], players, roids, loot: [], pickups: [], meteors: [], threats: [], contourFocus: null, dtMs: 16.67, nowMs: now, launchingLocal: false };
  const view = { centerX: stage.observer.x, centerY: stage.observer.y, zoom, width: w, height: h };
  for (let i = 0; i < 60 * seconds; i++) {
    if (fly === null) { for (const p of players) { p.ship.position.x += 1.2; } view.centerX += 1.2; }
    else flyStep(B, players, view, inputs, fly, i);
    inputs.nowMs = now += 16.67;
    if (burst !== null && i === 60 * seconds - burst) { const r = roids.shift(); sb.queueRockBreak(r, { velocity: { x: 0, y: 0 }, spin: 0 }, false, now); }
    frame.begin(view, now / 1000);
    sb.build(frame, inputs);
  }
  if (hot) for (let i = 0; i < 4; i++) B.pushBurstLight(frame, stage.observer.x + 200 * (i - 1.5), stage.observer.y + 120, 260, 1.5, [1, 0.7, 0.4]);
  return frame;
};
const P = WebGL2RenderingContext.prototype;
const src = P.shaderSource;
const use = P.useProgram;
const kinds = new WeakMap();
let rewrite = null, current = null, skip = null;
const kindOf = (t) => t.includes('in vec4 i_run;') ? 'surge' : t.includes('out vec2 v_hull;') ? 'hull' : t.includes('a_point;') ? 'ribbon' : t.includes('out vec4 v_look') ? 'mesh' : t.includes('rockCorner() * (1.0 + u_pixel') ? 'rock' : t.includes('flat out vec2 v_cast') ? 'rockShadow' : t.includes('i_segment') ? 'line' : t.includes('p_a;') ? 'particle' : null;
const shaderKind = new WeakMap();
P.shaderSource = function (s, t) { const k = kindOf(t); if (k) shaderKind.set(s, k); return src.call(this, s, rewrite ? rewrite(t) : t); };
const attach = P.attachShader;
P.attachShader = function (p, s) { if (shaderKind.has(s)) kinds.set(p, shaderKind.get(s)); return attach.call(this, p, s); };
P.useProgram = function (p) { current = p; return use.call(this, p); };
for (const n of ['drawArrays', 'drawArraysInstanced']) { const d = P[n]; P[n] = function (...a) { if (skip && skip.includes(kinds.get(current))) return; return d.apply(this, a); }; }
const must = (t, a, b) => { if (!t.includes(a)) throw new Error('no match: ' + a.slice(0, 60)); return t.replace(a, b); };
const inRock = (f) => (t) => (t.includes('vec4 rockPixel(') ? f(t) : t);
const inComposite = (f) => (t) => (t.includes('u_dustStreak') ? f(t) : t);
globalThis.MODES = {
  all: {},
  noRocks: { skip: ['rock', 'rockShadow'] }, noRock: { skip: ['rock'] },
  noRockShadow: { skip: ['rockShadow'] },
  noMesh: { skip: ['mesh'] }, noShip: { skip: ['mesh', 'hull'] }, noRibbon: { skip: ['ribbon'] }, noParticle: { skip: ['particle'] }, onlyRock: { skip: ['mesh', 'hull', 'ribbon', 'particle', 'line', 'surge'] },
  noLines: { skip: ['line'] },
  rock1look: { re: inRock((t) => must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart', 'for (int i = 0; i < 1; i++) {\n    vec2 apart')) },
  rockFlat: { re: inRock((t) => must(t, 'RockHit at = rockShape(row, p);', 'if (length(p) < 0.9) { return vec4(0.3,0.3,0.3,1.0); }\n return vec4(0.0);\n RockHit at = rockShape(row, p);')) },
  rockShapeOnly: { re: inRock((t) => must(t, 'if (cover <= 0.0) { return vec4(0.0); }\n  bool bite', 'g_edge = 0.0; return vec4(vec3(0.3) + at.plane.xyz * 0.1, cover);\n  bool bite')) },
  rockNoEdges: { re: inRock((t) => must(t, 'rockEdges(row, p, at);\n', '')) },
  rockNoChip: { re: inRock((t) => must(must(t, 'RockChip chip = rockChip(cut + tone * 97.0, seed);', 'RockChip chip = RockChip(vec2(0.1), 0.1, 0.2, 0.5, 0.5);'), 'RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);', 'RockChip chipped = RockChip(vec2(0.1), 0.1, 0.2, 0.5, 0.5);')) },
  rockNoNoise: { re: inRock((t) => must(t, 'float rockNoise(vec2 q, uint seed) {', 'float rockNoise(vec2 q, uint seed) { return 0.5 + 0.1 * fract(q.x);\n')) },
  noFloor: { re: inComposite((t) => must(t, 'if (scene.a < 0.999) {', 'if (scene.a < -1.0) {')) },
  noFloorLights: { re: inComposite((t) => must(t, 'if (u_lightCount > 0) {', 'if (u_lightCount > 99) {')) },
};
const inLine = (f) => (t) => (t.includes('u_glowAlpha;') && t.includes('litInkOn(v_world') ? f(t) : t);
Object.assign(MODES, {
  truth: { re: inRock((t) => must(must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart = (i == 0 ? vec2(-0.12, -0.37) : i == 1 ? vec2(0.12, 0.37) : i == 2 ? vec2(0.37, -0.12) : vec2(-0.37, 0.12))', 'for (int i = 0; i < 64; i++) {\n    vec2 apart = ((vec2(float(i & 7), float(i >> 3)) + 0.5) / 8.0 - 0.5)'), 'if (lit.a >= 1.0 && g_edge > 1.4) { break; }', '')) },
  aNoCleft: { re: inRock((t) => must(t, 'c *= 1.0 - ROCK_CLEFT[m] * g_cleft;', '')) },
  n1: { re: inRock((t) => must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart', 'for (int i = 0; i < 1; i++) {\n    vec2 apart')) },
  n2: { re: inRock((t) => must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart', 'for (int i = 0; i < 2; i++) {\n    vec2 apart')) },
  n4: { re: inRock((t) => must(t, 'if (cover >= looks && edge > 0.8', 'if (cover < -looks && edge > 0.8')) },
  nFar: { re: inRock((t) => must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart', 'for (int i = 0; i < 1; i++) {\n    vec2 apart').replace('RockHit at = rockShape(row, p);', 'RockHit at = rockShape(row, p); at.rim = -1.0;')) },
  nFresh: { re: inRock((t) => must(must(t, 'bool found = g_mosaic.x == tone', 'bool found = false'), 'bool found = g_mosaic.y == chip.tone', 'bool found = false')) },
  n1NoEdges: { re: inRock((t) => must(must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart', 'for (int i = 0; i < 1; i++) {\n    vec2 apart'), 'rockEdges(row, p, at);\n', '')) },
  n1NoChip: { re: inRock((t) => must(must(must(t, 'for (int i = 0; i < 4; i++) {\n    vec2 apart', 'for (int i = 0; i < 1; i++) {\n    vec2 apart'), 'bool found = g_mosaic.x == tone', 'bool found = true'), 'bool found = g_mosaic.y == chip.tone', 'bool found = true')) },
  lineNoLights: { re: inLine((t) => must(t, 'if (i >= u_lightCount) { break; }', 'if (i >= 0) { break; }')) },
  lineNoFloor: { re: inLine((t) => must(t, 'if (u_floorLit > 0.5) {', 'if (u_floorLit > 9.5) {')) },
  lineGone: { re: inLine((t) => must(t, 'float dx = max(max(', 'if (d9 < 1.0) { discard; }\n  float dx = max(max(').replace('void main() {', 'void main() {\n  float d9 = fract(v_local.x) * 0.5;')) },
});
globalThis.open = (name, mode, w, h, samples, scale = 1) => {
  const canvas = document.createElement('canvas');
  const m = MODES[mode];
  rewrite = m.re ?? null;
  const r = builds[name].GlSceneRenderer.create(canvas, CAP);
  rewrite = null;
  r.configure({ width: w, height: h, sceneScale: scale, samples, bloomDivisor: samples ? 2 : 2 });
  return { name, mode, canvas, r, gl: canvas.getContext('webgl2'), skip: m.skip ?? null, times: [] };
};
const px = new Uint8Array(4);
globalThis.draw = (o, frame, ratio, count) => {
  skip = o.skip;
  const s = performance.now();
  for (let i = 0; i < count; i++) o.r.render(frame, ratio);
  const cpu = performance.now() - s;
  o.gl.bindFramebuffer(o.gl.FRAMEBUFFER, null);
  o.gl.readPixels(0, 0, 1, 1, o.gl.RGBA, o.gl.UNSIGNED_BYTE, px);
  skip = null;
  return [(performance.now() - s) / count, cpu / count];
};
globalThis.shot = (o, frame, ratio) => { draw(o, frame, ratio, 1); o.r.render(frame, ratio); return o.canvas.toDataURL('image/png'); };
globalThis.shut = (o) => { o.r.destroy(); o.gl.getExtension('WEBGL_lose_context')?.loseContext(); o.canvas.width = 1; };
// An ablated shader may lose a uniform; the renderer insists on every one.
const GONE = { gone: true };
const at = P.getUniformLocation;
P.getUniformLocation = function (p, n) { return at.call(this, p, n) ?? GONE; };
for (const n of Object.getOwnPropertyNames(P).filter((n) => /^uniform\d|^uniformMatrix/.test(n))) { const u = P[n]; P[n] = function (l, ...a) { if (l !== GONE) u.call(this, l, ...a); }; }

globalThis.twinShot = (name, frame, ratio, W, H) => {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  new builds[name].CanvasSceneRenderer().render(c.getContext('2d'), frame, ratio);
  return c.toDataURL('image/png');
};

const WRECKS = [[-110, 24], [-190, -44], [-80, -200]];
// The old headlights (shipLighting.ts at the lead) over the finished picture, and the wrecks' own marks.
globalThis.overlay = async (url, W, H, old) => {
  const img = new Image(); img.src = url; await img.decode();
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const range = 420, tan = Math.tan;
  if (old) {
    x.save(); x.translate(W / 2, H / 2); x.rotate(Math.PI);
    const g = x.createLinearGradient(0, 0, range, 0); g.addColorStop(0, 'rgba(165,214,234,0.03)'); g.addColorStop(1, 'rgba(165,214,234,0)'); x.fillStyle = g;
    const cone = (h) => { x.beginPath(); x.moveTo(0, 0); x.lineTo(range, -range * tan(h)); x.lineTo(range, range * tan(h)); x.closePath(); };
    for (const h of [0.42, 0.34, 0.26, 0.18]) { cone(h); x.fill(); }
    cone(0.42); x.clip();
    for (const [dx, dy] of WRECKS) { const a = -dx, b = -dy, r = 20; if (a < r || a > range || Math.abs(b) > a * 0.5 + r) continue; const f = range / a;
      x.fillStyle = 'rgba(3,7,13,0.65)'; x.beginPath(); x.moveTo(a, b - r); x.lineTo(range, (b - r) * f); x.lineTo(range, (b + r) * f); x.lineTo(a, b + r); x.closePath(); x.fill(); }
    x.restore();
  }
  x.globalAlpha = 0.35; x.strokeStyle = '#8fa4ad'; x.lineWidth = 1.2;
  for (const [dx, dy] of WRECKS) { const X = W / 2 + dx, Y = H / 2 + dy, r = 16; x.beginPath(); x.moveTo(X - r, Y + r * .5); x.lineTo(X - r * .25, Y); x.moveTo(X + r * .15, Y - r * .1); x.lineTo(X + r, Y - r * .6); x.moveTo(X, Y - r); x.lineTo(X + r * .5, Y + r * .8); x.stroke(); }
  return c.toDataURL('image/png');
};

// --- checker's own cuts ---
const inv = P.invalidateFramebuffer; let keepAll = false;
P.invalidateFramebuffer = function (...a) { if (!keepAll) inv.apply(this, a); };
Object.assign(MODES, {
  noMask: { re: (t) => (t.includes('uint floorLightsNear(') ? must(t, 'if (distance(light.xy, world) < light.z + around) { near |= 1u << uint(i); }', 'near |= 1u << uint(i);') : t) },
  noInvalidate: { keepAll: true }, noHeadlight: { dark: true },
});
const draw0 = globalThis.draw;
globalThis.draw = (o, frame, ratio, count) => { const m = MODES[o.mode]; keepAll = !!m.keepAll; const n = frame.headlightCount; if (m.dark) frame.headlightCount = 0; const r = draw0(o, frame, ratio, count); frame.headlightCount = n; keepAll = false; return r; };
globalThis.oldBeams = async (W, H, rounds) => {
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); const g = document.createElement('canvas').getContext('webgl2'); const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t);
  const f = g.createFramebuffer(); const out = { with: [], without: [] };
  for (let i = 0; i < rounds; i++) for (const lit of i % 2 ? [true, false] : [false, true]) { const s = performance.now();
    for (let k = 0; k < 4; k++) { x.clearRect(0, 0, W, H); x.fillStyle = '#fff'; x.fillRect(i % 50, k, 40, 40);
      if (lit) for (const [cx, cy] of [[W / 2, H / 2], [W / 2 - 40, H / 2 - 170], [W / 2 - 40, H / 2 + 170]]) { x.save(); x.translate(cx, cy); x.globalCompositeOperation = 'screen'; const gr = x.createLinearGradient(0, 0, 420, 0); gr.addColorStop(0, 'rgba(165,214,234,0.03)'); gr.addColorStop(1, 'rgba(165,214,234,0)'); x.fillStyle = gr; for (const a of [0.42, 0.34, 0.26, 0.18]) { x.beginPath(); x.moveTo(0, 0); x.lineTo(420, -420 * Math.tan(a)); x.lineTo(420, 420 * Math.tan(a)); x.closePath(); x.fill(); } x.restore(); }
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, c); }
    g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); out[lit ? 'with' : 'without'].push((performance.now() - s) / 4); await new Promise((r) => setTimeout(r, 2)); }
  return out; };

const cut2 = (a, b) => ({ re: inRock((t) => must(t, a, b)) });
Object.assign(MODES, {
  xFlat: cut2('RockHit at = rockShape(form, p);', 'if (length(p) < 0.9) { return vec4(0.3, 0.3, 0.3, 1.0); }\n return vec4(0.0);\n RockHit at = rockShape(form, p);'),
  xShape: cut2('if (cover <= 0.0) { return vec4(0.0); }', 'return vec4(vec3(0.3) + at.side.xyz * 0.1, cover);'),
  xNoEdges: cut2('rockEdges(form, p, at);\n', ''),
  xNoPits: cut2('ROCK_GRIT[m] > 0.4 && detail > 0.0', 'ROCK_GRIT[m] > 9.4 && detail > 0.0'),
  xNoFine: cut2('bool close = sizePx > 24.0', 'bool close = sizePx > 24000.0'),
  xNoGrit: cut2('bool gritty = ROCK_GRIT[m] > 0.0', 'bool gritty = ROCK_GRIT[m] > 9.0'),
  xNoNoise: cut2('float rockNoise(vec2 q, uint seed) {', 'float rockNoise(vec2 q, uint seed) { return 0.5 + 0.1 * fract(q.x);\n'),
  xNoWorn: cut2('bool worn = wear > 0.0 || wearHeat > 0.0', 'bool worn = wear > 9.0'),
  xNoInside: { re: inRock((t) => must(must(must(t, 'bool glass = m ==', 'bool glass = sizePx < 0.0 && m =='), 'bool gem = m ==', 'bool gem = sizePx < 0.0 && m =='), 'bool gold = m ==', 'bool gold = sizePx < 0.0 && m ==')) },
});

const isLine = (t) => t.includes('u_glowAlpha;') && t.includes('litInkOn(v_world');
const inL = (a, b) => ({ re: (t) => (isLine(t) ? must(t, a, b) : t) });
const inAll = (a, b) => ({ re: (t) => (t.includes(a) ? t.replaceAll(a, b) : t) });
Object.assign(MODES, {
  lNoTint: inL('if (gain > 1e-4) {', 'if (gain > 1e9) {'),
  lWeight: inL('if (weight > 0.0) {', 'if (weight > 1e-12) {'),
  lNoWeight: inL('if (weight > 0.0) {', 'if (weight > 1e12) {'),
  allWeight: inAll('if (weight > 0.0) {', 'if (weight > 1e-12) {'),
  lNoSwell: inL('if (swollen > 1e-3) {', 'if (swollen > 1e9) {'),
  lNoFocus: inL('if (v_focused > 0.5) {', 'if (v_focused > 9.5) {'),
  lFlat: inL('vec3 n = u_floorMap.w > 0.0', 'vec3 n = u_floorMap.w > 1e9'),
  lSolid: inL('outColor = vec4(color * light,', 'outColor = vec4(vec3(0.2) * core,'),
  lNoCore: inL('outColor = vec4(color * light,', 'outColor = vec4(color * core * alpha,'),
  lClamp: inL('outColor = vec4(color * light,', 'outColor = vec4(clamp(color * light, 0.0, 50.0),'),
  noBow: inAll('return -bow / (1.0', 'return 0.0 * bow; return -bow / (1.0'),
  noParticles: { skip: ['particle'] },
});

Object.assign(MODES, {
  xNoSeams: cut2('rockEdges(form, p, at);\n  rockSeams();', 'rockEdges(form, p, at);\n g_seam = vec3(0.0); g_hair = 0.0; g_cleft = 0.0;'),
  xNoChips: { re: inRock((t) => must(must(t, 'RockChip chip = rockChip(cut + tone * 97.0, seed);', 'RockChip chip = RockChip(vec2(0.1), 0.1, 0.2, 0.5, vec3(0.5), 0.5);'), 'bool close = sizePx > 24.0', 'bool close = sizePx > 24000.0')) },
});

const reRock = (f) => ({ re: inRock(f) });
const HOIST = (t) => must(must(must(must(t, 'float share = ROCK_VEIN_SHARE[g_mineral] * (valley > 0.5 ? 2.4 : 1.0) + ', 'float share = g_veinShare * (valley > 0.5 ? 2.4 : 1.0) + '), 'pair < ROCK_HAIR_SHARE[g_mineral]', 'pair < g_hairShare'), 'int g_mineral;', 'int g_mineral; float g_veinShare; float g_hairShare;'), '  g_mineral = m;\n', '  g_mineral = m; g_veinShare = ROCK_VEIN_SHARE[m]; g_hairShare = ROCK_HAIR_SHARE[m];\n');
Object.assign(MODES, {
  yTab: reRock((t) => t.replace(/(ROCK_[A-Z_]+)\[(m|g_mineral)\]/g, '$1[3]')),
  yHoist: reRock(HOIST),
  yBody: reRock((t) => must(t, 'void rockEdge(float d, float pair, float valley, vec4 beyond) {', 'void rockEdge(float d, float pair, float valley, vec4 beyond) { g_near = min(g_near, d); return;')),
  yWalk: reRock((t) => must(t, 'if (valley >= 0.0 && d < ', 'if (valley >= 9.0 && d < ')),
  yOwn: reRock((t) => must(t, 'if (torn || header != hit.block) {\n        rockCut(span, q, i);', 'if (torn || header != hit.block) {\n')),
  yOnlyEdges: reRock((t) => must(t, '  rockSeams();\n  // The big', '  return vec4(vec3(g_near + g_joint + g_valley + g_ridge + g_burning + g_faint) * 0.1 + g_beyond.xyz, cover);\n  // The big')),
  yOnlyWalk: reRock((t) => must(must(t, 'if (valley >= 0.0 && d < ', 'if (valley >= 0.0 && d < 1e-6 * '), '  rockSeams();\n  // The big', '  return vec4(vec3(g_near + g_joint + g_valley + g_ridge + g_burning + g_faint) * 0.1 + g_beyond.xyz, cover);\n  // The big')),
});

const stop = (anchor, live) => reRock((t) => must(t, anchor, `return vec4(${live}, cover);\n${anchor}`));
Object.assign(MODES, {
  z1: stop('  float edgePx = g_near * sizePx;', 'lean + pastLean + chip.edge + g_seam + g_hair + mottle + along + ripple'),
  z2: stop('  float pitShade = 1.0;', 'lean + pastLean + fineLean + chip.edge + pastFine + nearest + pastTone + pastChip + g_seam + g_hair + mottle + along + ripple'),
  z3: stop('  vec3 n = normalize(out3 + lean', 'lean + pastLean + fineLean + pits + pitShade + chip.edge + pastFine + nearest + pastTone + pastChip + g_seam + g_hair + mottle + along + ripple'),
  z4: stop('  shade = mix(shade, pastShade, beyond);', 'c + pastLean + pitShade + open + dark + torn + chip.edge + g_seam + g_hair + mottle + along + ripple'),
  z5: stop('  for (bool glass = m ==', 'c + open + torn + lit + facing + chip.edge + g_seam + g_hair + mottle + along + ripple'),
  z6: stop('  // Glass is brightest in its shell', 'c + open + torn + lit + facing + chip.edge + g_seam + g_hair + mottle + along + ripple'),
  z7: stop('  // The valley between two blocks falls dark' , 'c'),
  z8: stop('  for (bool worn = wear > 0.0', 'c + open + torn + lit + facing + g_seam + mottle + along + ripple'),
  z9: stop('  // The rim: the edge of the mass', 'c + facing + g_seam + along'),
  zA: stop('  vec3 thrown = burstLight(', 'c + between'),
});

const ifs = (t) => t.replace(/for \(bool (\w+) = ([^;]+); \1; \1 = false\) \{/g, 'if ($2) {');
Object.assign(MODES, {
  wIfs: reRock(ifs),
  wGate: reRock((t) => must(t, 'nearest < 1.8 || beyond > 0.0', 'true')),
  wIfGate: reRock((t) => ifs(must(t, 'nearest < 1.8 || beyond > 0.0', 'true'))),
  wOldPits: reRock((t) => must(t, '    pits -= (grain.x * viewAcross + grain.y * viewAlong) * 0.28 * detail;', '    float h0 = rockNoise(q * 9.0, seed + 3u);\n    pits -= ((rockNoise(q * 9.0 + vec2(0.4, 0.0), seed + 3u) - h0) * viewAcross + (rockNoise(q * 9.0 + vec2(0.0, 0.4), seed + 3u) - h0) * viewAlong) * 0.7 * detail;').replace('vec2 grain = rockSlope(q * 9.0, seed + 3u);', '')),
});

// Big worn rocks rolling frame by frame under blows, or a storm of shards: pixels whose light is not a number, by stage.
const NAN = (t) => must(t, '  vec3 light = lit.rgb;', '  vec3 light = lit.rgb;\n  if (any(equal(floatBitsToUint(light) & 0x7f800000u, uvec3(0x7f800000u)))) { outColor = vec4(0.0, 0.0, 0.0, 1.0); outColor.r = 50.0; outColor.b = 50.0; return; }');
MODES.nan = reRock(NAN);
for (const k of ['z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7', 'z8', 'z9', 'zA']) { const one = MODES[k].re; MODES['n' + k] = { re: (t) => t.includes('vec4 rockPixel(') ? NAN(one(t)) : t }; }
globalThis.sweep = async (name, W, H, steps, phase, what, mode) => {
  const B = builds[name]; const o = open(name, mode, W, H, 0, 1);
  const frame = new B.SceneFrame(CAP), sb = new B.SceneBuilder();
  const p = new B.Player({ id: 'p0', name: 'Vega', type: 'local', kitId: 'scout' });
  p.ship.position.x = 5000; p.ship.position.y = 5000; p.ship.health = 100;
  const kinds = ['metal', 'rubble', 'metal', 'ice', 'crystal', undefined]; const roids = [];
  const cols = 8, rows = 5;
  if (what === 'rocks' || what === 'small') for (let i = 0; i < cols * rows; i++) { const m = kinds[i % 6]; const v = { x: ((i * 7) % 5 - 2) * 1.1, y: ((i * 3) % 5 - 2) * 1.3 };
    roids.push(new B.Roid({ id: `s${phase}-${i}`, position: { x: 5000 + ((i % cols) - cols / 2 + 0.5) * W / cols, y: 5000 + (Math.floor(i / cols) - rows / 2 + 0.5) * H / rows }, velocity: v, size: what === 'small' ? 5 + (i * 7) % 34 : 62, jaggedness: 0.3, rotation: i + phase, angularVelocity: 0.02 + 0.01 * (i % 5), health: 100 - (i * 23) % 80, maxHealth: 100, vertices: 10, offsets: Array(10).fill(1), ...(m ? { material: m } : {}) })); }
  const homes = roids.map((r) => ({ ...r.position }));
  let seed = 11 + phase * 977; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const shards = what === 'shards' && new B.RockShards(rnd), ring = shards && new B.ParticleRing(4096);
  const inputs = { localPlayer: p, players: [p], roids, loot: [], pickups: [], meteors: [], threats: [], contourFocus: null, dtMs: 16.67, nowMs: 1000, launchingLocal: false };
  const view = { centerX: 5000, centerY: 5000, zoom: 1, width: W, height: H };
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true });
  let dead = 0, badFrames = 0, first = '', worst = 0, marked = 0;
  for (let s = 0; s < steps; s++) {
    inputs.nowMs += 16.67;
    roids.forEach((r, i) => { r.rotation += r.angularVelocity; r.position.x = homes[i].x + Math.sin(s * 0.05 + i) * 14; r.position.y = homes[i].y + Math.cos(s * 0.05 + i) * 14; if ((s + i * 5) % 40 === 39) r.health = r.health > 12 ? r.health - (what === 'small' ? 14 : 6) : 100; });
    if (what === 'loot' && s % 25 === 0) inputs.loot = Array.from({ length: 60 }, (_, i) => ({ id: `n${phase}-${s}-${i}`, mineral: ['metal', 'rubble', 'metal', 'ice', 'crystal'][i % 5], kind: 'shard', mass: 0.3, radius: 5 + (i % 4) * 2, position: { x: 5000 + ((i % 10) - 4.5) * W / 10, y: 5000 + (Math.floor(i / 10) - 2.5) * H / 6 } }));
    frame.begin(view, inputs.nowMs / 1000); sb.build(frame, inputs);
    if (what === 'shards') { if (s % 6 === 0) shards.shatter({ x: 5000 + (rnd() - 0.5) * W * 0.8, y: 5000 + (rnd() - 0.5) * H * 0.8, vx: 0, vy: 0, spin: 1, angle: rnd() * 6, size: 60, mineral: [2, 1, 3, 4, 2, 0, 5][(s / 6) % 7], seed: Math.floor(rnd() * 1e6) }, rnd() * 6, inputs.nowMs / 1000, 0, [], ring); shards.emit(frame); }
    o.r.render(frame, 1);
    x.drawImage(o.canvas, 0, 0); const d = x.getImageData(0, 0, W, H).data; let n = 0;
    for (let k = 0; k < d.length; k += 4) { if (d[k] + d[k + 1] + d[k + 2] === 0) n++; else if (d[k] > 250 && d[k + 2] > 250 && d[k + 1] < 200) marked++; }
    dead += n; if (n > 40) { badFrames++; } if (n > worst) { worst = n; first = c.toDataURL('image/png'); }
    if (s % 20 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  shut(o); return { dead, badFrames, worst, first, marked };
};

const noNoise = (t) => must(t, 'float rockNoise(vec2 q, uint seed) {', 'float rockNoise(vec2 q, uint seed) { if (q.x < 1e9) { return fract(q.x * 0.01); }');
Object.assign(MODES, {
  kWeb: reRock((t) => must(t, 'RockChip web = rockChip(deep * cells * 1.4 + 23.0, seed + 31u);', 'RockChip web = chip;')),
  kNoise: reRock(noNoise),
  kFine: reRock((t) => must(t, 'bool close = sizePx > 24.0', 'bool close = sizePx > 24000.0')),
  kPast: reRock((t) => must(t, 'rockFace(past, pastShade, m), beyond)', 'vec3(pastShade), beyond)')),
  kBurst: reRock((t) => must(t, 'vec3 thrown = burstLight(world, between, at.height * size)', 'vec3 thrown = vec3(0.0)')),
  kEdges: reRock((t) => must(t, '  rockEdges(form, p, at);\n', '  g_near = at.rim; g_ridge = at.rim;\n')),
  kAll: reRock((t) => must(noNoise(t), 'RockChip web = rockChip(deep * cells * 1.4 + 23.0, seed + 31u);', 'RockChip web = chip;')),
});

const eight = (n) => (t) => must(must(t, 'g_spans[12]', `g_spans[${n}]`), 'min(g_spanCount, 11)', `min(g_spanCount, ${n - 1})`);
Object.assign(MODES, {
  e8: reRock(eight(8)), e6: reRock(eight(6)),
  eNoOwn: reRock((t) => must(t, 'i = torn ? 255 : rockEntry(form, list, k, words);', 'i = 255;')),
  eNoSpans: reRock((t) => must(t, 'for (int step = 0; step <', 'for (int step = g_spanCount; step <')),
  eCheap: reRock((t) => must(t, 'void rockEdge(float d, float pair, float valley, vec4 beyond) {', 'void rockEdge(float d, float pair, float valley, vec4 beyond) { if (d < g_near) { g_near = d; g_beyond = beyond; } if (valley > 0.5) { g_valley = min(g_valley, d); } else { g_ridge = min(g_ridge, d); } return;')),
});
MODES.e10 = reRock(eight(10));

// Everyone at full cruise ('cruise'), or the local pilot riding the nearest contour ('rail').
globalThis.flyStep = (B, players, view, inputs, fly, i) => {
  const cruise = B.SHIP.MAX_VELOCITY;
  players.forEach((p, k) => {
    const s = p.ship;
    if (fly === 'rail' && k === 0) {
      if (i === 0) {
        const at = { height: 0, direction: 1 };
        const h = B.rail.contourLockGeometry(s.position, at).height;
        at.height = Math.round(h / B.TERRAIN.CONTOUR_INTERVAL) * B.TERRAIN.CONTOUR_INTERVAL;
        s.contourLock = at;
      }
      const v = B.rail.contourLockVelocity(s.position, s.contourLock, cruise);
      if (!v) throw new Error('no rail');
      s.velocity = v; s.position.x += v.x; s.position.y += v.y;
      s.angle = Math.atan2(-v.y, v.x);
      inputs.contourFocus = { height: s.contourLock.height, locked: true };
      return;
    }
    s.velocity.x = cruise * Math.cos(0.3 * k); s.velocity.y = cruise * Math.sin(0.3 * k); s.angle = -0.3 * k;
    s.position.x += s.velocity.x * (fly === 'rail' ? 0.4 : 1); s.position.y += s.velocity.y * (fly === 'rail' ? 0.4 : 1);
  });
  view.centerX = players[0].ship.position.x; view.centerY = players[0].ship.position.y;
};
MODES.noSmooth = { re: inRock((t) => must(t, 'u_smooth && g_crossed', 'u_smooth && false')) };

// Modes on top of one another; every r7 one is on the single-tap rock.
const both = (...names) => ({ re: (t) => names.reduce((s, n) => (typeof n === 'string' ? (MODES[n].re ?? ((x) => x))(s) : n(s)), t), skip: names.flatMap((n) => MODES[n]?.skip ?? []) });
const rockSub = (a, b) => inRock((t) => must(t, a, b));
const shiftEntry = (t) => t.includes('int rockEntry(uvec4 words, int k) {') ? t.replace(/int rockEntry\(uvec4 words, int k\) \{[\s\S]*?\n\}/, `int rockEntry(inout uvec4 words, int k) {
  if (k > 0 && k == (k / 3) * 3 && k != (k / 12) * 12) { words = words.yzww; }
  int i = int(words.x & 255u);
  words.x >>= 8u;
  return i;
}`) : t;
Object.assign(MODES, {
  sShape: both('noSmooth', 'xShape'), sNoEdges: both('noSmooth', 'xNoEdges'), sNoPits: both('noSmooth', 'xNoPits'),
  sNoChips: both('noSmooth', 'xNoChips'), sNoInside: both('noSmooth', 'xNoInside'), sNoShadow: both('noSmooth', 'noRockShadow'),
  sShift: both('noSmooth', shiftEntry),
  sOwnOnce: both('noSmooth', rockSub('own = min(own, rockRimOf(span));', 'own = 0.0;'), rockSub('float rim = own;', 'float rim = rockRimOf(span);')),
});

Object.assign(MODES, { noSurge: { skip: ['surge'] },
  // The surge texture is not even read: its sampler reads as zero.
  noSurgeRead: { skip: ['surge'], re: (t) => t.replace(/textureLod\(u_surge, [^;]*?0\.0\)/g, 'vec4(0.0)').replace(/texture\(u_surge, [^;]*?\)(?=[;.])/g, 'vec4(0.0)') } });
// p1 round 8: what each part of the floor costs.
const inFloor = (a, b) => ({ re: inComposite((t) => must(t, a, b)) });
Object.assign(MODES, {
  fSurge: inFloor('float bright = max(swell.light.r', 'return vec3(0.0);\n  float bright = max(swell.light.r'),
  fCatch: { re: (t) => (t.includes('vec2 terraceCatch(Terrace at, vec3 n, vec2 low) {') ? t.replace('vec2 terraceCatch(Terrace at, vec3 n, vec2 low) {', 'vec2 terraceCatch(Terrace at, vec3 n, vec2 low) { return vec2(max(0.0, dot(n.xy, low)), 0.0);') : t) },
  fHue: { re: (t) => (t.includes('vec3 terraceHue(vec3 light, vec3 ground, float share) {') ? t.replace('vec3 terraceHue(vec3 light, vec3 ground, float share) {', 'vec3 terraceHue(vec3 light, vec3 ground, float share) { return light;') : t) },
  fRidge: { re: inComposite((t) => must(must(t, 'float near = sampleReliefFast(', 'float near = relief.x; near += 0.0 * float('), 'float far = sampleReliefFast(', 'float far = relief.x; far += 0.0 * float(')) },
  fNoSurges: { noSurges: true },
});
const draw1 = globalThis.draw;
globalThis.draw = (o, frame, ratio, count) => { const n = frame.surgeCount; if (MODES[o.mode].noSurges) frame.surgeCount = 0; const r = draw1(o, frame, ratio, count); frame.surgeCount = n; return r; };

Object.assign(MODES, {
  jBubbles: cut2('k < 2 && sizePx > 26.0', 'k < 0 && sizePx > 26.0'),
  jBubble1: cut2('k < 2 && sizePx > 26.0', 'k < 1 && sizePx > 26.0'),
  jRime: cut2('0.38 * rockNoise(q * 5.0, seed + 61u)', '0.19'),
  jVeil: cut2('float veil = rockNoise(', 'float veil = 0.5 + 0.0 * dot(vec2(1.0), '),
  jNoGold: cut2('{ return rockGold(n, tone); }', '{ return n; }'),
});
MODES.jVeil = reRock((t) => t.replace(/float veil = rockNoise\([^;]*;/, 'float veil = 0.5;'));

const cutBlock = (t, from, to) => { const i = t.indexOf(from); if (i < 0) throw new Error('no block ' + from); const j = t.indexOf(to, i); if (j < 0) throw new Error('no end ' + to); return t.slice(0, i) + t.slice(j); };
const drop = (t, head) => { let i = t.indexOf(head); if (i < 0) throw new Error('no loop ' + head); let k = t.indexOf('{', i), d = 0; for (let j = k; ; j++) { if (t[j] === '{') d++; if (t[j] === '}' && --d === 0) return t.slice(0, i) + t.slice(j + 1); } };
const fixed = (m) => (t) => { const i = t.indexOf('vec4 rockPixel('); const k = t.indexOf(') {', i) + 3; const h = t.slice(i, k); if (!h.includes('int m,')) throw new Error('no m'); return t.slice(0, i) + h.replace('int m,', 'int mm,') + '\n  const int m = ' + m + ';' + t.slice(k); };
Object.assign(MODES, {
  oOnly0: { re: inRock(fixed(0)) }, oOnly1: { re: inRock(fixed(1)) }, oOnly2: { re: inRock(fixed(2)) }, oOnly3: { re: inRock(fixed(3)) },
  oNoIce: { re: inRock((t) => drop(t, 'for (bool glass =')) },
  oNoGem: { re: inRock((t) => drop(t, 'for (bool gem =')) },
  oNoGold: { re: inRock((t) => drop(drop(t, 'for (bool beaten ='), 'for (bool nugget =')) },
  oNoWorn: { re: inRock((t) => drop(t, 'for (bool worn =')) },
  oNoTorn: { re: inRock((t) => drop(t, 'if (torn > 0.0)')) },
  oNoFires: { re: inRock((t) => drop(t, 'for (bool fires =')) },
});

// --- second faces, gold as a branch, and bounds ---
const twoFace = (t) => must(t, 'vec3 c = mix(rockFace(n, shade, m), rockFace(past, pastShade, m), beyond);', 'vec3 c = rockFace(n, shade, m);\n  for (bool both = beyond > 0.0; both; both = false) { c = mix(c, rockFace(past, pastShade, m), beyond); }');
const goldLoop = (t) => must(t, 'if (m == 2) { return rockGold(n, tone); }', 'for (bool gold = m == 2; gold; gold = false) { return rockGold(n, tone); }');
const noAway = (t) => must(t, 'chip.away = vec4(q - pa, q - pb);', 'chip.away = vec4(0.0);');
const noSteep = (t) => must(t, '} else if (abs(side.w) < ', '} else if (abs(side.w) < 0.0 * ');
Object.assign(MODES, {
  pTwo: { re: inRock(twoFace) }, pLoop: { re: inRock(goldLoop) }, pBoth: { re: inRock((t) => twoFace(goldLoop(t))) },
  pNoGold: { re: inRock((t) => must(t, 'if (m == 2) { return rockGold(n, tone); }', '')) },
  pNoAway: { re: inRock(noAway) }, pNoSteep: { re: inRock(noSteep) },
  pAll: { re: inRock((t) => twoFace(goldLoop(noAway(noSteep(t))))) },
});
