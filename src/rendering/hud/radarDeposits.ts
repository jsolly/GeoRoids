import { oreResource, oreYield } from '../../../shared/economy';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { SURVEY_PROBE } from '../../../shared/surveyProbe';
import { type activeScanners, scannedMaterial } from '../../../shared/surveyScan';
import type { AsteroidMaterial, Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import type { Roid } from '../../entities/roid/Roid';
import { hexToRgba } from '../../utils/colorUtils';
import { drawGemMark } from './mapGlyphs';

/** How many deposits the radar shows at once; a running Mineral Scan reveals a few more. */
const CAP = { desktop: 6, phone: 3, scanDesktop: 9, scanPhone: 5 } as const;
/** Deposits closer than this on the dial are one gem. */
const MERGE_PX = { desktop: 19, phone: 17 } as const;
/** The choice is remade a few times a second; the marks themselves move every frame. */
const REFRESH_MS = 260;
/** A deposit already shown keeps its place unless a clearly better one turns up. */
const INCUMBENT = 1.5;
const FADE_MS = 220;
/** An unsurveyed rock on screen shows its surface mineral, but ranks under any surveyed ore. */
const UNSURVEYED_WORTH = 0.3;
/** Surge rocks and probed deposits call the crew together, so they always take a place first. */
const SUMMONS_SCORE = 1e6;

interface Candidate {
  roid: Roid;
  material: AsteroidMaterial;
  score: number;
  worth: number;
}

interface Deposit {
  roid: Roid;
  material: AsteroidMaterial;
  /** Ore in the merged cluster, which sizes the gem. */
  worth: number;
  chosen: boolean;
  alpha: number;
}

export interface RadarMarkArea {
  x: number;
  y: number;
  r: number;
}

interface DepositView {
  center: Position;
  worldRadius: number;
  /** Radar pixels per world unit. */
  scale: number;
  cx: number;
  cy: number;
  compact: boolean;
  scanners: ReturnType<typeof activeScanners>;
  explored: (position: Position) => boolean;
  /** World half-extents of the playfield on screen. */
  view: { halfWidth: number; halfHeight: number };
}

/**
 * The radar's second tier: the few deposits most worth flying to, chosen by ore and nearness,
 * with neighbours merged into one larger gem. Everything else stays in the haze.
 */
export class RadarDeposits {
  private readonly shown = new Map<string, Deposit>();
  private readonly candidates: Candidate[] = [];
  private chosenAt = Number.NEGATIVE_INFINITY;
  private drawnAt = 0;

  reset(): void {
    this.shown.clear();
    this.chosenAt = Number.NEGATIVE_INFINITY;
  }

  /** `reserved` are the first-tier marks; a gem under one fades out rather than crowd it. */
  draw(
    ctx: CanvasRenderingContext2D,
    roids: readonly Roid[],
    view: DepositView,
    reserved: readonly RadarMarkArea[],
    now: number
  ): void {
    if (now - this.chosenAt > REFRESH_MS || now < this.chosenAt) {
      this.choose(roids, view);
      this.chosenAt = now;
    }
    const step = Math.max(0, Math.min(1, (now - this.drawnAt) / FADE_MS));
    this.drawnAt = now;
    for (const [id, deposit] of this.shown) {
      const { roid } = deposit;
      const x = view.cx + (roid.position.x - view.center.x) * view.scale;
      const y = view.cy + (roid.position.y - view.center.y) * view.scale;
      const size = gemSize(deposit.worth, view.compact);
      const reach = Math.hypot(x - view.cx, y - view.cy) + size;
      const gone = roid.health <= 0 || !deposit.chosen || reach > view.worldRadius * view.scale;
      deposit.alpha = Math.max(0, Math.min(1, deposit.alpha + (gone ? -step : step)));
      if (gone && deposit.alpha <= 0) {
        this.shown.delete(id);
        continue;
      }
      let clear = 1;
      for (const area of reserved) {
        const gap = Math.hypot(x - area.x, y - area.y) - area.r - size;
        clear = Math.min(clear, Math.max(0, Math.min(1, (gap + 1) / 4)));
      }
      const alpha = deposit.alpha * clear;
      if (alpha <= 0) {
        continue;
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      if (roid.surge === true) {
        drawRing(ctx, x, y, size + 3.5, PALETTE.SURGE, 1.5);
      }
      if (roid.probe && roid.probe.health > 0) {
        const age = Math.max(0, Date.now() - roid.probe.attachedAt);
        const phase = (age % SURVEY_PROBE.PULSE_MS) / SURVEY_PROBE.PULSE_MS;
        drawRing(ctx, x, y, size + 2 + phase * 5, hexToRgba(PALETTE.LOCAL, 1 - phase), 1.5);
      }
      drawGemMark(ctx, x, y, size, deposit.material);
      ctx.restore();
    }
  }

  private choose(roids: readonly Roid[], view: DepositView): void {
    const { candidates } = this;
    candidates.length = 0;
    for (const roid of roids) {
      const candidate = this.appraise(roid, view);
      if (candidate) {
        candidates.push(candidate);
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.roid.id.localeCompare(b.roid.id));
    const scanning = view.scanners.length > 0;
    const cap = view.compact
      ? scanning
        ? CAP.scanPhone
        : CAP.phone
      : scanning
        ? CAP.scanDesktop
        : CAP.desktop;
    const merge = MERGE_PX[view.compact ? 'phone' : 'desktop'] / view.scale;
    for (const deposit of this.shown.values()) {
      deposit.chosen = false;
    }
    const leads: Deposit[] = [];
    for (const { roid, material, worth } of candidates) {
      const near = leads.find(
        (lead) =>
          Math.hypot(
            lead.roid.position.x - roid.position.x,
            lead.roid.position.y - roid.position.y
          ) < merge
      );
      if (near !== undefined) {
        near.worth += worth;
        continue;
      }
      if (leads.length >= cap) {
        continue;
      }
      const deposit = this.shown.get(roid.id) ?? {
        roid,
        material,
        worth,
        chosen: true,
        alpha: 0,
      };
      deposit.roid = roid;
      deposit.material = material;
      deposit.worth = worth;
      deposit.chosen = true;
      this.shown.set(roid.id, deposit);
      leads.push(deposit);
    }
  }

  /** What one rock is worth showing, or null when the pilot cannot know its mineral. */
  private appraise(roid: Roid, view: DepositView): Candidate | null {
    const dx = roid.position.x - view.center.x;
    const dy = roid.position.y - view.center.y;
    const distance = Math.hypot(dx, dy);
    if (
      !(distance < view.worldRadius) ||
      !(roid.health > 0) ||
      !isAsteroidLit(roid) ||
      !view.explored(roid.position)
    ) {
      return null;
    }
    const surveyed = roid.surveyedBy !== undefined && roid.surveyedBy.length > 0;
    let material: AsteroidMaterial | undefined;
    let worth = oreYield({ size: roid.r });
    if (surveyed) {
      material = oreResource(roid) ?? undefined;
    } else {
      for (const scanner of view.scanners) {
        material ??= scannedMaterial(scanner, roid);
      }
      if (
        material === undefined &&
        Math.abs(dx) <= view.view.halfWidth &&
        Math.abs(dy) <= view.view.halfHeight
      ) {
        material = roid.material;
        worth *= UNSURVEYED_WORTH;
      }
    }
    if (material === undefined) {
      return null;
    }
    let score = worth * (1 - (0.7 * distance) / view.worldRadius);
    if (this.shown.get(roid.id)?.chosen === true) {
      score *= INCUMBENT;
    }
    if (roid.surge === true || (roid.probe && roid.probe.health > 0)) {
      score += SUMMONS_SCORE;
    }
    return { roid, material, score, worth };
  }
}

/** A gem grows with the ore under it, by its cube root so a rich cluster stays a mark, not a blot. */
function gemSize(worth: number, compact: boolean): number {
  const size = 4.2 + Math.cbrt(Math.max(0, worth)) * 0.46;
  return Math.min(compact ? 7 : 8.4, Math.max(compact ? 5.2 : 5.4, size));
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ink: string,
  width: number
): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.stroke();
}
