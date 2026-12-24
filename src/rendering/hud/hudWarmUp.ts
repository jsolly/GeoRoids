import { logger } from '../../utils/Logger';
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
 * The marks play meets later: a pickup, a crewmate, a reward, the lock button. A shader belongs to one
 * mix of shape, paint, alpha, blend and clip, so each is painted here exactly as it is there, on
 * whole pixels and off them at any density. Left out, each held play for 200 to 700 ms the first time it was met.
 */
function warmRareMarks(ctx: CanvasRenderingContext2D, metal: CanvasGradient): void {
  ctx.save();
  // A part-clear gradient: a rising icon's bar, and the hollow outline of a badge.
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
  // The page draws its lit buttons with the same shaders: a gradient and a flat tone cut by a round
  // corner. A tone that fills the whole shape, or stays clear of its corners, is not cut by it.
  ctx.globalCompositeOperation = 'source-over';
  ctx.beginPath();
  ctx.roundRect(180, 70, 40, 40, 8);
  ctx.clip();
  for (const fill of [metal, HUD_INK.shade]) {
    ctx.fillStyle = fill;
    ctx.fillRect(170, 60, 30, 30);
    ctx.fillRect(170.3, 60.3, 30, 30);
  }
  ctx.restore();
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
  paintPanel(ctx, slab, { rim: HUD_INK.health, alert: 0.5, sweep: 0.5, now: 900 });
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
  drawRadarHousing(ctx, 90, 210, 70, HUD_INK.health);
  drawRadarGrid(ctx, 90, 210, 70);
  // The radar's marks are cut to its dial, and a payout's bloom adds its light.
  ctx.beginPath();
  ctx.arc(90, 210, 70, 0, Math.PI * 2);
  ctx.clip();
  const haze = document.createElement('canvas');
  haze.width = 32;
  haze.height = 32;
  haze.getContext('2d')?.fillRect(0, 0, 16, 16);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(haze, 20, 140, 140, 140);
  drawRadarSweep(ctx, 90, 210, 70, HUD_INK.health, 900);
  ctx.globalCompositeOperation = 'lighter';
  const bloom = ctx.createRadialGradient(90, 210, 0, 90, 210, 40);
  bloom.addColorStop(0, 'rgba(250, 204, 21, 0.6)');
  bloom.addColorStop(1, 'rgba(250, 204, 21, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(50, 170, 80, 80);
  ctx.restore();
  warmRareMarks(ctx, metal);
  send(canvas);
  // A picture that is added to and not begun afresh has shaders of its own: a key lit on a page
  // already drawn is one.
  warmRareMarks(ctx, metal);
  send(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/** Taking the picture sends its marks to the graphics card; wiped unseen, they would never go. */
function send(canvas: HTMLCanvasElement): void {
  createImageBitmap(canvas).then(
    (picture) => picture.close(),
    (error: unknown) =>
      logger.debug('RENDER', 'The HUD could not be warmed up', { error: String(error) })
  );
}
