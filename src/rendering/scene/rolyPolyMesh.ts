/**
 * The roly-poly's lit models: a shell of overlapping plates, walking, at each step of its curl, and
 * as a closed ball at each step of its roll. Every one is cut from the same bent back, so a curl
 * never changes its number of plates.
 *
 * Model axes: the animal faces +x, z is toward the viewer. A plate row lies at an angle from the
 * top of the back, `along`, and spans `across` from one flank to the other.
 */

import {
  addDome,
  addSheet,
  addSkirt,
  createMeshBuilder,
  MESH_FLOATS_PER_VERTEX,
  MESH_MATERIAL,
  type MeshBuilder,
  type Point2,
} from './meshGeometry';

/** From walking (first) toward the closed ball, which `ROLY_ROLLS` holds. */
export const ROLY_CURLS = [
  'roly-curl-0',
  'roly-curl-1',
  'roly-curl-2',
  'roly-curl-3',
  'roly-curl-4',
  'roly-curl-5',
  'roly-curl-6',
  'roly-curl-7',
] as const;
/** The same with the pale plates where the dark ones were, for a ball that stopped one plate round. */
export const ROLY_CURLS_TURNED = [
  'roly-turned-0',
  'roly-turned-1',
  'roly-turned-2',
  'roly-turned-3',
  'roly-turned-4',
  'roly-turned-5',
  'roly-turned-6',
  'roly-turned-7',
] as const;
/** The closed ball, rolled forward by equal steps of one `ROLL_REPEAT`. */
export const ROLY_ROLLS = [
  'roly-roll-0',
  'roly-roll-1',
  'roly-roll-2',
  'roly-roll-3',
  'roly-roll-4',
  'roly-roll-5',
  'roly-roll-6',
  'roly-roll-7',
  'roly-roll-8',
  'roly-roll-9',
  'roly-roll-10',
  'roly-roll-11',
  'roly-roll-12',
  'roly-roll-13',
  'roly-roll-14',
  'roly-roll-15',
] as const;
/** Every model of the animal. */
export const ROLY_MESHES = [...ROLY_CURLS, ...ROLY_CURLS_TURNED, ...ROLY_ROLLS] as const;
export type RolyMeshId = (typeof ROLY_MESHES)[number];

/** Plates round the closed ball; a walking body shows all but the one its head and tail close over. */
const PLATES = 8;
/** The turn (radians) from one plate of the ball to the next. */
export const PLATE = (Math.PI * 2) / PLATES;
/** Plates alternate between two tones, so the ball looks the same again after turning by two. */
export const ROLL_REPEAT = 2 * PLATE;
/** Faces of one plate from flank to flank: odd, so the middle one runs down the back. */
const ACROSS = 5;
/** How bright the two kinds of plate and the head are, and how much brighter a plate's worn edge. */
const TONE = { pale: 0.36, dark: 0.06, lip: 0.4, head: 0.8 } as const;
/** Drawn height of the relief against its true one: objects are shallow, their light is not. */
const RELIEF = 0.32;
/** How far the shell's lowest edge clears the sheet under it that casts the shadow. */
const LIFT_OFF = 0.06;

interface Pose {
  /** Radius of the bent back, and how far apart (radians) its plates lie on it. */
  bend: number;
  pitch: number;
  /** Half width at the middle, how much of it the ends lose, and how high the back arches over it. */
  width: number;
  taper: number;
  arch: number;
  /** The share of a plate, at its front, in the dark under the one ahead, and how far it rises from there. */
  gap: number;
  rise: number;
  /** The share of a plate, behind its middle, worn pale where it lies over the next. */
  lip: number;
  /** How far each plate's flank juts out behind the one it overlaps. */
  jut: number;
  /** Moves the body back to make room for the head. */
  shift: number;
}

const WALKING: Pose = {
  bend: 1.02,
  pitch: 0.325,
  width: 0.62,
  taper: 0.5,
  arch: 0.5,
  gap: 0.24,
  rise: 0.08,
  lip: 0.3,
  jut: 0.13,
  shift: -0.13,
};
/** Its plates are the same seen from either end, so a ball that sets off backward shows no jump. */
const BALL: Pose = {
  bend: 1,
  pitch: PLATE,
  width: 1,
  taper: 0,
  arch: 1,
  gap: 0.18,
  rise: 0,
  lip: 0,
  jut: 0,
  shift: 0,
};

