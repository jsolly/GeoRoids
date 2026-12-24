import { oreResource, oreYield } from '../../../shared/economy';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { SURVEY_PROBE } from '../../../shared/surveyProbe';
import { type activeScanners, scannedMaterial } from '../../../shared/surveyScan';
import type { AsteroidMaterial, Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import type { Roid } from '../../entities/roid/Roid';
import { hexToRgba } from '../../utils/colorUtils';
import { drawGemMark, MAP_KEYLINE } from './mapGlyphs';

/** How many deposits wear a gem at once; a running Mineral Scan reveals a few more. */
const GEMS = { desktop: 6, phone: 3, scanDesktop: 9, scanPhone: 5 } as const;
/** A gem this close to a richer one on the dial stays a dot, so gems never pile up. */
const GEM_SPACING_PX = 17;
/** The choice of gems is remade a few times a second; the marks themselves move every frame. */
const REFRESH_MS = 260;
/** A deposit already wearing a gem keeps it unless a clearly better one turns up. */
const INCUMBENT = 1.5;
/** A dot grows into its gem, and a gem back into its dot, over this long. */
const GROW_MS = 220;
/** Surge rocks and probed deposits call the crew together, so they always take a gem first. */
const SUMMONS_SCORE = 1e6;

/** A dot grows with its rock, between a fragment's and a colossal rock's. */
const DOT = { least: 1.6, perUnit: 0.031, most: 5 } as const;
/** The minerals' inks a shade deeper: a few pixels of the pale ones all read as white. */
const DOT_INK: Record<AsteroidMaterial, string> = {
  ice: '#67E8F9',
  metal: '#FACC15',
  rubble: '#FB923C',
  crystal: '#C084FC',
};
const BARE_INK = '#A9B8CF';

export interface RadarMarkArea {
  x: number;
  y: number;
  r: number;
}

export interface RadarBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface RockView {
  center: Position;
  worldRadius: number;
  /** Radar pixels per world unit. */
  scale: number;
  cx: number;
  cy: number;
  radius: number;
  compact: boolean;
  scanners: ReturnType<typeof activeScanners>;
  /** The stretch of the world on screen. */
  screen: RadarBounds;
  /** Rocks that already stand on the dial as a red triangle. */
  called: ReadonlySet<string>;
}

interface Gem {
  material: AsteroidMaterial;
  worth: number;
  chosen: boolean;
  /** 0..1 grown out of the rock's dot. */
  grown: number;
}

interface Dot {
  x: number;
  y: number;
  r: number;
}

/** What the dial last painted: every rock on it, and how many of those are on the screen. */
interface RadarCount {
  rocks: number;
  onScreen: number;
}

/**
 * The radar's rocks. Every rock in range, and every rock on screen whether in range or not, is one
 * crisp dot in its mineral's color, sized by the rock. The few known deposits most worth flying to
 * wear a gem in place of their dot. A rock near a first-tier mark steps aside to its rim, so nothing
 * on screen is ever missing from the dial.
 */
export class RadarRocks {
  private readonly gems = new Map<string, Gem>();
  private readonly dots = new Map<string, Dot[]>();
  private chosenAt = Number.NEGATIVE_INFINITY;
  private drawnAt = 0;

  reset(): void {
    this.gems.clear();
    this.dots.clear();
    this.chosenAt = Number.NEGATIVE_INFINITY;
  }

  /** `reserved` are the first-tier marks and your own arrow. */
  draw(
    ctx: CanvasRenderingContext2D,
    roids: readonly Roid[],
    view: RockView,
    reserved: readonly RadarMarkArea[],
    now: number
  ): RadarCount {
    if (now - this.chosenAt > REFRESH_MS || now < this.chosenAt) {
      this.choose(roids, view);
      this.chosenAt = now;
    }
    const step = Math.max(0, Math.min(1, (now - this.drawnAt) / GROW_MS));
    this.drawnAt = now;
    for (const [id, gem] of this.gems) {
      gem.grown = Math.max(0, Math.min(1, gem.grown + (gem.chosen ? step : -step)));
      if (!gem.chosen && gem.grown <= 0) {
        this.gems.delete(id);
      }
    }
    for (const dots of this.dots.values()) {
      dots.length = 0;
    }
    const count: RadarCount = { rocks: 0, onScreen: 0 };
    const cut: Array<Dot & { material: AsteroidMaterial }> = [];
    for (const roid of roids) {
      if (!(roid.health > 0) || !isAsteroidLit(roid)) {
        continue;
      }
      const seen = onScreen(roid, view.screen);
      const dx = roid.position.x - view.center.x;
      const dy = roid.position.y - view.center.y;
      if (!seen && Math.hypot(dx, dy) > view.worldRadius) {
        continue;
      }
      count.rocks += 1;
      count.onScreen += seen ? 1 : 0;
      if (view.called.has(roid.id)) {
        continue;
      }
      const gem = this.gems.get(roid.id);
      const dot = Math.min(DOT.most, DOT.least + roid.r * DOT.perUnit);
      const r = gem ? dot + (gemSize(gem.worth, view.compact) - dot) * gem.grown : dot;
      const at = placeRock(dx * view.scale, dy * view.scale, r, view, reserved);
      this.drawSummons(ctx, roid, at);
      if (gem) {
        cut.push({ ...at, material: gem.material });
        continue;
      }
      const ink = roid.material ? DOT_INK[roid.material] : BARE_INK;
      const group = this.dots.get(ink);
      if (group) {
        group.push(at);
      } else {
        this.dots.set(ink, [at]);
      }
    }
    this.drawDots(ctx);
    for (const { x, y, r, material } of cut) {
      drawGemMark(ctx, x, y, r, material);
    }
    return count;
  }

  /** A surge rock's steady ring, and a probed host's pulse. */
  private drawSummons(ctx: CanvasRenderingContext2D, roid: Roid, { x, y, r }: Dot): void {
    if (roid.surge === true) {
      drawRing(ctx, x, y, r + 3.5, PALETTE.SURGE);
    }
    if (roid.probe && roid.probe.health > 0) {
      const age = Math.max(0, Date.now() - roid.probe.attachedAt);
      const phase = (age % SURVEY_PROBE.PULSE_MS) / SURVEY_PROBE.PULSE_MS;
      drawRing(ctx, x, y, r + 2 + phase * 5, hexToRgba(PALETTE.LOCAL, 1 - phase));
    }
  }

  /** The dots in one pass: a shared dark keyline, a fill per mineral, and a lit upper-left glint. */
  private drawDots(ctx: CanvasRenderingContext2D): void {
    const all = [...this.dots.values()].flat();
    fillDiscs(ctx, all, MAP_KEYLINE, (dot) => ({ ...dot, r: dot.r + 1.1 }));
    for (const [ink, dots] of this.dots) {
      fillDiscs(ctx, dots, ink, (dot) => dot);
    }
    fillDiscs(ctx, all, 'rgba(255, 255, 255, 0.5)', ({ x, y, r }) => ({
      x: x - r * 0.3,
      y: y - r * 0.34,
      r: r * 0.36,
    }));
  }

  private choose(roids: readonly Roid[], view: RockView): void {
    for (const gem of this.gems.values()) {
      gem.chosen = false;
    }
    const candidates = roids
      .map((roid) => this.appraise(roid, view))
      .filter((candidate) => candidate !== null)
      .sort((a, b) => b.score - a.score || a.roid.id.localeCompare(b.roid.id));
    const scanning = view.scanners.length > 0;
    const most = view.compact
      ? scanning
        ? GEMS.scanPhone
        : GEMS.phone
      : scanning
        ? GEMS.scanDesktop
        : GEMS.desktop;
    const spacing = GEM_SPACING_PX / view.scale;
    const leads: Position[] = [];
    for (const { roid, material, worth } of candidates) {
      if (leads.length >= most) {
        return;
      }
      const { x, y } = roid.position;
      if (leads.some((lead) => Math.hypot(lead.x - x, lead.y - y) < spacing)) {
        continue;
      }
      leads.push(roid.position);
      const gem = this.gems.get(roid.id);
      if (gem) {
        Object.assign(gem, { material, worth, chosen: true });
      } else {
        this.gems.set(roid.id, { material, worth, chosen: true, grown: 0 });
      }
    }
  }

  /** What one rock's ore is worth showing, or null when the crew does not know it carries any. */
  private appraise(
    roid: Roid,
    view: RockView
  ): { roid: Roid; material: AsteroidMaterial; score: number; worth: number } | null {
    const distance = Math.hypot(roid.position.x - view.center.x, roid.position.y - view.center.y);
    if (!(distance < view.worldRadius) || !(roid.health > 0) || !isAsteroidLit(roid)) {
      return null;
    }
    let material: AsteroidMaterial | null | undefined;
    if (roid.surveyedBy !== undefined && roid.surveyedBy.length > 0) {
      material = oreResource(roid);
    } else {
      for (const scanner of view.scanners) {
        material ??= scannedMaterial(scanner, roid);
      }
    }
    if (!material) {
      return null;
    }
    const worth = oreYield({ size: roid.r });
    let score = worth * (1 - (0.7 * distance) / view.worldRadius);
    if (this.gems.get(roid.id)?.chosen === true) {
      score *= INCUMBENT;
    }
    if (roid.surge === true || (roid.probe && roid.probe.health > 0)) {
      score += SUMMONS_SCORE;
    }
    return { roid, material, score, worth };
  }
}

function onScreen({ position: { x, y }, r }: Roid, screen: RadarBounds): boolean {
  return x + r > screen.left && x - r < screen.right && y + r > screen.top && y - r < screen.bottom;
}

/** Where a rock's mark stands: its own place, off every first-tier mark and inside the glass. */
function placeRock(
  dx: number,
  dy: number,
  r: number,
  { cx, cy, radius }: Pick<RockView, 'cx' | 'cy' | 'radius'>,
  reserved: readonly RadarMarkArea[]
): Dot {
  const at = { x: cx + dx, y: cy + dy, r };
  for (const area of reserved) {
    const ox = at.x - area.x;
    const oy = at.y - area.y;
    const away = Math.hypot(ox, oy);
    const clear = area.r + r + 0.5;
    if (away < clear) {
      const bearing = away > 0.01 ? Math.atan2(oy, ox) : 0;
      at.x = area.x + Math.cos(bearing) * clear;
      at.y = area.y + Math.sin(bearing) * clear;
    }
  }
  const out = Math.hypot(at.x - cx, at.y - cy);
  const most = radius - r - 1;
  if (out > most) {
    at.x = cx + ((at.x - cx) / out) * most;
    at.y = cy + ((at.y - cy) / out) * most;
  }
  return at;
}

/** A gem grows with the ore under it, by its cube root so a rich rock stays a mark, not a blot. */
function gemSize(worth: number, compact: boolean): number {
  const size = 4.2 + Math.cbrt(Math.max(0, worth)) * 0.46;
  return Math.min(compact ? 7 : 8.4, Math.max(compact ? 5.2 : 5.4, size));
}

function fillDiscs(
  ctx: CanvasRenderingContext2D,
  dots: readonly Dot[],
  ink: string,
  shape: (dot: Dot) => Dot
): void {
  if (dots.length === 0) {
    return;
  }
  ctx.beginPath();
  for (const dot of dots) {
    const { x, y, r } = shape(dot);
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.fillStyle = ink;
  ctx.fill();
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ink: string
): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
