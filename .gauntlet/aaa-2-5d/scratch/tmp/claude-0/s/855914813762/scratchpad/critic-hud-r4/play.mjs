// Manual hand-play: 3 pilots in Chromium, desktop then phone, real input only.
process.env.PLAYWRIGHT_BROWSERS_PATH="/opt/pw-browsers";
const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const {launchBrowser,openPage,PROFILES}=await import(H+'browser.mjs');
const {Pilot}=await import(H+'pilot.mjs');
const OUT='/tmp/claude-0/s/855914813762/scratchpad/critic-hud-r4/play/';
import fs from 'node:fs'; fs.mkdirSync(OUT,{recursive:true});
const which=process.argv[2]; const url='http://127.0.0.1:4480/';
const r=await launchBrowser(); const b=r.browser??r;
const mk=async(prof,name,kit)=>{const c=await b.newContext(prof.context);const p=await c.newPage();await p.goto(url);
 await p.waitForSelector('#start-game');await p.fill('#playerNameInput',name).catch(()=>{});await p.click('#ship-'+kit).catch(()=>{});await p.click('#start-game');return p;};
const small={context:{viewport:{width:900,height:600},deviceScaleFactor:0.5}};
const w1=await mk(small,'Orion','hauler'); const w2=await mk(small,'Lyra','scout');
const p=await mk(PROFILES[which],'Vega','scout');
const shot=async n=>{await p.screenshot({path:OUT+which+'-'+n+'.png'}).catch(e=>console.log(n,e.message.slice(0,100)));};
await p.waitForTimeout(9000); await shot('01-spawn');
const tgt=await p.evaluate(()=>[...document.querySelectorAll('button,[role=button],a')].filter(e=>e.offsetParent&&getComputedStyle(e).visibility!='hidden').map(e=>{const r=e.getBoundingClientRect();return [e.getAttribute('aria-label')||e.textContent.trim().slice(0,40),e.id||e.className?.toString().slice(0,40),Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]}));
console.log(JSON.stringify(tgt));
if(which==='desktop'){
 await p.mouse.move(1000,300);await p.waitForTimeout(1500);await p.keyboard.down('Space');await p.waitForTimeout(3000);await p.keyboard.up('Space');await shot('02-fly');
 await p.keyboard.press('e');await p.waitForTimeout(600);await shot('03-scan');await p.waitForTimeout(1500);await shot('03b-scan');
 await p.keyboard.press('s');await p.waitForTimeout(400);await shot('04-brake');
 await p.keyboard.press('m');await p.waitForTimeout(1200);await shot('05-m');await p.keyboard.press('Escape');await p.waitForTimeout(400);
 await p.mouse.click(1312,772);await p.waitForTimeout(1500);await shot('06-radarclick');await p.keyboard.press('Escape');
 await p.keyboard.press('h');await p.waitForTimeout(1800);await shot('07-hangar');await p.keyboard.press('Escape');
 await p.setViewportSize({width:1920,height:1080});await p.waitForTimeout(1500);await shot('08-1080');
 await p.setViewportSize({width:1024,height:640});await p.waitForTimeout(1500);await shot('09-small');
}else{
 const cdp=null; await p.touchscreen.tap(300,250);await p.waitForTimeout(1500);await shot('02-tapsteer');
 await p.touchscreen.tap(215,798);await p.waitForTimeout(700);await shot('03-scan');await p.waitForTimeout(1500);await shot('03b-scan');
 await p.touchscreen.tap(133,798);await p.waitForTimeout(700);await shot('04-lock');
 await p.touchscreen.tap(52,798);await p.waitForTimeout(700);await shot('05-brake');
 await p.touchscreen.tap(322,760);await p.waitForTimeout(1800);await shot('06-radartap');
 await p.evaluate(()=>document.querySelector('[role="dialog"] [aria-label^="Close"]')?.click());await p.waitForTimeout(800);
 await p.touchscreen.tap(52,733);await p.waitForTimeout(1800);await shot('07-hangar');
 await p.evaluate(()=>document.querySelector('[role="dialog"] [aria-label^="Close"]')?.click());await p.waitForTimeout(600);
 await p.setViewportSize({width:844,height:390});await p.waitForTimeout(1500);await shot('08-landscape');
 await p.setViewportSize({width:360,height:640});await p.waitForTimeout(1500);await shot('09-small');
}
await b.close();
