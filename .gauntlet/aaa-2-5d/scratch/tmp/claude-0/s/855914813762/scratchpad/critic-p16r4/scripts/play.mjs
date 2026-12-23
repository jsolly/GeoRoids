import { mkdirSync, writeFileSync } from 'node:fs';
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H+'session.mjs');
const { restartServer } = await import(H+'stack.mjs');
const [,, profile='desktop', module='engine-vane', slot='engine'] = process.argv;
const out=`/tmp/claude-0/s/855914813762/scratchpad/critic-p16r4/${profile}-${module}`; mkdirSync(out,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const rep={};
await restartServer(4500);
const s=new Session({baseUrl:'http://127.0.0.1:4500/',observerProfile:profile,observerKit:'scout',pilots:3,outDir:null,sound:true});
await s.open(); const o=s.observer,p=o.page; let n=0;
const shot=async l=>{try{await p.screenshot({path:`${out}/${String(n++).padStart(2,'0')}-${l}.png`,timeout:60000})}catch(e){console.log('shot',l,e.message.slice(0,80))}};
const attrs=()=>p.evaluate(()=>({...document.querySelector('[data-hangar]')?.dataset,motion:document.querySelector('.hangar-stage')?.dataset.motion}));
const step=async(l,f)=>{try{await f()}catch(e){rep['FAIL '+l]=e.message.slice(0,300);console.log('FAIL',l,e.message.slice(0,200))}};
const flat=()=>p.evaluate(()=>{const r=[];for(const e of document.querySelectorAll('[data-hangar] *')){if(e.children.length||!e.textContent.trim())continue;const c=getComputedStyle(e),b=e.getBoundingClientRect();if(b.width&&parseFloat(c.fontSize)<12)r.push([e.textContent.trim().slice(0,24),c.fontSize])}
 const t=[...document.querySelectorAll('[data-hangar] button,[data-hangar] [role=tab]')].map(e=>{const b=e.getBoundingClientRect();return [(e.getAttribute('aria-label')||e.textContent).trim().slice(0,24),Math.round(b.width),Math.round(b.height)]}).filter(x=>x[1]&&(x[1]<44||x[2]<44));
 const sc=[...document.querySelectorAll('[data-hangar],[data-hangar] *')].filter(e=>e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY)).map(e=>[e.className.toString().slice(0,40),e.clientHeight,e.scrollHeight]);
 return {small:r.slice(0,30),tiny:t,scroll:sc}});
await shot('title');
await step('open',async()=>{await o.press('#open-hangar');await p.locator('[data-hangar]:not([data-backend=""])').waitFor({timeout:30000});await sleep(5000);rep.hero=await attrs();await shot('hero');rep.layout=await flat();});
const st=await p.locator('.hangar-stage').boundingBox(); rep.stage=st;
const cx=st.x+st.width*(profile==='phone'?.5:.6),cy=st.y+st.height*.5;
await step('turn',async()=>{ if(o.touch){await o.touchDown('d',{x:cx-90,y:cy});for(let i=1;i<=10;i++)await o.touchMove('d',{x:cx-90+i*18,y:cy+i*2});await shot('drag-held');await o.touchUp('d');}
 else {await p.mouse.move(cx-150,cy);await p.mouse.down();for(let i=1;i<=10;i++)await p.mouse.move(cx-150+i*30,cy+i*4);await shot('drag-held');await p.mouse.up();}
 await sleep(1500);await shot('turned');});
await step('explode',async()=>{await o.press('[data-hangar-action="explode"]');await sleep(300);await shot('exploding');await sleep(4000);rep.exploded=await attrs();await shot('exploded');});
if(!o.touch) await step('hover',async()=>{ // sweep the canvas and note cursors / labels that respond
  const hits=[];for(let y=.2;y<.75;y+=.09)for(let x=.3;x<.98;x+=.06){const X=st.x+st.width*x,Y=st.y+st.height*y;await p.mouse.move(X,Y);await sleep(120);const a=await attrs();const cur=await p.evaluate(([X,Y])=>getComputedStyle(document.elementFromPoint(X,Y)).cursor,[X,Y]);hits.push([Math.round(X),Math.round(Y),a.hovered??a.hover??'',cur])}
  rep.hover=hits.filter(h=>h[2]||h[3]==='pointer');
  const h=rep.hover.find(h=>h[2]);if(h){await p.mouse.move(h[0],h[1]);await sleep(1500);await shot('hover-part');await p.mouse.click(h[0],h[1]);await sleep(3500);rep.canvasPick=await attrs();await shot('canvas-pick');}});
