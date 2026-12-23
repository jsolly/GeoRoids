// Offline render of the title stage through the Canvas 2D twin (node-canvas).
import { createCanvas } from '/home/user/wt-p15-title/node_modules/canvas/index.js';
import { writeFileSync } from 'node:fs';
import { CanvasStageRenderer } from '/home/user/wt-p15-title/src/rendering/stage/canvasStageRenderer';
import { TitleStageScene, stageFloorLines, stageGridLines, stageMeshes, stageStars } from '/home/user/wt-p15-title/src/rendering/stage/stageScene';
const out = '/tmp/claude-0/s/855914813762/scratchpad/p15/shots';
const meshes = stageMeshes(); const floor = stageFloorLines(); const grid = stageGridLines(); const stars = stageStars();
const tag = process.argv[2] ?? 'o';
const plan: [string, number, number, boolean, string, number | null][] = [
  ['desktop', 1440, 900, false, 'scout', null],
  ['desktop-hauler', 1440, 900, false, 'hauler', null],
  ['phone', 390, 844, true, 'scout', null],
  ['desktop-launch-0.4', 1440, 900, false, 'scout', 0.4],
  ['desktop-launch-0.8', 1440, 900, false, 'scout', 0.8],
  ['desktop-launch-1.3', 1440, 900, false, 'scout', 1.3],
];
for (const [name, w, h, compact, kit, launch] of plan) {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const bg = ctx.createRadialGradient(w * 0.62, h * 0.42, 0, w * 0.62, h * 0.42, w * 0.6);
  bg.addColorStop(0, '#0d1a33'); bg.addColorStop(1, '#000011');
  const scene = new TitleStageScene(kit as 'scout', true);
  if (launch !== null) scene.launch(10);
  const t = launch === null ? 10 : 10 + launch;
  const renderer = new CanvasStageRenderer(ctx, meshes, floor, grid, stars);
  // warm up lit smoothing
  for (let i = 0; i < 40; i++) scene.frame(t - 2 + i * 0.05, { width: w, height: h, compact });
  const frame = scene.frame(t, { width: w, height: h, compact });
  const t0 = performance.now();
  renderer.draw(frame, 1);
  const ms = performance.now() - t0;
  const final = createCanvas(w, h); const f = final.getContext('2d');
  f.fillStyle = bg as any; f.fillRect(0, 0, w, h); f.drawImage(canvas, 0, 0);
  writeFileSync(`${out}/${tag}-${name}.png`, final.toBuffer('image/png'));
  console.log(name, ms.toFixed(1) + 'ms');
}
