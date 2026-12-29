/**
 * The single owner of every WebGL2 object the world renderer creates, including
 * partially completed initialization. Size-dependent targets are released and
 * reallocated through it on resize; `destroy` releases everything at once.
 */
export class GpuResources {
  private readonly shaders = new Set<WebGLShader>();
  private readonly programs = new Set<WebGLProgram>();
  private readonly buffers = new Set<WebGLBuffer>();
  private readonly arrays = new Set<WebGLVertexArrayObject>();
  private readonly textures = new Set<WebGLTexture>();
  private readonly framebuffers = new Set<WebGLFramebuffer>();
  private readonly renderbuffers = new Set<WebGLRenderbuffer>();

  constructor(private readonly gl: WebGL2RenderingContext) {}

  program(vertexSource: string, fragmentSource: string): WebGLProgram {
    const gl = this.gl;
    const vertex = this.shader(gl.VERTEX_SHADER, vertexSource);
    const fragment = this.shader(gl.FRAGMENT_SHADER, fragmentSource);
    const program = this.require(gl.createProgram(), 'program');
    this.programs.add(program);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    // Initialization only. No status queries occur in the animation loop.
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const shaderLog = [vertex, fragment]
        .map((shader) => gl.getShaderInfoLog(shader) ?? '')
        .filter((log) => log.length > 0)
        .join(' ');
      throw new Error(
        `GPU program initialization failed: ${gl.getProgramInfoLog(program) ?? ''} ${shaderLog}`.trim()
      );
    }
    gl.detachShader(program, vertex);
    gl.detachShader(program, fragment);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    this.shaders.delete(vertex);
    this.shaders.delete(fragment);
    return program;
  }

  uniform(program: WebGLProgram, name: string): WebGLUniformLocation {
    return this.require(this.gl.getUniformLocation(program, name), name);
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
    for (const program of this.programs) {
      gl.deleteProgram(program);
    }
    for (const shader of this.shaders) {
      gl.deleteShader(shader);
    }
    this.buffers.clear();
    this.arrays.clear();
    this.textures.clear();
    this.framebuffers.clear();
    this.renderbuffers.clear();
    this.programs.clear();
    this.shaders.clear();
  }

  private shader(type: number, source: string): WebGLShader {
    const shader = this.require(this.gl.createShader(type), 'shader');
    this.shaders.add(shader);
    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);
    return shader;
  }

  private require<T>(object: T | null, name: string): T {
    if (object === null) {
      throw new Error(`GPU could not allocate ${name}`);
    }
    return object;
  }
}