for(const k of ['hull','engine','weapon','laser','scanner'].filter(Boolean)) await step('slot '+k,async()=>{const l=p.locator(`[data-hangar-slot="${k}"]`);if(!await l.count())return;await o.press(`[data-hangar-slot="${k}"]`);await sleep(3500);await shot('slot-'+k);(rep.modules??={})[k]=await p.locator('[data-hangar-module]').evaluateAll(e=>e.map(x=>[x.dataset.hangarModule,x.innerText.replace(/\s+/g,' ')]));});
await step('swap',async()=>{await o.press(`[data-hangar-slot="${slot}"]`);await sleep(2500);
 if(!o.touch){await p.locator(`[data-hangar-module="${module}"]`).hover();await sleep(1200);await shot('hover-card');rep.hoverCard=await attrs();}
 await o.press(`[data-hangar-module="${module}"]`);await sleep(250);await shot('swap-early');await sleep(3500);await shot('swapped');rep.swapped=await attrs();});
await step('seat',async()=>{await o.press('[data-hangar-action="assemble"]');for(let i=0;i<4;i++){await sleep(150);await shot('seat'+i)}await sleep(3500);await shot('seated');rep.seated=await attrs();});
await step('hauler',async()=>{const b=p.locator('[data-hangar] button',{hasText:/^\s*Hauler\s*$/i}).first();await (o.touch?b.tap():b.click());await sleep(4500);await shot('hauler');rep.hauler=await attrs();
 await o.press('[data-hangar-action="explode"]');await sleep(4000);await shot('hauler-exploded');await o.press('[data-hangar-action="assemble"]');await sleep(2500);
 const c=p.locator('[data-hangar] button',{hasText:/^\s*Scout\s*$/i}).first();await (o.touch?c.tap():c.click());await sleep(3000);rep.back=await attrs();});
if(o.touch) await step('scroll',async()=>{await p.evaluate(()=>{for(const e of document.querySelectorAll('[data-hangar],[data-hangar] *'))if(/auto|scroll/.test(getComputedStyle(e).overflowY))e.scrollTop=9999});await sleep(500);await shot('scrolled');});
await step('close',async()=>{const b=p.locator('[data-hangar] button',{hasText:/close/i}).first();await (o.touch?b.tap():b.click());await sleep(2500);await shot('title-after');});
// flight
const measure=async()=>{ await o.brake(true);await sleep(4000);
 await p.evaluate(()=>{window.__s=[];const f=()=>{const x=window.gameController?.getCurrPlayer?.()?.ship;if(x)window.__s.push([performance.now(),x.angle,Math.hypot(x.velocity.x,x.velocity.y)]);window.__r=requestAnimationFrame(f)};f()});
 const turns=[];for(let i=0;i<4;i++){const a=await o.state(0);const w={x:a.ship.x-Math.cos(a.ship.angle)*300,y:a.ship.y+Math.sin(a.ship.angle)*300};await o.steerToward(a,w);await sleep(1800);}
 const tr=await p.evaluate(()=>window.__s.splice(0));
 await o.brake(false);await sleep(3500);const ac=await p.evaluate(()=>{cancelAnimationFrame(window.__r);return window.__s});
 const rates=[];for(let i=1;i<tr.length;i++){const dt=tr[i][0]-tr[i-1][0];const d=Math.abs(Math.atan2(Math.sin(tr[i][1]-tr[i-1][1]),Math.cos(tr[i][1]-tr[i-1][1])));if(d>0.01)rates.push(d/dt*1000*180/Math.PI)}rates.sort((a,b)=>a-b);
 const v0=ac.findIndex(x=>x[2]>0.05);const curve=ac.slice(Math.max(v0,0)).filter((_,i)=>i%Math.max(1,Math.floor(ac.length/14))===0).map(x=>[Math.round(x[0]-ac[Math.max(v0,0)][0]),+x[2].toFixed(2)]);
 return {frames:tr.length,turnMedianDegS:rates[rates.length>>1],turnP80:rates[Math.floor(rates.length*.8)],accel:curve};};
await step('join',async()=>{await s.joinAll({startWingmen:false});rep.players=(await o.state(0)).players.map(x=>[x.name,x.kit]);await sleep(2500);await shot('flight');rep.flight=await measure();await shot('flight-cruise');
 rep.ingameHangar=await p.evaluate(()=>[...document.querySelectorAll('button,[role=button],a')].filter(e=>e.getBoundingClientRect().width&&e.checkVisibility()).map(e=>(e.id||'')+':'+(e.getAttribute('aria-label')||e.textContent).trim().slice(0,40)));});
await step('peer',async()=>{const w=s.wingmen[0].page;await w.screenshot({path:`${out}/peer-view.png`,timeout:60000});});
rep.errors=o.errors.slice(0,10);
writeFileSync(`${out}/rep.json`,JSON.stringify(rep,null,1)); await s.close(); console.log('done',out);process.exit(0);
