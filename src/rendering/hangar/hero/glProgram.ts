/** Compiling, linking and allocating for the hero stages' WebGL2 renderers. */

export interface GlProgram<Name extends string> {
  readonly program: WebGLProgram;
  readonly at: Readonly<Record<Name, WebGLUniformLocation | null>>;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = made(gl.createShader(type));
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader) ?? 'no log';
    gl.deleteShader(shader);
    throw new Error(`Hero stage shader failed to compile: ${log}`);
  }
  return shader;
}

export function linkProgram<Name extends string>(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  names: readonly Name[]
): GlProgram<Name> {
  const program = made(gl.createProgram());
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(
      `Hero stage program failed to link: ${gl.getProgramInfoLog(program) ?? 'no log'}`
    );
  }
  const at = {} as Record<Name, WebGLUniformLocation | null>;
  for (const name of names) {
    at[name] = gl.getUniformLocation(program, name);
  }
  return { program, at };
}

/** A created GL object, or a loud failure. */
export function made<T>(value: T | null): T {
  if (value === null) {
    throw new Error('Hero stage could not allocate a GL object');
  }
  return value;
}
