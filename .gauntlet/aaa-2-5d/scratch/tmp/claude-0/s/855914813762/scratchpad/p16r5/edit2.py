import re
p='src/rendering/hangar/hero/heroLight.ts'
s=open(p).read()
def cut(a,b,new,keepb=True):
    global s
    i=s.index(a); j=s.index(b,i+len(a))
    s=s[:i]+new+(s[j:] if keepb else s[j+len(b):])
def r(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a[:90]); s=s.replace(a,b)

# ---------- constants
r("  gridColor: [0.26, 0.4, 0.5] as Rgb,","  gridColor: [0.2, 0.33, 0.42] as Rgb,\n  /** The lines sink toward the middle, so the machine standing there owns the light: the share left, and where they are whole. */\n  gridSunk: 0.34,\n  gridWhole: 1.02,")
r("  rimDiffuse: 0.8,\n  rimEdge: 2.1,","  rimDiffuse: 0.62,\n  rimEdge: 1.7,\n  rimSpecular: 1.5,")
r("  warmGain: 0.42,","  warmGain: 0.42,\n  warmSpecular: 0.7,")
r("  sky: [0.2, 0.27, 0.36] as Rgb,\n  ground: [0.05, 0.08, 0.1] as Rgb,","  sky: [0.15, 0.2, 0.28] as Rgb,\n  ground: [0.035, 0.055, 0.07] as Rgb,")

# ---------- surface
r('''  /** Model-space position and unit normal, facing the viewer. */
  p: [number, number, number];
  n: [number, number, number];
  /** The same normal in shading axes (x right, y down, z to the viewer) and in the world. */
  shade: [number, number, number];
  world: [number, number, number];
''','''  /** Model-space position, and the unit normal of the rounded surface, facing the viewer. */
  p: [number, number, number];
  n: [number, number, number];
  /** The way in from the nearest hard edge, along the surface; zero where there is none. */
  inward: [number, number, number];
  /** Model axes into hero space, and hero space into shading axes (x right, y down, z to the viewer): 3 by 3, column-major. */
  turn: Float32Array;
  toShade: Float32Array;
''')
r('''const lit: Rgb = [0, 0, 0];
const inner: Rgb = [0, 0, 0];
const NONE: Rgb = [0, 0, 0];
''','''const inner: Rgb = [0, 0, 0];
const NONE: Rgb = [0, 0, 0];
const relief: [number, number, number] = [0, 0, 1];
const world: [number, number, number] = [0, 0, 1];
const smoothWorld: [number, number, number] = [0, 0, 1];
const shade: [number, number, number] = [0, 0, 1];
const eye: [number, number, number] = [0, 0, 1];
const KEY_WORLD: [number, number, number] = [0, 0, 1];

function rotate(m: Float32Array, v: Vec3, out: [number, number, number]): void {
  for (const i of C) {
    out[i] =
      (m[i] as number) * v[0] + (m[3 + i] as number) * v[1] + (m[6 + i] as number) * v[2];
  }
}

function normalize(v: [number, number, number]): void {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  for (const i of C) {
    v[i] /= length;
  }
}

/** The highlight of a light toward `l` on a surface turned to `n`, seen from `v`, spread by `rough`. */
function gleam(n: Vec3, v: Vec3, l: Vec3, rough: number): number {
  const lightward = Math.max(n[0] * l[0] + n[1] * l[1] + n[2] * l[2], 0);
  const [hx, hy, hz] = [v[0] + l[0], v[1] + l[1], v[2] + l[2]];
  const half = Math.max(
    (n[0] * hx + n[1] * hy + n[2] * hz) / Math.max(1e-4, Math.hypot(hx, hy, hz)),
    0
  );
  const a2 = Math.max(0.012, rough * rough) ** 2;
  const d = half * half * (a2 - 1) + 1;
  const toEye = Math.max(n[0] * v[0] + n[1] * v[1] + n[2] * v[2], 0.05);
  const k = (rough + 1) ** 2 / 8;
  const seen = 1 / ((lightward * (1 - k) + k) * (toEye * (1 - k) + k));
  return Math.min(HERO_LIGHT.specularMost, (a2 / (Math.PI * d * d)) * seen * 0.25 * lightward);
}

/** The heat stain `along` a bell. */
function heatStain(along: number, out: Rgb): void {
  for (const c of C) {
    let value = (HEAT_STOPS[0] as (typeof HEAT_STOPS)[number])[1][c];
    for (let i = 1; i < HEAT_STOPS.length; i++) {
      const [from] = HEAT_STOPS[i - 1] as (typeof HEAT_STOPS)[number];
      const [to, color] = HEAT_STOPS[i] as (typeof HEAT_STOPS)[number];
      value += (color[c] - value) * smooth(from, to, along);
    }
    out[c] = value;
  }
}
''')
# ---------- bay
cut("/** The bay as a mirror sees it along","/** Fade a bay color toward the dark",'''/** The bay as a mirror sees it along (x, y, z), blurred by `rough`. */
function bay(x: number, y: number, z: number, rough: number, out: Rgb): void {
  const L = HERO_LIGHT;
  const horizon = Math.exp(-((z * (4.2 - 2.6 * rough)) ** 2));
  let lamps = 0;
  if (z > 0.05) {
    const q = y / z;
    const soft = 0.04 + rough * 0.8;
    for (const [offset, level] of L.strips) {
      lamps +=
        level *
        (1 -
          smooth(L.stripHalfWidth - soft * 0.5, L.stripHalfWidth + soft, Math.abs(q - offset)));
    }
    const along = x / z / L.lampPitch;
    const gap = Math.abs(along - Math.floor(along) - 0.5);
    lamps *= 1 - smooth(L.lampShare * 0.5 - soft * 0.2, L.lampShare * 0.5 + soft, gap);
    lamps *= (1 - smooth(3, 5, Math.abs(x / z))) * smooth(0.05, 0.22, z) * (1 - 0.8 * rough);
  }
  for (const c of C) {
    out[c] =
      (z > 0
        ? L.ceiling[c] + (L.horizon[c] - L.ceiling[c]) * horizon
        : L.deck[c] + (L.horizon[c] * 0.55 - L.deck[c]) * horizon) +
      L.strip[c] * lamps;
  }
}

''')
r('''  const wave =
    Math.exp(''','''  const sunk = L.gridSunk + (1 - L.gridSunk) * smooth(0.3, L.gridWhole, Math.hypot(x, y));
  const wave =
    Math.exp(''')
