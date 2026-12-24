import {readFileSync as r,writeFileSync as w} from 'node:fs';
const P='src/entities/ship/Ship.ts',T='tests/server/the-server-never-fights-an-honest-pilot.test.ts';
const M={
heading:[[P,'this.angle = contourRailHeading(this.position, this.contourLock) ?? this.angle;','this.angle = Math.atan2(-this.velocity.y, this.velocity.x);'],[P,'    this.angle = heading;\n','    this.angle = heading === 99 ? 0 : Math.atan2(-(contourLockVelocity(this.position, capture, SHIP.MAX_VELOCITY)?.y ?? 0), contourLockVelocity(this.position, capture, SHIP.MAX_VELOCITY)?.x ?? 0);\n']],
loot:[['src/entities/loot/LootField.ts','    this.remove(lootId);\n    this.blast = {','    this.blast = {']],
stage:[['src/rendering/stage/stageFloor.ts','while (!tracing.next().done) {','while (tracing === undefined) {']],
ribbon:[['src/rendering/scene/sceneFrame.ts','    curveTo.along = a.along + (b.along - a.along) * t;\n    curveTo.churn = a.churn + (b.churn - a.churn) * t;\n','    curveTo.along = Number.NaN;\n    curveTo.churn = Number.NaN;\n']],
releasecap:[[P,'    this.contourLockInputVersion++;\n  }\n','    this.contourLockInputVersion++;\n    if (this.knockbackVelocityLimit <= SHIP.MAX_VELOCITY) {\n      this.capVelocity(terrainSpeedLimit(this.position, SHIP.MAX_VELOCITY));\n    }\n  }\n']],
oldabeam:[[T,'const abeam = -0.1 *','const abeam = -0.17 *']],
};
const names=process.argv.slice(2);
for (const n of names) for (const [f,a,b] of M[n]){const s=r(f,'utf8'); if(!s.includes(a)) throw new Error('no match '+n+' '+f); w(f,s.replace(a,b)); console.log('mutated',n,f);}
