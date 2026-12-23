// @ts-nocheck
import { mkdirSync, writeFileSync } from 'node:fs';
import { CIVIC_LOTS, TOWN_HEARTH } from '../../shared/furnaces';
import { Frames } from '../helpers/browser';
import { it as test } from '../helpers/fixtures';
import { crewmateOverWire, joinAs, openGame } from './game.helpers';

const [, w, h, kit] = (process.env.REMOTE_CASE ?? 'panels-390-844-scout').split('-');
const OUT = `results/${process.env.REMOTE_CASE}`;
mkdirSync(OUT, { recursive: true });

test('panels', async ({ game, browser }) => {
  const pilot = await openGame(browser, game, 'phone', 8);
  const { page } = pilot;
  const { keyboard } = page;
  await page.setViewportSize({ width: Number(w), height: Number(h) });
  const frames = new Frames([page], game);
  await frames.act(() => joinAs(page, 'Ada', kit === 'hauler' ? 'hauler' : undefined));
  const id = await pilot.seen.pilotId();
  await frames.act(() => keyboard.down('KeyS'));
  await frames.play(4);
  let mates = [];
  let crews = 0;
  const crew = async () => {
    for (const m of mates) await m.wire.close();
    mates = [];
    crews++;
    for (const name of ['Bartholomew', 'Clementine']) mates.push(await crewmateOverWire(game, name.slice(0, 8) + crews));
    await frames.play(4);
  };
  await crew();
  game.leaveBouldersAt();
  await frames.play(4);
  const rows = [];
  const read = () =>
    page.evaluate(() => {
      const hud = globalThis.__hud;
      const dom = [];
      for (const el of document.querySelectorAll('body *')) {
        if (el.tagName === 'CANVAS' || el.tagName === 'STYLE' || el.tagName === 'SCRIPT') continue;
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!own && el.tagName !== 'BUTTON') continue;
        const r = el.getBoundingClientRect();
        if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.top > innerHeight) continue;
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const cs = getComputedStyle(el);
        if (cs.clipPath !== 'none' && r.width < 5) continue;
        dom.push({ tag: el.tagName, id: el.id, cls: String(el.className).slice(0, 40), text: el.textContent.trim().slice(0, 40), x: r.x, y: r.y, w: r.width, h: r.height });
      }
      return { labels: globalThis.__labels, panels: hud.panels, scale: hud.worldScale, at: hud.at, dom, active: globalThis.__pilot.ship.abilityActiveFrames };
    });
  const first = await read();
  const cover = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const norm = (r) => (r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null);
  const layout = await page.evaluate(() => { const l = globalThis.__hud.layout; return { mineralKey: l.mineralKey, prompt: l.prompt, pilot: l.pilot, objective: l.objective, roster: { ...l.roster, height: 56 }, event: { x: l.event.centerX - l.event.maxWidth / 2, y: l.event.y - 12, width: l.event.maxWidth, height: 24 }, toast: { x: 60, y: l.notificationY - 12, width: innerWidth - 120, height: 24 }, miniMap: { x: l.miniMap.x, y: l.miniMap.y, width: l.miniMap.size, height: l.miniMap.size }, controls: l.controls, alert: { x: innerWidth / 2 - 90, y: 110, width: 180, height: 40 } }; });
  const near = [...CIVIC_LOTS].sort((a, b) => Math.hypot(a.position.x, a.position.y) - Math.hypot(b.position.x, b.position.y)).slice(0, 3);
  let shot = 0;
  for (const place of [TOWN_HEARTH, ...near]) {
    for (const [panel, rect] of Object.entries(layout)) {
      await crew();
      for (const [n, [ox, oy]] of [[0, 0], [0, 1], [0.6, 0.5], [-0.6, 0.5]].entries()) {
        const r = (place.radius ?? 85) * first.scale;
        // Aim the place's name plate (over, or under, its ring) at the panel.
        const px = rect.x + rect.width / 2 + ox * rect.width;
        const py = rect.y + rect.height / 2 + (oy === 1 ? -(r + 26) : r + 26) * (oy === 0.5 ? 0.9 : 1);
        const at = { x: place.position.x - (px - first.at.x) / first.scale, y: place.position.y - (py - first.at.y) / first.scale };
        game.place(id, at);
        mates.forEach((m, i) => game.engine.getPlayer(m.id) && game.place(m.id, { x: at.x + (i ? -1 : 1) * (60 + 50 * n), y: at.y + 70 - 60 * n }));
        const p = game.engine.getPlayer(id);
        const low = panel === 'alert' || (n === 3 && panel !== 'mineralKey');
        game.engine.updatePlayer(id, { health: low ? Math.ceil(p.maxHealth * 0.12) : p.maxHealth, spawnProtectionTimer: 0 });
        game.recharge(id);
        await page.evaluate(([t, e]) => { globalThis.__inject = { toast: t ? 'Mineral survey: 14 rocks marked' : undefined, event: e ? { id: 'm', icon: 'meteors', text: 'Meteor shower ends in 29s', tone: 'danger', remaining: 0.6 } : undefined }; }, [panel === 'toast' || n === 2, panel === 'event' || n === 1]);
        await frames.play(4);
        await frames.act(() => keyboard.press('KeyE'));
        await frames.play(n === 0 ? 24 : 14);
        const s = await read();
        const panels = Object.fromEntries(Object.entries(s.panels).map(([k, v]) => [k, norm(v)]));
        const hits = [];
        for (const l of s.labels) {
          for (const [k, v] of Object.entries(panels)) if (v && cover(l, v) > 1) hits.push([l.id, l.fixed, 'panel', k, Math.round(cover(l, v))]);
          for (const d of s.dom) if (cover(l, d) > 1) hits.push([l.id, l.fixed, 'dom', `${d.id || d.cls}|${d.text}`, Math.round(cover(l, d))]);
        }
        const pp = [];
        const es = Object.entries(panels).filter(([, v]) => v);
        for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) if (cover(es[i][1], es[j][1]) > 1) pp.push([es[i][0], es[j][0], Math.round(cover(es[i][1], es[j][1]))]);
        const dp = [];
        for (const [k, v] of es) if (k !== 'controls') for (const d of s.dom) if (cover(v, d) > 4 && !(k === 'prompt')) dp.push([k, `${d.id || d.cls}|${d.text}`, Math.round(cover(v, d))]);
        const file = `${String(shot).padStart(3, '0')}-${place.id}-${panel}-${n}`;
        rows.push({ file, labels: s.labels.map((l) => l.id), key: Boolean(panels.mineralKey), shown: es.map(([k]) => k), active: s.active, hits, pp, dp });
        await page.screenshot({ path: `${OUT}/${file}.jpg`, type: 'jpeg', quality: 80 });
        shot++;
        writeFileSync(`${OUT}/rows.json`, JSON.stringify({ rows, layout, errors: pilot.errors }));
      }
    }
  }
  for (const m of mates) await m.wire.close();
  await pilot.context.close();
}, 40 * 60_000);
