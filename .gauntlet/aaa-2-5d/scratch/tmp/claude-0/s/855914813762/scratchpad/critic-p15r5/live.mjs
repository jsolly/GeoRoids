import {createRequire} from 'node:module';
import {loadPlaywright} from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import {useStack} from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
import {writeFileSync} from 'node:fs';
const O='/tmp/claude-0/s/855914813762/scratchpad/critic-p15r5/';
await useStack(4490);
const {chromium}=loadPlaywright();
const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
const U='http://127.0.0.1:4490/';
const log=[];const L=(...a)=>{log.push(a.map(x=>typeof x==='string'?x:JSON.stringify(x)).join(' '));console.log(log.at(-1));};
const mk=async(o,n)=>{const c=await b.newContext(o);const p=await c.newPage();p.setDefaultTimeout(90000);p.on('pageerror',e=>L(n,'ERR',e.message));p.on('console',m=>{if(m.type()==='error')L(n,'con',m.text().slice(0,200))});return p;};
const info=p=>p.evaluate(()=>({w:innerWidth,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,h:innerHeight,els:[...document.querySelectorAll('button,input,a,label')].filter(e=>e.offsetParent!==null).map(e=>{const r=e.getBoundingClientRect();return [e.tagName,e.id,(e.getAttribute('aria-label')||e.innerText||e.placeholder||'').replace(/\n/g,'|').slice(0,40),Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height),e.getAttribute('aria-pressed')||e.getAttribute('aria-checked')||e.checked]})}));
try{
const d=await mk({viewport:{width:1440,height:900}},'desk');
let t=Date.now();await d.goto(U);await d.screenshot({path:O+'d-00-first.png'});L('first shot ms',Date.now()-t);
await d.waitForSelector('#start-game');await d.waitForTimeout(4000);await d.screenshot({path:O+'d-01-title.png'});
L('desk',await info(d));
await d.click('#ship-hauler',{force:true});await d.waitForTimeout(300);await d.screenshot({path:O+'d-02-swap.png'});await d.waitForTimeout(3000);await d.screenshot({path:O+'d-03-hauler.png'});
await d.mouse.move(950,560);await d.mouse.down();await d.mouse.move(1200,560,{steps:6});await d.waitForTimeout(500);await d.screenshot({path:O+'d-04-drag.png'});await d.mouse.up();await d.waitForTimeout(2500);await d.screenshot({path:O+'d-05-afterdrag.png'});
await d.keyboard.press('Tab');await d.waitForTimeout(300);await d.screenshot({path:O+'d-06-focus.png'});
for (const s of ['sound','music','motion']){const e=await d.$('#preference-'+s);L('pref',s,!!e);if(e){await e.click({force:true}).catch(x=>L(x.message.slice(0,100)));}}
await d.waitForTimeout(1200);await d.screenshot({path:O+'d-07-settings.png'});
const p=await mk({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3},'phone');
await p.goto(U);await p.waitForSelector('#start-game');await p.waitForTimeout(5000);await p.screenshot({path:O+'p-01-title.png'});L('phone',await info(p));
await p.evaluate(()=>0);
await p.tap('#ship-hauler',{force:true});await p.waitForTimeout(3500);await p.screenshot({path:O+'p-02-hauler.png'});
await p.touchscreen.tap(355,32);await p.waitForTimeout(1500);await p.screenshot({path:O+'p-03-settings.png'});L('phoneset',await info(p));
await p.touchscreen.tap(355,32);await p.waitForTimeout(1000);
const w=await mk({viewport:{width:900,height:560}},'wing');await w.goto(U);await w.waitForSelector('#start-game');
for (const [q,n] of [[d,'Vega'],[p,'Orion'],[w,'Lyra']]){const i=await q.$('input[type=text],input:not([type])');if(i)await i.fill(n);}
await w.click('#start-game',{force:true});await w.waitForTimeout(6000);
for(const s of ['sound','music','motion']){const e=await d.$('#preference-'+s);if(e)await e.click({force:true});}
await d.click('#start-game',{force:true});t=Date.now();
for(let i=0;i<14;i++){await d.screenshot({path:O+`d-1${String(i).padStart(2,'0')}-launch.jpg`,type:'jpeg'});L('launch shot',i,Date.now()-t);}
await p.tap('#start-game',{force:true});t=Date.now();
for(let i=0;i<10;i++){await p.screenshot({path:O+`p-1${String(i).padStart(2,'0')}-launch.jpg`,type:'jpeg'});L('plaunch',i,Date.now()-t);}
await d.waitForTimeout(3000);await d.screenshot({path:O+'d-20-play.png'});await p.screenshot({path:O+'p-20-play.png'});await w.screenshot({path:O+'w-20-play.png'});
}catch(e){L('FAIL',e.stack)}
writeFileSync(O+'live.log',log.join('\n'));await b.close();process.exit(0);
