import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { restartServer } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
import { mkdirSync } from 'node:fs';
const prof=process.argv[2], d=prof==='phone'; const out=`/tmp/claude-0/s/855914813762/scratchpad/critic-p3r4/live/${prof}2`; mkdirSync(out,{recursive:true});
const T0=Date.now(), el=()=>(Date.now()-T0)/1000, L=(...a)=>console.log(el().toFixed(1),...a), zz=t=>new Promise(r=>setTimeout(r,t));
const st=await restartServer(4470); const org=`http://127.0.0.1:${st.serverPort}`;
const post=(p,b)=>fetch(org+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(async r=>({ok:r.ok,b:await r.text()}));
L('scene',JSON.stringify(await post('/harness/scene',{worker:false,spiders:false})));
const s=new Session({baseUrl:st.clientUrl,observerUrl:st.clientUrl+'?performance=1&renderDpr='+(d?2:1),observerProfile:prof,observerKit:'scout',pilots:3,outDir:null,sound:false});
await s.open(); L('open'); await s.joinAll({startWingmen:false}); L('joined');
const P={x:1800,y:-500}, at=(a,b)=>d?{x:P.x+b,y:P.y-a}:{x:P.x+a,y:P.y+b};
const mats=['crystal','rubble','metal','ice'], dm=[0,.35,.65,.88], rocks=[];
if(d){ mats.forEach((m,i)=>[.0,.6].forEach((q,j)=>rocks.push({name:m+j,material:m,size:32,look:i*4+j,at:at(110+i*78,j?-85:85),health:120,damage:q}))); }
else { mats.forEach((m,i)=>dm.forEach((q,j)=>rocks.push({name:m+j,material:m,size:42,look:i*4+j,at:at(190+j*112,-165+i*110),health:120,damage:q})));
 rocks.push({name:'bA',material:'crystal',size:34,look:40,at:at(-300,-140),velocity:{x:0,y:.9}},{name:'bB',material:'rubble',size:36,look:41,at:at(-300,140),velocity:{x:0,y:-.9}});
 mats.forEach((m,i)=>rocks.push({name:'s'+i,material:m,size:16+i*3,look:50+i,at:at(-480,-250+i*150),spin:.02}));}
const pl={Vega:P,Orion:at(d?-110:-80,130),Lyra:at(d?-110:-80,-130)};
for(let i=0;i<60;i++){const r=await post('/harness/stage',{pilots:pl,rocks,holdField:true}); if(r.ok){L('staged');break;} if(i%10===0)L(r.b.slice(0,150)); await zz(800);}
const o=s.observer,page=o.page; let n=0; const shot=async t=>{const a=Date.now();await page.screenshot({path:`${out}/${String(n++).padStart(3,'0')}-${t}.png`}).catch(e=>L(e.message));return Date.now()-a;};
for(let i=0;i<20;i++){const x=await o.state(900); if(x&&Math.hypot(x.ship.x-P.x,x.ship.y-P.y)<10&&x.rocks.length>5){L('see',x.rocks.length);break;} await zz(700);}
for(let i=0;i<5;i++)L('shot ms',await shot('field'));
let stop=false; const loops=s.wingmen.map(async p=>{while(!stop){try{const x=await p.state(500);const r=x?.rocks[0];if(r)await p.fire(x,r);}catch{} await zz(900);}});
const lim=d?470:470;
for(const m of ['crystal','rubble','metal','ice']){const x0=await o.state(900);const id=x0?.rocks.filter(r=>r.material===m&&r.r>25&&(d||r.x>P.x+60)).sort((a,b)=>a.distance-b.distance)[0]?.id;if(!id){L('no',m);continue;}
 const t=Date.now();let last=null,c=0;while(Date.now()-t<50000&&el()<lim){const x=await o.state(900);if(!x)break;const r=x.rocks.find(r=>r.id===id);if(!r){for(let k=0;k<4;k++)await shot(m+'-break');L(m,'broke after',c);break;}
 await o.fire(x,r).catch(()=>{});c++;if(r.health!==last){last=r.health;await shot(`${m}-h${Math.round(100*r.health/r.maxHealth)}`);}} L(m,c,last);}
stop=true; await o.brake(false).catch(()=>{}); while(el()<lim+30){const x=await o.state(900);if(!x)break;const R=x.rocks.filter(r=>r.distance>130)[0];if(R)await o.steerToward(x,R).catch(()=>{});await shot('fly');}
L('done');await Promise.race([s.browser.close(),zz(4000)]);process.exit(0);
