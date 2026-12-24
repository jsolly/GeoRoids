// What each draw call of one title frame costs, finished one at a time.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, PROFILES } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
import { Pilot } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/pilot.mjs';
import { useStack } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/stack.mjs';
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
await useStack(4500);
const { browser } = await launchBrowser().then((b) => (b.browser ? b : { browser: b }));
const p = new Pilot({ browser, profile: PROFILES.desktop, name: 'Ada', kit: 'scout', baseUrl: 'http://127.0.0.1:4500/', log: () => undefined });
await p.open();
await p.page.addInitScript(() => {
  const P = WebGL2RenderingContext.prototype;
  window.timing = null;
  const settle = (gl) => { const b = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING); const d = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING); const own = gl.createFramebuffer.probe ??= (() => { const f = gl.createFramebuffer(); const r = gl.createRenderbuffer(); const was = gl.getParameter(gl.RENDERBUFFER_BINDING); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1); gl.bindRenderbuffer(gl.RENDERBUFFER, was); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r); return f; })(); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, own); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, d); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, b); };
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'blitFramebuffer', 'clear']) {
    const real = P[name];
    P[name] = function (...a) {
      if (!window.timing) return real.apply(this, a);
      settle(this); const t = performance.now(); real.apply(this, a); settle(this);
      const v = this.getParameter(this.VIEWPORT);
      window.timing.push([name, name === 'drawArrays' ? a[2] : name === 'drawElements' ? a[1] : 0, `${v[2]}x${v[3]}`, this.getParameter(this.DRAW_FRAMEBUFFER_BINDING) ? 'fb' : 'screen', this.getParameter(this.BLEND) ? 'blend' : '', this.getParameter(this.COLOR_WRITEMASK)[0] ? '' : 'depth', performance.now() - t]);
    };
  }
});
await p.title();
await new Promise((r) => setTimeout(r, 15000));
const rows = await p.page.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => { window.timing = []; requestAnimationFrame(() => requestAnimationFrame(() => { const t = window.timing; window.timing = null; done(t); })); });
}));
const text = rows.map((r) => `${r[6].toFixed(1).padStart(8)} ms ${r.slice(0, 6).join(' ')}`).join('\n');
writeFileSync(`${out}draws.txt`, text); console.log(rows.length);
await browser.close();
