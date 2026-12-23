import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { mkdirSync } from 'node:fs';
const [prof,kit]=process.argv.slice(2); const out=`live-${prof}-${kit}`; mkdirSync(out,{recursive:true});
const s=new Session({baseUrl:'http://127.0.0.1:4460/',observerProfile:prof,observerKit:kit,pilots:3,wingmanKits:kit==='scout'?['hauler','scout']:['scout','hauler'],outDir:null,sound:true});
const sl=ms=>new Promise(r=>setTimeout(r,ms));
try{
 await s.open(); console.log('open');
 await s.joinAll({}); console.log('joined');
 s.setWingmen({mode:'follow',fire:true});
 const p=s.observer, pg=p.page; let n=0;
 const shot=async t=>{await pg.screenshot({path:`${out}/${String(n++).padStart(2,'0')}-${t}.png`}).catch(e=>console.log(t,e.message.slice(0,80)));
   const st=await p.state(300); console.log(n-1,t,JSON.stringify({a:st?.ship.angle?.toFixed(2),v:Math.hypot(st?.ship.vx,st?.ship.vy).toFixed(2),h:st?.ship.health,pl:st?.players.map(q=>[q.name,Math.round(q.x-st.ship.x),Math.round(q.y-st.ship.y)])}));};
 const steer=async a=>{const st=await p.state(0); if(st) await p.steerToward(st,{x:st.ship.x+Math.cos(a)*400,y:st.ship.y+Math.sin(a)*400});};
 const fire=async()=>{ if(p.touch){const st=p.lastState; await p.tapAt('f',{x:st.screen.cx+60,y:st.screen.cy+120});} else await pg.keyboard.press('Space');};
 await sl(1500); await steer(0); await sl(2500); await shot('thrust-east');
 await steer(Math.PI*0.6); await sl(120); await shot('turn-1'); await shot('turn-2'); await sl(500); await shot('after-turn');
 await steer(-Math.PI*0.4); await shot('hardturn-1'); await shot('hardturn-2'); await sl(800);
 for(let i=0;i<4;i++){await fire(); await shot('fire-'+i);}
 await steer(Math.PI); await sl(1500); await p.brake(true); await sl(200); await shot('coast-1'); await sl(1500); await shot('coast-2');
 await sl(1500); await shot('crew-rest'); await p.brake(false); await sl(600); await shot('relight');
 console.log('errs',p.errors.slice(0,5));
}catch(e){console.log('ERR',e.stack)}
process.exit(0);
