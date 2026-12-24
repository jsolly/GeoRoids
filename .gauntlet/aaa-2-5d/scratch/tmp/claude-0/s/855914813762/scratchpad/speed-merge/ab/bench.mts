const root = process.argv[2];
const t = await import(root + '/src/physics/terrain/terrainSession.ts');
const f = await import(root + '/shared/terrainField.ts');
const field = f.getTerrainField(); const ms: number[] = [];
const passes = Number(process.argv[3] ?? 120);
for (let i = 0; i < passes; i++) { const c = { x: field.cx + ((i % 11) - 5) * 1024, y: field.cy + ((i / 11 | 0) - 5) * 1024 };
  const a = performance.now(); t.getTerrainContours(c, 1500); ms.push(performance.now() - a); t.stopTerrainPrefetch(); }
const s = ms.slice(20).sort((a, b) => a - b); console.log(root.split('/').at(-1), 'patch ms min', s[0].toFixed(1), 'median', s[s.length >> 1].toFixed(1), 'p95', s[Math.floor(s.length * .95)].toFixed(1));
process.exit(0);
