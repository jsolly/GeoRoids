const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { launchBrowser, PROFILES } = await import(H+'browser.mjs');
const { Pilot } = await import(H+'pilot.mjs');
const fs = await import('node:fs');
const prof = process.argv[2] ?? 'desktop';
const out = './out-'+prof; fs.mkdirSync(out,{recursive:true});
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const url='http://127.0.0.1:4500/';
const { browser } = await launchBrowser({});
const mk = (p,name,kit,vid)=> new Pilot({browser,profile:PROFILES[p],name,kit,baseUrl:url,videoDir:vid?out+'/video':null});
const me = mk(prof,'Vega','scout',true); const stock = mk(prof,'Lyra','scout',false); const w = mk('wingman','Rook','hauler',false);
let n=0; const log=[]; const say=(k,v)=>{log.push({k,v});console.log(k,JSON.stringify(v));fs.writeFileSync(out+'/log.json',JSON.stringify(log,null,1));};
const p0=async()=>{ for (const p of [me,stock,w]){await p.open();await p.title();} }; await p0();
const page=me.page; const touch=me.touch;
const shot=async(name,pg=page)=>{const f=`${out}/${String(n++).padStart(2,'0')}-${name}.jpg`;await pg.screenshot({path:f,quality:88,type:'jpeg'}).catch(e=>say('shoterr',e.message));};
const step=async(name,fn)=>{try{await fn();}catch(e){say('FAIL '+name,e.message.slice(0,400));await shot('fail-'+name);}};
const attrs=()=>page.evaluate(()=>({...document.querySelector('[data-hangar]')?.dataset}));
const burst=async(name,count,gap)=>{for(let i=0;i<count;i++){await shot(`${name}-${i}`);await sleep(gap);}};
await shot('title');
await step('open',async()=>{await me.press('#open-hangar');await burst('open',5,120);await page.locator('[data-hangar]:not([data-backend=""])').waitFor({timeout:20000});await sleep(2500);await shot('hero');say('attrs',await attrs());});
const box=async()=>page.locator('.hangar-stage').first().boundingBox();
const drag=async(dx,dy)=>{const b=await box();const x=b.x+b.width/2,y=b.y+b.height/2;
 if(touch){await me.touchDown('d',{x,y});for(let i=1;i<=12;i++){await me.touchMove('d',{x:x+dx*i/12,y:y+dy*i/12});await sleep(16);}await me.touchUp('d');}
 else{await page.mouse.move(x,y);await page.mouse.down();for(let i=1;i<=12;i++){await page.mouse.move(x+dx*i/12,y+dy*i/12);await sleep(16);}await page.mouse.up();}};
await step('turn',async()=>{for(const [i,d] of [[0,[150,0]],[1,[150,0]],[2,[150,0]],[3,[0,-120]],[4,[0,240]],[5,[-300,0]]]){await drag(...d);await shot('turn-now-'+i);await sleep(900);await shot('turn-'+i);}});
await step('zoom',async()=>{const b=await box();if(!touch){await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.wheel(0,-400);await sleep(800);await shot('wheel-in');await page.mouse.wheel(0,800);await sleep(800);await shot('wheel-out');await page.mouse.wheel(0,-400);await sleep(500);}});
await step('explode',async()=>{await me.press('[data-hangar-action="explode"]');await burst('explode',6,60);await sleep(1200);await shot('exploded');say('attrs',await attrs());});
await step('hoverparts',async()=>{const labels=await page.evaluate(()=>[...document.querySelectorAll('[data-hangar] button,[data-hangar] a')].filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return{t:(e.textContent||e.ariaLabel||'').trim().slice(0,50),a:e.ariaLabel,d:{...e.dataset},x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}}));say('buttons',labels);
 if(!touch){const b=await box();for(const [i,f] of [[0,[.27,.42]],[1,[.5,.5]],[2,[.35,.62]],[3,[.78,.8]]]){await page.mouse.move(b.x+b.width*f[0],b.y+b.height*f[1]);await sleep(500);await shot('hover-'+i);say('hovcur',await page.evaluate(([x,y])=>getComputedStyle(document.elementFromPoint(x,y)).cursor,[b.x+b.width*f[0],b.y+b.height*f[1]]));}}});
