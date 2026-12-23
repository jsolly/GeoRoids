// Offline picture of the hangar through the software twin: no browser needed.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/home/user/wt-p16-hangar/package.json');
const { createCanvas } = require('canvas');
(globalThis as any).document = { createElement: () => createCanvas(4, 4) };
import { CanvasHangarRenderer } from '/home/user/wt-p16-hangar/src/rendering/hangar/canvasHangarRenderer';
import { gridMetres, HANGAR_LOOK } from '/home/user/wt-p16-hangar/src/rendering/hangar/hangarFloor';
import { buildHangarModel, buildItemModel, buildModuleModel, STAGE_FLOOR_Z } from '/home/user/wt-p16-hangar/src/rendering/hangar/hangarModel';
import { HangarStage } from '/home/user/wt-p16-hangar/src/rendering/hangar/hangarStage';
import { stageBay, stageTurntable } from '/home/user/wt-p16-hangar/src/rendering/hangar/hero/stageSet';
import { STOCK_LOADOUT } from '/home/user/wt-p16-hangar/shared/loadout';
const o: Record<string, string> = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=') as [string, string]));
const [w, h] = (o.size ?? '1440x900').split('x').map(Number) as [number, number];
const ss = Number(o.ss ?? 1);
const kit = (o.kit ?? 'scout') as 'scout';
const loadout: any = { ...STOCK_LOADOUT };
for (const k of ['hull', 'engine', 'laser', 'scanner', 'towRig']) if (o[k]) loadout[k] = o[k];
const stage = new HangarStage(() => false);
const item = o.item, card = o.card;
const model = item ? buildItemModel(item as any) : card ? buildModuleModel(kit, card as any, o.slot as any) : buildHangarModel(kit, loadout, (o.tool ?? null) as any);
const canvas = createCanvas(w * ss, h * ss);
const r = new CanvasHangarRenderer(canvas.getContext('2d') as never, { ...HANGAR_LOOK });
(r as any).budget = 1e9;
(r as any).draw = function (frame: any, spacing: number) { this.paint(frame, spacing, w * ss, h * ss); };
const grid = item || card ? { metres: 1, spacing: 1 / 3 } : gridMetres(kit);
r.setStage({ ...stageTurntable(item || card ? 'item' : kit, STAGE_FLOOR_Z, grid), bay: stageBay(STAGE_FLOOR_Z) });
stage.setModel(model, 0);
if (o.focus) { const [x, y, fw, fh] = o.focus.split(',').map(Number) as any; stage.focus = { x, y, width: fw, height: fh }; }
if (o.elev) stage.elevation = (Number(o.elev) * Math.PI) / 180;
stage.frame(0, w, h);
let now = 10;
if (o.mode === 'open' || o.select) { stage.setExploded(true, now); }
if (o.select) stage.select(o.select as any);
if (o.ghost) { const [k,v]=o.ghost.split(':') as any; stage.compare(buildHangarModel(kit,{...loadout,[k]:v},null)); }
if (o.t) now += Number(o.t); else { for (let i = 0; i < 40; i++) { now += 90; stage.frame(now, w, h); } }
if (o.yaw) { (stage as any).yaw = Number(o.yaw); (stage as any).yawGoal = null; (stage as any).lastTurnAt = now; for (let i = 0; i < 30; i++) stage.frame((now += 60), w, h); }
const frame = stage.frame(now + 1, w, h);
r.setParts(stage.parts, model.whole);
const t = Date.now();
(r as any).draw(frame, grid.spacing);
console.log(o.out, Date.now() - t, 'ms; triangles', stage.parts.reduce((s, p) => s + p.vertices.length / 24, 0));
writeFileSync(o.out as string, canvas.toBuffer('image/png'));
