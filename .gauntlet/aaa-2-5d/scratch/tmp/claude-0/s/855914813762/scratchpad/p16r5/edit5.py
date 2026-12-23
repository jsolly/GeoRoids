def load(p):
    global s,P; P=p; s=open(p).read()
def save(): open(P,'w').write(s)
def r(a,b,n=1):
    global s
    assert s.count(a)==n,(s.count(a),a[:90]); s=s.replace(a,b)
load('src/rendering/hangar/hero/solid.ts')
r("\n/** Sides shorter than this are too small for their own share of a rounded edge. */\nconst FINE = 0.012;","\n/** Tubes and tori are round however few sides they have. */\nconst ROUND = Math.cos((62 * Math.PI) / 180);")
r("  mesh(points: readonly Vec3[], faces: readonly Face[]): void {","  mesh(points: readonly Vec3[], faces: readonly Face[], crease = CREASE): void {")
r("if (Math.abs(along) > CREASE) {","if (Math.abs(along) > crease) {")
r("Math.abs(dot(n, m)) > CREASE;","Math.abs(dot(n, m)) > crease;")
i=s.index("      for (const [i, side] of sides.entries()) {\n        if (side.length < 1e-7)")
j=s.index("  /**\n   * Skin rings of equal point count")
s=s[:i]+'''      const at = (i: number) => placed[face.at[i % face.at.length] as number] as Vec3;
      const corner = (i: number) => corners[i % face.at.length] as Vec3;
      const half = (i: number): [Vec3, Vec3, number] => [
        add(at(i), sub(at(i + 1), at(i)), 0.5),
        unit(add(corner(i), corner(i + 1))),
        (toneAt(i) + toneAt(i + 1)) / 2,
      ];
      const whole = (i: number): [Vec3, Vec3, number] => [at(i), corner(i), toneAt(i)];
      const quad = (...q: [Vec3, Vec3, number][]) => {
        for (const k of [0, 1, 2, 0, 2, 3]) {
          push(...(q[k] as [Vec3, Vec3, number]));
        }
      };
      if (sides.length === 4 && sides.every((side) => side.length > 1e-7)) {
        const hard = sides.map((side) => side.hard);
        if (!hard.includes(true)) {
          quad(whole(0), whole(1), whole(2), whole(3));
          continue;
        }
        const first = hard[0] === true ? 0 : 1;
        if (hard[first] === hard[first + 2] && hard[1 - first] !== true && hard[3 - first] !== true) {
          // Hard along two facing sides: the distance climbs to the middle line and falls again.
          quad(whole(first), whole(first + 1), half(first + 1), half(first + 3));
          quad(half(first + 3), half(first + 1), whole(first + 2), whole(first + 3));
          continue;
        }
      }
      for (const [i, side] of sides.entries()) {
        if (side.length < 1e-7) {
          continue;
        }
        const middlePoint: [Vec3, Vec3, number] = [centre, middle, middleTone];
        if (!side.hard && inset(at(i)) < 1e-6 && inset(at(i + 1)) < 1e-6) {
          // A gentle side between two hard ones: split where the distance peaks.
          push(...whole(i));
          push(...half(i));
          push(...middlePoint);
          push(...half(i));
          push(...whole(i + 1));
          push(...middlePoint);
          continue;
        }
        push(...whole(i));
        push(...whole(i + 1));
        push(...middlePoint);
      }
    }
  }

'''+s[j:]
r("      round?: number;","      round?: number;\n      /** Cosine of the sharpest turn that still reads as one smooth surface. */\n      crease?: number;")
r("      faces.push({ at: ring.map((k) => (rings.length - 1) * count + k), material: caps[1] });\n    }\n    this.mesh(points, faces);","      faces.push({ at: ring.map((k) => (rings.length - 1) * count + k), material: caps[1] });\n    }\n    this.mesh(points, faces, options.crease);")
r("      tone?: (ring: number) => number;\n    } = {}\n  ): void {\n    const axis","      tone?: (ring: number) => number;\n      crease?: number;\n    } = {}\n  ): void {\n    const axis")
r("      ...(options.tone ? { tone: options.tone } : {}),\n","      ...(options.tone ? { tone: options.tone } : {}),\n      ...(options.crease === undefined ? {} : { crease: options.crease }),\n")
r("      material,\n      { sides }\n    );\n  }","      material,\n      { sides, crease: ROUND }\n    );\n  }")
r("    this.skin(rings, material);\n  }\n\n  /** A torus","    this.skin(rings, material, { crease: ROUND });\n  }\n\n  /** A torus")
# torus mesh end
k=s.index("  /** Hex bolts in a circle"); m=s.rindex("    this.mesh(points, faces);",0,k)
s=s[:m]+"    this.mesh(points, faces, ROUND);"+s[m+len("    this.mesh(points, faces);"):]
r("return Math.min(48, Math.max(8, 2 * Math.round(4 + Math.sqrt(radius) * 48)));","return Math.min(48, Math.max(8, 2 * Math.round(2 + Math.sqrt(radius) * 56)));")
r("options.sides ?? roundness(Math.max(...profile.map(([, radius]) => radius)));","options.sides ?? Math.max(16, roundness(Math.max(...profile.map(([, radius]) => radius))));")
save()
load('src/rendering/hangar/hero/scoutHero.ts')
r("  line('GR-07', -0.015, 0.68, 0.034);","  line('GR-07', -0.262, 0.5, 0.036);")
r("  line('LIFT HERE', -0.39, 0.22, 0.0075, amber);","  line('LIFT HERE', -0.43, 0.14, 0.0075, amber);")
r("  line('PULL TO OPEN', -0.206, 0.22, 0.0062);","  line('PULL TO OPEN', -0.3, 0.9, 0.0062);")
save()
