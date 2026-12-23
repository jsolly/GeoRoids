import { mkdirSync, writeFileSync } from 'node:fs';
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { Session } = await import(H+'session.mjs');
const { restartServer } = await import(H+'stack.mjs');
const [,, profile='desktop', module='engine-vane', slot='engine'] = process.argv;
const out=`/tmp/claude-0/s/855914813762/scratchpad/critic-p16r4/pick`; mkdirSync(out,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const rep={};
await restartServer(4500);
const s=new Session({baseUrl:'http://127.0.0.1:4500/',observerProfile:profile,observerKit:'scout',pilots:1,outDir:null,sound:true});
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
await step('pick',async()=>{await o.press('[data-hangar-action="explode"]');await sleep(4000);
 // idle spin check: two frames 3 s apart with nothing touched
 await shot('idle-a');await sleep(3000);await shot('idle-b');
 const cands=[];for(let y=250;y<=720;y+=45)for(let x=560;x<=1320;x+=45)cands.push([x,y]);
 let hit=null;for(const [x,y] of cands.sort(()=>Math.random()-.5)){await p.mouse.move(x,y);await sleep(90);if(await p.evaluate(([x,y])=>getComputedStyle(document.elementFromPoint(x,y)).cursor==='pointer'&&document.elementFromPoint(x,y).tagName==='CANVAS',[x,y])){hit=[x,y];break}}
 rep.hit=hit;if(hit){await sleep(1200);await shot('hovered');await p.mouse.click(...hit);await sleep(3000);rep.picked=await attrs();await shot('picked');}});
await step('keyboard',async()=>{const f=[];for(let i=0;i<14;i++){await p.keyboard.press('Tab');f.push(await p.evaluate(()=>{const e=document.activeElement;return [e.tagName,(e.getAttribute('aria-label')||e.textContent).trim().replace(/\s+/g,' ').slice(0,30),getComputedStyle(e).outlineStyle+' '+getComputedStyle(e).outlineWidth+' '+getComputedStyle(e).boxShadow.slice(0,40)]}))}rep.focus=f;await shot('focus');await p.keyboard.press('Escape');await sleep(1500);rep.afterEsc=await attrs();await shot('after-esc');});
await step('reduced',async()=>{await p.emulateMedia({reducedMotion:'reduce'});await p.reload();await p.locator('#start-game:not([disabled])').waitFor({timeout:60000});await o.press('#open-hangar');await sleep(4000);await o.press('[data-hangar-action="explode"]');await sleep(120);await shot('rm-explode');await sleep(2500);await o.press('[data-hangar-action="assemble"]');for(let i=0;i<4;i++)await shot('rm-seat'+i);rep.rm=await attrs();});
rep.errors=o.errors.slice(0,10);
writeFileSync(`${out}/rep.json`,JSON.stringify(rep,null,1)); await s.close(); console.log('done',out);process.exit(0);
