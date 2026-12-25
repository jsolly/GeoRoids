const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const { launchBrowser, PROFILES } = await import(H+'browser.mjs');
const { Pilot } = await import(H+'pilot.mjs');
const fs = await import('node:fs');
const out='./out';fs.mkdirSync(out,{recursive:true});const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const { browser } = await launchBrowser({});
for (const prof of ['desktop','phone','landscape','reduced']){
 const P=prof==='reduced'?PROFILES.desktop:PROFILES[prof];
 const me=new Pilot({browser,profile:P,name:'Vega',kit:'scout',baseUrl:'http://127.0.0.1:4500/'});await me.open();const page=me.page;
 if(prof==='reduced')await page.emulateMedia({reducedMotion:'reduce'});
 await me.title();let n=0;const t0=Date.now();
 const shot=async k=>{const f=`${out}/${prof}-${String(n++).padStart(2,'0')}-${k}.jpg`;await page.screenshot({path:f,quality:85,type:'jpeg'});};
 const burst=async(k,c)=>{for(let i=0;i<c;i++){const t=Date.now()-t0;await shot(`${k}-${i}-t${t}`);}};
 const step=async(k,f)=>{try{await f();}catch(e){console.log('FAIL',prof,k,e.message.slice(0,300));await shot('fail-'+k);}};
 const st=()=>page.evaluate(()=>{const d=document.querySelector('[data-hangar]')?.dataset;return d&&{sel:d.selected,ex:d.exploded,lo:d.loadout,snaps:d.snaps}});
 await step('open',async()=>{await me.press('#open-hangar');await page.locator('[data-hangar]:not([data-backend=""])').waitFor({timeout:20000});await sleep(2500);await shot('hero');});
 await step('explode',async()=>{await me.press('[data-hangar-action="explode"]');await burst('explode',8);await sleep(900);await shot('exploded');});
 const b=await page.locator('.hangar-stage').first().boundingBox();
 // press straight on the modelled parts and on their labels
 await step('partpress',async()=>{for(const [i,f] of [[0,prof==='phone'?[.17,.5]:[.36,.52]],[1,prof==='phone'?[.93,.72]:[.86,.77]]]){const pt={x:b.x+b.width*f[0],y:b.y+b.height*f[1]};if(!me.touch){await page.mouse.move(pt.x,pt.y);await sleep(450);await shot('hover-'+i);await page.mouse.click(pt.x,pt.y);}else await me.tapAt('p',pt);await sleep(1400);await shot('part-'+i);console.log(prof,'part',i,JSON.stringify(await st()));await me.press('[data-hangar-action="assemble"]');await sleep(1500);await me.press('[data-hangar-action="explode"]');await sleep(1800);}});
 // Fit straight away, with nothing previewed first
 await step('directfit',async()=>{await me.press('[data-hangar-slot="engine"] >> nth=0');await sleep(1400);await shot('engines');await me.press('[data-hangar-module="engine-torch"]');await burst('directfit',10);await sleep(900);await shot('directfit-after');console.log(prof,JSON.stringify(await st()));});
 // look at one, then fit another
 await step('otherfit',async()=>{await me.press('[data-hangar-slot="laser"] >> nth=0');await sleep(1400);await me.press('[data-hangar-card="laser-stitcher"]');await sleep(1200);await shot('stitcher-up');await me.press('[data-hangar-module="laser-lance"]');await burst('otherfit',10);await sleep(1500);await shot('otherfit-after');console.log(prof,JSON.stringify(await st()));});
 await step('seat',async()=>{await me.press('[data-hangar-action="assemble"]');await burst('seat',12);await sleep(1200);await shot('seated');});
 await step('keys',async()=>{if(me.touch)return;await page.keyboard.press('Tab');for(let i=0;i<14;i++){console.log(prof,'focus',await page.evaluate(()=>(document.activeElement?.ariaLabel||document.activeElement?.innerText||document.activeElement?.tagName).replace(/\n/g,' ').slice(0,50)));await page.keyboard.press('Tab');}await shot('focus');await page.keyboard.press('Escape');await sleep(1200);await shot('escaped');});
 console.log(prof,'errors',JSON.stringify(me.errors));await me.context.close();
}
await browser.close();
