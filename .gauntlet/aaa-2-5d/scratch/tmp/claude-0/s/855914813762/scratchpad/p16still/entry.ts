import { GlHangarRenderer } from '/home/user/wt-p16-hangar/src/rendering/hangar/glHangarRenderer';
import { CanvasHangarRenderer } from '/home/user/wt-p16-hangar/src/rendering/hangar/canvasHangarRenderer';
import { HANGAR_LOOK, gridMetres } from '/home/user/wt-p16-hangar/src/rendering/hangar/hangarFloor';
import * as M from '/home/user/wt-p16-hangar/src/rendering/hangar/hangarModel';
import { HangarStage } from '/home/user/wt-p16-hangar/src/rendering/hangar/hangarStage';
import { stageBay, stageTurntable } from '/home/user/wt-p16-hangar/src/rendering/hangar/hero/stageSet';
import { STOCK_LOADOUT, withModule } from '/home/user/wt-p16-hangar/shared/loadout';
import * as Lib from './meshes-shim';
let gl: GlHangarRenderer | null = null;
let glCanvas: HTMLCanvasElement;
(window as any).still = async (o: any) => {
  await Lib.ready();
  const t0 = performance.now();
  let canvas = glCanvas;
  if (!gl || o.canvas2d) {
    canvas = document.createElement('canvas');
    if (!o.canvas2d) glCanvas = canvas;
    if (!o.canvas2d) gl = new GlHangarRenderer(canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true, alpha: true })!, HANGAR_LOOK);
  }
  const r: any = o.canvas2d ? new CanvasHangarRenderer(canvas.getContext('2d')!, HANGAR_LOOK) : gl;
  let loadout: any = STOCK_LOADOUT;
  for (const id of o.fit ?? []) loadout = withModule(loadout, id);
  const model = o.item ? M.buildItemModel(o.item) : o.card ? M.buildModuleModel(o.kit ?? 'scout', o.card[1], o.card[0]) : M.buildHangarModel(o.kit ?? 'scout', loadout, o.kit === 'hauler' ? (o.utility ?? null) : null);
  const built = performance.now() - t0;
  const stage = new HangarStage(() => false);
  const grid = o.item || o.card ? { metres: 1, spacing: 1 / 3 } : gridMetres(o.kit ?? 'scout');
  r.setStage({ ...stageTurntable(o.item || o.card ? 'item' : (o.kit ?? 'scout'), M.STAGE_FLOOR_Z, grid), bay: stageBay(M.STAGE_FLOOR_Z) });
  const [w, h] = o.size ?? [1000, 640];
  stage.focus = o.focus ? { x: o.focus[0], y: o.focus[1], width: o.focus[2], height: o.focus[3] } : null;
  if (o.elev) (stage as any).elevation = (o.elev * Math.PI) / 180;
  let now = 0;
  stage.setModel(model, now);
  const run = (ms: number) => { let f; for (let t = 0; t < ms; t += 16) { now += 16; f = stage.frame(now, w, h); } return f; };
  let frame = run(200);
  if (o.explode || o.select) { stage.setExploded(true, now); if (o.select) stage.select(o.select); frame = run(o.after ?? 2500); }
  if (o.ghost) { stage.compare(M.buildHangarModel(o.kit ?? 'scout', withModule(loadout, o.ghost), null)); frame = run(o.ghostMs ?? 600); }
  if (o.yaw !== undefined) { (stage as any).yaw = o.yaw; (stage as any).yawGoal = null; (stage as any).lastTurnAt = now + 1e6; frame = run(o.hold ?? 900); (stage as any).yaw = o.yaw; frame = run(16); }
  if (o.zoom) { const [cx, cy, k] = o.zoom; stage.focus = { x: w / 2 - cx * w * k, y: h / 2 - cy * h * k, width: w * k, height: h * k }; (stage as any).goal = null; (stage as any).camera.distance = 0; if (o.yaw !== undefined) (stage as any).yaw = o.yaw; frame = run(16); }
  r.setParts(stage.parts, model.whole);
  r.draw(frame, o.dpr ?? 1, grid.spacing);
  if (o.canvas2d) { for (let i = 0; i < 3; i++) r.draw(frame, o.dpr ?? 1, grid.spacing); }
  const url = canvas.toDataURL('image/png');
  const tris = stage.parts.map((p: any) => `${p.slot}${p.side}:${Math.round(p.vertices.length / (Lib.FLOATS * 3))}`);
  return { url, built: Math.round(built), tris: tris.join(' '), took: Math.round(performance.now() - t0) };
};
