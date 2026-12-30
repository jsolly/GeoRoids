import { byTurns, caughtUp, linkProgram, programsLinked } from './hangar/hero/glProgram';

/** A program and where its uniforms are. */
export interface GpuProgram<Name extends string> {
  readonly program: WebGLProgram;
  readonly uniforms: Readonly<Record<Name, WebGLUniformLocation>>;
}

function required<Name extends string>(
  at: Readonly<Record<Name, WebGLUniformLocation | null>>
): Record<Name, WebGLUniformLocation> {
  for (const [name, location] of Object.entries(at)) {
    if (location === null) {
      throw new Error(`A GPU program has no uniform ${name}`);
    }
  }
  return at as Record<Name, WebGLUniformLocation>;
}

/**
 * The single owner of every WebGL2 object the world renderer creates, including
 * partially completed initialization. Size-dependent targets are released and
 * reallocated through it on resize; `destroy` releases everything at once.
 */
export class GpuResources {
  private readonly programs = new Set<GpuProgram<string>>();
  private readonly buffers = new Set<WebGLBuffer>();
  private readonly arrays = new Set<WebGLVertexArrayObject>();
  private readonly textures = new Set<WebGLTexture>();
  private readonly framebuffers = new Set<WebGLFramebuffer>();
  private readonly renderbuffers = new Set<WebGLRenderbuffer>();

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Hands a program to the browser, which links it beside the page; its first use asks how that went. */
  program<Name extends string>(
    vertexSource: string,
    fragmentSource: string,
    names: readonly Name[]
  ): GpuProgram<Name> {
    const linked = linkProgram(this.gl, vertexSource, fragmentSource, names);
    let known: Record<Name, WebGLUniformLocation> | null = null;
    const uniforms = () => {
      known ??= required(linked.at);
      return known;
    };
    const program: GpuProgram<Name> = {
      get program() {
        uniforms();
        return linked.program;
      },
      get uniforms() {
        return uniforms();
      },
    };
    this.programs.add(program);
    return program;
  }

  /**
   * Gives way until every program can be used without holding the page: the browser is asked once
   * they are done, about one at a time. A broken program throws.
   */
  *programsReady(): Generator<false, void> {
    const gl = this.gl;
    while (!programsLinked(gl)) {
      yield false;
    }
    yield* caughtUp(gl);
    yield* byTurns(this.programs, ({ program }) => gl.useProgram(program));
  }

  buffer(): WebGLBuffer {
    const buffer = this.require(this.gl.createBuffer(), 'buffer');
    this.buffers.add(buffer);
    return buffer;
  }

  vertexArray(): WebGLVertexArrayObject {
    const array = this.require(this.gl.createVertexArray(), 'vertex array');
    this.arrays.add(array);
    return array;
  }

  /** An immutable 2D texture of `width` × `height` texels, with `levels` mip levels. */
  texture(width: number, height: number, format: number, levels = 1): WebGLTexture {
    const gl = this.gl;
    const texture = this.require(gl.createTexture(), 'texture');
    this.textures.add(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
    return texture;
  }

  /** An immutable array of `layers` 2D textures of `size` × `size` texels, with `levels` mip levels. */
  textureArray(size: number, layers: number, format: number, levels: number): WebGLTexture {
    const gl = this.gl;
    const texture = this.require(gl.createTexture(), 'texture array');
    this.textures.add(texture);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, format, size, size, layers);
    return texture;
  }

  framebuffer(): WebGLFramebuffer {
    const framebuffer = this.require(this.gl.createFramebuffer(), 'framebuffer');
    this.framebuffers.add(framebuffer);
    return framebuffer;
  }

  renderbuffer(): WebGLRenderbuffer {
    const renderbuffer = this.require(this.gl.createRenderbuffer(), 'renderbuffer');
    this.renderbuffers.add(renderbuffer);
    return renderbuffer;
  }

  /** Release size-dependent targets before reallocating them for a new size. */
  releaseTargets(
    textures: readonly WebGLTexture[],
    framebuffers: readonly WebGLFramebuffer[],
    renderbuffers: readonly WebGLRenderbuffer[]
  ): void {
    for (const texture of textures) {
      this.gl.deleteTexture(texture);
      this.textures.delete(texture);
    }
    for (const framebuffer of framebuffers) {
      this.gl.deleteFramebuffer(framebuffer);
      this.framebuffers.delete(framebuffer);
    }
    for (const renderbuffer of renderbuffers) {
      this.gl.deleteRenderbuffer(renderbuffer);
      this.renderbuffers.delete(renderbuffer);
    }
  }

  destroy(): void {
    const gl = this.gl;
    for (const buffer of this.buffers) {
      gl.deleteBuffer(buffer);
    }
    for (const array of this.arrays) {
      gl.deleteVertexArray(array);
    }
    for (const texture of this.textures) {
      gl.deleteTexture(texture);
    }
    for (const framebuffer of this.framebuffers) {
      gl.deleteFramebuffer(framebuffer);
    }
    for (const renderbuffer of this.renderbuffers) {
      gl.deleteRenderbuffer(renderbuffer);
    }
    for (const { program } of this.programs) {
      gl.deleteProgram(program);
    }
    this.buffers.clear();
    this.arrays.clear();
    this.textures.clear();
    this.framebuffers.clear();
    this.renderbuffers.clear();
    this.programs.clear();
  }

  private require<T>(object: T | null, name: string): T {
    if (object === null) {
      throw new Error(`GPU could not allocate ${name}`);
    }
    return object;
  }
}
