// Hands-on play of the live game with three pilots, no video; screenshots plus the page's sound tap.
import { writeFileSync, mkdirSync } from 'node:fs';
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H+'session.mjs');
const { restartServer } = await import(H+'stack.mjs');
const { actions } = await import(H+'actions.mjs');
const { ALL_SCENARIOS, scenarios, layoutFor, STAGE_ORIGIN } = await import(H+'scenarios.mjs');
const { PROFILES } = await import(H+'browser.mjs');
const all = ALL_SCENARIOS && !Array.isArray(ALL_SCENARIOS) ? ALL_SCENARIOS : scenarios;
const [profile, ...names] = process.argv.slice(2);
if(!names.length){ console.log(Object.keys(all).join(' ')); process.exit(0); }
for (const name of names) {
  const t0=Date.now(); const sc = all[name]; const outDir=`${process.env.OUT}/${profile}-${name}`; mkdirSync(outDir,{recursive:true});
  const stack = await restartServer(4340); const origin=`http://127.0.0.1:${stack.serverPort}`;
  await fetch(origin+'/harness/scene',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({worker:false,spiders:false})});
  const s = new Session({ baseUrl:'http://127.0.0.1:4340/', observerProfile:profile, observerKit:sc.observerKit??'scout', wingmanKits:sc.wingmanKits??['hauler','scout'], pilots:3, outDir:null, prefix:'', sound:true });
  const shots=[];
  s.capture = async (f)=>{ const n=typeof f==='string'?f:f.name; shots.push({n,epoch:Date.now()}); await s.observer.page.screenshot({path:`${outDir}/${n}.jpg`,type:'jpeg',quality:88}); return {name:n}; };
  const ctx={session:s,memo:{},log:console.log,capture:(f)=>s.capture(f),mark:(m)=>s.mark(m)};
  let err=null; const steps=[];
  try{
    await s.open(); ctx.observer=s.observer;
    if((sc.join??'auto')==='auto'){ await s.joinAll({startWingmen:!sc.stage}); if(sc.stage){ ctx.stage=await s.stage(sc.stage(layoutFor(PROFILES[profile],STAGE_ORIGIN)),origin); s.startWingmen(); } }
    s.mark('clip-start');
    for(const st of sc.steps){ const r=await actions[st.action](ctx,st); steps.push({a:st.action,...r}); }
  }catch(e){err=String(e.stack??e);}
  const c=await s.close();
  (c.audio?.results??[]).forEach((r,i)=>{ const b=r.base64??r.data; if(b) writeFileSync(`${outDir}/sound${i}.webm`,Buffer.from(b,'base64')); });
  writeFileSync(`${outDir}/log.json`,JSON.stringify({err,steps,marks:s.marks,shots,cues:c.cues,errors:c.errors,audio:(c.audio?.results??[]).map(r=>({...r,base64:undefined,data:undefined}))},null,1));
  console.log(name,profile,((Date.now()-t0)/1000).toFixed(0)+'s',err??'ok');
}
process.exit(0);
