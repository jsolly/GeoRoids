def load(p):
    global s,P; P=p; s=open(p).read()
def save(): open(P,'w').write(s)
def r(a,b,n=1):
    global s
    assert s.count(a)==n,(s.count(a),a[:90]); s=s.replace(a,b)
load('src/rendering/hangar/hero/solid.ts')
i=s.index("      for (let i = 0; i < face.at.length; i++) {\n        const ia"); j=s.index("  /**\n   * Skin rings of equal point count")
s=s[:i]+'''      const sides = face.at.map((ia, i) => {
        const ib = face.at[(i + 1) % face.at.length] as number;
        const a = placed[ia] as Vec3;
        const run = sub(placed[ib] as Vec3, a);
        const length = Math.hypot(run[0], run[1], run[2]);
        const hard =
          length > 1e-7 &&
          !(shared.get(key(ia, ib)) ?? []).some((other) => {
            const m = normals[other] as Vec3;
            return other !== index && Math.abs(dot(n, m)) > CREASE;
          });
        return { a, run, length, hard };
      });
      // How far a point lies from the nearest hard edge's line.
      const inset = (p: Vec3): number => {
        let least = NO_EDGE;
        for (const { a, run, length, hard } of sides) {
          if (hard) {
            const away = cross(run, sub(p, a));
            least = Math.min(least, Math.hypot(away[0], away[1], away[2]) / length);
          }
        }
        return least;
      };
      const push = (p: Vec3, normal: Vec3) => this.vertices.push(...p, ...normal, tone, inset(p));
      for (const [i, side] of sides.entries()) {
        if (side.length < 1e-7) {
          continue;
        }
        const a = side.a;
        const b = placed[face.at[(i + 1) % face.at.length] as number] as Vec3;
        const na = corners[i] as Vec3;
        const nb = corners[(i + 1) % face.at.length] as Vec3;
        if (!side.hard && inset(a) < 1e-6 && inset(b) < 1e-6) {
          // A gentle side between two hard ones: the distance climbs to its middle and falls again.
          const mid = add(a, side.run, 0.5);
          const nm = unit(add(na, nb));
          push(a, na);
          push(mid, nm);
          push(centre, middle);
          push(mid, nm);
          push(b, nb);
          push(centre, middle);
          continue;
        }
        push(a, na);
        push(b, nb);
        push(centre, middle);
      }
    }
  }

'''+s[j:]
r("  /** Glossy black composite, woven. */\n  carbon: 16,","  /** Glossy black composite, woven. */\n  carbon: 16,\n  /** The scorched wall inside a bell: its facet tone says how near the throat, and it glows there. */\n  bore: 17,")
save()
load('src/rendering/hangar/hero/heroRaster.ts')
i=s.index("/** The unit way in from a facet"); j=s.index("export class HeroRaster {")
s=s[:i]+'''/** The unit way in from a facet triangle's hard edge: how the distance to it grows; zero for a smooth one. */
function inwardOf(v: Float32Array, o: number, out: [number, number, number]): void {
  const [ea, eb, ec] = [at(v, o + 7), at(v, o + 15), at(v, o + 23)];
  out.fill(0);
  if (Math.abs(eb - ea) + Math.abs(ec - ea) < 1e-6) {
    return;
  }
  const b: number[] = [];
  const c: number[] = [];
  let [bb, bc, cc] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const x = at(v, o + 8 + k) - at(v, o + k);
    const y = at(v, o + 16 + k) - at(v, o + k);
    b.push(x);
    c.push(y);
    bb += x * x;
    bc += x * y;
    cc += y * y;
  }
  const area = bb * cc - bc * bc;
  if (area < 1e-16) {
    return;
  }
  const alongB = ((eb - ea) * cc - (ec - ea) * bc) / area;
  const alongC = ((ec - ea) * bb - (eb - ea) * bc) / area;
  for (const k of [0, 1, 2] as const) {
    out[k] = (b[k] as number) * alongB + (c[k] as number) * alongC;
  }
  const length = Math.hypot(out[0], out[1], out[2]) || 1;
  for (const k of [0, 1, 2] as const) {
    out[k] /= length;
  }
}

'''+s[j:]
save()
load('src/rendering/hangar/hero/heroLight.ts')
r('''  [HERO.deck]: {
    base: [0.03, 0.042, 0.058],
    metal: 0,
    rough: 0.24,
    coat: 0.35,''','''  [HERO.deck]: {
    base: [0.022, 0.031, 0.043],
    metal: 0,
    rough: 0.62,
    coat: 0.05,''')
i=s.index("  [HERO.carbon]: {"); j=s.index("};",i)
s=s[:j]+'''  [HERO.bore]: {
    base: [0.075, 0.07, 0.068],
    metal: 0.5,
    rough: 0.62,
    coat: 0,
    chip: 0,
    plates: 0,
    glow: 0,
  },
'''+s[j:]
r("  highlightFill: 0.04,\n  highlightEdge: 0.26,","  highlightFill: 0.012,\n  highlightEdge: 0.15,")
r("  lampColor: [2, 1.35, 0.7] as Rgb,","  /** What a hot throat paints on the wall of its bell: near it, then where the metal only glows. */\n  boreNear: [0.75, 1.15, 1.25] as Rgb,\n  boreFar: [0.62, 0.17, 0.045] as Rgb,\n  lampColor: [2, 1.35, 0.7] as Rgb,")
r('''    if (s.material === HERO.deck) {
      // A hull''','''    if (s.material === HERO.bore) {
      out[c] += (L.boreNear[c] * s.tone ** 5 + L.boreFar[c] * s.tone ** 2) * s.glow;
    }
    if (s.material === HERO.deck) {
      // A hull''')
