import { mkdirSync } from 'node:fs'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); mkdirSync('out', { recursive: true });
const css = `body{background:#0b1220;margin:20px;--primary:#5eead4;--muted-foreground:#94a3b8;display:grid;grid-template-columns:repeat(6,150px);gap:20px}
.b{position:relative;width:130px;height:40px;border-radius:8px;background:#123}
.old{position:absolute;inset:-3px;padding:2px;border-radius:10px;background:conic-gradient(var(--primary) calc(var(--action-energy)*360deg),color-mix(in srgb,var(--muted-foreground) 30%,transparent) 0);mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);mask-composite:exclude}
.new{position:absolute;inset:-3px;width:calc(100% + 6px);height:calc(100% + 6px);overflow:visible;fill:none;stroke:color-mix(in srgb,var(--muted-foreground) 30%,transparent);stroke-width:2px}
.new rect{x:1px;y:1px;width:calc(100% - 2px);height:calc(100% - 2px);rx:9px}
.new .r{stroke:var(--primary);stroke-dasharray:var(--action-energy) calc(1 - var(--action-energy));stroke-dashoffset:-0.18}`;
const e = [0, 0.1, 0.25, 0.5, 0.75, 0.97]; const cell = (inner) => e.map((v) => `<div class="b" style="--action-energy:${v}">${inner}</div>`).join('');
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined }).catch(() => chromium.launch({ channel: 'chromium' }));
const p = await b.newPage({ viewport: { width: 1060, height: 180 }, deviceScaleFactor: 2 });
await p.setContent(`<style>${css}</style>${cell('<span class="old"></span>')}${cell('<svg class="new"><rect pathLength="1"/><rect class="r" pathLength="1"/></svg>')}`);
await p.screenshot({ path: 'out/ring.png' }); await b.close();