function between(curl: number): Pose {
  const at = (key: keyof Pose) => WALKING[key] + (BALL[key] - WALKING[key]) * curl;
  return {
    bend: at('bend'),
    pitch: at('pitch'),
    width: at('width'),
    taper: at('taper'),
    arch: at('arch'),
    gap: at('gap'),
    rise: at('rise'),
    lip: at('lip'),
    jut: at('jut'),
    shift: at('shift'),
  };
}

type Point3 = [number, number, number];

/** A row of the shell: its angle from the top, and the plate it belongs to. */
interface Row {
  along: number;
  /** 0 where a plate's dark gap begins, 1 at its rear edge. */
  share: number;
}

/** The true (unflattened) point of the shell on `row`, `across` radians from the middle of the back. */
function shellPoint(pose: Pose, row: Row, across: number, end: number): Point3 {
  const { along, share } = row;
  // Each plate climbs from under the one ahead of it to its own rear edge, which lies over the next.
  const sunk =
    pose.rise * Math.max(0, share < pose.gap ? share / pose.gap : (1 - share) / (1 - pose.gap));
  const narrow = 1 - pose.taper * (along / end) ** 2;
  const reach = pose.bend - sunk - pose.arch * narrow * (1 - Math.cos(across));
  const width = pose.width * narrow * (1 - pose.jut * (1 - share)) * Math.sin(across);
  return [Math.sin(along) * reach + pose.shift, width, Math.cos(along) * reach];
}

/** One flat face of the shell, its light from the true relief and its height from the flattened one. */
function addShellFace(
  builder: MeshBuilder,
  corners: readonly Point3[],
  edges: readonly number[],
  foot: number,
  tone: number
): void {
  // `tone` below 0 is the dark between two plates.
  const material = tone < 0 ? MESH_MATERIAL.seam : MESH_MATERIAL.shell + tone;
  const [a, b, c, d] = corners as [Point3, Point3, Point3, Point3];
  // The cross product of the diagonals; the corners run so that it points out of the shell.
  const [ux, uy, uz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const [vx, vy, vz] = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
  const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const length = Math.hypot(nx, ny, nz);
  for (const triangle of [
    [0, 1, 2],
    [0, 2, 3],
  ]) {
    const points = triangle.map((k) => corners[k] as Point3);
    const [p, q, r] = points as [Point3, Point3, Point3];
    // A plate narrows to a point at the poles of the ball: half its last face has no area.
    if (Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) < 1e-6) {
      continue;
    }
    for (const k of triangle) {
      const [x, y, z] = corners[k] as Point3;
      builder.vertices.push(x, y, (z - foot) * RELIEF, edges[k] as number);
      builder.vertices.push(nx / length, ny / length, nz / length, material);
    }
  }
}

/** The rows of one plate, front first, cut where the shell turns under itself. */
function plateRows(pose: Pose, front: number, end: number): Row[] {
  return [0, pose.gap, 1 - pose.lip, 1]
    .map((share) => Math.max(-end, Math.min(end, front - share * pose.pitch)))
    .filter((along, k, all) => k === 0 || (all[k - 1] as number) - along > 1e-6)
    .map((along) => ({ along, share: (front - along) / pose.pitch }));
}

function addShell(
  builder: MeshBuilder,
  pose: Pose,
  closed: boolean,
  roll: number,
  turned: boolean
): void {
  const end = Math.min(Math.PI / 2, ((PLATES - 1) / 2) * pose.pitch);
  const foot = Math.cos(end) * pose.bend - pose.arch * (1 - pose.taper) - LIFT_OFF;
  const half = closed ? PLATES / 2 : PLATES / 2 - 1;
  const edge = (along: number, across: number) =>
    Math.max(Math.abs(along) / end, Math.abs(across) / (Math.PI / 2)) ** 5;
  for (let plate = -half; plate <= half; plate++) {
    const rows = plateRows(pose, (plate + 0.5 + pose.gap / 2) * pose.pitch + roll, end);
    for (let r = 0; r + 1 < rows.length; r++) {
      const [ahead, behind] = [rows[r] as Row, rows[r + 1] as Row];
      const middle = (ahead.share + behind.share) / 2;
      const worn = middle > 1 - pose.lip ? TONE.lip : 0;
      const tone =
        middle < pose.gap ? -1 : ((plate % 2 === 0) !== turned ? TONE.pale : TONE.dark) + worn;
      for (let k = 0; k < ACROSS; k++) {
        const [from, to] = [k, k + 1].map((n) => (n / ACROSS - 0.5) * Math.PI) as [number, number];
        addShellFace(
          builder,
          [
            shellPoint(pose, behind, from, end),
            shellPoint(pose, ahead, from, end),
            shellPoint(pose, ahead, to, end),
            shellPoint(pose, behind, to, end),
          ],
          [
            edge(behind.along, from),
            edge(ahead.along, from),
            edge(ahead.along, to),
            edge(behind.along, to),
          ],
          foot,
          tone
        );
      }
    }
  }
}

