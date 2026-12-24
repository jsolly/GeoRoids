import { Session } from './session.mjs'; import { scenarios, layoutFor, STAGE_ORIGIN } from './scenarios.mjs'; import { PROFILES } from './browser.mjs'; import { useStack } from './stack.mjs';
const [, , port, label, profile, renderer, out] = process.argv; const stack = await useStack(Number(port));
const server = `http://127.0.0.1:${stack.serverPort}`;
await fetch(`${server}/harness/scene`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worker: false, spiders: false }) });
const s = new Session({ baseUrl: `http://127.0.0.1:${port}/?performance=1&renderDpr=${profile === 'phone' ? 2 : 1}${renderer === 'canvas2d' ? '&worldRenderer=canvas2d' : ''}`, observerProfile: profile, observerKit: 'scout', pilots: 1, outDir: null, sound: false, music: false });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  await s.open(); await s.observer.page.addStyleTag({ content: 'astro-dev-toolbar{display:none!important}' }); await s.joinAll(); const p = s.observer.page; const scene = scenarios['rock-field'].stage(layoutFor(PROFILES[profile], STAGE_ORIGIN)); scene.wingmen = [];
  await s.stage(scene, server); await nap(3000);
  const shot = async (name, clip) => { await p.screenshot({ path: `${out}/${name}-${label}-${profile}-${renderer}.png`, ...(clip ? { clip } : {}) }); };
  await shot('field');
  const st = await s.observer.state(900); console.log(label, JSON.stringify(st.ship));
  const hurt = await p.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /network\/worldExploration/.test(n)); const m = await import(url);
    const ship = window.gameController?.getCurrPlayer?.()?.ship ?? window.gameController?.currPlayer?.ship; return { url, angle: ship?.angle, x: ship?.position.x, y: ship?.position.y, n: m.getWorldRemains().length };
  }); console.log(label, JSON.stringify(hurt));
  await p.evaluate(async ({ url }) => { const m = await import(url); const gc = window.gameController; const ship = gc?.getCurrPlayer?.()?.ship ?? gc?.currPlayer?.ship;
    const put = () => { const a = ship.angle, ax = Math.cos(a), ay = -Math.sin(a); const at = (d, c) => ({ x: ship.position.x + ax * d - ay * c, y: ship.position.y + ay * d + ax * c });
      m.setWorldMapAssets([[95, 18], [175, -40]].map(([d, c], i) => ({ id: `w${i}`, kind: 'ship-remains', name: 'Pilot wreck', position: at(d, c) }))); requestAnimationFrame(put); }; put(); }, hurt);
  await nap(1500); await shot('wreck');
  // the tool key as it recharges
  await s.observer.tool(); await nap(300);
  for (let i = 0; i < 4; i++) { const key = await p.evaluate(() => { const r = document.querySelector('.recharge-ring'); if (!r) return null; const k = r.parentElement.getBoundingClientRect(); return { e: getComputedStyle(r.parentElement).getPropertyValue('--action-energy'), x: k.x - 14, y: k.y - 14, width: k.width + 28, height: k.height + 28 }; });
    console.log(label, 'ring', JSON.stringify(key)); await shot(`tool${i}`); if (key) { await shot(`ring${i}`, { x: key.x, y: key.y, width: key.width, height: key.height }); } await nap(2500); }
  await p.evaluate(() => 0);
} finally { const c = await s.close(); if (c.errors?.length) console.log('PAGE ERRORS', JSON.stringify(c.errors).slice(0, 600)); }
