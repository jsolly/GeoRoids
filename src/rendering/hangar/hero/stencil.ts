/** Block lettering for hull numbers and part marks. */

import { add, cross, HERO, type HeroMaterial, type Solid, scaleOf, unit, type Vec3 } from './solid';

/** Block type on a 3 by 5 grid, for hull numbers. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  A: ['111', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
  G: ['111', '100', '101', '101', '111'],
  O: ['111', '101', '101', '101', '111'],
  P: ['111', '101', '111', '100', '100'],
  R: ['110', '101', '110', '101', '101'],
  S: ['111', '100', '111', '001', '111'],
  T: ['111', '010', '010', '010', '010'],
  Y: ['101', '101', '111', '010', '010'],
  '-': ['000', '000', '111', '000', '000'],
  ' ': ['000', '000', '000', '000', '000'],
};

/**
 * Stencil `text` on a surface facing `normal`, from its top corner `start`,
 * reading along `along`, `height` tall. In a mirrored frame the line runs back
 * from its far end, so both sides of a hull read correctly.
 */
export function stencilText(
  s: Solid,
  text: string,
  start: Vec3,
  along: Vec3,
  normal: Vec3,
  height: number,
  material: HeroMaterial = HERO.stencil
): void {
  const cell = height / 5;
  const reach = (text.length * 4 - 1) * cell;
  const u = unit(along);
  const down = unit(cross(u, normal));
  const from = s.mirrored ? add(start, u, reach) : start;
  const run = s.mirrored ? scaleOf(u, -1) : u;
  for (const [index, letter] of [...text].entries()) {
    const rows = GLYPHS[letter];
    if (!rows) {
      throw new Error(`No stencil for "${letter}"`);
    }
    for (const [row, bits] of rows.entries()) {
      for (let column = 0; column < 3; column++) {
        if (bits[column] === '1') {
          const x = (index * 4 + column + 0.5) * cell;
          const at = add(add(from, run, x), down, (row + 0.5) * cell);
          s.mark(at, u, normal, [cell * 1.02, cell * 1.02], material);
        }
      }
    }
  }
}
