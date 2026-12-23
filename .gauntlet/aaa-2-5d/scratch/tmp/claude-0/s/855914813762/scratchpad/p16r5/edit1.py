import re
p='src/rendering/hangar/hero/heroLight.ts'
s=open(p).read()
def r(a,b,n=1):
    global s
    assert s.count(a)>=1,(a[:80]); s=s.replace(a,b,n)
# header
s=s[s.index("import {\n  glslFloat"):]
s='''/**
 * How the hangar's hero models take light (art canon, "Menu stage"): play's own
 * key, fill and highlight shoulder, on surfaces that have a finish and a
 * relief. Every hard edge is rounded, so it catches a line of light; plates bow,
 * tilt and meet in grooves, so no two answer a lamp alike; paint is a satin coat
 * under a clear one, plated, riveted and chipped to steel; bare steel, copper
 * and heat-stained bells mirror the bay's lamps in their own color; mechanisms
 * and rubber stay rough and dark. The stage adds the key's cast shadow, contact
 * shadow between parts, a cool rim from behind, a warm fill from the bay's
 * lamps, the glow of a module under the pointer and the spark of a module's
 * mount as it seats.
 *
 * `shadeHero` and `HERO_LIGHT_GLSL` are the same expression, so the WebGL2
 * renderer and the Canvas 2D twin draw one picture.
 */

'''+s
r("  shadeFacet,\n","  KEY_LIGHT,\n"); r("  glslFloat,\n  glslVec3,\n  hexToRgb,\n  type Rgb,\n  SHADING,\n  KEY_LIGHT,\n","  glslFloat,\n  glslVec3,\n  hexToRgb,\n  KEY_LIGHT,\n  type Rgb,\n  SHADING,\n")
# finishes
a=s.index("interface Finish {"); b=s.index("export const HERO_LIGHT = {")
def fin(name,base,metal,rough,coat,chip,plates,glow):
    return f'''  [HERO.{name}]: {{
    base: [{', '.join(str(v) for v in base)}],
    metal: {metal},
    rough: {rough},
    coat: {coat},
    chip: {chip},
    plates: {plates},
    glow: {glow},
  }},
'''
F=[('paint',(0.6,0.6,0.62),0,.44,.8,1,1,0),
('ceramic',(0.7,0.69,0.65),0,.56,.25,.8,1,0),
('steel',(0.56,0.58,0.61),1,.34,0,0,0,0),
('mech',(0.1,0.108,0.122),.35,.56,0,0,0,0),
('glass',(0.015,0.035,0.055),0,.03,1,0,0,0),
('hot',(0,0,0),0,1,0,0,0,1),
('light',(0,0,0),0,1,0,0,0,1),
('rubber',(0.022,0.024,0.028),0,.82,0,0,0,0),
('copper',(0.72,0.38,0.22),1,.3,0,0,0,0),
('amber',(0.8,0.42,0.06),0,.46,.5,.7,0,0),
('slate',(0.085,0.105,0.128),0,.46,.55,.9,1,0),
('lamp',(0,0,0),0,1,0,0,0,1),
('stencil',(0.8,0.82,0.82),0,.62,0,0,0,0),
('foil',(0.82,0.56,0.2),1,.2,0,0,0,0),
('deck',(0.03,0.042,0.058),0,.24,.35,0,0,0),
('heat',(0.6,0.6,0.6),1,.28,0,0,0,0),
('carbon',(0.026,0.028,0.032),0,.42,.8,.35,0,0)]
s=s[:a]+'''interface Finish {
  readonly base: Readonly<Rgb>;
  /** 0 dielectric, 1 metal: a metal mirrors the bay in its own color. */
  readonly metal: number;
  /** Spread of its highlight and of the mirrored bay, 0 sharp to 1 matte. */
  readonly rough: number;
  /** Strength of a clear glossy coat over it. */
  readonly coat: number;
  /** How far paint chips back from an edge; 0 for bare materials. */
  readonly chip: number;
  /** Strength of plate seams, rivets and plate-to-plate tone. */
  readonly plates: number;
  readonly glow: number;
}

/** Paint, light and glow take the crew color; `base` scales it for those. */
const FINISH: Readonly<Record<HeroMaterial, Finish>> = {
'''+''.join(fin(*f) for f in F)+'''};

/** Heat stains on a bell, from its cool throat flange (0) to the lip (1): bare, straw, bronze, violet, blue. */
const HEAT_STOPS: readonly (readonly [at: number, color: Readonly<Rgb>])[] = [
  [0, [0.58, 0.59, 0.6]],
  [0.24, [0.66, 0.53, 0.33]],
  [0.44, [0.56, 0.33, 0.2]],
  [0.62, [0.34, 0.24, 0.42]],
  [0.8, [0.2, 0.33, 0.52]],
  [1, [0.46, 0.49, 0.52]],
];

'''+s[b:]
# constants
r('''  /** Every hard edge catches a thin line of light. */
  edgeWidth: 0.0026,
  edgeGain: 0.5,
''','''  /** Every hard edge is rounded over this width, and its normal leans this far out at the corner. */
  bevel: 0.0052,
  bevelLean: 0.95,
  /** The thin line of worn light along it. */
  edgeWidth: 0.0026,
  edgeGain: 0.16,
  /** Plates bow outward, sit a little askew, and fall into the grooves between them. */
  pillow: 0.16,
  askew: 0.055,
  groove: 0.0042,
  grooveLean: 0.6,
  rivetLean: 0.55,
  /** Sheet metal is never quite flat: how far, and how often, a surface wanders. */
  warp: 0.07,
  warpScale: 9,
''')
r("  paintPower: 1.85,","  paintPower: 1.7,")
r("  flankPaint: [0.5, 0.42, 0.52] as Rgb,","  flankPaint: [0.72, 0.64, 0.72] as Rgb,")
r("  seamLip: 0.3,","  seamLip: 0.12,")
r("  bow: 0.22,","  bow: 0.1,")
r("  soot: 0.62,","  soot: 0.55,")
r('''  /** The bay mirrored in metal and gloss: overhead strip lights, a lit horizon, a dark floor. */
  strip: [2.3, 2.45, 2.6] as Rgb,
  stripOffsets: [-0.95, 0.12, 1.25] as const,
  stripHalfWidth: 0.17,
''','''  /** The key: its color and strength on a surface turned full to it, and its highlight's. */
  keyColor: [1.32, 1.24, 1.12] as Rgb,
  keySpecular: 2.6,
  specularMost: 5,
  /**
   * The bay mirrored in metal and gloss: rows of overhead lamps, by how far behind the zenith each
   * hangs (y over z) and how bright it burns, a lit horizon, wall lamps and a dark floor.
   */
  strip: [5.6, 5.9, 6.3] as Rgb,
  strips: [
    [-0.95, 0.5],
    [0.12, 0.8],
    [1.22, 1],
    [2.5, 0.85],
  ] as const,
  stripHalfWidth: 0.15,
  /** Each row is broken into lamps this far apart (x over z), lit for this share of it. */
  lampPitch: 1.35,
  lampShare: 0.74,
''')
# drop rough comment dup: gloss mentions
open(p,'w').write(s)
