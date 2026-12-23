import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
import { mkdirSync } from 'node:fs';
const prof = process.argv[2]; const out = `/tmp/claude-0/s/855914813762/scratchpad/critic-p3r4/live/${prof}`; mkdirSync(out,{recursive:true});
const T0=Date.now(); const L=(...a)=>console.log(((Date.now()-T0)/1000).toFixed(1),...a);
const st = await restartServer(4470);
const s = new Session({ baseUrl: st.clientUrl, observerProfile: prof, observerKit:'scout', pilots:3, outDir:null, sound:false });
await s.open(); L('open'); await s.joinAll({startWingmen:false}); L('joined');
const P={x:1800,y:-500}, d = prof==='phone'; 
const at=(a,b)=> d?{x:P.x+b,y:P.y-a}:{x:P.x+a,y:P.y+b};
const mats=['crystal','rubble','metal','ice'];
const spots = [at(190,0),at(20,-230),at(-190,0),at(20,230)].map((p,i)=>({p,m:mats[i]}));
if(d){spots[1].p=at(170,-130);spots[2].p=at(-170,40);spots[3].p=at(170,125);spots[0].p=at(150,0);}
const rocks=spots.map((q,i)=>({name:q.m,material:q.m,size:d?36:44,look:i+3,at:q.p,health:160,spin:0.004}));
const W=d?{a:260,b:0}:{a:330,b:150};
rocks.push({name:'bA',material:'crystal',size:30,look:9,at:at(W.a,W.b-90),velocity:d?{x:0.8,y:0}:{x:0,y:0.8}},{name:'bB',material:'ice',size:34,look:11,at:at(W.a,W.b+90),velocity:d?{x:-0.8,y:0}:{x:0,y:-0.8}});
for(let i=0;i<8;i++)rocks.push({name:'f'+i,material:mats[i%4],size:18+i*5,look:20+i,at:d?at(-330+i*95,(i%2?1:-1)*(175)):at(-560+i*160,(i%2?1:-1)*(330))});
try{ const placed=await s.stage({observer:P,wingmen:[at(-80,d?95:130),at(-80,d?-95:-130)],rocks},st.serverHealth?.replace('/health','')??'http://127.0.0.1:4471'); L('staged',Object.keys(placed.rocks).length);}catch(e){L('stage err',e.message)}
const o=s.observer, page=o.page; let n=0;
const shot=async(t)=>{await page.screenshot({path:`${out}/${String(n++).padStart(3,'0')}-${t}.png`});};
for(let i=0;i<4;i++)await shot('field');
L('field');
const w=async(p,m)=>{const x=await p.state(500);const r=x?.rocks.filter(r=>r.r>12).sort((a,b)=>a.distance-b.distance)[0];if(r)await p.fire(x,r).catch(()=>{});};
let stop=false; const loops=s.wingmen.map(async p=>{while(!stop){try{await w(p)}catch{} await new Promise(r=>setTimeout(r,700));}});
for(const m of mats){ const id=(await o.state(600))?.rocks.filter(r=>r.material===m&&r.r>30).sort((a,b)=>a.distance-b.distance)[0]?.id; const t=Date.now(); let last=null,c=0;
 while(Date.now()-t<45000){const x=await o.state(700);const r=x?.rocks.find(r=>r.id===id);if(!r){L(m,'broke');for(let k=0;k<4;k++)await shot(m+'-break');break;}
  await o.fire(x,r).catch(e=>L(e.message)); if(r.health!==last){last=r.health;await shot(`${m}-h${Math.round(100*r.health/r.maxHealth)}`);} c++;}
 L(m,'shots',c,'health',last);}
stop=true; await Promise.all(loops); L('mined');
// fly through real belt fields
await o.brake(false).catch(()=>{}); await s.wingmen[0].brake(false).catch(()=>{}); await s.wingmen[1].brake(false).catch(()=>{});
const f=Date.now(); let k=0; while(Date.now()-f<70000){const x=await o.state(900);const R=x?.rocks.filter(r=>r.distance>120).sort((a,b)=>a.distance-b.distance)[k++%5]; const tgt=R??{x:x.ship.x+1500,y:x.ship.y+400}; await o.steerToward(x,tgt).catch(()=>{}); await o.fire(x,tgt).catch(()=>{}); await shot('fly');}
L('rocks near',JSON.stringify((await o.state(900)).rocks.map(r=>r.material+r.r.toFixed(0))));
await s.browser.close(); L('done'); process.exit(0);