r('''    L.gridColor[c] * (minor * 0.35 + major * 0.5) +
    L.foreColor[c] * fore * 0.75 +
    L.portColor[c] * port * 0.6 +''','''    L.gridColor[c] * (minor * 0.3 + major * 0.5) * sunk +
    L.foreColor[c] * fore * 0.6 * sunk +
    L.portColor[c] * port * 0.5 * sunk +''')
r("    const flat = Math.max(0.45, s.shade[2]);",'''    rotate(s.turn, s.n, world);
    rotate(s.toShade, world, shade);
    const flat = Math.max(0.45, shade[2]);''')
r("  let gloss = finish.gloss;\n","  let coat = finish.coat;\n")
r('''        : finish.base[c]) * tone;
  }
''','''        : finish.base[c]) * tone;
    relief[c] = n[c];
  }
  if (s.material === HERO.heat) {
    heatStain(s.tone + (valueNoise(p[0] * 23, p[1] * 23, p[2] * 23) - 0.5) * 0.16, base);
  }
  const lean = (axis: 0 | 1 | 2, amount: number) => {
    // Tilt toward an axis, kept along the surface.
    const off = n[axis];
    for (const c of C) {
      relief[c] += ((c === axis ? 1 : 0) - n[c] * off) * amount;
    }
  };
''')
r('''    shadeDown *= 1 + L.bow * finish.plates * (v / L.plateHeight - row) * (level ? 0.6 : 1);
''','''    shadeDown *= 1 + L.bow * finish.plates * (v / L.plateHeight - row) * (level ? 0.6 : 1);
    // The plate bows, sits askew, and rolls over into the groove round it.
    const across = v / L.plateHeight - row;
    const down = along - column - 0.5;
    const rollU = Math.exp(-(((0.5 - Math.abs(down)) * L.plateLength) / L.groove)) * L.grooveLean;
    const rollV = Math.exp(-(dv / L.groove)) * L.grooveLean;
    const ru = (u / L.rivetPitch - Math.floor(u / L.rivetPitch) - 0.5) * L.rivetPitch;
    const rv = dv - L.rivetInset;
    const rivet = Math.hypot(ru, rv);
    const dome =
      (1 - smooth(L.rivetRadius, L.rivetRadius + s.pixel, rivet)) *
      (1 - smooth(0.0016, 0.004, s.pixel)) *
      (L.rivetLean / L.rivetRadius);
    const outward = across > 0 ? 1 : -1;
    lean(
      level || ay >= ax ? 0 : 1,
      finish.plates *
        (down * 2 * L.pillow * 0.5 +
          (hash3(row, column, 71) - 0.5) * L.askew * 2 +
          (down > 0 ? rollU : -rollU) * visible +
          ru * dome)
    );
    lean(
      level ? 1 : 2,
      finish.plates *
        (across * 2 * L.pillow +
          (hash3(row, column, 73) - 0.5) * L.askew * 2 +
          outward * rollV * visible -
          outward * rv * dome)
    );
''')
r('''    const ru = (u / L.rivetPitch - Math.floor(u / L.rivetPitch) - 0.5) * L.rivetPitch;
    const rivet = Math.hypot(ru, dv - L.rivetInset);
    const head = 1''','''    const head = 1''')