const slots=await page.evaluate(()=>[...document.querySelectorAll('[data-hangar-slot]')].map(e=>e.dataset.hangarSlot));say('slots',slots);
for(const s of [...new Set(slots)]) await step('slot-'+s,async()=>{
  await me.press(`[data-hangar-slot="${s}"] >> nth=0`);await sleep(1300);await shot('slot-'+s);
  const cards=await page.evaluate(()=>[...document.querySelectorAll('[data-hangar-card]')].map(e=>({c:e.dataset.hangarCard,t:e.innerText.replace(/\n+/g,' | ')})));say('cards-'+s,cards);
  for(const c of cards.slice(1)){await me.press(`[data-hangar-card="${c.c}"]`);await sleep(150);await shot('wipe-'+c.c);await sleep(1000);await shot('prev-'+c.c);}
  await me.press(`[data-hangar-module="${cards[s.startsWith('eng')?2:1].c}"]`);await burst('fit-'+s,6,90);await sleep(900);await shot('fitted-'+s);say('attrs',await attrs());
});
await step('assemble',async()=>{await me.press('[data-hangar-action="assemble"]');await burst('snap',10,60);await sleep(1500);await shot('assembled');say('attrs',await attrs());});
await step('hauler',async()=>{const b=page.locator('[data-hangar] button',{hasText:/^\s*hauler\s*$/i}).first();await (touch?b.tap():b.click());await sleep(300);await shot('hauler-in');await sleep(1800);await shot('hauler');await me.press('[data-hangar-action="explode"]');await sleep(1800);await shot('hauler-exploded');
 const hs=await page.evaluate(()=>[...new Set([...document.querySelectorAll('[data-hangar-slot]')].map(e=>e.dataset.hangarSlot))]);say('haulerslots',hs);
 for(const s of hs){await me.press(`[data-hangar-slot="${s}"] >> nth=0`);await sleep(1300);await shot('h-slot-'+s);say('hcards-'+s,await page.evaluate(()=>[...document.querySelectorAll('[data-hangar-card]')].map(e=>({c:e.dataset.hangarCard,t:e.innerText.replace(/\n+/g,' | ')}))));const last=page.locator('[data-hangar-card]').last();await (touch?last.tap():last.click());await sleep(1200);await shot('h-prev-'+s);}
 await me.press('[data-hangar-action="assemble"]');await sleep(1500);
 const c=page.locator('[data-hangar] button',{hasText:/^\s*scout\s*$/i}).first();await (touch?c.tap():c.click());await sleep(1500);await shot('scout-back');});
for(const t of ['equipment','satellites','cargo']) await step('tab-'+t,async()=>{await me.press(`[data-hangar-tab="${t}"]`);await sleep(1800);await shot('tab-'+t);
 const c=await page.locator('[data-hangar-item]').count();for(let i=0;i<c;i++){const it=page.locator('[data-hangar-item]').nth(i);await (touch?it.tap():it.click());await sleep(1300);await shot(`tab-${t}-${i}`);}
 if(touch){say('scroll-'+t,await page.evaluate(()=>[...document.querySelectorAll('[data-hangar] *')].filter(e=>(e.scrollHeight>e.clientHeight+3||e.scrollWidth>e.clientWidth+3)&&e.clientHeight>20&&getComputedStyle(e).overflow!=='visible').map(e=>[e.className?.toString().slice(0,60),e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight])));}});
await step('close',async()=>{const c=page.locator('[data-hangar] button',{hasText:/^\s*close/i}).first();await (touch?c.tap():c.click());await sleep(1200);await shot('title-after');});
// crew joins, then refitted and stock pilots fly the same course
for(const p of [w,stock,me]) await step('join-'+p.name,async()=>{await p.join({sound:false,music:false});await p.skipFlyIn();});
await step('fly',async()=>{await sleep(1500);await shot('fly-me');await shot('fly-stock',stock.page);
 for(const p of [me,stock]) await p.page.evaluate(()=>{window.__tr=[];const f=()=>{const s=window.gameController?.getCurrPlayer?.()?.ship;if(s)window.__tr.push([Math.round(performance.now()),+s.position.x.toFixed(1),+s.position.y.toFixed(1),+s.velocity.x.toFixed(3),+s.velocity.y.toFixed(3),+s.angle.toFixed(3),s.lasers?.length??0,s.health,s.maxHealth]);requestAnimationFrame(f)};f();});
 for(const p of [me,stock]){ const go=async a=>{const s=await p.state(0);await p.steerToward(s,{x:s.ship.x+Math.cos(a)*300,y:s.ship.y+Math.sin(a)*300});};
  const mark=async k=>say(`${p.name}-${k}`,await p.page.evaluate(()=>Math.round(performance.now())));
  await p.brake(true);await sleep(1500);await go(0);await sleep(700);await mark('go');await p.brake(false);await sleep(3500);if(p===me)await shot('fly-cruise');
  for(const a of [Math.PI,0,Math.PI]){await mark('flip');await go(a);await sleep(1200);} if(p===me)await shot('fly-turned');
  await mark('fire'); if(!touch){await p.page.mouse.down();await sleep(2500);if(p===me){await shot('fly-fire');}await p.page.mouse.up();}else{for(let i=0;i<8;i++){const s=await p.state(0);await p.fire(s);await sleep(120);if(i==4&&p===me)await shot('fly-fire');}}
  await p.releaseAll().catch(()=>{});
  const tr=await p.page.evaluate(()=>window.__tr);fs.writeFileSync(`${out}/trace-${p.name}.json`,JSON.stringify(tr)); }
 await shot('fly-end'); say('players',(await me.state(0)).players);
 say('flightbuttons',await page.evaluate(()=>[...document.querySelectorAll('button,a')].filter(e=>e.offsetParent).map(e=>(e.ariaLabel||e.textContent).trim().slice(0,60))));
 if(!touch){await page.keyboard.press('e');await sleep(1200);await shot('fly-scan');}
});
await step('menu',async()=>{const m=page.locator('button[aria-label*="enu"],button[aria-label*="angar"]').first();if(await m.count()){await (touch?m.tap():m.click());await sleep(1200);await shot('menu');say('menubuttons',await page.evaluate(()=>[...document.querySelectorAll('button,a')].filter(e=>e.offsetParent).map(e=>(e.ariaLabel||e.textContent).trim().slice(0,60))));
 const h=page.locator('button:visible,a:visible',{hasText:/hangar|refit/i}).first();if(await h.count()){await (touch?h.tap():h.click());await sleep(2500);await shot('inflight-hangar');}}});
say('errors',[me.errors,stock.errors,w.errors]);
await me.context.close();await browser.close();
