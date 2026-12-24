import { GlSceneRenderer } from '/WT/src/rendering/gl/glSceneRenderer.ts';
import * as twin from '/WT/src/rendering/scene/canvasSceneRenderer.ts';
import { SceneFrame, pushFloorLight, pushLine } from '/WT/src/rendering/scene/sceneFrame.ts';
import { ShipScene } from '/WT/src/rendering/scene/shipScene.ts';
import { FLOOR_LIGHT } from '/WT/src/rendering/scene/floorLook.ts';
import { CREW_LOOK, hexToRgb } from '/WT/src/rendering/scene/shading.ts';
import { STOCK_LOADOUT } from '/WT/shared/loadout.ts';
import { SHIP } from '/WT/shared/constants/gameplay.ts';
/*BAKE*/
const COLORS: Record<string, string> = { teal: '#5EEAD4', blue: '#7DD3FC', pink: '#F9A8D4', lime: '#BEF264', bone: '#D2C6B0' };
// spec: { width,height,dpr,zoom, steps, ships:[{kit,crew,color,x,y,angle,turn(deg/s),thrust,fire(step),r}], twin }
(globalThis as any).NAMESPACE = (spec: any, canvas: HTMLCanvasElement) => {
  const frame = new SceneFrame({ meshes: 64, rocks: 4, floorLines: 512, lines: 256, ribbonSegments: 8192, particles: 4096, surges: 64 } as any);
  const scene = new ShipScene();
  const rScout = SHIP.SIZE / 2;
  const ships = spec.ships.map((s: any, i: number) => ({ s, id: 'p' + i, ship: {
    position: { x: s.x, y: s.y }, velocity: { x: 0, y: 0 }, angle: (s.angle * Math.PI) / 180, thrusting: s.thrust > 0,
    kitId: s.kit, loadout: STOCK_LOADOUT, r: s.r ?? (s.kit === 'scout' ? rScout : 50), impactFlashFrames: 0,
    hullAssemblyStartedAt: -Infinity, lasers: [] as any[], knockbackVelocityLimit: 0, haulerUtility: 'harpoon', blinkCount: 0, contourLock: null, health: (s.health ?? 1) * 100, maxHealth: 100 } }));
  const dt = 1 / 60;
  const speed = SHIP.MAX_VELOCITY * (spec.speed ?? 1);
  const steps = spec.steps ?? 60;
  // Walk the end pose backwards so each ship ends exactly at (x,y,angle).
  for (const o of ships) {
    const w = ((o.s.turn ?? 0) * Math.PI) / 180;
    o.path = [];
    let x = o.s.x, y = o.s.y, a = o.ship.angle;
    for (let k = steps; k >= 0; k--) {
      o.path[k] = { x, y, a };
      const on = o.s.turnFrom === undefined || k > o.s.turnFrom ? 1 : 0;
      const prog = (o.s.turns ?? []).find((t: number[]) => k > t[0] && k <= t[1]);
      const v = o.s.thrust * speed;
      x -= Math.cos(a) * v; y += Math.sin(a) * v; a -= prog ? (prog[2] * Math.PI / 180) * dt : w * dt * on;
    }
  }
  const W = spec.width, H = spec.height, dpr = spec.dpr ?? 1;
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  let gl: any = null;
  if (!spec.twin) {
    gl = GlSceneRenderer.create(canvas, frame.capacity as any);
    gl.configure({ width: W * dpr, height: H * dpr, samples: 4, bloomDivisor: 2, sceneScale: 1 } as any);
  } else { canvas.width = W * dpr; canvas.height = H * dpr; }
  let only: string | null = 'scout';
  const stage = (k: number) => {
    const time = 100 + k * dt;
    frame.begin({ centerX: 0, centerY: 0, zoom: spec.zoom ?? 1, width: W, height: H }, time);
    // contour-ish floor lines
    if (!spec.bare) for (let j = -7; j <= 7; j++) for (let i = -24; i < 24; i++) {
      const X = (t: number) => t * 34, Y = (t: number) => j * 62 + 26 * Math.sin(t * 0.32 + j * 0.9) + 12 * Math.sin(t * 0.71 + j * 2);
      pushLine(frame, 'floor', X(i), Y(i), X(i + 1), Y(i + 1), { color: [0.25, 0.5, 0.62], halfWidth: j % 3 ? 0.5 : 0.8, glow: 3, alpha: j % 3 ? 0.35 : 0.7, occlusion: 0 } as any);
    }
    scene.beginFrame();
    if (!spec.empty) for (const o of ships) { if (only && o.s.kit !== only) continue;
      const at = o.path[k], was = o.path[Math.max(0, k - 1)];
      o.ship.position = { x: at.x, y: at.y };
      o.ship.velocity = { x: at.x - was.x, y: at.y - was.y };
      o.ship.angle = at.a;
      o.ship.thrusting = o.s.thrust > 0;
      if (o.s.fire !== undefined && steps - k === o.s.fire) {
        o.ship.lasers.push({ position: { x: at.x + Math.cos(at.a) * o.ship.r, y: at.y - Math.sin(at.a) * o.ship.r }, explodeTime: 0 });
      }
      if (o.s.hit !== undefined && steps - k === o.s.hit) { o.ship.health -= 25; }
      const crew = o.s.crew;
      const pool = crew === 'local' ? FLOOR_LIGHT.localShip : FLOOR_LIGHT.crewShip;
      if (!spec.bare) pushFloorLight(frame, at.x, at.y, { color: CREW_LOOK[crew as 'local'].identity, reach: pool.reach, intensity: pool.intensity, shadow: o.ship.r * pool.shadow });
      scene.emitHull(frame, { id: o.id, ship: o.ship as any, crew, color: hexToRgb(COLORS[o.s.color] as string), cargo: o.s.cargo ?? 0, mark: ['teal','blue','pink','lime','peri'].indexOf(o.s.color) }, dt * 1000, k * dt * 1000 + 1e6, () => false);
    }
    scene.endFrame();
  };
  const ctx = canvas.getContext('webgl2') as WebGL2RenderingContext;
  const px = new Uint8Array(4);
  const sync = () => ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
  for (let k = 0; k <= steps; k++) stage(k);
  gl.render(frame, dpr); sync();
  const timed = (k: number) => { sync(); const t = performance.now(); stage(k); gl.render(frame, dpr); sync(); return +(performance.now() - t).toFixed(1); };
  const before: number[] = []; for (let f = 0; f < 12; f++) before.push(timed(steps - 12 + f));
  only = null;
  const arrive: number[] = []; for (let f = 0; f < 12; f++) arrive.push(timed(steps - 12 + f));
  // One timed batch: `frames` whole frames drawn back to back, then waited for.
  // Frames in which a hull nobody has flown yet arrives: its pictures go to the graphics card then.
  const refits = () => {
    const rows: any[] = [];
    if (!(globalThis as any).REFITS) return rows;
    for (const [n, fit] of (globalThis as any).REFITS.entries()) {
      const usual: number[] = [];
      for (let f = 0; f < 8; f++) { sync(); const t = performance.now(); stage(steps - 12 + f); gl.render(frame, dpr); sync(); usual.push(performance.now() - t); }
      const o = ships.find((q: any) => q.ship.kitId === fit.kitId); o.ship.loadout = fit.loadout;
      const over: number[] = []; let cpu = 0; for (let f = 0; f < 5; f++) { sync(); const u = performance.now(); stage(steps - 12 + f); gl.render(frame, dpr); cpu = Math.max(cpu, performance.now() - u); sync(); over.push(performance.now() - u); }
      rows.push({ kit: fit.kitId, plain: usual.map((v) => +v.toFixed(1)), usual: +usual.sort((a, b) => a - b)[4].toFixed(1), over: over.map((v) => +v.toFixed(1)), first: +Math.max(...over).toFixed(1), firstCpu: +cpu.toFixed(1), bakeMs: fit.ms });
    }
    return rows;
  };
  return { before, arrive, refits, batch: (frames: number) => {
    let cpu = 0; sync(); const from = performance.now();
    for (let f = 0; f < frames; f++) { const t = performance.now(); stage(steps - 12 + (f % 12)); gl.render(frame, dpr); cpu += performance.now() - t; sync(); }
    return { frame: (performance.now() - from) / frames, cpu: cpu / frames };
  }, renderer: (() => { const e = ctx.getExtension('WEBGL_debug_renderer_info'); return e ? ctx.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; })() };
};
