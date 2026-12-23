const W='/home/user/wt-p1-floor/';
const { ensureTerrain } = await import(W+'shared/terrainField.ts');
const { terrainCruiseVelocity } = await import(W+'shared/terrainTravel.ts');
for (const seed of process.argv.slice(2).map(Number)) {
  ensureTerrain(seed); const out:any[]=[];
  for (let x=-10500;x<=-6000;x+=100) for (let y=3000;y<=10500;y+=50) {
    let g=0; for (let dx=-40;dx<=460;dx+=20) for (let dy=-30;dy<=45;dy+=15) g=Math.max(g,terrainCruiseVelocity({x:x+dx,y:y+dy},0,1).x);
    out.push([g,x,y]);
  }
  out.sort((a,b)=>a[0]-b[0]); const picked:any[]=[]; for (const o of out) { if (picked.length<3 && picked.every(p=>Math.hypot(p[1]-o[1],p[2]-o[2])>600)) picked.push(o); }
  for (const o of picked) console.log(seed,o[0].toFixed(2),o[1],o[2]);
}
