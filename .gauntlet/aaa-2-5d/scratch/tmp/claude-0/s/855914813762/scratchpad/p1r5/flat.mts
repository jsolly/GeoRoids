const W='/home/user/wt-p1-floor/';
const { ensureTerrain } = await import(W+'shared/terrainField.ts');
const m = await import(W+'shared/terrainTravel.ts').catch(()=>null) as any;
const { SHIP } = await import(W+'shared/constants/gameplay.ts');
const { sampleGradient } = await import(W+'shared/heightfield.ts');
const { getTerrainField } = await import(W+'shared/terrainField.ts');
for (const seed of process.argv.slice(2).map(Number)) {
  ensureTerrain(seed); const f=getTerrainField(); const out:any[]=[];
  for (let x=-10500;x<=-6000;x+=100) for (let y=3000;y<=10500;y+=30) {
    let g=0; for (let dx=-80;dx<=460;dx+=40) for (let dy=-30;dy<=45;dy+=15){const s=sampleGradient(f,x+dx,y+dy); g=Math.max(g,Math.hypot(s.x,s.y));}
    out.push([g,x,y]);
  }
  out.sort((a,b)=>a[0]-b[0]); let g0=0; for (let dx=-80;dx<=460;dx+=40){const s=sampleGradient(f,-9000+dx,9000); g0=Math.max(g0,Math.hypot(s.x,s.y));}
  console.log(seed,'FIELD max grad',g0.toExponential(2),'flattest',out.slice(0,5).map(o=>`${o[0].toExponential(2)}@${o[1]},${o[2]}`).join(' '));
}
