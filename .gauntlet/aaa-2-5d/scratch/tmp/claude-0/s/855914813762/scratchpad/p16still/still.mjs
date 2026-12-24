import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { launchBrowser } from '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/browser.mjs';
const [out, ...jobs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const js = readFileSync(new URL('./bundle/entry.js', import.meta.url));
const server = createServer((q, r) => {
  if (q.url === '/') r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><script type=module src=/entry.js></script>');
  else if (q.url === '/entry.js') r.writeHead(200, { 'content-type': 'text/javascript' }).end(js);
  else { try { r.writeHead(200, { 'content-type': 'application/octet-stream' }).end(readFileSync(new URL(`./bundle${q.url.split('?')[0]}`, import.meta.url))); } catch { r.writeHead(404).end(); } }
});
await new Promise((d) => server.listen(0, '127.0.0.1', d));
const { browser } = await launchBrowser();
const page = await browser.newPage();
page.on('console', (m) => console.log('page:', m.text().slice(0, 1500)));
page.on('pageerror', (e) => console.log('error:', String(e.stack).slice(0, 1500)));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.still, null, { timeout: 60000 });
for (const file of jobs) {
  for (const [name, o] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
    const only = process.env.ONLY; if (only && !name.match(only)) continue;
    const r = await page.evaluate((x) => window.still(x), o);
    writeFileSync(`${out}/${name}.png`, Buffer.from(r.url.split(',')[1], 'base64'));
    console.log(name, 'build', r.built, 'all', r.took, r.tris);
  }
}
await browser.close(); server.close();