r("    shadeDown *= 1 - head * 0.35 * (1","    shadeDown *= 1 - head * 0.16 * (1")
r("  const worn = finish.plates > 0 ? 1 : 0.5;",'''  if (s.material === HERO.carbon) {
    // Twill: tows cross in steps, each catching the light its own way.
    const [i, j] = [Math.floor(p[0] / L.weave), Math.floor((p[1] + p[2]) / L.weave)];
    const over = (((i + j) % 4) + 4) % 4 < 2 ? 1 : -1;
    const near = 1 - smooth(0.0015, 0.004, s.pixel);
    lean(0, over * 0.16 * near);
    shadeDown *= 1 + over * 0.28 * near;
  }
  if (s.material !== HERO.glass) {
    const wander = L.warp * (finish.metal > 0.9 ? 0.6 : 1);
    lean(1, (valueNoise(p[0] * L.warpScale, p[1] * L.warpScale + 50, p[2] * L.warpScale) - 0.5) * wander * 2);
    lean(2, (valueNoise(p[0] * L.warpScale + 90, p[1] * L.warpScale, p[2] * L.warpScale) - 0.5) * wander * 2);
  }
  // Hard edges are rounded: the normal swings out over them.
  const roundOver = L.bevel + s.pixel * 0.7;
  const swing = s.edge < roundOver ? (1 - s.edge / roundOver) ** 1.5 * L.bevelLean : 0;
  for (const c of C) {
    relief[c] -= s.inward[c] * swing;
  }
  normalize(relief);
  const worn = finish.plates > 0 ? 1 : 0.5;''')
