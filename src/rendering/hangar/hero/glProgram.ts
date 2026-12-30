/** Compiling, linking and allocating for the hero stages' WebGL2 renderers. */

export interface GlProgram<Name extends string> {
  readonly program: WebGLProgram;
  readonly at: Readonly<Record<Name, WebGLUniformLocation | null>>;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = made(gl.createShader(type));
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** The programs each context has not yet said are linked. */
const linking = new WeakMap<WebGL2RenderingContext, WebGLProgram[]>();

/** Whether every program handed to `gl` can be used without holding the page; finding out never does. */
export function programsLinked(gl: WebGL2RenderingContext): boolean {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  if (!parallel || gl.isContextLost()) {
    return true;
  }
  const left = (linking.get(gl) ?? []).filter(
    (program) => !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)
  );
  linking.set(gl, left);
  return left.length === 0;
}

/**
 * Give way a frame at a time until the graphics card has done all it was given. Asking never holds
 * the page; handing it more data while it builds a shader does, until the shader is built.
 */
export function* caughtUp(gl: WebGL2RenderingContext): Generator<false, void> {
  const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!mark) {
    // The context is lost, and nothing is on its way.
    return;
  }
  gl.flush();
  while (!gl.isContextLost() && gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED) {
    yield false;
  }
  gl.deleteSync(mark);
}

/**
 * Hand a program to the browser, which links it beside the page. Asking how that went holds the page
 * until it is done, so nothing asks before the program is first used; a broken one throws there.
 */
export function linkProgram<Name extends string>(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  names: readonly Name[]
): GlProgram<Name> {
  const program = made(gl.createProgram());
  const shaders = [
    compile(gl, gl.VERTEX_SHADER, vertex),
    compile(gl, gl.FRAGMENT_SHADER, fragment),
  ];
  for (const shader of shaders) {
    gl.attachShader(program, shader);
  }
  // Switched on before the link, or the browser keeps no note of when it is done.
  gl.getExtension('KHR_parallel_shader_compile');
  gl.linkProgram(program);
  // Sent off now: it would wait here until the page next needs an answer.
  gl.flush();
  linking.set(gl, [...(linking.get(gl) ?? []), program]);
  let known: Record<Name, WebGLUniformLocation | null> | null = null;
  const linked = (): Record<Name, WebGLUniformLocation | null> => {
    if (known) {
      return known;
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = [gl.getProgramInfoLog(program), ...shaders.map((s) => gl.getShaderInfoLog(s))];
      throw new Error(`Hero stage program failed to link: ${logs.filter(Boolean).join('\n')}`);
    }
    for (const shader of shaders) {
      gl.deleteShader(shader);
    }
    const at = {} as Record<Name, WebGLUniformLocation | null>;
    for (const name of names) {
      at[name] = gl.getUniformLocation(program, name);
    }
    known = at;
    return at;
  };
  return {
    get program() {
      linked();
      return program;
    },
    get at() {
      return linked();
    },
  };
}

/** A created GL object, or a loud failure. */
export function made<T>(value: T | null): T {
  if (value === null) {
    throw new Error('Hero stage could not allocate a GL object');
  }
  return value;
}

/** How long `byTurns` keeps the page before it gives way, in milliseconds. */
const TURN_MS = 8;

/** Does `each` for all of `items`, giving way a frame whenever that has held the page a while. */
export function* byTurns<T>(items: Iterable<T>, each: (item: T) => void): Generator<false, void> {
  let since = performance.now();
  for (const item of items) {
    each(item);
    if (performance.now() - since > TURN_MS) {
      yield false;
      since = performance.now();
    }
  }
}
