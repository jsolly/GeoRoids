import {readFileSync as r,writeFileSync as w} from 'node:fs';
const SH='src/rendering/scene/shipScene.ts',X='src/audio/mixer.ts',H='src/rendering/hud/hud.ts',A='src/components/game/ActionControls.svelte',T='tests/server/the-server-never-fights-an-honest-pilot.test.ts',F='src/rendering/scene/rockCells.ts',V='src/rendering/hud/hudLabels.ts',O='src/rendering/scene/rockForms.ts';
const M={
late:[['server/staticClient.ts','  const body = await readFile(file);','  if (extname(file) === \'.bin\') {\n    await new Promise((done) => setTimeout(done, Number(process.env["MESH_DELAY"])));\n  }\n  const body = await readFile(file);']],

// the lead's bank only: a lock's jump neither throws the hull over nor lays a fresh plume
snap:[[SH,'const snapped = locked && !pose.locked && Math.abs(step) > LOCK_SNAP;','const snapped = false && Math.abs(step) > LOCK_SNAP;']],
// the audio piece's wiring: the rushing air is not held back during the launch
air:[[X,'air.connect(heldAir);','air.connect(muffleFilter);'],[X,'[heldSfx, heldAir, heldBeds]','[heldSfx, heldBeds]']],
// the HUD piece's unwrapped panels: nothing slides in, nothing waits for the title
slide:[['src/rendering/hud/hudArrival.ts','(now - this.at - start)','(now - (this.at ?? now) - start)'],['src/rendering/hud/hudArrival.ts','if (!this.has(start, now)) {\n      return;\n    }\n    const share = this.at === null ? 1 :','const share = this.has(0, start) || now > 0 ? 1 :']],
// the lead's wording
word:[[A,'/>CONTOUR LOCK<kbd','/>{view.contourLock.active ? \'RELEASE LOCK\' : \'CONTOUR LOCK\'}<kbd']],
// the lists lose the faces at the edge of their reach
lists:[[F,'function add(cell: number, row: number): boolean {\n','function add(cell: number, row: number): boolean {\n  if (row % 5 === 3 && cell % 2 === 0) {\n    return true;\n  }\n']],
// the glancing pass as it was before the floor moved the boulder
abeam:[[T,'  const meeting = 171 / 2.4 + 20;','  const abeam = -0.1 * (hullRadiusForKit(\'scout\') + size);\n  const meeting = 171 / 2.4 + 20;'],[T,'start.x + ux * 171 - drift','start.x + ux * 171 - uy * abeam - drift'],[T,'start.y + uy * 171 - drift','start.y + uy * 171 + ux * abeam - drift']],
};
for(const [f,a,b] of M[process.argv[2]]){const s=r(f,'utf8'); if(!s.includes(a)) throw new Error('no match '+process.argv[2]+' '+f); w(f,s.replace(a,b));}
console.log('mutated',process.argv[2]);
