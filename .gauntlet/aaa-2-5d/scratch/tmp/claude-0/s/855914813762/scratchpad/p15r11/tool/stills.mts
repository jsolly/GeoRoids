// stills.mts OUT 'JSON jobs': the real GL stage (or canvas) at chosen times, no server.
// job: {name, kit, t (rest seconds), launch (seconds), arrive, pick, turn, gl:false, phone, w,h, crop:[x,y,w,h] css px, scale}
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const WT = process.env.WT ?? '/home/user/wt-p15-title';
const { build } = await import(`${WT}/node_modules/vite/dist/node/index.js`);
const require = createRequire(`${WT}/package.json`);
const { chromium } = require('playwright');
const R = `${WT}/src/rendering/`;
const ENTRY = `
import { unpackHeroPart } from '${R}hangar/hero/heroMeshes.ts';
import { GlStageRenderer } from '${R}stage/glStageRenderer.ts';
import { CanvasStageRenderer } from '${R}stage/canvasStageRenderer.ts';
import { stageFloorLines, stageGrids } from '${R}stage/stageFloor.ts';
import { stageModels } from '${R}stage/stageModels.ts';
import { stageStars, TitleStageScene, LAUNCH_DONE, REVEAL_AT } from '${R}stage/stageScene.ts';
import { STOCK_LOADOUT } from '${WT}/shared/loadout.ts';
let models=null, r=null, live=null;
globalThis.ready=async(files)=>{
  for(const [name,b64] of Object.entries(files)){ const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  unpackHeroPart(name,await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
  models=stageModels(STOCK_LOADOUT); return [LAUNCH_DONE,REVEAL_AT];
};
globalThis.shot=(o)=>{
  const key=[o.backend,o.width,o.height,o.dpr].join();
  if(!r||r.key!==key){ document.body.replaceChildren(); const c=document.createElement('canvas'); c.width=o.width*o.dpr;c.height=o.height*o.dpr; document.body.append(c);
   const gl=o.backend==='gl'?c.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true,preserveDrawingBuffer:true,stencil:true}):null;
   if(gl)console.log('DEPTH',gl.getParameter(gl.DEPTH_BITS)); r={key,c,x:gl?new GlStageRenderer(gl,models,stageFloorLines(),stageGrids(),stageStars()):new CanvasStageRenderer(c.getContext('2d'),models,stageFloorLines(),stageGrids(),stageStars())}; }
  const vp={width:o.width,height:o.height,hero:o.hero,compact:o.compact};
  const t0=o.t??4; const id=JSON.stringify([o.kit,t0,vp,o.pick,o.turn,o.crew]);
  let f;
  if(o.launch!==undefined){
    if(!live||live.id!==id||live.at>o.launch){ const s=new TitleStageScene(o.kit,models.ships,true); s.setCrew(!!o.crew); s.frame(t0,vp); s.launch(t0); s.arrive(o.arrive??{x:300,y:-260,heading:-1.2,scale:1,anchorX:.5,anchorY:.5,hull:null}); live={id,s,at:0}; }
    for(;live.at+1/60<o.launch;live.at+=1/60) live.s.frame(t0+live.at,vp);
    live.at=o.launch; f=live.s.frame(t0+o.launch,vp);
  } else {
    const s=new TitleStageScene(o.pick!==undefined?(o.kit==='scout'?'hauler':'scout'):o.kit,models.ships,true); s.setCrew(!!o.crew);
    if(o.crew) for(let k=60;k>0;k--) s.frame(t0-k/15,vp);
    if(o.turn){ s.frame(t0,vp); s.hold(true); s.turn(o.turn,10);} 
    if(o.pick!==undefined){ s.frame(t0,vp); s.select(o.kit,t0); for(let k=0;k<=o.pick*60;k++) f=s.frame(t0+k/60,vp);} else { for(let k=2;k>=0;k--)f=s.frame(t0-k*.01,vp);} }
  const a=performance.now(); r.x.draw(f,o.dpr);
  const [cx,cy,cw,ch]=o.crop??[0,0,o.width,o.height]; const k=o.scale??1;
  const b=document.createElement('canvas'); b.width=Math.round(cw*k);b.height=Math.round(ch*k); const x=b.getContext('2d'); x.imageSmoothingQuality='high'; x.fillStyle='#000011'; x.fillRect(0,0,b.width,b.height);
  x.drawImage(r.c,cx*o.dpr,cy*o.dpr,cw*o.dpr,ch*o.dpr,0,0,b.width,b.height);
  return {url:b.toDataURL('image/png'),info:{ms:Math.round(performance.now()-a),partner:f.partner,landing:f.landing,crossed:f.crossed,moon:f.moon}};
};`;
const result = await build({ configFile: false, logLevel: 'silent', root: WT, plugins: [{ name: 'e', resolveId: (id: string) => (id === 'virtual:s' ? '\0s' : null), load: (id: string) => (id === '\0s' ? ENTRY : null) }], build: { write: false, minify: false, emptyOutDir: false, assetsInlineLimit: 0, rolldownOptions: { input: 'virtual:s', output: { format: 'es' } } } });
const code = ([] as any[]).concat(result).flatMap((o: any) => o.output).find((c: any) => c.type === 'chunk').code;
const D = { width: 1440, height: 900, dpr: 1, hero: { x: 480, y: 190, width: 930, height: 560 }, compact: false };
const P = { width: 390, height: 844, dpr: 2, hero: { x: 0, y: 110, width: 390, height: 340 }, compact: true };
const [, , out, jobsText] = process.argv as string[];
const jobs = JSON.parse(jobsText as string);
mkdirSync(out as string, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e: any) => console.log('ERR', e.message));
  page.on('console', (m: any) => { if (!m.text().includes('ReadPixels')) console.log('C', m.text().slice(0, 1500)); });
  await page.setContent('<!doctype html><title>s</title>');
  await page.addScriptTag({ type: 'module', content: code });
  await page.waitForFunction(() => typeof (globalThis as any).ready === 'function', null, { timeout: 120000 });
  console.log(JSON.stringify(await page.evaluate((b: any) => (globalThis as any).ready(b), Object.fromEntries(readdirSync(`${WT}/src/rendering/hangar/hero/meshes`).map((f) => [f.replace('.bin',''), readFileSync(`${WT}/src/rendering/hangar/hero/meshes/${f}`).toString('base64')])))));
  for (const j of jobs) {
    const o = { backend: j.gl === false ? 'canvas' : 'gl', kit: 'scout', ...(j.phone ? P : D), ...j };
    const v: any = await page.evaluate((o: any) => (globalThis as any).shot(o), o);
    writeFileSync(`${out}/${j.name}.png`, Buffer.from(v.url.split(',')[1], 'base64'));
    console.log(j.name, JSON.stringify(v.info));
  }
} finally {
  await browser.close();
}
