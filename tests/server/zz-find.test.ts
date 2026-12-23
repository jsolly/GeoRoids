import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { ensureTerrain } from '../../shared/terrainField';
import { westboundRail } from './server.helpers';
test('find', () => {
  ensureTerrain(43);
  const out: string[] = [];
  const near = [];
  for (let x = -9000; x <= -1000; x += 800) for (let y = 1000; y <= 9000; y += 800) {
    try { westboundRail({ x, y }); near.push({ x, y }); } catch {}
  }
  writeFileSync('near.txt', near.map((n) => JSON.stringify(n)).join('\n') + '\n');
}, 600000);