r('''vec3(0.0);
  return marks + body''','''vec3(0.0);
  if (material == ${HERO.bore}) {
    marks = (${glslVec3(L.boreNear)} * pow(toneIn, 5.0) + ${glslVec3(L.boreFar)} * toneIn * toneIn) * glow;
  }
  return marks + body''')
r("const wander = L.warp * (finish.metal > 0.9 ? 0.6 : 1);","const wander = L.warp * (s.material === HERO.deck ? 0.1 : finish.metal > 0.9 ? 0.6 : 1);")
r("* (metal > 0.9 ? 0.6 : 1.0);","* (material == ${HERO.deck} ? 0.1 : metal > 0.9 ? 0.6 : 1.0);")
save()
load('src/rendering/hangar/hero/modules.ts')
i=s.index("/** A bored-out bell"); j=s.index("function mountRing")
s=s[:i]+'''/**
 * A thrust bell: a contoured skin stained by heat from its neck to its lip, hoops round it, a
 * rolled lip, and a scorched bore down to an injector plate with its ring of burning ports.
 */
function bell(
  s: Solid,
  x: number,
  throat: number,
  mouth: number,
  length: number,
  options: { sides?: number; wall?: number; ribs?: number; neck?: HeroMaterial } = {}
): void {
  const sides = options.sides ?? 48;
  const wall = options.wall ?? 0.006;
  const steps = 14;
  const flare = (t: number) => throat + (mouth - throat) * t ** 0.62;
  const outer = Array.from({ length: steps + 1 }, (_, k): readonly [number, number] => {
    const t = k / steps;
    return [t * length, flare(t)];
  });
  s.turned([x, 0, 0], AFT, outer, heat, {
    sides,
    caps: [mech, null],
    tone: (band) => (band + 0.5) / steps,
  });
  // The lip is rolled over a bead of bright steel.
  s.ring([x - length, 0, 0], AFT, mouth - wall * 0.5, wall * 0.75, steel, { segments: sides });
  const inner = [...outer].reverse().map(([a, r]) => [a, Math.max(0.004, r - wall)] as const);
  s.turned([x, 0, 0], AFT, inner, bore, {
    sides,
    caps: [null, null],
    tone: (band) => (band + 0.5) / steps,
  });
  const plate = Math.max(0.004, throat - wall);
  const face: Vec3 = [x - length * 0.05, 0, 0];
  s.turned(
    face,
    AFT,
    [
      [0, plate],
      [0.002, plate * 0.94],
    ],
    mech,
    { sides: 24, caps: [null, mech] }
  );
  // A pintle in the middle, and the ports round it, each a small fire of its own.
  s.turned(
    face,
    AFT,
    [
      [0, plate * 0.34],
      [plate * 0.35, plate * 0.3],
      [plate * 0.62, plate * 0.12],
      [plate * 0.68, 0.0015],
    ],
    steel,
    { sides: 20 }
  );
  const ports = 10;
  for (let k = 0; k < ports; k++) {
    const angle = (k / ports) * Math.PI * 2;
    s.turned(
      [face[0] - 0.0015, Math.cos(angle) * plate * 0.66, Math.sin(angle) * plate * 0.66],
      AFT,
      [
        [0, plate * 0.14],
        [plate * 0.05, plate * 0.14],
      ],
      hot,
      { sides: 12 }
    );
  }
  const ribs = options.ribs ?? 0;
  for (let k = 0; k < ribs; k++) {
    const t = 0.2 + (k / Math.max(1, ribs)) * 0.72;
    s.ring([x - t * length, 0, 0], AFT, flare(t) + 0.0012, 0.0034, steel, { segments: sides, sides: 8 });
  }
  // Cooling tubes run down the skin between the hoops.
  const tubes = Math.round(sides / 4);
  for (let k = 0; k < tubes; k++) {
    const angle = ((k + 0.5) / tubes) * Math.PI * 2;
    const at = (t: number): Vec3 => [
      x - t * length,
      Math.cos(angle) * (flare(t) + 0.0006),
      Math.sin(angle) * (flare(t) + 0.0006),
    ];
    s.pipe([at(0.02), at(0.12), at(0.3), at(0.52)], 0.0022, options.neck ?? copper, 6, 3);
  }
}

'''+s[j:]
r("const { paint, ceramic, steel, mech, glass, hot, light, rubber, copper, amber, slate, foil } = HERO;",'''const {
  paint,
  ceramic,
  steel,
  mech,
  glass,
  hot,
  light,
  rubber,
  copper,
  amber,
  slate,
  foil,
  heat,
  bore,
  carbon,
} = HERO;''')
# drop explicit low side counts on round parts
import re
s=re.sub(r"sides: (1[2-9]|2[0-4]),? ?wall",lambda m:"wall",s)
def up(m):
    k=int(m.group(2)); return f"{m.group(1)}: {k*2}" if k>=9 and k<=24 else m.group(0)
head,tail=s[:s.index("function mountRing")],s[s.index("function mountRing"):]
tail=re.sub(r"(sides|segments): (\d+)",up,tail)
tail=re.sub(r"(bell\([^;]*?)sides: 32, ?|(bell\([^;]*?), \{ sides: 32 \}",lambda m:(m.group(1) or m.group(2)),tail)
s=head+tail
save()