/** The outline round everything built so far, as the point farthest along each of `count` bearings. */
function outlineOf(vertices: readonly number[], count: number): Point2[] {
  const outline: Point2[] = [];
  for (let i = 0; i < count; i++) {
    const [ux, uy] = [Math.cos((i / count) * Math.PI * 2), Math.sin((i / count) * Math.PI * 2)];
    let best: Point2 = [0, 0];
    for (let v = 0; v < vertices.length; v += MESH_FLOATS_PER_VERTEX) {
      const [x, y] = [vertices[v] as number, vertices[v + 1] as number];
      if (x * ux + y * uy > best[0] * ux + best[1] * uy + 1e-9) {
        best = [x, y];
      }
    }
    outline.push(best);
  }
  return outline;
}

/** `vertices` face by face, the lowest first: the Canvas 2D twin paints a mesh in stored order. */
function facesByHeight(vertices: readonly number[]): number[][] {
  const stride = MESH_FLOATS_PER_VERTEX * 3;
  const faces: number[][] = [];
  for (let i = 0; i < vertices.length; i += stride) {
    faces.push(vertices.slice(i, i + stride));
  }
  const height = (face: number[]) =>
    [0, 1, 2].reduce((sum, k) => sum + (face[k * MESH_FLOATS_PER_VERTEX + 2] as number), 0);
  return faces.sort((a, b) => height(a) - height(b));
}

/** Build one of the animal's models; returns the outline that casts its shadow. */
export function rolyPolyMesh(builder: MeshBuilder, id: RolyMeshId): Point2[] {
  const step = Number(id.slice(id.lastIndexOf('-') + 1));
  const closed = id.startsWith('roly-roll-');
  const curl = closed ? 1 : step / ROLY_CURLS.length;
  const pose = between(curl);
  const shell = createMeshBuilder(builder.seed);
  const roll = closed ? (step / ROLY_ROLLS.length) * ROLL_REPEAT : 0;
  addShell(shell, pose, closed, roll, id.startsWith('roly-turned-'));
  if (curl < 0.6) {
    // The head tucks under the first plate as the body curls.
    const front = Math.sin(((PLATES - 1) / 2) * pose.pitch) * pose.bend + pose.shift;
    const from = shell.vertices.length;
    addDome(shell, front + 0.03 - curl * 0.5, 0, 0.2, 0.27, 0.015, 0.12, MESH_MATERIAL.shell);
    // Paler than any plate, so that the way it faces reads from far off.
    for (let v = from + MESH_FLOATS_PER_VERTEX - 1; v < shell.vertices.length; ) {
      shell.vertices[v] = (shell.vertices[v] as number) + TONE.head;
      v += MESH_FLOATS_PER_VERTEX;
    }
  }
  // Under everything, the one body that casts the shadow, soft at its edge.
  const outline = outlineOf(shell.vertices, 16);
  const foot = outline.map(([x, y]): Point2 => [x * 0.98, y * 0.98]);
  const inner = outline.map(([x, y]): Point2 => [x * 0.7, y * 0.7]);
  addSheet(builder, inner, () => 0.01, MESH_MATERIAL.body);
  for (let i = 0; i < foot.length; i++) {
    const j = (i + 1) % foot.length;
    addSkirt(builder, [foot[i], foot[j], inner[j], inner[i]] as Point2[]);
  }
  for (const face of facesByHeight(shell.vertices)) {
    builder.vertices.push(...face);
  }
  return outline;
}
