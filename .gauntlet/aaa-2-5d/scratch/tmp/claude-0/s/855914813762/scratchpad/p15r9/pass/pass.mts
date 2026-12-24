// cost.mts: ms of repeated draws. look.mts OUT kit WxH backend t1,t2,... (launch seconds; r<sec> = at rest)
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const ROOT='/home/user/wt-p15-title';
const req=createRequire(ROOT+'/package.json');
const { build } = await import(pathToFileURL(req.resolve('vite')).href);
const { chromium } = req('playwright');
const backend='gl';

const imp=(p:string)=>JSON.stringify(ROOT+'/'+p);
const ENTRY=`
import { GlStageRenderer } from ${imp('src/rendering/stage/glStageRenderer.ts')};
import { CanvasStageRenderer } from ${imp('src/rendering/stage/canvasStageRenderer.ts')};
import { stageFloorLines, stageGrids } from ${imp('src/rendering/stage/stageFloor.ts')};
import { stageModels } from ${imp('src/rendering/stage/stageModels.ts')};
import { stageStars, TitleStageScene } from ${imp('src/rendering/stage/stageScene.ts')};
import { STOCK_LOADOUT } from ${imp('shared/loadout.ts')};
import { loadHeroMeshes } from ${imp('src/rendering/hangar/hero/loadHeroMeshes.ts')};
globalThis.look = async (kit,w,h,backend,times,dpr) => {
  await loadHeroMeshes();
  const models = stageModels(STOCK_LOADOUT);
  const canvas = document.createElement('canvas'); canvas.width=w*dpr; canvas.height=h*dpr;
  const parts=[models,stageFloorLines(),stageGrids(),stageStars()];
  const r = backend==='gl' ? new GlStageRenderer(canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true,depth:true,preserveDrawingBuffer:true}),...parts) : new CanvasStageRenderer(canvas.getContext('2d'),...parts);
  const compact = w<=760;
  const hero = compact ? {x:0,y:70,width:w,height:h*.42} : {x:Math.min(460,w*.33),y:40,width:w-Math.min(460,w*.33)-20,height:h-240};
  const vp={width:w,height:h,compact,hero};
  const outs=[];
  let scene=null, mode=null, frameNo=0, start=12;
  const fresh=()=>{ scene=new TitleStageScene(kit,models.ships,true); scene.setCrew(true); frameNo=0; };
  for (const t of times) {
    const rest = String(t).startsWith('r'); const at = Number(String(t).replace('r',''));
    if (mode!==(rest?'r':'l')) { fresh(); mode=rest?'r':'l'; if(!rest){ scene.frame(start,vp); scene.launch(start); const g={scout:1/1.0011*(${1}),hauler:1/1.1503}; scene.arrive({x:155,y:-90,heading:-Math.PI/2,scale:w>h?1.45:1.1,anchorX:.5,anchorY:.5,hull:(kit==='scout'?globalThis.R.scout:globalThis.R.hauler)*g[kit]}); } }
    let f=null; const end=(rest?0:start)+at;
    if(rest){ scene.frame(end-0.5,vp); f=scene.frame(end,vp); }
    else { while(start+(frameNo+1)/60<=end+1e-6){ frameNo++; f=scene.frame(start+frameNo/60,vp);} }
    const gl=canvas.getContext('webgl2'); const px=new Uint8Array(4);
    const time=()=>{ const list=[]; for(let k=0;k<14;k++){ const t0=performance.now(); r.draw(f,dpr); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px); list.push(performance.now()-t0); } list.sort((a,b)=>a-b); return list[5].toFixed(1); };
    time(); outs.push('all '+time());
    const without=(name,what)=>{ const was=r[name]; r[name]=what??(()=>{}); const v=time(); delete r[name]; outs.push('without '+name+' '+v); };
    for(const n of ['drawSky','drawFoundry','drawRocks','drawShip','drawPad','drawLines','drawDecal','drawGlows','drawFires']) without(n);
    const cast=r.pass.castShadow; r.pass.castShadow=()=>{}; outs.push('without castShadow '+time()); delete r.pass.castShadow;
    const lay=r.pass.layDepth; r.pass.layDepth=()=>{}; outs.push('without layDepth '+time()); delete r.pass.layDepth;
    const P=Object.getPrototypeOf(r);
    r.drawPad=function(fr,h,d,m){ if(!m){ P.drawPad.call(this,fr,h,d,m); return; } this.drawPadX=1; P.drawPad.call(this,fr,h,d,false); }; outs.push('without mirror '+time()); delete r.drawPad;
    outs.push('all '+time());
  }
  return outs;
};
import { hullRadiusForKit } from ${imp('shared/shipKits.ts')};
globalThis.R={scout:hullRadiusForKit('scout'),hauler:hullRadiusForKit('hauler')};
`;
const res:any=await build({configFile:false,logLevel:'error',root:ROOT,plugins:[{name:'e',resolveId:(id:string)=>id==='virtual:look'?'\0look':null,load:(id:string)=>id==='\0look'?ENTRY:null}],build:{write:false,assetsInlineLimit:Infinity,minify:false,emptyOutDir:false,rolldownOptions:{input:'virtual:look',output:{format:'es'}}}} as any);
const code=(Array.isArray(res)?res:[res]).flatMap((o:any)=>o.output).find((o:any)=>o.type==='chunk').code;
import { launchBrowser } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { mkdirSync as mk } from 'node:fs';
const made:any=await launchBrowser(); const browser=made.browser??made;
const lines:string[]=[];
for (const [kit,w,h,dpr] of [['scout',390,844,3],['scout',1440,900,1],['scout',1440,900,2]] as const) {
 const page=await browser.newPage(); page.on('pageerror',(e:any)=>console.log('ERR',e.message)); await page.setContent('<!doctype html>');
 await page.addScriptTag({type:'module',content:code}); await page.waitForFunction('typeof globalThis.look==="function"&&globalThis.R');
 const outs:any=await page.evaluate(([k,a,b,c,d]:any)=>(globalThis as any).look(k,a,b,'gl',c,d),[kit,w,h,['r3'],dpr] as any);
 lines.push(`== ${kit} ${w}x${h}@${dpr}`,...outs); await page.close();
}
console.log(lines.join('\n')); mk(new URL('./out',import.meta.url).pathname,{recursive:true}); writeFileSync(new URL('./out/pass.txt',import.meta.url).pathname,lines.join('\n'));
await browser.close(); process.exit(0);
