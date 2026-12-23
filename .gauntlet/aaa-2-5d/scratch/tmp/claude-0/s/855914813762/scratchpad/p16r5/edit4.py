def load(p):
    global s,P; P=p; s=open(p).read()
def save(): open(P,'w').write(s)
def r(a,b,n=1):
    global s
    assert s.count(a)==n,(s.count(a),a[:90]); s=s.replace(a,b)
load('src/rendering/hangar/hero/solid.ts')
r("  /** 0..1 facet tone, instead of a random one. */\n  readonly tone?: number;","  /** 0..1 tone at each corner, blended between them, instead of one random facet tone. */\n  readonly tones?: readonly number[];")
r("      const tone = face.material + (face.tone ?? roll) * 0.98;\n","      const toneAt = (i: number) =>\n        face.material + (face.tones?.[i % face.at.length] ?? roll) * 0.98;\n      const middleTone =\n        face.at.reduce((sum, _, i) => sum + toneAt(i), 0) / face.at.length;\n")
r("      const push = (p: Vec3, normal: Vec3) => this.vertices.push(...p, ...normal, tone, inset(p));","      const push = (p: Vec3, normal: Vec3, tone: number) =>\n        this.vertices.push(...p, ...normal, tone, inset(p));")
r("if (!side.hard && inset(a) < 1e-6 && inset(b) < 1e-6) {","if (!side.hard && side.length > FINE && inset(a) < 1e-6 && inset(b) < 1e-6) {")
r('''          push(a, na);
          push(mid, nm);
          push(centre, middle);
          push(mid, nm);
          push(b, nb);
          push(centre, middle);
''','''          const tm = (toneAt(i) + toneAt(i + 1)) / 2;
          push(a, na, toneAt(i));
          push(mid, nm, tm);
          push(centre, middle, middleTone);
          push(mid, nm, tm);
          push(b, nb, toneAt(i + 1));
          push(centre, middle, middleTone);
''')
r('''        push(a, na);
        push(b, nb);
        push(centre, middle);
''','''        push(a, na, toneAt(i));
        push(b, nb, toneAt(i + 1));
        push(centre, middle, middleTone);
''')
r("const CREASE = Math.cos((30 * Math.PI) / 180);","const CREASE = Math.cos((30 * Math.PI) / 180);\n\n/** Sides shorter than this are too small for their own share of a rounded edge. */\nconst FINE = 0.012;")
r("      /** 0..1 facet tone of each band, instead of a random one. */\n      tone?: (band: number) => number;","      /** 0..1 tone at each ring, blended between them, instead of random facet tones. */\n      tone?: (ring: number) => number;\n      /** Round each corner of the rings off over this share of its sides; the flats keep their materials. */\n      round?: number;")
r("...(options.tone ? { tone: options.tone(r) } : {}),","...(options.tone\n            ? { tones: [options.tone(r), options.tone(r), options.tone(r + 1), options.tone(r + 1)] }\n            : {}),")
r("      tone?: (band: number) => number;\n","      tone?: (ring: number) => number;\n")
r('''    const count = (rings[0] as readonly Vec3[]).length;
    const points = rings.flat();
''','''    if (options.round !== undefined) {
      const { round, ...rest } = options;
      this.skin(
        rings.map((ring) => roundedRing(ring, round)),
        typeof material === 'function'
          ? (band, side) => material(band, Math.floor(side / ROUND_STEPS))
          : material,
        rest
      );
      return;
    }
    const count = (rings[0] as readonly Vec3[]).length;
    const points = rings.flat();
''')
r("function dot(a: Vec3, b: Vec3): number {",'''/** Points a rounded corner is cut into. */
const ROUND_STEPS = 4;

/**
 * A ring with its corners rounded over `share` of the sides that meet there. Corner k's points come
 * first and the flat of side k after them, so side k's material covers both.
 */
function roundedRing(ring: readonly Vec3[], share: number): Vec3[] {
  return ring.flatMap((corner, k) => {
    const before = ring[(k + ring.length - 1) % ring.length] as Vec3;
    const after = ring[(k + 1) % ring.length] as Vec3;
    const from = add(corner, sub(before, corner), share);
    const to = add(corner, sub(after, corner), share);
    return Array.from({ length: ROUND_STEPS }, (_, i): Vec3 => {
      const t = i / (ROUND_STEPS - 1);
      return [0, 1, 2].map(
        (c) =>
          (from[c] as number) * (1 - t) ** 2 +
          2 * (corner[c] as number) * t * (1 - t) +
          (to[c] as number) * t * t
      ) as unknown as Vec3;
    });
  });
}

function dot(a: Vec3, b: Vec3): number {''')
r("    const sides = options.sides ?? 32;\n    const squash","    const sides =\n      options.sides ?? roundness(Math.max(...profile.map(([, radius]) => radius)));\n    const squash")
r("material: HeroMaterial, sides = 12): void {","material: HeroMaterial, sides = roundness(radius)): void {")
r("    sides = 10,\n    steps = 8\n","    sides = roundness(radius),\n    steps = 7\n")
r("options.segments ?? 36;\n    const sides = options.sides ?? 10;","options.segments ?? roundness(radius + thickness);\n    const sides = options.sides ?? Math.max(6, Math.round(roundness(thickness) * 0.7));")
r("function sub(a: Vec3, b: Vec3): Vec3 {",'''/** Sides that make a part of this radius look round from as near as the stage brings it. */
function roundness(radius: number): number {
  return Math.min(48, Math.max(8, 2 * Math.round(4 + Math.sqrt(radius) * 48)));
}

function sub(a: Vec3, b: Vec3): Vec3 {''')
r("        this.rod(chord(k, t0), chord((k + 1) % 3, t1), radius * 0.62, material, 5);\n        this.rod(chord(k, t1), chord((k + 1) % 3, t1), radius * 0.62, material, 5);","        this.rod(chord(k, t0), chord((k + 1) % 3, t1), radius * 0.62, material, 6);\n        this.rod(chord(k, t1), chord((k + 1) % 3, t1), radius * 0.62, material, 6);")
r("this.rod(chord(k, 0), chord(k, 1), radius, material, 6);","this.rod(chord(k, 0), chord(k, 1), radius, material);")
save()

