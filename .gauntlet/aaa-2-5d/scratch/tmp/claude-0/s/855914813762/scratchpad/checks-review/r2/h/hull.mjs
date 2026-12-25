import { writeFileSync, mkdirSync } from 'node:fs';
const H = '/home/user/wt-speed-terrain/.gauntlet/aaa-2-5d/harness';
const { launchBrowser, PROFILES } = await import(`${H}/browser.mjs`);
const { Pilot } = await import(`${H}/pilot.mjs`);
const [port, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

async function probe({ backend, grow }) {
  const at = (p) => import(p);
  const { canvasManager } = await at('/src/rendering/canvasSurface.ts');
  const { WorldRenderer } = await at('/src/rendering/worldRenderer.ts');
  const sf = await at('/src/rendering/scene/sceneFrame.ts');
  const live = canvasManager.world.frame;
  const r = window.gameController.getCurrPlayer().ship.r;
  const stride = live.meshes.length / live.capacity.meshes;
  let put;
  if (live.hulls) {
    const row = { ...live.hulls[0] };
    const { HULL_ROLL } = await at('/src/rendering/scene/shipPictures.ts');
    if (!HULL_ROLL) throw new Error('no HULL_ROLL');
    // The table the game itself scales by, read linearly.
    const reachAt = ({ bake }, bank) => {
      const p = (bank / HULL_ROLL / 2 + 0.5) * (bake.reach.length - 1);
      const k = Math.min(bake.reach.length - 2, Math.max(0, Math.floor(p)));
      return bake.reach[k] + (bake.reach[k + 1] - bake.reach[k]) * (p - k);
    };
    put = { row, reachAt };
  } else {
    const i = live.heroRows[0] * stride;
    const d = [...live.meshes.subarray(i, i + stride)];
    const { meshAt } = await at('/src/rendering/scene/shipFits.ts');
    put = { d, mesh: meshAt(d[4]) };
  }
  // the ships' branch keeps reachAt somewhere else: find it
  let reach = put.reachAt;
  if (live.hulls && !reach) {
    for (const p of ['shipHulls', 'shipBake', 'shipScene', 'meshPlacement']) {
      const m = await at(`/src/rendering/scene/${p}.ts`);
      if (m.reachAt) reach = m.reachAt;
    }
    if (!reach) throw new Error('no reachAt');
  }
  const S = 560, zoom = 3, dpr = 2;
  const world = document.createElement('canvas');
  const hudC = document.createElement('canvas');
  hudC.width = hudC.height = S * dpr;
  const hud = hudC.getContext('2d');
  const my = new WorldRenderer(false);
  my.attach(world, backend === 'canvas2d' ? 'canvas2d' : null);
  my.resize(S, S, dpr, true);
  if (my.gl) my.gl.heroes.drawShadows = () => 0;
  my.twin.paintShadows = () => undefined;
  if (my.gl) { if (!my.gl.heroes.drawPools) throw new Error('no drawPools'); my.gl.heroes.drawPools = () => 0; }
  if (!my.twin.hulls.paintPools) throw new Error('no paintPools'); my.twin.hulls.paintPools = () => undefined;
  let t = 1000;
  const paint = (rgb, hull, angle, bank) => {
    const f = my.frame;
    f.begin({ centerX: 0, centerY: 0, zoom, width: S, height: S }, t);
    f.floorLines.set([-900, 0, 900, 0, 1800, 0, ...rgb, 1, 0, 0]);
    f.floorLineCount = 1;
    if (hull) {
      if (put.row) {
        sf.pushHull(f, { ...put.row, x: 0, y: 0, angle, bank, sway: 0, spread: 0, scale: (grow * r) / reach(put.row.hull, bank), reach: grow * r, radius: grow * r, flash: 0, muzzle: 0 });
      } else {
        const d = put.d;
        sf.pushMesh(f, put.mesh, 0, 0, grow * r, angle, { identity: d.slice(8, 11), gloss: d[11], albedo: d[12], bank, hero: true, rim: d[18] });
      }
    }
    t += 16;
    const drew = my.present(hud, dpr, t);
    if (drew !== backend) throw new Error('drew ' + drew);
    const src = backend === 'webgl2' ? world : hudC;
    const c = new OffscreenCanvas(src.width, src.height).getContext('2d', { willReadFrequently: true });
    c.drawImage(src, 0, 0);
    return c.getImageData(0, 0, src.width, src.height);
  };
  const rows = [];
  const RED = [0.4, 0, 0], BLUE = [0, 0, 0.4];
  paint(RED, true, 0, 0);
  const g1 = paint(RED, false, 0, 0), g2 = paint(BLUE, false, 0, 0);
  const W = g1.width, k = (W / S) * zoom;
  let shot;
  for (let h = 0; h < 8; h++) for (const deg of [0, -25, -15, 15, 25]) {
    const a = (h * Math.PI) / 4 + 0.1, b = (deg * Math.PI) / 180;
    const p1 = paint(RED, true, a, b), p2 = paint(BLUE, true, a, b);
    const solid = new Float32Array(W * W);
    let area = 0;
    for (let i = 0; i < W * W; i++) {
      const o = i * 4;
      const free = g1.data[o] - g2.data[o] + g2.data[o + 2] - g1.data[o + 2];
      const got = p1.data[o] - p2.data[o] + p2.data[o + 2] - p1.data[o + 2];
      solid[i] = 1 - got / free;
      if (free < 80) throw new Error('ground too dim ' + free);
      area += Math.max(0, Math.min(1, solid[i]));
    }
    const s = (x, y) => {
      const X = x - 0.5, Y = y - 0.5, x0 = Math.floor(X), y0 = Math.floor(Y), u = X - x0, v = Y - y0;
      const q = (i, j) => solid[j * W + i];
      return (q(x0, y0) * (1 - u) + q(x0 + 1, y0) * u) * (1 - v) + (q(x0, y0 + 1) * (1 - u) + q(x0 + 1, y0 + 1) * u) * v;
    };
    let far = 0;
    for (let i = 0; i < 1440; i++) {
      const c = Math.cos((i * Math.PI) / 720), n = Math.sin((i * Math.PI) / 720);
      let d = r * k * 1.4;
      while (d > 0 && s(W / 2 + c * d, W / 2 + n * d) < 0.5) d -= 0.1;
      far = Math.max(far, d);
    }
    rows.push({ heading: h * 45, bank: deg, reach: far / k / r, fill: area / (Math.PI * (r * k) ** 2) });
    if (h === 1 && deg === 25) {
      const c = new OffscreenCanvas(W, W).getContext('2d'); c.putImageData(p1, 0, 0);
      c.strokeStyle = '#0f0'; c.beginPath(); c.arc(W / 2, W / 2, r * k, 0, 7); c.stroke();
      const buf = new Uint8Array(await (await c.canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let bin = ''; for (const x of buf) bin += String.fromCharCode(x); shot = btoa(bin);
    }
  }
  my.destroy?.();
  return { rows, r, px: r * k, W, shot };
}
const { browser } = await launchBrowser();
for (const kit of ['scout', 'hauler']) {
  const pilot = new Pilot({ browser, profile: { ...PROFILES.desktop, context: { viewport: { width: 640, height: 520 }, deviceScaleFactor: 1 } }, name: 'Vega', kit, baseUrl: `http://127.0.0.1:${port}/?performance=1&worldRenderer=canvas2d&renderDpr=0.75`, log: console.log });
  await pilot.open(); await pilot.page.evaluate(() => { const s = document.createElement('style'); s.textContent = 'astro-dev-toolbar{display:none!important}'; document.head.append(s); }); await pilot.title(); await pilot.join({ sound: false, music: false }); await pilot.skipFlyIn();
  await new Promise((d) => setTimeout(d, 3000));
  for (const backend of ['webgl2', 'canvas2d']) for (const grow of [1, 1.1]) {
    const res = await pilot.page.evaluate(probe, { backend, grow });
    writeFileSync(`${out}/${kit}-${backend}-${grow}.png`, Buffer.from(res.shot, 'base64'));
    delete res.shot;
    const mm = (l) => `${Math.min(...l).toFixed(3)}..${Math.max(...l).toFixed(3)}`;
    const lv = res.rows.filter((x) => x.bank === 0), bk = res.rows.filter((x) => x.bank !== 0);
    console.log(`HULL ${kit} ${backend} x${grow} r=${res.r} px=${res.px.toFixed(0)} level ${mm(lv.map((x) => x.reach))} banked ${mm(bk.map((x) => x.reach))} fill ${mm(res.rows.map((x) => x.fill))}`);
    writeFileSync(`${out}/${kit}-${backend}-${grow}.json`, JSON.stringify(res));
  }
  await pilot.close();
}
await browser.close();
