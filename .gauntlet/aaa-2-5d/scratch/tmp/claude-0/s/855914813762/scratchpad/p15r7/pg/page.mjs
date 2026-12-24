import { chromium } from '/home/user/wt-p15-title/node_modules/playwright-core/index.mjs';
const [out,...ks]=process.argv.slice(2);
const S={w1440:[1440,900],w1600:[1600,900],w1280:[1280,720],p390:[390,844,1],p360:[360,640,1],l844:[844,390,1],w1920:[1920,1080]};
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
import {mkdirSync} from 'node:fs'; mkdirSync(out,{recursive:true});
for(const k0 of ks){const [k,wait='2500',act='']=k0.split(':');const [w,h,t]=S[k];const c=await b.newContext({viewport:{width:w,height:h},hasTouch:!!t,isMobile:!!t,deviceScaleFactor:1});const p=await c.newPage();
p.on('pageerror',e=>console.log(k,'ERR',e.message));p.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(k,m.text().slice(0,200))});
await p.goto('http://127.0.0.1:4490/');await p.waitForSelector('#title-stage[data-painted]',{timeout:60000});await p.waitForTimeout(+wait);
if(act==='hauler'){await p.getByRole('radio',{name:/hauler/i}).click();await p.waitForTimeout(3000);}
const r=await p.evaluate(()=>{const q=s=>{const e=document.querySelector(s);if(!e)return s+' none';const b=e.getBoundingClientRect();return s+` ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`};return [q('#start-game'),q('.tools .settings'),q('.manual-link'),q('.partner-tag'),q('.tagline'),q('#title-stage-window'),document.documentElement.scrollHeight+'/'+innerHeight].join(' | ')});console.log(k,r);
await p.screenshot({path:`${out}/${k}${act}.png`});await c.close();}
await b.close();
