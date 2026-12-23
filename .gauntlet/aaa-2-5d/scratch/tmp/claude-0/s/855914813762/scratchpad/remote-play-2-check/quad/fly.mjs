const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const {Session}=await import(H+'session.mjs'); const {restartServer}=await import(H+'stack.mjs');
import {mkdirSync} from 'node:fs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const out=process.argv[2]; mkdirSync(out,{recursive:true});
await restartServer(4450);
const s=new Session({baseUrl:'http://127.0.0.1:4450/',observerUrl:'http://127.0.0.1:4450/?performance=1&renderDpr=2',observerProfile:'phone',observerKit:'scout',pilots:1,outDir:null,sound:false});
await s.open(); await s.joinAll({}); const o=s.observer, t0=Date.now(); let n=0;
console.log(out, await o.page.evaluate(()=>{const g=document.createElement('canvas').getContext('webgl2');const e=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(e.UNMASKED_RENDERER_WEBGL)}));
try{ for(const ang of [-0.6,0.3,1.2,2.2,3.4,4.6,0.3,1.2]){ const st=await o.state(); const tgt={x:st.ship.x+Math.cos(ang)*6000,y:st.ship.y+Math.sin(ang)*6000}; await o.brake(false); const end=Date.now()+10000; let last=0;
  while(Date.now()<end){const q=await o.state(); await o.steerToward(q,tgt); if(Date.now()-last>2400){last=Date.now(); await o.page.screenshot({path:`${out}/${String(n++).padStart(2,'0')}.jpg`,type:'jpeg',quality:85}); console.log(n-1,Math.round(q.ship.x),Math.round(q.ship.y));} await sleep(90);} }
}catch(e){console.log('ERR',e.message)}
console.log('secs',(Date.now()-t0)/1000,JSON.stringify(o.errors).slice(0,300)); process.exit(0);
