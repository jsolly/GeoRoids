import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
const out='/tmp/claude-0/s/855914813762/scratchpad/judge-p2/';
const sl=ms=>new Promise(r=>setTimeout(r,ms));
const [,,profile,kit]=process.argv;
const s=new Session({baseUrl:'http://127.0.0.1:4460/',observerProfile:profile,observerKit:kit,pilots:3,outDir:null,sound:true});
const tag=`${out}live-${profile}-${kit}`;
try{
 await s.open(); await s.joinAll();
 const p=s.observer, pg=p.page; let n=0;
 const shot=async(l)=>{await pg.screenshot({path:`${tag}-${String(n++).padStart(2,'0')}-${l}.png`});const st=await p.state(0);console.log(l,JSON.stringify(st?.ship).slice(0,300))};
 await sl(3000); await shot('cruise');
 const vp=pg.viewportSize(), cx=vp.width/2, cy=vp.height/2;
 if(!p.touch){
  const m=(a,r=200)=>pg.mouse.move(cx+Math.cos(a)*r,cy+Math.sin(a)*r);
  await m(0); await sl(1200); await shot('straight');
  await m(Math.PI*.6); await sl(80); await shot('hardturn1'); await shot('hardturn2'); await sl(500);
  await m(-Math.PI*.5); await sl(60); await shot('hardturn3'); await sl(300); await shot('settle');
  for(let i=0;i<16;i++){await m(-Math.PI/2+i*.2);await sl(120); if(i%5==4) await shot('carve'+i);}
  await pg.mouse.down(); await sl(20); await shot('fire1'); await pg.mouse.up(); await shot('fire2');
  await pg.keyboard.down('KeyS'); await sl(1500); await shot('brake'); await sl(1500); await shot('rest'); await pg.keyboard.up('KeyS'); await sl(700); await shot('thrust');
  await pg.mouse.down(); await sl(1500); await shot('charge'); await pg.mouse.up(); await shot('beam');
 } else {
  const pt=(a,r=110)=>({x:cx+Math.cos(a)*r,y:cy+Math.sin(a)*r});
  await p.touchDown('steer',pt(0)); await sl(800); await shot('straight');
  await p.touchMove('steer',pt(2)); await sl(80); await shot('hardturn1'); await sl(400);
  await p.touchMove('steer',pt(-1.6)); await sl(60); await shot('hardturn2'); await sl(500);
  for(let i=0;i<12;i++){await p.touchMove('steer',pt(-1.6+i*.25));await sl(120); if(i%5==4) await shot('carve'+i);}
  await p.releaseSteer(); await p.tapAt('tap',pt(1)); await shot('fire'); await sl(400);
  await p.brake(true); await sl(2500); await shot('rest'); await p.brake(false); await sl(700); await shot('thrust');
 }
}catch(e){console.log('ERR',e)}
finally{ s.stopWingmen=true; await Promise.allSettled(s.wingmanLoops??[]); await s.browser?.close(); process.exit(0)}
