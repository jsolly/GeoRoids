W='/home/user/wt-p1-floor/src/rendering/'
def sub(path, pairs):
    s=open(W+path).read()
    for a,b in pairs:
        assert s.count(a)==1,(path,s.count(a),a[:80])
        s=s.replace(a,b)
    open(W+path,'w').write(s)
sub('scene/sceneBuilder.ts',[
("import { mineralLook } from './rockMinerals';","import { mineralLook } from './rockMinerals';\nimport { rockBreakHoldMs } from '../../constants/rock-break';"),
("const KNOCK_FULL_SPEED = 3;","const KNOCK_FULL_SPEED = 1.8;\n/** A softer touch than this share of it rings nothing. */\nconst KNOCK_LEAST = 0.2;"),
("""      this.strikes.add('knock', position, 0, Math.min(1, speed / KNOCK_FULL_SPEED), KNOCK_LIGHT);
""","""      const strength = Math.min(1, speed / KNOCK_FULL_SPEED);
      if (strength >= KNOCK_LEAST) {
        this.strikes.add('knock', position, 0, strength, KNOCK_LIGHT);
      }
"""),
])
sub('scene/floorSurge.ts',[
("""  /** Light on the ground: a share""","""  /**
   * The ground and its contours bow away from a crest: world units moved per unit of the field's
   * slope, and the most any point moves, so a line bends round a swell and springs back.
   */
  bow: 15,
  bowMost: 8,
  /** Light on the ground: a share"""),
("""/**
 * GLSL shared by the composite and the contour ink: `u_surge` holds light in rgb and height in
 * alpha (in `heightUnit`s) over the view; `u_surgeView` is the view's centre and 1 / its world size (y down), and
 * `u_surgeStep` one texel in uv and twice its world size.
 */
export const FLOOR_SURGE_GLSL = `
uniform sampler2D u_surge;
uniform vec4 u_surgeView;
vec2 surgeUv(vec2 world) {
  vec2 at = (world - u_surgeView.xy) * u_surgeView.zw;
  return vec2(0.5 + at.x, 0.5 - at.y);
}
float surgeStrength(vec3 light) { return max(light.r, max(light.g, light.b)); }
`;

export const FLOOR_SURGE_GROUND_GLSL = `
uniform vec4 u_surgeStep;
""","""/**
 * GLSL shared by the composite and the contour ink: `u_surge` holds light in rgb and height in
 * alpha (in `heightUnit`s) over the view, and `u_surgeStep` is one texel in uv and twice its
 * world size. `surgeBow` is how far the swell under a point pushes the ground there: the ink
 * moves its ends by it and the composite shades the ground it came from, so a line and its
 * terrace edge bow as one.
 */
export const FLOOR_SURGE_GLSL = `
uniform highp sampler2D u_surge;
uniform highp vec4 u_surgeStep;
vec2 surgeBow(vec2 uv) {
  vec2 reach = u_surgeStep.xy * 2.0;
  float dx = textureLod(u_surge, uv + vec2(reach.x, 0.0), 0.0).a - textureLod(u_surge, uv - vec2(reach.x, 0.0), 0.0).a;
  float dy = textureLod(u_surge, uv - vec2(0.0, reach.y), 0.0).a - textureLod(u_surge, uv + vec2(0.0, reach.y), 0.0).a;
  vec2 bow = vec2(dx, dy) / (u_surgeStep.zw * 2.0) * ${glslFloat(FLOOR_SURGE.heightUnit * FLOOR_SURGE.bow)};
  return -bow / (1.0 + length(bow) / ${glslFloat(FLOOR_SURGE.bowMost)});
}`;

/** For the ink alone: `u_surgeView` is the view's centre and 1 / its world size (y down). */
export const FLOOR_SURGE_INK_GLSL = `${FLOOR_SURGE_GLSL}
uniform highp vec4 u_surgeView;
vec2 surgeUv(vec2 world) {
  vec2 at = (world - u_surgeView.xy) * u_surgeView.zw;
  return vec2(0.5 + at.x, 0.5 - at.y);
}`;

export const FLOOR_SURGE_GROUND_GLSL = `${FLOOR_SURGE_GLSL}
"""),
])
sub('gl/glShaders.ts',[
("import { FLOOR_SURGE, FLOOR_SURGE_GLSL, FLOOR_SURGE_GROUND_GLSL } from","import { FLOOR_SURGE, FLOOR_SURGE_GROUND_GLSL, FLOOR_SURGE_INK_GLSL } from"),
("""${CONTOUR_RAIL_GLSL}
void main() {
  vec2 a = i_segment.xy;
  vec2 b = i_segment.zw;
""","""${CONTOUR_RAIL_GLSL}
${FLOOR_SURGE_INK_GLSL}
void main() {
  vec2 a = i_segment.xy;
  vec2 b = i_segment.zw;
  if (u_floorLit > 0.5) {
    a += surgeBow(surgeUv(a));
    b += surgeBow(surgeUv(b));
  }
"""),
("""${RELIEF_GLSL}
${FLOOR_SURGE_GLSL}
void main() {
  float dx""","""${RELIEF_GLSL}
${FLOOR_SURGE_INK_GLSL}
void main() {
  float dx"""),
("  float swollen = surgeStrength(swell);","  float swollen = max(swell.r, max(swell.g, swell.b));"),
("""${FLOOR_SURGE_GLSL}
${FLOOR_SURGE_GROUND_GLSL}""","""${FLOOR_SURGE_GROUND_GLSL}"""),
("""      vec4 relief = sampleRelief(u_floor, u_floorControls, world, u_floorMap);
""","""      vec4 relief = sampleRelief(u_floor, u_floorControls, world - surgeBow(v_uv), u_floorMap);
"""),
])
s=open(W+'gl/glSceneRenderer.ts').read()
s=s.replace("""    | 'u_surge'
    | 'u_surgeView'
""","""    | 'u_surge'
    | 'u_surgeView'
    | 'u_surgeStep'
""").replace("""      'u_surge',
      'u_surgeView',
""","""      'u_surge',
      'u_surgeView',
      'u_surgeStep',
""")
s=s.replace("this.bindSurge(targets, lu.u_surge as WebGLUniformLocation);","this.bindSurge(\n      targets,\n      view,\n      lu.u_surge as WebGLUniformLocation,\n      lu.u_surgeStep as WebGLUniformLocation\n    );")
s=s.replace("""    this.bindSurge(targets, cu.u_surge as WebGLUniformLocation);
    gl.uniform4f(
      cu.u_surgeStep as WebGLUniformLocation,
      1 / targets.surgeWidth,
      1 / targets.surgeHeight,
      (2 * view.width) / (view.zoom * targets.surgeWidth),
      (2 * view.height) / (view.zoom * targets.surgeHeight)
    );
""","""    this.bindSurge(
      targets,
      view,
      cu.u_surge as WebGLUniformLocation,
      cu.u_surgeStep as WebGLUniformLocation
    );
""")
a="""  private bindSurge(targets: Targets, sampler: WebGLUniformLocation): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, targets.surge);
    gl.uniform1i(sampler, 5);
"""
assert a in s
s=s.replace(a,"""  private bindSurge(
    targets: Targets,
    view: Readonly<SceneView>,
    sampler: WebGLUniformLocation,
    step: WebGLUniformLocation
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, targets.surge);
    gl.uniform1i(sampler, 5);
    gl.uniform4f(
      step,
      1 / targets.surgeWidth,
      1 / targets.surgeHeight,
      (2 * view.width) / (view.zoom * targets.surgeWidth),
      (2 * view.height) / (view.zoom * targets.surgeHeight)
    );
""")
s=s.replace("/** Bind the surge field to texture unit 5 for the bound program. */","/** Bind the surge field to texture unit 5 for the bound program, with the size of its texels. */")
open(W+'gl/glSceneRenderer.ts','w').write(s)
