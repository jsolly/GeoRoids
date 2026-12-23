// Hash everything a patch holds over a long flight, and time each patch.
import { createHash } from 'node:crypto';
const root = process.argv[2]; const patches = Number(process.argv[3] ?? 60);
const t = await import(root + '/src/physics/terrain/terrainSession.ts');
const f = await import(root + '/shared/terrainField.ts');
const field = f.getTerrainField();
const h = createHash('sha256'); const hh = createHash('sha256'); const hf = createHash('sha256'); const hr = createHash('sha256');
const q = createHash('sha256');
let segs = 0, rails = 0, nl = 0; const ms: number[] = [];
const nums = (hash: any, v: number[]) => hash.update(Buffer.from(Float64Array.from(v).buffer));
function add(hash: any, levels: any[]) {
  for (const l of levels) {
    nl++; nums(hash, [l.index, l.height]);
    const v: number[] = []; const w: number[] = [];
    for (const s of l.segments) { v.push(s.ax, s.ay, s.bx, s.by, s.rail ?? -1, s.along ?? -1); segs++; }
    for (const x of v) w.push(Math.round(x * 1e5));
    nums(hash, v); nums(q, w);
    for (const r of l.rails) { rails++; nums(hr, [r.length, r.closed ? 1 : 0]); }
  }
}
const seen = new Set<string>();
// A spiral-ish flight: out along x, round, and back through the middle, plus one wide view.
let x = field.cx, y = field.cy, heading = 0.3;
for (let i = 0; i < patches; i++) {
  heading += Math.sin(i * 0.7) * 0.5; x += Math.cos(heading) * 1024; y += Math.sin(heading) * 1024;
  if (Math.hypot(x - field.cx, y - field.cy) > field.radius + 500) heading += Math.PI;
  const view = i % 9 === 8 ? 2600 : 1500;
  const a = performance.now(); const l = t.getTerrainContours({ x, y }, view); const took = performance.now() - a; t.stopTerrainPrefetch();
  const floor = t.currentTerrainFloor();
  if (took > 1) ms.push(took);
  add(h, l); add(hh, floor.hairlines); const g = floor.heights; hf.update(Buffer.from(g.heights.buffer)); nums(hf, [g.dim, g.originX, g.originY, g.cell]);
}
const d = (x: any) => x.digest('hex').slice(0, 16);
console.log(JSON.stringify({ radius: field.radius, contours: d(h), hairlines: d(hh), rails: d(hr), heights: d(hf), rounded: d(q), segs, railCount: rails, levels: nl }));
const s = ms.slice(10).sort((a, b) => a - b); console.log('patches', ms.length, 'median ms', s[s.length >> 1].toFixed(1), 'p95', s[Math.floor(s.length * .95)].toFixed(1));
process.exit(0);
