const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const {Session}=await import(H+'/session.mjs'); const {sleep}=await import(H+'/util.mjs');
const prof=process.argv[2]; const out='/tmp/claude-0/s/855914813762/scratchpad/crit-hud5/play';
const t0=Date.now(); const L=(...a)=>console.log(((Date.now()-t0)/1000).toFixed(0)+'s',...a);
const s=new Session({baseUrl:'http://127.0.0.1:4480/',observerProfile:prof,observerKit:'hauler',pilots:3,wingmanKits:['hauler','scout'],outDir:null,sound:true,observerName:'Rhea'});
s.stopWingmen=false;
const snap=async n=>{await s.observer.page.screenshot({path:`${out}/${prof}-${n}.png`,timeout:60000}).catch(e=>L('snap fail',n,e.message.slice(0,80)));L('snap',n)};
const ph=prof==='phone';
// along long axis: phone up (north,-y), desktop east
const at=(a,c=0,o={x:0,y:0})=>ph?{x:o.x+c,y:o.y-a}:{x:o.x+a,y:o.y+c};
try{
 await s.open(); L('open');
 s.wingmen.forEach((w,i)=>w.name=['Orion','Lyra'][i]);
 await s.joinAll({startWingmen:false}); L('joined');
 const o=s.observer;
 await snap('01-spawn');
 // unstaged cruise & mine in the natural field
 await o.brake(false);
 for(let i=0;i<4;i++){const st=await o.state(); const r=st.rocks.sort((a,b)=>Math.hypot(a.x-st.ship.x,a.y-st.ship.y)-Math.hypot(b.x-st.ship.x,b.y-st.ship.y)).find(r=>r.r>20); if(r){await o.steerToward(st,r); await o.fire(st,r);} await sleep(700);}
 await snap('02-cruise-mine');
 for(let i=0;i<5;i++){const st=await o.state(); const r=st.rocks.sort((a,b)=>Math.hypot(a.x-st.ship.x,a.y-st.ship.y)-Math.hypot(b.x-st.ship.x,b.y-st.ship.y)).find(r=>r.r>20); if(r) await o.fire(st,r); await sleep(500);}
 await snap('03-mine2');
 const org='http://127.0.0.1:4481'; const lane=ph?95:140;
 try{
 await s.stage({observer:at(-560),wingmen:[at(-560,lane+10),at(-560,-lane-10)],rocks:[{name:'cargo',material:'rubble',size:34,look:1,at:at(-560-110)},{name:'m',material:'metal',size:30,at:at(-330,70)}]},org);
 L('staged');}catch(e){L('stage',e.message.slice(0,300))}
 await sleep(1200); await snap('04-staged-braked');
 const cargo=s.placed&&Object.values(s.placed.rocks)[0];
 if(cargo){const st=await o.state(); await o.steerToward(st,cargo); await sleep(900); await o.tool(); await sleep(900); await snap('05-tow-attach');
  await o.brake(false); let st2=await o.state(); const goal=at(900);
  for(let i=0;i<40;i++){st2=await o.state(); await o.steerToward(st2,goal); if(i===6)await snap('06-towing'); const d=Math.hypot(st2.ship.x,st2.ship.y); const cr=st2.rocks.find(r=>r.id===cargo.id); if(!cr){L('cargo gone',i);await snap('07-delivered');await sleep(500);await snap('08-delivered2');break;} await sleep(350);}
 }
 // ram
 try{ await s.stage({observer:{x:1800,y:-500},wingmen:[at(0,lane+60,{x:1800,y:-500}),at(-900,-lane,{x:1800,y:-500})],rocks:[{name:'wall',material:'rubble',size:40,at:at(330,0,{x:1800,y:-500})}],joinProtection:false},org); L('staged2');
 const w=Object.values(s.placed.rocks)[0]; let st=await o.state(); await snap('09-pre-ram'); await o.brake(false);
 for(let i=0;i<14;i++){st=await o.state(); await o.steerToward(st,w); if(i===3||i===5||i===7||i===9)await snap('10-ram-'+i); await sleep(150);} 
 }catch(e){L('stage2',e.message.slice(0,300))}
 // map + layout boxes
 const boxes=await o.page.evaluate(()=>[...document.querySelectorAll('button,[role=button],a')].filter(e=>e.offsetParent!==null||getComputedStyle(e).position==='fixed').map(e=>{const r=e.getBoundingClientRect();return [e.id||e.className?.toString().slice(0,30),e.getAttribute('aria-label')||e.textContent.trim().slice(0,30),r.x|0,r.y|0,r.width|0,r.height|0]}).filter(b=>b[4]>0));
 console.log(JSON.stringify(boxes)); console.log(await o.page.evaluate(()=>document.body.innerText.slice(0,1500)));
 await o.liftAllFingers();
 const v=o.page.viewportSize(); const rad=ph?{x:v.width-65,y:v.height-85}:{x:v.width-115,y:v.height-125};
 if(ph) await o.tapAt('map',rad); else {await o.page.keyboard.press('KeyM');}
 await sleep(1800); await snap('11-map');
 L('errors',JSON.stringify(o.errors.slice(0,5)));
}catch(e){L('ERR',e.message.slice(0,500)); await snap('99-err')}
s.stopWingmen=true; await s.browser?.close().catch(()=>{}); process.exit(0);