r("  gloss *= 1 - 0.7 * soot;\n  const","  coat *= 1 - 0.85 * soot;\n  rough += (0.8 - rough) * soot * 0.5;\n  const")
r("    gloss += (1 - gloss) * chip;","    coat *= 1 - chip;")
r("  plateLength: 0.21,","  plateLength: 0.21,",) if False else None
r("  warpScale: 9,","  warpScale: 9,\n  /** Width of one tow of carbon twill. */\n  weave: 0.0065,")
# final lighting
cut("  // Play's light: the key with its highlight, cut by its shadow","/** How much of the pad's ring",'''  rotate(s.turn, relief, world);
  rotate(s.turn, n, smoothWorld);
  rotate(s.toShade, world, shade);
  rotate(s.toShade, s.view, eye);
  const keyLight = 1 - (1 - s.key) * L.shadow;
  const open = s.open ** mood.contact;
  const up = world[2] * 0.5 + 0.5;
  const facing = Math.max(dot(world, s.view), 0);
  const away = 1 - facing;
  const rimward = Math.max(dot(world, L.rimDirection), 0);
  const warmDot = dot(world, mood.warmFrom);
  const warmward = Math.max(warmDot, 0);
  const warmEdge = smooth(-0.3, 0.4, warmDot) * (away ** 2.5 + line * 0.8) + warmward * L.warmWash;
  // The end nearest the fire takes most of it.
  const warmNear = 0.3 + 0.7 * smooth(-0.6, 0.9, dot(s.at, mood.warmFrom));
  const ring = padRing(s.at, world);
  const lambert = Math.max(dot(shade, KEY_LIGHT), 0);
  const keyed = keyLight * (0.5 + 0.5 * open) * mood.key;
  const keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * L.keySpecular * keyed;
  const rimGleam = gleam(world, s.view, L.rimDirection, rough) * L.rimSpecular * open * mood.rim;
  const warmGleam =
    gleam(world, s.view, mood.warmFrom, rough) *
    L.warmSpecular *
    open *
    (mood.warm + mood.warmRim * warmNear);
  // The clear coat lies over the relief: a tighter highlight and a sharper mirror of the bay.
  rotate(s.toShade, smoothWorld, KEY_WORLD);
  const coatFacing = Math.max(dot(smoothWorld, s.view), 0);
  const coatShare = coat * (0.045 + 0.7 * (1 - coatFacing) ** 5);
  const coatGleam = coat * 0.05 * gleam(shade, eye, KEY_LIGHT, 0.2) * L.keySpecular * keyed;
  const mirrored = open * (0.3 + 0.7 * keyLight) * mood.mirror;
  bay(
    2 * facing * world[0] - s.view[0],
    2 * facing * world[1] - s.view[1],
    2 * facing * world[2] - s.view[2],
    rough,
    mirror
  );
  const half = COAT_BLEND;
  const [cx, cy, cz] = [
    world[0] * (1 - half) + smoothWorld[0] * half,
    world[1] * (1 - half) + smoothWorld[1] * half,
    world[2] * (1 - half) + smoothWorld[2] * half,
  ];
  const toward = 2 * Math.max(cx * s.view[0] + cy * s.view[1] + cz * s.view[2], 0);
  bay(
    toward * cx - s.view[0],
    toward * cy - s.view[1],
    toward * cz - s.view[2],
    COAT_ROUGH,
    clear
  );
  const seen = s.material === HERO.glass ? cabin(p, s.sight, inner) : NONE;
  const matte = 1 - metal;
  for (const c of C) {
    const ambient =
      SHADING.ambientLow[c] +
      (SHADING.ambientHigh[c] - SHADING.ambientLow[c]) * Math.max(shade[2], 0);
    const reflect = 0.04 + (base[c] - 0.04) * metal;
    const fresnel = reflect + (1 - reflect) * away ** 5 * (1 - rough) * 0.8;
    const body =
      base[c] * lambert * L.keyColor[c] * keyed +
      base[c] * (L.ground[c] + (L.sky[c] - L.ground[c]) * up + ambient) * open * mood.fill +
      base[c] * L.rimColor[c] * rimward * L.rimDiffuse * open * mood.rim +
      base[c] * L.warmColor[c] * warmward * L.warmGain * open * mood.warm;
    out[c] =
      body * (0.16 + 0.84 * matte) * (1 - coatShare) +
      (keyGleam * L.keyColor[c] + rimGleam * L.rimColor[c] + warmGleam * L.warmColor[c]) * fresnel +
      coatGleam * L.keyColor[c] +
      mirror[c] * fresnel * mirrored +
      clear[c] * coatShare * mirrored +
      L.rimColor[c] * rimward * away ** 3 * L.rimEdge * open * mood.rim * (1 - 0.5 * rough) +
      (base[c] * 0.6 + 0.14) * L.warmColor[c] * warmEdge * warmNear * open * mood.warmRim +
      (base[c] + 0.03) * mood.under[c] * ring * (0.35 + 0.65 * open) +
      (base[c] * 0.6 + 0.08) * line * L.edgeGain * open * (0.4 + 0.6 * keyLight) * mood.key +
      s.identity[c] * s.highlight * (L.highlightFill + L.highlightEdge * (away ** 2 + line * 0.5)) +
      L.flashColor[c] * s.flash +
      seen[c] * (1 - fresnel);
    if (s.material === HERO.deck) {
      // A hull standing over the lines hides their light, as it does the key's.
      out[c] += deckLines(p[0], p[1], s.pixel, deck, c) * open * (0.45 + 0.55 * s.key);
    }
    out[c] = haze(tonemapShoulder(out[c]), mood, c);
  }
  return out;
}

function dot(a: Vec3 | Readonly<Rgb>, b: Vec3 | Readonly<Rgb>): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

''')
r("  rotate(s.toShade, smoothWorld, KEY_WORLD);\n","")
r("const KEY_WORLD: [number, number, number] = [0, 0, 1];\n",'''const mirror: Rgb = [0, 0, 0];
const clear: Rgb = [0, 0, 0];

/** How sharp the clear coat mirrors the bay, and how much of the relief under it the coat levels out. */
const COAT_ROUGH = 0.09;
const COAT_BLEND = 0.55;
''')
# ---------- GLSL
r("const float FINISH_GLOSS[${count}] = float[${count}](${table('gloss')});","const float FINISH_COAT[${count}] = float[${count}](${table('coat')});")
cut("vec3 bay(vec3 r, float rough) {","float padRing(",'''vec3 bay(vec3 r, float rough) {
  float h = r.z * (4.2 - 2.6 * rough);
  float horizon = exp(-h * h);
  vec3 value = r.z > 0.0
    ? mix(${glslVec3(L.ceiling)}, ${glslVec3(L.horizon)}, horizon)
    : mix(${glslVec3(L.deck)}, ${glslVec3(L.horizon)} * 0.55, horizon);
  if (r.z > 0.05) {
    float q = r.y / r.z;
    float soft = 0.04 + rough * 0.8;
    float from = ${g(L.stripHalfWidth)} - soft * 0.5;
    float to = ${g(L.stripHalfWidth)} + soft;
    float lamps = 0.0;
${L.strips.map(([offset, level]) => `    lamps += ${g(level)} * (1.0 - smoothstep(from, to, abs(q - ${g(offset)})));`).join('\\n')}
    float gap = abs(fract(r.x / r.z / ${g(L.lampPitch)}) - 0.5);
    lamps *= 1.0 - smoothstep(${g(L.lampShare * 0.5)} - soft * 0.2, ${g(L.lampShare * 0.5)} + soft, gap);
    lamps *= (1.0 - smoothstep(3.0, 5.0, abs(r.x / r.z))) * smoothstep(0.05, 0.22, r.z) * (1.0 - 0.8 * rough);
    value += ${glslVec3(L.strip)} * lamps;
  }
  return value;
}
float gleam(vec3 n, vec3 v, vec3 l, float rough) {
  float lightward = max(dot(n, l), 0.0);
  float half_ = max(dot(n, normalize(v + l)), 0.0);
  float a = max(0.012, rough * rough);
  float a2 = a * a;
  float d = half_ * half_ * (a2 - 1.0) + 1.0;
  float toEye = max(dot(n, v), 0.05);
  float k = (rough + 1.0) * (rough + 1.0) / 8.0;
  float seen = 1.0 / ((lightward * (1.0 - k) + k) * (toEye * (1.0 - k) + k));
  return min(${g(L.specularMost)}, a2 / (3.14159265 * d * d) * seen * 0.25 * lightward);
}
vec3 heatStain(float along) {
  vec3 value = ${glslVec3((HEAT_STOPS[0] as (typeof HEAT_STOPS)[number])[1])};
${HEAT_STOPS.slice(1)
  .map(
    ([to, color], i) =>
      `  value = mix(value, ${glslVec3(color)}, smoothstep(${g((HEAT_STOPS[i] as (typeof HEAT_STOPS)[number])[0])}, ${g(to)}, along));`
  )
  .join('\\n')}
  return value;
}
/** A unit tilt toward an axis, kept along the surface. */
vec3 along_(vec3 axis, vec3 n) {
  return axis - n * dot(axis, n);
}
''')
r('''  float d = (length(at) - deck.y) / ${g(L.ringWidth)};
  return ${glslVec3(L.gridColor)} * (minor * 0.35 + major * 0.5)
    + ${glslVec3(L.foreColor)} * fore * 0.75 + ${glslVec3(L.portColor)} * port * 0.6
''','''  float d = (length(at) - deck.y) / ${g(L.ringWidth)};
  float sunk = mix(${g(L.gridSunk)}, 1.0, smoothstep(0.3, ${g(L.gridWhole)}, length(at)));
  return (${glslVec3(L.gridColor)} * (minor * 0.3 + major * 0.5)
    + ${glslVec3(L.foreColor)} * fore * 0.6 + ${glslVec3(L.portColor)} * port * 0.5) * sunk
''')
cut(" * p, n: model space. shade:"," */",''' * p, n: model space; inward: the way in from the nearest hard edge along the surface.
 * turn: model axes into hero space; toShade: hero space into shading axes.
 * mood: key, fill, rim, mirror; under: its color, then the warm lamps' gain; warm: the way to
 * them and how hard they catch edges. The caller applies the mood's haze.
''')
r("float edge, vec3 p, vec3 n, vec3 shade, vec3 world, vec3 at, vec3 sight,","float edge, vec3 p, vec3 n, vec3 inward, mat3 turn, mat3 toShade, vec3 at, vec3 sight,")
r("    return color * max(0.45, shade.z);","    return color * max(0.45, (toShade * (turn * n)).z);")
r("  float gloss = FINISH_GLOSS[material];","  float coat = FINISH_COAT[material];\n  vec3 relief = n;")
r('''    base *= pow(identity, vec3(${g(L.paintPower)}));
  }
''','''    base *= pow(identity, vec3(${g(L.paintPower)}));
  }
  if (material == ${HERO.heat}) {
    base = heatStain(toneIn + (valueNoise(p * 23.0) - 0.5) * 0.16);
  }
''')
r('''    down *= 1.0 + ${g(L.bow)} * plates * (uv.y / ${g(L.plateHeight)} - row) * (flatTop ? 0.6 : 1.0);
''','''    down *= 1.0 + ${g(L.bow)} * plates * (uv.y / ${g(L.plateHeight)} - row) * (flatTop ? 0.6 : 1.0);
    vec2 within_ = vec2(along - column - 0.5, uv.y / ${g(L.plateHeight)} - row);
    vec2 roll = exp(-vec2((0.5 - abs(within_.x)) * ${g(L.plateLength)}, dv) / ${g(L.groove)}) * ${g(L.grooveLean)};
    vec2 outward = vec2(within_.x > 0.0 ? 1.0 : -1.0, within_.y > 0.0 ? 1.0 : -1.0);
    vec2 r = vec2((fract(uv.x / ${g(L.rivetPitch)}) - 0.5) * ${g(L.rivetPitch)}, dv - ${g(L.rivetInset)});
    float rivet = length(r);
    float dome = (1.0 - smoothstep(${g(L.rivetRadius)}, ${g(L.rivetRadius)} + pixel, rivet))
      * (1.0 - smoothstep(0.0016, 0.004, pixel)) * ${g(L.rivetLean / L.rivetRadius)};
    vec2 tilt = within_ * 2.0 * ${g(L.pillow)} * vec2(0.5, 1.0)
      + (vec2(hash3(ivec3(int(row), int(column), 71)), hash3(ivec3(int(row), int(column), 73))) - 0.5) * ${g(L.askew * 2)}
      + outward * roll * visible + r * dome * vec2(1.0, -outward.y);
    relief += plates * (tilt.x * along_(flatTop || a.y >= a.x ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0), n)
      + tilt.y * along_(flatTop ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0), n));
''')
r('''    float ru = (fract(uv.x / ${g(L.rivetPitch)}) - 0.5) * ${g(L.rivetPitch)};
    float rivet = length(vec2(ru, dv - ${g(L.rivetInset)}));
''','')
r("    down *= 1.0 - head * 0.35 * (1.0","    down *= 1.0 - head * 0.16 * (1.0")
r("  float soot = (1.0 - smoothstep(${g(L.sootFull)}",'''  if (material == ${HERO.carbon}) {
    ivec2 tow = ivec2(floor(vec2(p.x, p.y + p.z) / ${g(L.weave)}));
    float over = ((tow.x + tow.y) & 3) < 2 ? 1.0 : -1.0;
    float near = 1.0 - smoothstep(0.0015, 0.004, pixel);
    relief += over * 0.16 * near * along_(vec3(1.0, 0.0, 0.0), n);
    down *= 1.0 + over * 0.28 * near;
  }
  if (material != ${HERO.glass}) {
    float wander = ${g(L.warp * 2)} * (metal > 0.9 ? 0.6 : 1.0);
    relief += (valueNoise(p * ${g(L.warpScale)} + vec3(0.0, 50.0, 0.0)) - 0.5) * wander * along_(vec3(0.0, 1.0, 0.0), n)
      + (valueNoise(p * ${g(L.warpScale)} + vec3(90.0, 0.0, 0.0)) - 0.5) * wander * along_(vec3(0.0, 0.0, 1.0), n);
  }
  float roundOver = ${g(L.bevel)} + pixel * 0.7;
  float swing = edge < roundOver ? pow(1.0 - edge / roundOver, 1.5) * ${g(L.bevelLean)} : 0.0;
  relief = normalize(relief - inward * swing);
  float soot = (1.0 - smoothstep(${g(L.sootFull)}''')
