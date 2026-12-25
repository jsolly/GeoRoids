const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const {Session}=await import(H+'session.mjs'); const {actions}=await import(H+'actions.mjs');
const {scenarios,layoutFor,STAGE_ORIGIN}=await import(H+'scenarios.mjs'); const {PROFILES}=await import(H+'browser.mjs');
const {restartServer}=await import(H+'stack.mjs');
const profile=process.argv[2]; const modes=process.argv.slice(3);
const out=new URL('./live-'+profile,import.meta.url).pathname;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const log=(...a)=>console.log(new Date().toISOString().slice(14,19),...a);
async function run(mode){
 const free=mode==='free'; const sc=free?{observerKit:'scout'}:scenarios[mode];
 const stack=await restartServer(4480); const origin=`http://127.0.0.1:${stack.serverPort}`;
 await fetch(origin+'/harness/scene',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({worker:free,spiders:free,...(sc.hazard?{hazard:sc.hazard}:{})})});
 const s=new Session({baseUrl:'http://127.0.0.1:4480/',observerUrl:'http://127.0.0.1:4480/?performance=1&renderDpr=2',observerProfile:profile,observerKit:sc.observerKit??'scout',wingmanKits:sc.wingmanKits??['hauler','scout'],pilots:3,outDir:out,prefix:mode+'--',sound:true});
 let beat;
 try{
  await s.open(); await s.joinAll({startWingmen:!sc.stage}); log(mode,'joined');
  const ctx={session:s,memo:{},log,capture:f=>s.capture(f),mark:m=>s.mark(m),observer:s.observer};
  const o=s.observer;
  if(sc.stage){ctx.stage=await s.stage(sc.stage(layoutFor(PROFILES[profile],STAGE_ORIGIN)),origin); s.startWingmen();}
  if(!free){
   let n=0,busy=false; beat=setInterval(async()=>{if(busy)return;busy=true;try{await s.capture('t'+String(n++).padStart(2,'0'))}catch{}busy=false},900);
   for(const step of sc.steps){log(step.action);try{const r=await actions[step.action](ctx,step);if(r?.reason)log(r.reason)}catch(e){log('ERR',e.message)}}
   clearInterval(beat); await sleep(500);
  } else {
   const ui=async t=>log(t,JSON.stringify(await o.page.evaluate(()=>[...document.querySelectorAll('button,[role=button]')].filter(e=>e.offsetParent||e.getClientRects().length).map(e=>{const b=e.getBoundingClientRect();return [(e.innerText||e.ariaLabel||'').replace(/\n/g,'|'),Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]}))));
   await s.capture('01-spawn'); await ui('BTN'); log('TXT',JSON.stringify(await o.page.evaluate(()=>document.body.innerText)).slice(0,1500));
   s.setWingmen({mode:'follow',fire:true});
   for(let i=0;i<14;i++){const st=await o.state(1500);const r=st?.rocks?.[0];
    if(r){ if(r.distance>220){await o.flyTo(q=>q.rocks.find(k=>k.id===r.id)??null,{arrive:170,timeoutMs:6000,brakeOnArrive:false}).catch(e=>log(e.message));} const q=await o.state(1500); const rr=q?.rocks?.find(k=>k.id===r.id); if(rr){await o.steerToward(q,rr);await o.fire(q,rr);} }
    if(i%2)await s.capture('02-mine-'+String(i).padStart(2,'0')); await sleep(300);}
   await o.releaseAll(); await o.tool(); await sleep(500); await s.capture('03-scan-a'); await sleep(1200); await s.capture('03-scan-b'); await sleep(2500); await s.capture('03-scan-c');
   await o.toggleContourLock(); await sleep(1200); await s.capture('04-lock'); await ui('BTN-lock');
   await o.brake(true); await sleep(900); await s.capture('05-brake');
   s.setWingmen({mode:'follow',fire:false,spread:[12,12]}); await o.brake(false); await sleep(7000); await s.capture('06-partners-away');
   s.setWingmen({mode:'follow',spread:[1,1]});
   const st=await o.state(1500); const c=st?.rocks?.[0];
   if(c){await o.flyTo(q=>q.rocks.find(k=>k.id===c.id)??null,{arrive:5,timeoutMs:7000,brakeOnArrive:false}).catch(e=>log(e.message));} await s.capture('07-rammed'); await sleep(1200); await s.capture('07-rammed-b');
   await o.releaseAll(); const vp=o.page.viewportSize();
   if(o.touch) await o.page.touchscreen.tap(vp.width-68,vp.height-88); else await o.page.mouse.click(vp.width-115,vp.height-125);
   await sleep(1800); await s.capture('08-radar-tap'); await ui('BTN-map'); await o.page.keyboard.press('Escape'); await sleep(900); await s.capture('09-after');
   if(profile==='phone'){ for(const [w,h] of [[844,390],[360,640],[430,932]]){await o.page.setViewportSize({width:w,height:h}); await sleep(1800); await s.capture(`10-size-${w}x${h}`); await ui('BTN'+w);} }
   else for(const [w,h] of [[1024,640],[2560,1440]]){await o.page.setViewportSize({width:w,height:h}); await sleep(1800); await s.capture(`10-size-${w}x${h}`);}
  }
 }catch(e){log('FAIL',mode,e.stack)}finally{clearInterval(beat);s.stopWingmen=true;await Promise.race([s.browser?.close(),sleep(8000)]).catch(()=>{});}
}
for(const m of modes) await run(m);
process.exit(0);
