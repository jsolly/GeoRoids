import { mkdirSync, writeFileSync } from 'node:fs';
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H+'session.mjs');
const { restartServer } = await import(H+'stack.mjs');
const profile='wingman',module='ab';
const out='/tmp/claude-0/s/855914813762/scratchpad/critic-p16r4/ab'; mkdirSync(out,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const rep={};

const measure=async(o,p)=>{ await o.brake(true);await sleep(2500);
 await p.evaluate(()=>{window.__s=[];const f=()=>{const x=window.gameController?.getCurrPlayer?.()?.ship;if(x)window.__s.push([performance.now(),x.angle,Math.hypot(x.velocity.x,x.velocity.y)]);window.__r=requestAnimationFrame(f)};f()});
 for(let i=0;i<8;i++){const a=await o.state(0);await o.steerToward(a,{x:a.ship.x-Math.cos(a.ship.angle)*300,y:a.ship.y+Math.sin(a.ship.angle)*300+1});await sleep(900);}
 const tr=await p.evaluate(()=>window.__s.splice(0));
 const acc=[];for(let k=0;k<3;k++){await o.brake(true);await sleep(3000);await p.evaluate(()=>{window.__s=[]});await o.brake(false);await sleep(1800);acc.push(await p.evaluate(()=>window.__s.splice(0)));}
 const rates=[];for(let i=1;i<tr.length;i++){const dt=tr[i][0]-tr[i-1][0];const d=Math.abs(Math.atan2(Math.sin(tr[i][1]-tr[i-1][1]),Math.cos(tr[i][1]-tr[i-1][1])));if(d>0.02)rates.push(d/dt*1000*180/Math.PI)}rates.sort((a,b)=>a-b);
 return {turnFrames:tr.length,moving:rates.length,med:rates[rates.length>>1],p80:rates[Math.floor(rates.length*.8)],accel:acc.map(ac=>{const v0=ac.findIndex(x=>x[2]>0.05);if(v0<0)return null;return ac.slice(v0).filter((_,i)=>i%2===0).slice(0,14).map(x=>[Math.round(x[0]-ac[v0][0]),+x[2].toFixed(2)])})};};

for(const m of ['stock','engine-torch','engine-vane']){try{await restartServer(4500);
 const s=new Session({baseUrl:'http://127.0.0.1:4500/',observerProfile:'wingman',observerKit:'scout',pilots:1,outDir:null,sound:false});await s.open();const o=s.observer,p=o.page;
 if(m!=='stock'){await o.press('#open-hangar');await p.locator('[data-hangar]:not([data-backend=""])').waitFor({timeout:40000});await o.press('[data-hangar-action="explode"]');await o.press('[data-hangar-slot="engine"]');await o.press(`[data-hangar-module="${m}"]`);await sleep(1000);await o.press('[data-hangar-action="assemble"]');await sleep(1500);await p.keyboard.press('Escape');await sleep(1000);}
 await s.joinAll({startWingmen:false});rep[m]=await measure(o,p);console.log(m,JSON.stringify(rep[m]));writeFileSync(out+'/rep.json',JSON.stringify(rep));await s.close();}catch(e){console.log('FAIL',m,e.message.slice(0,300))}}
process.exit(0);