r("  gloss *= 1.0 - 0.7 * soot;","  coat *= 1.0 - 0.85 * soot;\n  rough = mix(rough, 0.8, soot * 0.5);")
r("    gloss = mix(gloss, 1.0, chip);","    coat *= 1.0 - chip;")
i=s.index("  vec3 lit = shadeFacet(shade, base"); 
s=s[:i]+'''  vec3 world = turn * relief;
  vec3 smooth_ = turn * n;
  vec3 shade = toShade * world;
  vec3 eye = toShade * view;
  float keyLight = 1.0 - (1.0 - key) * ${g(L.shadow)};
  open = pow(open, contact);
  float up = world.z * 0.5 + 0.5;
  float facing = max(dot(world, view), 0.0);
  float away = 1.0 - facing;
  float rimward = max(dot(world, ${glslVec3(L.rimDirection)}), 0.0);
  float warmDot = dot(world, warm.xyz);
  float warmward = max(warmDot, 0.0);
  float warmEdge = smoothstep(-0.3, 0.4, warmDot) * (pow(away, 2.5) + line * 0.8) + warmward * ${g(L.warmWash)};
  float warmNear = 0.3 + 0.7 * smoothstep(-0.6, 0.9, dot(at, warm.xyz));
  float lambert = max(dot(shade, KEY_LIGHT), 0.0);
  float keyed = keyLight * (0.5 + 0.5 * open) * mood.x;
  float keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * ${g(L.keySpecular)} * keyed;
  float rimGleam = gleam(world, view, ${glslVec3(L.rimDirection)}, rough) * ${g(L.rimSpecular)} * open * mood.z;
  float warmGleam = gleam(world, view, warm.xyz, rough) * ${g(L.warmSpecular)} * open * (under.w + warm.w * warmNear);
  float coatShare = coat * (0.045 + 0.7 * pow(1.0 - max(dot(smooth_, view), 0.0), 5.0));
  float coatGleam = coat * 0.05 * gleam(shade, eye, KEY_LIGHT, 0.2) * ${g(L.keySpecular)} * keyed;
  float mirrored = open * (0.3 + 0.7 * keyLight) * mood.w;
  vec3 mirror = bay(2.0 * facing * world - view, rough);
  vec3 level_ = mix(world, smooth_, ${g(COAT_BLEND)});
  vec3 clear = bay(2.0 * max(dot(level_, view), 0.0) * level_ - view, ${g(COAT_ROUGH)});
  vec3 ambient = mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(shade.z, 0.0));
  vec3 reflectance = mix(vec3(0.04), base, metal);
  vec3 fresnel = reflectance + (1.0 - reflectance) * pow(away, 5.0) * (1.0 - rough) * 0.8;
  vec3 body = base * (lambert * ${glslVec3(L.keyColor)} * keyed
    + (mix(${glslVec3(L.ground)}, ${glslVec3(L.sky)}, up) + ambient) * open * mood.y
    + ${glslVec3(L.rimColor)} * rimward * ${g(L.rimDiffuse)} * open * mood.z
    + ${glslVec3(L.warmColor)} * warmward * ${g(L.warmGain)} * open * under.w);
  vec3 marks = material == ${HERO.deck} ? deckLines(p.xy, pixel, deck) * open * (0.45 + 0.55 * key) : vec3(0.0);
  return marks + body * (1.0 - 0.84 * metal) * (1.0 - coatShare)
    + (keyGleam * ${glslVec3(L.keyColor)} + rimGleam * ${glslVec3(L.rimColor)} + warmGleam * ${glslVec3(L.warmColor)}) * fresnel
    + coatGleam * ${glslVec3(L.keyColor)}
    + mirror * fresnel * mirrored
    + clear * coatShare * mirrored
    + ${glslVec3(L.rimColor)} * rimward * away * away * away * ${g(L.rimEdge)} * open * mood.z * (1.0 - 0.5 * rough)
    + (base * 0.6 + 0.14) * ${glslVec3(L.warmColor)} * warmEdge * warmNear * open * warm.w
    + (base + 0.03) * under.rgb * padRing(at, world) * (0.35 + 0.65 * open)
    + (base * 0.6 + 0.08) * line * ${g(L.edgeGain)} * open * (0.4 + 0.6 * keyLight) * mood.x
    + identity * highlight * (${g(L.highlightFill)} + ${g(L.highlightEdge)} * (away * away + line * 0.5))
    + ${glslVec3(L.flashColor)} * flash
    + (material == ${HERO.glass} ? cabin(p, sight) * (1.0 - fresnel) : vec3(0.0));
}`;
'''
open(p,'w').write(s)

