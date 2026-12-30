import { logger } from '../../utils/Logger';
import { drawWordRing, HullRings } from './contourRings';
import { drawPulseRing } from './edgeMarkers';
import { drawStrikeLines, paintOre, paintWords, STRIKE_LINES } from './hudStrike';
import {
  backIcon,
  chevron,
  drawBehind,
  drawHullPlate,
  drawKeylined,
  drawLabel,
  drawValue,
  type Glass,
  HUD_INK,
  paintKeyGround,
  paintPanel,
  ringGauge,
  SOLID,
  segmentedBar,
  writeOn,
} from './hudStyle';
import { drawHullWreck } from './mapGlyphs';
import { drawRadarGrid, drawRadarHousing, drawRadarSweep } from './radarBezel';

/**
 * The marks play meets later: a pickup, a crewmate, a reward. A shader belongs to one mix of shape,
 * paint, alpha and blend, so each is painted here as it is there, on whole pixels and off them.
 * Left out, each held play for 200 to 700 ms the first time it was met.
 */
function warmRareMarks(ctx: CanvasRenderingContext2D, metal: CanvasGradient): void {
  ctx.save();
  // A part-clear gradient: a rising icon's bar, a badge with a hollow side and one without.
  ctx.fillStyle = metal;
  ctx.globalAlpha = 0.5;
  ctx.fillRect(170.3, 80.3, 20, 9);
  ctx.beginPath();
  ctx.moveTo(200, 80);
  ctx.lineTo(214, 100);
  ctx.lineTo(200, 92);
  ctx.lineTo(186, 100);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(200, 80);
  ctx.lineTo(214, 90);
  ctx.lineTo(200, 100);
  ctx.lineTo(186, 90);
  ctx.closePath();
  ctx.fill();
  // A reward's light, which nothing clips.
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(200, 90, 0, 200, 90, 14);
  glow.addColorStop(0, HUD_INK.points);
  glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
  for (const fill of [glow, metal]) {
    ctx.fillStyle = fill;
    ctx.fillRect(186, 76, 28, 28);
    ctx.fillRect(186.3, 76.3, 27, 27);
  }
  ctx.beginPath();
  ctx.moveTo(186, 90);
  ctx.lineTo(200, 86);
  ctx.lineTo(214, 90);
  ctx.lineTo(200, 94);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * The loud calls, whole, snapped and part faded, their lines on whole pixels and off them; what a hit bites
 * out of a bar; and the map's field of rocks, one path of dots too wide and too many for the
 * browser to fill the way it fills an icon.
 */
function warmAlarms(ctx: CanvasRenderingContext2D): void {
  for (const alpha of [1, 0.5]) {
    for (const off of [0, 0.13, 0.3, 0.45]) {
      ctx.save();
      ctx.globalAlpha = alpha;
      for (const lines of Object.values(STRIKE_LINES)) {
        drawStrikeLines(ctx, 180 + off, 60 + off, 150 + off, 46, 2.5, lines);
      }
      ctx.restore();
    }
    for (const [text, size] of [
      ['HULL CRITICAL', 52],
      ['SHIP LOST', 64],
    ] as const) {
      const words = [{ text, ink: '#FFFFFF' }];
      const line = { words, x: 180, y: 60, wide: 400, fit: 0.8, size };
      paintWords(ctx, line, 300, 1 - alpha);
      paintWords(ctx, line, 300, 1 - alpha, 1);
    }
    paintOre(ctx, 1234567890, { x: 180, y: 110, size: 34 }, 500, 1 - alpha);
    drawPulseRing(ctx, 180, 160, 14, HUD_INK.teammate, { light: alpha, out: 0.5, swell: 0 });
  }
  // The rings of contour line: whole and gold, broken and red, and round a hull with pieces gone.
  drawWordRing(ctx, { x: 120, y: 240, rx: 90, ry: 30 }, 0, 'gold', 2.4);
  drawWordRing(ctx, { x: 120, y: 240, rx: 90, ry: 30 }, 0.5, 'alarm', 2.4);
  const rings = new HullRings();
  for (const [share, at] of [
    [0.3, 0],
    [0.12, 200],
    [0.12, 500],
  ] as const) {
    rings.draw(ctx, 200, 240, 22, share, false, true, at);
  }
  const bite = { share: 0.24, phase: 0.5 };
  segmentedBar(ctx, 28, 140, 180, 12, 0.6, HUD_INK.health, { segments: 10, bite });
  segmentedBar(ctx, 28.4, 160.3, 180, 8, 0.6, HUD_INK.warning, { segments: 10, bite });
  ctx.fillStyle = HUD_INK.shade;
  ctx.beginPath();
  for (let dot = 0; dot < 100; dot++) {
    const x = 12 + (dot % 10) * 36;
    const y = 12 + Math.floor(dot / 10) * 36;
    ctx.moveTo(x + 2, y);
    ctx.arc(x, y, 2, 0, Math.PI * 2);
  }
  ctx.fill();
}

/**
 * Paint one of every kind of mark the HUD is made of on its canvas while the title still hides it,
 * and wipe them. The browser builds a shader for each kind the first time it meets one, which holds
 * the whole page for up to a second: here, and not in the middle of the title's launch.
 */
export function warmHud(ctx: CanvasRenderingContext2D): void {
  const { canvas } = ctx;
  const slab = { x: 16, y: 16, width: 220, height: 96 };
  ctx.save();
  // The glass goes part clear for what passes behind it, and shows its outline cut to the pane's
  // shape: each pane is met both ways, with everything that is written on one over its own ground.
  const passing: Glass = {
    clear: 0.5,
    behind: [
      { ink: HUD_INK.danger, trace: (target) => target.arc(120, 100, 40, 0, Math.PI * 2) },
      {
        ink: HUD_INK.teammate,
        trace: (target) => {
          // A ship's outline is some hundreds of loose steps, not one line.
          for (let step = 0; step < 300; step++) {
            const from = (step / 150) * Math.PI;
            const to = ((step + 1) / 150) * Math.PI;
            target.moveTo(85 + 25 * Math.cos(from), 70 + 30 * Math.sin(from));
            target.lineTo(85 + 25 * Math.cos(to), 70 + 30 * Math.sin(to));
          }
        },
      },
    ],
  };
  let face: ReturnType<typeof paintPanel> = [];
  for (const glass of [passing, SOLID]) {
    face = paintPanel(ctx, slab, { rim: HUD_INK.health, sweep: 0.5, now: 900, glass });
    drawRadarHousing(ctx, 90, 210, 70, HUD_INK.health, glass);
  }
  drawBehind(ctx, passing, 1);
  paintKeyGround(ctx, slab, passing);
  writeOn(ctx, passing, face, () => {
    backIcon(ctx, 24, 40, 8);
    drawLabel(ctx, 'Hull', 34, 40, 11);
    drawValue(ctx, '100', 180, 40, 18);
    chevron(ctx, 60, 90, 8, 0.4, HUD_INK.health);
    segmentedBar(ctx, 28, 60, 90, 8, 0.6, HUD_INK.health, { segments: 5 });
  });
  // What a blow on its way may take: slashes cut to the end of a bar, and the figure beside it.
  segmentedBar(ctx, 28.4, 74.6, 90, 8, 0.6, HUD_INK.cargo, {
    segments: 5,
    bite: { share: 0.3, phase: 0.5 },
  });
  drawHullPlate(ctx, 200, 60, 40, 24, '12', 20);
  drawHullWreck(ctx, 150, 60, 9, HUD_INK.teammate);
  segmentedBar(ctx, 28, 60, 180, 8, 0.6, HUD_INK.health, { segments: 10, trail: 0.8, flash: 0.5 });
  drawLabel(ctx, 'Hull', 28, 40, 11);
  drawValue(ctx, '100', 180, 40, 18);
  chevron(ctx, 60, 90, 8, 0.4, HUD_INK.health);
  ringGauge(ctx, 100, 90, 10, 3, 0.7, HUD_INK.health);
  drawKeylined(ctx, '+40', 150, 90, 16, HUD_INK.points);
  // Icons stroke with a gradient, an ore body's edge is dashed, a tag has round corners.
  const metal = ctx.createLinearGradient(170, 80, 190, 100);
  metal.addColorStop(0, HUD_INK.cargo);
  metal.addColorStop(1, HUD_INK.shade);
  ctx.strokeStyle = metal;
  ctx.setLineDash([4, 5]);
  ctx.beginPath();
  ctx.roundRect(170, 80, 40, 20, 4);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.stroke();
  drawRadarGrid(ctx, 90, 210, 70);
  // The radar's marks are cut to its dial, and a payout's bloom adds its light.
  ctx.beginPath();
  ctx.arc(90, 210, 70, 0, Math.PI * 2);
  ctx.clip();
  drawRadarSweep(ctx, 90, 210, 70, HUD_INK.health, 900);
  ctx.globalCompositeOperation = 'lighter';
  const bloom = ctx.createRadialGradient(90, 210, 0, 90, 210, 40);
  bloom.addColorStop(0, 'rgba(250, 204, 21, 0.6)');
  bloom.addColorStop(1, 'rgba(250, 204, 21, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(50, 170, 80, 80);
  ctx.restore();
  warmRareMarks(ctx, metal);
  warmAlarms(ctx);
  // Taking the picture sends the marks to the graphics card; wiped unseen, they would never go.
  createImageBitmap(canvas).then(
    (picture) => picture.close(),
    (error: unknown) =>
      logger.debug('RENDER', 'The HUD could not be warmed up', { error: String(error) })
  );
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}