import re
# Drop explicit counts from round parts: `roundness` owns them. Keep 6-8 where a part is meant to be faceted (turned with sides 8 & phase 0).
for f in ['modules','scoutHero']:
    load(f'src/rendering/hangar/hero/{f}.ts')
    s=re.sub(r",\s*\{ segments: \d+ \}","",s)
    s=re.sub(r"segments: \d+, ","",s)
    s=re.sub(r",\s*\{\s*sides: (?:1\d|[23]\d|4\d|8|10),?\s*\}","",s)
    s=re.sub(r"\bsides: (?:1\d|[23]\d|4\d),\s*","",s)
    s=re.sub(r"(s\.rod\([^;]*?), (?:[5-9]|1\d)\);",r"\1);",s)
    s=re.sub(r"(material|steel|copper|rubber|light|mech),\n\s*[5-7]\n(\s*)\)",r"\1\n\2)",s)
    save()
load('src/rendering/hangar/hero/modules.ts')
r("tone: (band) => (band + 0.5) / steps,","tone: (ring) => ring / steps,",2)
r("const tubes = Math.round(sides / 4);","const tubes = 12;")
r("0.0022, options.neck ?? copper, 6, 3);","0.0022, options.neck ?? copper, 6, 2);")
save()
load('src/rendering/hangar/hero/heroPass.ts')
s=s.replace("flat out float v_tone","out float v_tone").replace("flat in float v_tone","in float v_tone")
save()
load('src/rendering/hangar/hero/heroRaster.ts')
r("      const code = at(v, o + 6);","      const code = mix(6);")
save()
load('src/rendering/hangar/hero/heroLight.ts')
r("  keyColor: [1.32, 1.24, 1.12] as Rgb,","  keyColor: [1.62, 1.48, 1.28] as Rgb,")
r("  rimDiffuse: 0.62,\n  rimEdge: 1.7,\n  rimSpecular: 1.5,","  rimDiffuse: 0.75,\n  rimEdge: 2.2,\n  rimSpecular: 2.4,")
save()
load('src/rendering/hangar/hero/scoutHero.ts')
r("""      caps: [mech, mech],
    }
  );
}""","""      caps: [mech, mech],
      round: 0.2,
    }
  );
}

/** A point on the shoulder plane of the port shells, `up` it from the waist (0) to the crown (1), and the way it faces. */
function shoulderAt(x: number, up: number): { at: Vec3; out: Vec3 } {
  const { half, top } = hullAt(x);
  const h = top - 0.05;
  const [y0, z0] = [half, 0.05 + h * 0.594];
  const [y1, z1] = [half * 0.42, top];
  return { at: [x, y0 + (y1 - y0) * up, z0 + (z1 - z0) * up], out: [0, z1 - z0, y0 - y1] };
}

/** Paint shop marks on the shells: what a ground crew reads, down to the smallest line. */
function decals(s: Solid): void {
  const line = (text: string, x: number, up: number, height: number, material?: HeroMaterial) => {
    const { at, out } = shoulderAt(x, up);
    stencilText(s, text, at, [-1, 0, 0], out, height, material);
  };
  line('GR-07', -0.015, 0.68, 0.034);
  line('SURVEY CORPS', -0.014, 0.24, 0.0085);
  line('RESCUE', 0.075, 0.9, 0.0085, amber);
  line('PULL TO JETTISON', -0.206, 0.22, 0.0062);
  line('LIFT HERE', -0.39, 0.22, 0.0075, amber);
  // Warning wedges along the gun line, and a crew stripe over the shoulder.
  for (const x of [-0.236, -0.225, -0.214]) {
    const { at, out } = shoulderAt(x, 0.52);
    s.mark(at, [0, out[2], -out[1]], out, [0.05, 0.0052], HERO.stencil);
  }
}""")
r("    stencilText(s, 'GR-07', [-0.02, 0.1645, 0.124], [-1, 0, 0], [0, 1, 0.5], 0.026);\n","    decals(s);\n")
# keel tray & coaming in carbon
i=s.index("      section(0.62, 0.03, -0.012, 0.03, { crown: 1, keel: 0.7 }),\n    ],\n    slate\n  );")
s=s[:i]+s[i:].replace("    ],\n    slate\n  );","    ],\n    carbon,\n    { round: 0.2 }\n  );",1)
r("      section(x, half + 0.018, z0 - 0.02, z0 + 0.012, { crown: 0.9, keel: 1 })\n    ),\n    mech\n  );","      section(x, half + 0.018, z0 - 0.02, z0 + 0.012, { crown: 0.9, keel: 1 })\n    ),\n    carbon\n  );")
r("const { paint, ceramic, steel, mech, glass, light, rubber, copper, amber, slate, lamp } = HERO;","const { paint, ceramic, steel, mech, glass, light, rubber, copper, amber, slate, lamp, carbon } =\n  HERO;")
save()