# ---------- solid
p='src/rendering/hangar/hero/solid.ts'; s=open(p).read()
r("  deck: 14,\n} as const;",'''  deck: 14,
  /** Bell metal stained by heat: its facet tone says how far along the bell it is. */
  heat: 15,
  /** Glossy black composite, woven. */
  carbon: 16,
} as const;''')
r(" * and flat-faceted like every other object in the game. It is what the hangar\n"," * and sharp-edged like every other object in the game: a turn sharper than 30° is a\n * hard edge, a gentler one is one smooth surface. It is what the hangar\n")
r("  readonly material: HeroMaterial;\n}","  readonly material: HeroMaterial;\n  /** 0..1 facet tone, instead of a random one. */\n  readonly tone?: number;\n}")
r('''    const normals: Vec3[] = [];
    const shared''','''    const normals: Vec3[] = [];
    const weights: Vec3[] = [];
    const around = new Map<number, number[]>();
    const shared''')
r('''      normals.push(unit(n));
    }
''','''      normals.push(unit(n));
      weights.push(n);
      for (const at of face.at) {
        const owners = around.get(at);
        if (owners) {
          owners.push(index);
        } else {
          around.set(at, [index]);
        }
      }
    }
    // Faces that meet gently share their normal, the larger one leading.
    const smoothAt = (index: number, at: number): Vec3 => {
      const n = normals[index] as Vec3;
      let sum: Vec3 = [0, 0, 0];
      for (const other of around.get(at) ?? []) {
        const along = dot(n, normals[other] as Vec3);
        if (Math.abs(along) > CREASE) {
          sum = add(sum, weights[other] as Vec3, along > 0 ? 1 : -1);
        }
      }
      return unit(sum);
    };
''')
r("const tone = face.material + (facetHash(this.seed, this.facets++) / 4294967296) * 0.98;",'''const roll = facetHash(this.seed, this.facets++) / 4294967296;
      const tone = face.material + (face.tone ?? roll) * 0.98;
      const corners = face.at.map((at) => smoothAt(index, at));
      const middle = unit(corners.reduce<Vec3>((sum, corner) => add(sum, corner), [0, 0, 0]));''')
