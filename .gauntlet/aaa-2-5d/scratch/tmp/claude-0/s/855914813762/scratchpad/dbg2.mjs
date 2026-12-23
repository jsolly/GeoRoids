import { Session } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/session.mjs';
import { sleep } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/util.mjs';
const s = new Session({ baseUrl: 'http://127.0.0.1:4310/', observerProfile: 'desktop', observerKit: 'scout', outDir: null, prefix: 'x', pilots: 2 });
await s.open();
await s.joinAll();
s.stopWingmen = true; await Promise.allSettled(s.wingmanLoops);
const w = s.wingmen[0];
for (let i = 0; i < 12; i++) {
  const st = await w.state(0);
  const leader = st.players.find(p => p.name === 'Vega');
  const d = Math.hypot(leader.x - st.ship.x, leader.y - st.ship.y);
  if (i % 3 === 0) console.log(`ship ${st.ship.x.toFixed(0)},${st.ship.y.toFixed(0)} ang ${st.ship.angle.toFixed(2)} v ${Math.hypot(st.ship.vx, st.ship.vy).toFixed(2)} leader d ${d.toFixed(0)} screen ${JSON.stringify(st.screen)} blink ${st.ship.blinking}`);
  await w.steerToward(st, leader);
  await sleep(150);
}
await w.page.screenshot({path:"/tmp/claude-0/s/855914813762/scratchpad/wing.png"}); console.log(await w.page.evaluate(()=>{const e=document.elementFromPoint(600,270);return e?.outerHTML.slice(0,150)})); await s.close();
