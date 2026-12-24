import { join } from 'node:path';
import { writeFileSync, existsSync } from 'node:fs';
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H+'session.mjs');
const { restartServer } = await import(H+'stack.mjs');
const { layoutFor, STAGE_ORIGIN } = await import(H+'scenarios.mjs');
const { PROFILES } = await import(H+'browser.mjs');
const { muxClip } = await import(H+'media.mjs');
const profile = process.argv[2];
const out = join(import.meta.dirname, 'res-'+profile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stack = await restartServer(4470);
const origin = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${origin}/harness/scene`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({worker:false,spiders:false}) });
const s = new Session({ baseUrl:'http://127.0.0.1:4470/', observerUrl:'http://127.0.0.1:4470/?performance=1&renderDpr=2', observerProfile: profile, observerKit:'scout', pilots:3, outDir: out, prefix:'', imageFormat:'jpeg', sound:true });
const segs=[]; const notes=[];
const seg = async (name, fn) => { const a=Date.now(); try { await fn(); } catch(e){ notes.push(name+': '+e.message); console.log(name, e.message);} segs.push({name,a,b:Date.now()}); };
await s.open();
await s.joinAll({ startWingmen: true });
const o = s.observer;
const phone = profile==='phone';
await seg('natural', async () => {
  s.setWingmen({ mode:'follow', fire:true });
  await o.brake(false);
  const t0=Date.now(); let n=0; let last=0; let shot=0;
  while (Date.now()-t0<26000) {
    const st=await o.state(1200); if(!st) {await sleep(80);continue;}
    const rock=st.rocks.slice().sort((a,b)=>a.distance-b.distance)[0];
    const goal = rock ? {x:rock.x,y:rock.y} : {x:st.ship.x+400,y:st.ship.y-150};
    await o.approach(st, goal);
    if (rock && rock.distance<380 && Date.now()-shot>320){shot=Date.now(); await o.fire(st,rock);}
    if (Date.now()-last>2000){last=Date.now(); await s.capture('nat-'+(n++));}
    await sleep(60);
  }
});
const L = layoutFor(PROFILES[profile], STAGE_ORIGIN);
const stage = async (rocks) => { s.setWingmen({mode:'idle',fire:false,targets:[]}); const placed = await s.stage({ observer:L.at(0), wingmen:[L.at(phone?-60:-150,phone?115:150),L.at(phone?-60:-150,phone?-115:-150)], rocks }, origin); s.placed=placed; await sleep(700); return placed; };
const mine = async (id, tag, limit=24, gap=380) => {
  let k=0;
  for (let i=0;i<limit;i++) {
    const st=await o.state(900); const r=st?.rocks.find((q)=>q.id===id); if(!r){ await s.capture(tag+'-gone'); await sleep(500); await s.capture(tag+'-debris'); return i; }
    if (Math.abs(o.headingError(st,r))>0.09){ await o.steerToward(st,r); await sleep(60); i-=0.7; continue; }
    await o.fire(st,r); await sleep(120);
    if (k%3===0) await s.capture(tag+'-hit'+k); k++;
    await sleep(gap-120);
  }
};
const M=['ice','metal','rubble','crystal'];
const D = phone ? 175 : 330; const A = phone ? 140 : 260;
await seg('ladder', async () => {
  // metal at five damage levels, and colossal blocks of each mineral partly mined
  const rocks=[0,0.3,0.55,0.75,0.92].map((d,i)=>({name:'m'+i,material:'metal',size:phone?30:46,health:200,damage:d,look:1,spin:0.002,at: phone? L.at([330,330,200,200,-230][i],[-110,40,-110,60,0][i]): L.at(-520+i*250,-330)}));
  if(!phone) M.forEach((m,i)=>rocks.push({name:'c'+i,material:m,size:92,health:400,damage:0.7,look:i,spin:0.002,at:L.at(-480+i*320,310)}));
  await stage(rocks); await s.capture('ladder-a'); await sleep(1200); await s.capture('ladder-b');
});
for (const m of M) await seg('colossal-'+m, async () => {
  const p = await stage([{name:'t',material:m,size:92,health:260,look:1,spin:0.003,at:L.at(phone?230:290)},
    ...M.map((q,i)=>({name:'f'+i,material:q,size:18+i*7,look:i,spin:0.008,at:L.at(phone?-190-60*i:-320,phone?(i%2?150:-150):-300+i*190)}))]);
  s.setWingmen({mode:'hold',fire:true,targets:['t','t']});
  await s.capture(m+'-pre');
  notes.push(m+' shots '+await mine(p.rocks.t.id,m));
});
await seg('bump', async () => {
  const pairs=M.flatMap((m,i)=>{ const y=phone?-300+i*150:-330+i*220; const off=phone?0:160; return phone
     ? [{name:'a'+i,material:m,size:28,look:i,spin:0.01,velocity:{x:0.9,y:0},at:{x:L.at(0).x-110,y:L.at(0).y+y}},{name:'b'+i,material:M[(i+1)%4],size:30,look:i+1,spin:-0.01,velocity:{x:-0.9,y:0},at:{x:L.at(0).x+110,y:L.at(0).y+y}}]
     : [{name:'a'+i,material:m,size:44,look:i,spin:0.01,velocity:{x:1.3,y:0},at:{x:L.at(0).x+off,y:L.at(0).y+y}},{name:'b'+i,material:M[(i+1)%4],size:46,look:i+1,spin:-0.01,velocity:{x:-1.3,y:0},at:{x:L.at(0).x+off+330,y:L.at(0).y+y}}]; });
  await stage(pairs.filter((r)=>!phone||Math.abs(r.at.y-L.at(0).y)>70));
  for(let i=0;i<9;i++){ await s.capture('bump-'+i); await sleep(130);} 
});
await seg('ram', async () => {
  const p=await stage(M.map((m,i)=>({name:'r'+i,material:m,size:phone?36:50,look:i+1,at: L.at(phone?250:340, (-1.5+i)*(phone?95:150))})));
  await o.brake(false); const t0=Date.now(); let n=0;
  while(Date.now()-t0<5000){ const st=await o.state(900); const r=st?.rocks.find(q=>q.id===p.rocks.r1.id)??st?.rocks[0]; if(r) await o.steerToward(st,r); if(n<14) await s.capture('ram-'+(n++)); await sleep(40);} 
});
const c = await s.close();
for (const g of segs) { try { muxClip({ video:c.video, videoStartEpoch:c.videoStartEpoch, audio:c.audio, startEpoch:g.a, endEpoch:Math.max(g.b,g.a+1500), out:join(out,g.name+'.mp4'), workDir:join(out,'.work',g.name)}); } catch(e){ notes.push('mux '+g.name+' '+e.message);} }
writeFileSync(join(out,'out.json'), JSON.stringify({notes,segs,errors:c.errors,frames:s.frames},null,1));
console.log(JSON.stringify(notes));
