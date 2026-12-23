const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const {launchBrowser}=await import(H+'browser.mjs'); const {useStack}=await import(H+'stack.mjs');
await useStack(4490);
const O='/tmp/claude-0/s/855914813762/scratchpad/critic-p15r4/live/';
const r=await launchBrowser({}); const b=r.browser??r;
const D={viewport:{width:1440,height:900}}, P={viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3};
const T0=Date.now(); const log=(...a)=>console.log(((Date.now()-T0)/1000).toFixed(1),...a);
const mk=async(n,o)=>{const c=await b.newContext(o);const p=await c.newPage();p.on('pageerror',e=>log(n,'PAGEERR',e.message));p.on('console',m=>m.type()==='error'&&log(n,'ERR',m.text().slice(0,200)));p.n=n;p.k=0;return p};
const shot=async(p,t)=>{try{await p.screenshot({path:`${O}${p.n}-${String(p.k++).padStart(2,'0')}-${t}.jpg`,type:'jpeg',quality:88,scale:p.n.startsWith('phone')?'device':'css',timeout:60000});log(p.n,t)}catch(e){log(p.n,t,'FAIL',e.message.slice(0,150))}};
const tryit=async(l,f)=>{try{await f();log('ok',l)}catch(e){log('FAIL',l,e.message.slice(0,300))}};
const inv=p=>p.evaluate(()=>[...document.querySelectorAll('button,a,input,[role=radio],[role=switch],label')].map(e=>{const r=e.getBoundingClientRect();return r.width?`${e.tagName}#${e.id} "${(e.getAttribute('aria-label')||e.innerText||e.placeholder||'').replace(/\s+/g,' ').slice(0,50)}" ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} ${getComputedStyle(e).fontSize} chk=${e.getAttribute('aria-checked')??e.getAttribute('aria-pressed')??e.checked} cur=${getComputedStyle(e).cursor}`:null}).filter(Boolean).join('\n'));
const S=process.argv[2];
if(S==='1'||S==='2')for(const [n,o] of (S==='1'?[['desktop',D]]:[['phone',P]])){
 const p=await mk(n,o); const click=s=>n==='phone'?p.tap(s,{timeout:40000}):p.click(s,{timeout:40000});
 await p.goto('http://127.0.0.1:4490/',{waitUntil:'domcontentloaded'});await shot(p,'first');await p.waitForTimeout(4000);await shot(p,'title');
 console.log(await inv(p));
 log('overflow',await p.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight,innerWidth,innerHeight].join()));
 const small=await p.evaluate(()=>{const o=[];const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(w.nextNode()){const e=w.currentNode.parentElement,t=w.currentNode.textContent.trim();if(!t||!e.offsetParent)continue;const s=getComputedStyle(e);if(parseFloat(s.fontSize)<13)o.push(`${t.slice(0,40)}|${s.fontSize}|${s.color}`)}return o});log('small text',small.join(' ; '));
 for(const h of ['hauler','scout']){await tryit('ship '+h,()=>click('#ship-'+h));for(const d of [150,350,600,1800]){await p.waitForTimeout(d);await shot(p,`${h}-${d}`)}}
 if(n==='phone'){ // settings behind a button
  await tryit('settings',async()=>{const s=p.locator('button').filter({hasNotText:/enter|hangar|copy|scout|hauler/i}).first();log(await s.evaluate(e=>e.outerHTML.slice(0,250)));await s.tap({timeout:20000})});await p.waitForTimeout(1200);await shot(p,'settings');console.log(await inv(p));}
 for(const q of ['sound','music','motion']){await tryit('pref '+q,async()=>{const l=p.locator(`#preference-${q}`);await (n==='phone'?l.tap({timeout:15000}):l.click({timeout:15000}));});await p.waitForTimeout(300)}
 await shot(p,'prefs-off');
 for(const q of ['sound','music','motion'])await tryit('pref back '+q,async()=>{const l=p.locator(`#preference-${q}`);await (n==='phone'?l.tap({timeout:15000}):l.click({timeout:15000}))});
 await p.keyboard.press('Escape');await p.waitForTimeout(600);await shot(p,'after-settings');
 if(n==='desktop'){await p.mouse.move(850,500);await p.mouse.down();await p.mouse.move(1150,500,{steps:8});await shot(p,'drag');await p.mouse.up();await p.hover('#ship-hauler');await p.waitForTimeout(400);await shot(p,'hover-card');await p.hover('#start-game');await p.waitForTimeout(400);await shot(p,'hover-cta');await p.focus('#ship-scout');await p.keyboard.press('ArrowRight');await p.waitForTimeout(1500);await shot(p,'kbd')}
 globalThis[n]=p;
}
if(S==='3'){const desktop=await mk('desktopfly',D),phone=await mk('phonefly',P);for(const p of [desktop,phone]){await p.goto('http://127.0.0.1:4490/');await p.waitForTimeout(3000)}
const w=await mk('wing',{viewport:{width:900,height:600}});await w.goto('http://127.0.0.1:4490/');await w.waitForTimeout(2500);
await tryit('wing enter',()=>w.click('#start-game',{timeout:40000}));
await tryit('phone enter',()=>phone.tap('#start-game',{timeout:40000}));for(let i=0;i<9;i++){await shot(phone,'fly'+i);await phone.waitForTimeout(150)}
await tryit('desk enter',()=>desktop.click('#start-game',{timeout:40000}));for(let i=0;i<9;i++){await shot(desktop,'fly'+i);await desktop.waitForTimeout(150)}
await desktop.waitForTimeout(5000);await shot(desktop,'play');await shot(phone,'play');
log(await desktop.evaluate(()=>Object.keys(window.gameController||{}).length));
}
if(S==='4'){// reduced motion
const rm=await mk('reduced',{...D,reducedMotion:'reduce'});await rm.goto('http://127.0.0.1:4490/');await rm.waitForTimeout(2500);await shot(rm,'title');await tryit('rm hauler',()=>rm.click('#ship-hauler',{timeout:30000}));for(let i=0;i<4;i++)await shot(rm,'swap'+i);await tryit('rm enter',()=>rm.click('#start-game',{timeout:30000}));for(let i=0;i<6;i++)await shot(rm,'fly'+i);
for(const [n,v] of [['small',{width:360,height:640}],['land',{width:844,height:390}],['lap',{width:1280,height:720}],['wide',{width:2560,height:1080}]]){const p=await mk(n,{viewport:v,...(n==='small'||n==='land'?{isMobile:true,hasTouch:true,deviceScaleFactor:2}:{})});await p.goto('http://127.0.0.1:4490/');await p.waitForTimeout(3000);await shot(p,'title');await p.context().close()}
}
await b.close();
