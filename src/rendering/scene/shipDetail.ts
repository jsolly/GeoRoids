/**
 * Painted surface detail for the hero hulls: the plates, cuts, coats and lettering of
 * `shipLivery.ts` laid over the models of `shipModels.ts` straight down, in the same outline
 * units. The WebGL2 hero pass (`heroHulls.ts`) samples it per pixel, so markings stay crisp
 * where geometry that thin would shimmer.
 *
 * Everything is a fixed drawing plus hashed grain, so a hull always looks the same. The kit's
 * own plating carries its marks whatever is fitted; the wings or sponsons and the drive bring
 * theirs, and soot gathers wherever the fitted bells and guns are. The Canvas 2D twin lays the same
 * drawing over its facets (`hullDecal.ts`).
 */

import type { MeshEntry, ShipFit } from './meshes';
import type { Point2 } from './meshGeometry';
import { CABIN } from './shipLight';
import { COATS, type Coat, type Marks, type Plate, type Shape, shipMarks } from './shipLivery';
import { shipBells, shipGun } from './shipMounts';

/** Half the side of the square a model's maps cover, in model units: its reach plus a margin. */
export const SHIP_DETAIL_REACH = 1.05;

type Lamp = readonly [x: number, y: number, reach: number];
export interface ShipLamps {
  /** Engine bells and guns: place and the reach of their light on the hull, in model units. */
  readonly bells: readonly Lamp[];
  readonly guns: readonly Lamp[];
  /** The lamp over the seat under the glass (`CABIN`). */
  readonly seat: Lamp;
}

/** Where a kit's fire marks and lights its plating, around the fitted bells and guns. */
const FIRE = {
  scout: {
    /** Reach of each bell's light, spine first, and its soot: how far ahead, how wide, how deep. */
    bells: [0.46, 0.38, 0.38],
    bellSoot: { ahead: 0.08, radius: [0.26, 0.2], depth: 0.5 },
    /** The muzzle flash's light sits ahead of the barrel and a little inboard. */
    gun: { ahead: 0.09, inboard: 0.005, reach: 0.26 },
    gunSoot: { ahead: -0.03, radius: 0.07 },
  },
  hauler: {
    bells: [0.52, 0.52],
    bellSoot: { ahead: 0.12, radius: [0.3], depth: 0.55 },
    gun: { ahead: 0.1, inboard: 0.055, reach: 0.34 },
    gunSoot: { ahead: 0, radius: 0.09 },
  },
} as const;

function fitOf(entry: MeshEntry): ShipFit {
  if (!entry.ship) {
    throw new Error(`${entry.id} is not a crew hull`);
  }
  return entry.ship;
}

/** Where a hull's bells and guns throw light on it, in its normalized model units. */
export function shipLamps(entry: MeshEntry): ShipLamps {
  const { kitId, loadout } = fitOf(entry);
  const fire = FIRE[kitId];
  const unit = entry.sourceScale;
  const lamp = (x: number, y: number, radius: number): Lamp => [x * unit, y * unit, radius * unit];
  const { f, p } = shipGun(kitId, loadout);
  const { ahead, inboard, reach } = fire.gun;
  return {
    bells: shipBells(kitId, loadout).map((bell, i) =>
      lamp(bell.f, bell.p, fire.bells[i] ?? fire.bells[0])
    ),
    guns: [1, -1].map((side) => lamp(f + ahead, (p - inboard) * side, reach)),
    seat: lamp(...CABIN.seat[kitId]),
  };
}

type Layer = CanvasRenderingContext2D;

/** Everything painted on a ship as it is fitted, with the soot of its own bells and guns. */
type Paintwork = { readonly [K in keyof Marks]-?: NonNullable<Marks[K]> };

function paintworkOf({ kitId, loadout }: ShipFit): Paintwork {
  const sources = shipMarks(kitId, loadout);
  const { bellSoot, gunSoot } = FIRE[kitId];
  const gun = shipGun(kitId, loadout);
  return {
    plates: sources.flatMap((marks) => marks.plates ?? []),
    cuts: sources.flatMap((marks) => marks.cuts ?? []),
    seams: sources.flatMap((marks) => marks.seams ?? []),
    vents: sources.flatMap((marks) => marks.vents ?? []),
    rivets: sources.flatMap((marks) => marks.rivets ?? []),
    hazard: sources.flatMap((marks) => marks.hazard ?? []),
    numbers: sources.flatMap((marks) => marks.numbers ?? []),
    soot: [
      ...sources.flatMap((marks) => marks.soot ?? []),
      ...shipBells(kitId, loadout)
        .filter((bell) => bell.p >= 0)
        .map(
          ({ f, p }, i) =>
            [f + bellSoot.ahead, p, bellSoot.radius[i] ?? 0.2, bellSoot.depth] as const
        ),
      [gun.f + gunSoot.ahead, gun.p, gunSoot.radius, 0.5],
    ],
  };
}

