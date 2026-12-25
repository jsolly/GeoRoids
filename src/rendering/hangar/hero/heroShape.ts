/** How every hero shape is laid out, whether modelled in Blender or built here. */

/**
 * Floats a corner takes: x, y, z, nx, ny, nz, material id plus tone, the
 * distance to the face's nearest hard edge, the open sky baked over the point,
 * the light its own lamps spill there, and the plate it lies on: how far along
 * and across it, its length and width (nothing where a face is left whole) and
 * how worn it is.
 */
export const HERO_FLOATS = 15;
/** Where the plate starts among them. */
export const PLATE_FLOATS = 10;

/** A finished shape: its corners, `HERO_FLOATS` each, and the three that make each triangle. */
export interface HeroShape {
  readonly vertices: Float32Array;
  readonly index: Uint32Array;
  /** How many corners, from the first, are lettering laid a hair off the skin; none if unsaid. */
  readonly marks?: number;
  /** Where in `index` the closed parts from Blender start, whose backs never show; nowhere if unsaid. */
  readonly closedFrom?: number;
}

/** Several shapes as one. */
export function joined(shapes: readonly HeroShape[]): HeroShape {
  const vertices = new Float32Array(shapes.reduce((sum, shape) => sum + shape.vertices.length, 0));
  const index = new Uint32Array(shapes.reduce((sum, shape) => sum + shape.index.length, 0));
  let [floats, end] = [0, 0];
  for (const shape of shapes) {
    const first = floats / HERO_FLOATS;
    index.set(
      shape.index.map((corner) => corner + first),
      end
    );
    vertices.set(shape.vertices, floats);
    floats += shape.vertices.length;
    end += shape.index.length;
  }
  return { vertices, index };
}
