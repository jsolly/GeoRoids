const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const {Session}=await import(H+'session.mjs'); const {actions}=await import(H+'actions.mjs');
const {scenarios,layoutFor,STAGE_ORIGIN}=await import(H+'scenarios.mjs'); const {PROFILES}=await import(H+'browser.mjs');
const {restartServer}=await import(H+'stack.mjs');
const [,, profile, mode]=process.argv; const out='/tmp/claude-0/s/855914813762/scratchpad/critic-hud/live-'+profile;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const log=(...a)=>console.log(new Date().toISOString().slice(14,19),...a);
const sc=mode==='free'?{observerKit:'scout'}:scenarios[mode];
const stack=await restartServer(4480); const origin=`http://127.0.0.1:${stack.serverPort}`;
await fetch(origin+'/harness/scene',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({worker:mode==='free',spiders:mode==='free',...(sc.hazard?{hazard:sc.hazard}:{})})});
const s=new Session({baseUrl:'http://127.0.0.1:4480/',observerUrl:'http://127.0.0.1:4480/?performance=1&renderDpr=2',observerProfile:profile,observerKit:sc.observerKit,wingmanKits:sc.wingmanKits??['hauler','scout'],pilots:3,outDir:null,prefix:mode+'--',sound:true});
try{
 await s.open(); s.options.outDir=out; await s.joinAll({startWingmen:!sc.stage});
 log('joined');
 const ctx={session:s,memo:{},log,capture:f=>s.capture(f),mark:m=>s.mark(m),observer:s.observer};
 if(sc.stage){ctx.stage=await s.stage(sc.stage(layoutFor(PROFILES[profile],STAGE_ORIGIN)),origin); s.startWingmen();}
 if(mode!=='free'){ for(const step of sc.steps){ log(step.action); try{await actions[step.action](ctx,step);}catch(e){log('ERR',e.message)} } }
 else { const o=s.observer;
  await s.capture('01-spawn'); const txt=await o.page.evaluate(()=>document.body.innerText); log('DOM:',JSON.stringify(txt).slice(0,1500));
  for(let i=0;i<8;i++){const st=await o.state(); const r=st?.asteroids?.[0]??st?.rocks?.[0]; if(r){await o.fire(st,r);} await sleep(300); if(i%3===1) await s.capture('02-mine-'+i);}
  await o.tool(); await sleep(1500); await s.capture('03-scan'); await sleep(2000); await s.capture('03-scan-late');
  await o.toggleContourLock(); await sleep(1200); await s.capture('04-lock');
  await o.brake(true); await sleep(800); await s.capture('05-brake'); await o.brake(false); await o.releaseAll();
  const vp=o.page.viewportSize();
  if(o.touch) await o.page.touchscreen.tap(vp.width-68, vp.height-88); else await o.page.mouse.click(vp.width-115, vp.height-115);
  await sleep(1800); await s.capture('06-radar-tap'); await o.page.keyboard.press('Escape'); await sleep(800); await s.capture('07-after');
  const ui=await o.page.evaluate(()=>[...document.querySelectorAll('button,[role=button]')].filter(e=>e.offsetParent).map(e=>{const b=e.getBoundingClientRect();return [e.innerText||e.ariaLabel,Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})); log('BTN',JSON.stringify(ui));
 }
}catch(e){log('FAIL',e.stack)}finally{s.stopWingmen=true; await Promise.race([s.browser?.close(),sleep(8000)]); process.exit(0)}
