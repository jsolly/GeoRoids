/**
 * The banks of cloud the launch flies down through. Three decks of it hang between the camera and
 * the floor, each a slice of one tile of billows laid flat in the stage's world, so they slide past
 * at their own speeds as the ship tears over them. They close over the whole frame, the stage is
 * dropped behind the lowest in one step, and they part from round the ship on play, so the two
 * worlds are never in one picture. Over the ship, wisps stream by the lens itself (`lensAt`).
 * `VEIL_GLSL` holds the twins of `veilAt` and `lensAt`.
 */

import { glslFloat, glslVec3, type Rgb } from '../scene/shading';

export interface StageVeil {
  /** 0 clear to 1, when no pixel shows what is behind it. */
  readonly closed: number;
  /** 0 to 1 as it parts again. */
  readonly parted: number;
  /** The way the ship flies on screen, y down: the cloud meets it from there. */
  readonly along: readonly [number, number];
  /** Where the ship is, from the middle of the frame, and its hull radius, in the frame's longer sides. */
  readonly ship: readonly [x: number, y: number, radius: number];
  /** The camera's place, and a pixel's sight line `at` the same measure: `rays[0] + rays[1] * x + rays[2] * y`. */
  readonly eye: readonly [number, number, number];
  readonly rays: readonly [Rgb, Rgb, Rgb];
  /** The fire under the cloud that lights it from below: stage floor coordinates. */
  readonly fire: readonly [number, number];
  /** What goes by between the ship and the lens. */
  readonly lens: StageLens;
}

/** Torn wisps that stream over the ship, and one rock that all but hits the lens. */
interface StageLens {
  /** How much of the wisps shows. */
  readonly strength: number;
  /** The way the ship flies and where it is, on the stage's floor, and how far it has flown. */
  readonly heading: readonly [number, number];
  readonly over: readonly [number, number];
  readonly flown: number;
  /** The rock's smear over this frame, from one end to the other, in the frame's longer sides; its size, 0 when away. */
  readonly smear: readonly [number, number, number, number];
  readonly size: number;
}

export const CLOUD_TILE = 256;

interface Deck {
  /** Its height, as a share of the camera's: the nearer it hangs, the faster it streams by. */
  readonly height: number;
  /** Stage units to one tile of billows. */
  readonly tile: number;
  /** Turn of the tile, as [cos, sin], so no two decks repeat each other. */
  readonly turn: readonly [number, number];
  readonly shift: readonly [number, number];
  /** How deep it lies when closed: more than 1 leaves no gap. */
  readonly full: number;
  /** How much later than the lowest deck it parts, in the frame's longer sides. */
  readonly lag: number;
  /** How soon it hides what is behind it as it deepens. */
  readonly thick: number;
  readonly high: Rgb;
  readonly low: Rgb;
}

const DECKS: readonly Deck[] = [
  {
    height: 0.04,
    tile: 1750,
    turn: [0.891, 0.454],
    shift: [0.13, 0.71],
    full: 1.5,
    lag: 0,
    thick: 11,
    high: [0.2, 0.3, 0.62],
    low: [0.012, 0.018, 0.062],
  },
  {
    height: 0.36,
    tile: 1900,
    turn: [0.309, -0.951],
    shift: [0.52, 0.29],
    full: 0.56,
    lag: 0.07,
    thick: 12,
    high: [0.5, 0.63, 1.02],
    low: [0.018, 0.026, 0.09],
  },
  {
    height: 0.66,
    tile: 1650,
    turn: [-0.656, 0.755],
    shift: [0.87, 0.44],
    full: 0.45,
    lag: 0.2,
    thick: 12,
    high: [0.95, 1.04, 1.22],
    low: [0.032, 0.044, 0.14],
  },
];