r('''        this.vertices.push(a[0], a[1], a[2], n[0], n[1], n[2], tone, rim);
        this.vertices.push(b[0], b[1], b[2], n[0], n[1], n[2], tone, rim);
        this.vertices.push(centre[0], centre[1], centre[2], n[0], n[1], n[2], tone, inset);''','''        const na = corners[i] as Vec3;
        const nb = corners[(i + 1) % face.at.length] as Vec3;
        this.vertices.push(...a, ...na, tone, rim);
        this.vertices.push(...b, ...nb, tone, rim);
        this.vertices.push(...centre, ...middle, tone, inset);''')
r("    options: { caps?: readonly [HeroMaterial | null, HeroMaterial | null]; open?: boolean } = {}",'''    options: {
      caps?: readonly [HeroMaterial | null, HeroMaterial | null];
      open?: boolean;
      /** 0..1 facet tone of each band, instead of a random one. */
      tone?: (band: number) => number;
    } = {}''')
r("          material: typeof material === 'function' ? material(r, k) : material,\n        });","          material: typeof material === 'function' ? material(r, k) : material,\n          ...(options.tone ? { tone: options.tone(r) } : {}),\n        });")
r("      caps?: readonly [HeroMaterial | null, HeroMaterial | null];\n    } = {}\n  ): void {\n    const axis","      caps?: readonly [HeroMaterial | null, HeroMaterial | null];\n      tone?: (band: number) => number;\n    } = {}\n  ): void {\n    const axis")
r("    this.skin(rings, material, options.caps ? { caps: options.caps } : {});",'''    this.skin(rings, material, {
      ...(options.caps ? { caps: options.caps } : {}),
      ...(options.tone ? { tone: options.tone } : {}),
    });''')
