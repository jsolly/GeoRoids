import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';
import { enterUniverse, startScreen } from './ci-browser-sanity-controls';

const origin = 'http://127.0.0.1:5173';
const t0 = Date.now();
const say = (...a: unknown[]) => process.stdout.write(`DIAG ${((Date.now() - t0) / 1000).toFixed(1)} ${a.map(String).join(' ')}\n`);
const timed = async (label: string, run: () => Promise<unknown>) => {
  const s = Date.now();
  try { const v = await run(); say(label, 'ok', `${Date.now() - s}ms`, v === undefined ? '' : JSON.stringify(v)?.slice(0, 300)); }
  catch (e) { say(label, 'FAIL', `${Date.now() - s}ms`, (e as Error).message.split('\n')[0]); }
};
const frames = (page: Page) => page.evaluate(() => {
  const g = (window as any).georoidsPerformance?.read().renderer;
  return { webgl2: g?.frames.webgl2, canvas: g?.frames.canvas, backend: g?.backend };
});
const browser = await chromium.launch();
for (let i = 0; i < 240; i++) { try { if ((await fetch(origin)).ok) break; } catch {} await delay(250); }
const variants = [
  { name: 'desktop+video', viewport: { width: 1280, height: 800 }, video: true, touch: false },
  { name: 'desktop', viewport: { width: 1280, height: 800 }, video: false, touch: false },
  { name: 'small-desktop', viewport: { width: 800, height: 500 }, video: false, touch: false },
  { name: 'mobile+video', viewport: { width: 390, height: 844 }, video: true, touch: true },
];
for (const v of variants) {
  say('=====', v.name);
  const context = await browser.newContext({ viewport: v.viewport, deviceScaleFactor: 1, isMobile: v.touch, hasTouch: v.touch,
    ...(v.video ? { recordVideo: { dir: '/tmp/vid', size: v.viewport } } : {}) });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('console', (m) => { if (m.type() !== 'debug' && !m.text().includes('ReadPixels')) say('  console', m.type(), m.text().slice(0, 260)); });
  page.on('pageerror', (e) => say('  pageerror', e.message));
  await timed('goto', async () => { await page.goto(`${origin}/?performance=1`); });
  await timed('gpu', () => page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2')!; return g.getParameter(g.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL); }));
  await timed('title shot', async () => { await page.screenshot({ fullPage: true }); });
  await timed('name', () => startScreen(page).pilotName.fill('CI diag'));
  await timed('enter', async () => { await enterUniverse(page); });
  const a = await frames(page).catch(() => null); const s = Date.now();
  await delay(5000);
  const b = await frames(page).catch(() => null);
  say('flight frames', JSON.stringify(a), JSON.stringify(b), `fps ${(((b?.webgl2 ?? 0) - (a?.webgl2 ?? 0)) / ((Date.now() - s) / 1000)).toFixed(2)}`);
  await timed('evaluate roundtrip', () => page.evaluate(() => 1));
  await timed('flight shot viewport', async () => { await page.screenshot(); });
  await timed('flight shot fullPage', async () => { await page.screenshot({ fullPage: true }); });
  await timed('close', () => context.close());
}
await browser.close();
