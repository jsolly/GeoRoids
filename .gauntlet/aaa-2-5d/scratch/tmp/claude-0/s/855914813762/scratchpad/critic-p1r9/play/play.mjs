import {writeFileSync,mkdirSync} from 'node:fs';
import {Session} from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import {restartServer} from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const O='/tmp/claude-0/s/855914813762/scratchpad/critic-p1r9/play/out/';
const T0=Date.now();const L=(...a)=>console.log(((Date.now()-T0)/1000).toFixed(1),...a.map(x=>typeof x==='string'?x:JSON.stringify(x)));
for(const prof of ['desktop','phone']){
  await restartServer(4450);
  const dir=O+prof;mkdirSync(dir,{recursive:true});
  const s=new Session({baseUrl:'http://127.0.0.1:4450/',observerProfile:prof,observerKit:'scout',pilots:3,outDir:dir,prefix:'',lightCrew:true});
  try{
  await s.open();await s.joinAll();const o=s.observer;const info=[];let lastLog=0;
  const cap=async n=>{const t=await o.state(900);info.push({n,x:t.ship.x|0,y:t.ship.y|0,v:+Math.hypot(t.ship.vx,t.ship.vy).toFixed(2),lock:t.ship.contourLock,rocks:t.rocks.length,near:t.rocks[0]?.distance|0});await s.capture(n)};
  L(prof,'joined');await sleep(1500);await cap('00-start');
  // tour over varied ground, a still every so often while moving
  const stops=[[900,-600],[2380,1000],[2300,3200],[-400,3600],[-3200,1800],[-3600,-1800],[-600,-3000]];
  let k=0;
  for(const [x,y] of stops){
    const until=Date.now()+22000;let n=0,shotAt=Date.now()+3500,lockTry=0,locks=0,rideFrom=0;
    await o.brake(false);
    while(Date.now()<until){
      const t=await o.state(900);if(!t)break;
      if(Math.hypot(x-t.ship.x,y-t.ship.y)<120)break;
      await o.closeStrayOverlay(t);
      if(!t.ship.contourLock)await o.steerToward(t,{x,y});
      // second half of each leg: catch a line and ride a few seconds
      if(Date.now()>until-13000&&locks<2&&!t.ship.contourLock&&Date.now()-lockTry>600&&!(rideFrom&&Date.now()-rideFrom>7000)){lockTry=Date.now();await o.toggleContourLock();await sleep(70);const q=await o.state(0);if(q.ship.contourLock){locks++;rideFrom=Date.now();await cap(`${prof[0]}${k}-lock${locks}`);await sleep(450);await cap(`${prof[0]}${k}-ride${locks}a`);await sleep(1800);await cap(`${prof[0]}${k}-ride${locks}b`);await sleep(900);if((await o.state(0)).ship.contourLock){await o.toggleContourLock();await sleep(150);await cap(`${prof[0]}${k}-rel${locks}`)}}}
      else if(Date.now()>shotAt&&n<3){n++;shotAt=Date.now()+4500;await cap(`${prof[0]}${k}-fly${n}`)}
      await sleep(60);
    }
    await o.brake(true);await sleep(1500);await cap(`${prof[0]}${k}-stop`);
    L(prof,'leg',k,(await o.state(0)).ship.x|0,(await o.state(0)).ship.y|0);k++;
  }
  // shoot nearest rocks with crew
  s.setWingmen({fire:true});await o.brake(false);
  for(let i=0;i<14;i++){const t=await o.state(900);const r=t.rocks[0];if(!r)break;await o.approach(t,r);await o.fire(t,r);if(i%4===3)await cap(`${prof[0]}-shoot${i}`);await sleep(350)}
  writeFileSync(dir+'/info.json',JSON.stringify(info,null,0));
  // reduced motion
  await o.page.emulateMedia({reducedMotion:'reduce'});await sleep(500);
  for(let i=0;i<20;i++){const t=await o.state(0);await o.steerToward(t,{x:t.ship.x+500,y:t.ship.y});await o.toggleContourLock();await sleep(150);if((await o.state(0)).ship.contourLock)break;await sleep(400)}
  await sleep(500);await cap(prof[0]+'-reduced');
  }catch(e){L('ERR',e.stack)}
  const r=await s.close();
  for(const [i,a] of (r.audio.results??[]).entries()){const b=a.base64??a.data;if(b)writeFileSync(`${dir}/a${i}.webm`,Buffer.from(b,'base64'))}
  writeFileSync(dir+'/meta.json',JSON.stringify({audio:(r.audio.results??[]).map(a=>({...a,base64:undefined,data:undefined})),aerr:r.audio.errors,video:r.video,vs:r.videoStartEpoch,errors:r.errors,cues:r.cues?.cues}));
  L(prof,'errors',r.errors);
}
process.exit(0);