const VEIL = {
  /** Toward the light on the floor plane: play's own key, up and to the left. */
  toward: [-0.66, -0.75] as const,
  /** Steps toward it that shade a billow, in tiles, and how much higher the light passes at each. */
  steps: [
    [0.014, 0.012],
    [0.045, 0.035],
    [0.11, 0.075],
  ] as const,
  /** How dark a billow is in another's shade. */
  bite: 7,
  /** Shares of a deck's billows: whole banks, the heaps on them, and their curls. */
  banks: 0.44,
  heaps: 0.42,
  curls: 0.14,
  /** The wisps on those curls, and how hard they cut into its cover and its light. */
  wisps: 0.11,
  wispLight: 1.5,
  /** How far the wind bends one billow over the next, in tiles. */
  bend: 0.055,
  /** What the furnace under it lights: its color, and how far it carries, in stage units. */
  warm: [0.5, 0.17, 0.05] as Rgb,
  /** And what it makes of the light on their tops. */
  tint: [1.35, 0.72, 0.46] as Rgb,
  warmReach: 400,
  /** The bright edge a billow turns to the light: its color, how far in it is read, in tiles, and how soon it is full. */
  silver: [0.5, 0.6, 0.78] as Rgb,
  turned: { by: 0.022, from: 0.012, full: 0.075 },
  /** The light that shows through where a billow is thin. */
  rim: [0.2, 0.36, 0.58] as Rgb,
  /** The engines light the cloud they burn over: its color, how far behind the hull and how wide, in hull radii. */
  wash: [0.2, 0.86, 1.2] as Rgb,
  washAt: { back: 1.7, wide: 3.1 },
  /** How wide the parting edge is, in the frame's longer sides, and how far its banks tear it. */
  edge: 0.42,
  torn: 0.5,
  /** How much thinner the cloud is where it parts, so its edge is mist and not a cut. */
  feather: 0.6,
  /** How wide the edge that closes over the frame is. */
  front: 0.8,
  /** The hull's shadow on the cloud: how far off it falls and how wide it spreads, in hull radii. */
  shadow: { off: 0.75, wide: 1.1, dark: 0.55 },
  /** How soon its light rolls off to white: a sunlit top keeps its shape. */
  rolls: 1.9,
  /** Sight lines are read no flatter than this, or the far cloud would shimmer. */
  flattest: 0.16,
} as const;

/** The wisps by the lens: how high they hang, as shares of the camera's height, and what one tile of them covers. */
const WISPS = {
  sheets: [
    { height: 0.76, long: 1500, wide: 150, shift: [0.2, 0.61], from: 0.56 },
    { height: 0.89, long: 1300, wide: 95, shift: [0.7, 0.13], from: 0.6 },
  ],
  /** How soon a wisp thickens, and how much of it is there over the ship itself. */
  thickens: 0.34,
  most: 0.36,
  overShip: 0.25,
  color: [0.62, 0.76, 1.08] as Rgb,
  rock: [0.1, 0.058, 0.055] as Rgb,
  /** The pale and burnt bands its faces smear into, and the light on its near shoulder. */
  bands: [0.3, 0.15, 0.1] as Rgb,
  shoulder: [0.2, 0.26, 0.4] as Rgb,
} as const;
/** How far the parting runs from round the ship to clear every deck out of the frame. */
const PARTING = 0.62 + VEIL.edge + 0.85 * VEIL.torn + 0.2;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function ramp(from: number, to: number, x: number): number {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
}

/** Waves to a side of the tile, and how much of it each size makes. */
const OCTAVES = [
  [4, 0.46],
  [8, 0.27],
  [16, 0.15],
  [32, 0.08],
  [64, 0.04],
] as const;

let tile: Uint8Array | null = null;

/** Take the tile a worker painted as this thread's own. */
export function keepCloudTile(painted: Uint8Array): void {
  tile = painted;
}

