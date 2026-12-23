import {loadPlaywright} from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import {useStack} from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const O='/tmp/claude-0/s/855914813762/scratchpad/critic-p15r5-b/';
await useStack(4490);
const {chromium}=loadPlaywright();
const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
const U='http://127.0.0.1:4490/';const T0=Date.now();
const L=(...a)=>console.log(((Date.now()-T0)/1000).toFixed(1),...a.map(x=>typeof x==='string'?x:JSON.stringify(x)));
const mk=async(o,n)=>{const c=await b.newContext(o);const p=await c.newPage();p.setDefaultTimeout(60000);p.on('pageerror',e=>L(n,'ERR',e.message));p.on('console',m=>{if(m.type()==='error')L(n,'con',m.text().slice(0,200))});await p.goto(U);await p.waitForSelector('#start-game');return p;};
const shot=(p,f,o={})=>p.screenshot({path:O+f,...o}).then(()=>L('shot',f)).catch(e=>L('shotfail',f,e.message.slice(0,80)));
const step=async(n,f)=>{try{await f()}catch(e){L('FAIL',n,e.message.slice(0,300))}};
const phase=process.argv[2];
if(phase==='title'){
 const d=await mk({viewport:{width:1440,height:900}},'desk');await d.waitForTimeout(3000);await shot(d,'d-title.png');
 await step('hover',async()=>{await d.hover('#start-game',{force:true});await d.waitForTimeout(500);await shot(d,'d-hover.png')});
 await step('hauler',async()=>{await d.mouse.click(300,370);L('hauler',await d.getAttribute('#ship-hauler','aria-pressed'),await d.getAttribute('#ship-hauler','aria-checked'));await d.waitForTimeout(3000);await shot(d,'d-hauler.png')});
 await step('drag',async()=>{await d.mouse.move(950,560);await d.mouse.down();await d.mouse.move(1250,560,{steps:5});await d.mouse.up();await d.waitForTimeout(400);await shot(d,'d-drag.png')});
 await step('prefs',async()=>{for(const s of ['sound','music','motion'])await d.click('#preference-'+s,{force:true});await d.waitForTimeout(800);await shot(d,'d-prefs.png')});
 await d.context().close();
 const p=await mk({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3},'phone');await p.waitForTimeout(3000);await shot(p,'p-title.png');
 await step('pset',async()=>{await p.tap('#open-settings',{force:true});await p.waitForTimeout(1200);await shot(p,'p-settings.png');await p.tap('#open-settings',{force:true})});
 await step('phauler',async()=>{await p.touchscreen.tap(270,480);await p.waitForTimeout(3000);await shot(p,'p-hauler.png')});
 await p.context().close();
 for(const [w,h,n] of [[360,640,'small'],[844,390,'land']]){const q=await mk({viewport:{width:w,height:h},isMobile:true,hasTouch:true,deviceScaleFactor:2},n);await q.waitForTimeout(2500);await shot(q,`p-${n}.png`);await q.context().close();}
}else{
 const d=await mk({viewport:{width:1440,height:900}},'desk');
 const p=await mk({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3},'phone');
 const w=await mk({viewport:{width:640,height:400}},'wing');
 for(const [q,n] of [[d,'Vega'],[p,'Orion'],[w,'Lyra']])await step('name',()=>q.fill('#playerNameInput',n));
 await step('wing',async()=>{await w.click('#start-game',{force:true});L('wing in')});
 await step('phone',async()=>{await p.tap('#start-game',{force:true});L('phone in')});
 await step('desk',async()=>{await d.bringToFront();await d.click('#start-game',{force:true});L('desk in');for(let i=0;i<8;i++)await shot(d,`l-d${i}.jpg`,{type:'jpeg'})});
 await d.waitForTimeout(5000);await shot(d,'play-d.png');
 await step('fly',async()=>{await d.keyboard.down('ArrowUp');await d.waitForTimeout(2500);await d.keyboard.press('Space');await shot(d,'play-d2.png');await d.keyboard.up('ArrowUp')});
 await shot(p,'play-p.png');await shot(w,'play-w.png');
}
await b.close();process.exit(0);
