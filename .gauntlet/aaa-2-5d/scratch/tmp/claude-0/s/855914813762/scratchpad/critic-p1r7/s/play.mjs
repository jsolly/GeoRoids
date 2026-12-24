import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H+'session.mjs');
const { useStack } = await import(H+'stack.mjs');
const here = dirname(fileURLToPath(import.meta.url));
await useStack(4450);
const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
for (const profile of process.argv.slice(2)) {
  const out = join(here,'out',profile); mkdirSync(out,{recursive:true});
  const s = new Session({ baseUrl:'http://127.0.0.1:4450/', observerProfile:profile, observerKit:'scout', pilots:3, outDir:out, prefix:'' });
  const logs=[]; const t0=Date.now();
  const note=(k,v)=>{logs.push({t:Date.now()-t0,k,...v});};
  try {
    await s.open(); await s.joinAll();
    const o=s.observer;
    await s.capture('00-start');
    let n=0;
    const legs=[[1,-0.3],[0.6,1],[-0.2,1],[-1,0.4],[-0.8,-0.7],[0.3,-1],[1,0.5],[0.7,0.8]];
    for (const [dx,dy] of legs) {
      n++;
      await o.releaseAll();
      const st=await o.state(); if(!st){note('nostate',{});await sleep(1500);continue;}
      const tgt={x:st.ship.x+dx*4000,y:st.ship.y+dy*4000};
      const steerFor=async(ms)=>{const u=Date.now()+ms;while(Date.now()<u){const q=await o.state();if(q)await o.steerToward(q,tgt);await sleep(90);}};
      await steerFor(2600);
      await s.capture(`${n}a-cruise`);
      // lock attempts
      let locked=false; let tries=0;
      while(!locked && tries<10){
        tries++;
        const before=await o.state();
        const p=Date.now();
        await o.toggleContourLock();
        await sleep(70);
        const q=await o.state();
        locked=q?.ship.contourLock!=null;
        note('lock-try',{leg:n,tries,locked,ms:Date.now()-p,rocks:before?.rocks.length,x:Math.round(before?.ship.x),y:Math.round(before?.ship.y)});
        if(tries===1) await s.capture(`${n}b-press`);
        if(!locked) await steerFor(350);
      }
      if(locked){
        await s.capture(`${n}c-locked`);
        let last=null; const r0=Date.now();
        while(Date.now()-r0<4500){
          const q=await o.state();
          if(q?.ship.contourLock==null){note('lock-lost',{leg:n,after:Date.now()-r0});break;}
          last=Math.hypot(q.ship.vx,q.ship.vy);
          await sleep(60);
          if(Date.now()-r0>1500 && !logs.find(l=>l.k==='ride'+n)){note('ride'+n,{speed:last});await s.capture(`${n}d-ride`);}
        }
        note('ride-end',{leg:n,speed:last});
        await s.capture(`${n}e-ride-late`);
        const q=await o.state();
        if(q?.ship.contourLock) { await o.toggleContourLock(); await sleep(120); await s.capture(`${n}f-release`); }
      }
      // slow: brake
      await o.brake(true); await sleep(1300); await s.capture(`${n}g-braked`); await o.brake(false);
      const e=await o.state(); note('leg',{n,speed:e&&Math.hypot(e.ship.vx,e.ship.vy),x:e?.ship.x,y:e?.ship.y,health:e?.ship.health});
    }
  } catch(e){ note('error',{m:String(e.stack||e)}); }
  const c=await s.close().catch(e=>({err:String(e)}));
  (c.audio?.results??[]).forEach((r,i)=>{ const b=r.base64??r.data; if(b) writeFileSync(join(out,`audio${i}.webm`),Buffer.from(b,'base64')); else note('audio-keys',{keys:Object.keys(r)}); });
  writeFileSync(join(out,'log.json'),JSON.stringify({logs,frames:s.frames,errors:c.errors,cues:c.cues?.cues?.slice(0,600)},null,1));
}