/** A tile of billows that repeats: soft banks in red, the round heaps on them in green. */
export function cloudTile(): Uint8Array {
  if (tile) {
    return tile;
  }
  const size = CLOUD_TILE;
  const hash = (x: number, y: number, salt: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const soft = new Float32Array(size * size);
  const heaped = new Float32Array(size * size);
  /** Adds one size of smooth waves to `sum`; folded at their middle, they are round heaps with creases between. */
  const waves = (
    sum: Float32Array,
    cells: number,
    share: number,
    salt: number,
    folded: boolean
  ) => {
    const lean = Float32Array.from({ length: cells * cells * 2 }, (_, i) => {
      const cell = i >> 1;
      const angle = hash(cell % cells, Math.floor(cell / cells), salt) * Math.PI * 2;
      return i & 1 ? Math.sin(angle) : Math.cos(angle);
    });
    const step = cells / size;
    for (let y = 0; y < size; y++) {
      const v = Math.floor(y * step);
      const fy = y * step - v;
      const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
      const above = v * cells;
      const below = ((v + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const u = Math.floor(x * step);
        const fx = x * step - u;
        const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
        const next = (u + 1) % cells;
        const [a, b, c, d] = [
          (above + u) * 2,
          (above + next) * 2,
          (below + u) * 2,
          (below + next) * 2,
        ];
        const at = (o: number, dx: number, dy: number) =>
          (lean[o] as number) * dx + (lean[o + 1] as number) * dy;
        const top = at(a, fx, fy) * (1 - sx) + at(b, fx - 1, fy) * sx;
        const bottom = at(c, fx, fy - 1) * (1 - sx) + at(d, fx - 1, fy - 1) * sx;
        const wave = (top + (bottom - top) * sy) * 1.5;
        sum[y * size + x] =
          (sum[y * size + x] as number) + (folded ? Math.abs(wave) : wave) * share;
      }
    }
  };
  for (const [cells, share] of OCTAVES) {
    waves(soft, cells, share, 1, false);
    waves(heaped, cells, share, 2, true);
  }
  tile = new Uint8Array(size * size * 2);
  for (let i = 0; i < size * size; i++) {
    tile[i * 2] = 255 * clamp01(0.5 + (soft[i] as number) * 0.85);
    tile[i * 2 + 1] = 255 * clamp01((heaped[i] as number) * 1.75);
  }
  return tile;
}

/** The tile at (`u`, `v`), filtered and wrapped the way the GPU samples it. */
function cloudAt(channel: 0 | 1, u: number, v: number): number {
  const pixels = cloudTile();
  const size = CLOUD_TILE;
  const [x, y] = [u * size - 0.5, v * size - 0.5];
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const at = (dx: number, dy: number) =>
    pixels[((iy + dy) & (size - 1)) * size * 2 + ((ix + dx) & (size - 1)) * 2 + channel] as number;
  return (
    ((at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) +
      (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy) /
    255
  );
}

/** The veil at (`x`, `y`) from the middle of the frame, in its longer sides: writes its light, returns its cover. */
export function veilAt(veil: StageVeil, x: number, y: number, out: Rgb): number {
  const { along, ship, eye, rays, fire } = veil;
  const sight = (k: 0 | 1 | 2) => rays[0][k] + rays[1][k] * x + rays[2][k] * y;
  const fall = Math.max(VEIL.flattest, -sight(2));
  const ahead = clamp01(0.5 + x * along[0] + y * along[1]);
  const met = ramp(0, 1, (veil.closed * (1 + VEIL.front) - (1 - ahead)) / VEIL.front);
  const [ox, oy] = [x - ship[0], y - ship[1]];
  const off = Math.hypot(ox, oy);
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  let cover = 0;
  for (const deck of DECKS) {
    const far = (eye[2] * (1 - deck.height)) / fall;
    const [px, py] = [eye[0] + sight(0) * far, eye[1] + sight(1) * far];
    const [c, s] = deck.turn;
    let u = (c * px - s * py) / deck.tile + deck.shift[0];
    let v = (s * px + c * py) / deck.tile + deck.shift[1];
    const [bu, bv] = [cloudAt(0, v * 0.5 + 0.3, u * 0.5), cloudAt(0, u * 0.5, v * 0.5 + 0.6)];
    u += (bu - 0.5) * VEIL.bend;
    v += (bv - 0.5) * VEIL.bend;
    const banks = (du: number, dv: number) =>
      cloudAt(0, (u + du) * 0.8, (v + dv) * 0.8) * VEIL.banks +
      cloudAt(1, (u + du) * 1.5, (v + dv) * 1.5) * VEIL.heaps;
    const here = banks(0, 0);
    const curls = cloudAt(1, v * 4.1, u * 4.1) * VEIL.curls;
    const [lx, ly] = [
      c * VEIL.toward[0] - s * VEIL.toward[1],
      s * VEIL.toward[0] + c * VEIL.toward[1],
    ];
    let shaded = 0;
    for (const [step, rise] of VEIL.steps) {
      shaded += Math.max(0, banks(lx * step, ly * step) - here - rise);
    }
    const wisps = (cloudAt(1, u * 10.7 + 0.4, v * 10.7) - 0.4) * VEIL.wisps;
    const high = here + curls + wisps;
    const clear =
      1 -
      ramp(
        0,
        VEIL.edge,
        off + (bu - 0.5) * VEIL.torn + VEIL.edge + VEIL.torn / 2 + deck.lag - veil.parted * PARTING
      );
    const fill = deck.full * met - clear * (deck.full + 0.1);
    const shown = Math.min(
      1,
      1.02 * (1 - Math.exp(-Math.max(0, high - 1 + fill) * deck.thick * (1 - VEIL.feather * clear)))
    );
    const lit =
      Math.exp(-shaded * VEIL.bite) *
      ramp(0.34, 0.98, high) *
      (0.7 + 2.1 * curls + VEIL.wispLight * wisps);
    const { off: fallen, wide: spread, dark } = VEIL.shadow;
    const drop = 1 - deck.height;
    const [sx, sy] = [
      ox + VEIL.toward[0] * fallen * drop * ship[2],
      oy + VEIL.toward[1] * fallen * drop * ship[2],
    ];
    const shade = 1 - dark * Math.exp(-(sx * sx + sy * sy) / (spread * ship[2]) ** 2);
    const [wx, wy] = [px - fire[0], py - fire[1]];
    const glow = Math.exp(-(wx * wx + wy * wy) / VEIL.warmReach ** 2);
    const [ex, ey] = [
      (ox + along[0] * VEIL.washAt.back * ship[2]) / (VEIL.washAt.wide * ship[2]),
      (oy + along[1] * VEIL.washAt.back * ship[2]) / (VEIL.washAt.wide * ship[2]),
    ];
    const wash = Math.exp(-(ex * ex + ey * ey)) * deck.height * 2 * (0.25 + 1.1 * high * high);
    const { by, from, full } = VEIL.turned;
    const silver = ramp(from, full, here - banks(lx * by, ly * by)) * ramp(0.3, 0.7, high);
    // A billow's thin edge lets the light behind it through.
    const thin = shown * (1 - shown) * 4;
    for (const k of [0, 1, 2] as const) {
      const color =
        (deck.low[k] + (deck.high[k] - deck.low[k]) * lit) *
          shade *
          (1 + (VEIL.tint[k] - 1) * glow) +
        VEIL.silver[k] * silver * deck.height * shade +
        VEIL.warm[k] * glow * (0.75 * (1 - high) + 0.3 * thin) +
        VEIL.wash[k] * wash +
        VEIL.rim[k] * thin * (0.3 + 0.7 * lit);
      out[k] = out[k] * (1 - shown) + (1 - Math.exp(-VEIL.rolls * color)) * shown;
    }
    cover = cover * (1 - shown) + shown;
  }
  return cover;
}

/** What goes by the lens at (`x`, `y`), measured as for `veilAt`: writes its light, returns its cover. */
export function lensAt(veil: StageVeil, x: number, y: number, out: Rgb): number {
  const { along, ship, eye, rays, lens } = veil;
  const sight = (k: 0 | 1 | 2) => rays[0][k] + rays[1][k] * x + rays[2][k] * y;
  const fall = Math.max(VEIL.flattest, -sight(2));
  const [ox, oy] = [x - ship[0], y - ship[1]];
  const near = ramp(0.6, 3.2, Math.hypot(ox, oy) / ship[2]);
  const back = (ox * along[0] + oy * along[1]) / ship[2];
  const aside = (ox * along[1] - oy * along[0]) / ship[2];
  const burnt = Math.exp(-((aside / 1.5) ** 2) - ((back + 2.2) / 2.2) ** 2);
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  let cover = 0;
  for (const { height, long, wide, shift, from } of WISPS.sheets) {
    const far = (eye[2] * (1 - height)) / fall;
    const [px, py] = [
      eye[0] + sight(0) * far - lens.over[0],
      eye[1] + sight(1) * far - lens.over[1],
    ];
    const [hx, hy] = lens.heading;
    const u = (px * hx + py * hy + lens.flown) / long + shift[0];
    const v = (py * hx - px * hy) / wide + shift[1];
    const torn = cloudAt(0, u, v * 0.5) * 0.66 + cloudAt(1, u * 2.6, v * 1.7) * 0.5;
    const shown =
      ramp(from, from + WISPS.thickens, torn) *
      WISPS.most *
      lens.strength *
      (WISPS.overShip + (1 - WISPS.overShip) * near);
    const thin = 1 - ramp(from + 0.04, from + 0.24, torn);
    for (const k of [0, 1, 2] as const) {
      const color = WISPS.color[k] * (0.4 + 0.75 * thin) + VEIL.wash[k] * burnt;
      out[k] = out[k] * (1 - shown) + color * shown;
    }
    cover = cover * (1 - shown) + shown;
  }
  if (lens.size > 0) {
    const [ax, ay, bx, by] = lens.smear;
    const [ux, uy] = [bx - ax, by - ay];
    const t = clamp01(((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy + 1e-6));
    const [dx, dy] = [x - ax - ux * t, y - ay - uy * t];
    const lumps = cloudAt(0, (ax + dx) * 1.3 + 0.2, (ay + dy) * 1.3) - 0.5;
    const off = Math.hypot(dx, dy) / lens.size + lumps * 0.5;
    const shown = (1 - ramp(0.62, 1.08, off)) * (1 - 0.35 * Math.abs(t * 2 - 1));
    const run = Math.hypot(ux, uy) + 1e-3;
    const cross = (dx * uy - dy * ux) / run / lens.size;
    const face = ramp(0.3, 0.75, cloudAt(1, cross * 0.42 + 0.3, t * 0.12));
    const lit = ramp(0.45, 1, off) * ramp(0, 0.9, -(dx + dy) / lens.size);
    for (const k of [0, 1, 2] as const) {
      const color = WISPS.rock[k] + WISPS.bands[k] * face + WISPS.shoulder[k] * lit;
      out[k] = out[k] * (1 - shown) + color * shown;
    }
    cover = cover * (1 - shown) + shown;
  }
  return cover;
}

function glslVec2([x, y]: readonly [number, number]): string {
  return `vec2(${glslFloat(x)}, ${glslFloat(y)})`;
}

const deckGlsl = ({ height, tile: size, turn, shift, full, lag, thick, high, low }: Deck): string =>
  `  veilDeck(vec4(${[height, size, full, thick].map(glslFloat).join(', ')}), vec4(${[...turn, ...shift].map(glslFloat).join(', ')}), ${glslFloat(lag)}, ${glslVec3(high)}, ${glslVec3(low)}, at, sight, fall, met, light);`;

/** GLSL twin of `veilAt`; colors come out premultiplied. */
export const VEIL_GLSL = `
uniform sampler2D u_cloud;
uniform vec2 u_veil; // closed, parted
uniform vec2 u_along;
uniform vec3 u_ship;
uniform vec3 u_eye;
uniform mat3 u_rays;
uniform vec2 u_fire;
float veilBanks(vec2 p) {
  return texture(u_cloud, p * 0.8).r * ${glslFloat(VEIL.banks)} + texture(u_cloud, p * 1.5).g * ${glslFloat(VEIL.heaps)};
}
/** deck: height, tile, full, thick. lay: turn, shift. */
void veilDeck(vec4 deck, vec4 lay, float lag, vec3 lightest, vec3 darkest, vec2 at, vec3 sight, float fall, float met, inout vec4 light) {
  vec2 p = u_eye.xy + sight.xy * (u_eye.z * (1.0 - deck.x) / fall);
  mat2 turn = mat2(lay.x, lay.y, -lay.y, lay.x);
  vec2 uv = turn * p / deck.y + lay.zw;
  vec2 wind = vec2(texture(u_cloud, uv.yx * 0.5 + vec2(0.3, 0.0)).r, texture(u_cloud, uv * 0.5 + vec2(0.0, 0.6)).r) - 0.5;
  uv += wind * ${glslFloat(VEIL.bend)};
  float here = veilBanks(uv);
  float curls = texture(u_cloud, uv.yx * 4.1).g * ${glslFloat(VEIL.curls)};
  vec2 toward = turn * ${glslVec2(VEIL.toward)};
  float shaded = ${VEIL.steps.map(([step, rise]) => `max(0.0, veilBanks(uv + toward * ${glslFloat(step)}) - here - ${glslFloat(rise)})`).join('\n    + ')};
  float wisps = (texture(u_cloud, uv * 10.7 + vec2(0.4, 0.0)).g - 0.4) * ${glslFloat(VEIL.wisps)};
  float high = here + curls + wisps;
  vec2 off = at - u_ship.xy;
  float clear = 1.0 - smoothstep(0.0, ${glslFloat(VEIL.edge)}, length(off) + wind.x * ${glslFloat(VEIL.torn)} + ${glslFloat(VEIL.edge + VEIL.torn / 2)} + lag - u_veil.y * ${glslFloat(PARTING)});
  float fill = deck.z * met - clear * (deck.z + 0.1);
  float shown = min(1.0, 1.02 * (1.0 - exp(-max(0.0, high - 1.0 + fill) * deck.w * (1.0 - ${glslFloat(VEIL.feather)} * clear))));
  float lit = exp(-shaded * ${glslFloat(VEIL.bite)}) * smoothstep(0.34, 0.98, high)
    * (0.7 + 2.1 * curls + ${glslFloat(VEIL.wispLight)} * wisps);
  vec2 thrown = (off + ${glslVec2(VEIL.toward)} * ${glslFloat(VEIL.shadow.off)} * (1.0 - deck.x) * u_ship.z) / (${glslFloat(VEIL.shadow.wide)} * u_ship.z);
  float shade = 1.0 - ${glslFloat(VEIL.shadow.dark)} * exp(-dot(thrown, thrown));
  vec2 warm = (p - u_fire) / ${glslFloat(VEIL.warmReach)};
  float glow = exp(-dot(warm, warm));
  vec2 burnt = (off + u_along * ${glslFloat(VEIL.washAt.back)} * u_ship.z) / (${glslFloat(VEIL.washAt.wide)} * u_ship.z);
  float wash = exp(-dot(burnt, burnt)) * deck.x * 2.0 * (0.25 + 1.1 * high * high);
  float silver = smoothstep(${glslFloat(VEIL.turned.from)}, ${glslFloat(VEIL.turned.full)}, here - veilBanks(uv + toward * ${glslFloat(VEIL.turned.by)})) * smoothstep(0.3, 0.7, high);
  float thin = shown * (1.0 - shown) * 4.0;
  vec3 color = mix(darkest, lightest, lit) * shade * mix(vec3(1.0), ${glslVec3(VEIL.tint)}, glow)
    + ${glslVec3(VEIL.warm)} * glow * (0.75 * (1.0 - high) + 0.3 * thin)
    + ${glslVec3(VEIL.wash)} * wash
    + ${glslVec3(VEIL.silver)} * silver * deck.x * shade
    + ${glslVec3(VEIL.rim)} * thin * (0.3 + 0.7 * lit);
  light = light * (1.0 - shown) + vec4(1.0 - exp(-${glslFloat(VEIL.rolls)} * color), 1.0) * shown;
}
vec4 veilAt(vec2 at) {
  vec3 sight = u_rays * vec3(1.0, at);
  float fall = max(${glslFloat(VEIL.flattest)}, -sight.z);
  float ahead = clamp(0.5 + dot(at, u_along), 0.0, 1.0);
  float met = smoothstep(0.0, 1.0, (u_veil.x * ${glslFloat(1 + VEIL.front)} - (1.0 - ahead)) / ${glslFloat(VEIL.front)});
  vec4 light = vec4(0.0);
${DECKS.map(deckGlsl).join('\n')}
  return light;
}
uniform vec4 u_wind; // the ship's heading on the floor, how far it has flown, and the wisps' strength
uniform vec2 u_over;
uniform vec4 u_smear;
uniform float u_rock;
/** sheet: height, long, wide, from. */
void wispSheet(vec4 sheet, vec2 shift, vec3 sight, float fall, float held, float burnt, inout vec4 light) {
  vec2 p = u_eye.xy + sight.xy * (u_eye.z * (1.0 - sheet.x) / fall) - u_over;
  vec2 uv = vec2(dot(p, u_wind.xy) + u_wind.z, p.y * u_wind.x - p.x * u_wind.y) / sheet.yz + shift;
  float torn = texture(u_cloud, uv * vec2(1.0, 0.5)).r * 0.66 + texture(u_cloud, uv * vec2(2.6, 1.7)).g * 0.5;
  float shown = smoothstep(sheet.w, sheet.w + ${glslFloat(WISPS.thickens)}, torn) * held;
  float thin = 1.0 - smoothstep(sheet.w + 0.04, sheet.w + 0.24, torn);
  vec3 color = ${glslVec3(WISPS.color)} * (0.4 + 0.75 * thin) + ${glslVec3(VEIL.wash)} * burnt;
  light = light * (1.0 - shown) + vec4(color, 1.0) * shown;
}
vec4 lensAt(vec2 at) {
  vec3 sight = u_rays * vec3(1.0, at);
  float fall = max(${glslFloat(VEIL.flattest)}, -sight.z);
  vec2 off = (at - u_ship.xy) / u_ship.z;
  float held = ${glslFloat(WISPS.most)} * u_wind.w * mix(${glslFloat(WISPS.overShip)}, 1.0, smoothstep(0.6, 3.2, length(off)));
  vec2 jet = vec2(off.x * u_along.y - off.y * u_along.x, dot(off, u_along) + 2.2) / vec2(1.5, 2.2);
  float burnt = exp(-dot(jet, jet));
  vec4 light = vec4(0.0);
${WISPS.sheets.map(({ height, long, wide, shift, from }) => `  wispSheet(vec4(${[height, long, wide, from].map(glslFloat).join(', ')}), ${glslVec2(shift)}, sight, fall, held, burnt, light);`).join('\n')}
  if (u_rock > 0.0) {
    vec2 run = u_smear.zw - u_smear.xy;
    float t = clamp(dot(at - u_smear.xy, run) / (dot(run, run) + 1e-6), 0.0, 1.0);
    vec2 d = at - u_smear.xy - run * t;
    float lumps = texture(u_cloud, (u_smear.xy + d) * 1.3 + vec2(0.2, 0.0)).r - 0.5;
    float away = length(d) / u_rock + lumps * 0.5;
    float shown = (1.0 - smoothstep(0.62, 1.08, away)) * (1.0 - 0.35 * abs(t * 2.0 - 1.0));
    float cross_ = (d.x * run.y - d.y * run.x) / (length(run) + 1e-3) / u_rock;
    float face = smoothstep(0.3, 0.75, texture(u_cloud, vec2(cross_ * 0.42 + 0.3, t * 0.12)).g);
    float lit = smoothstep(0.45, 1.0, away) * smoothstep(0.0, 0.9, -(d.x + d.y) / u_rock);
    light = light * (1.0 - shown) + vec4(${glslVec3(WISPS.rock)} + ${glslVec3(WISPS.bands)} * face + ${glslVec3(WISPS.shoulder)} * lit, 1.0) * shown;
  }
  return light;
}`;
