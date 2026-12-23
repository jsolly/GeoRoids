const H='/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/';
const {Session}=await import(H+'session.mjs'); const {restartServer}=await import(H+'stack.mjs');
const {muxClip,analyzeAudio,cuesForClip}=await import(H+'media.mjs');
import {writeFileSync} from 'node:fs'; 
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const prof=process.argv[2], out=process.argv[3];
await restartServer(4450);
const s=new Session({baseUrl:'http://127.0.0.1:4450/',observerUrl:'http://127.0.0.1:4450/?performance=1&renderDpr=2',observerProfile:prof,observerKit:'scout',pilots:3,outDir:out,prefix:prof+'-',sound:true,imageFormat:'jpeg'});
await s.open(); await s.joinAll({}); s.setWingmen({mode:'follow',fire:false});
const o=s.observer; const t0=Date.now(); s.mark('clip-start'); const logl=[];
async function leg(ang,ms,name,every=2500){ const end=Date.now()+ms; let last=Date.now(),i=0; const st=await o.state(); const tgt={x:st.ship.x+Math.cos(ang)*6000,y:st.ship.y+Math.sin(ang)*6000};
 await o.brake(false);
 while(Date.now()<end){const q=await o.state(); await o.steerToward(q,tgt); logl.push([Date.now()-t0,Math.round(q.ship.x),Math.round(q.ship.y),+Math.hypot(q.ship.vx,q.ship.vy).toFixed(2),!!q.ship.contourLock,q.rocks.length]);
  if(Date.now()-last>every){last=Date.now(); await s.capture(name+(i++));} await sleep(90);} }
try{
await leg(-0.6,7000,'spawn'); 
await leg(0.3,14000,'cruise',3000);
await o.brake(true); await sleep(1500); await s.capture('slow'); await sleep(800); await s.capture('stopped'); await o.brake(false);
for(let k=0;k<4;k++){ await leg([1.2,2.2,3.4,4.6][k],3500,'pre'+k,9999);
 let locked=false; for(let a=0;a<12&&!locked;a++){await o.toggleContourLock(); const tt=Date.now(); await sleep(60); const q=await o.state(); if(q.ship.contourLock){locked=true;break;} await sleep(200);} 
 s.mark('lock'+k,{locked}); await s.capture('lock'+k+'-0'); await sleep(200); await s.capture('lock'+k+'-1'); await o.releaseSteer?.();
 for(let j=2;j<5;j++){await sleep(1500); const q=await o.state(); logl.push([Date.now()-t0,Math.round(q.ship.x),Math.round(q.ship.y),+Math.hypot(q.ship.vx,q.ship.vy).toFixed(2),!!q.ship.contourLock,q.rocks.length]); await s.capture('lock'+k+'-'+j);}
 const q=await o.state(); if(q.ship.contourLock) await o.toggleContourLock(); s.mark('rel'+k); }
}catch(e){console.log('ERR',e.stack)}
s.mark('clip-end'); const c=await s.close(); writeFileSync(out+'/log.json',JSON.stringify({logl,marks:s.marks,frames:s.frames,errors:c.errors,t0}));
const m=n=>s.marks.find(x=>x.name===n)?.epoch;
try{console.log(muxClip({video:c.video,videoStartEpoch:c.videoStartEpoch,audio:c.audio,startEpoch:t0,endEpoch:m('clip-end'),out:out+'/play.mp4',workDir:out+'/.work'}));
const au=analyzeAudio(out+'/play.mp4');delete au.envelope50ms;console.log(JSON.stringify(au));
writeFileSync(out+'/cues.json',JSON.stringify(cuesForClip(c.cues,{startEpoch:t0,durationS:(m('clip-end')-t0)/1000})));}catch(e){console.log(e)}
process.exit(0);
