import { logger } from '../../utils/Logger';
import { drawFurnaceMapMark } from './furnaceMapMark';
import { paintBand, paintWords, partBand } from './hudStrike';
import {
  chevron,
  drawKeylined,
  drawLabel,
  drawValue,
  HUD_INK,
  paintPanel,
  ringGauge,
  segmentedBar,
} from './hudStyle';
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
 * The two loudest calls (`HudStrike`): the hull's band and a crewmate's, whole and with a gap round a
 * ship, their words as they land and as they stand, and the hatched share a coming blow would take.
 */
function warmAlarms(ctx: CanvasRenderingContext2D): void {
  const viewport = { width: 420, height: 120 };
  for (const kind of ['hull', 'crew'] as const) {
    const words = [{ text: 'HULL CRITICAL', ink: '#FFFFFF' }];
    // On whole pixels and off them, where a phone's band lies.
    for (const [gaps, alpha, age, y] of [
      [[], 1, 300, 60],
      [[{ x: 120, y: 60 }], 0.5, 90, 60],
      [[], 1, 300, 60.3],
      [[], 0.5, 90, 60.3],
    ] as const) {
      ctx.save();
      partBand(ctx, gaps, viewport, y, 34, 70);
      paintBand(ctx, kind, viewport.width, y, 70, 1, alpha, age);
      paintWords(
        ctx,
        kind,
        { words, x: 210, y, wide: 400, fit: 0.9, size: 52 },
        null,
        age,
        1 - alpha
      );
      ctx.restore();
    }
  }
  const bite = { share: 0.24, phase: 0.5 };
  segmentedBar(ctx, 28, 140, 180, 12, 0.6, HUD_INK.health, { segments: 10, bite });
  segmentedBar(ctx, 28.4, 160.3, 180, 8, 0.6, HUD_INK.warning, { segments: 10, bite });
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
  // The glass goes part clear for a danger or a goal behind it, so each pane is met both ways.
  for (const clear of [0.5, 0]) {
    paintPanel(ctx, slab, { rim: HUD_INK.health, sweep: 0.5, now: 900, clear });
    drawRadarHousing(ctx, 90, 210, 70, HUD_INK.health, clear);
  }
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
  // A flame as large as the universe map draws it on a sharp phone. A small one is filled another way.
  drawFurnaceMapMark(ctx, 270, 180, 32);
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
