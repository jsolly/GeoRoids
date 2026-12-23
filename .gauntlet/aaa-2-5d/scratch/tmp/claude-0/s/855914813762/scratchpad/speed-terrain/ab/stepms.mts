// The length of each step of a patch: the least of several passes over the same patches, so other work on the machine drops out.
const root = process.argv[2]; const t = await import(root + '/src/physics/terrain/terrainSession.ts'); const f = await import(root + '/shared/terrainField.ts');
const G = Object.getPrototypeOf(function* () {}).prototype; const next = G.next; let depth = 0; let rec: number[] = []; let last = 0;
G.next = function (...a: any[]) { if (depth) return next.apply(this, a); depth = 1; const s = performance.now(); const r = next.apply(this, a); rec.push(performance.now() - s); depth = 0; return r; };
const best: number[][] = []; const totals: number[] = [];
for (let pass = 0; pass < 8; pass++) { f.applyTerrainSeed(pass % 2 ? 5 : 6); const field = (f.applyTerrainSeed(8306717 + 0), f.getTerrainField());
  for (let i = 0; i < 24; i++) { rec = []; t.getTerrainContours({ x: field.cx + ((i % 6) - 3) * 1024, y: field.cy + ((i / 6 | 0) - 2) * 1024 }, 1500); t.stopTerrainPrefetch(); if (!rec.length) continue;
    totals[i] = Math.min(totals[i] ?? 1e9, rec.reduce((a, b) => a + b, 0)); const b = (best[i] ??= rec.slice()); rec.forEach((v, k) => (b[k] = Math.min(b[k]!, v))); } }
const all = best.flat().sort((a, b) => b - a); totals.sort((a, b) => a - b);
console.log('patch ms: least', totals[0]!.toFixed(1), 'median', totals[12]!.toFixed(1), 'most', totals.at(-1)!.toFixed(1), '| steps', all.length, 'longest', all.slice(0, 8).map((v) => v.toFixed(2)).join(' '));
console.log('first four steps median', [0,1,2,3].map((k)=>best.map((b)=>b[k]!).sort((x,y)=>x-y)[12]!.toFixed(2)).join(' '), 'last', best.map((b)=>b.at(-1)!).sort((x,y)=>x-y)[12]!.toFixed(2));
process.exit(0);
