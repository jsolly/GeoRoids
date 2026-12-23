import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { launchBrowser, openPage, PROFILES } from './browser.mjs';
const out = process.env.REMOTE_COLLECT;
mkdirSync(out, { recursive: true });
const rows = [];
for (let i = 0; i < 4; i++) {
  const { browser } = await launchBrowser();
  const before = Date.now();
  const o = await openPage(browser, PROFILES.desktop, { videoDir: join(out, 'raw') });
  const after = Date.now();
  await o.page.setContent('<body style="margin:0;background:#000"></body>');
  await new Promise((r) => setTimeout(r, 1500));
  const at = await o.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => { document.body.style.background = '#fff'; r(performance.timeOrigin + performance.now()); })));
  await new Promise((r) => setTimeout(r, 1000));
  const v = o.page.video(); await o.context.close(); const file = await v.path(); await browser.close();
  const tag = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=creation_time:format=start_time', '-of', 'json', file], { encoding: 'utf8' }).stdout;
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=16:9,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }).stdout;
  let first = null; const n = raw.length / 144; let bright0 = null;
  let prev = 0;
  for (let f = 0; f < n; f++) { let s = 0; for (let k = 0; k < 144; k++) s += raw[f * 144 + k]; s /= 144; if (bright0 === null) bright0 = s; if (s > 128 && prev <= 128 && f > 0) first = f; prev = s; }
  const info = JSON.parse(tag).format; const created = Date.parse(info.tags?.creation_time);
  rows.push({ openMs: after - before, midpoint: (before + after) / 2 - before, created: created - before, truth: first === null ? null : Math.round(at - first * 40 - before), start: info.start_time, tags: info.tags, frames: n, bright0 });
  console.log(JSON.stringify(rows.at(-1)));
}
writeFileSync(join(out, 'anchor.json'), JSON.stringify(rows));
