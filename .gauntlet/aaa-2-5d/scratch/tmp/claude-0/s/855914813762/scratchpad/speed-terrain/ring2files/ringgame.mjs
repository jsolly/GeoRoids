import { mkdirSync, realpathSync } from 'node:fs'; import { pathToFileURL } from 'node:url';
const H = realpathSync('/home/user/wt-speed-terrain') + '/.gauntlet/aaa-2-5d/harness';
const { Session } = await import(pathToFileURL(H + '/session.mjs')); mkdirSync('out', { recursive: true });
const s = new Session({ baseUrl: 'http://127.0.0.1:4310', observerProfile: 'desktop', observerKit: 'scout', pilots: 1, outDir: null, sound: false, music: false });
try {
  await s.open(); await s.joinAll(); const p = s.observer.page;
  for (const [w, h] of [[1280, 760], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForFunction(() => !document.querySelector('.recharge-ring'), null, { timeout: 60000 });
    await p.waitForTimeout(1500); await p.keyboard.down('e'); await p.waitForTimeout(150); await p.keyboard.up('e');
    await p.waitForSelector('.recharge-ring', { timeout: 40000 });
    for (let i = 0; i < 4; i++) {
      const r = await p.evaluate(() => { const ring = document.querySelector('.recharge-ring'); if (!ring) return null; const key = ring.parentElement;
        const b = (e) => { const q = e.getBoundingClientRect(); return [q.x, q.y, q.width, q.height].map((v) => +v.toFixed(1)); };
        document.querySelector('#frozen')?.remove(); const c = key.cloneNode(true); c.id = 'frozen'; const k = key.getBoundingClientRect(); const e = getComputedStyle(key).getPropertyValue('--action-energy');
        c.style.cssText += `;--action-energy:${e};position:fixed;left:${k.x}px;top:${k.y - 80}px;width:${k.width}px;z-index:99999`; key.parentElement.append(c);
        const n = c.querySelector('.recharge-ring'); const o = document.createElement('span');
        o.style.cssText = 'position:absolute;inset:-3px;padding:2px;border-radius:10px;pointer-events:none;background:conic-gradient(var(--primary) calc(var(--action-energy)*360deg),color-mix(in srgb,var(--muted-foreground) 30%,transparent) 0);mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude'; n.replaceWith(o);
        return { energy: e, key: b(key), ring: b(ring), rect: b(ring.children[1]), clip: { x: k.x - 12, y: k.y - 94, width: k.width + 24, height: k.height + 106 } }; });
      if (!r) break; console.log(w, h, JSON.stringify(r)); await p.screenshot({ path: `out/ring-${w}-${i}.png`, clip: r.clip }); await p.evaluate(() => document.querySelector('#frozen')?.remove()); await p.waitForTimeout(1500);
    }
  }
} finally { await s.close(); }
