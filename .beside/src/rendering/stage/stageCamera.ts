/**
 * The menu stage's perspective camera (art canon, "Menu stage"). World axes are
 * the play axes: x east, y south (screen down in play), z up toward a viewer
 * looking straight down. Matrices are column-major, as WebGL reads them, and
 * the Canvas 2D twin projects with the very same matrix, so both backends put
 * every vertex on the same pixel.
 */

type Mat4 = Float32Array;

export interface StagePose {
  /** Point the camera looks at. */
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
  /** 0 looks north from the south; positive swings the camera toward the east. */
  readonly azimuth: number;
  /** Angle above the floor plane: canon range 20° to 70° on the stage, 90° at the play handoff. */
  readonly elevation: number;
  readonly distance: number;
  /** Vertical field of view in radians. */
  readonly fov: number;
  /** Where the target lands on screen, as a share of the viewport from its top-left corner. */
  readonly anchorX: number;
  readonly anchorY: number;
}

export interface StageView {
  readonly viewProjection: Mat4;
  readonly eye: readonly [number, number, number];
  /** Pixels per world unit at one unit of view depth (the projection's focal length in pixels). */
  readonly focalPx: number;
  readonly width: number;
  readonly height: number;
  /** The CSS pixel the camera looks straight at. */
  readonly centre: { readonly x: number; readonly y: number };
  /**
   * Column-major 3×3 taking a world normal into the light frame: x camera right, y screen
   * down, z toward the camera. The shading model's key, fill and rim are fixed in that frame,
   * so the stage is lit from the viewer's upper left as play is; straight overhead with north
   * up (the play camera) it is the identity, and stage and play light agree exactly.
   */
  readonly lightFrame: Float32Array;
}

const NEAR = 4;
const FAR = 9000;

function multiply(a: Mat4, b: Mat4, out: Mat4): Mat4 {
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += (a[k * 4 + row] as number) * (b[column * 4 + k] as number);
      }
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** The camera's view and projection for one frame on a `width` by `height` CSS-pixel viewport. */
export function stageView(pose: StagePose, width: number, height: number): StageView {
  const ce = Math.cos(pose.elevation);
  const se = Math.sin(pose.elevation);
  const sa = Math.sin(pose.azimuth);
  const ca = Math.cos(pose.azimuth);
  const eye = [
    pose.targetX + pose.distance * sa * ce,
    pose.targetY + pose.distance * ca * ce,
    pose.targetZ + pose.distance * se,
  ] as const;
  // Forward f points from the eye to the target; right r stays in the floor plane, so a camera
  // straight overhead still has north up, exactly as the play camera does.
  const f = [-sa * ce, -ca * ce, -se] as const;
  const r = [ca, -sa, 0] as const;
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
  const view = new Float32Array(16);
  view[0] = r[0];
  view[4] = r[1];
  view[8] = r[2];
  view[1] = u[0] as number;
  view[5] = u[1] as number;
  view[9] = u[2] as number;
  view[2] = -f[0];
  view[6] = -f[1];
  view[10] = -f[2];
  view[12] = -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]);
  view[13] = -((u[0] as number) * eye[0] + (u[1] as number) * eye[1] + (u[2] as number) * eye[2]);
  view[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
  view[15] = 1;

  const aspect = width / Math.max(1, height);
  const focal = 1 / Math.tan(pose.fov / 2);
  const projection = new Float32Array(16);
  projection[0] = focal / aspect;
  projection[5] = focal;
  // Lens shift: the target lands on the anchor instead of the viewport centre.
  projection[8] = -(pose.anchorX * 2 - 1);
  projection[9] = pose.anchorY * 2 - 1;
  projection[10] = (FAR + NEAR) / (NEAR - FAR);
  projection[11] = -1;
  projection[14] = (2 * FAR * NEAR) / (NEAR - FAR);
  const lightFrame = Float32Array.of(
    r[0],
    -(u[0] as number),
    -f[0],
    r[1],
    -(u[1] as number),
    -f[1],
    r[2],
    -(u[2] as number),
    -f[2]
  );
  return {
    viewProjection: multiply(projection, view, new Float32Array(16)),
    lightFrame,
    eye,
    focalPx: (focal * height) / 2,
    width,
    height,
    centre: { x: pose.anchorX * width, y: pose.anchorY * height },
  };
}

export interface Projected {
  x: number;
  y: number;
  /** View depth (clip w): larger is farther; at or below zero the point is behind the eye. */
  depth: number;
}

/** CSS-pixel position of a world point, the same transform the WebGL2 stage applies. */
export function projectPoint(
  view: StageView,
  x: number,
  y: number,
  z: number,
  out: Projected
): Projected {
  const m = view.viewProjection;
  const cx = (m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number);
  const cy = (m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number);
  const cw =
    (m[3] as number) * x + (m[7] as number) * y + (m[11] as number) * z + (m[15] as number);
  out.depth = cw;
  const w = Math.max(cw, 1e-6);
  out.x = ((cx / w) * 0.5 + 0.5) * view.width;
  out.y = (0.5 - (cy / w) * 0.5) * view.height;
  return out;
}

/**
 * World point at view depth `depth` on the ray through viewport point (`sx`, `sy`), given as
 * shares of the viewport from its top-left corner: the inverse of `projectPoint` for `pose`.
 */
export function stageRayPoint(
  pose: StagePose,
  width: number,
  height: number,
  sx: number,
  sy: number,
  depth: number
): [number, number, number] {
  const ce = Math.cos(pose.elevation);
  const se = Math.sin(pose.elevation);
  const sa = Math.sin(pose.azimuth);
  const ca = Math.cos(pose.azimuth);
  const f = [-sa * ce, -ca * ce, -se] as const;
  const r = [ca, -sa, 0] as const;
  const u = [
    f[1] * r[2] - f[2] * r[1],
    f[2] * r[0] - f[0] * r[2],
    f[0] * r[1] - f[1] * r[0],
  ] as const;
  const aspect = width / Math.max(1, height);
  const focal = 1 / Math.tan(pose.fov / 2);
  const across = ((sx * 2 - 1 - (pose.anchorX * 2 - 1)) * depth * aspect) / focal;
  const up = ((1 - sy * 2 + (pose.anchorY * 2 - 1)) * depth) / focal;
  return [
    pose.targetX - f[0] * pose.distance + r[0] * across + u[0] * up + f[0] * depth,
    pose.targetY - f[1] * pose.distance + r[1] * across + u[1] * up + f[1] * depth,
    pose.targetZ - f[2] * pose.distance + r[2] * across + u[2] * up + f[2] * depth,
  ];
}