/** Widths and tones of the drawn line work, in outline units and 0..255 (128 leaves the paint alone). */
const LINE = {
  /** The cut between two sections of the hull, and the finer one round each plate. */
  cut: 0.018,
  cutTone: 22,
  plateCut: 0.012,
  seam: 0.008,
  seamTone: 50,
  rivetPitch: 0.055,
} as const;

/** Paint one grey layer in outline units and return its pixels. */
function layer(size: number, unit: number, ground: number, paint: (c: Layer) => void): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) {
    throw new Error('Ship markings need a 2D canvas');
  }
  c.fillStyle = grey(ground);
  c.fillRect(0, 0, size, size);
  const scale = (size * unit) / (2 * SHIP_DETAIL_REACH);
  c.setTransform(scale, 0, 0, scale, size / 2, size / 2);
  paint(c);
  return c.getImageData(0, 0, size, size);
}

function grey(tone: number, alpha = 1): string {
  return `rgba(${tone},${tone},${tone},${alpha})`;
}

/** Run a drawing on the port side, then mirrored on the starboard. */
function bothSides(c: Layer, paint: (side: 1 | -1) => void): void {
  paint(1);
  c.save();
  c.scale(1, -1);
  paint(-1);
  c.restore();
}

function trace(c: Layer, shape: Shape): void {
  c.beginPath();
  if (typeof shape[0] === 'number') {
    const [x0, y0, x1, y1] = shape as readonly [number, number, number, number];
    c.rect(x0, y0, x1 - x0, y1 - y0);
    return;
  }
  for (const [x, y] of shape as readonly Point2[]) {
    c.lineTo(x, y);
  }
  c.closePath();
}

function stroke(
  c: Layer,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  width: number,
  style: string
): void {
  c.strokeStyle = style;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1, y1);
  c.stroke();
}

/** Every plate, filled by `fill` (undefined skips it) and ringed by its cut when `ring` gives one a style. */
function paintPlates(
  c: Layer,
  plates: readonly Plate[],
  fill: (plate: Plate) => string | undefined,
  ring?: string
): void {
  bothSides(c, (side) => {
    for (const plate of plates) {
      if (plate.side !== undefined && plate.side !== side) {
        continue;
      }
      const style = fill(plate);
      if (style === undefined) {
        continue;
      }
      trace(c, plate.at);
      c.fillStyle = style;
      c.fill();
      const cut = plate.cut ?? LINE.plateCut;
      if (ring !== undefined && cut > 0) {
        c.strokeStyle = ring;
        c.lineWidth = cut;
        c.stroke();
      }
    }
  });
}

/** Each rivet's place along a row. */
function eachRivet(
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  visit: (x: number, y: number) => void
): void {
  const count = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / LINE.rivetPitch));
  for (let i = 0; i <= count; i++) {
    visit(x0 + ((x1 - x0) * i) / count, y0 + ((y1 - y0) * i) / count);
  }
}

function dot(c: Layer, x: number, y: number, radius: number, style: string): void {
  c.fillStyle = style;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fill();
}

/** The slats of a vent, each as a rectangle. */
function eachSlat(
  [x0, y0, x1, y1, n]: readonly [number, number, number, number, number],
  visit: (slat: readonly [number, number, number, number]) => void
): void {
  const pitch = (x1 - x0) / n;
  for (let i = 0; i < n; i++) {
    visit([x0 + (i + 0.2) * pitch, y0, x0 + (i + 0.8) * pitch, y1]);
  }
}

/** Value: plate tones, soot, and every line cut into the skin. */
function paintTone(c: Layer, work: Paintwork): void {
  paintPlates(
    c,
    work.plates,
    (plate) => grey(Math.min(255, 128 * (plate.tone ?? 1))),
    grey(LINE.cutTone)
  );
  bothSides(c, () => {
    for (const [x, y, radius, depth] of work.soot) {
      const smudge = c.createRadialGradient(x, y, radius * 0.15, x, y, radius);
      smudge.addColorStop(0, grey(24, depth));
      smudge.addColorStop(1, grey(24, 0));
      c.fillStyle = smudge;
      c.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    }
    for (const seam of work.seams) {
      stroke(c, seam, LINE.seam, grey(LINE.seamTone, 0.85));
    }
    for (const cut of work.cuts) {
      stroke(c, cut, LINE.cut, grey(LINE.cutTone));
    }
    for (const vent of work.vents) {
      eachSlat(vent, (slat) => {
        trace(c, slat);
        c.fillStyle = grey(6);
        c.fill();
      });
    }
    for (const row of work.rivets) {
      eachRivet(row, (x, y) => {
        dot(c, x + 0.003, y + 0.003, 0.009, grey(48));
        dot(c, x, y, 0.005, grey(210));
      });
    }
  });
}

/** Height, 128 level with the skin: proud plates, cuts, seams and louvres sunk between them. */
function paintHeight(c: Layer, work: Paintwork): void {
  paintPlates(c, work.plates, ({ lift = 0 }) => grey(128 + 90 * lift), grey(20));
  bothSides(c, () => {
    for (const seam of work.seams) {
      stroke(c, seam, LINE.seam, grey(70));
    }
    for (const cut of work.cuts) {
      stroke(c, cut, LINE.cut, grey(20));
    }
    for (const vent of work.vents) {
      eachSlat(vent, (slat) => {
        trace(c, slat);
        c.fillStyle = grey(10);
        c.fill();
      });
    }
    for (const row of work.rivets) {
      eachRivet(row, (x, y) => dot(c, x, y, 0.007, grey(230)));
    }
  });
}

