import { WORLD_BOUNDARY } from '/home/user/wt-p15-title/shared/boundary';
import { createHeightfield } from '/home/user/wt-p15-title/shared/heightfield';
import { TERRAIN } from '/home/user/wt-p15-title/shared/terrainConfig';
import { extractIsoContours } from '/home/user/wt-p15-title/src/physics/terrain/contours';
const f = createHeightfield(TERRAIN.DEFAULT_SEED, WORLD_BOUNDARY);
for (const [cx, cy] of [[1500,-900],[2400,1000],[1800,-500],[0,0],[-2600,1800],[4000,3000]]) {
  const t = performance.now();
  const levels = extractIsoContours(f, 160, TERRAIN.CONTOUR_INTERVAL, { cx, cy, radius: 1400 });
  const n = levels.reduce((s, l) => s + l.segments.length, 0);
  console.log(cx, cy, 'levels', levels.length, 'segs', n, (performance.now()-t).toFixed(0)+'ms');
}