r("const sides = options.sides ?? 16;\n    const squash","const sides = options.sides ?? 32;\n    const squash")
r("material: HeroMaterial, sides = 8): void","material: HeroMaterial, sides = 12): void")
r("    sides = 7,\n    steps = 5\n","    sides = 10,\n    steps = 8\n")
r("options.segments ?? 18;\n    const sides = options.sides ?? 6;","options.segments ?? 36;\n    const sides = options.sides ?? 10;")
open(p,'w').write(s)

# ---------- raster
p='src/rendering/hangar/hero/heroRaster.ts'; s=open(p).read()
r("      shade: [0, 0, 1],\n      world: [0, 0, 1],\n","      inward: [0, 0, 0],\n      turn: new Float32Array(9),\n      toShade: view.toShade,\n")
r("    const shade = view.toShade;\n","    const world: [number, number, number] = [0, 0, 1];\n")
r('''      let nx = at(v, o + 3);
      let ny = at(v, o + 4);
      let nz = at(v, o + 5);
''','''      let nx = mix(3);
      let ny = mix(4);
      let nz = mix(5);
      const long = Math.hypot(nx, ny, nz) || 1;
      nx /= long;
      ny /= long;
      nz /= long;
      inwardOf(v, o, surface.inward);
''')
r('''      const { world } = surface;
      const size''','''      const size''')
r('''      for (const r of [0, 1, 2] as const) {
        world[r] = (at(m, r) * nx''','''      for (let i = 0; i < 9; i++) {
        surface.turn[i] = at(m, Math.floor(i / 3) * 4 + (i % 3)) / size;
      }
      for (const r of [0, 1, 2] as const) {
        world[r] = (at(m, r) * nx''')
r('''      for (const r of [0, 1, 2] as const) {
        surface.shade[r] =
          at(shade, r) * world[0] + at(shade, 3 + r) * world[1] + at(shade, 6 + r) * world[2];
      }
''','')
r("export class HeroRaster {",'''/** The unit way in from a facet triangle's hard edge, its first side, to its middle; zero for a smooth one. */
function inwardOf(v: Float32Array, o: number, out: [number, number, number]): void {
  if (at(v, o + 7) > 0) {
    out.fill(0);
    return;
  }
  const run: number[] = [];
  const toMiddle: number[] = [];
  for (let k = 0; k < 3; k++) {
    run.push(at(v, o + 8 + k) - at(v, o + k));
    toMiddle.push(at(v, o + 16 + k) - at(v, o + k));
  }
  const [rx, ry, rz] = run as [number, number, number];
  const [mx, my, mz] = toMiddle as [number, number, number];
  const share = (rx * mx + ry * my + rz * mz) / (rx * rx + ry * ry + rz * rz);
  out[0] = mx - rx * share;
  out[1] = my - ry * share;
  out[2] = mz - rz * share;
  const length = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= length;
  out[1] /= length;
  out[2] /= length;
}

export class HeroRaster {''')
open(p,'w').write(s)

# ---------- gl pass
p='src/rendering/hangar/hero/heroPass.ts'; s=open(p).read()
s=s.replace("flat out vec3 v_normal;","out vec3 v_normal;").replace("flat in vec3 v_normal;","in vec3 v_normal;")
r("  vec3 turned = normalize(mat3(u_model) * v_normal);\n  float side = dot(turned, view) < 0.0 ? -1.0 : 1.0;\n  vec3 n = v_normal * side;",'''  mat3 turn = mat3(u_model) / length(u_model[0].xyz);
  // The way in from the facet's hard edge: how the distance to it grows across the picture.
  vec3 px = dFdx(v_position);
  vec3 py = dFdy(v_position);
  vec3 face = cross(px, py);
  vec3 inward = (cross(py, face) * dFdx(v_edge) + cross(face, px) * dFdy(v_edge)) / max(1e-20, dot(face, face));
  float grows = length(inward);
  inward = grows > 0.1 ? inward / grows : vec3(0.0);
  vec3 n = normalize(v_normal);
  vec3 turned = turn * n;
  float side = dot(turned, view) < 0.0 ? -1.0 : 1.0;
  n *= side;''')
r("      u_toShade * turned, turned, world,","      inward, turn, u_toShade, world,")
open(p,'w').write(s)
