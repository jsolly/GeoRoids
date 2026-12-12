import { probePosition } from '../../shared/surveyProbe';
import { spiderHitRadius } from '../../shared/terrainSpider';
import type { Position, SpiderFieldState } from '../../shared-types';
import { updateSpiderScore } from '../audio/spiderScore';
import { drawSurveyProbe } from '../entities/roid/surveyProbeRenderer';
import { getSpiderField, spiderDanger } from '../physics/terrain/spiderSession';
import { canvasManager } from './canvasSurface';
import type { PlayfieldSize } from './playfieldCamera';

/** HUD chrome over the guards: health bars, survey probes and the hunted border. */
export function drawTerrainSpiders(position: Position, playerId: string, alive: boolean): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const viewport = canvasManager.getViewportSize();
  const scale = canvasManager.getPlayfieldScale();
  const field = getSpiderField();
  for (const spider of field.spiders) {
    if (spider.crawler || spider.health >= spider.maxHealth) {
      continue;
    }
    const screen = canvasManager.worldToScreen(spider.position, position);
    const half = spiderHitRadius(spider.id) * scale * 0.7;
    if (
      screen.x < -half ||
      screen.y < -half ||
      screen.x > viewport.width + half ||
      screen.y > viewport.height + half
    ) {
      continue;
    }
    ctx.fillStyle = '#3b1327';
    ctx.fillRect(screen.x - half, screen.y - half - 6, half * 2, 3);
    ctx.fillStyle = '#ff6075';
    ctx.fillRect(
      screen.x - half,
      screen.y - half - 6,
      (half * 2 * spider.health) / spider.maxHealth,
      3
    );
  }
  for (const spider of field.spiders) {
    if (spider.probe) {
      const screen = canvasManager.worldToScreen(probePosition(spider, spider.probe), position);
      drawSurveyProbe(ctx, spider.probe, screen, scale, Date.now());
    }
  }
  drawSpiderDanger(ctx, viewport, position, field, playerId, alive);
}

/** Audio and the hunted border follow live danger in either world renderer. */
export function drawSpiderDanger(
  ctx: CanvasRenderingContext2D,
  viewport: Readonly<PlayfieldSize>,
  position: Position,
  field: SpiderFieldState,
  playerId: string,
  alive: boolean
): void {
  const danger = alive ? spiderDanger(position, field, playerId) : 'quiet';
  updateSpiderScore(danger);
  if (danger === 'hunted') {
    ctx.save();
    ctx.strokeStyle = 'rgba(229,56,82,0.65)';
    ctx.lineWidth = 5;
    ctx.strokeRect(2.5, 2.5, viewport.width - 5, viewport.height - 5);
    ctx.restore();
  }
}