/** How much of `coat` each place wears; a plate in any coat covers the ones under it. */
function paintCoat(c: Layer, work: Paintwork, coat: Coat): void {
  paintPlates(c, work.plates, (plate) =>
    plate.coat === undefined ? undefined : grey(plate.coat === coat ? 255 : 0)
  );
  bothSides(c, () => {
    for (const bar of work.hazard) {
      trace(c, bar);
      c.fillStyle = grey(coat === 'amber' ? 255 : 0);
      c.fill();
      paintHazardGaps(c, bar, grey(coat === 'black' ? 255 : 0));
    }
  });
  c.fillStyle = grey(coat === 'cream' ? 255 : 0);
  paintNumbers(c, work.numbers);
}

/** The digits of the hull number, 07, as block bars in a cell 0.55 wide and 1 high. */
const DIGIT_BARS: readonly (readonly (readonly [number, number, number, number])[])[] = [
  [
    [0, 0, 0.17, 1],
    [0.38, 0, 0.55, 1],
    [0, 0, 0.55, 0.17],
    [0, 0.83, 0.55, 1],
  ],
  [
    [0, 0, 0.55, 0.17],
    [0.38, 0, 0.55, 1],
  ],
];

/** Hull numbers, read along the hull toward its nose: the same way up on both sides, never mirrored. */
function paintNumbers(c: Layer, numbers: Paintwork['numbers']): void {
  for (const [x, y, height] of numbers) {
    for (const side of [y, -y]) {
      DIGIT_BARS.forEach((bars, digit) => {
        for (const [x0, y0, x1, y1] of bars) {
          c.fillRect(
            x + (digit * 0.75 + x0) * height,
            side + (y0 - 0.5) * height,
            (x1 - x0) * height,
            (y1 - y0) * height
          );
        }
      });
    }
  }
}

/** Slanted gaps across a hazard bar, clipped to it. */
function paintHazardGaps(
  c: Layer,
  bar: readonly [number, number, number, number],
  style: string
): void {
  const [x0, y0, x1, y1] = bar;
  c.save();
  trace(c, bar);
  c.clip();
  const along = x1 - x0 > y1 - y0;
  const pitch = 0.075;
  const from = along ? x0 : y0;
  const to = along ? x1 : y1;
  for (let at = from - pitch; at < to + pitch; at += pitch) {
    stroke(
      c,
      along ? [at, y0 - 0.01, at + 0.05, y1 + 0.01] : [x0 - 0.01, at, x1 + 0.01, at + 0.05],
      0.034,
      style
    );
  }
  c.restore();
}
/** Smooth hashed grain in 0..1: weathering that is the same on every hull and machine. */
function grain(x: number, y: number): number {
  const at = (column: number, row: number) => {
    let h = Math.imul(column, 374761393) + Math.imul(row, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
  const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** The two painted maps of a hull, `size` texels square: RGBA rows from -y to +y. */
export interface ShipPaint {
  /** Tone (128 leaves the paint alone), height (128 is the skin), grain, the pilot's colour. */
  readonly detail: ImageData;
  /** Cream paint, bare steel, amber, black. */
  readonly coats: ImageData;
}

export function paintShipDetail(entry: MeshEntry, size: number): ShipPaint {
  const work = paintworkOf(fitOf(entry));
  const unit = entry.sourceScale;
  const height = layer(size, unit, 128, (c) => paintHeight(c, work)).data;
  const coat = Object.fromEntries(
    COATS.map((id) => [id, layer(size, unit, 0, (c) => paintCoat(c, work, id)).data])
  ) as Record<Coat, ImageData['data']>;
  const detail = layer(size, unit, 128, (c) => paintTone(c, work));
  const coats = new ImageData(size, size);
  const tone = detail.data;
  const worn = coats.data;
  for (let i = 0; i < tone.length; i += 4) {
    const texel = i / 4;
    const x = texel % size;
    const y = Math.floor(texel / size);
    // Streaks run along the hull, with a finer mottle over them.
    const wear = grain(x / 34, y / 5) * 0.6 + grain(x / 7 + 90, y / 7) * 0.4;
    tone[i] = (tone[i] as number) * (0.86 + 0.28 * wear);
    tone[i + 1] = height[i] as number;
    tone[i + 2] = 255 * wear;
    tone[i + 3] = coat.crew[i] as number;
    // Loose paint chips where the grain runs thin.
    const chip = wear < 0.22 ? 0.4 : 1;
    worn[i] = (coat.cream[i] as number) * chip;
    worn[i + 1] = coat.steel[i] as number;
    worn[i + 2] = (coat.amber[i] as number) * chip;
    worn[i + 3] = coat.black[i] as number;
  }
  return { detail, coats };
}
