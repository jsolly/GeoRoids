import { oreResource, oreYield } from '../../../shared/economy';
import { isAsteroidLit } from '../../../shared/glowtoy';
import { SURVEY_PROBE } from '../../../shared/surveyProbe';
import { type activeScanners, scannedMaterial } from '../../../shared/surveyScan';
import type { AsteroidMaterial, Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import type { Roid } from '../../entities/roid/Roid';
import { hexToRgba } from '../../utils/colorUtils';
import { drawGemMark } from './mapGlyphs';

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

/** A dot grows with its rock, between a fragment's and a colossal rock's; never past half a crew arrow. */
const DOT = {
  desktop: { least: 1.6, perUnit: 0.026, most: 4.2 },
  phone: { least: 1.3, perUnit: 0.02, most: 3.2 },
} as const;
/** A phone's dial shows every plain rock up to this range, in world units, and at twice it far fewer. */
const THIN_FROM = 500;
/** The share of plain rocks left out at the rim of a crowded dial that wide, falling to none at its middle. */
const THINNED = 0.9;
/** A phone's dial reads easily up to the first of these many rocks, and is crowded from the second. */
const CROWD = { from: 14, full: 40 } as const;
/** Dots with less than this between them run together into one patch. */
const TOUCHING_PX = 0.8;
/** The minerals' inks a shade deeper: a few pixels of the pale ones all read as white. */
const WANTED_INK: Record<AsteroidMaterial, string> = {
  ice: '#67E8F9',
  metal: '#FACC15',
  rubble: '#FB923C',
  crystal: '#C084FC',
};
/**
 * The same inks at two fifths of their strength over the dial's glass, mixed beforehand, so dots
 * that overlap are one flat shape and never brighter where they meet.
 */
const QUIET_INK: Record<AsteroidMaterial | 'bare', string> = {
  ice: '#2F6377',
  metal: '#6A5F2C',
  rubble: '#6A4A35',
  crystal: '#53477F',
  bare: '#4A5A72',
};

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
  /** The ore the crew's goal asks for: the only plain dots in full color. */
  wanted: AsteroidMaterial | null;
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

interface RockDot extends Dot {
  kind: AsteroidMaterial | 'bare';
}

/** What the dial last painted: every rock on it, and how many of those are on the screen. */
interface RadarCount {
  rocks: number;
  onScreen: number;
}

/**
 * The radar's rocks, the quietest thing on it. Every rock in range, and every rock on screen whether
 * in range or not, is a small flat dot in its mineral's color at two fifths of its strength, sized by
 * the rock; dots that touch run together into one patch in the color most of it has. Full color is
 * kept for the ore the crew's goal asks for, and for the few scanned deposits most worth flying to,
 * which wear a gem. A phone's dial has room for fewer: zoomed out over a crowded field, plain rocks off
 * the screen thin out toward its rim. A rock near a first-tier mark steps aside to the rim of its clearing, so nothing
 * on screen is ever missing from the dial.
 */
export class RadarRocks {
  private readonly gems = new Map<string, Gem>();
  private chosenAt = Number.NEGATIVE_INFINITY;
  private drawnAt = 0;

  reset(): void {
    this.gems.clear();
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
    const quiet: RockDot[] = [];
    const wanted: RockDot[] = [];
    const size = DOT[view.compact ? 'phone' : 'desktop'];
    const count: RadarCount = { rocks: 0, onScreen: 0 };
    const cut: Array<Dot & { material: AsteroidMaterial }> = [];
    const thin = view.compact ? THINNED * crowding(roids, view) : 0;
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
      const plain = !(
        seen ||
        this.gems.has(roid.id) ||
        view.called.has(roid.id) ||
        roid.surge === true ||
        roid.probe ||
        (view.wanted !== null && roid.material === view.wanted)
      );
      if (plain && lot(roid.id) > 1 - (thin * Math.hypot(dx, dy)) / view.worldRadius) {
        continue;
      }
      count.rocks += 1;
      count.onScreen += seen ? 1 : 0;
      if (view.called.has(roid.id)) {
        continue;
      }
      const gem = this.gems.get(roid.id);
      const dot = Math.min(size.most, size.least + roid.r * size.perUnit);
      const r = gem ? dot + (gemSize(gem.worth, view.compact) - dot) * gem.grown : dot;
      const at = placeRock(dx * view.scale, dy * view.scale, r, view, reserved);
      this.drawSummons(ctx, roid, at);
      if (gem) {
        cut.push({ ...at, material: gem.material });
        continue;
      }
      const kind = roid.material ?? 'bare';
      (kind === view.wanted ? wanted : quiet).push({ ...at, kind });
    }
    for (const patch of patches(quiet)) {
      fillPatch(ctx, patch, QUIET_INK[mostly(patch)]);
    }
    if (view.wanted !== null) {
      fillDiscs(ctx, wanted, WANTED_INK[view.wanted]);
    }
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

/** 0..1 how much too full a phone's dial would be with a dot for every rock in its range. */
function crowding(roids: readonly Roid[], { center, worldRadius }: RockView): number {
  const zoomedOut = Math.max(0, Math.min(1, worldRadius / THIN_FROM - 1));
  if (zoomedOut === 0) {
    return 0;
  }
  let inRange = 0;
  for (const { position } of roids) {
    inRange += Math.hypot(position.x - center.x, position.y - center.y) <= worldRadius ? 1 : 0;
  }
  const over = (inRange - CROWD.from) / (CROWD.full - CROWD.from);
  return zoomedOut * Math.max(0, Math.min(1, over));
}

/** A rock's own lot, 0..1, the same every frame: which of the plain ones a crowded dial leaves out. */
function lot(id: string): number {
  let sum = 7;
  for (let index = 0; index < id.length; index++) {
    sum = (sum * 31 + id.charCodeAt(index)) % 9973;
  }
  return sum / 9973;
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

/** The dots in groups that touch: a crowd of rocks is one place on the dial, not a heap of beads. */
function patches(dots: readonly RockDot[]): RockDot[][] {
  const left = new Set(dots);
  const found: RockDot[][] = [];
  for (const seed of dots) {
    if (!left.delete(seed)) {
      continue;
    }
    const patch = [seed];
    // It grows while it is walked, until no dot left over touches any in it.
    for (const dot of patch) {
      for (const other of left) {
        if (touching(dot, other)) {
          left.delete(other);
          patch.push(other);
        }
      }
    }
    found.push(patch);
  }
  return found;
}

function touching(a: Dot, b: Dot): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r + TOUCHING_PX;
}

/** What most of a patch is made of, by the ground each mineral covers. */
function mostly(patch: readonly RockDot[]): RockDot['kind'] {
  const ground = new Map<RockDot['kind'], number>();
  for (const { kind, r } of patch) {
    ground.set(kind, (ground.get(kind) ?? 0) + r * r);
  }
  return [...ground].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? 'bare';
}

/** One flat shape: the discs, and a bridge as wide as the smaller one between each two that touch. */
function fillPatch(ctx: CanvasRenderingContext2D, patch: readonly RockDot[], ink: string): void {
  fillDiscs(ctx, patch, ink);
  ctx.strokeStyle = ink;
  ctx.lineCap = 'butt';
  for (const [index, a] of patch.entries()) {
    for (const b of patch.slice(index + 1)) {
      if (touching(a, b)) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineWidth = Math.min(a.r, b.r) * 1.7;
        ctx.stroke();
      }
    }
  }
}

function fillDiscs(ctx: CanvasRenderingContext2D, dots: readonly Dot[], ink: string): void {
  if (dots.length === 0) {
    return;
  }
  ctx.beginPath();
  for (const { x, y, r } of dots) {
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
