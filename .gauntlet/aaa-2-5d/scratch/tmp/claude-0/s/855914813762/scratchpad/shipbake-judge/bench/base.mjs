(function() {
	// ../basewt/src/rendering/gpuResources.ts
	/**
	* The single owner of every WebGL2 object the world renderer creates, including
	* partially completed initialization. Size-dependent targets are released and
	* reallocated through it on resize; `destroy` releases everything at once.
	*/
	var GpuResources = class {
		gl;
		shaders = /* @__PURE__ */ new Set();
		programs = /* @__PURE__ */ new Set();
		buffers = /* @__PURE__ */ new Set();
		arrays = /* @__PURE__ */ new Set();
		textures = /* @__PURE__ */ new Set();
		framebuffers = /* @__PURE__ */ new Set();
		renderbuffers = /* @__PURE__ */ new Set();
		constructor(gl) {
			this.gl = gl;
		}
		program(vertexSource, fragmentSource) {
			const gl = this.gl;
			const vertex = this.shader(gl.VERTEX_SHADER, vertexSource);
			const fragment = this.shader(gl.FRAGMENT_SHADER, fragmentSource);
			const program = this.require(gl.createProgram(), "program");
			this.programs.add(program);
			gl.attachShader(program, vertex);
			gl.attachShader(program, fragment);
			gl.linkProgram(program);
			if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
				const shaderLog = [vertex, fragment].map((shader) => gl.getShaderInfoLog(shader) ?? "").filter((log) => log.length > 0).join(" ");
				throw new Error(`GPU program initialization failed: ${gl.getProgramInfoLog(program) ?? ""} ${shaderLog}`.trim());
			}
			gl.detachShader(program, vertex);
			gl.detachShader(program, fragment);
			gl.deleteShader(vertex);
			gl.deleteShader(fragment);
			this.shaders.delete(vertex);
			this.shaders.delete(fragment);
			return program;
		}
		uniform(program, name) {
			return this.require(this.gl.getUniformLocation(program, name), name);
		}
		buffer() {
			const buffer = this.require(this.gl.createBuffer(), "buffer");
			this.buffers.add(buffer);
			return buffer;
		}
		vertexArray() {
			const array = this.require(this.gl.createVertexArray(), "vertex array");
			this.arrays.add(array);
			return array;
		}
		/** An immutable 2D texture of `width` × `height` texels, with `levels` mip levels. */
		texture(width, height, format, levels = 1) {
			const gl = this.gl;
			const texture = this.require(gl.createTexture(), "texture");
			this.textures.add(texture);
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
			return texture;
		}
		framebuffer() {
			const framebuffer = this.require(this.gl.createFramebuffer(), "framebuffer");
			this.framebuffers.add(framebuffer);
			return framebuffer;
		}
		renderbuffer() {
			const renderbuffer = this.require(this.gl.createRenderbuffer(), "renderbuffer");
			this.renderbuffers.add(renderbuffer);
			return renderbuffer;
		}
		/** Release size-dependent targets before reallocating them for a new size. */
		releaseTargets(textures, framebuffers, renderbuffers) {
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
		destroy() {
			const gl = this.gl;
			for (const buffer of this.buffers) gl.deleteBuffer(buffer);
			for (const array of this.arrays) gl.deleteVertexArray(array);
			for (const texture of this.textures) gl.deleteTexture(texture);
			for (const framebuffer of this.framebuffers) gl.deleteFramebuffer(framebuffer);
			for (const renderbuffer of this.renderbuffers) gl.deleteRenderbuffer(renderbuffer);
			for (const program of this.programs) gl.deleteProgram(program);
			for (const shader of this.shaders) gl.deleteShader(shader);
			this.buffers.clear();
			this.arrays.clear();
			this.textures.clear();
			this.framebuffers.clear();
			this.renderbuffers.clear();
			this.programs.clear();
			this.shaders.clear();
		}
		shader(type, source) {
			const shader = this.require(this.gl.createShader(type), "shader");
			this.shaders.add(shader);
			this.gl.shaderSource(shader, source);
			this.gl.compileShader(shader);
			return shader;
		}
		require(object, name) {
			if (object === null) throw new Error(`GPU could not allocate ${name}`);
			return object;
		}
	};
	function cellHash(x, y, seed) {
		let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed | 0;
		h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
		return ((h ^ h >>> 16) >>> 0) / 4294967296;
	}
	/**
	* Gradient noise, about -1..1, at texel (`x`, `y`) with `cells` cells to the tile, so
	* opposite edges meet. Each lattice point leans its own way, so no grid shows through.
	*/
	function tileNoise(x, y, cells, seed) {
		const u = x / 256 * cells;
		const v = y / 256 * cells;
		const i = Math.floor(u);
		const j = Math.floor(v);
		const fx = u - i;
		const fy = v - j;
		const corner = (di, dj) => {
			const angle = cellHash((i + di) % cells, (j + dj) % cells, seed) * Math.PI * 2;
			return Math.cos(angle) * (fx - di) + Math.sin(angle) * (fy - dj);
		};
		const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
		const sx = ease(fx);
		const low = corner(0, 0) + (corner(1, 0) - corner(0, 0)) * sx;
		return (low + (corner(0, 1) + (corner(1, 1) - corner(0, 1)) * sx - low) * ease(fy)) * 1.5;
	}
	/** Rock grain, about 0..1: worn lumps, broken by finer ones and by sharp creases between slabs. */
	function rockGrain(x, y) {
		const wx = x + tileNoise(x, y, 5, 14961) * 16;
		const wy = y + tileNoise(x, y, 5, 37317) * 16;
		const at = (cells, seed) => tileNoise((wx + 256) % 256, (wy + 256) % 256, cells, seed);
		const crease = 1 - Math.abs(at(9, 24077));
		return .46 + at(8, 6067) * .24 + at(19, 19541) * .13 + at(43, 12001) * .06 - crease ** 6 * .16;
	}
	/** Height difference per texel, times this, is the slope stored around mid grey. */
	var GRAIN_SLOPE = 9;
	var tile = null;
	/** The tile's RGBA8 texels, built on first use. */
	function floorGrainTile() {
		if (tile) return tile;
		const heights = /* @__PURE__ */ new Float32Array(65536);
		for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) heights[y * 256 + x] = rockGrain(x, y);
		const wrap = (value) => (value + 256) % 256;
		const at = (x, y) => heights[wrap(y) * 256 + wrap(x)];
		const byte = (value) => Math.round(Math.min(1, Math.max(0, value)) * 255);
		const texels = /* @__PURE__ */ new Uint8Array(262144);
		for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
			const k = (y * 256 + x) * 4;
			texels[k] = byte(at(x, y));
			texels[k + 1] = byte(.5 + (at(x + 1, y) - at(x - 1, y)) / 2 * GRAIN_SLOPE);
			texels[k + 2] = byte(.5 + (at(x, y + 1) - at(x, y - 1)) / 2 * GRAIN_SLOPE);
			texels[k + 3] = 255;
		}
		tile = texels;
		return texels;
	}
	// ../basewt/shared/terrainConfig.ts
	/**
	* Shared iso-contour terrain tunables. Client render and server ship physics
	* both read these so every player in a room gets the same contours and the same current.
	*/
	var TERRAIN = {
		DEFAULT_SEED: 8306717,
		/** Height samples across the arena diameter for marching squares. */
		GRID_SIZE: 224,
		/**
		* World units between the control heights the terrain surface is splined over. Wider
		* than the finest noise, so every contour bends as a smooth curve a ship can fly.
		*/
		SURFACE_CELL: 64,
		/**
		* Fixed levels keep each visible rail stable across camera patches. Saved rocks store the
		* level they ride, so a new spacing needs a new `WORLD.generation`.
		*/
		CONTOUR_INTERVAL: .064,
		/** World units per noise cell — varied hills within the close gameplay view. */
		FEATURE_SCALE: 650,
		OCTAVES: 4,
		LACUNARITY: 2,
		PERSISTENCE: .48,
		/** Seeded gaussian hills/valleys in the mid-ring so the map has readable landmarks. */
		LANDMARK_COUNT: 6,
		LANDMARK_MIN_RADIUS: .32,
		LANDMARK_MAX_RADIUS: .74,
		LANDMARK_AMP: .72,
		LANDMARK_SIGMA_MIN: 220,
		LANDMARK_SIGMA_MAX: 500,
		/** Fade height to a flat saddle at the origin so spawn stays stable. */
		FLATTEN_SIGMA: 140,
		/** Smoothly meet the flat exterior instead of introducing a rim cliff. */
		RIM_FADE_WIDTH: 260,
		/** Sparse contours keep ordinary handling; tight contours reach the full speed bonus. */
		TRAVEL_FLAT_GRADIENT: 15e-5,
		TRAVEL_STEEP_GRADIENT: .0019,
		/** Maximum extra cruise speed when following a contour in either direction. */
		CONTOUR_SPEED_BONUS: 1.15,
		/** Maximum time to shed the full contour bonus after turning across the grain. */
		CONTOUR_RELEASE_SECONDS: .35
	};
	// ../basewt/shared/heightfield.ts
	function noiseOctaves() {
		const octaves = [];
		let amplitude = 1;
		let frequency = 1;
		let normalization = 0;
		for (let i = 0; i < TERRAIN.OCTAVES; i++) {
			octaves.push({
				amplitude,
				frequency,
				seedOffset: i * 1013
			});
			normalization += amplitude;
			amplitude *= TERRAIN.PERSISTENCE;
			frequency *= TERRAIN.LACUNARITY;
		}
		return {
			octaves,
			normalization
		};
	}
	noiseOctaves();
	// ../basewt/src/constants/index.ts
	var PALETTE = {
		BG: "#000011",
		STARS: "#8BA3C7",
		LOCAL: "#5EEAD4",
		ROID: "#94A3B8",
		/** Neutral contour ink, subdued beneath ships, lasers, and pickups. */
		CONTOUR: "#686868",
		LASER_LOCAL: "#FDE68A",
		HUD: "#E2E8F0",
		HUD_MUTED: "#64748B",
		DANGER: "#F43F5E",
		CLEARED_NEST: "#444444",
		HEALTH: "#4ADE80",
		/** Locked cream — shard pickups. Same hex as Hauler tether. */
		LOOT: "#E8D5A3",
		/** Surge rock halo and its released contour ring. */
		SURGE: "#7DD3FC"
	};
	// ../basewt/src/rendering/scene/shading.ts
	/**
	* The one shading model. Every lit object in both world backends is colored by
	* these constants and functions: the WebGL2 shaders are string-built from them
	* (`SHADING_GLSL`), and the Canvas 2D twin calls `shadeFacet` per facet.
	*
	* Axes are screen axes: x right, y down, z toward the viewer. Colors are display
	* values in 0..1; lit sums may exceed 1 and pass through `tonemapShoulder`.
	*/
	function normalize3(x, y, z) {
		const length = Math.hypot(x, y, z);
		return [
			x / length,
			y / length,
			z / length
		];
	}
	/** Direction toward the one world-fixed key light, upper left, about 35° above the plane. */
	var KEY_LIGHT = normalize3(-.55, -.62, .58);
	var HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;
	/** Rim lights silhouette faces turned toward the lower right, away from the key. */
	var RIM_DIRECTION = (() => {
		const length = Math.hypot(.62, .78);
		return [.62 / length, .78 / length];
	})();
	var HALF_VECTOR = normalize3(KEY_LIGHT[0], KEY_LIGHT[1], KEY_LIGHT[2] + 1);
	var SHADING = {
		ambientLow: hexToRgb("#080A14"),
		ambientHigh: hexToRgb("#1F2438"),
		diffuse: 1.15,
		specularColor: [
			1,
			.96,
			.9
		],
		specularExponent: 18,
		specularExponentPerGloss: 40,
		specularBase: .12,
		specularPerGloss: .75,
		/** A metal's specular is its identity color times this. */
		metalSpecularGain: 1.25,
		rimFloor: .22,
		rimSide: 1.6,
		rimWhiteMix: .35,
		/**
		* Faces low on a part (near its silhouette, where `edge` is 1) take less light:
		* a cheap occlusion that gives every bevel a lit crown and a darker foot.
		*/
		edgeOcclusion: .38,
		flashColor: [
			1,
			.42,
			.1
		],
		/** Darkest and brightest facet tone multipliers. */
		facetJitterFloor: .92,
		facetJitterRange: .16,
		shoulderKnee: .62,
		/** Shadows fall away from the light, down and to the right. */
		shadowAlpha: .32
	};
	/** Unit xy direction in which drop shadows are offset. */
	var SHADOW_DIRECTION = (() => {
		const length = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
		return [-KEY_LIGHT[0] / length, -KEY_LIGHT[1] / length];
	})();
	function hexToRgb(hex) {
		if (!HEX_COLOR.test(hex)) throw new Error(`Shading needs a #RRGGBB color, got ${hex}`);
		return [
			Number.parseInt(hex.slice(1, 3), 16) / 255,
			Number.parseInt(hex.slice(3, 5), 16) / 255,
			Number.parseInt(hex.slice(5, 7), 16) / 255
		];
	}
	/** Deterministic 32-bit hash; `FACET_HASH_GLSL` computes the same value with uint math. */
	function facetHash(a, b) {
		let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) | 0;
		h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
		return (h ^ h >>> 16) >>> 0;
	}
	/** Per-facet tone variation so neighbouring flat faces never merge. */
	function facetJitter(seed, facet) {
		return facetHash(seed, facet) / 4294967296 * SHADING.facetJitterRange;
	}
	/** A finite number as a GLSL float literal. */
	function glslFloat(value) {
		if (!Number.isFinite(value)) throw new Error(`GLSL constant must be finite, got ${value}`);
		const text = value.toPrecision(9);
		return text.includes(".") || text.includes("e") ? text : `${text}.0`;
	}
	function glslVec3(value) {
		return `vec3(${value.map(glslFloat).join(", ")})`;
	}
	/** GLSL twin of `facetHash` (GLSL ES 3.0 uint arithmetic wraps modulo 2^32). */
	var FACET_HASH_GLSL = `
uint facetHash(uint a, uint b) {
  uint h = a * 374761393u + b * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
float facetJitter(uint seed, uint facet) {
  return float(facetHash(seed, facet)) / 4294967296.0 * ${glslFloat(SHADING.facetJitterRange)};
}`;
	/** The shading model as GLSL, built from the constants above. */
	var SHADING_GLSL = `
const vec3 KEY_LIGHT = ${glslVec3(KEY_LIGHT)};
const vec3 HALF_VECTOR = ${glslVec3(HALF_VECTOR)};
const vec2 RIM_DIRECTION = vec2(${glslFloat(RIM_DIRECTION[0])}, ${glslFloat(RIM_DIRECTION[1])});
vec3 shadeFacet(vec3 n, vec3 base, float gloss, float edge, vec3 identity, float rimStrength,
                float flash, vec3 emissive, float metal) {
  float lambert = max(dot(n, KEY_LIGHT), 0.0);
  float specular = pow(max(dot(n, HALF_VECTOR), 0.0),
      ${glslFloat(SHADING.specularExponent)} + ${glslFloat(SHADING.specularExponentPerGloss)} * gloss)
    * (${glslFloat(SHADING.specularBase)} + ${glslFloat(SHADING.specularPerGloss)} * gloss);
  float planar = length(n.xy);
  float side = planar > 1e-4 ? max(dot(n.xy / planar, RIM_DIRECTION), 0.0) : 0.0;
  float rim = edge * edge * edge
    * (${glslFloat(SHADING.rimFloor)} + ${glslFloat(SHADING.rimSide)} * side * side * side)
    * (0.4 + 0.6 * (1.0 - n.z)) * rimStrength;
  vec3 ambient = mix(${glslVec3(SHADING.ambientLow)}, ${glslVec3(SHADING.ambientHigh)}, max(n.z, 0.0));
  vec3 rimColor = mix(identity, vec3(1.0), ${glslFloat(SHADING.rimWhiteMix)});
  float occlusion = 1.0 - ${glslFloat(SHADING.edgeOcclusion)} * edge * edge;
  return base * (ambient + lambert * ${glslFloat(SHADING.diffuse)}) * occlusion
    + specular * mix(${glslVec3(SHADING.specularColor)}, identity * ${glslFloat(SHADING.metalSpecularGain)}, metal)
    + rimColor * rim + emissive
    + flash * flash * ${glslVec3(SHADING.flashColor)} * (2.4 + lambert);
}
float tonemapShoulder(float x) {
  const float knee = ${glslFloat(SHADING.shoulderKnee)};
  return x < knee ? x : knee + (1.0 - knee) * (1.0 - exp(-(x - knee) / (1.0 - knee)));
}`;
	/**
	* Navigation beacons strobe: a short flash, then a falling glow down to a pilot
	* level. Port lamps flash first, starboard half a period later and centre-line
	* lamps between, so a hull's lights walk across it. Time is the effects clock.
	*/
	var BEACON = {
		periodS: 1.15,
		flashS: .08,
		decayS: .22,
		floor: .16,
		/** Beacons farther than this from the long axis (model units) are port or starboard lamps. */
		sideY: .05,
		flank: [
			1,
			.56,
			.13
		],
		spine: [
			.42,
			.4,
			.37
		]
	};
	var BEACON_GLSL = `
float beaconPhase(vec3 p) {
  return p.y > ${glslFloat(BEACON.sideY)} ? 0.0 : (p.y < ${glslFloat(-BEACON.sideY)} ? 0.5 : 0.25);
}
float beaconStrobe(float time, float phase) {
  float t = fract(time / ${glslFloat(BEACON.periodS)} + phase) * ${glslFloat(BEACON.periodS)};
  float level = t < ${glslFloat(BEACON.flashS)} ? 1.0 : exp(-(t - ${glslFloat(BEACON.flashS)}) / ${glslFloat(BEACON.decayS)});
  return ${glslFloat(BEACON.floor)} + ${glslFloat(1 - BEACON.floor)} * level;
}
/** A beacon's colour (\`beaconColor\`) at its strobe's brightness. */
vec3 beaconLight(float time, vec3 p) {
  return (abs(p.y) > ${glslFloat(BEACON.sideY)} ? ${glslVec3(BEACON.flank)} : ${glslVec3(BEACON.spine)})
    * beaconStrobe(time, beaconPhase(p));
}`;
	/** Surface looks per mesh material id (see `MESH_MATERIAL`). */
	var MATERIAL_LOOK = {
		panelTint: [
			.11,
			.13,
			.17
		],
		panelMix: .72,
		panelGloss: .7,
		glassBase: [
			.04,
			.1,
			.16
		],
		glassGloss: 1.6,
		glassGlow: .25,
		emissiveGain: 1.6,
		emissiveLift: .45,
		metalTint: [
			.7,
			.75,
			.83
		],
		metalMix: .62,
		metalGloss: 1.15,
		/** Paint deepens the identity color by this power, so pastel crew colors read saturated. */
		paintPower: 2.1,
		paintGloss: 1.35,
		/** A plate gap: a deep shade of the hull's own color, with no shine to give its depth away. */
		seamShade: .2,
		/** Livery gold, deep enough to stay gold under the key light. */
		liveryBase: [
			.86,
			.5,
			.07
		],
		trimGain: 1.9,
		/** Trims reach full strength at this glow, so idling engines leave the running lights on. */
		trimGlowScale: 2.5,
		/** Beacons: bright enough to bloom at the flash; `beaconColor` tints them. */
		beaconGain: 3.2,
		/** An empty cargo cell: a crew-tinted steel hatch, darker than the frames round it. */
		cargoTint: [
			.16,
			.18,
			.22
		],
		cargoMix: .72,
		cargoTone: .8,
		cargoGloss: .9,
		/** Callsign enamel: the pilot's callsign color laid on as paint of its own, brighter than `paint`. */
		accentPower: 1.8,
		accentGloss: 1.2,
		/** Ceramic heat tiles and markings: off-white, faintly tinted by the crew color. */
		ceramicTint: [
			.95,
			.97,
			1
		],
		ceramicMix: .86,
		ceramicGloss: .6,
		/** The heat-soaked lining of an engine bell: amber at idle, near white at full thrust. */
		emberColor: [
			1,
			.42,
			.1
		],
		emberGain: 1.5
	};
	/** A loaded cargo cell: a gold crate (the loot color) that glows faintly, brighter as the full hold pulses. */
	var CARGO_CRATE = {
		base: hexToRgb(PALETTE.LOOT),
		baseGain: .85,
		gloss: 1.2,
		/** Emissive share of the crate color at lamp 1. */
		glow: .32
	};
	var MATERIAL_GLSL = `
void resolveSurface(float material, float jitter, vec3 identity, float albedo, float gloss, float glow,
                    out vec3 base, out float surfaceGloss, out vec3 emissive) {
  float tone = ${glslFloat(SHADING.facetJitterFloor)} + jitter;
  surfaceGloss = gloss;
  emissive = vec3(0.0);
  if (material == 1.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.panelTint)}, ${glslFloat(MATERIAL_LOOK.panelMix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.panelGloss)};
  } else if (material == 2.0) {
    base = ${glslVec3(MATERIAL_LOOK.glassBase)} * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.glassGloss)};
    emissive = identity * ${glslFloat(MATERIAL_LOOK.glassGlow)} * glow;
  } else if (material == 3.0) {
    base = vec3(0.0);
    emissive = (identity * ${glslFloat(MATERIAL_LOOK.emissiveGain)} + ${glslFloat(MATERIAL_LOOK.emissiveLift)}) * glow;
  } else if (material == 4.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.metalTint)}, ${glslFloat(MATERIAL_LOOK.metalMix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.metalGloss)};
  } else if (material == 5.0) {
    base = vec3(0.0);
    emissive = identity * ${glslFloat(MATERIAL_LOOK.trimGain)} * min(1.0, glow * ${glslFloat(MATERIAL_LOOK.trimGlowScale)});
  } else if (material == 6.0) {
    base = pow(identity, vec3(${glslFloat(MATERIAL_LOOK.paintPower)})) * albedo * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.paintGloss)};
  } else if (material == 7.0) {
    base = vec3(0.0);
    emissive = vec3(${glslFloat(MATERIAL_LOOK.beaconGain)}) * min(1.0, glow * ${glslFloat(MATERIAL_LOOK.trimGlowScale)});
  } else if (material == 8.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.cargoTint)}, ${glslFloat(MATERIAL_LOOK.cargoMix)}) * ${glslFloat(MATERIAL_LOOK.cargoTone)};
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.cargoGloss)};
  } else if (material == 9.0) {
    base = pow(identity, vec3(${glslFloat(MATERIAL_LOOK.accentPower)})) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.accentGloss)};
  } else if (material == 10.0) {
    base = mix(identity, ${glslVec3(MATERIAL_LOOK.ceramicTint)}, ${glslFloat(MATERIAL_LOOK.ceramicMix)}) * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.ceramicGloss)};
  } else if (material == 11.0) {
    base = ${glslVec3(MATERIAL_LOOK.emberColor)} * 0.12;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.ceramicGloss)};
    emissive = ${glslVec3(MATERIAL_LOOK.emberColor)} * ${glslFloat(MATERIAL_LOOK.emberGain)} * glow;
  } else if (material == 12.0) {
    base = identity * albedo * ${glslFloat(MATERIAL_LOOK.seamShade)};
    surfaceGloss = 0.0;
  } else if (material == 13.0) {
    base = ${glslVec3(MATERIAL_LOOK.liveryBase)} * tone;
    surfaceGloss = ${glslFloat(MATERIAL_LOOK.paintGloss)};
  } else {
    base = identity * albedo * tone;
  }
}`;
	/** The `accent` enamel as a plain colour, for markings painted on another material. */
	var ENAMEL_GLSL = `
vec3 crewEnamel(vec3 identity) { return pow(identity, vec3(${glslFloat(MATERIAL_LOOK.accentPower)})); }`;
	var CARGO_GLSL = `
void fillCargoCell(float order, float fill, float lamp, inout vec3 base, inout float surfaceGloss,
                   inout vec3 emissive) {
  if (fill > order) {
    base = ${glslVec3(CARGO_CRATE.base)} * ${glslFloat(CARGO_CRATE.baseGain)};
    emissive = ${glslVec3(CARGO_CRATE.base)} * ${glslFloat(CARGO_CRATE.glow)} * lamp;
    surfaceGloss = ${glslFloat(CARGO_CRATE.gloss)};
  }
}`;
	/** Crew hulls: teal for the local pilot, sky blue for teammates, bone for AI Workers, so no worker passes for a pilot. */
	var CREW_LOOK = {
		local: {
			identity: hexToRgb("#5EEAD4"),
			gloss: .95,
			albedo: .82
		},
		teammate: {
			identity: hexToRgb("#7DD3FC"),
			gloss: .95,
			albedo: .96
		},
		worker: {
			identity: hexToRgb("#D2C6B0"),
			gloss: .8,
			albedo: .74
		}
	};
	// ../basewt/src/rendering/scene/floorLook.ts
	/** Every 5th contour level is an index line, half again as heavy as the rest. */
	var CONTOUR_INDEX_EVERY = 5;
	/**
	* The shaded relief: the floor reads as a stack of terraces cut at the contour
	* levels, like a layered topographic model. Heights are the shared field's
	* (about ±0.7 across the world); slopes are height per world unit.
	*/
	var RELIEF = {
		/** Basin, flank and ridge albedo of the terraces. */
		deep: [
			.084,
			.078,
			.246
		],
		flank: [
			.042,
			.122,
			.25
		],
		high: [
			.118,
			.256,
			.312
		],
		/** Height at which the tint is ~76% of the way from the middle to an extreme. */
		elevationScale: .32,
		/** How much of a terrace's tint follows its own level rather than the height under the point. */
		terrace: .7,
		/** How much the broad slopes are steepened before they meet the key light. */
		exaggeration: 220,
		/** Light every face gets, and the key light's share on a flat face (flat total: their sum). */
		ambient: .34,
		direct: .76,
		/** Warm lift on a slope facing the key light beyond a flat face's light, per unit of extra light. */
		keyLift: [
			.046,
			.044,
			.05
		],
		/** Cool fill a slope turned away from the key picks up instead of going black. */
		skyFill: [
			.008,
			.012,
			.046
		],
		/**
		* Terrace steps. Where a step faces away from the key light it casts a shadow
		* this wide (world units, when the light falls straight across it) onto the
		* terrace below, this dark; where it faces the light the upper terrace's edge
		* catches a lip of light this wide, in this color.
		*/
		stepShadow: 34,
		stepShadowShade: .62,
		lipWidth: 5,
		lip: [
			.1,
			.14,
			.19
		],
		/**
		* Ground flatter than `stepSlope` (height per world unit) has no terrace edge to speak of: the
		* steps melt into it, and are fully cut from `stepFull` up.
		*/
		stepSlope: 6e-5,
		stepFull: 2e-4,
		/** Cavity: a sample this far (in height) under its neighbourhood's mean is fully occluded. */
		cavityScale: .08,
		/** Neighbourhood half width, in samples, the cavity is measured against. */
		cavityRadius: 3,
		/** How dark a full cavity gets, and how much a crest (the opposite) lifts toward the ridge tint. */
		cavityShade: .4,
		crestLift: .3,
		/** Haze: world size of its largest wisps, coverage threshold and peak strength. */
		hazeScale: 2600,
		hazeFrom: .38,
		hazeTo: .8,
		hazeStrength: .18,
		/** Share of the haze that survives on the ridges; the rest pools in the basins. */
		hazeRidge: .25,
		/** World size over which the haze drifts between its two hues. */
		hazeHueScale: 7e3,
		hazeCool: [
			.22,
			.34,
			.85
		],
		hazeWarm: [
			.5,
			.24,
			.78
		],
		/**
		* Rock grain (GL only), four turns of one tile: the world size of the fine, the broad and the
		* swell one (the broad ones break up the repeat), how far each tilts the ground toward or away
		* from a light, and how far the two broad ones mottle the ground's color. The swells, whole
		* terraces wide, are the form left where the terrain itself is flat.
		*/
		grainTile: 460,
		grainBroadTile: 1730,
		grainSwellTile: 6700,
		grainRelief: .3,
		/**
		* The fine grain is roughest on the steep faces: flat ground keeps `grainFlat` of it under a
		* coat of dust, and a worn ridge gives up `grainWorn` of what it has.
		*/
		grainFlat: .28,
		grainWorn: .45,
		/** That dust: a finer turn of the tile, thickest on the flats and in the basins, gone from the cliffs. */
		grainDustTile: 150,
		grainDustRelief: .17,
		grainBroadRelief: .13,
		grainSwellRelief: .42,
		grainMottle: .34,
		grainSwellMottle: .5,
		/** Bedding: strata per terrace on the steep faces, their contrast, and the slopes over which they show. */
		beds: 5,
		bedContrast: .3,
		bedFrom: 8e-4,
		bedTo: .002,
		/**
		* Fine contours (GL only): where the levels lie far apart, hairlines at quarters and eighths of
		* the interval fill the open ground, so a wide basin still reads as terrain. Each finer set
		* fades in as its lines come to lie `fineFrom` to `fineTo` CSS pixels apart: a wide range, so a
		* line dies away along a slope instead of ending. Then the width and strength of the quarter
		* lines, in the colors of the ink; eighths show at `fineShare` of that.
		*/
		fineFrom: 7,
		fineTo: 34,
		fineHalfWidth: .4,
		fineStrength: .19,
		fineShare: .55,
		/**
		* Sheen (GL only): soft cloud light sliding over the open ground, so a wide basin is never dead.
		* World sizes of its two patterns, how fast they slide across each other (world units per
		* second), how much brighter and darker they make the flats, and the slopes over which it is gone.
		*/
		sheenTile: 1900,
		sheenCrossTile: 1300,
		sheenSpeed: 26,
		sheenGain: 1.5,
		sheenFrom: 3e-4,
		sheenTo: .0014,
		/**
		* Slopes are stored in the bake multiplied by this, so a half float keeps
		* their precision.
		*/
		slopeStore: 1e3
	};
	/** Unit direction toward the key light in the floor plane. */
	var KEY_PLANAR = (() => {
		const length = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
		return [KEY_LIGHT[0] / length, KEY_LIGHT[1] / length];
	})();
	var CONTOUR_INK = {
		/** Valley and ridge ink: deep steel blue climbing to a pale teal. */
		low: [
			.16,
			.27,
			.52
		],
		high: [
			.42,
			.66,
			.8
		],
		/**
		* Ordinary (lockable) line in full light: alpha, core half width and glow
		* radius (CSS px). Away from every floor light a line shows only
		* `FLOOR_LIGHT.ambient` of this, so the floor stays two value steps under the actors.
		*/
		alpha: .5,
		halfWidth: .45,
		glow: 2.2,
		/** Index line: every fifth level, half again as heavy as an ordinary line. */
		indexAlpha: .78,
		indexHalfWidth: .68,
		indexGlow: 3.6,
		indexWhiteMix: .1,
		/** Hairline halfway between two levels: a faint, glowless thread that is never caught. */
		hairAlpha: .2,
		hairHalfWidth: .34,
		/** Glow strength relative to the core, for contour lines only. */
		glowAlpha: .26,
		/**
		* Ink on a slope turned fully away from the key light keeps this share of its
		* light; a flat face keeps all of it and a slope facing the key gains in step.
		*/
		keyShadow: .42
	};
	/**
	* Floor lights: every ship, rock and hearth lights the floor around it. A light
	* lifts the contour ink inside its reach from `ambient` toward full, turns it
	* toward the light's color, pools a soft ground glow in that color on the
	* relief, and a body's contact shadow darkens floor and ink right under it. Both
	* backends evaluate the same falloff from the same rows.
	*/
	var FLOOR_LIGHT = {
		/** Lights one frame carries: the steady ones, then the flashes of blows. */
		capacity: 30,
		/** Slots for steady lights; when full, a stronger one replaces the weakest. */
		steady: 24,
		/** Contour ink brightness with no light near it, as a share of its lit look. */
		ambient: .53,
		/** The most light can lift a line, as a share of its lit look. */
		maxGain: 1.4,
		/** How far a fully lit line turns toward the light's color. */
		tint: .5,
		/** Ground glow on the floor, per unit of light intensity, and how much tighter it falls off. */
		groundGlow: .22,
		/**
		* Lights that overlap never add up past this: the ground's glow rolls off above `glowKnee`,
		* within `glowRoom` more, and the strongest light's color wins instead of all of them mixing
		* to grey. So a crowded field keeps the colors of its terrain.
		*/
		glowKnee: .15,
		glowRoom: .09,
		/** Contact shadow: how dark the floor and its ink get right under a body. */
		shadow: .78,
		/**
		* A light hangs this share of its reach above the floor, so it rakes across the
		* relief: a slope facing it catches up to `reliefMax` times a flat face's
		* light and the far side of a ridge falls dark. `relief` is how much of that
		* contrast applies (0: the relief ignores the light's direction).
		*/
		height: .3,
		relief: .85,
		reliefMax: 2.6,
		/**
		* Light sources. Reach is world units (a hull or rock reach also grows with
		* its radius); shadow is the contact shadow's radius in body radii.
		*/
		localShip: {
			reach: 300,
			intensity: .7,
			shadow: 3
		},
		/**
		* Ship pools are sized for a view whose short side spans this many world
		* units (a desktop window); a narrower view (a phone) shrinks them in
		* proportion, down to `minPoolShare`, so the pool stays a pool, not the screen.
		*/
		poolView: 900,
		minPoolShare: .5,
		crewShip: {
			reach: 250,
			intensity: 1,
			shadow: 2.4
		},
		rock: {
			reach: 62,
			reachPerRadius: 2.3,
			intensity: .85,
			shadow: 2.1
		},
		hearth: {
			reach: 220,
			reachPerRadius: 1.6,
			intensity: .95
		},
		/**
		* The light a hull leaves behind it, low enough to rake the slopes it passed: reach, and
		* intensity at `floorPace` 1.
		*/
		wake: {
			reach: 175,
			intensity: 1.15
		}
	};
	/**
	* GLSL twin of `floorLightAt`, `inkKeyShade` and `litInk`; `u_lights` holds two
	* vec4 per light. `litInk` keeps a flat face; the `On` forms take
	* the relief normal under the point and the lights to add up, one bit each, so a vertex
	* stage that lists the few near its piece of floor (`FLOOR_LIGHT_NEAR_GLSL`)
	* spares every pixel there the rest.
	*/
	var FLOOR_LIGHT_GLSL = `
uniform vec4 u_lights[${FLOOR_LIGHT.capacity * 2}];
uniform int u_lightCount;
void floorLightOn(highp uint near, vec2 world, vec3 n, out float gain, out vec3 tint, out vec3 ground, out float shade) {
  gain = 0.0;
  tint = vec3(0.0);
  ground = vec3(0.0);
  shade = 0.0;
  float glow = 0.0;
  float weight = 0.0;
  for (; near != 0u; near &= near - 1u) {
    int i = int(log2(float(near & (~near + 1u))) + 0.5);
    vec4 a = u_lights[i * 2];
    vec4 b = u_lights[i * 2 + 1];
    vec2 d = world - a.xy;
    float d2 = dot(d, d);
    float t = max(0.0, 1.0 - d2 / (a.z * a.z));
    if (t <= 0.0) { continue; }
    float lift = a.z * ${glslFloat(FLOOR_LIGHT.height)};
    float facing = max(0.0, dot(n, vec3(-d, lift))) / lift;
    float catchLight = 1.0 + (min(${glslFloat(FLOOR_LIGHT.reliefMax)}, facing) - 1.0) * ${glslFloat(FLOOR_LIGHT.relief)};
    float f = t * t * a.w * catchLight;
    gain += f;
    glow += f * t * t * ${glslFloat(FLOOR_LIGHT.groundGlow)};
    weight += f * f;
    tint += b.rgb * f * f;
    if (b.w > 0.0) {
      float s = max(0.0, 1.0 - d2 / (b.w * b.w));
      shade = max(shade, s * s);
    }
  }
  if (weight > 0.0) {
    float over = max(0.0, glow - ${glslFloat(FLOOR_LIGHT.glowKnee)});
    float kept = min(glow, ${glslFloat(FLOOR_LIGHT.glowKnee)}) + ${glslFloat(FLOOR_LIGHT.glowRoom)} * (1.0 - exp(-over / ${glslFloat(FLOOR_LIGHT.glowRoom)}));
    vec3 color = tint / weight;
    tint = color * gain;
    ground = color * kept;
  }
}
float inkKeyShade(vec3 n) {
  return ${glslFloat(CONTOUR_INK.keyShadow)} + ${glslFloat(1 - CONTOUR_INK.keyShadow)}
    * max(0.0, dot(n, ${glslVec3(KEY_LIGHT)})) / ${glslFloat(KEY_LIGHT[2])};
}
// Lifts and tints the ink; returns how much the contact shadow keeps (1: none), which the
// caller applies after the lock, so a hull sits in a dark pocket even on its own lit rail.
float litInkOn(highp uint near, vec2 world, vec3 n, inout vec3 color, inout float alpha) {
  float gain;
  vec3 tint;
  vec3 ground;
  float shade;
  floorLightOn(near, world, n, gain, tint, ground, shade);
  float lift = min(${glslFloat(FLOOR_LIGHT.maxGain)}, ${glslFloat(FLOOR_LIGHT.ambient)} * inkKeyShade(n) + gain);
  if (gain > 1e-4) {
    color = mix(color, tint / gain, min(1.0, gain) * ${glslFloat(FLOOR_LIGHT.tint)});
  }
  alpha *= lift;
  return 1.0 - ${glslFloat(FLOOR_LIGHT.shadow)} * shade;
}
float litInk(vec2 world, inout vec3 color, inout float alpha) {
  return litInkOn((1u << uint(u_lightCount)) - 1u, world, vec3(0.0, 0.0, 1.0), color, alpha);
}`;
	/** For a vertex stage: which of the lights reach within `around` of a point, one bit each. */
	var FLOOR_LIGHT_NEAR_GLSL = `
uniform vec4 u_lights[${FLOOR_LIGHT.capacity * 2}];
uniform int u_lightCount;
uint floorLightsNear(vec2 world, float around) {
  uint near = 0u;
  for (int i = 0; i < u_lightCount; i++) {
    vec4 light = u_lights[i * 2];
    if (distance(light.xy, world) < light.z + around) { near |= 1u << uint(i); }
  }
  return near;
}`;
	/**
	* GL contour rows carry their level and rail in one float, `rail × stride +
	* level`, so the lock lights only the connected line the ship rides, not every
	* line of the same height. Levels stay well inside ±stride / 2.
	*/
	var CONTOUR_RAIL_STRIDE = 1024;
	function contourRowKey(level, rail) {
		return (rail ?? 0) * CONTOUR_RAIL_STRIDE + level;
	}
	/** GLSL: split a contour row key into (level, rail). */
	var CONTOUR_RAIL_GLSL = `
vec2 contourRowLevelRail(float key) {
  float rail = floor((key + ${glslFloat(CONTOUR_RAIL_STRIDE / 2)}) / ${glslFloat(CONTOUR_RAIL_STRIDE)});
  return vec2(key - rail * ${glslFloat(CONTOUR_RAIL_STRIDE)}, rail);
}`;
	var CONTOUR_LOCK_LOOK = {
		/**
		* How far along the rail (gaussian, world units) a lock's light reaches ahead of the ship
		* and behind it on the frame it lands, and how much farther ahead it has run once the ride
		* has charged (`RideSurge.charge`).
		*/
		ahead: 420,
		behind: 260,
		rideAhead: 900,
		/** The rail ahead of the ship burns this much hotter than the rail behind it, once riding. */
		leadGain: .3,
		/** How far the lit line turns to the pilot's color, and how opaque it gets. */
		colorMix: 1,
		opacity: .95,
		/** Extra core half width (CSS px), glow radius factor and glow strength factor at full lock. */
		widen: .85,
		glowGrowth: 1.6,
		glowGain: 1.8,
		/** Above full lock (the pulse riding over the lit rail) the core runs toward white. */
		hotWhite: .55,
		/** A capture in reach breathes at this strength and rate. */
		candidate: .34,
		candidateSwing: .1,
		candidateHz: 1.1,
		/**
		* Engage pulse: a packet of light racing out along the rail both ways. Seconds, how far it
		* runs, the length of its sharp front and of the tail it drags, its peak strength, and the
		* floor light it carries over the ground.
		*/
		pulseSeconds: .6,
		pulseReach: 1500,
		pulseFront: 26,
		pulseTail: 230,
		pulseGain: 1.5,
		pulseLight: {
			reach: 190,
			intensity: 1
		},
		/**
		* Riding: comets of white-hot light run ahead of the ship along the rail. World units between
		* them and a second they gain on the ship, the length of each one's tail and of the soft edge
		* at its head, and the light the brightest carries once the ride has charged.
		*/
		flow: {
			spacing: 330,
			speed: 780,
			tail: 74,
			head: 9,
			gain: .85
		},
		/**
		* A released lock drains out along its rail over this long: it goes dark from the ship outward,
		* the edge of the dark this soft (world units).
		*/
		releaseSeconds: .55,
		drainEdge: 220,
		/** One that breaks under the ship stutters out in amber over this long. */
		breakSeconds: .5,
		/**
		* The lock's hit under the hull: sparks thrown both ways along the rail at this speed (world
		* units per second) on engage, and on release a soft ring (hull radii) that lets the light go.
		*/
		burst: {
			sparks: 14,
			sparkSpeed: 520,
			breakSpeed: .6,
			releaseSeconds: .3,
			releaseRing: 4
		},
		/**
		* Riding a bend grinds sparks and dust off the terrace lip on its outer side: the rail's
		* turn radius (world units) at which they start and at which they pour, how many a second
		* then, and how far ahead and behind the hull the bend is measured.
		*/
		grind: {
			from: 420,
			full: 110,
			rate: 46,
			span: 26,
			speed: 190
		}
	};
	/** 0 in the deepest valleys, 1 on the highest ridges, 0.5 at sea level. */
	function elevationTone(height) {
		return .5 + .5 * Math.tanh(height / RELIEF.elevationScale);
	}
	/**
	* The ink of contour level `index`: elevation picks the hue, index lines are
	* stronger, and a half-integer index is a hairline between two levels.
	*/
	function contourInk(index, out) {
		const tone = elevationTone(index * TERRAIN.CONTOUR_INTERVAL);
		if (!Number.isInteger(index)) {
			for (let c = 0; c < 3; c++) {
				const low = CONTOUR_INK.low[c];
				out.color[c] = low + (CONTOUR_INK.high[c] - low) * tone;
			}
			out.alpha = CONTOUR_INK.hairAlpha;
			out.halfWidth = CONTOUR_INK.hairHalfWidth;
			out.glow = 0;
			return out;
		}
		const major = index % CONTOUR_INDEX_EVERY === 0;
		const white = major ? CONTOUR_INK.indexWhiteMix : 0;
		for (let c = 0; c < 3; c++) {
			const low = CONTOUR_INK.low[c];
			const hue = low + (CONTOUR_INK.high[c] - low) * tone;
			out.color[c] = hue + (1 - hue) * white;
		}
		out.alpha = major ? CONTOUR_INK.indexAlpha : CONTOUR_INK.alpha;
		out.halfWidth = major ? CONTOUR_INK.indexHalfWidth : CONTOUR_INK.halfWidth;
		out.glow = major ? CONTOUR_INK.indexGlow : CONTOUR_INK.glow;
		return out;
	}
	/** Seeds of the haze's three octaves and of its hue drift. */
	var HAZE_SEEDS = [
		20973,
		10907,
		31763,
		2910
	];
	/**
	* The control heights as the GL composite reads them: the texel at (i, j) holds the heights
	* at i, i + 1 of row j, then of row j + 1, so four fetches bring in a point's 4 × 4.
	*/
	function packFloorControls(relief) {
		const { samples, dim } = relief;
		const packed = new Float32Array(dim * dim * 4);
		for (let j = 0; j < dim; j++) {
			const below = Math.min(dim - 1, j + 1);
			for (let i = 0; i < dim; i++) {
				const right = Math.min(dim - 1, i + 1);
				const at = (j * dim + i) * 4;
				packed[at] = samples[at];
				packed[at + 1] = samples[(j * dim + right) * 4];
				packed[at + 2] = samples[(below * dim + i) * 4];
				packed[at + 3] = samples[(below * dim + right) * 4];
			}
		}
		return packed;
	}
	/**
	* GLSL twin of the relief: `sampleRelief` rebuilds the terrain surface at a
	* world point from a patch's control heights (a cubic B-spline); `reliefSampleNormal` and `shadeRelief` are
	* `reliefNormal` and `shadeRelief`. `map` is the patch's origin x and y,
	* lattice samples per world unit and 1 / samples per side.
	*/
	var RELIEF_GLSL = `
float cellHash(ivec2 c, uint seed) {
  uint h = uint(c.x) * 374761393u + uint(c.y) * 668265263u + seed;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967296.0;
}
float valueNoise(vec2 p, uint seed) {
  ivec2 i = ivec2(floor(p));
  vec2 f = p - floor(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = cellHash(i, seed);
  float b = cellHash(i + ivec2(1, 0), seed);
  float c = cellHash(i + ivec2(0, 1), seed);
  float d = cellHash(i + ivec2(1, 1), seed);
  return a + (b - a) * f.x + (c - a) * f.y + (a - b - c + d) * f.x * f.y;
}
float hazeDensity(vec2 world) {
  vec2 p = world / ${glslFloat(RELIEF.hazeScale)};
  float n = valueNoise(p, ${HAZE_SEEDS[0]}u) * 0.55
    + valueNoise(p * 2.3 + vec2(17.1, -4.7), ${HAZE_SEEDS[1]}u) * 0.3
    + valueNoise(p * 5.1 + vec2(-9.3, 3.9), ${HAZE_SEEDS[2]}u) * 0.15;
  float t = clamp((n - ${glslFloat(RELIEF.hazeFrom)}) / ${glslFloat(RELIEF.hazeTo - RELIEF.hazeFrom)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
// height, slope x, slope y (height per world unit), cavity: the exact surface, from the 4 x 4
// control heights round the point, packed 2 x 2 to a texel of the controls (packFloorControls).
// They are full floats, fetched and never filtered: half floats and filter weights are too
// coarse to put a gentle slope's ledge on its line. The cavity is soft enough for one tap.
vec4 sampleRelief(sampler2D bake, sampler2D controls, vec2 world, vec4 map) {
  vec2 st = (world - map.xy) * map.z;
  vec2 cell = floor(st);
  vec2 f = st - cell;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec4 wx = vec4(1.0 - 3.0 * f.x + 3.0 * f2.x - f3.x, 4.0 - 6.0 * f2.x + 3.0 * f3.x, 1.0 + 3.0 * f.x + 3.0 * f2.x - 3.0 * f3.x, f3.x) / 6.0;
  vec4 wy = vec4(1.0 - 3.0 * f.y + 3.0 * f2.y - f3.y, 4.0 - 6.0 * f2.y + 3.0 * f3.y, 1.0 + 3.0 * f.y + 3.0 * f2.y - 3.0 * f3.y, f3.y) / 6.0;
  vec4 sx = vec4(-1.0 + 2.0 * f.x - f2.x, -4.0 * f.x + 3.0 * f2.x, 1.0 + 2.0 * f.x - 3.0 * f2.x, f2.x) * 0.5 * map.z;
  vec4 sy = vec4(-1.0 + 2.0 * f.y - f2.y, -4.0 * f.y + 3.0 * f2.y, 1.0 + 2.0 * f.y - 3.0 * f2.y, f2.y) * 0.5 * map.z;
  ivec2 at = ivec2(cell) - 1;
  vec4 a = texelFetch(controls, at, 0);
  vec4 b = texelFetch(controls, at + ivec2(2, 0), 0);
  vec4 c = texelFetch(controls, at + ivec2(0, 2), 0);
  vec4 d = texelFetch(controls, at + ivec2(2, 2), 0);
  mat4 rows = mat4(vec4(a.xy, b.xy), vec4(a.zw, b.zw), vec4(c.xy, d.xy), vec4(c.zw, d.zw));
  vec4 across = wx * rows;
  float cavity = texture(bake, (cell + f2 * (3.0 - 2.0 * f) + 0.5) * map.w).w;
  return vec4(dot(across, wy), dot(sx * rows, wy), dot(across, sy), cavity);
}
// One bilinear tap of the half-float bake: enough for a line fragment's normal.
vec4 sampleReliefFast(sampler2D bake, vec2 world, vec4 map) {
  vec4 s = texture(bake, ((world - map.xy) * map.z + 0.5) * map.w);
  return vec4(s.x, s.yz / ${glslFloat(RELIEF.slopeStore)}, s.w);
}
vec3 reliefSampleNormal(vec4 relief) {
  return normalize(vec3(-relief.yz * ${glslFloat(RELIEF.exaggeration)}, 1.0));
}
// terrace height, shadow, lip, slope: the GLSL twin of terraceAt.
vec4 terraceAt(vec4 relief, float footprint) {
  float steep = length(relief.yz);
  float level = relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float above = level - floor(level);
  float run = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / max(steep, 1e-6);
  float toUp = (1.0 - above) * run;
  float toDown = above * run;
  float over = max(0.0, 0.5 - toUp / footprint);
  float under = max(0.0, 0.5 - toDown / footprint);
  float cut = smoothstep(${glslFloat(RELIEF.stepSlope)}, ${glslFloat(RELIEF.stepFull)}, steep);
  float height = mix(relief.x, (floor(level) + 0.5 + over - under) * ${glslFloat(TERRAIN.CONTOUR_INTERVAL)}, cut);
  if (cut <= 0.0) { return vec4(height, 0.0, 0.0, steep); }
  float facing = dot(relief.yz, vec2(${glslFloat(KEY_PLANAR[0])}, ${glslFloat(KEY_PLANAR[1])})) / steep;
  if (facing > 0.0) {
    float t = max(0.0, 1.0 - toUp / (${glslFloat(RELIEF.stepShadow)} * facing + footprint));
    return vec4(height, max(t * t * (1.0 - over), under) * cut, 0.0, steep);
  }
  float width = ${glslFloat(RELIEF.lipWidth)} + footprint;
  float t = max(0.0, 1.0 - toDown / width);
  float lip = max(t * t * (1.0 - under), over) * -facing * ${glslFloat(RELIEF.lipWidth)} / width * cut;
  return vec4(height, 0.0, lip, steep);
}`;
	/**
	* The GL composite's `shadeRelief`: the twin's expression with the rock worked in. `u_grain`
	* is `floorGrainTile`; the grain tilts the normal `n` it returns, so the key and the floor
	* lights rake across it alike. Expects `RELIEF_GLSL` before inclusion.
	*/
	var FLOOR_MATERIAL_GLSL = `
uniform sampler2D u_grain;
// Smooth noise along one axis: the uneven beds of a cliff face.
float bedNoise(float p) {
  float i = floor(p);
  float f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(cellHash(ivec2(int(i), 7), 911u), cellHash(ivec2(int(i) + 1, 7), 911u), f);
}
// The tile turned by an odd angle: its height, then its slopes turned back to world axes.
vec3 grainAt(vec2 world, mat2 turn, float footprint, float size) {
  vec2 st = turn * world / size;
  vec4 texel = textureGrad(u_grain, st, turn[0] * footprint / size, turn[1] * footprint / size);
  return vec3(texel.r, (texel.gb * 2.0 - 1.0) * turn);
}
// The fine contours' ink: 'pixel' is the world size of a device pixel, 'css' of a CSS pixel.
float fineContours(vec4 relief, float pixel, float css) {
  float steep = max(length(relief.yz), 1e-6);
  float level = relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float run = ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / steep;
  float ink = 0.0;
  float share = 1.0;
  for (float parts = 4.0; parts < 9.0; parts *= 2.0) {
    float shown = smoothstep(${glslFloat(RELIEF.fineFrom)}, ${glslFloat(RELIEF.fineTo)}, run / parts / css);
    if (shown <= 0.0) { break; }
    // Only the odd parts: the even ones belong to the coarser set.
    float at = level * parts * 0.5 + 0.5;
    float off = abs(at - floor(at + 0.5)) * run * 2.0 / parts;
    float halfWidth = ${glslFloat(RELIEF.fineHalfWidth)} * css;
    float line = (1.0 - smoothstep(halfWidth, halfWidth + pixel, off)) + 0.25 * exp(-off * off / (css * css * 9.0));
    ink = max(ink, line * shown * share);
    share = ${glslFloat(RELIEF.fineShare)};
  }
  return ink;
}
// How bright the drifting sheen makes the ground: 1 on a slope.
float floorSheen(vec4 relief, vec2 world, vec2 drift) {
  float open = 1.0 - smoothstep(${glslFloat(RELIEF.sheenFrom)}, ${glslFloat(RELIEF.sheenTo)}, length(relief.yz));
  float a = textureLod(u_grain, world / ${glslFloat(RELIEF.sheenTile)} + vec2(drift.x, 0.0), 5.0).r;
  float b = textureLod(u_grain, world.yx / ${glslFloat(RELIEF.sheenCrossTile)} - vec2(0.0, drift.y), 5.0).r;
  return max(0.6, 1.0 + open * (a + b - 1.0) * ${glslFloat(RELIEF.sheenGain)});
}
// n: the relief's normal in, the rock's normal out, for the floor lights to rake across.
vec3 shadeRelief(vec4 relief, vec2 world, float footprint, float css, inout vec3 n) {
  vec4 step = terraceAt(relief, footprint);
  float tone = 0.5 + 0.5 * tanh(mix(relief.x, step.x, ${glslFloat(RELIEF.terrace)}) / ${glslFloat(RELIEF.elevationScale)});
  vec3 fine = grainAt(world, mat2(0.921, 0.389, -0.389, 0.921), footprint, ${glslFloat(RELIEF.grainTile)});
  vec3 dust = grainAt(world, mat2(-0.682, 0.731, -0.731, -0.682), footprint, ${glslFloat(RELIEF.grainDustTile)});
  vec3 broad = grainAt(world, mat2(0.326, -0.945, 0.945, 0.326), footprint, ${glslFloat(RELIEF.grainBroadTile)});
  vec3 swell = grainAt(world, mat2(0.809, 0.588, -0.588, 0.809), footprint, ${glslFloat(RELIEF.grainSwellTile)});
  float cliff = smoothstep(${glslFloat(RELIEF.bedFrom)}, ${glslFloat(RELIEF.bedTo)}, step.w);
  float ridge = max(0.0, tone * 2.0 - 1.0);
  float rough = mix(${glslFloat(RELIEF.grainFlat)}, 1.0, cliff) * (1.0 - ${glslFloat(RELIEF.grainWorn)} * ridge * ridge);
  float dusty = (1.0 - cliff) * (1.0 - 0.7 * ridge);
  n = normalize(n + vec3(-(fine.yz * rough * ${glslFloat(RELIEF.grainRelief)}
    + dust.yz * dusty * ${glslFloat(RELIEF.grainDustRelief)} + broad.yz * ${glslFloat(RELIEF.grainBroadRelief)}
    + swell.yz * ${glslFloat(RELIEF.grainSwellRelief)}), 0.0));
  float key = max(0.0, dot(n, ${glslVec3(KEY_LIGHT)})) / ${glslFloat(KEY_LIGHT[2])};
  float bedRun = ${glslFloat(TERRAIN.CONTOUR_INTERVAL / RELIEF.beds)} / max(step.w, 1e-6);
  cliff *= smoothstep(1.5, 4.0, bedRun / footprint);
  float beds = bedNoise((relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)}) * ${glslFloat(RELIEF.beds)} + (fine.x + broad.x - 1.0) * 1.1);
  float strata = 1.0 + (beds - 0.5) * 2.0 * ${glslFloat(RELIEF.bedContrast)} * cliff;
  float hollow = max(0.0, relief.w);
  float crest = max(0.0, -relief.w);
  float occlusion = (1.0 - ${glslFloat(RELIEF.cavityShade)} * hollow) * (1.0 - ${glslFloat(RELIEF.stepShadowShade)} * step.y);
  float light = (${glslFloat(RELIEF.ambient)} + ${glslFloat(RELIEF.direct)} * key) * occlusion * strata;
  vec3 albedo = tone < 0.5
    ? mix(${glslVec3(RELIEF.deep)}, ${glslVec3(RELIEF.flank)}, tone * 2.0)
    : mix(${glslVec3(RELIEF.flank)}, ${glslVec3(RELIEF.high)}, tone * 2.0 - 1.0);
  albedo += (${glslVec3(RELIEF.high)} - albedo) * crest * ${glslFloat(RELIEF.crestLift)};
  albedo *= 1.0 + (broad.x - 0.5) * 2.0 * ${glslFloat(RELIEF.grainMottle)}
    + (swell.x - 0.5) * 2.0 * ${glslFloat(RELIEF.grainSwellMottle)};
  float basin = 1.0 - tone;
  float haze = hazeDensity(world) * ${glslFloat(RELIEF.hazeStrength)}
    * (${glslFloat(RELIEF.hazeRidge)} + ${glslFloat(1 - RELIEF.hazeRidge)} * basin * basin);
  float hue = valueNoise(world / ${glslFloat(RELIEF.hazeHueScale)}, ${HAZE_SEEDS[3]}u);
  vec3 fineInk = mix(${glslVec3(CONTOUR_INK.low)}, ${glslVec3(CONTOUR_INK.high)}, tone)
    * (fineContours(relief, footprint, css) * ${glslFloat(RELIEF.fineStrength)} * occlusion);
  return albedo * light + fineInk
    + ${glslVec3(RELIEF.keyLift)} * max(0.0, key - 1.0) * occlusion * strata
    + ${glslVec3(RELIEF.skyFill)} * max(0.0, 1.0 - key) * occlusion
    + ${glslVec3(RELIEF.lip)} * step.z * strata
    + haze * mix(${glslVec3(RELIEF.hazeCool)}, ${glslVec3(RELIEF.hazeWarm)}, hue);
}`;
	/**
	* Star dust: a faint sprinkle of stars deep under the floor, and sparser motes adrift just
	* over it that stream past faster than the ground, so speed shows in the floor. One cell of a
	* dust lattice holds at most one star; a hash of the cell picks whether it does,
	* where, how bright and how warm. The dust scrolls at `parallax` of the camera's
	* motion (a point of dust at lattice position p shows at world position
	* p + camera × (1 - parallax)), so the floor visibly slides over it. The GL
	* composite evaluates it per pixel and the 2D twin per visible cell, from the
	* same hash, so the sky costs no per-frame state and is identical on every client.
	*/
	var STAR_DUST = {
		/**
		* Two depths of it: stars far under the floor, and sparse motes adrift just above it. Lattice
		* units per cell and the share of cells that hold one; how far it moves for each unit the
		* camera moves (1: fixed to the floor); its share of the speed streak and of the brightness;
		* and what sets its hashes apart.
		*/
		layers: [{
			cell: 54,
			presence: .4,
			parallax: .86,
			streak: 1,
			gain: 1,
			salt: 0
		}, {
			cell: 150,
			presence: .55,
			parallax: 1.2,
			streak: 2.6,
			gain: 1.1,
			salt: 20973
		}],
		/**
		* Speed streaks: above `streakFrom` (world units per second of camera motion)
		* each star smears along the motion, `streakPerSpeed` world units of half
		* length per unit of speed beyond it, up to `maxStreak`, keeping its light, so
		* top-speed flight reads in the floor. A jump faster than `streakJump` (a
		* respawn or a snap) streaks nothing.
		*/
		streakFrom: 120,
		streakPerSpeed: .085,
		maxStreak: 9.5,
		streakJump: 6e3,
		/** Star centres keep this share of their cell clear of its edges. */
		margin: .18,
		/** Core radius range (CSS px): brighter stars are larger. */
		minRadius: .5,
		maxRadius: 1.25,
		/** Brightness spans this range, cubed toward faint so bright stars are rare. */
		minBrightness: .1,
		maxBrightness: .8,
		/** Share of stars with a warm tint, and the two tints. */
		warmShare: .18,
		cool: hexToRgb(PALETTE.STARS),
		warm: [
			1,
			.88,
			.74
		],
		/** Soft halo strength relative to the core. */
		halo: .22,
		/** Hash seeds for presence, position, brightness and tint. */
		seeds: [
			12139,
			4553,
			23251,
			32321,
			15255
		]
	};
	/**
	* GLSL twin of `dustStarAt`: the dust light at a world point under a camera
	* centred on `center`, each star smeared along `streak` (its half-length
	* vector, world units). Expects `RELIEF_GLSL` (its `cellHash`) before inclusion.
	*/
	var STAR_DUST_GLSL = `
// One layer: a point of its lattice, its cell size, presence and hash salt, then the streak,
// world units per device pixel and world units per CSS pixel.
vec3 dustLayer(vec2 lattice, float cell, float presence, uint salt, vec2 streak, float worldPerPixel, float worldPerCss) {
  ivec2 c = ivec2(floor(lattice / cell));
  if (cellHash(c, ${STAR_DUST.seeds[0]}u + salt) >= presence) {
    return vec3(0.0);
  }
  float span = ${glslFloat(1 - 2 * STAR_DUST.margin)};
  vec2 centre = (vec2(c) + ${glslFloat(STAR_DUST.margin)}
    + span * vec2(cellHash(c, ${STAR_DUST.seeds[1]}u + salt), cellHash(c, ${STAR_DUST.seeds[2]}u + salt)))
    * cell;
  float u = cellHash(c, ${STAR_DUST.seeds[3]}u + salt);
  float brightness = ${glslFloat(STAR_DUST.minBrightness)}
    + ${glslFloat(STAR_DUST.maxBrightness - STAR_DUST.minBrightness)} * u * u * u;
  float radius = (${glslFloat(STAR_DUST.minRadius)}
    + ${glslFloat(STAR_DUST.maxRadius - STAR_DUST.minRadius)} * u) * worldPerCss / worldPerPixel;
  vec2 rel = lattice - centre;
  float run = dot(streak, streak);
  float along = run > 1e-6 ? clamp(dot(rel, streak) / run, -1.0, 1.0) : 0.0;
  float d = length(rel - streak * along) / worldPerPixel;
  // A streak spreads the star's light along its length.
  brightness *= radius / (radius + length(streak) / worldPerPixel);
  float core = 1.0 - smoothstep(radius - 0.5, radius + 0.5, d);
  core *= min(1.0, radius * 2.0);
  float halo = exp(-(d * d) / (4.0 * radius * radius + 1.0)) * ${glslFloat(STAR_DUST.halo)};
  vec3 tint = cellHash(c, ${STAR_DUST.seeds[4]}u + salt) < ${glslFloat(STAR_DUST.warmShare)}
    ? ${glslVec3(STAR_DUST.warm)} : ${glslVec3(STAR_DUST.cool)};
  return tint * (core + halo) * brightness;
}
// world point, camera centre, streak, world units per device pixel, world units per CSS pixel.
vec3 starDust(vec2 world, vec2 center, vec2 streak, float worldPerPixel, float worldPerCss) {
  return ${STAR_DUST.layers.map((layer) => `dustLayer(world - center * ${glslFloat(1 - layer.parallax)}, ${glslFloat(layer.cell)}, ${glslFloat(layer.presence)}, ${layer.salt}u, streak * ${glslFloat(layer.streak)}, worldPerPixel, worldPerCss) * ${glslFloat(layer.gain)}`).join("\n    + ")};
}`;
	/**
	* Shared GLSL for the contour lock's light on one line fragment: `railLight` at its distance
	* along the rail, then the same `lockedInk` the 2D twin applies. `focus` is (along, loop, way,
	* strength), `reach` (ahead, behind) and `pulse` (the engage pulse's reach and strength, then how
	* far the comets have run and their strength).
	*/
	var CONTOUR_LOCK_GLSL = `
float railLight(float along, vec4 focus, vec4 reach, vec4 pulse) {
  float s = (along - focus.x) * focus.z;
  if (focus.y > 0.0) { s -= floor(s / focus.y + 0.5) * focus.y; }
  float once = focus.y > 0.0 ? focus.y : 1e6;
  float forward = s < 0.0 ? s + once : s;
  float back = s < 0.0 ? -s : once - s;
  float lead = clamp(min(forward, back) / ${glslFloat(CONTOUR_LOCK_LOOK.behind)}, 0.0, 1.0);
  float riding = max(0.0, (reach.x - ${glslFloat(CONTOUR_LOCK_LOOK.ahead)}) / ${glslFloat(CONTOUR_LOCK_LOOK.rideAhead)});
  float f = forward / reach.x;
  float b = back / reach.y;
  float light = max(exp(-f * f) * (1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.leadGain)} * riding * lead), exp(-b * b)) * focus.w;
  if (reach.z > 0.0) {
    light *= max(reach.w, clamp((abs(s) - reach.z) / ${glslFloat(CONTOUR_LOCK_LOOK.drainEdge)} + 1.0, 0.0, 1.0));
  }
  if (pulse.y > 0.0) {
    float past = abs(s) - pulse.x;
    float band = past / (past > 0.0 ? ${glslFloat(CONTOUR_LOCK_LOOK.pulseFront)} : ${glslFloat(CONTOUR_LOCK_LOOK.pulseTail)});
    light += exp(-band * band) * pulse.y;
  }
  if (pulse.w > 0.0 && forward <= back) {
    float behind = mod(pulse.z - forward, ${glslFloat(CONTOUR_LOCK_LOOK.flow.spacing)});
    float comet = min(1.0, behind / ${glslFloat(CONTOUR_LOCK_LOOK.flow.head)}) * exp(-behind / ${glslFloat(CONTOUR_LOCK_LOOK.flow.tail)});
    light += comet * exp(-f * f) * pulse.w;
  }
  return light;
}
// color, alpha, half width (CSS px), glow radius (CSS px); returns the glow strength factor.
float lockedInk(float lock, vec3 focusColor, inout vec3 color, inout float alpha,
    inout float halfWidth, inout float glow) {
  float lit = min(1.0, lock);
  float hot = clamp(lock - 1.0, 0.0, 1.0) * ${glslFloat(CONTOUR_LOCK_LOOK.hotWhite)};
  color = mix(color, focusColor, lit * ${glslFloat(CONTOUR_LOCK_LOOK.colorMix)});
  color = mix(color, vec3(1.0), hot);
  alpha = mix(alpha, ${glslFloat(CONTOUR_LOCK_LOOK.opacity)}, lit);
  halfWidth += ${glslFloat(CONTOUR_LOCK_LOOK.widen)} * lock;
  glow *= 1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGrowth)} * lock;
  return 1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGain - 1)} * lit;
}`;
	// ../basewt/shared/world.ts
	/** World distances use the same units as ship flight and terrain coordinates. */
	var WORLD = {
		radius: 6e4,
		sectorSize: 2e3,
		interestRadius: 2800,
		minimapRadius: 1e3,
		/**
		* Snapshots carry asteroids only inside this circle: the minimap radar's
		* reach with a wide margin, so rocks are already known as they cross into it. A scanning pilot's zoomed-out camera
		* gets the interestRadius square; sectors always wake at interestRadius.
		*/
		asteroidInterestRadius: 1950,
		/** Awake sectors whose rock set is unchanged persist drift every Nth checkpoint. */
		driftFlushCheckpoints: 5,
		/**
		* Saved worlds with a different generation reset, pilots included, instead
		* of loading stale progress. Saved rocks riding a contour store its height, so
		* a changed `TERRAIN.CONTOUR_INTERVAL` needs a new generation: generation 3 is
		* the 0.064 spacing.
		*/
		generation: 3,
		spawnClusterRadius: 150,
		spawnInset: 220
	};
	// ../basewt/shared/constants/gameplay.ts
	/**
	* Gameplay rules shared by the browser client and the authoritative server.
	* Presentation-only tuning (VISUAL, TOUCH, PALETTE, AUDIO, LOGGING) stays in src/constants.
	*/
	var GAME = {
		STARTING_SCORE: 0,
		FPS: 60,
		/** Spatial pace multiplier; simulation cadence and cooldowns stay fixed. */
		MOTION_SCALE: .5625,
		/** Extra multiplier applied only to player cruise, not world projectiles. */
		PLAYER_SPEED_SCALE: 1.25,
		FRICTION: .6
	};
	var EXPLODE_DURATION_FRAMES = 18;
	var SHIP = {
		TURN_SPEED: 540,
		THRUST: 5 * GAME.MOTION_SCALE * GAME.PLAYER_SPEED_SCALE,
		MAX_VELOCITY: 2 * GAME.MOTION_SCALE * GAME.PLAYER_SPEED_SCALE,
		/**
		* Scout hull length in world units (hit radius 38). Ships are the hero objects: at flight zoom a
		* Scout spans about 76 px of a 1440x900 screen (8% of its short side). The Hauler uses its kit size.
		*/
		SIZE: 76,
		MAX_LASERS: 5,
		MAX_HEALTH: 100,
		HEALTH_REGEN_FRACTION_PER_SECOND: .02,
		HEALTH_REGEN_DELAY: 5,
		EXPLODE_DURATION_FRAMES,
		INVINCIBILITY_DURATION_FRAMES: 180,
		INVINCIBILITY_BLINK_DURATION_FRAMES: 6,
		RESPAWN_DELAY_FRAMES: EXPLODE_DURATION_FRAMES,
		IMPACT_FLASH_FRAMES: 10
	};
	var LASER = {
		SPEED: 300 * GAME.MOTION_SCALE,
		/** World units a shot travels before it expires; the server enforces the same reach. */
		MAX_TRAVEL_DISTANCE: 800,
		EXPLODE_DURATION: .1,
		PREDICTION_TIMEOUT_MS: 2e3,
		/** Projectile thickness for hits. Ship hull radii stay independent. */
		HIT_RADIUS: 4
	};
	4 * GAME.MOTION_SCALE, .2 * GAME.MOTION_SCALE, 2.4 * GAME.MOTION_SCALE, 3.2 * GAME.MOTION_SCALE;
	WORLD.interestRadius;
	.08 * GAME.MOTION_SCALE, 120 * GAME.FPS;
	Object.freeze({
		cx: 0,
		cy: 0,
		radius: WORLD.radius
	});
	// ../basewt/shared/contourLock.ts
	var CONTOUR_LOCK = {
		captureRadius: 48,
		hopRadius: 64,
		railTolerance: 6,
		acquisitionMs: 800,
		speedMultiplier: 1.2,
		minimumGradient: 1e-8
	};
	function contourLockSpeed(cruise) {
		return cruise * (1 + TERRAIN.CONTOUR_SPEED_BONUS) * CONTOUR_LOCK.speedMultiplier;
	}
	// ../basewt/src/rendering/scene/rockMinerals.ts
	/**
	* Row value of a rock's mineral; `plain` is a rock with no material, `slag` a falling meteor's
	* burning crust, which no deposit is made of.
	*/
	var ROCK_MINERAL = {
		plain: 0,
		ice: 1,
		metal: 2,
		rubble: 3,
		crystal: 4,
		slag: 5
	};
	var SURFACES = [
		{
			identity: hexToRgb("#94A3B8"),
			lit: [
				.5,
				.56,
				.66
			],
			deep: [
				.035,
				.042,
				.06
			],
			litFrom: .3,
			litTo: .92,
			veinColor: [
				.66,
				.78,
				.92
			],
			vein: .2,
			hairline: .06,
			veinShare: .1,
			hairShare: .4,
			veinWidth: .012,
			cleft: .7,
			rim: .55,
			glint: .12,
			glintExponent: 12,
			grit: .35,
			mirror: 0,
			relief: .8,
			chipTilt: .42,
			dome: .7,
			chips: 3,
			stretch: 1,
			burn: 0,
			bevel: .5,
			fill: [
				.05,
				.06,
				.09
			],
			core: 0,
			pulse: 0,
			halo: 0
		},
		{
			identity: hexToRgb("#A5F3FC"),
			lit: [
				.15,
				.72,
				.98
			],
			deep: [
				.004,
				.07,
				.19
			],
			litFrom: .38,
			litTo: .86,
			veinColor: [
				.4,
				.92,
				1
			],
			vein: .9,
			hairline: .34,
			veinShare: .26,
			hairShare: .75,
			veinWidth: .018,
			cleft: .35,
			rim: 1.05,
			glint: .55,
			glintExponent: 90,
			grit: 0,
			mirror: 0,
			relief: .75,
			chipTilt: .3,
			dome: .65,
			chips: 3.4,
			stretch: .42,
			burn: .2,
			bevel: .9,
			fill: [
				0,
				.09,
				.19
			],
			core: .1,
			pulse: 0,
			halo: .45
		},
		{
			identity: hexToRgb("#FDE68A"),
			lit: [
				1.4,
				.8,
				.2
			],
			deep: [
				.13,
				.06,
				.008
			],
			litFrom: .36,
			litTo: .88,
			veinColor: [
				1,
				.7,
				.22
			],
			vein: .95,
			hairline: .3,
			veinShare: .2,
			hairShare: .85,
			veinWidth: .013,
			cleft: .8,
			rim: .95,
			glint: .5,
			glintExponent: 60,
			grit: .08,
			mirror: .6,
			relief: .8,
			chipTilt: .2,
			dome: .5,
			chips: 2.2,
			stretch: .8,
			burn: .05,
			bevel: .8,
			fill: [
				.34,
				.14,
				.016
			],
			core: 0,
			pulse: 0,
			halo: .3
		},
		{
			identity: hexToRgb("#FDBA74"),
			lit: [
				.98,
				.42,
				.16
			],
			deep: [
				.07,
				.022,
				.01
			],
			litFrom: .28,
			litTo: .9,
			veinColor: [
				1,
				.36,
				.05
			],
			vein: 1.12,
			hairline: .1,
			veinShare: .3,
			hairShare: .3,
			veinWidth: .03,
			cleft: .95,
			rim: .75,
			glint: 0,
			glintExponent: 10,
			grit: .55,
			mirror: 0,
			relief: .75,
			chipTilt: .5,
			dome: .8,
			chips: 3.4,
			stretch: 1,
			burn: .2,
			bevel: .35,
			fill: [
				.1,
				.03,
				.014
			],
			core: 0,
			pulse: 0,
			halo: .28
		},
		{
			identity: hexToRgb("#D8B4FE"),
			lit: [
				.78,
				.36,
				1.28
			],
			deep: [
				.075,
				.016,
				.22
			],
			litFrom: .26,
			litTo: .84,
			veinColor: [
				.74,
				.38,
				1
			],
			vein: 1.2,
			hairline: .38,
			veinShare: .3,
			hairShare: .8,
			veinWidth: .017,
			cleft: .7,
			rim: 1.1,
			glint: .4,
			glintExponent: 70,
			grit: 0,
			mirror: 0,
			relief: .9,
			chipTilt: .22,
			dome: .3,
			chips: 3.6,
			stretch: .3,
			burn: .2,
			bevel: .9,
			fill: [
				.13,
				.03,
				.3
			],
			core: 1,
			pulse: .35,
			halo: .75
		},
		{
			identity: hexToRgb("#FF5A1F"),
			lit: [
				.92,
				.2,
				.08
			],
			deep: [
				.1,
				.014,
				.008
			],
			litFrom: .28,
			litTo: .9,
			veinColor: [
				1,
				.66,
				.34
			],
			vein: 1.5,
			hairline: .3,
			veinShare: .45,
			hairShare: .6,
			veinWidth: .032,
			cleft: .95,
			rim: 1,
			glint: .1,
			glintExponent: 12,
			grit: .5,
			mirror: 0,
			relief: .75,
			chipTilt: .5,
			dome: .8,
			chips: 3.4,
			stretch: 1,
			burn: .35,
			bevel: .35,
			fill: [
				.26,
				.05,
				.012
			],
			core: .6,
			pulse: 0,
			halo: 0
		}
	];
	/** How a hit, damage and the rock's own light read, shared by both backends. */
	var ROCK_LIGHT = {
		/**
		* Flash lifetime: the feel spec asks 50 to 100 ms. It burns at full strength
		* for `flashHold` of that, so even a 30 fps frame catches the peak, then fades.
		*/
		flashMs: 100,
		flashHold: .55,
		/** Light the struck face takes at full flash, over its own color. */
		flashGain: .85,
		/** The blow's light spilling over the faces turned toward it, and how far it reaches. */
		spillGain: 1.5,
		spillReach: .75,
		/** It shines from this far above the struck point, this far out along the blow. */
		spillHeight: .42,
		spillOut: 1.12,
		/** The burning contact point, just inside the rim: hot core and bloom (squared radii). */
		spotCore: .006,
		spotBloom: .04,
		spotGain: 2.2,
		/** On a rock wider than this radius (world units) the contact point grows no further. */
		spotFullSize: 46,
		/** Light thrown on a face lifts its brightest channel no higher: it keeps its mineral's hue. */
		thrownPeak: 1.15,
		/** Nor past this many times what it was, plus a little: a rock lit by a blow keeps its dark side. */
		thrownLift: 1.7,
		thrownFloor: .2,
		/** The pit it leaves glows, cooling, for `scorchMs`. */
		scorchMs: 880,
		scorchSize: .02,
		scorchGain: 1.5,
		/** Rim band: this share of the radius wide, within the clamp (device pixels). */
		rimWidth: .045,
		rimWidthMin: 1.2,
		rimWidthMax: 5,
		/** A share of the rim's light stays on the side facing the key. */
		rimFloor: .08,
		/** Seams never draw under this many device pixels wide; thinner ones fade instead. */
		veinMinPixels: 1,
		/** A burning seam's soft glow reaches this many core widths. */
		veinGlow: 4,
		/** Hairline seams fade in as the rock grows from the first to the second radius (device pixels). */
		hairFromPixels: 14,
		hairFullPixels: 44,
		/** Damage lights this many times more seams, this much brighter, near where it spread. */
		veinDamage: .3,
		/** Cracks across the faces: cells per unit, width, light at full damage, and share of them open. */
		crackScale: 1.9,
		crackWidth: .014,
		crackGain: .95,
		crackShare: .45,
		/** A bite's walls glow, hottest at the bottom of the cut. */
		biteGlow: 1.1,
		/** Faces dim by up to this share as damage rises, so the burning cracks carry a failing rock. */
		damageDim: .35,
		/** Core pulse period, in seconds. */
		pulsePeriod: 2.6,
		/** Heat (a rock about to give, a shard just thrown) opens every seam and lifts the faces a little. */
		heatVein: .9,
		heatLift: .45,
		/** Rough stone's grain is about this many device pixels across. */
		gritPixels: 2.4,
		/** A rock's halo reaches this many radii (the glow's falloff radius). */
		haloReach: 1.25,
		/** A hit lights a halo this bright round any rock at full flash. */
		flashHalo: .7,
		/** Light from a burst nearby, on faces turned toward it, at the body's own color. */
		burstGain: 1.7,
		/** A burst shines from this high over the floor, in world units. */
		burstHeight: 34
	};
	/**
	* The shadow round a rock's foot and the one it casts. The contact is tight and
	* dark, which pins the rock to the floor: `contact` strong out to `core` of
	* `spread` times the outline, then gone at its edge; the rock's floor light
	* carries the wide soft shadow past it (`FLOOR_LIGHT.rock`). The cast shadow is
	* the outline set `reach` of the lift plus relief away from the key, feathered by `soft`.
	*/
	var ROCK_SHADOW = {
		spread: 1.16,
		core: .7,
		contact: .7,
		reach: .34,
		soft: .13
	};
	function table(key) {
		return `const float ROCK_${constant(key)}[${SURFACES.length}] = float[${SURFACES.length}](${SURFACES.map((row) => glslFloat(row[key])).join(", ")});`;
	}
	function colorTable(key) {
		return `const vec3 ROCK_${constant(key)}[${SURFACES.length}] = vec3[${SURFACES.length}](${SURFACES.map((row) => glslVec3(row[key])).join(", ")});`;
	}
	function constant(key) {
		return key.replace(/[A-Z]/gu, (letter) => `_${letter}`).toUpperCase();
	}
	/** The table as GLSL constant arrays (`ROCK_LIT_FROM[m]`), indexed by the row's mineral id. */
	var ROCK_MINERAL_GLSL = [...[
		"litFrom",
		"litTo",
		"vein",
		"hairline",
		"veinShare",
		"hairShare",
		"veinWidth",
		"cleft",
		"rim",
		"glint",
		"glintExponent",
		"grit",
		"mirror",
		"relief",
		"chipTilt",
		"dome",
		"chips",
		"stretch",
		"burn",
		"bevel"
	].map(table), ...[
		"identity",
		"lit",
		"deep",
		"veinColor",
		"fill"
	].map(colorTable)].join("\n");
	var BURST_LIGHT_GLSL = `
uniform vec4 u_bursts[16];
uniform int u_burstCount;
vec3 burstLight(vec2 world, vec3 n, float height) {
  vec3 light = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= u_burstCount) { break; }
    vec4 a = u_bursts[i * 2];
    vec3 d = vec3(a.xy - world, max(${glslFloat(ROCK_LIGHT.burstHeight)} - height, 6.0));
    float near = 1.0 - dot(d.xy, d.xy) / (a.z * a.z);
    if (near <= 0.0) { continue; }
    light += u_bursts[i * 2 + 1].rgb * near * near * a.w * max(dot(n, normalize(d)), 0.0);
  }
  return light;
}`;
	// ../basewt/src/rendering/scene/headlights.ts
	/**
	* Ship headlights: a soft cone of light each hull lays on the floor ahead of it,
	* under every rock and ship. A wreck in the beam throws a short, soft shadow
	* that widens and fades behind it: the beam's own light goes first, then some of
	* the floor's. `HEADLIGHT_GLSL` is the light per pixel in the WebGL2 shader; the
	* Canvas 2D twin paints `headlightAt` as a small picture.
	*/
	var HEADLIGHT = {
		/** Beams one frame carries, the local pilot's first. */
		capacity: 8,
		color: [
			.65,
			.84,
			.92
		],
		/** Light at the beam's root for your ship and, dimmer, a teammate's. */
		own: .12,
		teammate: .06,
		range: {
			maximumActive: 64,
			headlightRange: 420,
			thrusterRange: 140,
			revealRadius: 280,
			attractionRadius: 600,
			cachePoints: 25,
			laserCharge: .35,
			tickFrames: 6,
			chargePerTick: .018,
			decayPerTick: .008
		}.headlightRange,
		/** Tangents of the angles off the axis between which the light falls away. */
		full: .1,
		edge: .47,
		/** Wrecks that can stand in one beam, nearest first. */
		wrecks: 3,
		wreckRadius: 15,
		/** How far behind a wreck its shadow has faded out. */
		shadowLength: 150,
		/** The floor right behind a wreck darkens by this much of the beam's light (0.12 takes two thirds). */
		shade: 5.6,
		/** Half the shadow's soft edge, in wreck radii, at the wreck and where it ends. */
		softNear: .45,
		softFar: 1.5
	};
	/** Half the width of the square of floor a beam can light. */
	var HEADLIGHT_HALF_WIDTH = HEADLIGHT.range * HEADLIGHT.edge;
	/** GLSL twin of `headlightAt`: xyz the light added, w the shade. */
	var HEADLIGHT_GLSL = `
float headlightOpen(vec2 p, vec2 wreck) {
  if (wreck.x <= 0.0) { return 1.0; }
  float far = length(wreck);
  vec2 past = p - wreck;
  float behind = dot(past, wreck) / far;
  float beside = abs(past.x * wreck.y - past.y * wreck.x) / far;
  float t = clamp(behind / ${glslFloat(HEADLIGHT.shadowLength)}, 0.0, 1.0);
  float width = ${glslFloat(HEADLIGHT.wreckRadius)} * (1.0 + max(0.0, behind) / far);
  float soft = ${glslFloat(HEADLIGHT.wreckRadius)} * mix(${glslFloat(HEADLIGHT.softNear)}, ${glslFloat(HEADLIGHT.softFar)}, t);
  float covered = 1.0 - smoothstep(width - soft, width + soft, beside);
  float from = smoothstep(${glslFloat(-HEADLIGHT.wreckRadius)}, ${glslFloat(HEADLIGHT.wreckRadius * .5)}, behind);
  return 1.0 - covered * from * (1.0 - t) * (1.0 - t);
}
vec4 headlight(vec2 p, float strength, vec2 a, vec2 b, vec2 c) {
  float along = max(p.x, 1e-3);
  float beam = max(0.0, 1.0 - along / ${glslFloat(HEADLIGHT.range)})
    * (1.0 - smoothstep(${glslFloat(HEADLIGHT.full)}, ${glslFloat(HEADLIGHT.edge)}, abs(p.y) / along));
  float open = headlightOpen(p, a) * headlightOpen(p, b) * headlightOpen(p, c);
  return beam * vec4(${glslVec3(HEADLIGHT.color)} * strength * open,
                     min(1.0, strength * ${glslFloat(HEADLIGHT.shade)}) * (1.0 - open));
}`;
	new Map([
		{
			id: "frame-standard",
			slot: "hull",
			name: "Survey Frame",
			role: "Balanced stock hull.",
			effect: {}
		},
		{
			id: "frame-bastion",
			slot: "hull",
			name: "Bastion Plating",
			role: "Takes a beating and shoulders rocks aside, but drags on the engines.",
			effect: {
				hull: 1.4,
				mass: 1.3,
				thrust: .85
			}
		},
		{
			id: "frame-gossamer",
			slot: "hull",
			name: "Gossamer Frame",
			role: "Light and nimble; one bad ram hurts.",
			effect: {
				hull: .7,
				mass: .75,
				thrust: 1.12,
				turn: 1.1
			}
		},
		{
			id: "engine-standard",
			slot: "engine",
			name: "Kestrel Drive",
			role: "Even thrust and turn.",
			effect: {}
		},
		{
			id: "engine-torch",
			slot: "engine",
			name: "Torch Drive",
			role: "Hard acceleration for hauling runs; wide turns.",
			effect: {
				thrust: 1.35,
				turn: .82
			}
		},
		{
			id: "engine-vane",
			slot: "engine",
			name: "Vane Thrusters",
			role: "Pivots on the spot for dogfights and tight fields.",
			effect: {
				thrust: .88,
				turn: 1.35
			}
		},
		{
			id: "laser-standard",
			slot: "laser",
			name: "Cutter Laser",
			role: "Stock mining laser.",
			effect: {}
		},
		{
			id: "laser-lance",
			slot: "laser",
			name: "Lance Laser",
			role: "Heavy bolts that crack rocks fast, at a slow cadence.",
			effect: {
				rockDamage: 1.6,
				fireInterval: 1.45
			}
		},
		{
			id: "laser-stitcher",
			slot: "laser",
			name: "Stitcher Laser",
			role: "Rapid light bolts for chasing spiders.",
			effect: {
				rockDamage: .7,
				fireInterval: .65
			}
		},
		{
			id: "tow-standard",
			slot: "towRig",
			name: "Standard Winch",
			role: "Stock tow cable.",
			effect: {}
		},
		{
			id: "tow-heavy",
			slot: "towRig",
			name: "Heavy Winch",
			role: "Drags big cargo hard; the line must fly closer to latch.",
			effect: {
				towPull: 1.6,
				towReach: .8
			}
		},
		{
			id: "tow-longline",
			slot: "towRig",
			name: "Longline Reel",
			role: "Latches from far off; the cargo follows lazily.",
			effect: {
				towPull: .75,
				towReach: 1.4
			}
		},
		{
			id: "scan-standard",
			slot: "scanner",
			name: "Survey Array",
			role: "Stock Mineral Scan.",
			effect: {}
		},
		{
			id: "scan-deep",
			slot: "scanner",
			name: "Deep Array",
			role: "Reads rocks far across the field; slow to recharge.",
			effect: {
				scanReach: 1.4,
				scanCooldown: 1.5
			}
		},
		{
			id: "scan-quick",
			slot: "scanner",
			name: "Quick Array",
			role: "Pings often over a short reach.",
			effect: {
				scanReach: .75,
				scanCooldown: .55
			}
		}
	].map((module) => [module.id, module]));
	var STOCK_LOADOUT = Object.freeze({
		hull: "frame-standard",
		engine: "engine-standard",
		laser: "laser-standard",
		towRig: "tow-standard",
		scanner: "scan-standard"
	});
	/** The mounts each kit carries: a Scout has no tow rig, a Hauler no scanner. */
	var KIT_SLOTS = {
		scout: [
			"hull",
			"engine",
			"laser",
			"scanner"
		],
		hauler: [
			"hull",
			"engine",
			"laser",
			"towRig"
		]
	};
	10 * GAME.FPS;
	function kitSlots(kitId) {
		return KIT_SLOTS[kitId];
	}
	// ../basewt/src/entities/satellite/eoOutlines.ts
	var EO_OUTLINES = {
		"landsat-7": {
			name: "Landsat 7",
			lines: [
				[
					-15,
					-7,
					-6,
					-12,
					3,
					-8,
					6,
					-3,
					6,
					7,
					-3,
					12,
					-14,
					8,
					-15,
					-7
				],
				[
					-6,
					-12,
					-5,
					7,
					-14,
					8
				],
				[
					-5,
					7,
					6,
					7
				],
				[
					6,
					1,
					10,
					1
				],
				[
					10,
					-5,
					30,
					-5,
					30,
					7,
					10,
					7,
					10,
					-5
				],
				[
					15,
					-5,
					15,
					7
				],
				[
					20,
					-5,
					20,
					7
				],
				[
					25,
					-5,
					25,
					7
				],
				[
					-3,
					12,
					-3,
					17
				]
			],
			ellipses: [[
				0,
				-2,
				3.5,
				5
			]]
		},
		terra: {
			name: "Terra",
			lines: [
				[
					-20,
					-5,
					-14,
					-11,
					0,
					-11,
					7,
					-5,
					7,
					11,
					-14,
					11,
					-20,
					5,
					-20,
					-5
				],
				[
					-14,
					-11,
					-14,
					11
				],
				[
					-14,
					-5,
					7,
					-5
				],
				[
					0,
					-11,
					8,
					-20,
					16,
					-18,
					23,
					-23,
					31,
					-21,
					25,
					-7,
					18,
					-2,
					11,
					-5,
					7,
					0
				],
				[
					8,
					-20,
					11,
					-5
				],
				[
					16,
					-18,
					18,
					-2
				],
				[
					23,
					-23,
					25,
					-7
				],
				[
					-10,
					11,
					-10,
					17
				],
				[
					-3,
					11,
					-3,
					17
				]
			],
			ellipses: [[
				-10,
				17,
				2.5,
				2
			], [
				-3,
				17,
				2.5,
				2
			]]
		},
		aqua: {
			name: "Aqua",
			lines: [
				[
					-6,
					7,
					1,
					3,
					11,
					6,
					15,
					13,
					10,
					20,
					-3,
					18,
					-6,
					7
				],
				[
					-29,
					2,
					-10,
					2,
					-10,
					11,
					-29,
					11,
					-29,
					2
				],
				[
					-24,
					2,
					-24,
					11
				],
				[
					-19,
					2,
					-19,
					11
				],
				[
					-14,
					2,
					-14,
					11
				],
				[
					-10,
					7,
					-6,
					9
				],
				[
					6,
					6,
					8,
					-1
				],
				[
					0,
					-8,
					8,
					-1,
					17,
					-8
				],
				[
					8,
					-8,
					12,
					-16
				],
				[
					11,
					10,
					20,
					10
				]
			],
			ellipses: [[
				8,
				-8,
				10,
				6
			]]
		},
		"goes-16": {
			name: "GOES-16",
			lines: [
				[
					0,
					-6,
					8,
					-11,
					16,
					-6,
					16,
					8,
					8,
					13,
					0,
					8,
					0,
					-6
				],
				[
					8,
					-11,
					8,
					1,
					16,
					8
				],
				[
					-30,
					-16,
					-5,
					-16,
					-5,
					4,
					-30,
					4,
					-30,
					-16
				],
				[
					-25,
					-16,
					-25,
					4
				],
				[
					-20,
					-16,
					-20,
					4
				],
				[
					-15,
					-16,
					-15,
					4
				],
				[
					-10,
					-16,
					-10,
					4
				],
				[
					-5,
					-5,
					0,
					-3
				],
				[
					16,
					3,
					30,
					24
				],
				[
					27,
					25,
					31,
					22
				],
				[
					7,
					13,
					7,
					19
				]
			],
			ellipses: [[
				5,
				5,
				3.5,
				4
			]]
		},
		envisat: {
			name: "ENVISAT",
			lines: [
				[
					-5,
					-8,
					4,
					-13,
					12,
					-8,
					12,
					13,
					3,
					18,
					-5,
					13,
					-5,
					-8
				],
				[
					4,
					-13,
					4,
					10,
					12,
					13
				],
				[
					-30,
					-13,
					-10,
					-13,
					-10,
					12,
					-30,
					12,
					-30,
					-13
				],
				[
					-20,
					-13,
					-20,
					12
				],
				[
					-30,
					-1,
					-10,
					-1
				],
				[
					-10,
					0,
					-5,
					0
				],
				[
					20,
					-29,
					27,
					-29,
					27,
					29,
					20,
					29,
					20,
					-29
				],
				[
					20,
					-10,
					27,
					-10
				],
				[
					20,
					10,
					27,
					10
				],
				[
					12,
					1,
					20,
					1
				],
				[
					3,
					18,
					3,
					23
				]
			],
			ellipses: []
		},
		"worldview-3": {
			name: "WorldView-3",
			lines: [
				[
					-6,
					-24,
					-6,
					9,
					-10,
					16,
					-6,
					24,
					6,
					24,
					10,
					16,
					6,
					9,
					6,
					-24
				],
				[
					-6,
					9,
					6,
					9
				],
				[
					-10,
					16,
					10,
					16
				],
				[
					-22,
					-4,
					-10,
					-4,
					-10,
					6,
					-22,
					6,
					-22,
					-4
				],
				[
					10,
					-4,
					22,
					-4,
					22,
					6,
					10,
					6,
					10,
					-4
				],
				[
					-16,
					-4,
					-16,
					6
				],
				[
					16,
					-4,
					16,
					6
				],
				[
					-10,
					1,
					-6,
					1
				],
				[
					6,
					1,
					10,
					1
				],
				[
					0,
					-27,
					0,
					-31
				]
			],
			ellipses: [[
				0,
				-24,
				6,
				3
			]]
		}
	};
	var MESH_MATERIAL = {
		/** Identity-colored body. */
		body: 0,
		/** Darker inset hardware: panels, bays, solar cells. */
		panel: 1,
		/** Glossy dark glass: canopies and lenses. */
		glass: 2,
		/** Unlit identity-colored emissive: engine bells, lamps. */
		emissive: 3,
		/** Pale machined steel tinted toward the identity color: frames, nacelles, mounts. */
		metal: 4,
		/** Saturated identity-colored running lights that stay lit while the engines idle. */
		trim: 5,
		/** Deep, glossy crew paint: the identity color saturated under a clear coat. */
		paint: 6,
		/** Navigation beacons: crew-colored lamps that strobe (`beaconStrobe`) while the hull flies. */
		beacon: 7,
		/**
		* One cargo-bay cell: a steel hatch while empty, a lit gold crate once the hold
		* fills past it (`fillCargoCell`). Its tone fraction is the cell's place in the
		* fill order, aft to fore, rather than a jitter.
		*/
		cargo: 8,
		/** Enamel panels in the pilot's callsign color (`accentPaint`). */
		accent: 9,
		/** Off-white ceramic: heat tiles, hazard bars and stripes. */
		ceramic: 10,
		/** The heat-soaked lining of an engine bell. */
		ember: 11,
		/** The dark gap between two hull plates on the menu stage. */
		seam: 12,
		/** The gold livery bands painted round a menu-stage hull. */
		livery: 13
	};
	function signedArea(points) {
		let area = 0;
		for (let i = 0; i < points.length; i++) {
			const a = points[i];
			const b = points[(i + 1) % points.length];
			area += a[0] * b[1] - b[0] * a[1];
		}
		return area / 2;
	}
	function cross$1(o, a, b) {
		return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	}
	function pointInTriangle(p, a, b, c) {
		const d1 = cross$1(a, b, p);
		const d2 = cross$1(b, c, p);
		const d3 = cross$1(c, a, p);
		return d1 >= 0 && d2 >= 0 && d3 >= 0;
	}
	/** Drop repeated closing points and collinear runs that would make zero-area ears. */
	function cleanOutline(outline) {
		const points = [];
		for (const point of outline) {
			const last = points[points.length - 1];
			if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-9) points.push(point);
		}
		const first = points[0];
		const last = points[points.length - 1];
		if (first && last && points.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-9) points.pop();
		if (points.length < 3) throw new Error("A faceted outline needs at least three distinct points");
		return points;
	}
	/** Ear clipping for a simple polygon. Returns index triples, counter-clockwise. */
	function triangulateOutline(outline) {
		let points = cleanOutline(outline);
		if (signedArea(points) < 0) points = points.slice().reverse();
		const remaining = points.map((_, index) => index);
		const triangles = [];
		let guard = 0;
		while (remaining.length > 3) {
			if (guard++ > points.length * points.length) throw new Error("Outline is not a simple polygon; ear clipping found no ear");
			let clipped = false;
			for (let i = 0; i < remaining.length; i++) {
				const ia = remaining[(i + remaining.length - 1) % remaining.length];
				const ib = remaining[i];
				const ic = remaining[(i + 1) % remaining.length];
				const a = points[ia];
				const b = points[ib];
				const c = points[ic];
				const turn = cross$1(a, b, c);
				if (turn <= 1e-12) {
					if (Math.abs(turn) <= 1e-12) {
						remaining.splice(i, 1);
						clipped = true;
						break;
					}
					continue;
				}
				let contains = false;
				for (const other of remaining) if (other !== ia && other !== ib && other !== ic) {
					if (pointInTriangle(points[other], a, b, c)) {
						contains = true;
						break;
					}
				}
				if (!contains) {
					triangles.push([
						ia,
						ib,
						ic
					]);
					remaining.splice(i, 1);
					clipped = true;
					break;
				}
			}
			if (!clipped) throw new Error("Outline is not a simple polygon; ear clipping found no ear");
		}
		if (remaining.length === 3) triangles.push([
			remaining[0],
			remaining[1],
			remaining[2]
		]);
		return {
			points,
			triangles
		};
	}
	function distanceToSegment(p, a, b) {
		const dx = b[0] - a[0];
		const dy = b[1] - a[1];
		const length2 = dx * dx + dy * dy;
		const t = length2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
		return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
	}
	function distanceToOutline(p, points) {
		let best = 1e400;
		for (let i = 0; i < points.length; i++) best = Math.min(best, distanceToSegment(p, points[i], points[(i + 1) % points.length]));
		return best;
	}
	function createMeshBuilder(seed) {
		return {
			vertices: [],
			seed,
			facets: 0
		};
	}
	/**
	* Append one flat-shaded face: a planar (or nearly planar) polygon fanned into
	* triangles that share one normal and one tone, so a quad never shows a seam.
	* The normal faces the viewer (+z); coincident corners are dropped.
	*/
	function addFace(builder, corners, material, fraction) {
		const ring = [];
		for (const corner of corners) {
			const last = ring[ring.length - 1];
			if (!last || Math.hypot(corner[0] - last[0], corner[1] - last[1], corner[2] - last[2]) > 1e-9) ring.push(corner);
		}
		const first = ring[0];
		const last = ring[ring.length - 1];
		if (first && last && ring.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) <= 1e-9) ring.pop();
		if (ring.length < 3) return;
		let nx = 0;
		let ny = 0;
		let nz = 0;
		for (let i = 0; i < ring.length; i++) {
			const a = ring[i];
			const b = ring[(i + 1) % ring.length];
			nx += (a[1] - b[1]) * (a[2] + b[2]);
			ny += (a[2] - b[2]) * (a[0] + b[0]);
			nz += (a[0] - b[0]) * (a[1] + b[1]);
		}
		const length = Math.hypot(nx, ny, nz);
		if (length < 1e-12) return;
		const sign = nz < 0 ? -1 : 1;
		nx = nx / length * sign;
		ny = ny / length * sign;
		nz = nz / length * sign;
		const tone = material + Math.min(.999, fraction ?? facetJitter(builder.seed, builder.facets));
		builder.facets += 1;
		const anchor = ring[0];
		for (let i = 1; i + 1 < ring.length; i++) for (const vertex of [
			anchor,
			ring[i],
			ring[i + 1]
		]) builder.vertices.push(vertex[0], vertex[1], vertex[2], vertex[3], nx, ny, nz, tone);
	}
	/** Append one flat-shaded triangle; its normal faces the viewer (+z). */
	function addFacet(builder, a, b, c, material) {
		addFace(builder, [
			a,
			b,
			c
		], material);
	}
	/** Surface height of a pillow at `p`, for parts mounted on top of it. */
	function pillowHeightAt(outline, p, options) {
		const points = cleanOutline(outline);
		return (options.base ?? 0) + options.relief * Math.min(1, distanceToOutline(p, points) / options.rise);
	}
	/**
	* Raise a closed outline into a faceted pillow. Each ear-clipped triangle is
	* fanned from its raised centroid; interior diagonals get a raised midpoint so
	* no crease drops to the floor inside the body.
	*/
	function addPillow(builder, outline, options) {
		const { points, triangles } = triangulateOutline(outline);
		const base = options.base ?? 0;
		const outlineEdge = options.outlineEdge ?? 1;
		const height = (p) => {
			const depth = Math.min(1, distanceToOutline(p, points) / options.rise);
			return {
				z: base + options.relief * depth,
				edge: outlineEdge * (1 - depth)
			};
		};
		const lift = (p) => {
			const h = height(p);
			return [
				p[0],
				p[1],
				h.z,
				h.edge
			];
		};
		const ring = (index) => {
			const p = points[index];
			return [
				p[0],
				p[1],
				base,
				outlineEdge
			];
		};
		const isOutlineEdge = (i, j) => {
			const n = points.length;
			return (i + 1) % n === j || (j + 1) % n === i;
		};
		for (const [ia, ib, ic] of triangles) {
			const a = points[ia];
			const b = points[ib];
			const c = points[ic];
			const centroid = lift([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]);
			const corners = [];
			for (const [from, to] of [
				[ia, ib],
				[ib, ic],
				[ic, ia]
			]) {
				corners.push(ring(from));
				if (!isOutlineEdge(from, to)) {
					const p = points[from];
					const q = points[to];
					corners.push(lift([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]));
				}
			}
			for (let i = 0; i < corners.length; i++) addFacet(builder, corners[i], corners[(i + 1) % corners.length], centroid, options.material);
		}
	}
	/** A faceted dome over an ellipse, sitting at `base`. */
	function addDome(builder, cx, cy, rx, ry, base, relief, material, steps = 8, smooth = false) {
		const from = builder.vertices.length;
		const ring = [];
		for (let i = 0; i < steps; i++) {
			const angle = i / steps * Math.PI * 2;
			ring.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
		}
		const apex = [
			cx,
			cy,
			base + relief,
			0
		];
		for (let i = 0; i < steps; i++) {
			const p = ring[i];
			const q = ring[(i + 1) % steps];
			addFacet(builder, [
				p[0],
				p[1],
				base,
				.6
			], [
				q[0],
				q[1],
				base,
				.6
			], apex, material);
		}
		if (smooth) smoothNormals(builder, from);
	}
	/** Largest planar distance of any vertex from the mesh origin. */
	function meshPlanarExtent(vertices) {
		let extent = 0;
		for (let i = 0; i < vertices.length; i += 8) extent = Math.max(extent, Math.hypot(vertices[i], vertices[i + 1]));
		return extent;
	}
	/** Rescale a mesh so its farthest planar point sits exactly at radius 1. */
	function normalizeMeshExtent(vertices) {
		const extent = meshPlanarExtent(vertices);
		if (!(extent > 0)) throw new Error("A mesh needs a positive extent");
		for (let i = 0; i < vertices.length; i += 8) {
			vertices[i] = vertices[i] / extent;
			vertices[i + 1] = vertices[i + 1] / extent;
			vertices[i + 2] = vertices[i + 2] / extent;
		}
	}
	/**
	* Give every vertex appended since `from` the mean normal of the faces that
	* share its position, turning flat faces into one smoothly shaded surface.
	*/
	function smoothNormals(builder, from) {
		const v = builder.vertices;
		const sums = /* @__PURE__ */ new Map();
		const key = (i) => `${Math.round(v[i] * 1e5)},${Math.round(v[i + 1] * 1e5)},${Math.round(v[i + 2] * 1e5)}`;
		for (let i = from; i < v.length; i += 8) {
			const k = key(i);
			const sum = sums.get(k) ?? [
				0,
				0,
				0
			];
			sum[0] += v[i + 4];
			sum[1] += v[i + 5];
			sum[2] += v[i + 6];
			sums.set(k, sum);
		}
		for (let i = from; i < v.length; i += 8) {
			const sum = sums.get(key(i));
			const length = Math.hypot(sum[0], sum[1], sum[2]);
			if (length > 1e-9) {
				v[i + 4] = sum[0] / length;
				v[i + 5] = sum[1] / length;
				v[i + 6] = sum[2] / length;
			}
		}
	}
	/** Chamfered box: steep sides, bevels and a broad flat top that catches one highlight. */
	var LOFT_PROFILE = {
		box: [
			[-1, 0],
			[-.86, .62],
			[-.5, 1],
			[.5, 1],
			[.86, .62],
			[1, 0]
		],
		/**
		* Armoured box: steep sides and bevels under a shallow centre crease, so a
		* broad top reads as two planes, one catching the key light and one turned away.
		*/
		armor: [
			[-1, 0],
			[-.88, .58],
			[-.56, .9],
			[0, 1],
			[.56, .9],
			[.88, .58],
			[1, 0]
		],
		/** Armour plate: a broad flat top between narrow bevels. */
		plate: [
			[-1, 0],
			[-.88, 1],
			[.88, 1],
			[1, 0]
		],
		/** Gabled: a centre crease splits the part into a lit half and a shaded half. */
		ridge: [
			[-1, 0],
			[-.62, .72],
			[0, 1],
			[.62, .72],
			[1, 0]
		],
		/** Round tube: nacelles, pods and drums. */
		tube: [
			[-1, 0],
			[-.87, .5],
			[-.5, .87],
			[0, 1],
			[.5, .87],
			[.87, .5],
			[1, 0]
		]
	};
	function stationAcross(stations, index) {
		const before = stations[Math.max(0, index - 1)];
		const after = stations[Math.min(stations.length - 1, index + 1)];
		const dx = after.x - before.x;
		const dy = after.y - before.y;
		const length = Math.hypot(dx, dy);
		if (length < 1e-9) throw new Error("A loft path needs distinct stations");
		return [-dy / length, dx / length];
	}
	/**
	* Sweep a section profile through stations: the machined, flat-faceted parts
	* hulls are assembled from. A station of zero width closes the loft to a point.
	*/
	function addLoft(builder, stations, options) {
		if (stations.length < 2) throw new Error("A loft needs at least two stations");
		const profile = options.profile;
		const bands = profile.length - 1;
		const materials = typeof options.material === "number" ? null : options.material;
		if (materials && materials.length !== bands) throw new Error(`A loft with ${bands} bands needs ${bands} materials`);
		const outlineEdge = options.outlineEdge ?? 1;
		const flip = options.mirror === true ? -1 : 1;
		const from = builder.vertices.length;
		const rings = stations.map((station, index) => {
			const [ax, ay] = options.across ?? stationAcross(stations, index);
			const base = station.base ?? 0;
			return profile.map(([u, v]) => [
				station.x + ax * station.halfWidth * u,
				(station.y + ay * station.halfWidth * u) * flip,
				base + station.height * v,
				outlineEdge * (1 - v)
			]);
		});
		for (let i = 0; i + 1 < rings.length; i++) {
			const near = rings[i];
			const far = rings[i + 1];
			for (let k = 0; k < bands; k++) addFace(builder, [
				near[k],
				near[k + 1],
				far[k + 1],
				far[k]
			], materials ? materials[k] : options.material, options.fraction);
		}
		if (options.smooth === true) smoothNormals(builder, from);
	}
	// ../basewt/shared/shipKits.ts
	var SHIP_KIT_IDS = ["scout", "hauler"];
	var DEFAULT_SHIP_KIT_ID = "scout";
	2 * GAME.FPS, 20 * GAME.FPS;
	SHIP.MAX_HEALTH, SHIP.SIZE;
	function isShipKitId(value) {
		return typeof value === "string" && SHIP_KIT_IDS.includes(value);
	}
	function parseShipKitId(value) {
		return isShipKitId(value) ? value : DEFAULT_SHIP_KIT_ID;
	}
	// ../basewt/src/entities/ship/hullOutlines.ts
	function path(closed, coords) {
		const points = [];
		for (let i = 0; i < coords.length; i += 2) {
			const f = coords[i];
			const p = coords[i + 1];
			if (f === void 0 || p === void 0) throw new Error("hull path requires f,p pairs");
			points.push({
				f,
				p
			});
		}
		if (points.length < 2) throw new Error("hull path needs at least two points");
		return {
			closed,
			points
		};
	}
	function oval(cf, cp, rf, rp, steps = 10) {
		const coords = [];
		for (let i = 0; i < steps; i++) {
			const angle = i / steps * Math.PI * 2 - Math.PI / 2;
			coords.push(cf + Math.cos(angle) * rf, cp + Math.sin(angle) * rp);
		}
		return path(true, coords);
	}
	function flipP(line) {
		return {
			closed: line.closed,
			points: line.points.map((point) => ({
				f: point.f,
				p: -point.p
			}))
		};
	}
	function kitOutline(kitId, topology, hull, extras, nozzles) {
		const thruster = nozzles[0];
		if (!thruster) throw new Error(`${kitId} needs a thruster nozzle`);
		return {
			kitId,
			topology,
			hull,
			extras,
			thruster,
			nozzles
		};
	}
	/** Twin forward towers, cargo yoke, and two engine bells. Traced from the hangar sheet. */
	var HAULER_LEFT_TOWER_SLOT = path(true, [
		.74,
		-.6,
		.74,
		-.5,
		.28,
		-.5,
		.28,
		-.6
	]);
	var HAULER_LEFT_ENGINE_INNER = oval(-.78, -.83, .1, .13, 8);
	var HAULER_LEFT_SHOULDER = path(true, [
		-.24,
		-.92,
		-.14,
		-.92,
		-.14,
		-.8,
		-.24,
		-.8
	]);
	var HAULER_CARGO_YOKE = kitOutline("hauler", "cargo-yoke", path(true, [
		.898,
		-.711,
		.898,
		-.54,
		.803,
		-.452,
		.063,
		-.452,
		-.06,
		-.332,
		-.06,
		-.227,
		.077,
		-.114,
		.077,
		.114,
		-.06,
		.223,
		-.06,
		.329,
		.063,
		.452,
		.803,
		.452,
		.898,
		.54,
		.888,
		.721,
		.643,
		.915,
		.107,
		.885,
		.08,
		.936,
		-.009,
		.936,
		-.216,
		1.12,
		-.547,
		1.12,
		-.636,
		1.011,
		-.847,
		1.007,
		-.898,
		.881,
		-.868,
		.697,
		-.813,
		.653,
		-.632,
		.66,
		-.632,
		.588,
		-.704,
		.547,
		-.704,
		.394,
		-.786,
		.319,
		-.786,
		-.319,
		-.704,
		-.397,
		-.704,
		-.547,
		-.632,
		-.588,
		-.632,
		-.663,
		-.81,
		-.653,
		-.868,
		-.697,
		-.898,
		-.881,
		-.847,
		-1.007,
		-.803,
		-1.028,
		-.636,
		-1.014,
		-.547,
		-1.12,
		-.216,
		-1.12,
		-.009,
		-.936,
		.08,
		-.936,
		.101,
		-.885,
		.643,
		-.915
	]), [
		path(true, [
			-.18,
			-.34,
			-.14,
			-.4,
			-.14,
			.4,
			-.18,
			.34,
			-.6,
			.34,
			-.66,
			.24,
			-.66,
			-.24,
			-.6,
			-.34
		]),
		path(true, [
			-.24,
			-.26,
			-.22,
			-.32,
			-.22,
			.32,
			-.24,
			.26,
			-.54,
			.26,
			-.58,
			.18,
			-.58,
			-.18,
			-.54,
			-.26
		]),
		HAULER_LEFT_TOWER_SLOT,
		flipP(HAULER_LEFT_TOWER_SLOT),
		HAULER_LEFT_ENGINE_INNER,
		flipP(HAULER_LEFT_ENGINE_INNER),
		HAULER_LEFT_SHOULDER,
		flipP(HAULER_LEFT_SHOULDER)
	], [{
		f: -.86,
		p: -.83
	}, {
		f: -.86,
		p: .83
	}]);
	path(true, [
		.02,
		-.3,
		.34,
		-.3,
		.34,
		.3,
		.02,
		.3
	]), path(false, [
		.11,
		-.3,
		.11,
		.3
	]), path(false, [
		.25,
		-.3,
		.25,
		.3
	]), path(false, [
		.06,
		-.23,
		.29,
		-.23
	]), path(false, [
		.06,
		.23,
		.29,
		.23
	]), path(true, [
		.34,
		-.17,
		.48,
		-.17,
		.78,
		-.3,
		.86,
		-.18,
		.86,
		.18,
		.78,
		.3,
		.48,
		.17,
		.34,
		.17
	]), path(false, [
		.52,
		-.17,
		.52,
		.17
	]), path(false, [
		.68,
		-.24,
		.68,
		.24
	]), path(true, [
		.02,
		-.33,
		.34,
		-.33,
		.34,
		.33,
		.02,
		.33
	]), path(true, [
		.08,
		-.25,
		.29,
		-.25,
		.29,
		.25,
		.08,
		.25
	]), oval(.2, 0, .13, .22, 12), path(false, [
		.07,
		-.27,
		.07,
		.27
	]), path(false, [
		.3,
		-.27,
		.3,
		.27
	]), path(false, [
		.1,
		-.18,
		.27,
		-.18
	]), path(false, [
		.1,
		0,
		.27,
		0
	]), path(false, [
		.1,
		.18,
		.27,
		.18
	]), path(false, [
		.34,
		0,
		.5,
		0,
		.6,
		.04
	]), path(false, [
		.6,
		.04,
		.7,
		.16,
		.82,
		.18,
		.9,
		.1
	]), path(false, [
		.6,
		.04,
		.7,
		-.08,
		.82,
		-.18,
		.9,
		-.1
	]), path(false, [
		.9,
		.1,
		.87,
		.02,
		.9,
		-.1
	]), path(true, [
		.02,
		-.31,
		.34,
		-.31,
		.4,
		-.22,
		.4,
		.22,
		.34,
		.31,
		.02,
		.31
	]), path(false, [
		.1,
		-.31,
		.1,
		.31
	]), path(false, [
		.27,
		-.31,
		.27,
		.31
	]), path(false, [
		.08,
		-.22,
		.31,
		-.22
	]), path(false, [
		.08,
		.22,
		.31,
		.22
	]), path(true, [
		.4,
		-.2,
		.55,
		-.16,
		.86,
		-.08,
		.94,
		0,
		.86,
		.08,
		.55,
		.16,
		.4,
		.2
	]), path(false, [
		.46,
		-.2,
		.59,
		.16,
		.7,
		-.16,
		.81,
		.12,
		.9,
		-.06
	]), path(false, [
		.46,
		.2,
		.59,
		-.16,
		.7,
		.16,
		.81,
		-.12,
		.9,
		.06
	]), path(false, [
		.88,
		-.07,
		.98,
		0,
		.88,
		.07
	]);
	/**
	* Half of a symmetric plan outline, nose to tail along the +p side; `mirrored` closes it
	* through the -p side, so the two halves can never disagree.
	*/
	function mirrored(half) {
		const coords = [...half];
		for (let i = half.length - 2; i >= 0; i -= 2) {
			const f = half[i];
			const p = half[i + 1];
			if (p !== 0) coords.push(f, -p);
		}
		return path(true, coords);
	}
	var SCOUT_LEFT_WING_PANEL = path(false, [
		.08,
		.2,
		-.3,
		.6,
		-.56,
		.6
	]);
	var SCOUT_LEFT_NACELLE = path(true, [
		.11,
		.38,
		-.1,
		.49,
		-.88,
		.49,
		-.88,
		.27,
		-.1,
		.27
	]);
	var V2_HULL_OUTLINES = {
		scout: kitOutline("scout", "delta-wing", mirrored([
			1,
			0,
			.86,
			.045,
			.8,
			.065,
			.76,
			.15,
			.71,
			.18,
			.66,
			.16,
			.62,
			.11,
			.35,
			.155,
			.18,
			.175,
			-.09,
			.43,
			-.3,
			.675,
			-.36,
			.765,
			-.62,
			.765,
			-.66,
			.72,
			-.6,
			.68,
			-.6,
			.49,
			-.88,
			.49,
			-.88,
			.27,
			-.72,
			.24,
			-.88,
			.15,
			-.88,
			0
		]), [
			oval(.3, 0, .22, .075, 10),
			path(false, [
				.66,
				-.16,
				.76,
				-.08,
				.78,
				0,
				.76,
				.08,
				.66,
				.16
			]),
			SCOUT_LEFT_WING_PANEL,
			flipP(SCOUT_LEFT_WING_PANEL),
			SCOUT_LEFT_NACELLE,
			flipP(SCOUT_LEFT_NACELLE),
			oval(-.8, 0, .05, .09, 8)
		], [
			{
				f: -.86,
				p: 0
			},
			{
				f: -.86,
				p: .38
			},
			{
				f: -.86,
				p: -.38
			}
		]),
		hauler: HAULER_CARGO_YOKE
	};
	function getKitHullOutline(kitId) {
		return V2_HULL_OUTLINES[parseShipKitId(kitId)];
	}
	// ../basewt/src/rendering/scene/shipMounts.ts
	var STOCK$1 = {
		scout: {
			bells: twin(.38, -.86, -.86),
			gun: {
				f: .37,
				p: .265
			}
		},
		hauler: {
			bells: twin(.83, -.86),
			gun: {
				f: .88,
				p: .775
			}
		}
	};
	/** The mounts a module moves. */
	var MOVED = {
		scout: {
			"engine-torch": { bells: twin(.365, -.84, -.94) },
			"laser-lance": { gun: {
				f: .78,
				p: .262
			} },
			"laser-stitcher": { gun: {
				f: .45,
				p: .27
			} }
		},
		hauler: {
			"engine-torch": { bells: twin(.785, -.85) },
			"laser-lance": { gun: {
				f: .94,
				p: .875
			} },
			"laser-stitcher": { gun: {
				f: .94,
				p: .79
			} }
		}
	};
	/** A bell on each side at `p`, after the one on the spine when the kit has it. */
	function twin(p, f, spine) {
		const pair = [{
			f,
			p
		}, {
			f,
			p: -p
		}];
		return spine === void 0 ? pair : [{
			f: spine,
			p: 0
		}, ...pair];
	}
	function shipBells(kitId, loadout) {
		return MOVED[kitId][loadout.engine]?.bells ?? STOCK$1[kitId].bells;
	}
	/** The port muzzle: where its barrel ends. */
	function shipGun(kitId, loadout) {
		return MOVED[kitId][loadout.laser]?.gun ?? STOCK$1[kitId].gun;
	}
	// ../basewt/src/rendering/scene/shipModels.ts
	var { paint, panel, glass, emissive, metal, trim, beacon, cargo, accent, ceramic, ember } = MESH_MATERIAL;
	var FORWARD = [1, 0];
	var ACROSS = [0, 1];
	function station(x, y, halfWidth, height, base = 0) {
		return {
			x,
			y,
			halfWidth,
			height,
			base
		};
	}
	/** Add a part and its mirror image across the long axis. */
	function pair(builder, stations, options) {
		addLoft(builder, stations, options);
		addLoft(builder, stations, {
			...options,
			mirror: true
		});
	}
	/** A bevelled plate along the hull; `both` adds its mirror image. */
	function plate(builder, spec, both = false) {
		const [aft, fore] = spec.x;
		const [aftHalf, foreHalf] = typeof spec.halfWidth === "number" ? [spec.halfWidth, spec.halfWidth] : spec.halfWidth;
		const bevel = spec.bevel ?? .02;
		const stations = [
			station(aft, spec.y, aftHalf, 0, spec.base),
			station(aft + bevel, spec.y, aftHalf, spec.height, spec.base),
			station(fore - bevel, spec.y, foreHalf, spec.height, spec.base),
			station(fore, spec.y, foreHalf, 0, spec.base)
		];
		const options = {
			profile: LOFT_PROFILE.plate,
			across: ACROSS,
			material: spec.material,
			outlineEdge: .3
		};
		if (both) pair(builder, stations, options);
		else addLoft(builder, stations, options);
	}
	/** A round part along the hull, smoothly shaded. */
	function tube(builder, stations, material, both) {
		const options = {
			profile: LOFT_PROFILE.tube,
			across: ACROSS,
			material,
			smooth: true
		};
		if (both) pair(builder, stations, options);
		else addLoft(builder, stations, options);
	}
	/** A raised band round a tube at `x`: a machined collar with a bevel fore and aft. */
	function collar(builder, x, y, width, halfWidth, height, base, material, both) {
		const inner = halfWidth * .9;
		tube(builder, [
			station(x - width / 2, y, inner, height * .92, base),
			station(x - width / 4, y, halfWidth, height, base),
			station(x + width / 4, y, halfWidth, height, base),
			station(x + width / 2, y, inner, height * .92, base)
		], material, both);
	}
	/**
	* An engine bell, seen from above: a dark flared nozzle behind a steel throat
	* collar, its mouth cut back on top so the hot lining and the core show.
	*/
	function bell(builder, spec, both) {
		const { x, length, y, throat, mouth, base, height } = spec;
		collar(builder, x + length, y, .055, throat * 1.16, height * 1.06, base, metal, both);
		tube(builder, [
			station(x + length, y, throat, height * .92, base),
			station(x + length * .55, y, (throat + mouth) / 2, height * .96, base),
			station(x + length * .36, y, mouth * .97, height, base)
		], panel, both);
		tube(builder, [station(x + length * .36, y, mouth * .86, height * .72, base), station(x + length * .08, y, mouth * .9, height * .6, base)], ember, both);
		for (const side of [-1, 1]) plate(builder, {
			x: [x, x + length * .42],
			y: y + side * mouth * .93,
			halfWidth: mouth * .1,
			base,
			height: height * .82,
			bevel: length * .08,
			material: metal
		}, both);
		for (const sign of both ? [1, -1] : [1]) addDome(builder, x + length * .2, y * sign, length * .17, mouth * .56, base + height * .6, height * .12, emissive, 10, true);
	}
	/**
	* The cargo bay: a grid of crate cells, `columns` along the hull and `rows`
	* across it. Each cell's tone fraction is its place in the fill order, aft
	* column first, so the hold lights from the stern as it fills (`fillCargoCell`).
	*/
	function cargoBay(builder, bay) {
		const cells = bay.columns * bay.rows;
		const length = (bay.fore - bay.aft) / bay.columns;
		const width = 2 * bay.halfWidth / bay.rows;
		for (let column = 0; column < bay.columns; column++) {
			const from = bay.aft + column * length + bay.gap / 2;
			const to = from + length - bay.gap;
			for (let row = 0; row < bay.rows; row++) {
				const y = -bay.halfWidth + (row + .5) * width;
				const half = width / 2 - bay.gap / 2;
				addLoft(builder, [
					station(from, y, half, 0, bay.base),
					station(from + .012, y, half, bay.height, bay.base),
					station(to - .012, y, half, bay.height, bay.base),
					station(to, y, half, 0, bay.base)
				], {
					profile: LOFT_PROFILE.plate,
					across: ACROSS,
					material: cargo,
					outlineEdge: .2,
					fraction: (column * bay.rows + row) / cells
				});
			}
		}
	}
	/** A wing section, rear to front: a bevelled trailing edge, a gently cambered top and a rounded leading edge. */
	var WING_PROFILE = [
		[-1, 0],
		[-.93, .7],
		[-.2, 1],
		[.78, .84],
		[1, 0]
	];
	/** The survey frame: a dark structural layer, a painted root and enamel panels in the pilot's color. */
	function surveyWings(builder) {
		pair(builder, [
			station(-.2, .1, .44, .075),
			station(-.34, .42, .29, .065),
			station(-.47, .69, .15, .05),
			station(-.49, .765, .1, .04)
		], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: [
				panel,
				panel,
				metal,
				trim
			]
		});
		pair(builder, [
			station(-.2, .14, .375, .055, .065),
			station(-.25, .28, .305, .052, .062),
			station(-.26, .3, .295, .052, .061)
		], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: paint,
			outlineEdge: .3
		});
		pair(builder, [
			station(-.285, .345, .275, .05, .06),
			station(-.445, .65, .13, .045, .05),
			station(-.46, .685, .11, .02, .048)
		], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: accent,
			outlineEdge: .3
		});
		tube(builder, [
			station(-.67, .735, .012, .03, .02),
			station(-.63, .735, .04, .085, .015),
			station(-.36, .735, .04, .085, .015),
			station(-.27, .735, .012, .03, .03)
		], metal, true);
		for (const side of [1, -1]) addDome(builder, -.33, .735 * side, .032, .03, .075, .035, beacon, 8, true);
	}
	/**
	* Bastion plating: square-cut slab wings that run well forward of the nacelles, a rank of
	* bolted armour tiles outboard and a ceramic-capped blast plate along each tip.
	*/
	function bastionWings(builder) {
		pair(builder, [
			station(-.1, .1, .5, .1),
			station(-.14, .42, .45, .09),
			station(-.19, .69, .4, .08)
		], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: [
				panel,
				panel,
				metal,
				metal
			]
		});
		pair(builder, [station(-.11, .14, .43, .05, .085), station(-.18, .68, .34, .045, .072)], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: paint,
			outlineEdge: .3
		});
		for (const [aft, fore, skin] of [
			[
				-.52,
				-.31,
				paint
			],
			[
				-.28,
				-.05,
				accent
			],
			[
				-.02,
				.17,
				paint
			]
		]) {
			plate(builder, {
				x: [aft, fore],
				y: .6,
				halfWidth: .085,
				base: .105,
				height: .035,
				material: metal
			}, true);
			plate(builder, {
				x: [aft + .022, fore - .022],
				y: .6,
				halfWidth: .066,
				base: .138,
				height: .024,
				material: skin
			}, true);
		}
		plate(builder, {
			x: [-.6, .2],
			y: .735,
			halfWidth: .042,
			base: .01,
			height: .17,
			bevel: .05,
			material: metal
		}, true);
		plate(builder, {
			x: [-.5, .1],
			y: .735,
			halfWidth: .02,
			base: .178,
			height: .016,
			material: ceramic
		}, true);
		plate(builder, {
			x: [.17, .27],
			y: .4,
			halfWidth: .13,
			base: .1,
			height: .05,
			material: metal
		}, true);
		for (const side of [1, -1]) addDome(builder, .14, .735 * side, .03, .028, .16, .04, beacon, 8, true);
	}
	/**
	* Gossamer frame: a slim glider blade raked out to the tip, braced by an open strut and ribs,
	* so the floor shows through between them.
	*/
	function gossamerWings(builder) {
		pair(builder, [
			station(-.3, .1, .17, .065),
			station(-.42, .46, .105, .05),
			station(-.585, .77, .035, .035)
		], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: [
				panel,
				panel,
				ceramic,
				trim
			]
		});
		pair(builder, [station(-.31, .13, .11, .03, .058), station(-.44, .51, .06, .028, .045)], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: paint,
			outlineEdge: .3
		});
		pair(builder, [station(-.455, .54, .055, .028, .043), station(-.565, .735, .026, .024, .034)], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: accent,
			outlineEdge: .3
		});
		const strut = {
			profile: LOFT_PROFILE.tube,
			across: FORWARD,
			material: metal,
			smooth: true
		};
		pair(builder, [station(.2, .18, .02, .04, .05), station(-.42, .63, .016, .03, .035)], strut);
		for (const [fore, aft, y] of [[
			.06,
			-.2,
			.245
		], [
			-.27,
			-.36,
			.53
		]]) plate(builder, {
			x: [aft, fore],
			y,
			halfWidth: .012,
			base: .05,
			height: .025,
			material: metal
		}, true);
		for (const side of [1, -1]) addDome(builder, -.585, .765 * side, .032, .022, .035, .03, beacon, 8, true);
	}
	/** The Scout's hull mount: each frame has its own planform, so it reads from above. */
	function scoutWings(builder, loadout) {
		if (loadout.hull === "frame-bastion") bastionWings(builder);
		else if (loadout.hull === "frame-gossamer") gossamerWings(builder);
		else surveyWings(builder);
	}
	/** The Scout under its modules: wing-root fairings, the capsule, its canopy and the cargo bay. */
	function scoutCore(builder) {
		pair(builder, [
			station(-.66, .2, .05, .12, .05),
			station(-.5, .215, .075, .17, .05),
			station(.02, .21, .075, .17, .05),
			station(.3, .17, .045, .1, .05),
			station(.42, .14, .012, .04, .05)
		], {
			profile: LOFT_PROFILE.armor,
			across: ACROSS,
			material: [
				panel,
				panel,
				accent,
				accent,
				panel,
				panel
			]
		});
		const flank = [
			panel,
			paint,
			paint,
			paint,
			paint,
			panel
		];
		tube(builder, [
			station(-.74, 0, .135, .2, .04),
			station(-.64, 0, .175, .26, .04),
			station(-.44, 0, .195, .29, .04),
			station(-.05, 0, .2, .3, .04),
			station(.24, 0, .19, .285, .04),
			station(.48, 0, .16, .245, .04),
			station(.66, 0, .125, .195, .04)
		], flank, false);
		tube(builder, [
			station(.66, 0, .118, .185, .04),
			station(.82, 0, .08, .13, .04),
			station(.93, 0, .042, .075, .04),
			station(.985, 0, .016, .035, .04),
			station(1, 0, .002, .01, .045)
		], ceramic, false);
		collar(builder, -.62, 0, .06, .19, .285, .035, metal, false);
		collar(builder, .1, 0, .045, .21, .31, .035, metal, false);
		plate(builder, {
			x: [.1, .66],
			y: 0,
			halfWidth: [.155, .09],
			base: .22,
			height: .075,
			bevel: .05,
			material: panel
		});
		addLoft(builder, [
			station(.12, 0, .03, .02, .29),
			station(.17, 0, .105, .075, .285),
			station(.28, 0, .135, .1, .28),
			station(.42, 0, .122, .09, .27),
			station(.55, 0, .08, .06, .255),
			station(.63, 0, .02, .02, .25)
		], {
			profile: LOFT_PROFILE.tube,
			material: glass,
			outlineEdge: .3,
			smooth: true
		});
		collar(builder, .23, 0, .026, .132, .102, .28, metal, false);
		plate(builder, {
			x: [-.5, .04],
			y: 0,
			halfWidth: .1,
			base: .29,
			height: .045,
			material: panel
		});
		cargoBay(builder, {
			aft: -.47,
			fore: .01,
			halfWidth: .083,
			columns: 2,
			rows: 2,
			base: .333,
			height: .022,
			gap: .022
		});
	}
	var KESTREL = {
		main: {
			length: .2,
			throat: .115,
			mouth: .15,
			height: .24
		},
		side: {
			length: .17,
			throat: .082,
			mouth: .108,
			height: .19
		},
		girth: 1,
		aft: -.72,
		fore: -.1
	};
	/** Broad, long bells behind swollen nacelles. */
	var TORCH = {
		main: {
			length: .28,
			throat: .15,
			mouth: .2,
			height: .29
		},
		side: {
			length: .2,
			throat: .105,
			mouth: .135,
			height: .23
		},
		girth: 1.24,
		aft: -.7,
		fore: -.06
	};
	/** Slim pods with small bells. */
	var VANE = {
		main: {
			length: .16,
			throat: .09,
			mouth: .115,
			height: .2
		},
		side: {
			length: .13,
			throat: .062,
			mouth: .08,
			height: .15
		},
		girth: .76,
		aft: -.7,
		fore: -.22
	};
	/** The main bell on the spine and a nacelle on each wing. */
	function scoutEngine(builder, loadout) {
		const torch = loadout.engine === "engine-torch";
		const vane = loadout.engine === "engine-vane";
		const { main, side, girth, aft, fore } = torch ? TORCH : vane ? VANE : KESTREL;
		const [spine, flank] = shipBells("scout", loadout);
		const y = flank.p;
		if (torch) collar(builder, -.715, 0, .09, .205, .31, .02, ceramic, false);
		bell(builder, {
			x: spine.f - .03,
			y: 0,
			base: .02,
			...main
		}, false);
		addDome(builder, -.56, 0, .026, .026, .325, .03, beacon, 8, true);
		if (vane) plate(builder, {
			x: [-.965, -.79],
			y: .16,
			halfWidth: .02,
			base: .04,
			height: .2,
			material: ceramic
		}, true);
		plate(builder, {
			x: [-.56, -.12],
			y: .29,
			halfWidth: .05,
			base: .1,
			height: .07,
			material: panel
		}, true);
		if (vane) for (const [root, tipX, tipY, tip] of [[
			y + .05,
			-.73,
			.6,
			.05
		], [
			y - .05,
			-.8,
			.19,
			.055
		]]) pair(builder, [station(-.6, root, .11, .06, .1), station(tipX, tipY, tip, .04, .11)], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: [
				metal,
				accent,
				metal,
				trim
			]
		});
		tube(builder, [
			[
				aft,
				.1,
				.2
			],
			[
				aft + .1,
				.115,
				.225
			],
			[
				-.3,
				.118,
				.23
			],
			[
				fore,
				.105,
				.21
			]
		].map(([x, halfWidth, height]) => station(x, y, halfWidth * girth, height * girth, .045)), [
			panel,
			metal,
			metal,
			metal,
			metal,
			panel
		], true);
		collar(builder, fore, y, .05, .116 * girth, .225 * girth, .04, metal, true);
		tube(builder, [
			station(fore + .01, y, .085 * girth, .18 * girth, .05),
			station(fore + .12, y, .058 * girth, .13 * girth, .055),
			station(fore + .2, y, .02 * girth, .05, .075),
			station(fore + .215, y, .004, .02, .09)
		], panel, true);
		if (torch) {
			for (const x of [
				-.56,
				-.46,
				-.36
			]) collar(builder, x, y, .05, .128 * girth, .245 * girth, .04, ember, true);
			collar(builder, -.2, y, .08, .124 * girth, .24 * girth, .042, accent, true);
		} else collar(builder, vane ? -.42 : -.34, y, .1, .124 * girth, .24 * girth, .042, paint, true);
		bell(builder, {
			x: flank.f - .02,
			y,
			base: .03,
			...side
		}, true);
	}
	/** Barrels in the wing roots, ahead of the leading edge. */
	function scoutLaser(builder, loadout) {
		const muzzle = shipGun("scout", loadout);
		const y = muzzle.p;
		if (loadout.laser === "laser-lance") {
			tube(builder, [
				station(-.04, y, .05, .1, .08),
				station(.14, y, .05, .1, .08),
				station(.17, y, .026, .06, .095),
				station(muzzle.f - .02, y, .022, .05, .095)
			], metal, true);
			for (const x of [
				.24,
				.35,
				.46,
				.57
			]) collar(builder, x, y, .055, .044, .09, .08, ceramic, true);
			collar(builder, muzzle.f - .045, y, .06, .038, .08, .085, trim, true);
			return;
		}
		if (loadout.laser === "laser-stitcher") {
			for (const side of [1, -1]) {
				addDome(builder, .07, y * side, .1, .095, .1, .1, metal, 12, true);
				addDome(builder, .07, y * side, .055, .052, .165, .05, accent, 10, true);
			}
			for (const offset of [
				-.052,
				0,
				.052
			]) {
				tube(builder, [station(.13, y + offset, .019, .05, .09), station(muzzle.f - .01, y + offset, .017, .045, .09)], metal, true);
				collar(builder, muzzle.f - .03, y + offset, .04, .023, .06, .085, trim, true);
			}
			plate(builder, {
				x: [.26, .31],
				y,
				halfWidth: .082,
				base: .08,
				height: .07,
				material: panel
			}, true);
			return;
		}
		tube(builder, [
			station(0, y, .034, .075, .08),
			station(.14, y, .034, .075, .08),
			station(.15, y, .02, .05, .09),
			station(muzzle.f - .01, y, .018, .045, .09)
		], metal, true);
		collar(builder, muzzle.f - .015, y, .045, .028, .06, .085, panel, true);
	}
	/** The forward sensors, round the nose. */
	function scoutScanner(builder, loadout) {
		if (loadout.scanner === "scan-quick") {
			pair(builder, [station(.6, .06, .02, .05, .06), station(.6, .2, .018, .045, .06)], {
				profile: LOFT_PROFILE.tube,
				across: FORWARD,
				material: metal,
				smooth: true
			});
			for (const [x, y] of [[.86, .29], [.7, .36]]) {
				pair(builder, [station(.62, .2, .012, .03, .07), station(x, y, .008, .02, .09)], {
					profile: LOFT_PROFILE.box,
					material: metal,
					outlineEdge: .1
				});
				for (const side of [1, -1]) addDome(builder, x, y * side, .02, .02, .09, .03, beacon, 6, true);
			}
			for (const side of [1, -1]) {
				addDome(builder, .6, .225 * side, .085, .085, .07, .055, metal, 14, true);
				addDome(builder, .6, .225 * side, .058, .058, .108, .02, glass, 12, true);
				addDome(builder, .6, .225 * side, .022, .022, .12, .03, trim, 8, true);
			}
			return;
		}
		if (loadout.scanner === "scan-deep") {
			addLoft(builder, [
				station(.42, -.42, .016, .03, .07),
				station(.53, -.36, .055, .075, .065),
				station(.66, -.21, .075, .1, .06),
				station(.71, 0, .08, .1, .06),
				station(.66, .21, .075, .1, .06),
				station(.53, .36, .055, .075, .065),
				station(.42, .42, .016, .03, .07)
			], {
				profile: WING_PROFILE,
				across: FORWARD,
				material: [
					panel,
					glass,
					metal,
					trim
				]
			});
			pair(builder, [station(.5, .33, .014, .03, .06), station(.3, .17, .014, .03, .06)], {
				profile: LOFT_PROFILE.box,
				material: metal,
				outlineEdge: .1
			});
			for (const side of [1, -1]) addDome(builder, .43, .415 * side, .034, .034, .07, .05, beacon, 8, true);
			return;
		}
		addLoft(builder, [
			station(.6, -.215, .012, .02, .07),
			station(.655, -.185, .045, .06, .07),
			station(.71, -.11, .055, .08, .07),
			station(.73, 0, .055, .08, .07),
			station(.71, .11, .055, .08, .07),
			station(.655, .185, .045, .06, .07),
			station(.6, .215, .012, .02, .07)
		], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: [
				panel,
				metal,
				metal,
				trim
			]
		});
	}
	/** Lowest parts first: the Canvas 2D twin paints facets in build order. */
	function scout(builder, loadout) {
		scoutScanner(builder, loadout);
		scoutWings(builder, loadout);
		scoutCore(builder);
		scoutEngine(builder, loadout);
		scoutLaser(builder, loadout);
	}
	/** The Hauler's central bay hardware, between the towers. */
	function haulerUtility(builder, utility) {
		if (utility === "boost_coupling") {
			plate(builder, {
				x: [.04, .34],
				y: 0,
				halfWidth: .31,
				base: .03,
				height: .13,
				material: metal
			});
			addLoft(builder, [station(.08, 0, .27, .12, .13), station(.3, 0, .27, .12, .13)], {
				profile: LOFT_PROFILE.box,
				across: ACROSS,
				material: [
					panel,
					paint,
					ceramic,
					paint,
					panel
				]
			});
			tube(builder, [
				station(.34, 0, .17, .15, .04),
				station(.5, 0, .18, .16, .04),
				station(.74, 0, .28, .17, .03)
			], panel, false);
			collar(builder, .37, 0, .06, .19, .18, .04, metal, false);
			collar(builder, .75, 0, .06, .29, .18, .03, metal, false);
			tube(builder, [station(.77, 0, .25, .12, .03), station(.86, 0, .2, .08, .03)], ember, false);
			return;
		}
		if (utility === "tow_cable") {
			plate(builder, {
				x: [.04, .38],
				y: 0,
				halfWidth: .33,
				base: .03,
				height: .11,
				material: panel
			});
			for (const y of [-.28, .28]) plate(builder, {
				x: [.05, .37],
				y,
				halfWidth: .045,
				base: .1,
				height: .14,
				material: panel
			});
			addLoft(builder, [station(.21, -.24, .12, .17, .11), station(.21, .24, .12, .17, .11)], {
				profile: LOFT_PROFILE.tube,
				across: FORWARD,
				material: panel,
				smooth: true
			});
			tube(builder, [station(.36, 0, .045, .09, .07), station(.64, 0, .038, .08, .07)], metal, false);
			pair(builder, [
				station(.6, .02, .045, .1, .05),
				station(.7, .14, .045, .1, .04),
				station(.82, .175, .038, .08, .04),
				station(.91, .1, .016, .05, .04)
			], {
				profile: LOFT_PROFILE.armor,
				material: [
					panel,
					metal,
					metal,
					ceramic,
					metal,
					panel
				]
			});
			addDome(builder, .62, 0, .055, .055, .14, .03, trim, 8, true);
			return;
		}
		plate(builder, {
			x: [.04, .38],
			y: 0,
			halfWidth: .31,
			base: .03,
			height: .17,
			material: metal
		});
		plate(builder, {
			x: [.09, .32],
			y: 0,
			halfWidth: .22,
			base: .2,
			height: .03,
			material: panel
		});
		for (const [x, halfWidth] of [
			[.38, .2],
			[.52, .165],
			[.66, .125],
			[.8, .085]
		]) {
			tube(builder, [
				station(x, 0, halfWidth, halfWidth * .9, .04),
				station(x + .1, 0, halfWidth * .86, halfWidth * .8, .04),
				station(x + .14, 0, halfWidth * .55, halfWidth * .5, .04)
			], metal, false);
			collar(builder, x + .02, 0, .03, halfWidth * 1.1, halfWidth, .04, trim, false);
		}
	}
	/**
	* The barge and its towers. A dark chassis plate runs under the whole yoke, and
	* open trusses join each tower to the barge over it, so the hull reads as one
	* machine with depth between its parts.
	*/
	function haulerCore(builder) {
		plate(builder, {
			x: [-.66, .06],
			y: 0,
			halfWidth: .72,
			base: 0,
			height: .05,
			bevel: .04,
			material: panel
		});
		for (const x of [-.52, -.1]) {
			pair(builder, [station(x, .33, .032, .07, .07), station(x, .52, .032, .07, .07)], {
				profile: LOFT_PROFILE.tube,
				across: FORWARD,
				material: metal,
				smooth: true
			});
			for (const y of [.385, .475]) plate(builder, {
				x: [x - .05, x + .05],
				y,
				halfWidth: .022,
				base: .06,
				height: .1,
				material: metal
			}, true);
		}
		pair(builder, [station(-.46, .4, .018, .04, .06), station(-.16, .47, .018, .04, .06)], {
			profile: LOFT_PROFILE.plate,
			material: metal,
			outlineEdge: .2
		});
		addLoft(builder, [
			station(-.79, 0, .27, .06, .02),
			station(-.75, 0, .31, .2, .02),
			station(-.6, 0, .36, .25, .02),
			station(-.14, 0, .36, .25, .02),
			station(-.06, 0, .3, .22, .02)
		], {
			profile: LOFT_PROFILE.armor,
			across: ACROSS,
			material: [
				panel,
				panel,
				metal,
				metal,
				panel,
				panel
			]
		});
		addLoft(builder, [
			station(-.16, 0, .24, .02, .24),
			station(-.13, 0, .26, .13, .2),
			station(0, 0, .24, .13, .17),
			station(.077, 0, .17, .05, .08)
		], {
			profile: LOFT_PROFILE.box,
			across: ACROSS,
			material: [
				panel,
				paint,
				paint,
				paint,
				panel
			]
		});
		addLoft(builder, [
			station(-.115, 0, .19, .02, .33),
			station(-.085, 0, .215, .05, .32),
			station(.02, 0, .2, .045, .28),
			station(.065, 0, .165, .02, .21)
		], {
			profile: LOFT_PROFILE.box,
			across: ACROSS,
			material: glass,
			outlineEdge: .2,
			smooth: true
		});
		plate(builder, {
			x: [-.66, -.18],
			y: 0,
			halfWidth: .28,
			base: .25,
			height: .03,
			material: panel
		});
		plate(builder, {
			x: [-.68, -.17],
			y: .29,
			halfWidth: .022,
			base: .24,
			height: .07,
			material: metal
		}, true);
		cargoBay(builder, {
			aft: -.645,
			fore: -.195,
			halfWidth: .255,
			columns: 4,
			rows: 3,
			base: .278,
			height: .032,
			gap: .022
		});
		pair(builder, [
			station(-.44, .69, .18, .05, .02),
			station(-.38, .69, .235, .21, .02),
			station(.6, .685, .225, .23, .02),
			station(.72, .67, .2, .2, .02)
		], {
			profile: LOFT_PROFILE.armor,
			across: ACROSS,
			material: [
				panel,
				accent,
				accent,
				accent,
				accent,
				panel
			]
		});
		pair(builder, [
			station(.7, .665, .215, .215, .015),
			station(.8, .645, .19, .18, .015),
			station(.898, .625, .09, .09, .015)
		], {
			profile: LOFT_PROFILE.armor,
			across: ACROSS,
			material: [
				panel,
				metal,
				ceramic,
				ceramic,
				metal,
				panel
			]
		});
		plate(builder, {
			x: [.12, .56],
			y: .7,
			halfWidth: .13,
			base: .235,
			height: .035,
			material: accent
		}, true);
		plate(builder, {
			x: [-.34, .04],
			y: .685,
			halfWidth: .145,
			base: .225,
			height: .02,
			material: panel
		}, true);
		tube(builder, [
			station(-.3, .63, .012, .02, .24),
			station(-.27, .63, .052, .07, .235),
			station(-.02, .63, .052, .07, .235),
			station(.01, .63, .012, .02, .24)
		], metal, true);
		plate(builder, {
			x: [.16, .7],
			y: .52,
			halfWidth: .012,
			base: .2,
			height: .02,
			material: trim
		}, true);
		for (const side of [1, -1]) addDome(builder, .85, .62 * side, .028, .04, .09, .03, beacon, 8, true);
	}
	/**
	* A tall swept fin on each tower's outer shoulder. Everything else on the yoke stands about as
	* high as its neighbour, so rolling it moves nothing sideways; the fins are edge-on lines while
	* the hull is level and show their pale flanks, both leaning one way, the moment it banks.
	*/
	function haulerFins(builder) {
		pair(builder, [
			station(-.7, .85, .014, .28, .2),
			station(-.62, .85, .026, .31, .19),
			station(-.34, .85, .028, .31, .18),
			station(.06, .85, .026, .1, .17),
			station(.2, .85, .012, .03, .17)
		], {
			profile: LOFT_PROFILE.box,
			across: ACROSS,
			material: [
				paint,
				paint,
				trim,
				paint,
				paint
			]
		});
	}
	/** Sponsons: the yoke's shoulders outboard of each tower, the Hauler's hull mount. */
	function haulerSponsons(builder, loadout) {
		if (loadout.hull === "frame-bastion") {
			pair(builder, [station(-.6, .995, .14, .19, .01), station(.48, .99, .14, .19, .01)], {
				profile: LOFT_PROFILE.armor,
				across: ACROSS,
				material: [
					panel,
					metal,
					panel,
					panel,
					metal,
					panel
				]
			});
			for (const [aft, fore, skin] of [
				[
					-.57,
					-.24,
					paint
				],
				[
					-.21,
					.12,
					ceramic
				],
				[
					.15,
					.45,
					paint
				]
			]) {
				plate(builder, {
					x: [aft, fore],
					y: .99,
					halfWidth: .118,
					base: .175,
					height: .05,
					material: metal
				}, true);
				plate(builder, {
					x: [aft + .03, fore - .03],
					y: .99,
					halfWidth: .09,
					base: .222,
					height: .026,
					material: skin
				}, true);
			}
			for (const side of [1, -1]) addDome(builder, .42, 1.07 * side, .032, .032, .21, .04, beacon, 8, true);
			return;
		}
		if (loadout.hull === "frame-gossamer") {
			for (const y of [.945, 1.085]) tube(builder, [station(-.6, y, .018, .05, .07), station(.2, y - .02, .016, .045, .07)], metal, true);
			for (const [from, to] of [
				[-.59, -.42],
				[-.12, .04],
				[.04, .18]
			]) pair(builder, [station(from, .945, .013, .03, .08), station(to, 1.075, .013, .03, .08)], {
				profile: LOFT_PROFILE.box,
				material: metal,
				outlineEdge: .1
			});
			tube(builder, [
				station(-.4, 1.012, .02, .05, .07),
				station(-.35, 1.012, .052, .11, .045),
				station(-.2, 1.012, .052, .11, .045),
				station(-.15, 1.012, .02, .05, .07)
			], ceramic, true);
			collar(builder, -.275, 1.012, .04, .058, .12, .042, accent, true);
			for (const side of [1, -1]) addDome(builder, .2, 1.06 * side, .028, .028, .09, .035, beacon, 8, true);
			return;
		}
		pair(builder, [
			station(-.6, .98, .07, .03, .02),
			station(-.55, .99, .125, .16, .02),
			station(-.22, .99, .125, .16, .02),
			station(-.05, .93, .06, .08, .02),
			station(-.02, .92, .04, .02, .02)
		], {
			profile: LOFT_PROFILE.box,
			across: ACROSS,
			material: [
				panel,
				metal,
				metal,
				metal,
				panel
			]
		});
		plate(builder, {
			x: [-.5, -.28],
			y: .99,
			halfWidth: .07,
			base: .175,
			height: .018,
			material: paint
		}, true);
		for (const side of [1, -1]) addDome(builder, -.2, .99 * side, .032, .032, .165, .035, beacon, 8, true);
	}
	/** Outboard engines: a gunmetal drum in a collar of crew paint and a big recessed bell under each sponson. */
	function haulerEngine(builder, loadout) {
		const torch = loadout.engine === "engine-torch";
		const vane = loadout.engine === "engine-vane";
		const { f, p: y } = shipBells("hauler", loadout)[0];
		const girth = torch ? 1.22 : vane ? .7 : 1;
		const fore = torch ? .1 : 0;
		if (vane) for (const [root, tipX, tipY, tip] of [[
			y + .06,
			-.72,
			1.07,
			.06
		], [
			y - .06,
			-.86,
			.53,
			.07
		]]) pair(builder, [station(-.66, root, .13, .08, .07), station(tipX, tipY, tip, .05, .08)], {
			profile: WING_PROFILE,
			across: FORWARD,
			material: [
				metal,
				accent,
				metal,
				trim
			]
		});
		tube(builder, [
			station(-.72, y, .13 * girth, .2 * girth, .03),
			station(-.66, y, .15 * girth, .23 * girth, .03),
			station(-.44 + fore, y, .145 * girth, .22 * girth, .03),
			station(-.36 + fore, y - .01, .1 * girth, .14 * girth, .03)
		], [
			panel,
			metal,
			metal,
			metal,
			metal,
			panel
		], true);
		if (torch) {
			for (const x of [-.6, -.5]) collar(builder, x, y, .055, .16 * girth, .245 * girth, .028, ember, true);
			collar(builder, -.39, y, .07, .158 * girth, .24 * girth, .028, accent, true);
		} else collar(builder, -.55, y, .07, .158 * girth, .24 * girth, .028, accent, true);
		const size = torch ? {
			length: .23,
			throat: .155,
			mouth: .196,
			height: .245
		} : vane ? {
			length: .17,
			throat: .088,
			mouth: .11,
			height: .16
		} : {
			length: .21,
			throat: .125,
			mouth: .16,
			height: .21
		};
		bell(builder, {
			x: f - .03,
			y,
			base: .01,
			...size
		}, true);
	}
	/** Heavy barrels in and over each tower's toe. */
	function haulerLaser(builder, loadout) {
		const muzzle = shipGun("hauler", loadout);
		const y = muzzle.p;
		if (loadout.laser === "laser-lance") {
			tube(builder, [
				station(-.06, y, .068, .12, .19),
				station(.2, y, .068, .12, .19),
				station(.24, y, .036, .08, .19),
				station(muzzle.f - .02, y, .03, .065, .17)
			], metal, true);
			for (const x of [
				.32,
				.45,
				.58,
				.71
			]) collar(builder, x, y, .07, .06, .115, .165, ceramic, true);
			collar(builder, .07, y, .07, .075, .13, .185, accent, true);
			collar(builder, muzzle.f - .05, y, .07, .05, .1, .15, trim, true);
			return;
		}
		if (loadout.laser === "laser-stitcher") {
			for (const side of [1, -1]) {
				addDome(builder, .66, y * side, .125, .12, .19, .13, metal, 14, true);
				addDome(builder, .66, y * side, .07, .068, .275, .06, accent, 10, true);
			}
			for (const offset of [
				-.075,
				0,
				.075
			]) {
				tube(builder, [station(.72, y + offset, .028, .07, .15), station(muzzle.f - .01, y + offset, .024, .06, .14)], metal, true);
				collar(builder, muzzle.f - .035, y + offset, .045, .033, .08, .13, trim, true);
			}
			plate(builder, {
				x: [.815, .865],
				y,
				halfWidth: .115,
				base: .12,
				height: .1,
				material: panel
			}, true);
			return;
		}
		tube(builder, [
			station(.62, .8, .035, .07, .17),
			station(.74, .79, .035, .07, .15),
			station(.75, .79, .022, .05, .15),
			station(muzzle.f - .01, y, .02, .045, .12)
		], metal, true);
	}
	/** A cable drum lying across the stern between steel flanges, a band of bright line on it. */
	function winch(builder, x, span, radius, base) {
		const across = {
			profile: LOFT_PROFILE.tube,
			across: FORWARD,
			smooth: true
		};
		const reel = (half, width, material) => addLoft(builder, [station(x, -half, width, width * 1.7, base), station(x, half, width, width * 1.7, base)], {
			...across,
			material
		});
		reel(span, radius, panel);
		reel(span * .62, radius * 1.14, ceramic);
		for (const side of [-1, 1]) plate(builder, {
			x: [x - radius * 1.3, x + radius * 1.3],
			y: side * span,
			halfWidth: .018,
			base,
			height: radius * 2,
			material: metal
		});
	}
	/** The stern winch the tow line pays out from, clear of the cargo deck. */
	function haulerTowRig(builder, loadout) {
		if (loadout.towRig === "tow-heavy") {
			plate(builder, {
				x: [-.98, -.72],
				y: 0,
				halfWidth: .37,
				base: .03,
				height: .13,
				material: panel
			});
			winch(builder, -.79, .31, .055, .15);
			winch(builder, -.92, .31, .055, .15);
			pair(builder, [
				station(-.96, .14, .045, .1, .06),
				station(-1.06, .24, .045, .1, .05),
				station(-1.16, .22, .036, .08, .05),
				station(-1.23, .12, .016, .05, .05)
			], {
				profile: LOFT_PROFILE.armor,
				material: [
					panel,
					metal,
					ceramic,
					ceramic,
					metal,
					panel
				]
			});
			addDome(builder, -1, 0, .045, .06, .12, .04, trim, 8, true);
			return;
		}
		if (loadout.towRig === "tow-longline") {
			const reel = (radius, base, height, material) => addDome(builder, -.93, 0, radius, radius, base, height, material, 20, true);
			plate(builder, {
				x: [-1.02, -.74],
				y: 0,
				halfWidth: .12,
				base: .03,
				height: .09,
				material: panel
			});
			reel(.24, .12, .05, metal);
			reel(.2, .145, .035, ceramic);
			reel(.12, .17, .03, panel);
			reel(.06, .19, .04, accent);
			pair(builder, [station(-1.1, .1, .02, .05, .08), station(-1.27, .015, .014, .04, .08)], {
				profile: LOFT_PROFILE.box,
				material: metal,
				outlineEdge: .1
			});
			addDome(builder, -1.27, 0, .035, .035, .08, .05, trim, 8, true);
			return;
		}
		winch(builder, -.725, .13, .034, .215);
		tube(builder, [station(-.89, 0, .022, .05, .12), station(-.76, 0, .026, .06, .12)], metal, false);
		addDome(builder, -.9, 0, .03, .035, .13, .04, trim, 8, true);
	}
	function hauler(builder, utility, loadout) {
		haulerCore(builder);
		haulerFins(builder);
		haulerSponsons(builder, loadout);
		haulerEngine(builder, loadout);
		haulerLaser(builder, loadout);
		haulerTowRig(builder, loadout);
		if (utility) haulerUtility(builder, utility);
	}
	/** The outline points of the stock hull mount, by kit: the Scout's wing, the Hauler's sponson. */
	var MOUNT_PLAN = {
		scout: (f, p) => f > -.67 && f < 0 && Math.abs(p) > .4,
		hauler: (f, p) => f > -.65 && f < .11 && Math.abs(p) > .88
	};
	/** The plan a hull module puts there instead: the port side's points, fore to aft. */
	var MODULE_PLAN = {
		scout: {
			"frame-bastion": [
				[.36, .22],
				[.2, .69],
				[.18, .77],
				[-.58, .77],
				[-.6, .49]
			],
			"frame-gossamer": [
				[.1, .3],
				[.08, .47],
				[-.34, .47],
				[-.55, .79],
				[-.61, .79],
				[-.52, .49]
			]
		},
		hauler: {
			"frame-bastion": [
				[.48, .92],
				[.46, 1.13],
				[-.58, 1.13],
				[-.62, 1.01]
			],
			"frame-gossamer": [
				[.2, .9],
				[.2, 1.08],
				[-.58, 1.1],
				[-.62, 1.01]
			]
		}
	};
	/** The ship's plan silhouette: the kit outline with the fitted hull mount's plan in it. */
	function shipPlan(kitId, loadout) {
		const outline = getKitHullOutline(kitId).hull.points.map((point) => [point.f, point.p]);
		const module = MODULE_PLAN[kitId][loadout.hull];
		if (!module) return outline;
		const mounted = MOUNT_PLAN[kitId];
		const plan = [];
		for (let i = 0; i < outline.length; i++) {
			const [f, p] = outline[i];
			if (!mounted(f, p)) {
				plan.push([f, p]);
				continue;
			}
			const first = f;
			while (i + 1 < outline.length && mounted(...outline[i + 1])) i += 1;
			const aftward = outline[i][0] < first;
			const side = Math.sign(p);
			const points = module.map(([x, y]) => [x, y * side]);
			plan.push(...aftward ? points : points.reverse());
		}
		return plan;
	}
	/**
	* Build a kit's hero model with `loadout` mounted into `builder` and return its plan
	* silhouette, which the Canvas 2D twin uses for the drop shadow.
	*/
	function buildShipModel(builder, kitId, utility, loadout) {
		if (kitId === "scout") scout(builder, loadout);
		else hauler(builder, utility, loadout);
		return shipPlan(kitId, loadout);
	}
	// ../basewt/src/rendering/scene/meshes.ts
	/**
	* Every static lit model, raised from the outlines that already define each
	* silhouette, normalized so its farthest solid point sits at radius 1. A model
	* drawn with instance scale `r` therefore covers exactly the circle of radius
	* `r`, which is how drawn bounds match hit sizes.
	*/
	var MESH_IDS = [
		"scout",
		"hauler",
		"hauler-boost_coupling",
		"hauler-tow_cable",
		"hauler-resource_tap",
		"eo-landsat-7",
		"eo-terra",
		"eo-aqua",
		"eo-goes-16",
		"eo-envisat",
		"eo-worldview-3",
		"loot-gem",
		"loot-gem-dense",
		"loot-canister",
		"loot-silk",
		"loot-crate",
		"furnace-hearth",
		"town-deck",
		"dock-arm",
		"spider-plain",
		"spider-stripe",
		"spider-chevrons",
		"spider-spots"
	];
	var BODY = {
		relief: .26,
		rise: .32,
		material: MESH_MATERIAL.body
	};
	function isClosedLoop(points) {
		if (points.length < 4) return false;
		const first = points[0];
		const last = points[points.length - 1];
		return Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9;
	}
	function centroid(points) {
		let x = 0;
		let y = 0;
		for (const point of points) {
			x += point[0];
			y += point[1];
		}
		return [x / points.length, y / points.length];
	}
	/** Closed parts sit on the body surface; small ovals become domes. */
	function addMountedPart(builder, body, part, material) {
		addPillow(builder, part, {
			relief: .05,
			rise: .06,
			base: pillowHeightAt(body, centroid(part), BODY) + .01,
			material,
			outlineEdge: .35
		});
	}
	function eoMesh(builder, id) {
		const outline = EO_OUTLINES[id];
		let body = null;
		for (const [index, line] of outline.lines.entries()) {
			const points = [];
			for (let i = 0; i + 1 < line.length; i += 2) points.push([line[i], line[i + 1]]);
			if (index === 0) {
				body = points;
				addPillow(builder, points, {
					relief: 7,
					rise: 8,
					material: MESH_MATERIAL.body
				});
			} else if (isClosedLoop(points)) addPillow(builder, points, {
				relief: 1.6,
				rise: 3,
				material: MESH_MATERIAL.panel,
				outlineEdge: .8
			});
		}
		for (const [x, y, rx, ry] of outline.ellipses) addDome(builder, x, y, rx, ry, 4, 3, MESH_MATERIAL.glass);
		if (!body) throw new Error(`EO outline ${id} has no bus`);
		return body;
	}
	function regular(count, radius, phase = 0, squash = 1) {
		const points = [];
		for (let i = 0; i < count; i++) {
			const angle = phase + i / count * Math.PI * 2;
			points.push([Math.cos(angle) * radius, Math.sin(angle) * radius * squash]);
		}
		return points;
	}
	/** A shard; a dense metal shard carries a raised glassy core diamond so its weight reads at a glance. */
	function gemMesh(builder, dense) {
		const body = [
			[1, 0],
			[0, .72],
			[-1, 0],
			[0, -.72]
		];
		const shape = {
			relief: .42,
			rise: .36,
			material: MESH_MATERIAL.body
		};
		addPillow(builder, body, shape);
		if (dense) addPillow(builder, body.map(([x, y]) => [x * .5, y * .5]), {
			relief: .08,
			rise: .2,
			base: pillowHeightAt(body, [.5, 0], shape),
			material: MESH_MATERIAL.glass,
			outlineEdge: .6
		});
		return body;
	}
	function canisterMesh(builder) {
		const body = [
			[.78, -.12],
			[.78, .12],
			[.35, .26],
			[-.42, .42],
			[-.7, 0],
			[-.42, -.42],
			[.35, -.26]
		];
		addPillow(builder, body, {
			relief: .3,
			rise: .3,
			material: MESH_MATERIAL.body
		});
		addDome(builder, .6, 0, .14, .12, .18, .08, MESH_MATERIAL.emissive, 6);
		return body;
	}
	function silkMesh(builder) {
		const body = regular(6, 1, Math.PI / 6);
		addPillow(builder, body, {
			relief: .3,
			rise: .5,
			material: MESH_MATERIAL.body
		});
		addDome(builder, 0, 0, .32, .32, .28, .1, MESH_MATERIAL.glass, 6);
		return body;
	}
	function crateMesh(builder) {
		const body = [
			[.7, -.5],
			[.7, .5],
			[.5, .7],
			[-.5, .7],
			[-.7, .5],
			[-.7, -.5],
			[-.5, -.7],
			[.5, -.7]
		];
		addPillow(builder, body, {
			relief: .22,
			rise: .25,
			material: MESH_MATERIAL.body
		});
		addMountedPart(builder, body, regular(4, .32, Math.PI / 4), MESH_MATERIAL.panel);
		return body;
	}
	/** Twelve lit stone blocks around a dark fire bed; flames are emissive particles. */
	function hearthMesh(builder) {
		const blocks = 12;
		const gap = .035;
		for (let i = 0; i < blocks; i++) {
			const a0 = i / blocks * Math.PI * 2 + gap;
			const a1 = (i + 1) / blocks * Math.PI * 2 - gap;
			addPillow(builder, [
				[Math.cos(a0) * .8, Math.sin(a0) * .8],
				[Math.cos(a0), Math.sin(a0)],
				[Math.cos(a1), Math.sin(a1)],
				[Math.cos(a1) * .8, Math.sin(a1) * .8]
			], {
				relief: .09,
				rise: .08,
				material: MESH_MATERIAL.body
			});
		}
		addPillow(builder, regular(12, .76), {
			relief: .02,
			rise: .4,
			material: MESH_MATERIAL.panel,
			outlineEdge: .2
		});
		return regular(24, 1);
	}
	/** Town Square's octagonal deck: eight lit plates around an open well where the hearth sits. */
	function townDeckMesh(builder) {
		const outer = regular(8, 1);
		const inner = regular(8, .5);
		for (let i = 0; i < 8; i++) {
			const j = (i + 1) % 8;
			addPillow(builder, [
				outer[i],
				outer[j],
				inner[j],
				inner[i]
			], {
				relief: .035,
				rise: .12,
				material: i % 2 === 0 ? MESH_MATERIAL.body : MESH_MATERIAL.panel
			});
		}
		return outer;
	}
	/** One docking-arm module, 2.5 widths long, with a lamp at its outer end. */
	function dockArmMesh(builder) {
		const body = [
			[-1.25, -.5],
			[1.25, -.5],
			[1.25, .5],
			[-1.25, .5]
		];
		addPillow(builder, body, {
			relief: .18,
			rise: .3,
			material: MESH_MATERIAL.body
		});
		addMountedPart(builder, body, [
			[-.9, -.22],
			[.7, -.22],
			[.7, .22],
			[-.9, .22]
		], MESH_MATERIAL.panel);
		addDome(builder, 1.05, 0, .12, .3, pillowHeightAt(body, [1.05, 0], {
			relief: .18,
			rise: .3,
			material: MESH_MATERIAL.body
		}), .05, MESH_MATERIAL.emissive, 6);
		return body;
	}
	function spiderBodyMesh(builder, marking) {
		const abdomen = regular(10, .62, 0, .78).map(([x, y]) => [x - .36, y]);
		const abdomenShape = {
			relief: .28,
			rise: .4,
			material: MESH_MATERIAL.body
		};
		addPillow(builder, abdomen, abdomenShape);
		const head = regular(8, .4, 0, .82).map(([x, y]) => [x + .58, y]);
		addPillow(builder, head, {
			relief: .2,
			rise: .3,
			material: MESH_MATERIAL.panel
		});
		addDome(builder, .86, -.12, .07, .07, .16, .04, MESH_MATERIAL.emissive, 6);
		addDome(builder, .86, .12, .07, .07, .16, .04, MESH_MATERIAL.emissive, 6);
		const top = (x, y) => pillowHeightAt(abdomen, [x, y], abdomenShape);
		if (marking === "stripe") addPillow(builder, [
			[-.86, -.06],
			[.1, -.06],
			[.1, .06],
			[-.86, .06]
		], {
			relief: .02,
			rise: .05,
			base: top(-.36, 0),
			material: MESH_MATERIAL.emissive,
			outlineEdge: .4
		});
		else if (marking === "chevrons") for (const x of [
			-.7,
			-.42,
			-.14
		]) addPillow(builder, [
			[x, 0],
			[x - .12, -.2],
			[x - .04, -.2],
			[x + .08, 0],
			[x - .04, .2],
			[x - .12, .2]
		], {
			relief: .02,
			rise: .04,
			base: top(x, 0),
			material: MESH_MATERIAL.emissive,
			outlineEdge: .4
		});
		else if (marking === "spots") for (const [x, y] of [
			[-.62, -.16],
			[-.62, .16],
			[-.3, 0],
			[-.06, -.14],
			[-.06, .14]
		]) addDome(builder, x, y, .06, .06, top(x, y), .03, MESH_MATERIAL.emissive, 6);
		return [...abdomen, ...head];
	}
	/** The stock fit a ship mesh stands for, or null for every other mesh. */
	function stockFit(id) {
		if (id === "scout" || id === "hauler") return {
			kitId: id,
			utility: null,
			loadout: STOCK_LOADOUT
		};
		if (id.startsWith("hauler-")) return {
			kitId: "hauler",
			utility: id.slice(7),
			loadout: STOCK_LOADOUT
		};
		return null;
	}
	/** The shadow outline in model units, never reaching past the solid model that casts it. */
	function fitSilhouette(body, scale, reach) {
		const silhouette = [];
		for (const [x, y] of body) {
			const distance = Math.hypot(x, y) * scale;
			const fit = distance > reach ? reach / distance : 1;
			silhouette.push(x * scale * fit, y * scale * fit);
		}
		return Float32Array.from(silhouette);
	}
	function buildMesh(id, seed) {
		const builder = createMeshBuilder(seed);
		let body;
		const fit = stockFit(id);
		if (fit) body = buildShipModel(builder, fit.kitId, fit.utility, fit.loadout);
		else if (id.startsWith("eo-")) body = eoMesh(builder, id.slice(3));
		else if (id === "loot-gem" || id === "loot-gem-dense") body = gemMesh(builder, id === "loot-gem-dense");
		else if (id === "loot-canister") body = canisterMesh(builder);
		else if (id === "loot-silk") body = silkMesh(builder);
		else if (id === "loot-crate") body = crateMesh(builder);
		else if (id === "furnace-hearth") body = hearthMesh(builder);
		else if (id === "town-deck") body = townDeckMesh(builder);
		else if (id === "dock-arm") body = dockArmMesh(builder);
		else body = spiderBodyMesh(builder, id.slice(7));
		const extent = meshPlanarExtent(builder.vertices);
		normalizeMeshExtent(builder.vertices);
		return {
			vertices: builder.vertices,
			silhouette: fitSilhouette(body, 1 / extent, 1),
			sourceScale: 1 / extent
		};
	}
	function buildAtlas(fitVertices) {
		const all = [];
		const entries = {};
		for (const [index, id] of MESH_IDS.entries()) {
			const { vertices, silhouette, sourceScale } = buildMesh(id, index + 1);
			const count = vertices.length / 8;
			const ship = stockFit(id);
			entries[id] = {
				id,
				base: all.length / 8,
				count,
				extent: meshPlanarExtent(vertices),
				silhouette,
				sourceScale,
				...ship ? { ship } : {}
			};
			for (const value of vertices) all.push(value);
		}
		const fitBase = Math.ceil(all.length / 8 / 512) * 512;
		const vertices = new Float32Array((fitBase + fitVertices) * 8);
		vertices.set(all);
		return {
			vertices,
			entries,
			fitBase
		};
	}
	/** Vertices each has room for, in whole pages. */
	var FIT_VERTICES = 10240;
	var atlas = null;
	/** The one mesh atlas both backends draw from, built on first use. */
	function meshAtlas() {
		atlas ??= buildAtlas(16 * FIT_VERTICES);
		return atlas;
	}
	function shipMeshId(kitId, utility) {
		if (kitId === "hauler" && utility) return `hauler-${utility}`;
		return kitId;
	}
	// ../basewt/src/rendering/scene/meshPlacement.ts
	/**
	* Where a model-space vertex lands in the world. Both backends place every
	* mesh and rock vertex through these steps: the Canvas 2D twin evaluates them on
	* numbers, and the WebGL2 vertex shaders run GLSL generated from the very same
	* functions (`PLACEMENT_GLSL`), so a changed bank, turn or scale cannot reach one
	* backend without the other.
	*
	* Steps, in order:
	* 1. Assemble: a deploying hull's facets start pushed out along their centroid
	*    direction by `spread` model units and converge as it falls to 0.
	* 2. Bank: roll about the model's long (x) axis, its heights counted `ROLL_DEPTH`
	*    times, so a turn shows a hull's flank.
	* 3. Turn: rotate in the floor plane to the heading.
	* 4. Place: scale to world units and move to the instance position.
	*/
	/**
	* How many times its own height a model counts while it rolls. A model seen straight down
	* hides its height, and a flat hull rolled 25 degrees only narrows by a tenth on both sides
	* alike. Counting its height for more slides the spine and pods across the wings, so the side
	* that dips closes up, the side that rises opens and the ship plainly leans. A level model is
	* drawn the same whatever this is.
	*/
	var ROLL_DEPTH = 1.9;
	function assemble(A, x, y, z, towardX, towardY, spread) {
		return [
			A.add(x, A.mul(towardX, spread)),
			A.add(y, A.mul(towardY, spread)),
			z
		];
	}
	/** Bank about x by (cos, sin) = (cb, sb), then turn by (ca, sa). Also orients normals. */
	function orient(A, x, y, z, cb, sb, ca, sa) {
		const by = A.sub(A.mul(cb, y), A.mul(sb, z));
		const bz = A.add(A.mul(sb, y), A.mul(cb, z));
		return [
			A.sub(A.mul(ca, x), A.mul(sa, by)),
			A.add(A.mul(sa, x), A.mul(ca, by)),
			bz
		];
	}
	/** Bank and turn a point of the model: `orient` with its height counted `ROLL_DEPTH` times. */
	function bank(A, depth, x, y, z, cb, sb, ca, sa) {
		return orient(A, x, y, A.mul(z, depth), cb, sb, ca, sa);
	}
	function place(A, atX, atY, x, y, scale) {
		return [A.add(atX, A.mul(x, scale)), A.add(atY, A.mul(y, scale))];
	}
	var numbers = {
		add: (a, b) => a + b,
		sub: (a, b) => a - b,
		mul: (a, b) => a * b
	};
	var glsl = {
		add: (a, b) => `(${a} + ${b})`,
		sub: (a, b) => `(${a} - ${b})`,
		mul: (a, b) => `${a} * ${b}`
	};
	/** Steps 2 and 3 on a point, in place on `out` (x, y, z; the fourth lane is left alone). */
	function bankVertex(out, cb, sb, ca, sa) {
		const [x, y, z] = bank(numbers, ROLL_DEPTH, out[0], out[1], out[2], cb, sb, ca, sa);
		out[0] = x;
		out[1] = y;
		out[2] = z;
	}
	/** The same steps as GLSL functions, generated from the definitions above. */
	var PLACEMENT_GLSL = (() => {
		const [ax, ay, az] = assemble(glsl, "p.x", "p.y", "p.z", "toward.x", "toward.y", "spread");
		const [ox, oy, oz] = orient(glsl, "p.x", "p.y", "p.z", "cb", "sb", "ca", "sa");
		const [bx, by, bz] = bank(glsl, ROLL_DEPTH.toFixed(3), "p.x", "p.y", "p.z", "cb", "sb", "ca", "sa");
		const [px, py] = place(glsl, "at.x", "at.y", "p.x", "p.y", "scale");
		return `
vec3 assembleVertex(vec3 p, vec2 toward, float spread) {
  return vec3(${ax}, ${ay}, ${az});
}
vec3 bankVertex(vec3 p, float bank, float angle) {
  float cb = cos(bank), sb = sin(bank), ca = cos(angle), sa = sin(angle);
  return vec3(${bx}, ${by}, ${bz});
}
vec3 orientNormal(vec3 p, float bank, float angle) {
  float cb = cos(bank), sb = sin(bank), ca = cos(angle), sa = sin(angle);
  return vec3(${ox}, ${oy}, ${oz});
}
vec2 placeVertex(vec2 at, vec2 p, float scale) {
  return vec2(${px}, ${py});
}`;
	})();
	/** The farthest a model point ever lands from the centre, whatever the bank. */
	function farthest([x, y, z]) {
		return Math.hypot(x, y, z * ROLL_DEPTH);
	}
	/** Every mesh's vertices that can be its farthest point at some bank, as x, y, z triples. */
	var extremes = /* @__PURE__ */ new WeakMap();
	/**
	* A vertex can only be the farthest point at some bank if its distance from the
	* model's centre reaches the shortest reach the mesh has at any bank, so the rest
	* are left out once instead of being measured every frame. The shortest reach is
	* sampled; between samples it moves by at most the step times the mesh's radius.
	*/
	function meshExtremes(mesh) {
		let found = extremes.get(mesh);
		if (!found) {
			const vertices = meshAtlas().vertices;
			const points = /* @__PURE__ */ new Map();
			let radius = 0;
			for (let v = mesh.base; v < mesh.base + mesh.count; v++) {
				const o = v * 8;
				const point = [
					vertices[o],
					vertices[o + 1],
					vertices[o + 2]
				];
				points.set(point.join(), point);
				radius = Math.max(radius, farthest(point));
			}
			const all = Float64Array.from([...points.values()].flat());
			const samples = 180;
			let shortest = 1e400;
			for (let i = 0; i < samples; i++) shortest = Math.min(shortest, reachAt(all, i / samples * Math.PI));
			const floor = shortest - Math.PI / samples * radius;
			found = Float64Array.from([...points.values()].filter((p) => farthest(p) >= floor).flat());
			extremes.set(mesh, found);
		}
		return found;
	}
	function reachAt(points, roll) {
		const cb = Math.cos(roll);
		const sb = Math.sin(roll);
		let squared = 0;
		for (let i = 0; i < points.length; i += 3) {
			const [x, y] = bank(numbers, ROLL_DEPTH, points[i], points[i + 1], points[i + 2], cb, sb, 1, 0);
			squared = Math.max(squared, x * x + y * y);
		}
		return Math.sqrt(squared);
	}
	/**
	* Farthest planar reach of a mesh banked by `roll`, in model units. Banking
	* tilts the hull, so its footprint narrows; `pushMesh` divides by this to keep
	* the drawn extent on the hit radius at every bank. A refitted hull takes its
	* stock hull's reach, so every fit of a kit is drawn at one scale; should a
	* module ever stand out past it in a bank, the refit shrinks to stay inside.
	*/
	function bankedReach(mesh, roll) {
		const own = roll === 0 ? mesh.extent : reachAt(meshExtremes(mesh), roll);
		return mesh.stock ? Math.max(own, bankedReach(mesh.stock, roll)) : own;
	}
	/** How a particle is drawn. Additive kinds add light; smoke and dust occlude. */
	var PARTICLE_KIND = {
		/** Hot ball that cools from white through its color to ember red. */
		fire: 0,
		/** Velocity-stretched streak. */
		spark: 1,
		/** Soft occluding puff that curls and fades. */
		smoke: 2,
		/** Short full-bright flash disc. */
		flash: 3,
		/** Expanding shockwave ring. */
		ring: 4,
		/** Soft glow dot (engine wash, embers, muzzle glints). */
		glow: 5,
		/**
		* A billow of a broken rock's dust: it wells up glowing in its color, cools
		* under the key light, and frays into gaps instead of turning see-through.
		* Every body stands in front of it, so it never hides a danger.
		*/
		dust: 6
	};
	/**
	* Position along a damped straight path: v(t) = v0·e^(−k·t), so
	* x(t) = x0 + v0·(1 − e^(−k·t))/k. `PARTICLE_MOTION_GLSL` is the same formula.
	*/
	function particlePositionAt(x0, v0, drag, age) {
		return drag > .001 ? x0 + v0 * (1 - Math.exp(-drag * age)) / drag : x0 + v0 * age;
	}
	/** How `dust` burns, cools and frays over its life; both renderers read it. */
	var DUST_LOOK = {
		/** World height it hangs at: just over the floor, so every rock, shard, pickup and hull stands clear of it. */
		height: .5,
		/** Share of its life over which its glow dies. */
		coolBy: .34,
		glow: 1.3,
		/** Brightness of its far and key sides. */
		far: .22,
		key: 1.25,
		/** Share of its life at which it starts to fray. */
		frayFrom: .14
	};
	var PARTICLE_MOTION_GLSL = `
float particleAxis(float x0, float v0, float drag, float age) {
  return drag > 0.001 ? x0 + v0 * (1.0 - exp(-drag * age)) / drag : x0 + v0 * age;
}
float particleCurl(float curl, float seed, float age, float progress) {
  return curl * sin(age * ${7.5.toFixed(4)} + seed * 6.2831853) * progress;
}
float particleSize(float s0, float s1, float progress) {
  return s0 + (s1 - s0) * (1.0 - (1.0 - progress) * (1.0 - progress));
}`;
	/**
	* A fixed-capacity ring of spawn rows. When full, the oldest row is
	* overwritten. Backends upload `[dirtyFrom, dirtyTo)` and draw `[tail, head)`.
	*/
	var ParticleRing = class {
		capacity;
		data;
		deathAt;
		headIndex = 0;
		tailIndex = 0;
		dirtyLow;
		dirtyHigh = -1;
		spawnedTotal = 0;
		constructor(capacity) {
			this.capacity = capacity;
			if (!Number.isInteger(capacity) || capacity < 1) throw new Error(`Particle ring capacity must be a positive integer, got ${capacity}`);
			this.data = new Float32Array(capacity * 16);
			this.deathAt = new Float32Array(capacity);
			this.dirtyLow = capacity;
		}
		/** Index of the oldest possibly live row. */
		get tail() {
			return this.tailIndex;
		}
		/** Index one past the newest row. */
		get head() {
			return this.headIndex;
		}
		get spawned() {
			return this.spawnedTotal;
		}
		spawn(p) {
			const index = this.headIndex;
			const o = index * 16;
			const d = this.data;
			d[o] = p.x;
			d[o + 1] = p.y;
			d[o + 2] = p.vx;
			d[o + 3] = p.vy;
			d[o + 4] = p.t0;
			d[o + 5] = p.life;
			d[o + 6] = p.size0;
			d[o + 7] = p.size1;
			d[o + 8] = p.r;
			d[o + 9] = p.g;
			d[o + 10] = p.b;
			d[o + 11] = p.a;
			d[o + 12] = p.kind;
			d[o + 13] = p.drag;
			d[o + 14] = p.curl ?? 0;
			d[o + 15] = p.seed;
			this.deathAt[index] = p.t0 + p.life;
			this.headIndex = (index + 1) % this.capacity;
			if (this.headIndex === this.tailIndex) this.tailIndex = (this.tailIndex + 1) % this.capacity;
			this.dirtyLow = Math.min(this.dirtyLow, index);
			this.dirtyHigh = Math.max(this.dirtyHigh, index);
			this.spawnedTotal += 1;
		}
		/** Retire rows whose life ended before `time`, oldest first. */
		retire(time) {
			while (this.tailIndex !== this.headIndex && this.deathAt[this.tailIndex] <= time) this.tailIndex = (this.tailIndex + 1) % this.capacity;
		}
		/** Rows that changed since the last call, as [from, to); empty when from >= to. */
		takeDirty(out) {
			out.from = this.dirtyLow;
			out.to = this.dirtyHigh + 1;
			this.dirtyLow = this.capacity;
			this.dirtyHigh = -1;
			return out;
		}
		/** Live rows at `time` (for diagnostics and tests). */
		liveCount(time) {
			let live = 0;
			for (let i = this.tailIndex; i !== this.headIndex; i = (i + 1) % this.capacity) {
				const o = i * 16;
				if (this.data[o + 4] <= time && this.deathAt[i] > time) live++;
			}
			return live;
		}
		clear() {
			this.headIndex = 0;
			this.tailIndex = 0;
			this.dirtyLow = this.capacity;
			this.dirtyHigh = -1;
		}
	};
	/** Where a mesh row keeps the number of its pilot's wing marking (-1: none). */
	var MESH_PILOT = 24;
	/**
	* Rows held back for the crew: until their turn (`openCrewRoom`) nothing else may fill them, so a
	* crowded field never costs a pilot their hull, exhaust, muzzle flash or shots.
	*/
	var CREW_ROOM = {
		meshes: 24,
		lines: 512,
		ribbonSegments: 3072
	};
	var NO_ROOM = {
		meshes: 0,
		lines: 0,
		ribbonSegments: 0
	};
	var SceneFrame = class {
		capacity;
		meshes;
		rocks;
		floorLines;
		lines;
		ribbons;
		surges;
		meshCount = 0;
		/** Mesh rows marked as heroes, in priority order (the local hull first), and each one's world reach. */
		heroRows = /* @__PURE__ */ new Int32Array(8);
		heroReach = /* @__PURE__ */ new Float32Array(8);
		heroCount = 0;
		rockCount = 0;
		floorLineCount = 0;
		lineCount = 0;
		ribbonSegmentCount = 0;
		surgeCount = 0;
		particles;
		view = {
			centerX: 0,
			centerY: 0,
			zoom: 1,
			width: 1,
			height: 1
		};
		/** Effects-clock seconds; particles are evaluated at this time. */
		time = 0;
		contours = [];
		/** The relief under the visible contours (shaded by `shadeRelief`), or plain void when null. */
		floor = null;
		/** Half-length vector (world units) of the star dust's speed streak (`dustStreak`). */
		dustStreak = [0, 0];
		/** How far the light over the flats has drifted (`sheenDrift`), in turns of its two tiles. */
		sheenDrift = [0, 0];
		/** Floor lights (`FLOOR_LIGHT_ROW` floats each): ships, rocks and hearths lighting the ground. */
		floorLights = new Float32Array(FLOOR_LIGHT.capacity * 8);
		floorLightCount = 0;
		/** How many of those, the last rows, are flashes. */
		floorFlashCount = 0;
		/** Burst lights (`BURST_LIGHT_ROW` floats each): impacts lighting the bodies round them. */
		burstLights = /* @__PURE__ */ new Float32Array(64);
		burstLightCount = 0;
		/** Headlight beams (`HEADLIGHT_ROW` floats each) on the floor, under every body. */
		headlights = new Float32Array(HEADLIGHT.capacity * 12);
		headlightCount = 0;
		/** Contour lock: the rail that brightens, and how its light runs along it. */
		contourFocus = {
			level: 0,
			rail: 0,
			along: 0,
			loop: 0,
			way: 1,
			strength: 0,
			ahead: 1,
			behind: 1,
			dark: 0,
			darkShare: 0,
			color: [
				0,
				0,
				0
			],
			pulseReach: 0,
			pulseStrength: 0,
			flowAt: 0,
			flowStrength: 0
		};
		droppedMeshes = 0;
		droppedRocks = 0;
		droppedLines = 0;
		droppedRibbons = 0;
		droppedSurges = 0;
		/** Rows not yet open to what is being drawn. */
		held = CREW_ROOM;
		constructor(capacity) {
			this.capacity = capacity;
			this.meshes = new Float32Array(capacity.meshes * 28);
			this.rocks = new Float32Array(capacity.rocks * 24);
			this.floorLines = new Float32Array(capacity.floorLines * 12);
			this.lines = new Float32Array(capacity.lines * 12);
			this.ribbons = new Float32Array(capacity.ribbonSegments * 6 * 10);
			this.surges = new Float32Array(capacity.surges * 12);
			this.particles = new ParticleRing(capacity.particles);
		}
		begin(view, time) {
			this.held = CREW_ROOM;
			this.meshCount = 0;
			this.heroCount = 0;
			this.rockCount = 0;
			this.floorLineCount = 0;
			this.lineCount = 0;
			this.floorLightCount = 0;
			this.floorFlashCount = 0;
			this.burstLightCount = 0;
			this.headlightCount = 0;
			this.ribbonSegmentCount = 0;
			this.surgeCount = 0;
			this.droppedMeshes = 0;
			this.droppedRocks = 0;
			this.droppedLines = 0;
			this.droppedRibbons = 0;
			this.droppedSurges = 0;
			this.view.centerX = view.centerX;
			this.view.centerY = view.centerY;
			this.view.zoom = view.zoom;
			this.view.width = view.width;
			this.view.height = view.height;
			this.time = time;
			this.contourFocus.strength = 0;
			this.contourFocus.pulseStrength = 0;
			this.contourFocus.flowStrength = 0;
			this.particles.retire(time);
		}
		/** From here on the crew is drawn: give them the rows held back for them. */
		openCrewRoom() {
			this.held = NO_ROOM;
		}
		/** Half extent of the visible world rectangle, padded by `pad` world units. */
		isVisible(x, y, radius) {
			const halfWidth = this.view.width / (2 * this.view.zoom) + radius;
			const halfHeight = this.view.height / (2 * this.view.zoom) + radius;
			return Math.abs(x - this.view.centerX) <= halfWidth && Math.abs(y - this.view.centerY) <= halfHeight;
		}
	};
	/** Add one lit model whose farthest solid point lands on radius `scale`, banked or level. */
	function pushMesh(frame, mesh, x, y, scale, angle, look) {
		if (frame.meshCount >= frame.capacity.meshes - frame.held.meshes) {
			frame.droppedMeshes += 1;
			return;
		}
		const o = frame.meshCount * 28;
		const d = frame.meshes;
		d[o] = x;
		d[o + 1] = y;
		const bank = look.bank ?? 0;
		d[o + 2] = scale / bankedReach(mesh, bank);
		d[o + 3] = angle;
		d[o + 4] = mesh.base;
		d[o + 5] = mesh.count;
		d[o + 6] = bank;
		d[o + 7] = look.lift ?? .3;
		d[o + 8] = look.identity[0];
		d[o + 9] = look.identity[1];
		d[o + 10] = look.identity[2];
		d[o + 11] = look.gloss;
		d[o + 12] = look.albedo;
		d[o + 13] = look.flash ?? 0;
		d[o + 14] = look.glow ?? 1;
		d[o + 15] = look.alpha ?? 1;
		d[o + 16] = look.depthBias ?? 0;
		d[o + 17] = look.spread ?? 0;
		d[o + 18] = look.rim ?? 1;
		const hero = look.hero === true && frame.heroCount < 8;
		d[o + 19] = hero ? 1 : 0;
		d[o + 20] = look.cargo ?? 0;
		d[o + 20 + 1] = look.cargoLamp ?? 1;
		d[o + 22] = look.muzzle ?? 0;
		d[o + 23] = look.damage ?? 0;
		d[o + MESH_PILOT] = look.mark ?? -1;
		d[o + MESH_PILOT + 1] = 0;
		d[o + MESH_PILOT + 2] = 0;
		d[o + 27] = look.engine ?? 0;
		if (hero) {
			frame.heroRows[frame.heroCount] = frame.meshCount;
			frame.heroReach[frame.heroCount] = scale * (1 + (look.spread ?? 0));
			frame.heroCount += 1;
		}
		frame.meshCount += 1;
	}
	/** Light every body within `reach` of (x, y) this frame, on the faces turned toward it. */
	function pushBurstLight(frame, x, y, reach, intensity, color) {
		if (!(intensity > 0) || !frame.isVisible(x, y, reach)) return;
		const rows = frame.burstLights;
		let slot = frame.burstLightCount;
		if (slot >= 8) {
			slot = weakestLight(rows, 0, 8, 8, intensity * reach * reach);
			if (slot < 0) return;
		} else frame.burstLightCount += 1;
		const o = slot * 8;
		rows[o] = x;
		rows[o + 1] = y;
		rows[o + 2] = reach;
		rows[o + 3] = intensity;
		rows[o + 4] = color[0];
		rows[o + 5] = color[1];
		rows[o + 6] = color[2];
	}
	/** Index of the weakest light row in `from`..`to` (reach at +2, intensity at +3) under `weight`, or -1. */
	function weakestLight(rows, from, to, stride, weight) {
		let weakest = weight;
		let slot = -1;
		for (let i = from; i < to; i++) {
			const reach = rows[i * stride + 2];
			const other = rows[i * stride + 3] * reach * reach;
			if (other < weakest) {
				weakest = other;
				slot = i;
			}
		}
		return slot;
	}
	/** Add one capsule segment from (ax, ay) to (bx, by). */
	function pushLine(frame, layer, ax, ay, bx, by, look) {
		const floor = layer === "floor";
		const count = floor ? frame.floorLineCount : frame.lineCount;
		if (count >= (floor ? frame.capacity.floorLines : frame.capacity.lines - frame.held.lines)) {
			frame.droppedLines += 1;
			return;
		}
		const o = count * 12;
		const d = floor ? frame.floorLines : frame.lines;
		d[o] = ax;
		d[o + 1] = ay;
		d[o + 2] = bx;
		d[o + 3] = by;
		d[o + 4] = look.halfWidth;
		d[o + 5] = look.glow;
		d[o + 6] = look.color[0];
		d[o + 7] = look.color[1];
		d[o + 8] = look.color[2];
		d[o + 9] = look.alpha;
		d[o + 10] = look.occlusion;
		d[o + 11] = 0;
		if (floor) frame.floorLineCount += 1;
		else frame.lineCount += 1;
	}
	/**
	* Add one floor light at (x, y). Lights out of view are skipped; when its slots
	* are full, the new light replaces the weakest (by intensity × reach²) if it is stronger.
	* A `flash` has slots of its own after every steady light, so push flashes last:
	* a blow must never put out the light and shadow of a rock across the screen.
	*/
	function pushFloorLight(frame, x, y, look, flash = false) {
		if (!(look.reach > 0) || !(look.intensity > 0) || !frame.isVisible(x, y, look.reach)) return;
		const rows = frame.floorLights;
		const weight = look.intensity * look.reach * look.reach;
		const count = frame.floorLightCount;
		let slot = count;
		if (count >= (flash ? FLOOR_LIGHT.capacity : FLOOR_LIGHT.steady)) {
			slot = weakestLight(rows, flash ? count - frame.floorFlashCount : 0, count, 8, weight);
			if (slot < 0) return;
		} else {
			frame.floorLightCount += 1;
			frame.floorFlashCount += flash ? 1 : 0;
		}
		const o = slot * 8;
		rows[o] = x;
		rows[o + 1] = y;
		rows[o + 2] = look.reach;
		rows[o + 3] = look.intensity;
		rows[o + 4] = look.color[0];
		rows[o + 5] = look.color[1];
		rows[o + 6] = look.color[2];
		rows[o + 7] = look.shadow ?? 0;
	}
	/** Where a swell's gaussian ends, in radii from its middle line. */
	var SURGE_EDGE = 2.2;
	/**
	* Add one swell of the floor's surge, a ridge from (`fromX`, `fromY`) to (`toX`, `toY`), or a dome
	* where the two are one point: ground `height` world units up along its middle, falling off as a
	* gaussian of `radius`, lit `light` strong in `color`. Swells out of view are skipped.
	*/
	function pushSurge(frame, fromX, fromY, toX, toY, radius, height, color, light) {
		const reach = radius * SURGE_EDGE + Math.hypot(toX - fromX, toY - fromY) / 2;
		if (!frame.isVisible((fromX + toX) / 2, (fromY + toY) / 2, reach)) return;
		if (frame.surgeCount >= frame.capacity.surges) {
			frame.droppedSurges += 1;
			return;
		}
		const o = frame.surgeCount * 12;
		const d = frame.surges;
		d[o] = fromX;
		d[o + 1] = fromY;
		d[o + 2] = toX;
		d[o + 3] = toY;
		d[o + 4] = color[0] * light;
		d[o + 5] = color[1] * light;
		d[o + 6] = color[2] * light;
		d[o + 7] = radius;
		d[o + 8] = height;
		frame.surgeCount += 1;
	}
	/** Glow strength relative to the core for every line but the contours. */
	var LINE_GLOW_ALPHA = .22;
	/**
	* How a ribbon's light falls across its width; the GL fragment and the Canvas 2D
	* twin both read it. The core is a hot streak down the middle in the ribbon's own hue at full
	* strength; only above `whiteFrom` does its heat turn it white.
	*/
	var RIBBON_LOOK = {
		hazeFalloff: 1.9,
		hazeGain: 1.3,
		/** The core narrows from `hotFalloff` at full heat to `coreFalloff` as it cools. */
		coreFalloff: 16,
		hotFalloff: 6.5,
		coreGain: 1.9,
		core: [
			1,
			.96,
			.86
		],
		whiteFrom: .45,
		/** How bright a churning ribbon's thickest gas is, against the same light spread evenly. */
		billowGain: 1.7
	};
	function ribbonKnot() {
		return {
			x: 0,
			y: 0,
			nx: 0,
			ny: 1,
			halfWidth: 0,
			heat: 0,
			r: 0,
			g: 0,
			b: 0,
			alpha: 0,
			along: 0,
			churn: 0
		};
	}
	function writeRibbonVertex(d, o, k, side, x, y) {
		d[o] = x;
		d[o + 1] = y;
		d[o + 2] = side;
		d[o + 3] = k.heat;
		d[o + 4] = k.r;
		d[o + 5] = k.g;
		d[o + 6] = k.b;
		d[o + 7] = k.alpha;
		d[o + 8] = k.along;
		d[o + 9] = k.churn;
	}
	/**
	* Add one additive ribbon segment between two knots. A ribbon is a run of
	* segments that share their knots, so it is continuous however hard its path bends.
	* On the inside of a bend tighter than the ribbon is wide an edge would run backwards and
	* fold the segment over itself; it pinches to a point there instead.
	*/
	function pushRibbonSegment(frame, a, b) {
		if (frame.ribbonSegmentCount >= frame.capacity.ribbonSegments - frame.held.ribbonSegments) {
			frame.droppedRibbons += 1;
			return;
		}
		const d = frame.ribbons;
		const o = frame.ribbonSegmentCount * 6 * 10;
		for (let side = -1; side <= 1; side += 2) {
			let ax = a.x + a.nx * a.halfWidth * side;
			let ay = a.y + a.ny * a.halfWidth * side;
			let bx = b.x + b.nx * b.halfWidth * side;
			let by = b.y + b.ny * b.halfWidth * side;
			if ((bx - ax) * (b.x - a.x) + (by - ay) * (b.y - a.y) < 0) {
				ax = (ax + bx) / 2;
				ay = (ay + by) / 2;
				bx = ax;
				by = ay;
			}
			if (side < 0) {
				writeRibbonVertex(d, o, a, side, ax, ay);
				writeRibbonVertex(d, o + 30, a, side, ax, ay);
				writeRibbonVertex(d, o + 50, b, side, bx, by);
			} else {
				writeRibbonVertex(d, o + 10, a, side, ax, ay);
				writeRibbonVertex(d, o + 20, b, side, bx, by);
				writeRibbonVertex(d, o + 40, b, side, bx, by);
			}
		}
		frame.ribbonSegmentCount += 1;
	}
	// ../basewt/src/rendering/scene/floorSurge.ts
	/**
	* The floor's surge: how the terrain itself answers a ship. Soft swells of ground, each with a
	* height and a crew-colored light, are gathered into one low-resolution field (brightest and
	* highest win, so overlapping swells never stack). The floor shader tilts the relief by the
	* field's slope and lights the ground and the contour ink with its color, so a swell bends the
	* light of every terrace it passes.
	*
	* - `WakeSurge`: every moving hull pushes a bow wave that opens behind it, with a lit furrow
	*   between its arms, and lingers for `WAKE_SECONDS`. `floorPace` scales it: slow flight leaves
	*   the ground almost still, cruise leaves a plain wake, and a rail the strongest one.
	* - `FloorCrossings`: a hull flying free plucks every contour and hairline it crosses. The line
	*   flares in the pilot's color where it was crossed and the light runs off along it both ways,
	*   so plain cruising plays the terrain like strings.
	* - `RideSurge`: a contour lock sends a front down the whole rail both ways, wide enough to
	*   lift the lines beside it; the ride then charges the rail with a glow that flows ahead of
	*   the ship; a rail that breaks under the ship flares amber and shudders, where a chosen
	*   release only fades.
	* - `FloorStrikes`: every blow rings the ground. A chip, a knock, a break and a lost hull each
	*   send one ring of swell and light out through the contours near it, sized by the blow, and so
	*   does the title launch setting its ship down.
	*
	* Reduced motion keeps the light that stays put and drops every swell that runs.
	*/
	var FLOOR_SURGE = {
		/** The field is this many times smaller than the canvas along each side. */
		divisor: 4,
		/** The field keeps heights as a share of this many world units, so eight-bit targets hold them. */
		heightUnit: 40,
		/** How far a unit of the field's slope tilts the ground. */
		tilt: 1.35,
		/**
		* The ground and its contours bow away from a crest: world units moved per unit of the field's
		* slope, and the most any point moves, so a line bends round a swell and springs back.
		*/
		bow: 14,
		bowMost: 8,
		/** Light on the ground: a share that falls anywhere, and one that follows how lit the relief is. */
		ground: .07,
		relief: 2.1,
		/** Extra light a crest catches as a swell passes under it. */
		crest: 1.5,
		/** Ground light past `glare` rolls off within `glareRoom` more, so a flash keeps its color. */
		glare: .19,
		glareRoom: .12,
		/** How far the ink turns to the swell's color, and how much brighter it burns. */
		inkTint: .85,
		inkGain: 3.4,
		inkWiden: .55
	};
	SHIP.MAX_VELOCITY * GAME.FPS, contourLockSpeed(SHIP.MAX_VELOCITY) * GAME.FPS;
	/**
	* A swell drawn along a line, point by point: each piece runs from the last point to the next, so
	* the ground rises as one smooth ridge and the contours beside it bend without a ripple.
	*/
	var SwellRun = class {
		x = 0;
		y = 0;
		joined = false;
		/** The next point begins a new ridge. */
		lift() {
			this.joined = false;
		}
		to(frame, x, y, radius, height, color, light) {
			pushSurge(frame, this.joined ? this.x : x, this.joined ? this.y : y, x, y, radius, height, color, light);
			this.x = x;
			this.y = y;
			this.joined = true;
		}
	};
	new SwellRun();
	({
		/**
		* Arms: where they leave the hull, how fast they open (a share of the hull's speed, so a wake
		* keeps one angle at any pace) and their width, which grows (world units per second).
		*/
		armOffset: .85,
		armSpread: .34,
		armRadius: .29,
		armGrowth: 11,
		armHeight: 15,
		armLight: 1.35,
		/** The lit furrow between them, straight behind the engines: its width, how fast that grows, its light. */
		washRadius: .4,
		washGrowth: 20,
		washLight: .34,
		/** Cross waves: one stands in the ground every this many world units flown. */
		crossEvery: 40,
		crossHeight: 8,
		crossLight: .26,
		/** A swell rises over this many seconds. */
		rise: .05
	}).crossEvery;
	CONTOUR_LOCK_LOOK.releaseSeconds, CONTOUR_LOCK_LOOK.drainEdge;
	hexToRgb("#FDBA74");
	/**
	* GLSL shared by the composite and the contour ink: `u_surge` holds light in rgb and height in
	* alpha (in `heightUnit`s) over the view, and `u_surgeStep` is one texel in uv and twice its
	* world size. `surgeBow` is how far the swell under a point pushes the ground there: the ink
	* moves its ends by it and the composite shades the ground it came from, so a line and its
	* terrace edge bow as one.
	*/
	var FLOOR_SURGE_GLSL = `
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
	var FLOOR_SURGE_INK_GLSL = `${FLOOR_SURGE_GLSL}
uniform highp vec4 u_surgeView;
vec2 surgeUv(vec2 world) {
  vec2 at = (world - u_surgeView.xy) * u_surgeView.zw;
  return vec2(0.5 + at.x, 0.5 - at.y);
}`;
	var FLOOR_SURGE_GROUND_GLSL = `${FLOOR_SURGE_GLSL}
// Tilts the ground's normal by the swell under it.
vec3 surgeNormal(vec2 uv, vec3 n) {
  float dx = texture(u_surge, uv + vec2(u_surgeStep.x, 0.0)).a - texture(u_surge, uv - vec2(u_surgeStep.x, 0.0)).a;
  float dy = texture(u_surge, uv - vec2(0.0, u_surgeStep.y)).a - texture(u_surge, uv + vec2(0.0, u_surgeStep.y)).a;
  return normalize(n - vec3(dx / u_surgeStep.z, dy / u_surgeStep.w, 0.0) * ${glslFloat(FLOOR_SURGE.tilt * FLOOR_SURGE.heightUnit)});
}
vec3 surgeGround(vec3 light, vec3 ground, float cavity) {
  float lit = dot(ground, vec3(0.3, 0.5, 0.2));
  vec3 glow = light * (${glslFloat(FLOOR_SURGE.ground)} + ${glslFloat(FLOOR_SURGE.relief)} * lit)
    * (1.0 + ${glslFloat(FLOOR_SURGE.crest)} * max(0.0, -cavity));
  float over = max(0.0, max(glow.r, max(glow.g, glow.b)) - ${glslFloat(FLOOR_SURGE.glare)});
  float kept = ${glslFloat(FLOOR_SURGE.glare)} + ${glslFloat(FLOOR_SURGE.glareRoom)} * (1.0 - exp(-over / ${glslFloat(FLOOR_SURGE.glareRoom)}));
  return over > 0.0 ? glow * (kept / (over + ${glslFloat(FLOOR_SURGE.glare)})) : glow;
}`;
	/** The fourth float of a block's header, which no plane's reaches, and of a bite's. */
	var BLOCK_HEADER = 1e3;
	var BITE_HEADER = 2e3;
	/** The nearest an intact outline comes to its centre, the canon's band: long rocks (ice, crystal) go slimmer. */
	var OUTLINE_FLOOR = {
		stout: .7,
		long: .62
	};
	/** A cleft may cut deeper than the floor when it is narrower than this either way (radians). */
	var CLEFT_REACH = .3;
	var TAU = Math.PI * 2;
	/** Seeded 0..1 value; `ROCK_HASH_GLSL`'s `rockHash` is the same number. */
	function rockHash(seed, salt) {
		return facetHash(seed, salt) / 4294967296;
	}
	var ROCK_HASH_GLSL = `
float rockHash(uint seed, uint salt) {
  return float(facetHash(seed, salt)) / 4294967296.0;
}`;
	function dot(a, b) {
		return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	}
	function cross(a, b) {
		return [
			a[1] * b[2] - a[2] * b[1],
			a[2] * b[0] - a[0] * b[2],
			a[0] * b[1] - a[1] * b[0]
		];
	}
	function unit(v) {
		const length = Math.hypot(v[0], v[1], v[2]) || 1;
		return [
			v[0] / length,
			v[1] / length,
			v[2] / length
		];
	}
	/** a·x + b·y + c·z. */
	function mix3(x, a, y, b, z, c) {
		return [
			x[0] * a + y[0] * b + z[0] * c,
			x[1] * a + y[1] * b + z[1] * c,
			x[2] * a + y[2] * b + z[2] * c
		];
	}
	function turnAbout(axis, angle) {
		const s = Math.sin(angle / 2);
		return [
			axis[0] * s,
			axis[1] * s,
			axis[2] * s,
			Math.cos(angle / 2)
		];
	}
	/** The turn that does `first`, then `then`. */
	function turnBoth(then, first) {
		const [ax, ay, az, aw] = then;
		const [bx, by, bz, bw] = first;
		return [
			aw * bx + ax * bw + ay * bz - az * by,
			aw * by - ax * bz + ay * bw + az * bx,
			aw * bz + ax * by - ay * bx + az * bw,
			aw * bw - ax * bx - ay * by - az * bz
		];
	}
	function turned(q, x, y, z) {
		const tx = 2 * (q[1] * z - q[2] * y);
		const ty = 2 * (q[2] * x - q[0] * z);
		const tz = 2 * (q[0] * y - q[1] * x);
		return [
			x + q[3] * tx + q[1] * tz - q[2] * ty,
			y + q[3] * ty + q[2] * tx - q[0] * tz,
			z + q[3] * tz + q[0] * ty - q[1] * tx
		];
	}
	/** View axes back to body axes. */
	function unturned(q, x, y, z) {
		return turned([
			-q[0],
			-q[1],
			-q[2],
			q[3]
		], x, y, z);
	}
	var LEAN = {
		least: .95,
		range: .3,
		angleSalt: 310,
		waySalt: 311
	};
	/** How a rock's spin axis leans away from the viewer: seeded, the same for every pilot. */
	function rockLean(seed) {
		const lean = LEAN.least + LEAN.range * rockHash(seed, LEAN.angleSalt);
		const way = TAU * rockHash(seed, LEAN.waySalt);
		return turnAbout([
			-Math.sin(way),
			Math.cos(way),
			0
		], lean);
	}
	var BodyCutter = class {
		random;
		blocks = [];
		/** Its points reach the hit size, chopped only at the very tip, and it may be slimmer. */
		long = false;
		constructor(random) {
			this.random = random;
		}
		get floor() {
			return this.long ? OUTLINE_FLOOR.long : OUTLINE_FLOOR.stout;
		}
		between(low, high) {
			return low + (high - low) * this.random();
		}
		pick(count) {
			return Math.min(count - 1, Math.floor(this.random() * count));
		}
		direction() {
			const z = this.between(-1, 1);
			const angle = this.random() * TAU;
			const flat = Math.sqrt(1 - z * z);
			return [
				Math.cos(angle) * flat,
				Math.sin(angle) * flat,
				z
			];
		}
		/** Three square axes, the first within `lean` of lying across the spin axis: it sweeps round as the rock rolls. */
		frame(lean) {
			return this.axes(this.between(-lean, lean));
		}
		/** Three square axes, the first within `lean` of the spin axis: the rock rolls about its own length, like a log. */
		axle(lean) {
			return this.axes(Math.PI / 2 - this.between(0, lean));
		}
		/** The first axis stands `tilt` up from lying across the spin axis. */
		axes(tilt) {
			const angle = this.random() * TAU;
			const a = [
				Math.cos(angle) * Math.cos(tilt),
				Math.sin(angle) * Math.cos(tilt),
				Math.sin(tilt)
			];
			const b = unit(cross(a, [
				0,
				0,
				1
			]));
			const c = cross(a, b);
			const roll = this.random() * TAU;
			return [
				a,
				mix3(b, Math.cos(roll), c, Math.sin(roll), a, 0),
				mix3(b, -Math.sin(roll), c, Math.cos(roll), a, 0)
			];
		}
		face(n, d, tag = this.random()) {
			return {
				n: unit(n),
				d,
				tag
			};
		}
		/** A face through `at` with normal `n`. */
		through(n, at, tag = this.random()) {
			const normal = unit(n);
			return {
				n: normal,
				d: dot(normal, at),
				tag
			};
		}
		block(axis, faces) {
			const block = {
				axis: [...axis],
				faces
			};
			this.blocks.push(block);
			return block;
		}
		/** A box round `at` along `frame`, `half` each way, its faces askew by up to `skew`. */
		box(at, frame, half, skew) {
			const faces = [];
			for (let k = 0; k < 3; k++) {
				const along = frame[k];
				const u = frame[(k + 1) % 3];
				const v = frame[(k + 2) % 3];
				for (const side of [1, -1]) {
					const n = mix3(along, side, u, this.between(-skew, skew), v, this.between(-skew, skew));
					const reach = half[k] * side;
					faces.push(this.through(n, mix3(along, reach, at, 1, at, 0)));
				}
			}
			return this.block(frame[0], faces);
		}
		/** A boulder of about `sides` faces round `at`. */
		boulder(at, radius, sides, tag = 0) {
			const faces = [];
			const turn = this.random() * TAU;
			for (let i = 0; i < sides; i++) {
				const z = 1 - 2 * (i + .5) / sides;
				const angle = turn + i * 2.39996;
				const flat = Math.sqrt(1 - z * z);
				const n = unit([
					Math.cos(angle) * flat + this.between(-.22, .22),
					Math.sin(angle) * flat + this.between(-.22, .22),
					z + this.between(-.22, .22)
				]);
				faces.push({
					n,
					d: dot(n, at) + radius * this.between(.8, 1.02),
					tag: tag + this.random() * .99
				});
			}
			return this.block(unit(at[0] === 0 && at[1] === 0 ? [
				1,
				0,
				.2
			] : at), faces);
		}
		/** A spar through `at` along `way`, pointed at both ends `reach` out, `wide` and `thin` half across. */
		spar(at, way, reach, wide, thin) {
			const axis = unit(way);
			const side = unit(cross(axis, this.direction()));
			const over = cross(axis, side);
			const faces = [];
			const turn = this.random() * TAU;
			for (const [k, half] of [
				wide,
				thin,
				wide,
				wide,
				thin
			].entries()) {
				const angle = turn + k / 5 * TAU + this.between(-.16, .16);
				const out = mix3(side, Math.cos(angle), over, Math.sin(angle), axis, this.between(-.07, .07));
				faces.push(this.through(out, mix3(out, half * this.between(.9, 1.08), at, 1, at, 0)));
			}
			for (const end of [1, -1]) {
				const tip = mix3(axis, end * reach, at, 1, at, 0);
				const start = this.random() * TAU;
				for (let k = 0; k < 3; k++) {
					const angle = start + k / 3 * TAU + this.between(-.3, .3);
					const out = mix3(axis, end * (k === 0 ? this.between(.35, .5) : this.between(.6, .95)), side, Math.cos(angle), over, Math.sin(angle));
					faces.push(this.through(out, tip));
				}
			}
			return this.block(axis, faces);
		}
		/** A prism from `heel` behind the centre to a point at `tip`, `wide` and `thin` half across. */
		prism(tip, heel, wide, thin) {
			const axis = unit(tip);
			const side = unit(cross(axis, this.direction()));
			const over = cross(axis, side);
			const taper = this.between(.06, .16);
			const faces = [];
			const turn = this.between(-.3, .3);
			for (const [k, reach] of [
				wide,
				thin,
				wide,
				thin
			].entries()) {
				const angle = turn + k * Math.PI / 2 + this.between(-.2, .2);
				const out = mix3(side, Math.cos(angle), over, Math.sin(angle), axis, taper);
				faces.push(this.face(out, reach * this.between(.9, 1.1) + .02));
			}
			const start = this.random() * TAU;
			for (let k = 0; k < 3; k++) {
				const angle = start + k / 3 * TAU + this.between(-.3, .3);
				const steep = k === 0 ? this.between(.3, .45) : this.between(.55, .85);
				faces.push(this.through(mix3(axis, steep, side, Math.cos(angle), over, Math.sin(angle)), tip));
			}
			faces.push(this.face(mix3(axis, -1, side, 0, over, 0), heel));
			return this.block(axis, faces);
		}
	};
	/** An ice slab's breadth and thickness, against its length. */
	var SLIM = .84;
	/** Ice: long slabs cleaved along one grain, stepped, slipped, sheared at the ends and split. */
	function cutIce(cut) {
		cut.long = true;
		const family = cut.pick(5);
		const frame = cut.random() < .6 ? cut.axle(.35) : cut.frame(.5);
		const [long, broad, stack] = frame;
		const worn = [1, -1].flatMap((side) => [1, -1].map((up) => cut.face(mix3(broad, side * cut.between(.7, 1.1), stack, up, long, 0), cut.between(.62, .69))));
		const hand = cut.random() < .5 ? 1 : -1;
		const bevels = [
			{
				end: 1,
				side: hand,
				tilt: cut.between(.75, 1),
				d: cut.between(.76, .84)
			},
			{
				end: 1,
				side: -hand,
				tilt: cut.between(.3, .55),
				d: cut.between(.88, .95)
			},
			{
				end: -1,
				side: -hand,
				tilt: cut.between(.6, .9),
				d: cut.between(.78, .86)
			},
			{
				end: -1,
				side: hand,
				tilt: cut.between(.15, .45),
				d: cut.between(.86, .94)
			}
		];
		const slab = (from, to, slipLong, low, high) => {
			const at = mix3(stack, SLIM * (from + to) / 2, long, slipLong, broad, SLIM * (low + high) / 2);
			const half = [
				1.4,
				SLIM * (high - low) / 2,
				SLIM * (to - from) / 2
			];
			const block = cut.box(at, frame, half, .03);
			block.faces.splice(0, 2);
			for (const { end, side, tilt, d } of bevels) {
				const n = mix3(long, end * Math.cos(tilt), broad, side * Math.sin(tilt), stack, cut.between(-.16, .16));
				block.faces.push(cut.face(n, d + end * slipLong * Math.cos(tilt) - cut.between(0, .05)));
			}
			block.faces.push(...worn.map(({ n, d }) => cut.face(n, d)));
			return block;
		};
		if (family === 0) {
			const a = cut.between(-.34, -.2);
			const b = cut.between(.16, .34);
			slab(-.76, a, hand * cut.between(.08, .18), -.5, cut.between(.4, .6));
			slab(a - .02, b + .02, 0, -.74, .76);
			slab(b, .74, -hand * cut.between(.1, .22), cut.between(-.62, -.4), .46);
		} else if (family === 1) {
			const way = cut.between(.16, .3) * hand;
			for (const side of [1, -1]) slab(-.8, .8, 0, -.78, .76).faces.push(cut.face(mix3(broad, -side, long, way - side * .1, stack, .12), side * -.02 - .03));
			slab(-.46, .4, 0, -.42, .44);
		} else if (family === 2) {
			slab(-.74, .3, 0, -.76, .7);
			const lean = unit(mix3(stack, 1, broad, -.55 * hand, long, cut.between(-.2, .2)));
			const across = unit(cross(lean, long));
			cut.box(mix3(lean, .42, long, .08, broad, 0), [
				unit(cross(across, lean)),
				across,
				lean
			], [
				.78,
				.36,
				.34
			], .08);
		} else if (family === 3) {
			let from = -.76;
			for (let i = 0; i < 4; i++) {
				const thick = cut.between(.34, .42);
				const inset = Math.max(0, i - .6) * cut.between(.14, .2);
				slab(from, from + thick, hand * (.1 - i * .08), -.78 + inset, .76 - inset * .3);
				from += thick - .01;
			}
		} else {
			slab(-.42, .44, 0, -.78, .8);
			const askew = cut.between(1.1, 1.4) * hand;
			const over = unit(mix3(stack, Math.cos(askew), broad, Math.sin(askew), long, .12));
			const flat = unit(cross(over, long));
			cut.box([
				0,
				0,
				0
			], [
				unit(cross(flat, over)),
				flat,
				over
			], [
				.54,
				.8,
				.3
			], .06);
		}
	}
	/** Metal: a square block stepped with plates on every side, right angles all the way. */
	function cutMetal(cut) {
		const family = cut.pick(5);
		const frame = cut.frame(.6);
		const skew = .015;
		const box = (at, half, axes = frame) => cut.box(mix3(axes[0], at[0], axes[1], at[1], axes[2], at[2]), axes, half, skew);
		const bar = (k, low, high, u, v, slip) => {
			const at = [
				0,
				0,
				0
			];
			const half = [
				0,
				0,
				0
			];
			at[k] = (high - low) / 2;
			half[k] = (high + low) / 2;
			half[(k + 1) % 3] = u;
			half[(k + 2) % 3] = v;
			at[(k + 1) % 3] = cut.between(-slip, slip);
			at[(k + 2) % 3] = cut.between(-slip, slip);
			box(at, half);
		};
		if (family === 0) {
			box([
				0,
				0,
				0
			], [
				.6,
				.6,
				.6
			]);
			for (let k = 0; k < 3; k++) bar(k, cut.between(.76, .86), cut.between(.76, .86), cut.between(.34, .46), .42, .1);
		} else if (family === 1) {
			box([
				.36,
				.16,
				.06
			], [
				.44,
				.56,
				.62
			]);
			box([
				-.38,
				-.14,
				-.04
			], [
				.44,
				.58,
				.58
			]);
			bar(1, .8, .82, .42, .4, .06);
			bar(2, .82, .8, .44, .36, .06);
		} else if (family === 2) {
			box([
				0,
				0,
				0
			], [
				.54,
				.54,
				.54
			]);
			bar(0, .88, .86, .36, .3, .05);
			bar(1, .86, .88, .3, .38, .05);
			bar(2, .88, .88, .38, .32, .05);
		} else if (family === 3) {
			const slip = () => cut.between(-.14, .14);
			box([
				slip(),
				slip(),
				-.58
			], [
				.5,
				.56,
				.22
			]);
			box([
				slip() * .5,
				slip() * .5,
				-.14
			], [
				.7,
				.66,
				.22
			]);
			box([
				slip(),
				slip(),
				.28
			], [
				.56,
				.7,
				.2
			]);
			box([
				slip(),
				slip(),
				.6
			], [
				.44,
				.42,
				.22
			]);
			bar(0, .78, .78, .4, .3, .05);
		} else {
			box([
				0,
				0,
				0
			], [
				.6,
				.58,
				.62
			]);
			const angle = cut.between(.6, .95);
			const u = mix3(frame[0], Math.cos(angle), frame[1], Math.sin(angle), frame[2], 0);
			const v = mix3(frame[0], -Math.sin(angle), frame[1], Math.cos(angle), frame[2], 0);
			box([
				0,
				0,
				cut.between(-.2, .2)
			], [
				.84,
				.42,
				.34
			], [
				u,
				v,
				frame[2]
			]);
			bar(2, .84, .8, .4, .36, .08);
			bar(1, .8, .78, .36, .3, .08);
		}
	}
	/** Rubble: boulders fused in a lump round a burning core. */
	function cutRubble(cut) {
		const family = cut.pick(5);
		const lump = (toward, reach, radius) => {
			const u = unit(toward);
			cut.boulder([
				u[0] * reach,
				u[1] * reach,
				u[2] * reach
			], radius, 10);
		};
		cut.boulder([
			0,
			0,
			0
		], .6, 12, 1);
		const [a, b, c] = family === 1 || family === 2 ? cut.axle(.4) : cut.frame(.4);
		const spread = (count, reach, radius) => {
			const turn = cut.random() * TAU;
			for (let i = 0; i < count; i++) {
				const z = 1 - 2 * (i + .5) / count;
				const angle = turn + i * 2.39996 + cut.between(-.25, .25);
				const flat = Math.sqrt(1 - z * z);
				lump(mix3(a, Math.cos(angle) * flat, b, Math.sin(angle) * flat, c, z), reach(), radius());
			}
		};
		if (family === 0) {
			lump(a, .2, .8);
			lump(mix3(a, -1, b, .5, c, .2), .55, .44);
			lump(mix3(a, -.7, b, -.8, c, -.3), .58, .42);
			lump(mix3(a, -.5, b, .1, c, 1), .6, .4);
			lump(mix3(a, -.4, b, .3, c, -1), .58, .42);
		} else if (family === 1) {
			lump(a, .36, .66);
			lump(mix3(a, -1, b, .15, c, 0), .4, .62);
			lump(mix3(b, 1, c, .3, a, .1), .56, .44);
			lump(mix3(b, -.8, c, -.7, a, -.1), .56, .44);
		} else if (family === 2) spread(8, () => cut.between(.52, .6), () => cut.between(.4, .5));
		else if (family === 3) spread(5, () => cut.between(.4, .5), () => cut.between(.5, .62));
		else {
			cut.boulder([
				0,
				0,
				0
			], .92, 13).faces.push(cut.face(b, .5), cut.face(mix3(b, -1, a, .3, c, 0), .56));
			lump(mix3(b, 1, a, .4, c, .3), .6, .4);
			lump(mix3(b, -1, a, .6, c, -.3), .6, .4);
			lump(mix3(b, -.9, a, -.8, c, .2), .58, .42);
		}
	}
	/** Crystal: a few bold spars grown through and out of each other, gaps between their points. */
	function cutCrystal(cut) {
		cut.long = true;
		const family = cut.pick(5);
		const [a, b, c] = family === 1 || family === 2 ? cut.axle(.35) : cut.frame(.4);
		const grow = (toward, reach, wide) => {
			const u = unit(toward);
			const thin = wide * cut.between(.75, .95);
			cut.prism([
				u[0] * reach,
				u[1] * reach,
				u[2] * reach
			], .25, wide, thin);
		};
		if (family === 0) {
			cut.boulder([
				0,
				0,
				0
			], .55, 9, 1);
			const turn = cut.random() * TAU;
			for (let i = 0; i < 10; i++) {
				const up = 1 - 2 * (i + .5) / 10;
				const angle = turn + i * 2.39996 + cut.between(-.2, .2);
				const flat = Math.sqrt(1 - up * up);
				const small = i % 3 === 1;
				grow(mix3(b, Math.cos(angle) * flat, c, Math.sin(angle) * flat, a, up), small ? .82 : 1, small ? .24 : cut.between(.32, .4));
			}
		} else if (family === 1) {
			const turn = cut.random() * TAU;
			for (const [i, slip] of [
				.08,
				-.16,
				.2
			].entries()) {
				const angle = turn + i / 3 * TAU + cut.between(-.2, .2);
				const at = mix3(b, Math.cos(angle) * .34, c, Math.sin(angle) * .34, a, slip);
				const lean = mix3(a, 1, b, cut.between(-.16, .16), c, cut.between(-.16, .16));
				cut.spar(at, lean, .98 - Math.abs(slip) * .6, .38, .32);
				grow(mix3(b, Math.cos(angle + 1), c, Math.sin(angle + 1), a, slip * 3), .8, .25);
			}
		} else if (family === 2) {
			cut.spar([
				0,
				0,
				0
			], a, 1, .46, .38);
			const turn = cut.random() * TAU;
			for (let i = 0; i < 6; i++) {
				const angle = turn + i / 6 * TAU + cut.between(-.2, .2);
				const up = i % 2 ? cut.between(-.1, .25) : cut.between(.5, .95);
				const reach = i % 2 ? cut.between(.84, .94) : cut.between(.9, .98);
				grow(mix3(b, Math.cos(angle), c, Math.sin(angle), a, up), reach, .27);
			}
		} else if (family === 3) {
			const shell = cut.boulder([
				a[0] * -.2,
				a[1] * -.2,
				a[2] * -.2
			], .72, 10, 1);
			shell.axis = a;
			shell.faces.push(cut.face(a, 0, 1.5));
			const turn = cut.random() * TAU;
			grow(a, 1, .38);
			for (let i = 0; i < 7; i++) {
				const angle = turn + i / 7 * TAU + cut.between(-.2, .2);
				const out = i % 2 ? cut.between(.7, 1) : cut.between(1.6, 3);
				grow(mix3(a, 1, b, Math.cos(angle) * out, c, Math.sin(angle) * out), i % 2 ? .86 : 1, .29);
			}
			grow(mix3(a, -1, b, Math.cos(turn) * .7, c, Math.sin(turn) * .7), 1, .27);
		} else {
			const turn = cut.random() * TAU;
			for (const [i, reach] of [
				1,
				.98,
				.9
			].entries()) {
				const angle = turn + i / 3 * Math.PI + cut.between(-.15, .15);
				const way = mix3(b, Math.cos(angle), c, Math.sin(angle), a, cut.between(-.2, .2));
				cut.spar([
					0,
					0,
					0
				], way, reach, .34, .3);
			}
			cut.spar([
				0,
				0,
				0
			], mix3(a, 1, b, .3, c, -.2), .94, .36, .32);
			grow(mix3(a, 1, b, -.9, c, .5), .82, .24);
			grow(mix3(a, -1, b, -.6, c, -.8), .82, .24);
		}
	}
	/** A rock with no mineral: a plain, evenly broken stone. */
	function cutPlain(cut) {
		cut.boulder([
			0,
			0,
			0
		], .96, 15);
		const [a, b] = cut.frame(.5);
		cut.boulder([
			a[0] * .3,
			a[1] * .3,
			a[2] * .3
		], .7, 9);
		cut.boulder([
			b[0] * -.4,
			b[1] * -.4,
			b[2] * -.4
		], .6, 9);
	}
	var CUTS = {
		[ROCK_MINERAL.plain]: cutPlain,
		[ROCK_MINERAL.ice]: cutIce,
		[ROCK_MINERAL.metal]: cutMetal,
		[ROCK_MINERAL.rubble]: cutRubble,
		[ROCK_MINERAL.crystal]: cutCrystal,
		[ROCK_MINERAL.slag]: cutRubble
	};
	/** Keep the part of a 3D polygon where n · p <= d. */
	function clipped(points, n, d) {
		const out = [];
		const count = points.length;
		for (let k = 0; k < count; k += 3) {
			const ax = points[k];
			const ay = points[k + 1];
			const az = points[k + 2];
			const m = (k + 3) % count;
			const bx = points[m];
			const by = points[m + 1];
			const bz = points[m + 2];
			const a = d - (n[0] * ax + n[1] * ay + n[2] * az);
			const b = d - (n[0] * bx + n[1] * by + n[2] * bz);
			if (a >= 0) out.push(ax, ay, az);
			if (a > 0 !== b > 0 && a !== b) {
				const t = a / (a - b);
				out.push(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
			}
		}
		return out;
	}
	/** The sides of a convex block; a plane that shows nowhere has none. */
	function sidesOf(faces) {
		const sides = [];
		for (const face of faces) {
			const { n, d } = face;
			const u = unit(cross(n, Math.abs(n[2]) < .8 ? [
				0,
				0,
				1
			] : [
				1,
				0,
				0
			]));
			const v = cross(n, u);
			let points = [];
			for (const [s, t] of [
				[1, 1],
				[-1, 1],
				[-1, -1],
				[1, -1]
			]) points.push(...mix3(n, d, u, s * 4, v, t * 4));
			for (const other of faces) if (other !== face && points.length > 0) points = clipped(points, other.n, other.d);
			if (points.length >= 9) sides.push({
				...face,
				points
			});
		}
		return sides;
	}
	/** Corners past the hit size are chopped off flat, which leaves a small facet there; a `long` rock keeps its reach. */
	function chopped(block, random, long) {
		let sides = sidesOf(block.faces);
		for (let round = 0; round < 14; round++) {
			let far = 1.001;
			let at = null;
			for (const { points } of sides) for (let k = 0; k < points.length; k += 3) {
				const reach = Math.hypot(points[k], points[k + 1], points[k + 2]);
				if (reach > far) {
					far = reach;
					at = [
						points[k],
						points[k + 1],
						points[k + 2]
					];
				}
			}
			if (!at) break;
			const tag = sides[0].tag >= 1 ? 1 : 0;
			block.faces.push({
				n: unit([
					at[0] + (random() - .5) * .6,
					at[1] + (random() - .5) * .6,
					at[2] + (random() - .5) * .6
				]),
				d: (long ? .94 : .86) + random() * .05,
				tag: tag + random() * .99
			});
			sides = sidesOf(block.faces);
		}
		return sides;
	}
	var AZIMUTHS = 72;
	/** Poses the fit looks at: a full roll about the spin axis. */
	var ROLLS = 24;
	var FIT_PASSES = 7;
	/** Fitted this much above the floor, so a pose between two rolls stays inside the band too. */
	var FIT_MARGIN = .012;
	/** No cleft goes deeper than this. */
	var CLEFT_FLOOR = .5;
	/** One view's outline: every part's, the farthest. */
	var profile = new Float64Array(AZIMUTHS);
	/** The outline of one convex part over a full roll: its radius per roll and azimuth. */
	function rollOutline(sides, poses) {
		const outline = new Float64Array(poses.length * AZIMUTHS);
		for (const [roll, q] of poses.entries()) {
			const radii = outline.subarray(roll * AZIMUTHS, (roll + 1) * AZIMUTHS);
			for (const { points, n } of sides) {
				if (turned(q, n[0], n[1], n[2])[2] <= 0) continue;
				const corner = (k) => {
					const [x, y] = turned(q, points[k], points[k + 1], points[k + 2]);
					return [
						x,
						y,
						Math.atan2(y, x) / TAU * AZIMUTHS
					];
				};
				let before = corner(points.length - 3);
				for (let k = 0; k < points.length; k += 3) {
					const at = corner(k);
					noteEdge(radii, before, at);
					before = at;
				}
			}
		}
		return outline;
	}
	var COS = Float64Array.from({ length: AZIMUTHS }, (_, k) => Math.cos(k / AZIMUTHS * TAU));
	var SIN = Float64Array.from({ length: AZIMUTHS }, (_, k) => Math.sin(k / AZIMUTHS * TAU));
	/** Every direction that crosses the edge from a to b, at azimuths `from` and `to`, reaches at least that far. */
	function noteEdge(radii, [ax, ay, from], [bx, by, to]) {
		let sweep = to - from;
		sweep -= Math.round(sweep / AZIMUTHS) * AZIMUTHS;
		const low = sweep < 0 ? from + sweep : from;
		const last = Math.floor(low + Math.abs(sweep));
		const turn = ax * by - ay * bx;
		for (let k = Math.ceil(low); k <= last; k++) {
			const slot = (k + 144) % AZIMUTHS;
			const across = COS[slot] * (by - ay) - SIN[slot] * (bx - ax);
			const reach = Math.abs(across) < 1e-9 ? 0 : turn / across;
			if (reach > radii[slot]) radii[slot] = reach;
		}
	}
	var REACH_STEPS = Math.floor(CLEFT_REACH / TAU * AZIMUTHS);
	/** The outline at azimuth `k` as a shot sees it: a cleft closes over when its lips are near. */
	function closedAt(k) {
		const own = profile[k];
		if (own < CLEFT_FLOOR) return own;
		let before = own;
		let after = own;
		for (let step = 1; step <= REACH_STEPS; step++) {
			before = Math.max(before, profile[(k + AZIMUTHS - step) % AZIMUTHS]);
			after = Math.max(after, profile[(k + step) % AZIMUTHS]);
		}
		return Math.min(before, after);
	}
	/** Fit a body to the band at every roll; returns its parts and how far short it still falls. */
	function fitted(cut, lean) {
		const parts = cut.blocks.map((block) => chopped(block, cut.random, cut.long));
		const poses = Array.from({ length: ROLLS }, (_, roll) => turnBoth(lean, turnAbout([
			0,
			0,
			1
		], roll / ROLLS * TAU)));
		const outlines = parts.map((sides) => rollOutline(sides, poses));
		const floor = cut.floor + FIT_MARGIN;
		let near = 0;
		for (let pass = 0; pass < FIT_PASSES; pass++) {
			near = 1;
			const grown = /* @__PURE__ */ new Set();
			for (const [roll, q] of poses.entries()) {
				for (let k = 0; k < AZIMUTHS; k++) {
					let reach = 0;
					for (const outline of outlines) reach = Math.max(reach, outline[roll * AZIMUTHS + k]);
					profile[k] = reach;
				}
				let worst = floor;
				let at = -1;
				for (let k = 0; k < AZIMUTHS; k++) {
					const reach = closedAt(k);
					if (reach < worst) {
						worst = reach;
						at = k;
					}
				}
				near = Math.min(near, worst);
				if (at >= 0) {
					const angle = at / AZIMUTHS * TAU;
					const goal = floor + .004;
					const v = unturned(q, Math.cos(angle) * goal, Math.sin(angle) * goal, 0);
					grown.add(raise(cut.blocks, v));
				}
			}
			if (grown.size === 0) break;
			for (const index of grown) {
				const sides = chopped(cut.blocks[index], cut.random, cut.long);
				parts[index] = sides;
				outlines[index] = rollOutline(sides, poses);
			}
		}
		return {
			parts,
			near
		};
	}
	/** Move the faces of the block nearest to holding `v` out until it does, never the dark core's; returns which block. */
	function raise(blocks, v) {
		let best = 0;
		let least = Number.POSITIVE_INFINITY;
		for (const [index, { faces }] of blocks.entries()) {
			if (faces[0].tag >= 1) continue;
			let short = 0;
			for (const { n, d } of faces) short = Math.max(short, dot(n, v) - d);
			if (short < least) {
				least = short;
				best = index;
			}
		}
		for (const face of blocks[best].faces) face.d = Math.max(face.d, dot(face.n, v));
		return best;
	}
	var CUT_ATTEMPTS = 3;
	/** Cut an intact rock: the first seeded cut that fits the band, else the closest. */
	function cutRock(seed, mineral) {
		const shape = CUTS[mineral];
		if (!shape) throw new Error(`No rock cut for mineral ${mineral}`);
		const lean = rockLean(seed);
		let best = null;
		let bestNear = 0;
		let floor = 1;
		for (let attempt = 0; attempt < CUT_ATTEMPTS && bestNear < floor; attempt++) {
			let salt = attempt * 1009;
			const cut = new BodyCutter(() => rockHash(seed, salt++));
			shape(cut);
			floor = cut.floor;
			const { parts, near } = fitted(cut, lean);
			const count = parts.reduce((sum, sides) => sum + 1 + sides.length, 0);
			if (near > bestNear && count <= 168) {
				bestNear = near;
				best = {
					parts,
					axes: cut.blocks.map((block) => block.axis)
				};
			}
		}
		if (!best) throw new Error(`No rock cut for seed ${seed}, mineral ${mineral}`);
		return best;
	}
	var BITE_SALT = 4e4;
	var SNAP_SALT = 41e3;
	/** Points gone from a crystal at each damage stage. */
	var CRYSTAL_SNAPPED = [
		0,
		3,
		6,
		9
	];
	/** Where each lost chunk sat, round from the side the rock was first struck, and how far fore or aft. */
	var BITES = [
		{
			round: 0,
			lean: 0
		},
		{
			round: 2.3,
			lean: .5
		},
		{
			round: -1.7,
			lean: -.5
		}
	];
	/** Body direction of the chunk lost at damage stage `bite` + 1 of a rock first struck along `struck`. */
	function rockBite(seed, bite, struck) {
		const { round, lean } = BITES[bite];
		const angle = round + (rockHash(seed, 39999 - bite) - .5) * .5;
		const [x, y, z] = struck;
		return unit([
			x * Math.cos(angle) - y * Math.sin(angle),
			x * Math.sin(angle) + y * Math.cos(angle),
			z + lean
		]);
	}
	/** How far from the centre a rock's outermost block ends along `way`. */
	function surfaceAlong(parts, way) {
		let far = 0;
		for (const sides of parts) {
			let enter = 0;
			let leave = Number.POSITIVE_INFINITY;
			for (const { n, d } of sides) {
				const rise = dot(n, way);
				if (rise > 0) leave = Math.min(leave, d / rise);
				else if (rise < 0) enter = Math.max(enter, d / rise);
				else if (d < 0) leave = 0;
			}
			if (enter < leave) far = Math.max(far, leave);
		}
		return far;
	}
	/** A three-sided pit driven in along `way` to `depth` from the centre: the space it takes away. */
	function bitePlanes(way, depth, spread, hash) {
		const side = unit(cross(way, Math.abs(way[2]) < .8 ? [
			0,
			0,
			1
		] : [
			1,
			0,
			0
		]));
		const over = cross(way, side);
		const apex = [
			way[0] * depth,
			way[1] * depth,
			way[2] * depth
		];
		const turn = hash(0) * TAU;
		return [
			0,
			1,
			2
		].map((k) => {
			const angle = turn + k / 3 * TAU + (hash(1 + k) - .5) * .7;
			const open = spread * (.8 + .5 * hash(4 + k));
			const n = unit(mix3(mix3(side, Math.cos(angle), over, Math.sin(angle), way, 0), Math.cos(open), way, -Math.sin(open), way, 0));
			return {
				n,
				d: dot(n, apex),
				tag: 2 + hash(8 + k) * .99
			};
		});
	}
	/** Lay a rock's bites and blocks out as rows. */
	function rows(bites, blocks) {
		const out = [];
		const put = (header, axis, faces) => {
			out.push(...axis, header);
			for (const { n, d, tag } of faces) {
				const scale = 1 + tag;
				out.push(n[0] * scale, n[1] * scale, n[2] * scale, d * scale);
			}
		};
		for (const faces of bites) put(BITE_HEADER, [
			0,
			0,
			1
		], faces);
		for (const { axis, faces } of blocks) put(BLOCK_HEADER, axis, faces);
		const count = out.length / 4;
		if (count > 208) throw new Error(`A rock body holds at most 208 rows, this one has ${count}`);
		return {
			rows: Float32Array.from(out),
			count
		};
	}
	/**
	* The body of a rock that has lost `stage` chunks: the first where it was
	* struck, the rest round it, each a jagged pit through the outline with walls
	* that glow. A crystal loses the points nearest the struck side as well.
	*/
	function rockBody(cut, seed, mineral, stage, struck) {
		const blocks = cut.parts.map((faces, i) => ({
			axis: cut.axes[i],
			faces: [...faces]
		}));
		const bites = [];
		for (let i = 0; i < stage; i++) {
			const hash = (salt) => rockHash(seed, BITE_SALT + i * 40 + salt);
			const way = rockBite(seed, i, struck);
			const depth = Math.max(.2, surfaceAlong(cut.parts, way) - .34 - .08 * hash(20));
			bites.push(bitePlanes(way, depth, .88, hash));
		}
		if (mineral === ROCK_MINERAL.crystal && stage > 0) {
			const points = blocks.filter(({ faces }) => faces[0].tag < 1).map((block) => ({
				block,
				off: -dot(block.axis, struck)
			})).sort((a, b) => a.off - b.off);
			for (const [i, { block }] of points.slice(0, CRYSTAL_SNAPPED[stage]).entries()) {
				const { axis, faces } = block;
				const hash = (salt) => rockHash(seed, SNAP_SALT + i * 9 + salt);
				const n = unit([
					axis[0] + (hash(0) - .5) * .7,
					axis[1] + (hash(1) - .5) * .7,
					axis[2] + (hash(2) - .5) * .7
				]);
				faces.push({
					n,
					d: .5 + .22 * hash(3),
					tag: 2 + hash(4) * .99
				});
			}
		}
		return rows(bites, blocks);
	}
	/** A splinter of a broken rock. Debris has no hit size, so it is as long and jagged as it likes. */
	function shardBody(seed, mineral) {
		let salt = 0;
		const cut = new BodyCutter(() => rockHash(seed, salt++));
		if (mineral === ROCK_MINERAL.crystal) cut.prism([
			.98,
			0,
			0
		], .86, .3, .24);
		else if (mineral === ROCK_MINERAL.ice) cut.box([
			0,
			0,
			0
		], AXES, [
			1.2,
			.42,
			.2
		], .12).faces.push(cut.face([
			1,
			cut.between(.5, 1),
			.1
		], .6), cut.face([
			-1,
			cut.between(-1, .6),
			.2
		], .62));
		else if (mineral === ROCK_MINERAL.metal) cut.box([
			0,
			0,
			0
		], AXES, [
			.8,
			.52,
			.3
		], .1).faces.push(cut.face([
			1,
			.9,
			cut.between(-.4, .4)
		], cut.between(.6, .75)));
		else cut.boulder([
			0,
			0,
			0
		], .72, 8);
		const [block] = cut.blocks;
		return rows([], [{
			axis: block.axis,
			faces: chopped(block, cut.random, cut.long)
		}]);
	}
	var AXES = [
		[
			1,
			0,
			0
		],
		[
			0,
			1,
			0
		],
		[
			0,
			0,
			1
		]
	];
	/**
	* A mirror rock: bolts bounce off the very polygon its offsets draw, so it is
	* that polygon stood upright, with plates on top. It turns flat, never rolls.
	*/
	function mirrorBody(seed, offsets) {
		let salt = 0;
		const cut = new BodyCutter(() => rockHash(seed, salt++));
		const count = offsets.length;
		const corner = (k) => {
			const angle = k % count / count * TAU;
			const reach = offsets[k % count];
			return [Math.cos(angle) * reach, Math.sin(angle) * reach];
		};
		for (let k = 0; k < count; k++) {
			const [ax, ay] = corner(k);
			const [bx, by] = corner(k + 1);
			const out = unit([
				by - ay,
				ax - bx,
				0
			]);
			const chamfer = [
				out[0] * .8,
				out[1] * .8,
				1
			];
			cut.block([
				out[1],
				-out[0],
				0
			], [
				cut.through(out, [
					ax,
					ay,
					0
				]),
				cut.through([
					ay,
					-ax,
					0
				], [
					ax,
					ay,
					0
				]),
				cut.through([
					-by,
					bx,
					0
				], [
					bx,
					by,
					0
				]),
				cut.through(chamfer, [
					ax * .82,
					ay * .82,
					.42
				]),
				cut.face([
					cut.between(-.2, .2),
					cut.between(-.2, .2),
					1
				], cut.between(.4, .5)),
				cut.face([
					0,
					0,
					-1
				], .4)
			]);
		}
		for (const [x, y, half, high] of [[
			-.16,
			-.2,
			.38,
			.62
		], [
			.3,
			.26,
			.26,
			.56
		]]) cut.box([
			x,
			y,
			.2
		], AXES, [
			half,
			half * .8,
			high - .2
		], .05);
		return rows([], cut.blocks.map((block) => ({
			axis: block.axis,
			faces: block.faces
		})));
	}
	// ../basewt/src/rendering/scene/rockForms.ts
	/**
	* Every rock body in use, turned to the way it faces this frame. A body is a
	* few convex blocks and the bites out of them (`rockBodies.ts`); seen from
	* above, each plane of it is a slope over the view's (x, y), so at every pixel
	* a block spans from the highest of the planes that face away to the lowest of
	* those that face the viewer, and the rock's surface is the highest block
	* there. Where no block spans anything there is no rock.
	*
	* The WebGL2 rock shader keeps each body as one texture row, turns its planes
	* itself and finds the height, the face and the distance to its edges at every
	* pixel (`ROCK_FORM_GLSL`). It walks only the planes its grid cell lists: those
	* lists hold for a small turn either way (`LIST_TURN`), then are written again.
	* The Canvas 2D twin and the title stage draw the same planes as polygons
	* (`rockFacets.ts`).
	*/
	/**
	* For each cell of a grid laid over the view of the rock, a list of the rows
	* that can show or meet another within it: a pixel tests about ten planes, not
	* a hundred. A list holds row numbers, three to a float, up to `END_MARK`; each
	* bite's and block's header comes before its own planes. Its last place holds how
	* deep the cell's middle lies inside the outline, in `DEPTH_STEP`s.
	*/
	var GRID = 12;
	/** The grid covers this far out from the centre; beyond it the border cells serve. */
	var GRID_REACH = 1.1;
	var LIST_TEXELS = 6;
	var LIST_ENTRIES = 71;
	var END_MARK = 255;
	var DEPTH_STEP = .005;
	/** A plane nearer edge-on than this counts as this steep. */
	var STEEPEST = .004;
	/** Lists hold while a rock turns up to this far (radians) from where they were written. */
	var LIST_TURN = .075;
	/** Past this share of it they may be written again, a few a frame. */
	var EARLY_TURN = .6;
	var EARLY_LISTS = 2;
	/** An edge farther than this from a pixel adds nothing to it: past every seam, cleft and soft shadow edge. */
	var EDGE_REACH = .17;
	/** A body of one block this small is listed whole in every cell: it may turn any way. */
	var WHOLE_ROWS = 24;
	/** Bites and blocks one pixel can lie over: a list that names more keeps the last place for the rest. */
	var SPANS = 12;
	/** Texels per form: the body's rows, then the grid's lists. */
	var ROCK_FORM_TEXELS = 1072;
	function posed(body, turn) {
		const { rows, count } = body;
		const slopes = new Float32Array(count * 3);
		const facing = new Uint8Array(count);
		for (let i = 0; i < count; i++) {
			const o = i * 4;
			const d = rows[o + 3];
			if (d >= 1e3) {
				facing[i] = 2;
				continue;
			}
			const n = turned(turn, rows[o], rows[o + 1], rows[o + 2]);
			const front = n[2] > 0;
			const z = front ? Math.max(n[2], STEEPEST) : Math.min(n[2], -.004);
			slopes[i * 3] = -n[0] / z;
			slopes[i * 3 + 1] = -n[1] / z;
			slopes[i * 3 + 2] = d / z;
			facing[i] = front ? 1 : 0;
		}
		return {
			body,
			turn: [...turn],
			slopes,
			facing
		};
	}
	var spans = Array.from({ length: 40 }, () => ({
		header: 0,
		end: 0,
		top: 0,
		topRow: 0,
		low: 0,
		lowRow: 0,
		rim: 0,
		rimNear: 0,
		rimFar: 0
	}));
	/** Squared difference of two rows' slopes. */
	function apart(slopes, a, b) {
		const dx = slopes[a * 3] - slopes[b * 3];
		const dy = slopes[a * 3 + 1] - slopes[b * 3 + 1];
		return dx * dx + dy * dy;
	}
	/** Fill `spans` with every bite and block at view point (x, y); returns how many. */
	function spanAt(form, x, y) {
		const { slopes, facing, body } = form;
		let count = 0;
		let span = spans[0];
		for (let i = 0; i <= body.count; i++) {
			const side = i === body.count ? 2 : facing[i];
			if (side === 2) {
				if (i > 0) {
					span.end = i;
					span.rim = (span.top - span.low) / Math.max(Math.sqrt(apart(slopes, span.topRow, span.lowRow)), .05);
					count += 1;
				}
				span = spans[count];
				span.header = i;
				span.top = 1e6;
				span.low = -1e6;
				span.topRow = i + 1;
				span.lowRow = i + 1;
				continue;
			}
			const h = slopes[i * 3] * x + slopes[i * 3 + 1] * y + slopes[i * 3 + 2];
			if (side === 1) {
				if (h < span.top) {
					span.top = h;
					span.topRow = i;
				}
			} else if (h > span.low) {
				span.low = h;
				span.lowRow = i;
			}
		}
		return count;
	}
	function isBite(form, span) {
		return form.body.rows[span.header * 4 + 3] >= BITE_HEADER;
	}
	/** Height of the surface at view point (x, y): the TypeScript twin of `rockShape`. */
	function sampleRock(form, x, y) {
		const count = spanAt(form, x, y);
		let height = Number.NEGATIVE_INFINITY;
		for (let k = 0; k < count; k++) {
			const span = spans[k];
			if (isBite(form, span)) continue;
			let top = span.top;
			for (let b = 0; b < k; b++) {
				const bite = spans[b];
				if (!isBite(form, bite)) break;
				if (top < bite.top && top > bite.low) top = bite.low;
			}
			if (top > span.low && top > height) height = top;
		}
		return {
			height,
			inside: height > Number.NEGATIVE_INFINITY
		};
	}
	/** Radius of a form's outline along the view direction (cos, sin): the farthest rock that way. */
	function outlineRadius(form, cos, sin) {
		let reach = 1;
		while (reach > .3 && !sampleRock(form, cos * reach, sin * reach).inside) reach -= .02;
		return reach;
	}
	/** No point of a cell lies farther than this from its middle. */
	var CELL_REACH = GRID_REACH / GRID * Math.SQRT2;
	/** Neither the rock nor its soft shadow edge needs a list this far out. */
	var LIST_REACH = 1.2;
	/** A crowded cell tries again with this share of the margin, this often; then its last rows go. */
	var TIGHTER = .7;
	var TIGHTER_TRIES = 10;
	var list = [];
	/** How deep inside the outline the point of `list` lies, clear of every bite; 0 outside or unknown. */
	var listDepth = 0;
	function bittenTop(form, count, span) {
		const shown = {
			span,
			height: span.top,
			row: span.topRow
		};
		for (let b = 0; b < count; b++) {
			const bite = spans[b];
			if (!isBite(form, bite)) break;
			if (shown.height < bite.top && shown.height > bite.low) {
				shown.height = bite.low;
				shown.row = bite.lowRow;
			}
		}
		return shown;
	}
	/**
	* Find the near and far plane of a block or bite whose shared line lies
	* farthest out from view point (x, y), or least far in: `rim` is then the true
	* distance to its outline from inside, and no more than it from outside.
	*/
	function measure(form, span, x, y) {
		const { slopes, facing } = form;
		let least = Number.POSITIVE_INFINITY;
		for (let i = span.header + 1; i < span.end; i++) {
			if (facing[i] !== 1) continue;
			const sx = slopes[i * 3];
			const sy = slopes[i * 3 + 1];
			const h = sx * x + sy * y + slopes[i * 3 + 2];
			for (let j = span.header + 1; j < span.end; j++) {
				if (facing[j] !== 0) continue;
				const fx = slopes[j * 3];
				const fy = slopes[j * 3 + 1];
				const gap = h - (fx * x + fy * y + slopes[j * 3 + 2]);
				const dx = sx - fx;
				const dy = sy - fy;
				const square = gap * Math.abs(gap) / Math.max(dx * dx + dy * dy, .0025);
				if (square < least) {
					least = square;
					span.rimNear = i;
					span.rimFar = j;
				}
			}
		}
		span.rim = Math.sign(least) * Math.sqrt(Math.abs(least));
	}
	/**
	* List, into `list`, every row that bounds its block within `near` of view
	* point (x, y), of the blocks that show or meet what shows within `margin`. Of
	* a block that shows, the faces that meet its own within `margin` count too:
	* only those have ridges to draw.
	*/
	function listNear(form, x, y, near, margin) {
		const { slopes, facing } = form;
		const count = spanAt(form, x, y);
		const meets = (a, b, rise, reach) => rise * rise < reach * reach * Math.max(apart(slopes, a, b), 4e-4);
		const bounds = (span, i, ridges) => {
			if (i === span.topRow || i === span.lowRow) return true;
			const h = slopes[i * 3] * x + slopes[i * 3 + 1] * y + slopes[i * 3 + 2];
			return facing[i] === 1 ? meets(i, span.topRow, h - span.top, ridges) : meets(i, span.lowRow, h - span.low, near);
		};
		list.length = 0;
		listDepth = 0;
		let clear = Number.POSITIVE_INFINITY;
		let whole = null;
		let torn = null;
		let bitten = false;
		let deep = false;
		for (let k = 0; k < count; k++) {
			const span = spans[k];
			if (isBite(form, span)) {
				measure(form, span, x, y);
				clear = Math.min(clear, -span.rim);
				bitten ||= span.rim > -margin;
				deep ||= span.rim > margin;
				if (span.rim > -margin) {
					list.push(span.header);
					for (let i = span.header + 1; i < span.end; i++) if (bounds(span, i, near)) list.push(i);
				}
			} else if (span.rim > 0) {
				const own = {
					span,
					height: span.top,
					row: span.topRow
				};
				const cut = bittenTop(form, count, span);
				whole = !whole || own.height > whole.height ? own : whole;
				torn = !torn || cut.height > torn.height ? cut : torn;
			}
		}
		if (whole) measure(form, whole.span, x, y);
		if (torn && torn.span !== whole?.span) measure(form, torn.span, x, y);
		listDepth = Math.max(0, Math.min(clear, Math.max(whole?.span.rim ?? 0, torn?.span.rim ?? 0)));
		const under = (own, top, reach) => top !== null && own.span !== top.span && top.span.rim > reach && (own.row === top.row || own.height < top.height && !meets(own.row, top.row, top.height - own.height, reach));
		const hidden = (span, reach) => (deep || under({
			span,
			height: span.top,
			row: span.topRow
		}, whole, reach)) && (!bitten || under(bittenTop(form, count, span), torn, reach));
		for (let k = 0; k < count; k++) {
			const span = spans[k];
			if (isBite(form, span) || span.rim < -margin) continue;
			if (hidden(span, margin)) continue;
			measure(form, span, x, y);
			if (span.rim < -margin) continue;
			list.push(span.header, span.rimNear, span.rimFar);
			const ridges = hidden(span, near) ? near : margin;
			for (let i = span.header + 1; i < span.end; i++) if (i !== span.rimNear && i !== span.rimFar && (facing[i] === 1 || span.rim < margin) && bounds(span, i, ridges)) list.push(i);
		}
	}
	/** Write the lists of every grid cell of `form` into `out` from float `offset`. */
	function writeLists(form, out, offset) {
		for (let cell = 0; cell < 144; cell++) {
			const x = (cell % GRID + .5) * 2 * GRID_REACH / GRID - GRID_REACH;
			const y = (Math.floor(cell / GRID) + .5) * 2 * GRID_REACH / GRID - GRID_REACH;
			list.length = 0;
			listDepth = 0;
			if (Math.hypot(x, y) < LIST_REACH + CELL_REACH) {
				let share = 1;
				for (let k = 0; k <= TIGHTER_TRIES && (k === 0 || list.length >= LIST_ENTRIES); k++) {
					const near = LIST_TURN * share + CELL_REACH;
					listNear(form, x, y, near, near + EDGE_REACH * share);
					share *= TIGHTER;
				}
				list.length = Math.min(list.length, 70);
			}
			writeList(out, offset + cell * LIST_TEXELS * 4);
		}
	}
	function writeList(out, offset) {
		for (let k = 0; k < 24; k++) {
			const at = k * 3;
			out[offset + k] = (list[at] ?? END_MARK) + (list[at + 1] ?? END_MARK) * 256 + (list[at + 2] ?? END_MARK) * 65536;
		}
		const depth = Math.min(254, Math.floor(listDepth / DEPTH_STEP));
		const last = offset + 24 - 1;
		out[last] = out[last] % 65536 + depth * 65536;
	}
	var FORM_SLOTS = 512;
	/** Struck directions are kept to this many steps each way, so a fight never recuts a rock per hit. */
	var STRUCK_STEPS = 6;
	var NO_TURN = [
		0,
		0,
		0,
		1
	];
	/**
	* Every rock form in use, one texture row each. A rock is cut when it is first
	* drawn and again when damage bites a chunk out of it; the row least recently
	* drawn makes room. `version` tells the GL backend which rows changed.
	*/
	var RockForms = class {
		slots = FORM_SLOTS;
		texels = new Float32Array(ROCK_FORM_TEXELS * 4);
		forms = new Array(FORM_SLOTS);
		keys = new Float64Array(FORM_SLOTS).fill(-1);
		used = new Float64Array(FORM_SLOTS);
		slotOf = /* @__PURE__ */ new Map();
		changes = new Float64Array(FORM_SLOTS);
		/** Intact cuts of the rocks in play, so damage works on the rock that was there. */
		cuts = /* @__PURE__ */ new Map();
		clock = 0;
		warmed = 0;
		early = 0;
		ahead = 0;
		version = 0;
		/**
		* The row of a rock's body. `struck` is the body direction of its first
		* blow, where the first chunk leaves.
		*/
		rock(seed, mineral, stage, struck) {
			const rock = seed * 8 + mineral;
			const steps = struck.map((v) => Math.round(v * STRUCK_STEPS));
			const side = 13;
			const step = stage === 0 ? 0 : steps.reduce((sum, v) => sum * side + v + STRUCK_STEPS, 0) + 1;
			return this.slot((rock * 4 + stage) * 2198 + step, () => {
				const length = Math.hypot(...steps) || 1;
				const way = steps.map((v) => v / length);
				return rockBody(this.cut(seed, mineral), seed, mineral, stage, way);
			});
		}
		/** A rock near the view will soon be drawn: cut it now, one a frame, so a field coming into sight costs nothing. */
		prepare(seed, mineral) {
			if (this.ahead > 0 && !this.cuts.has(seed * 8 + mineral)) {
				this.ahead -= 1;
				this.cut(seed, mineral);
			}
		}
		cut(seed, mineral) {
			const rock = seed * 8 + mineral;
			let cut = this.cuts.get(rock);
			if (!cut) {
				cut = cutRock(seed, mineral);
				if (this.cuts.size >= FORM_SLOTS) this.cuts.delete(this.cuts.keys().next().value);
				this.cuts.set(rock, cut);
			}
			return cut;
		}
		/** The row of a mirror rock's body, whose outline is the polygon bolts bounce off. */
		mirror(seed, offsets) {
			return this.slot(-1e3 - seed, () => mirrorBody(seed, offsets));
		}
		/** The row of one of a mineral's splinter shapes, which may turn any way without a call to `face`. */
		shard(mineral, variant) {
			const key = -2 - (mineral * 8 + variant % 8);
			return this.slot(key, () => shardBody(9001 - key, mineral));
		}
		/** The body in row `slot` is drawn turned this way: write its lists again once it has turned past them. */
		face(slot, turn) {
			const form = this.form(slot);
			const q = form.turn;
			const cos = Math.abs(q[0] * turn[0] + q[1] * turn[1] + q[2] * turn[2] + q[3] * turn[3]);
			const off = 2 * Math.acos(Math.min(1, cos));
			if (off < LIST_TURN) {
				if (off < LIST_TURN * EARLY_TURN || this.early <= 0) return;
				this.early -= 1;
			}
			this.write(slot, posed(form.body, turn));
		}
		/**
		* Once a frame: cut one more splinter shape, so a mineral's first break need not cut them all. A
		* meteor bursts into fire, never into splinters.
		*/
		beginFrame() {
			this.early = EARLY_LISTS;
			this.ahead = 1;
			if (this.warmed < 8 * ROCK_MINERAL.slag) {
				this.shard(Math.floor(this.warmed / 8), this.warmed % 8);
				this.warmed += 1;
			}
		}
		/** How far the outline of row `slot`, as last faced, lies from its centre along `angle` (view radians). */
		reach(slot, angle) {
			return outlineRadius(this.form(slot), Math.cos(angle), Math.sin(angle));
		}
		form(slot) {
			const form = this.forms[slot];
			if (!form) throw new Error(`Rock form row ${slot} is empty`);
			return form;
		}
		/** The texture row the shader reads form `slot` from, good until the next call. */
		row(slot) {
			const form = this.form(slot);
			const { rows, count } = form.body;
			this.texels.fill(0);
			this.texels.set(rows);
			if (count <= WHOLE_ROWS) {
				list.length = 0;
				listDepth = 0;
				for (let i = 0; i < count; i++) list.push(i);
				for (let cell = 0; cell < 144; cell++) writeList(this.texels, (208 + cell * LIST_TEXELS) * 4);
			} else writeLists(form, this.texels, 832);
			return this.texels;
		}
		/** Whether row `slot` changed after `version`. */
		changedSince(slot, version) {
			return this.changes[slot] > version;
		}
		slot(key, cut) {
			this.clock += 1;
			let slot = this.slotOf.get(key);
			if (slot === void 0) {
				slot = this.oldest();
				const previous = this.keys[slot];
				if (previous !== -1) this.slotOf.delete(previous);
				this.write(slot, posed(cut(), NO_TURN));
				this.keys[slot] = key;
				this.slotOf.set(key, slot);
			}
			this.used[slot] = this.clock;
			return slot;
		}
		oldest() {
			let oldest = 0;
			for (let i = 1; i < FORM_SLOTS; i++) if (this.used[i] < this.used[oldest]) oldest = i;
			return oldest;
		}
		write(slot, form) {
			this.forms[slot] = form;
			this.version += 1;
			this.changes[slot] = this.version;
		}
	};
	var rockForms = new RockForms();
	/**
	* The same surface per pixel. A plane is kept as its body row, scaled as it is
	* there, with how far it faces the viewer: a `side`. The view ray through the
	* pixel is turned into body axes once, so no plane is turned.
	*
	* `rockShape` fills `RockHit` at view point `p` (unit radius): the side that
	* shows, the height, the row it came from and its block's, that block's own rim
	* and `rim`, the signed distance to the rock's outline, positive inside. It
	* keeps what every bite and block spans there in `g_spans`, so `rockEdges` need
	* walk only the planes of the block that shows. That calls
	* `rockEdge(distance, pair, valley, across)` for each side the surface meets: the distance to the line
	* they share, a symmetric 0..1 id of that seam, whether it is a valley, and the
	* side across it. Expects `uniform highp sampler2D u_forms`; call `rockTurn`
	* first.
	*/
	var ROCK_FORM_GLSL = `
struct RockHit {
  vec4 side;
  float height;
  float rim;
  float own;  // rim of its block alone
  int row;    // under zero in the wall of a bite
  int block;  // row of its block's header
  int span;   // its block's place in g_spans
  int entry;  // and its header's in the list
};
struct RockSpan {
  vec4 top;
  vec4 low;
  float topH;
  float lowH;
  int topRow;
  int lowRow;
};
// Bites first: where each begins and ends, and the row of its far wall. Then blocks: height, rim and top row.
vec3 g_spans[${SPANS}];
int g_bites;
int g_spanCount;
mat3 g_turn; // body to view
vec3 g_eye;  // the pixel's point of the view plane, in body axes
vec3 g_view; // the way to the viewer, in body axes
void rockTurn(vec4 q) {
  vec3 a = q.xyz + q.xyz;
  vec3 w = a * q.w;
  vec3 d = q.xyz * a;
  float xy = q.x * a.y;
  float xz = q.x * a.z;
  float yz = q.y * a.z;
  g_turn = mat3(1.0 - d.y - d.z, xy + w.z, xz - w.y,
                xy - w.z, 1.0 - d.x - d.z, yz + w.x,
                xz + w.y, yz - w.x, 1.0 - d.x - d.y);
}
vec4 rockRow(int form, int i) {
  return texelFetch(u_forms, ivec2(i, form), 0);
}
ivec2 rockCell(vec2 p) {
  return clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(GRID / (2 * GRID_REACH))}), 0, 11);
}
// Look at point p of the view: the first texel of the list of rows near it.
int rockLook(vec2 p) {
  g_eye = vec3(p, 0.0) * g_turn;
  g_view = vec3(0.0, 0.0, 1.0) * g_turn;
  ivec2 cell = rockCell(p);
  return 208 + (cell.y * ${GRID} + cell.x) * ${LIST_TEXELS};
}
// Entry k of a list, asked for in order: 'words' holds what is left of its texel.
int rockEntry(int form, int list, int k, inout uvec4 words) {
  int third = k / 3;
  if (k == third * 3) {
    words = third == (third / 4) * 4 ? uvec4(rockRow(form, list + third / 4)) : words.yzww;
  }
  int i = int(words.x & 255u);
  words.x >>= 8u;
  return i;
}
const RockSpan NO_SPAN = RockSpan(vec4(0.0, 0.0, 0.0, 1.0), vec4(0.0, 0.0, 0.0, 1.0), 1e6, -1e6, -1, -1);
// How far a plane in body axes faces the viewer, never quite edge-on.
float rockFacing(vec4 q) {
  float z = dot(q.xyz, g_view);
  return z > 0.0 ? max(z, ${glslFloat(STEEPEST)}) : min(z, ${glslFloat(-.004)});
}
// Lower the span to one more plane; q is the plane in body axes, scaled by 1 + tag. True where it does.
bool rockCut(inout RockSpan span, vec4 q, int row) {
  float z = rockFacing(q);
  float h = (q.w - dot(q.xyz, g_eye)) / z;
  if (z > 0.0) {
    if (h >= span.topH) { return false; }
    span.top = vec4(q.xyz, z);
    span.topH = h;
    span.topRow = row;
    return true;
  }
  if (h <= span.lowH) { return false; }
  span.low = vec4(q.xyz, z);
  span.lowH = h;
  span.lowRow = row;
  return true;
}
// The way out of a side, as long as makes it one unit toward the viewer.
vec3 rockOut(vec4 side) {
  return side.xyz / side.w;
}
float rockTag(vec4 side) {
  return length(side.xyz) - 1.0;
}
float rockRimOf(RockSpan span) {
  return (span.topH - span.lowH) / max(length(rockOut(span.top) - rockOut(span.low)), 0.05);
}
RockHit rockShape(int form, vec2 p) {
  RockHit hit = RockHit(vec4(0.0, 0.0, 0.0, 1.0), -1e6, -1e6, -1e6, -1, -1, -1, 0);
  float best = -1e6;
  RockSpan span = NO_SPAN;
  int header = -1;
  int entry = 0;
  bool bite = false;
  g_bites = 0;
  g_spanCount = 0;
  int list = rockLook(p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    int i = rockEntry(form, list, k, words);
    vec4 q = i == ${END_MARK} ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    if (q.w < ${glslFloat(BLOCK_HEADER)}) { rockCut(span, q, i); continue; }
    if (header >= 0) {
      int at = min(g_spanCount, 11);
      g_spanCount = at + 1;
      if (bite) {
        g_spans[at] = vec3(span.lowH, span.topH, float(span.lowRow));
        g_bites = g_spanCount;
      } else {
        float rim = rockRimOf(span);
        g_spans[at] = vec3(span.topH, rim, float(span.topRow));
        int torn = -1;
        for (int b = 0; b < g_bites; b++) {
          if (span.topH < g_spans[b].y && span.topH > g_spans[b].x) {
            span.topH = g_spans[b].x;
            torn = int(g_spans[b].z);
          }
        }
        if (torn >= 0) {
          vec4 far = rockRow(form, torn);
          span.top = vec4(far.xyz, rockFacing(far));
          rim = rockRimOf(span);
        }
        // A pixel just outside every block still takes the look of the nearest.
        float score = rim > 0.0 ? span.topH : rim - 100.0;
        if (score > best) {
          best = score;
          hit.side = span.top;
          hit.height = span.topH;
          hit.own = rim;
          hit.row = torn >= 0 ? -2 : span.topRow;
          hit.block = header;
          hit.span = at;
          hit.entry = entry;
        }
        hit.rim = max(hit.rim, rim);
      }
    }
    if (i == ${END_MARK}) { break; }
    header = i;
    entry = k;
    bite = q.w >= ${glslFloat(BITE_HEADER)};
    span = NO_SPAN;
  }
  return hit;
}`;
	/**
	* `rockOutline`, the signed distance to the rock's outline alone, positive
	* inside. Far outside, `rim` of `rockShape` reads too near past a corner: here
	* every pair of planes on the way to the span is asked, and the farthest
	* stands; it stops once that is over `enough`. `rockDepth` is a quick lower bound of it,
	* 0 where the point may lie outside. Expects `ROCK_FORM_GLSL`.
	*/
	var ROCK_OUTLINE_GLSL = `
float rockDepth(int form, vec2 p) {
  ivec2 cell = rockCell(p);
  float last = rockRow(form, 208 + (cell.y * ${GRID} + cell.x) * ${LIST_TEXELS} + 5).w;
  vec2 middle = (vec2(cell) + 0.5) * ${glslFloat(2 * GRID_REACH / GRID)} - ${glslFloat(GRID_REACH)};
  return max(0.0, floor(last / 65536.0) * ${glslFloat(DEPTH_STEP)} - ${glslFloat(LIST_TURN)} - distance(p, middle));
}
float rockOutline(int form, vec2 p, float enough) {
  float outline = -1e6;
  float own = 1e6;
  RockSpan span = NO_SPAN;
  int list = rockLook(p);
  uvec4 words = uvec4(0u);
  bool block = false;
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    int i = rockEntry(form, list, k, words);
    vec4 q = i == ${END_MARK} ? vec4(${glslFloat(BLOCK_HEADER)}) : rockRow(form, i);
    if (q.w < ${glslFloat(BLOCK_HEADER)}) {
      if (rockCut(span, q, i) && span.topH < 1e5 && span.lowH > -1e5) { own = min(own, rockRimOf(span)); }
      continue;
    }
    if (block) { outline = max(outline, own); }
    if (i == ${END_MARK} || outline > enough) { break; }
    block = q.w < ${glslFloat(BITE_HEADER)};
    span = NO_SPAN;
    own = 1e6;
  }
  return outline;
}`;
	/** Expects `ROCK_FORM_GLSL` and a `void rockEdge(float, float, float, vec4)` before inclusion. */
	var ROCK_EDGE_GLSL = `
// One edge at most per step, met in one place: a software renderer runs every copy of rockEdge.
// Right after rockShape, whose 'hit' and spans it reads: first the other bites and blocks there,
// then the step down to the block under this one, then the ridges with this block's other faces.
void rockEdges(int form, vec2 p, RockHit hit) {
  float tag = rockTag(hit.side);
  vec3 way = rockOut(hit.side);
  bool torn = hit.row < 0;
  float underH = -1e6;
  int under = -1;
  int list = rockLook(p);
  int k = hit.entry;
  uvec4 words = uvec4(rockRow(form, list + k / 12));
  int skip = (k / 3) - (k / 12) * 4;
  words = skip == 0 ? words : skip == 1 ? words.yzww : skip == 2 ? words.zwww : words.wwww;
  words.x >>= uint(8 * (k - (k / 3) * 3 + 1));
  for (int step = 0; step < 83; step++) {
    int i = -1;
    float otherH = 0.0;
    float d = -1.0; // under zero: where this one and the other meet
    float valley = 0.0;
    bool own = step > g_spanCount;
    if (own) {
      k++;
      i = torn ? ${END_MARK} : rockEntry(form, list, k, words);
      if (i == ${END_MARK}) { break; }
    } else if (step == g_spanCount) {
      if (torn) { break; }
      i = under;
      d = hit.own;
    } else {
      vec3 span = g_spans[step];
      int row = int(span.z);
      otherH = span.x;
      if (step < g_bites) {
        // The lip of a bite, from outside it.
        if (!torn && span.y > hit.height) { i = row; }
      } else if (step == hit.span) {
        if (torn) { i = row; }
      } else if (span.y > 0.0) {
        // Another block under this one: they meet in a valley where it comes up through.
        i = row;
        valley = 1.0;
        if (otherH > underH) { underH = otherH; under = row; }
      } else if (otherH > hit.height) {
        // One that stands over this face, past its foot.
        i = row;
        valley = 1.0;
        d = -span.y;
      }
    }
    if (i < 0 || i == hit.row) { continue; }
    vec4 q = rockRow(form, i);
    if (q.w >= ${glslFloat(BLOCK_HEADER)}) { break; }
    vec4 other = vec4(q.xyz, rockFacing(q));
    if (own) {
      if (other.w < 0.0) { continue; }
      otherH = (q.w - dot(q.xyz, g_eye)) / other.w;
    }
    if (d < 0.0) {
      vec3 apart = rockOut(other) - way;
      d = abs(otherH - hit.height) * inversesqrt(max(dot(apart, apart), 0.0004));
    }
    if (d < ${glslFloat(EDGE_REACH)}) {
      float past = rockTag(other);
      rockEdge(d, fract((tag + past) * 7.31 + tag * past * 53.7), valley, other);
    }
  }
}`;
	// ../basewt/src/rendering/scene/shipFits.ts
	/**
	* The mesh a flying ship is drawn from. A stock hull is a fixed mesh of the
	* atlas. A refitted one is composed here the first time it is flown, all its
	* modules in a single mesh, so a refit costs the renderers no more a frame than
	* a stock hull: one row, one set of baked maps, the same draws.
	*
	* Refits live in a fixed number of slots at the atlas's end. A new one takes
	* the slot unused the longest, never one a hull of this frame is drawn from, and
	* gets a new `MeshEntry`; whatever a renderer keeps for a mesh (its texels,
	* its baked maps, its extremes) is held against the entry, so it is renewed too.
	*/
	var slots = [];
	var frame = 0;
	/** Start a frame: refits last flown before it may give up their slots. */
	function beginShipFits() {
		frame += 1;
	}
	/** The refitted hulls held now, by slot. */
	function* fittedShips() {
		for (const slot of slots) yield slot.entry;
	}
	/**
	* The one mesh of a ship as it is fitted. With more distinct refits in one frame
	* than there are slots, the rest are drawn as their stock hull.
	*/
	function shipMesh(kitId, utility, loadout) {
		const stock = meshAtlas().entries[shipMeshId(kitId, utility)];
		const mounts = kitSlots(kitId);
		if (mounts.every((mount) => loadout[mount] === STOCK_LOADOUT[mount])) return stock;
		let key = stock.id;
		for (const mount of mounts) key += `/${loadout[mount]}`;
		const held = slots.find((slot) => slot.key === key);
		if (held !== void 0) {
			held.frame = frame;
			return held.entry;
		}
		let index = slots.length;
		if (index >= 16) {
			index = 0;
			for (let i = 1; i < 16; i++) if (slots[i].frame < slots[index].frame) index = i;
			if (slots[index].frame === frame) return stock;
		}
		const entry = compose(index, key, stock, {
			kitId,
			utility,
			loadout
		});
		slots[index] = {
			key,
			entry,
			frame
		};
		return entry;
	}
	/** Build a refit into a slot, at the scale of the stock hull it was modelled on. */
	function compose(index, id, stock, ship) {
		const builder = createMeshBuilder(stock.base + 1);
		const plan = buildShipModel(builder, ship.kitId, ship.utility, ship.loadout);
		const { vertices } = builder;
		const count = vertices.length / 8;
		if (count > 10240) throw new Error(`Refit ${id} has ${count} vertices; a slot holds ${FIT_VERTICES}`);
		const scale = stock.sourceScale;
		for (let i = 0; i < vertices.length; i += 8) for (let axis = i; axis < i + 3; axis++) vertices[axis] = vertices[axis] * scale;
		const atlas = meshAtlas();
		const base = atlas.fitBase + index * FIT_VERTICES;
		atlas.vertices.set(vertices, base * 8);
		const extent = meshPlanarExtent(vertices);
		return {
			id,
			base,
			count,
			extent,
			silhouette: fitSilhouette(plan, scale, extent),
			sourceScale: scale,
			ship,
			stock
		};
	}
	var fixed = null;
	/** The mesh whose vertices start at `base`: how a renderer finds a frame row's model. */
	function meshAt(base) {
		const atlas = meshAtlas();
		fixed ??= new Map(Object.values(atlas.entries).map((mesh) => [mesh.base, mesh]));
		const entry = base < atlas.fitBase ? fixed.get(base) : slots[Math.floor((base - atlas.fitBase) / FIT_VERTICES)]?.entry;
		if (!entry) throw new Error(`No mesh starts at atlas vertex ${base}`);
		return entry;
	}
	// ../basewt/src/rendering/gl/glCommon.ts
	/** GLSL, sizes and uniforms the world renderer's program modules share. */
	var HEADER = `#version 300 es
precision highp float;
precision highp int;
`;
	/** Width of the vertex atlas texture, in texels (two texels per vertex). */
	var ATLAS_WIDTH = 1024;
	/** The screen's last touch, on the floor and the hero hulls alike: the vignette. */
	var POST_GLSL = `
vec3 screenFinish(vec3 c, vec2 uv, float aspect) {
  float edge = length((uv - 0.5) * vec2(aspect, 1.0)) * 1.05;
  return c * mix(0.55, 1.0, smoothstep(0.95, 0.25, edge));
}`;
	/** Upload this frame's burst lights to the bound program (`BURST_LIGHT_GLSL`). */
	function setBurstLights(gl, lights, count, frame) {
		gl.uniform1i(count, frame.burstLightCount);
		if (frame.burstLightCount > 0) gl.uniform4fv(lights, frame.burstLights, 0, frame.burstLightCount * 8);
	}
	// ../basewt/src/rendering/scene/rockCracks.ts
	/** Cracks reach `reach × damage` from the fault, over a front this wide (rock-local units). */
	var ROCK_FAULT = {
		reach: 2.9,
		front: .5,
		inset: .85
	};
	/**
	* Expects `rockHash`. `rockFlat` lays a body point out in the plane the
	* fractures cross; `rockCrack` is the distance from such a point to the nearest
	* boundary and whether that boundary burns.
	*/
	var ROCK_CRACK_GLSL = `
vec2 rockFlat(vec3 at) {
  return vec2(dot(at, ${glslVec3([
		.6,
		.8,
		0
	])}), dot(at, ${glslVec3([
		-.64,
		.48,
		.6
	])}));
}
vec2 rockCrack(vec2 p, uint seed) {
  const float scale = ${glslFloat(ROCK_LIGHT.crackScale)};
  vec2 cell = floor(p * scale);
  float best = 1e9;
  float second = 1e9;
  int a = 0;
  int b = 0;
  vec2 pa = vec2(0.0);
  vec2 pb = vec2(0.0);
  for (int j = 0; j < 9; j++) {
    vec2 c = cell + vec2(float(j - (j / 3) * 3 - 1), float(j / 3 - 1));
    int id = (int(c.x) + 64) * 131 + (int(c.y) + 64);
    uint salt = uint(230 + id * 2);
    vec2 s = (c + 0.12 + 0.76 * vec2(rockHash(seed, salt), rockHash(seed, salt + 1u))) / scale;
    vec2 d = p - s;
    float q = dot(d, d);
    if (q < best) {
      second = best; b = a; pb = pa;
      best = q; a = id; pa = s;
    } else if (q < second) {
      second = q; b = id; pb = s;
    }
  }
  vec2 axis = pb - pa;
  float d = abs(dot(p - (pa + pb) * 0.5, axis / max(length(axis), 1e-5)));
  uint pair = uint(70000 + min(a, b) * 977 + max(a, b));
  return vec2(d, rockHash(seed, pair) < ${glslFloat(ROCK_LIGHT.crackShare)} ? 1.0 : 0.0);
}
float rockFaultSpread(uint seed, vec3 at, float damage, vec3 struck) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, 190u) * 6.28318530718;
  vec3 fault = (dot(struck, struck) > 0.0 ? struck : vec3(cos(angle), sin(angle), 0.0)) * ${glslFloat(ROCK_FAULT.inset)};
  float t = clamp((damage * ${glslFloat(ROCK_FAULT.reach)} - length(at - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;
	// ../basewt/src/rendering/scene/rockLight.ts
	/**
	* How a rock is lit. `rockFaceLight` gives one flat face its color: the
	* mineral's near-black where it turns from the key, its lit color where it
	* faces it, hard mirror bands on metal. `ROCK_FACE_GLSL` is the same
	* arithmetic, which the title stage's rocks use too. `ROCK_PIXEL_GLSL` is what
	* the WebGL2 rock shader lights every pixel with: the smaller facets each face
	* is chipped into (more of them on a bigger rock), the rounding of the whole
	* mass from the key to the far side, what each mineral is made of, the seams
	* that burn along real edges and pool where they meet, each mineral's own
	* damage, the hot rim toward the key, a hit's flash and the ripple of heat it
	* sends through the body, and light from bursts nearby. The Canvas 2D twin
	* paints the main terms with fills and strokes.
	*/
	var L = ROCK_LIGHT;
	var f = glslFloat;
	/** Faces differ in tone by this much either way, seeded per plane, so neighbours never merge. */
	var TONE_RANGE = .3;
	/** Metal mirrors: the sky's bright band over the key, and a dimmer one opposite. */
	var MIRROR = {
		from: .5,
		to: .62,
		low: .32,
		lowGain: .45,
		lowTo: .05
	};
	/** A face low on the rock is this much darker than one at the crown. */
	var FOOT_SHADE = .42;
	/** The thin rim of sky along the edge that faces away from the key, in every mineral. */
	var COOL_RIM = [
		.24,
		.42,
		.72
	];
	/** How wide a solid stage rock's rim lies over its facets, and how much its core lights them. */
	var SOLID = {
		rim: .8,
		rimPower: 2.4,
		core: .16
	};
	/** Expects `SHADING_GLSL` (light directions) and `ROCK_MINERAL_GLSL` before inclusion. */
	var ROCK_FACE_GLSL = `
vec3 rockFace(vec3 n, float tone, int m) {
  float band = smoothstep(ROCK_LIT_FROM[m], ROCK_LIT_TO[m], dot(n, KEY_LIGHT));
  if (ROCK_MIRROR[m] > 0.0) {
    float sky = dot(vec3(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0), KEY_LIGHT);
    float mirrored = smoothstep(${glslFloat(MIRROR.from)}, ${glslFloat(MIRROR.to)}, sky) * 0.85
      + (1.0 - smoothstep(${glslFloat(MIRROR.lowTo)}, ${glslFloat(MIRROR.low)}, abs(sky))) * ${glslFloat(MIRROR.lowGain)};
    band = mix(band, min(1.0, mirrored), ROCK_MIRROR[m]);
  }
  band *= 1.0 + ${glslFloat(TONE_RANGE)} * (tone - 0.65);
  float glint = ROCK_GLINT[m] * pow(max(dot(n, HALF_VECTOR), 0.0), ROCK_GLINT_EXPONENT[m]);
  return mix(ROCK_DEEP[m], ROCK_LIT[m], band) + glint * ROCK_IDENTITY[m];
}
vec3 rockSolid(vec3 n, float tone, float edge, float glow, int m) {
  float side = smoothstep(-0.35, 0.75, dot(n.xy, RIM_DIRECTION));
  float rim = ROCK_RIM[m] * (${f(L.rimFloor)} + ${f(1 - L.rimFloor)} * side) * pow(edge, ${f(SOLID.rimPower)}) * ${f(SOLID.rim)};
  return rockFace(n, tone, m) + rim * ROCK_IDENTITY[m] + glow * ${f(SOLID.core)} * ROCK_VEIN_COLOR[m];
}`;
	/**
	* Expects `ROCK_FACE_GLSL`, `ROCK_FORM_GLSL`, `ROCK_CRACK_GLSL` and
	* `BURST_LIGHT_GLSL`. `p` is a point of the view (unit radius), `sizePx` the
	* rock's radius in device pixels, `hit` where a blow landed (view axes) and
	* `struckRow` the plane it landed on, `struck` the body direction of the first
	* blow. Everything a face is made of is laid out in body axes, so it rolls with
	* the rock.
	*/
	var ROCK_PIXEL_GLSL = `
float rockNoise(vec2 q, uint seed) {
  vec2 i = floor(q);
  vec2 t = q - i;
  vec2 u = t * t * (3.0 - 2.0 * t);
  uint x = uint(int(i.x) + 4096);
  uint y = uint(int(i.y) + 4096);
  float a = rockHash(seed + x * 131u, y);
  float b = rockHash(seed + (x + 1u) * 131u, y);
  float c = rockHash(seed + x * 131u, y + 1u);
  float d = rockHash(seed + (x + 1u) * 131u, y + 1u);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Small facets broken into a big face: one cell of a jittered mosaic, its tilt, its edges and joints.
struct RockChip {
  vec2 tilt;   // -1..1 each way
  float edge;  // distance to the nearest neighbour, in cells
  float joint; // distance to where three of them meet
  float tone;
  vec3 past;   // tilt and tone of that neighbour
  float pair;  // a 0..1 id of that edge
};
vec3 rockFacet(uint seed, int id) {
  uint bits = facetHash(seed + 77u, uint(id));
  return vec3(vec2(float(bits & 1023u), float((bits >> 10) & 1023u)) / 511.5 - 1.0, float((bits >> 20) & 1023u) / 1023.0);
}
// A pixel an edge crosses shows both its sides: how much of the far one, 'px' pixels from the edge.
float rockAcross(float px) {
  return clamp(0.5 - px, 0.0, 0.5);
}
RockChip rockChip(vec2 q, uint seed) {
  vec2 cell = floor(q);
  vec3 near = vec3(1e9);
  int a = 0;
  int b = 0;
  vec2 pa = vec2(0.0);
  vec2 pb = vec2(0.0);
  for (int j = 0; j < 9; j++) {
    vec2 c = cell + vec2(float(j - (j / 3) * 3 - 1), float(j / 3 - 1));
    int id = (int(c.x) + 512) * 1031 + (int(c.y) + 512);
    uint bits = facetHash(seed, uint(id));
    vec2 s = c + 0.08 + 0.84 * vec2(float(bits & 1023u), float((bits >> 10) & 1023u)) / 1023.0;
    vec2 d = q - s;
    float far = dot(d, d);
    if (far < near.x) { near = vec3(far, near.xy); b = a; pb = pa; a = id; pa = s; }
    else if (far < near.y) { near = vec3(near.x, far, near.y); b = id; pb = s; }
    else if (far < near.z) { near.z = far; }
  }
  RockChip chip;
  vec2 axis = pb - pa;
  chip.edge = abs(dot(q - (pa + pb) * 0.5, axis / max(length(axis), 1e-5)));
  chip.joint = max(chip.edge, sqrt(near.z) - sqrt(near.y));
  vec3 own = rockFacet(seed, a);
  chip.tilt = own.xy;
  chip.tone = own.z;
  chip.past = rockFacet(seed, b);
  chip.pair = float(facetHash(seed + 99u, uint(min(a, b) * 977 + max(a, b))) & 65535u) / 65535.0;
  return chip;
}
// The edges round this pixel, gathered one by one in rockEdge. Only the nearest of each sort
// shows, so the walk keeps distances and rockSeams lights them once.
int g_mineral;
float g_sizePx;
float g_wear;
float g_heat;
float g_along;
float g_near;     // distance to the nearest edge
vec4 g_beyond;    // and the side past it
float g_joint;    // distance to the next nearest
bool g_dim;       // the nearest edge does not burn
float g_valley;   // distance to the nearest valley, ridge, burning seam and faint one
float g_ridge;
float g_burning;
float g_faint;
float g_cleft;    // darkness of the valleys
vec3 g_seam;      // light of the burning seams
float g_hair;     // light of the faint ones
void rockEdge(float d, float pair, float valley, vec4 beyond) {
  float share = ROCK_VEIN_SHARE[g_mineral] * (valley > 0.5 ? 2.4 : 1.0) + ${f(L.veinDamage)} * g_wear + g_heat;
  bool dim = pair >= share;
  if (valley > 0.5) { g_valley = min(g_valley, d); } else { g_ridge = min(g_ridge, d); }
  if (d < g_near) { g_joint = g_near; g_near = d; g_beyond = beyond; g_dim = dim; }
  else if (d < g_joint) { g_joint = d; }
  if (!dim) { g_burning = min(g_burning, d); }
  else if (pair < ROCK_HAIR_SHARE[g_mineral]) { g_faint = min(g_faint, d); }
}
void rockSeams() {
  int m = g_mineral;
  g_cleft = max(0.85 * exp(-g_valley * g_valley / (0.075 * 0.075)), 0.25 * exp(-g_ridge * g_ridge / (0.02 * 0.02)));
  g_hair = (1.0 - smoothstep(0.2, 1.1, g_faint * g_sizePx)) * ROCK_HAIRLINE[m] * smoothstep(0.3, 0.8, g_along);
  g_seam = vec3(0.0);
  // A loop run once at most: few edges burn, and a software renderer skips only loops.
  for (bool burning = g_burning < 0.35; burning; burning = false) {
    float px = g_burning * g_sizePx;
    float taper = smoothstep(0.26, 0.74, g_along + 0.35 * g_wear + 0.4 * g_heat);
    float widthPx = ROCK_VEIN_WIDTH[m] * (0.25 + 1.0 * taper) * (1.0 + 0.4 * g_wear) * g_sizePx;
    float drawn = max(widthPx, ${f(L.veinMinPixels)});
    float strength = ROCK_VEIN[m] * (1.0 + 0.3 * g_wear + ${f(L.heatVein)} * g_heat) * taper * min(1.0, 0.35 + 0.65 * widthPx / drawn);
    float core = 1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, px);
    float reach = drawn * ${f(L.veinGlow)};
    float bloom = exp(-px / (reach * 0.5)) * 0.4;
    vec3 hot = ROCK_VEIN_COLOR[m];
    g_seam = (mix(hot, vec3(1.0), 0.1 * core) * 1.25 * core + hot * bloom) * strength;
  }
}
${ROCK_EDGE_GLSL}
vec4 rockPixel(int form, vec2 p, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec3 hit, int struckRow, float scorch, vec3 struck, vec2 world,
               float size) {
  RockHit at = rockShape(form, p);
  float cover = clamp(at.rim * sizePx + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { return vec4(0.0); }
  float tag = rockTag(at.side);
  bool bite = tag >= ${f(2)};
  bool matrix = !bite && tag >= ${f(1)};
  float tone = fract(tag);
  float r = min(length(p), 1.0);
  vec3 ident = ROCK_IDENTITY[m];
  vec3 hot = ROCK_VEIN_COLOR[m];
  float detail = smoothstep(9.0, 26.0, sizePx);
  // This point of the rock, in body axes, and its face: the way out, along the grain and across it.
  vec3 eye = vec3(p, at.height);
  vec3 body = eye * g_turn;
  vec3 outward = normalize(rockOut(at.side));
  vec3 out3 = g_turn * outward;
  vec3 axis = rockRow(form, at.block).xyz;
  vec3 along3 = axis - outward * dot(axis, outward);
  if (dot(along3, along3) < 0.02) { along3 = cross(outward, vec3(outward.y, outward.z, outward.x) + 0.1); }
  along3 = normalize(along3);
  vec3 across3 = cross(outward, along3);
  vec2 q = vec2(dot(body, across3), dot(body, along3));
  vec3 viewAlong = g_turn * along3;
  vec3 viewAcross = g_turn * across3;
  vec2 flat2 = rockFlat(body);
  float mottle = rockNoise(flat2 * 2.7 + 31.0, seed);
  float along = rockNoise(flat2 * 3.1 + 5.0, seed + 21u);
  float spread = rockFaultSpread(seed, body, damage, struck);
  float wear = damage * spread;
  // The blow runs through the rock: a front that lights the seams and rocks the facets it passes.
  float ripple = 0.0;
  if (scorch > 0.0) {
    float behind = (length(eye - hit) - (1.0 - scorch) * 5.0) / 0.26;
    ripple = exp(-behind * behind) * scorch * scorch;
    wearHeat += ripple * (m == ${ROCK_MINERAL.rubble} ? 0.35 : 0.6);
  }
  g_mineral = m;
  g_sizePx = sizePx;
  g_wear = wear;
  g_heat = wearHeat;
  g_along = along;
  g_near = 1e6;
  g_joint = 1e6;
  g_beyond = at.side;
  g_dim = false;
  g_valley = 1e6;
  g_ridge = 1e6;
  g_burning = 1e6;
  g_faint = 1e6;
  rockEdges(form, p, at);
  rockSeams();
  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. They run long along the grain of the block they are part of.
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(q.x, q.y * ROCK_STRETCH[m]) * cells;
  RockChip chip = rockChip(cut + tone * 97.0, seed);
  vec3 lean = (chip.tilt.x * viewAcross + chip.tilt.y * viewAlong) * ROCK_CHIP_TILT[m];
  vec3 pastLean = (chip.past.x * viewAcross + chip.past.y * viewAlong) * ROCK_CHIP_TILT[m];
  float edgePx = g_near * sizePx;
  float chipPx = chip.edge / cells * sizePx;
  // What lies past the nearest edge, of a face or of a chip on it: its normal and its tones.
  bool face = edgePx < chipPx;
  float nearest = min(edgePx, chipPx);
  float beyondTag = rockTag(g_beyond);
  float pastTone = face ? fract(beyondTag) : tone;
  float pastChip = face ? chip.tone : chip.past.z;
  float fineEdge = 9.0;
  float fineTone = 0.5;
  float pastFine = 0.5;
  vec3 fineLean = vec3(0.0);
  for (bool close = sizePx > 24.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = smoothstep(24.0, 48.0, sizePx) * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    float tilt = ROCK_CHIP_TILT[m] * 0.42 * worn;
    fineLean = (chipped.tilt.x * viewAcross + chipped.tilt.y * viewAlong) * tilt;
    fineEdge = mix(9.0, chipped.edge / (cells * 2.7) * sizePx, step(0.35, worn));
    fineTone = mix(0.5, chipped.tone, worn);
    pastFine = fineTone;
    if (fineEdge < nearest) {
      nearest = fineEdge;
      face = false;
      pastLean = lean - fineLean + (chipped.past.x * viewAcross + chipped.past.y * viewAlong) * tilt;
      pastTone = tone;
      pastChip = chip.tone;
      pastFine = mix(0.5, chipped.past.z, worn);
    }
  }
  float pitShade = 1.0;
  vec3 pits = vec3(0.0);
  for (bool pitted = ROCK_GRIT[m] > 0.4 && detail > 0.0 && !bite; pitted; pitted = false) {
    // Pits: one dish per cell, lit on its far lip and dark in its near one.
    vec2 pq = q * (2.4 + size * 0.022) + 7.0 + tone * 31.0;
    vec2 cell = floor(pq);
    uint id = uint(int(cell.x) + 64) * 157u + uint(int(cell.y) + 64);
    vec2 centre = 0.32 + 0.36 * vec2(rockHash(seed, 9000u + id), rockHash(seed, 9400u + id));
    float dish = 0.12 + 0.2 * rockHash(seed, 9800u + id);
    vec2 away = pq - cell - centre;
    float inside = 1.0 - smoothstep(dish * 0.72, dish, length(away));
    if (rockHash(seed, 10200u + id) < 0.55) {
      pits -= (away.x * viewAcross + away.y * viewAlong) / dish * inside * 0.8 * detail;
      pitShade = 1.0 - 0.35 * inside * detail;
    }
    float h0 = rockNoise(q * 9.0, seed + 3u);
    pits -= ((rockNoise(q * 9.0 + vec2(0.4, 0.0), seed + 3u) - h0) * viewAcross + (rockNoise(q * 9.0 + vec2(0.0, 0.4), seed + 3u) - h0) * viewAlong) * 0.7 * detail;
  }
  pits += normalize(eye - hit + 1e-4) * ripple * 0.5;
  // The whole mass turns away toward its outline.
  pits += vec3(p, 0.0) * (0.1 + 0.35 * ROCK_DOME[m] * r * r);
  vec3 n = normalize(out3 + lean + fineLean + pits);
  // A pixel an edge crosses shows both sides of it: each is lit by itself, then the two mix. A
  // normal between them would catch light that neither does.
  // A face seen nearly edge-on is thinner than a pixel: most of the pixel is what lies past it.
  float sliver = 1.0 - clamp((g_near + g_joint) * sizePx, 0.0, 1.0);
  float beyond = max(rockAcross(nearest), sliver);
  // Chips on a face seen nearly edge-on are squeezed under a pixel: their edges would only sparkle.
  float open = smoothstep(0.08, 0.3, out3.z);
  float beyondFace = face ? beyond : 0.0;
  float torn = mix(float(bite), step(${f(2)}, beyondTag), beyondFace);
  float dark = mix(float(matrix), step(${f(1)}, beyondTag) - step(${f(2)}, beyondTag), beyondFace);
  vec3 past = normalize(face ? normalize(g_turn * rockOut(g_beyond)) + pits : out3 + pastLean + (nearest == fineEdge ? vec3(0.0) : fineLean) + pits);
  float shade = fract(tone + chip.tone * 0.62 + fineTone * 0.25);
  float pastShade = fract(pastTone + pastChip * 0.62 + pastFine * 0.25);
  vec3 c = mix(rockFace(n, shade, m), rockFace(past, pastShade, m), beyond);
  shade = mix(shade, pastShade, beyond);
  float chipTone = mix(chip.tone, pastChip, beyond);
  vec3 between = normalize(mix(n, past, beyond));
  vec2 facings = vec2(dot(n, KEY_LIGHT), dot(past, KEY_LIGHT));
  vec2 lits = smoothstep(vec2(ROCK_LIT_FROM[m]), vec2(ROCK_LIT_TO[m]), facings);
  float facing = mix(facings.x, facings.y, beyond);
  float lit = mix(lits.x, lits.y, beyond);
  c = mix(c, ROCK_DEEP[m] * (0.5 + 0.6 * chipTone) + c * 0.35, dark);
  lit *= 1.0 - 0.6 * dark;
  // The far side is lit too, softly, by the light the floor throws back: it keeps its color.
  float back = mix(max(dot(n.xy, RIM_DIRECTION), 0.0), max(dot(past.xy, RIM_DIRECTION), 0.0), beyond);
  c += ROCK_FILL[m] * (1.0 - 0.5 * dark) * (0.35 + 1.1 * back) * (0.6 + 0.8 * chipTone) * (1.0 - lit);
  c *= pitShade * (1.0 - ${f(FOOT_SHADE)} + ${f(FOOT_SHADE)} * smoothstep(-0.05, 0.42, at.height));

  // One mass, not a plate: bright toward the key, falling away across it to the far side.
  float across = dot(p, normalize(KEY_LIGHT.xy));
  c *= 0.9 + 0.36 * across - 0.12 * r * r * (1.0 - smoothstep(-0.2, 0.6, across));

  // What each mineral holds inside it, seen through the face it lies under: it slides against
  // the face as the rock rolls.
  for (bool glass = m == ${ROCK_MINERAL.ice} && !bite; glass; glass = false) {
    // A web of old fractures, sheets of bubbles across the grain, and a cold bright heart.
    vec3 sunk = (eye + vec3(-n.xy * 0.4, -1.0) * 0.3) * g_turn;
    vec2 deep = vec2(dot(sunk, across3), dot(sunk, along3) * 0.45);
    RockChip web = rockChip(deep * cells * 1.4 + 23.0, seed + 31u);
    float webPx = web.edge / (cells * 1.4) * sizePx;
    float webTone = mix(web.tone, web.past.z, rockAcross(webPx));
    float thread = (1.0 - smoothstep(0.3, 1.5, webPx)) * step(web.pair, 0.5) * smoothstep(0.35, 0.65, mottle);
    float node = exp(-web.joint * web.joint / 0.02);
    float heart = exp(-dot(sunk, sunk) / 0.3);
    float sheet = dot(sunk, axis) * 5.0 + mottle * 1.6;
    float band = smoothstep(0.42, 0.5, abs(fract(sheet) - 0.5)) * step(0.45, rockHash(seed, 16000u + uint(int(floor(sheet + 0.5)) + 40)));
    c += hot * (heart * (0.12 + 0.34 * webTone) + band * 0.16 + thread * (0.4 + 1.6 * ripple) + node * 0.4 * heart) * (1.0 - 0.75 * lit) * detail;
    // Frost: a cloudy cap where the light falls, crazed at its edge.
    float frost = smoothstep(0.42, 0.75, mottle * 0.7 + 0.45 * fineTone * along + 0.35 * dot(n.xy, KEY_LIGHT.xy));
    c = mix(c, vec3(0.42, 0.9, 1.06) * (0.35 + 0.65 * lit), frost * 0.34 * detail);
  }
  for (bool gem = m == ${ROCK_MINERAL.crystal} && !bite; gem; gem = false) {
    // Light climbs each prism from the root; bands of it bend at the faces and slide as they turn.
    vec3 sunk = (eye + vec3(-n.xy * 0.7, -1.0) * 0.22) * g_turn;
    float up = dot(body, axis);
    float climb = exp(-dot(body, body) / 0.34);
    float heart = exp(-r * r / 0.26);
    float fold = dot(sunk, along3) * 4.2 + dot(sunk, across3) * (2.0 + 3.0 * tone) + chipTone * 1.7;
    float bands = smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(fold * 3.1416)) * (1.0 - dark);
    float cool = 0.5 + 0.5 * sin(fold * 1.7 + 1.3);
    vec3 bent = mix(vec3(0.95, 0.42, 1.0), vec3(0.42, 0.52, 1.2), cool);
    c += hot * (climb * (0.3 + 0.5 * chipTone) + heart * 0.22) * (1.0 - 0.5 * lit) * (1.0 - 0.9 * dark);
    c += bent * bands * (0.14 + 0.36 * climb) * (1.0 - 0.55 * lit) * detail;
    // The points are clear: they take light from every side.
    c += mix(hot, vec3(1.0), 0.12) * smoothstep(0.72, 1.0, up) * (0.14 + 0.16 * lit) * (1.0 - dark);
    vec2 dq = vec2(dot(sunk, across3), dot(sunk, along3)) * 7.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 181u + uint(int(dc.y) + 64);
    vec2 dp = dq - dc - 0.2 - 0.6 * vec2(rockHash(seed, 12000u + did), rockHash(seed, 12600u + did));
    float spark = step(0.8, rockHash(seed, 13200u + did)) * exp(-dot(dp, dp) / 0.02);
    c += mix(hot, vec3(1.0), 0.4) * spark * (0.4 + 0.9 * climb) * detail * (1.0 - dark);
  }
  for (bool gold = m == ${ROCK_MINERAL.metal} && !bite; gold; gold = false) {
    // Polished faces mirror a banded sky: hard strips of light that slide across as the block turns.
    vec2 bandAt = vec2(dot(reflect(vec3(0.0, 0.0, -1.0), n).xy, normalize(KEY_LIGHT.xy)),
                       dot(reflect(vec3(0.0, 0.0, -1.0), past).xy, normalize(KEY_LIGHT.xy))) * 1.5
      + dot(p, vec2(0.55, -0.35)) + 0.35 * vec2(chip.tone, pastChip);
    vec2 strips = smoothstep(0.3, 0.38, bandAt) * (1.0 - smoothstep(0.72, 0.9, bandAt))
      + 0.55 * smoothstep(-0.62, -0.57, bandAt) * (1.0 - smoothstep(-0.46, -0.41, bandAt));
    float strip = mix(strips.x, strips.y, beyond);
    c = c * (0.8 + 0.2 * lit) + (ROCK_LIT[m] * 0.75 + vec3(0.16, 0.08, 0.05)) * strip * (0.35 + 0.75 * smoothstep(-0.7, 0.5, across));
    // Brushed and scored along the grain.
    vec2 brush = vec2(q.y * 2.0, q.x * clamp(sizePx * 0.6, 8.0, 60.0));
    float score = rockNoise(brush, seed + 61u);
    c *= 1.0 + (score - 0.5) * 0.4 * detail;
    c += ROCK_LIT[m] * smoothstep(0.78, 0.94, score) * 0.22 * detail * (0.25 + lit);
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float dust = clamp(sizePx / ${f(L.gritPixels)}, 4.0, 72.0);
    c *= 1.0 - ROCK_GRIT[m] * (0.6 * rockNoise(q * dust, seed) + 0.4 * mottle - 0.12);
    // The core the boulders lie on still burns: dull coals, brightest where they part.
    float coals = smoothstep(0.35, 0.8, rockNoise(flat2 * 7.0, seed + 51u) * 0.7 + 0.5 * along);
    c += hot * dark * (0.16 + 0.75 * coals) * (0.6 + 0.8 * wear + wearHeat);
  }

  // Glass is brightest in its shell and darkest where you look down through it.
  if (m == ${ROCK_MINERAL.ice}) {
    c *= mix(0.5, 1.05, smoothstep(0.1, 0.62, length(p - vec2(0.16, 0.2)) + 0.12 * (along - 0.5)));
  }

  // Chipped edges: a facet turned to the light shows a bright bevel; one turned away, a dark crease.
  float bevel = open * (1.0 - smoothstep(0.35, 1.3, chipPx)) * smoothstep(12.0, 26.0, sizePx);
  float hairs = open * (1.0 - smoothstep(0.2, 0.9, fineEdge)) * (ROCK_MIRROR[m] > 0.0 ? 0.15 : 0.4);
  float ridge = max(bevel, hairs);
  c = mix(c, c * 0.6, ridge * (1.0 - lit) * 0.6);
  c += mix(ROCK_LIT[m], ident, 0.6) * ridge * lit * (0.22 + 0.5 * chip.pair) * ROCK_BEVEL[m];
  // The real edges of its blocks are worn bright where either side is lit: the form reads first.
  float arris = (1.0 - smoothstep(0.5, 1.8, g_ridge * sizePx)) * smoothstep(10.0, 22.0, sizePx);
  c += mix(ROCK_LIT[m], ident, 0.7) * arris * (0.1 + 0.6 * max(lits.x, lits.y)) * ROCK_BEVEL[m] * (1.0 - 0.6 * dark);

  // A seeded web of those edges burns: hairlines that swell to wide pools where the heat gathers.
  // Every edge inside a hot patch burns, so the light runs on from edge to edge and thins out at
  // the patch's rim, never a lone stick.
  float pool = smoothstep(0.60 - 0.5 * ROCK_BURN[m], 0.86 - 0.3 * ROCK_BURN[m], along + (m == ${ROCK_MINERAL.metal} ? 0.08 : 0.2) * wear + 0.35 * wearHeat) * smoothstep(8.0, 34.0, sizePx) * open;
  for (bool fires = pool > 0.0 && ROCK_BURN[m] + wear + wearHeat > 0.0 && !matrix && !bite; fires; fires = false) {
    float widePx = ROCK_VEIN_WIDTH[m] * 3.4 / cells * (0.12 + 1.5 * pool * pool) * sizePx;
    float joint = exp(-chip.joint * chip.joint / 0.035);
    widePx *= 1.0 + 1.3 * joint;
    float drawn = max(widePx, 0.9);
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, chipPx)) * min(1.0, 0.3 + widePx / drawn);
    float spill = exp(-chipPx / (drawn * 1.6 + 0.045 * sizePx));
    float power = ROCK_VEIN[m] * smoothstep(0.0, 0.25, pool) * (0.25 + 0.95 * pool) * (0.45 + 0.55 * step(chip.pair, 0.55)) * (1.0 + 0.5 * wear + 0.6 * wearHeat);
    g_seam = max(g_seam, (mix(hot, vec3(1.0, 0.78, 0.36) * max(hot, vec3(0.6)), core * core * (0.35 * pool + 0.5 * joint)) * 1.5 * core + hot * spill * 0.42 * pool) * power);
  }

  c *= 1.0 - ${f(L.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 1.5 : 1.0);

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * g_cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * (1.0 - sliver) * exp(-(g_joint * g_joint + g_near * g_near) / 0.0016);
  // On clear glass already full of light a seam only draws; it burns where the ice is dark.
  if (m == ${ROCK_MINERAL.ice}) { bead *= 1.0 - 0.55 * lit; }
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (g_dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  c += (g_seam * bead + hot * g_hair * fine * (0.55 + 0.6 * lit)) * inside * (1.0 - 0.65 * dark);

  for (bool worn = wear > 0.0 || wearHeat > 0.0; worn; worn = false) {
    // Cracks tear through the rock from the struck side, ragged, widest near it. What shows in
    // them is the mineral's own: molten rock, white crazed ice, torn bright metal, leaking light.
    vec2 rag = vec2(rockNoise(flat2 * 7.0, seed + 41u), rockNoise(flat2 * 7.0 + 19.0, seed + 42u)) - 0.5;
    vec2 crack = rockCrack(flat2 + rag * 0.1, seed);
    float gash = clamp(wear * 1.5 + wearHeat, 0.0, 1.0);
    if (m == ${ROCK_MINERAL.ice}) {
      // Ice crazes: a white web spreads through it and patches of glass go blind with frost; the
      // rest stays dark between them, darker as it fails.
      float crazed = max(1.0 - smoothstep(0.2, 1.5, chipPx), (1.0 - smoothstep(0.1, 1.0, fineEdge)) * 0.6);
      float blind = gash * smoothstep(0.62, 0.8, 0.6 * mottle + 0.5 * chip.tone);
      c = mix(c * (1.0 - 0.45 * gash), vec3(0.3, 0.58, 0.72) * (0.28 + 0.72 * lit), blind * 0.5);
      c += vec3(0.5, 0.84, 0.98) * crazed * gash * (0.14 + 0.3 * lit + 0.25 * blind);
    }
    if (m == ${ROCK_MINERAL.metal}) {
      // Gold dents: hammered dishes with a bright near lip and a dark far wall.
      vec2 dq = q * 2.3 + 11.0 + tone * 17.0;
      vec2 dc = floor(dq);
      uint did = uint(int(dc.x) + 64) * 211u + uint(int(dc.y) + 64);
      vec2 dd = dq - dc - 0.35 - 0.3 * vec2(rockHash(seed, 14000u + did), rockHash(seed, 14400u + did));
      float bowl = 0.2 + 0.14 * rockHash(seed, 14800u + did);
      float inner = (1.0 - smoothstep(bowl * 0.8, bowl, length(dd))) * step(rockHash(seed, 15200u + did), gash * 1.1);
      float tilt = dot((dd.x * viewAcross + dd.y * viewAlong).xy / bowl, normalize(KEY_LIGHT.xy));
      c *= 1.0 - inner * (0.35 + 0.5 * clamp(tilt, -0.4, 1.0));
      c += ROCK_LIT[m] * inner * smoothstep(0.2, 0.9, -tilt) * 0.75;
    }
    if (crack.y > 0.5) {
      float gape = gash * smoothstep(0.3, 0.7, along + 0.3 * wear + 0.4 * wearHeat);
      float widthPx = ${f(L.crackWidth)} * (0.25 + 1.5 * gape) * (m == ${ROCK_MINERAL.rubble} ? 2.0 : 1.0) * sizePx;
      float drawn = max(widthPx, 1.0);
      float d = crack.x * sizePx;
      float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.6, d)) * min(1.0, widthPx + 0.25);
      float lip = exp(-d * d / (drawn * drawn * 5.0));
      c *= 1.0 - 0.75 * lip * gape;
      if (m == ${ROCK_MINERAL.metal}) {
        c = mix(c, ROCK_DEEP[m] * 0.35, core * gape);
        c += ROCK_LIT[m] * gape * smoothstep(drawn * 0.5, drawn * 0.5 + 0.8, d) * (1.0 - smoothstep(drawn * 0.5 + 0.8, drawn * 0.5 + 2.4, d)) * 0.9;
        c += hot * wearHeat * core * 1.4;
      } else {
        c += hot * ${f(L.crackGain)} * (1.0 + 0.9 * wearHeat) * gape * (core + 0.3 * lip) * inside;
      }
    }
  }
  if (torn > 0.0) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.42, 0.86, length(body));
    float ember = rockNoise(flat2 * 6.0, seed + 51u);
    c = mix(c, ROCK_DEEP[m] * 0.8 + c * 0.35 + hot * ${f(L.biteGlow)} * depth * (0.25 + 0.9 * ember), torn);
  }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.09) * (0.3 + 0.45 * mottle) * (1.0 - 0.8 * dark);

  // The rim: the edge of the mass catches the key, wide and hot there, gone on the far side.
  vec2 o = p / max(r, 1e-4);
  float toKey = smoothstep(0.05, 0.95, dot(o, normalize(KEY_LIGHT.xy)));
  float fromRim = max(at.rim, 0.0);
  float wide = (0.03 + 0.1 * toKey) * (0.55 + 0.9 * along);
  float line = exp(-fromRim / wide) * (0.35 + 0.65 * smoothstep(0.1, 0.9, facing + 0.35 * chipTone));
  float lip = (1.0 - smoothstep(0.6, 1.7, fromRim * sizePx)) * 0.8;
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (1.0 - 0.6 * dark);
  c += blazing * 0.8;
  // Opposite it, a thin cool rim of sky and a breath of the light the floor throws back.
  float toFloor = smoothstep(0.1, 0.9, dot(o, RIM_DIRECTION));
  float edge = 1.0 - smoothstep(0.7, 2.1 + 0.012 * sizePx, fromRim * sizePx);
  c += toFloor * (mix(${glslVec3(COOL_RIM)}, ident, 0.3) * edge * (0.5 + 0.4 * chipTone) + hot * exp(-fromRim / 0.06) * 0.2 * (1.0 - 0.6 * dark));

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + g_seam * smoothstep(0.7, 1.6, max(g_seam.r, g_seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + 0.4 * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (scorch > 0.0) {
    vec3 pit = eye - hit;
    float far = dot(pit, pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-far / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L.scorchGain)} * exp(-far / ${f(L.scorchSize)});
  }
  vec3 thrown = burstLight(world, between, at.height * size) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * (0.3 + 0.9 * shade) * ${f(L.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The blow's light rakes the faces turned toward it, and the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    vec3 toward = vec3(hit.xy * ${f(L.spillOut)}, hit.z + ${f(L.spillHeight)}) - eye;
    float far = length(toward);
    float spill = max(dot(between, toward / far), 0.0) * exp(-far * far / ${f(L.spillReach * L.spillReach)});
    thrown += blaze * spill * ${f(L.spillGain)} * flash * (1.0 - 0.45 * lit) * (0.35 + 0.8 * shade);
    float wide = max(1.0, size / ${f(L.spotFullSize)});
    float near = dot(eye - hit, eye - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L.spotGain)} * (exp(-near / ${f(L.spotCore)}) + 0.35 * exp(-near / ${f(L.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  vec3 filled = c + thrown;
  float before = max(c.r, max(c.g, c.b));
  float after = max(filled.r, max(filled.g, filled.b));
  float most = min(${f(L.thrownPeak)}, before * ${f(L.thrownLift)} + ${f(L.thrownFloor)});
  c = filled * min(1.0, max(before, most) / max(after, 1e-4)) + contact;
  // The whole struck face jumps near white, its chips still showing in it.
  if (flash > 0.0 && at.row == struckRow) {
    // Whitest at the blow and running out to the mineral's own light, so it reads as lit, never cut out.
    float heat = exp(-1.6 * dot(eye.xy - hit.xy, eye.xy - hit.xy));
    c = mix(c, mix(ident, vec3(1.0), 0.3 + 0.5 * heat) * (0.5 + 0.5 * shade + 0.35 * heat) + 0.4 * c, flash * ${f(L.flashGain)});
  }
  c *= 1.0 + ${f(L.heatLift)} * wearHeat;
  return vec4(c, cover);
}`;
	var VIEW = `
uniform vec4 u_view; // center x, center y, 2 * zoom / width, -2 * zoom / height
float depthAt(float height) { return clamp(0.5 - height * 0.002, -0.99, 0.99); }
vec4 clipAt(vec2 world, float height) {
  return vec4((world - u_view.xy) * u_view.zw, depthAt(height), 1.0);
}
`;
	var OFFSCREEN = "gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return;";
	var LINE_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_segment;
layout(location = 2) in vec4 i_style; // half width, glow, r, g
layout(location = 3) in vec4 i_tail;  // b, alpha, occlusion, contour level and rail key
uniform float u_pixel;      // world units per device pixel
uniform float u_height;     // draw height for depth testing
uniform float u_widthScale; // world units per row width unit
uniform float u_floorLit;   // 1: the contour pass
uniform vec3 u_focusLine;   // the lit contour level, its rail, the most light on it (0 = off)
out vec2 v_local;
out vec2 v_world;
flat out float v_length;
flat out vec4 v_style;
flat out vec4 v_tail;
flat out float v_focused;
flat out float v_rail;
flat out uint v_near; // the floor lights that reach this segment
${CONTOUR_RAIL_GLSL}
${FLOOR_LIGHT_NEAR_GLSL}
${FLOOR_SURGE_INK_GLSL}
void main() {
  vec2 a = i_segment.xy;
  vec2 b = i_segment.zw;
  vec2 d = b - a;
  float len = length(d);
  vec2 t = len > 1e-5 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  float halfWidth = i_style.x * u_widthScale;
  float glow = i_style.y * u_widthScale;
  vec2 levelRail = contourRowLevelRail(i_tail.w);
  bool onRail = abs(levelRail.x - u_focusLine.x) < 0.25 && abs(levelRail.y - u_focusLine.y) < 0.5;
  float focused = u_focusLine.z > 0.0 && onRail ? 1.0 : 0.0;
  float lockMax = focused * u_focusLine.z;
  float reach = halfWidth + ${glslFloat(CONTOUR_LOCK_LOOK.widen)} * u_widthScale * lockMax
    + glow * (1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGrowth)} * lockMax) * 2.5 + u_pixel * 1.5;
  // A contour runs on into its next segment within a few degrees, so its quad only has to fill
  // the wedge between them; any other line needs room for the whole glow past its end.
  float past = u_floorLit > 0.5 ? reach * 0.16 + u_pixel : reach;
  float along = mix(-past, len + past, a_corner.x);
  v_local = vec2(along, a_corner.y * reach);
  vec2 world = a + t * along + n * a_corner.y * reach;
  v_near = 0u;
  if (u_floorLit > 0.5) {
    v_near = floorLightsNear((a + b) * 0.5, len * 0.5 + past + reach + ${glslFloat(FLOOR_SURGE.bowMost)});
    // The ink bows with the ground under it, column by column along the strip.
    world += surgeBow(surgeUv(a + t * clamp(along, 0.0, len)));
  }
  v_world = world;
  v_length = len;
  v_style = vec4(halfWidth, glow, i_style.zw);
  v_tail = i_tail;
  // A contour row keeps its distance along the rail where other lines keep their occlusion.
  v_rail = i_tail.z;
  v_focused = focused;
  gl_Position = clipAt(world, u_height);
}`;
	var LINE_FRAGMENT = `${HEADER}
in vec2 v_local;
in vec2 v_world;
flat in float v_length;
flat in vec4 v_style;
flat in vec4 v_tail;
flat in float v_focused;
flat in float v_rail;
flat in uint v_near;
uniform float u_pixel;
uniform float u_widthScale;
uniform float u_glowAlpha;
uniform vec4 u_focus;      // along, loop, way, strength
uniform vec4 u_reach;      // ahead, behind, how far it is dark from the ship, light kept there
uniform vec4 u_pulse;      // engage pulse reach, strength; the ride's comets: how far run, strength
uniform vec3 u_focusColor;
uniform float u_floorLit;  // 1: contour ink, lit by the floor lights
uniform sampler2D u_floor;
uniform vec4 u_floorMap;   // relief origin x, y, samples per world unit, 1 / samples per side (0: none)
out vec4 outColor;
${CONTOUR_LOCK_GLSL}
${FLOOR_LIGHT_GLSL}
${RELIEF_GLSL}
${FLOOR_SURGE_INK_GLSL}
void main() {
  float dx = max(max(-v_local.x, v_local.x - v_length), 0.0);
  float d = length(vec2(dx, v_local.y));
  vec3 color = vec3(v_style.z, v_style.w, v_tail.x);
  float alpha = v_tail.y;
  float pocket = 1.0;
  vec3 swell = vec3(0.0);
  if (u_floorLit > 0.5) {
    vec3 n = u_floorMap.w > 0.0
      ? reliefSampleNormal(sampleReliefFast(u_floor, v_world, u_floorMap))
      : vec3(0.0, 0.0, 1.0);
    pocket = litInkOn(v_near, v_world, n, color, alpha);
    swell = texture(u_surge, surgeUv(v_world)).rgb;
  }
  float halfWidth = v_style.x;
  float glowRadius = max(v_style.y, 1e-4);
  float swollen = max(swell.r, max(swell.g, swell.b));
  if (swollen > 1e-3) {
    // A swell of the floor lights every line it passes under in its own color.
    float lit = min(1.0, swollen);
    color = mix(color, swell / swollen, lit * ${glslFloat(FLOOR_SURGE.inkTint)});
    alpha = min(1.0, alpha * (1.0 + ${glslFloat(FLOOR_SURGE.inkGain)} * swollen));
    halfWidth += ${glslFloat(FLOOR_SURGE.inkWiden)} * lit * u_widthScale;
  }
  float glowGain = 1.0;
  if (v_focused > 0.5) {
    // The lock look is sized in CSS pixels, like the contour ink it lights.
    float lock = railLight(v_rail + clamp(v_local.x, 0.0, v_length), u_focus, u_reach, u_pulse);
    float cssHalf = halfWidth / u_widthScale;
    float cssGlow = glowRadius / u_widthScale;
    glowGain = lockedInk(lock, u_focusColor, color, alpha, cssHalf, cssGlow);
    halfWidth = cssHalf * u_widthScale;
    glowRadius = cssGlow * u_widthScale;
  }
  alpha *= pocket;
  float drawnHalf = max(halfWidth, u_pixel * 0.5);
  float core = 1.0 - smoothstep(drawnHalf - u_pixel * 0.5, drawnHalf + u_pixel * 0.5, d);
  // Sub-pixel cores keep their brightness as coverage rather than vanishing.
  core *= min(1.0, halfWidth / (u_pixel * 0.5));
  float glow = exp(-(d * d) / (glowRadius * glowRadius)) * (v_style.y > 0.0 ? u_glowAlpha * glowGain : 0.0);
  float light = (core + glow) * alpha;
  outColor = vec4(color * light, u_floorLit > 0.5 ? 0.0 : min(1.0, core * alpha) * v_tail.z);
}`;
	/** Headlight beams (`headlights.ts`): one quad of floor per beam, added under every body. */
	var HEADLIGHT_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec4 i_a; // x, y, axis x, y
layout(location = 1) in vec4 i_b; // light, first wreck along and across, second along
layout(location = 2) in vec4 i_c; // second across, third along and across, unused
flat out vec4 v_b;
flat out vec4 v_c;
out vec2 v_local;
void main() {
  v_b = i_b;
  v_c = i_c;
  v_local = vec2(float(gl_VertexID & 1) * ${glslFloat(HEADLIGHT.range)},
                 float((gl_VertexID & 2) - 1) * ${glslFloat(HEADLIGHT_HALF_WIDTH)});
  vec2 across = vec2(-i_a.w, i_a.z);
  gl_Position = clipAt(i_a.xy + i_a.zw * v_local.x + across * v_local.y, 0.0);
}`;
	var HEADLIGHT_FRAGMENT = `${HEADER}
flat in vec4 v_b;
flat in vec4 v_c;
in vec2 v_local;
out vec4 outColor;
${HEADLIGHT_GLSL}
void main() {
  outColor = headlight(v_local, v_b.x, v_b.yz, vec2(v_b.w, v_c.x), v_c.yz);
}`;
	/** Vertex-pulled static meshes: every model in one instanced draw. */
	var MESH_VERTEX = `${HEADER}${VIEW}
uniform highp sampler2D u_atlas;
layout(location = 0) in vec4 i_a; // x, y, scale, angle
layout(location = 1) in vec4 i_b; // base, count, bank, lift
layout(location = 2) in vec4 i_c; // identity rgb, gloss
layout(location = 3) in vec4 i_d; // albedo, flash, glow, alpha
layout(location = 4) in vec4 i_e; // depth bias, assembly spread, rim strength, hero
layout(location = 5) in vec4 i_f; // cargo fill, cargo lamp, muzzle light, unused
flat out vec2 v_cargo;
uniform float u_heroes; // 1: drawing only hero hulls' light; 0: everything else
${`
uniform float u_shadow;
uniform vec2 u_shadowDir;
uniform float u_time;     // effects-clock seconds, for the beacon strobe
out vec3 v_normal;
flat out float v_glowOnly;
flat out vec3 v_strobe;
flat out float v_material;
flat out float v_jitter;
out float v_edge;
flat out vec4 v_identity; // rgb, gloss
flat out vec4 v_look;     // albedo, flash, glow, alpha
flat out float v_rim;
out vec2 v_world;
${PLACEMENT_GLSL}
${BEACON_GLSL}`}
vec4 atlasTexel(int texel) {
  return texelFetch(u_atlas, ivec2(texel % ${ATLAS_WIDTH}, texel / ${ATLAS_WIDTH}), 0);
}
void main() {
  int vertexId = gl_VertexID;
  if (float(vertexId) >= i_b.y || (i_e.w > 0.5) != (u_heroes > 0.5)) { ${OFFSCREEN} }
  int texel = (int(i_b.x) + vertexId) * 2;
  vec4 t0 = atlasTexel(texel);
  vec4 t1 = atlasTexel(texel + 1);
  vec3 local = t0.xyz;
  if (i_e.y > 0.0) {
    // A deploying hull: the facet starts out along its centroid direction ('centroid' is a GLSL keyword).
    int first = (int(i_b.x) + vertexId - vertexId % 3) * 2;
    vec2 middle = atlasTexel(first).xy + atlasTexel(first + 2).xy + atlasTexel(first + 4).xy;
    float reach = length(middle);
    local = assembleVertex(local, reach > 1e-4 ? middle / reach : vec2(0.0), i_e.y);
  }
  vec3 p = bankVertex(local, i_b.z, i_a.w);
  v_normal = orientNormal(t1.xyz, i_b.z, i_a.w);
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_edge = t0.w;
  v_identity = i_c;
  v_look = i_d;
  v_cargo = i_f.xy;
  v_rim = i_e.z;
  // A hero hull is drawn whole in its own tile (heroHulls.ts); the scene keeps only its light for the bloom.
  v_glowOnly = i_e.w > 0.5 ? 1.0 : 0.0;
  v_strobe = beaconLight(u_time, local);
  vec2 world = placeVertex(i_a.xy, p.xy, i_a.z);
  float height = (i_b.w + p.z) * i_a.z + i_e.x;
  if (u_shadow > 0.5) {
    // Only bodies cast the shadow; mounted parts would darken it twice.
    if (v_material != ${MESH_MATERIAL.body}.0 && v_material != ${MESH_MATERIAL.paint}.0) { ${OFFSCREEN} }
    world += u_shadowDir * (i_b.w + t0.z) * i_a.z;
    height = 0.0;
  }
  v_world = world;
  gl_Position = clipAt(world, height);
}`;
	/**
	* Rocks: one square per rock, on which the fragment stage finds the height
	* field its planes cut (`ROCK_FORM_GLSL`) and lights every pixel of it
	* (`rockPixel`), so the outline, the face edges and the seams along them are
	* smooth at every size. The shadow pass draws the same outline once, cast away
	* from the key and feathered, over the soft contact shadow round the foot.
	*/
	var ROCK_ROW = `layout(location = 0) in vec4 i_a; // x, y, size, lift
layout(location = 1) in vec4 i_b; // form row, seed, flash, alpha
layout(location = 2) in vec4 i_c; // hit x, y, z (view axes), squash
layout(location = 3) in vec4 i_d; // mineral, core glow, damage, heat
layout(location = 4) in vec4 i_e; // struck x, y, z (first blow, body axes), scorch
layout(location = 5) in vec4 i_f; // turn, body to view
// A point of the rock's view to the world. Pressed flatter along the blow: only ever inward.
vec2 rockWorld(vec2 local) {
  vec2 blow = i_c.xy / max(length(i_c.xy), 1e-3);
  return i_a.xy + (local - blow * dot(local, blow) * i_c.w) * i_a.z;
}
vec2 rockCorner() {
  return vec2(gl_VertexID == 1 || gl_VertexID == 2 || gl_VertexID == 4 ? 1.0 : -1.0,
              gl_VertexID == 2 || gl_VertexID == 4 || gl_VertexID == 5 ? 1.0 : -1.0);
}`;
	/**
	* The shadows rocks throw on the floor. A program of its own: a software
	* renderer runs every branch of a shader, and this quad is the larger one.
	*/
	var ROCK_SHADOW_VERTEX = `${HEADER}${VIEW}
${ROCK_ROW}
uniform vec2 u_shadowDir;
flat out int v_form;
flat out vec4 v_turn;
flat out float v_alpha;
flat out vec2 v_cast; // offset of the cast shadow, in radii
out vec2 v_local;
void main() {
  v_form = int(i_b.x + 0.5);
  v_turn = i_f;
  v_alpha = i_b.w;
  v_cast = u_shadowDir * (i_a.w + ${glslFloat(ROCK_SHADOW.reach)});
  v_local = rockCorner() * (${glslFloat(ROCK_SHADOW.spread + ROCK_SHADOW.soft)} + length(v_cast));
  gl_Position = clipAt(rockWorld(v_local), 0.0);
}`;
	var ROCK_SHADOW_FRAGMENT = `${HEADER}
uniform highp sampler2D u_forms;
flat in int v_form;
flat in vec4 v_turn;
flat in float v_alpha;
flat in vec2 v_cast;
in vec2 v_local;
out vec4 outColor;
${ROCK_FORM_GLSL}
${ROCK_OUTLINE_GLSL}
void main() {
  rockTurn(v_turn);
  float contact = ${glslFloat(ROCK_SHADOW.contact)} * (1.0 - smoothstep(${glslFloat(ROCK_SHADOW.core * ROCK_SHADOW.spread)}, ${glslFloat(ROCK_SHADOW.spread)}, length(v_local - v_cast * 0.3)));
  // Only the ring its outline falls in needs the outline: inside it is dark, outside clear, and
  // under the rock itself nothing shows.
  vec2 at = v_local - v_cast;
  float from = length(at);
  float dark = from > ${glslFloat(1 + ROCK_SHADOW.soft)} ? 0.0 : 1.0;
  bool hidden = v_alpha >= 1.0 && rockDepth(v_form, v_local) > 0.0;
  if (dark > 0.0 && !hidden && rockDepth(v_form, at) < ${glslFloat(ROCK_SHADOW.soft)}) {
    dark = smoothstep(${glslFloat(-ROCK_SHADOW.soft)}, ${glslFloat(ROCK_SHADOW.soft)}, rockOutline(v_form, at, ${glslFloat(ROCK_SHADOW.soft)}));
  }
  dark *= ${SHADING.shadowAlpha.toFixed(3)};
  outColor = vec4(0.0, 0.0, 0.0, (1.0 - (1.0 - contact) * (1.0 - dark)) * v_alpha);
}`;
	var ROCK_VERTEX = `${HEADER}${VIEW}
uniform highp sampler2D u_forms;
${ROCK_ROW}
uniform float u_pixel;
flat out vec4 v_a;
flat out vec4 v_b;
flat out vec4 v_c;
flat out vec4 v_d;
flat out vec4 v_e;
flat out vec4 v_turn;
flat out int v_struckRow;
out vec2 v_local;
out vec2 v_world;
${ROCK_FORM_GLSL}
void main() {
  rockTurn(i_f);
  v_a = i_a;
  v_b = i_b;
  v_c = i_c;
  v_d = i_d;
  v_e = i_e;
  v_turn = i_f;
  v_struckRow = i_b.z > 0.0 ? rockShape(int(i_b.x + 0.5), i_c.xy * 0.7).row : -1;
  v_local = rockCorner() * (1.0 + u_pixel / max(i_a.z, 1e-3));
  v_world = rockWorld(v_local);
  gl_Position = clipAt(v_world, (i_a.w + 0.3) * i_a.z);
}`;
	var ROCK_FRAGMENT = `${HEADER}
uniform highp sampler2D u_forms;
flat in vec4 v_a;
flat in vec4 v_b;
flat in vec4 v_c;
flat in vec4 v_d;
flat in vec4 v_e;
flat in vec4 v_turn;
flat in int v_struckRow;
in vec2 v_local;
in vec2 v_world;
uniform float u_pixel; // world units per device pixel
out vec4 outColor;
${FACET_HASH_GLSL}
${SHADING_GLSL}
${ROCK_HASH_GLSL}
${ROCK_MINERAL_GLSL}
${ROCK_FORM_GLSL}
${ROCK_FACE_GLSL}
${ROCK_CRACK_GLSL}
${BURST_LIGHT_GLSL}
${ROCK_PIXEL_GLSL}
void main() {
  if (dot(v_local, v_local) > 1.0 + 4.0 * u_pixel / v_a.z) { discard; }
  rockTurn(v_turn);
  vec4 lit = rockPixel(int(v_b.x + 0.5), v_local, v_a.z / u_pixel, int(v_d.x + 0.5), uint(v_b.y),
                       v_d.z, clamp(v_d.w, 0.0, 1.0), v_d.y, v_b.z, v_c.xyz, v_struckRow, v_e.w,
                       v_e.xyz, v_world, v_a.z);
  float cover = lit.a;
  if (cover <= 0.0) { discard; }
  vec3 light = lit.rgb;
  // A half-covered pixel of a rim brighter than white must still read as half.
  light *= mix(1.0 / max(1.0, max(light.r, max(light.g, light.b))), 1.0, cover);
  outColor = vec4(light * cover, cover) * v_b.w;
}`;
	var MESH_FRAGMENT = `${HEADER}
in vec3 v_normal;
flat in float v_glowOnly;
flat in vec3 v_strobe;
flat in float v_material;
flat in float v_jitter;
in float v_edge;
flat in vec4 v_identity;
flat in vec4 v_look;
flat in float v_rim;
in vec2 v_world;
flat in vec2 v_cargo;
uniform float u_shadow;
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${BURST_LIGHT_GLSL}
${CARGO_GLSL}
void main() {
  if (u_shadow > 0.5) {
    float soft = 1.0 - v_edge * v_edge;
    outColor = vec4(0.0, 0.0, 0.0, ${SHADING.shadowAlpha.toFixed(3)} * soft * v_look.w);
    return;
  }
  vec3 base;
  float gloss;
  vec3 emissive;
  resolveSurface(v_material, v_jitter, v_identity.rgb, v_look.x, v_identity.a, v_look.z,
                 base, gloss, emissive);
  if (v_material == ${MESH_MATERIAL.beacon}.0) {
    emissive *= v_strobe;
  } else if (v_material == ${MESH_MATERIAL.cargo}.0) {
    fillCargoCell(v_jitter, v_cargo.x, v_cargo.y, base, gloss, emissive);
  }
  if (v_glowOnly > 0.5) {
    outColor = vec4(emissive * v_look.w, 0.0);
    return;
  }
  vec3 color = shadeFacet(normalize(v_normal), base, gloss, v_edge, v_identity.rgb, v_rim,
                          v_look.y, emissive, 0.0);
  color += burstLight(v_world, normalize(v_normal), 0.0) * (base + 0.12);
  outColor = vec4(color * v_look.w, v_look.w);
}`;
	/**
	* Additive light ribbons (engine exhaust): plain triangles the scene builder
	* lays along a path, at effect height. Light falls off across the width, with a
	* core where the ribbon is still hot: the ribbon's own hue at full strength, white only at
	* its hottest. A churning ribbon breaks into billows that ride along with its gas.
	*/
	var RIBBON_VERTEX_SHADER = `${HEADER}${VIEW}
layout(location = 0) in vec4 a_point; // x, y, across, heat
layout(location = 1) in vec4 a_color;
layout(location = 2) in vec2 a_gas; // place along the gas, churn
out float v_across;
out float v_heat;
out vec4 v_color;
out vec2 v_gas;
void main() {
  v_gas = a_gas;
  v_across = a_point.z;
  v_heat = a_point.w;
  v_color = a_color;
  gl_Position = clipAt(a_point.xy, 12.0);
}`;
	var RIBBON_FRAGMENT = `${HEADER}
in float v_across;
in float v_heat;
in vec4 v_color;
in vec2 v_gas;
out vec4 outColor;
float lattice(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float billow(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lattice(i), lattice(i + vec2(1.0, 0.0)), f.x),
             mix(lattice(i + vec2(0.0, 1.0)), lattice(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float across = v_across * v_across;
  // Both fall to nothing at the ribbon's edge, so its triangles never show an outline.
  float haze = exp(-across * ${glslFloat(RIBBON_LOOK.hazeFalloff)}) * (1.0 - across);
  float narrow = mix(${glslFloat(RIBBON_LOOK.coreFalloff)}, ${glslFloat(RIBBON_LOOK.hotFalloff)}, clamp(v_heat, 0.0, 1.0));
  float core = exp(-across * narrow) * (1.0 - across) * v_heat;
  if (v_gas.y > 0.0) {
    vec2 p = vec2(v_gas.x, v_across * 1.4 + 31.0);
    float gas = billow(p) * 0.65 + billow(p * 2.3 + 7.0) * 0.35;
    haze *= mix(1.0, smoothstep(0.28, 0.68, gas) * ${glslFloat(RIBBON_LOOK.billowGain)}, v_gas.y);
    core *= mix(1.0, 0.45 + 1.1 * gas, v_gas.y);
  }
  vec3 hue = v_color.rgb / max(max(v_color.r, max(v_color.g, v_color.b)), 1e-3);
  vec3 hot = mix(hue, ${glslVec3(RIBBON_LOOK.core)}, smoothstep(${glslFloat(RIBBON_LOOK.whiteFrom)}, 1.0, v_heat));
  vec3 c = (v_color.rgb * haze * ${glslFloat(RIBBON_LOOK.hazeGain)} + hot * core * ${glslFloat(RIBBON_LOOK.coreGain)}) * v_color.a;
  outColor = vec4(c, 0.0);
}`;
	/**
	* The floor's surge field: one soft ridge per instance (a dome when it has no length), gathered with a MAX blend into a target
	* `FLOOR_SURGE.divisor` times smaller than the canvas. Light in rgb, height in alpha.
	*/
	var SURGE_VERTEX = `${HEADER}
uniform vec4 u_view; // centre x, y, 2 * zoom / width, -2 * zoom / height
layout(location = 0) in vec4 i_run; // start x, y, end x, y
layout(location = 1) in vec4 i_light; // r, g, b, radius
layout(location = 2) in vec4 i_height;
out vec2 v_at; // radii along the ridge from its start, and off it
flat out float v_length;
flat out vec4 v_swell;
void main() {
  float radius = i_light.w;
  vec2 run = i_run.zw - i_run.xy;
  float len = length(run);
  vec2 along = len > 1e-3 ? run / len : vec2(1.0, 0.0);
  v_length = len / radius;
  v_at = mix(vec2(-${glslFloat(SURGE_EDGE)}), vec2(v_length + ${glslFloat(SURGE_EDGE)}, ${glslFloat(SURGE_EDGE)}), vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)));
  v_swell = vec4(i_light.rgb, i_height.x / ${glslFloat(FLOOR_SURGE.heightUnit)});
  vec2 world = i_run.xy + (along * v_at.x + vec2(-along.y, along.x) * v_at.y) * radius;
  gl_Position = vec4((world - u_view.xy) * u_view.zw, 0.0, 1.0);
}`;
	var SURGE_FRAGMENT = `${HEADER}
in vec2 v_at;
flat in float v_length;
flat in vec4 v_swell;
out vec4 outColor;
void main() {
  // A gaussian that reaches exactly zero at the quad's edge.
  vec2 off = vec2(v_at.x - clamp(v_at.x, 0.0, v_length), v_at.y);
  outColor = v_swell * max(0.0, (exp(-dot(off, off)) - 0.0079) / 0.9921);
}`;
	/** Particles: closed-form motion from their spawn rows. */
	var PARTICLE_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 p_a; // x0, y0, vx, vy
layout(location = 2) in vec4 p_b; // t0, life, size0, size1
layout(location = 3) in vec4 p_c; // rgba
layout(location = 4) in vec4 p_d; // kind, drag, curl, seed
uniform float u_time;
out vec2 v_uv;
flat out vec4 v_color;
flat out vec4 v_kind;
out float v_progress;
flat out float v_stretch;
flat out vec2 v_axis;
${PARTICLE_MOTION_GLSL}
void main() {
  float age = u_time - p_b.x;
  if (age < 0.0 || age > p_b.y || p_b.y <= 0.0) { ${OFFSCREEN} }
  float progress = age / p_b.y;
  float drag = p_d.y;
  vec2 position = vec2(particleAxis(p_a.x, p_a.z, drag, age), particleAxis(p_a.y, p_a.w, drag, age));
  vec2 velocity = p_a.zw * exp(-drag * age);
  if (p_d.z != 0.0) {
    float launch = length(p_a.zw);
    vec2 normal = launch > 1e-3 ? vec2(-p_a.w, p_a.z) / launch : vec2(0.0, 1.0);
    position += normal * particleCurl(p_d.z, p_d.w, age, progress);
  }
  float size = particleSize(p_b.z, p_b.w, progress);
  vec2 axis = vec2(1.0, 0.0);
  vec2 extent = vec2(size);
  v_stretch = 1.0;
  if (p_d.x == ${PARTICLE_KIND.spark}.0) {
    float speed = length(velocity);
    axis = speed > 1e-3 ? velocity / speed : vec2(1.0, 0.0);
    extent = vec2(size + speed * 0.035, size);
    v_stretch = extent.x / extent.y;
  } else {
    float spin = p_d.w * 6.2831853 + age * (fract(p_d.w * 7.0) - 0.5) * 1.5;
    axis = vec2(cos(spin), sin(spin));
  }
  vec2 side = vec2(-axis.y, axis.x);
  v_axis = axis;
  v_uv = a_corner;
  v_color = p_c;
  v_kind = p_d;
  v_progress = progress;
  float height = p_d.x == ${PARTICLE_KIND.dust}.0 ? ${glslFloat(DUST_LOOK.height)} : 12.0;
  gl_Position = clipAt(position + axis * a_corner.x * extent.x + side * a_corner.y * extent.y, height);
}`;
	var PARTICLE_FRAGMENT = `${HEADER}
in vec2 v_uv;
flat in vec4 v_color;
flat in vec4 v_kind;
in float v_progress;
flat in float v_stretch;
flat in vec2 v_axis;
out vec4 outColor;
float dustCell(vec2 p) {
  vec2 cell = floor(p);
  vec2 t = p - cell;
  t = t * t * (3.0 - 2.0 * t);
  vec4 h = fract(sin(vec4(0.0, 1.0, 57.0, 58.0) + cell.x + cell.y * 57.0) * 9143.17);
  return mix(mix(h.x, h.y, t.x), mix(h.z, h.w, t.x), t.y);
}
float dustBillow(vec2 p) {
  return dustCell(p) * 0.62 + dustCell(p * 2.3 + 11.0) * 0.38;
}
void main() {
  float kind = v_kind.x;
  float f = v_progress;
  float r = length(v_uv);
  vec3 c = vec3(0.0);
  float a = 0.0;
  if (kind == ${PARTICLE_KIND.spark}.0) {
    vec2 q = vec2(max(abs(v_uv.x) * v_stretch - (v_stretch - 1.0), 0.0), v_uv.y);
    float m = max(0.0, 1.0 - length(q));
    m *= m;
    c = mix(vec3(1.0, 0.93, 0.75), v_color.rgb, smoothstep(0.0, 0.45, f)) * m * (1.0 - f) * v_color.a;
  } else if (kind == ${PARTICLE_KIND.fire}.0) {
    float m = smoothstep(1.0, 0.0, r);
    m *= m * (0.8 + 0.2 * sin(v_uv.x * 7.0 + v_kind.w * 40.0) * sin(v_uv.y * 6.0 + v_kind.w * 23.0));
    vec3 hot = mix(vec3(1.0, 0.88, 0.6) * 2.4, v_color.rgb * 1.7, smoothstep(0.0, 0.3, f));
    hot = mix(hot, vec3(0.3, 0.06, 0.02), smoothstep(0.45, 1.0, f));
    c = hot * m * (1.0 - f * f) * v_color.a;
  } else if (kind == ${PARTICLE_KIND.smoke}.0) {
    float noise = 0.72 + 0.28 * sin(v_uv.x * 4.7 + v_kind.w * 20.0) * sin(v_uv.y * 4.1 + v_kind.w * 13.0);
    float m = smoothstep(1.0, 0.15, r) * noise;
    a = m * v_color.a * (1.0 - f) * smoothstep(0.0, 0.12, f);
    c = v_color.rgb * a;
  } else if (kind == ${PARTICLE_KIND.dust}.0) {
    vec2 key = normalize(${glslVec3(KEY_LIGHT)}.xy);
    vec2 side = vec2(-v_axis.y, v_axis.x);
    vec2 p = v_uv * 1.9 + v_kind.w * vec2(83.0, 61.0);
    float billow = dustBillow(p);
    // Thicker here than one step toward the light: this flank of the billow faces it.
    float toward = billow - dustBillow(p + 0.34 * vec2(dot(key, v_axis), dot(key, side)));
    float fray = smoothstep(${glslFloat(DUST_LOOK.frayFrom)}, 1.0, f);
    float body = 1.0 - r * r + (billow - 0.5) * 1.5 - fray * 1.35;
    a = smoothstep(0.0, 0.75, body) * v_color.a * smoothstep(0.0, 0.04, f) * (1.0 - fray * fray);
    float across = dot(v_axis * v_uv.x + side * v_uv.y, key);
    float lit = clamp(0.5 + 0.42 * across + 1.5 * toward, 0.0, 1.0);
    float glow = 1.0 - smoothstep(0.0, ${glslFloat(DUST_LOOK.coolBy)}, f);
    // The glow burns in the billow's own color, deepened, and leaves its hollows dark.
    vec3 burning = v_color.rgb * v_color.rgb * (${glslFloat(DUST_LOOK.glow)} * glow * glow * smoothstep(0.3, 0.85, billow));
    c = a * (v_color.rgb * mix(${glslFloat(DUST_LOOK.far)}, ${glslFloat(DUST_LOOK.key)}, lit) + burning);
  } else if (kind == ${PARTICLE_KIND.flash}.0) {
    float m = exp(-r * r * 3.5) * (1.0 - f) * (1.0 - f);
    c = v_color.rgb * m * v_color.a;
  } else if (kind == ${PARTICLE_KIND.ring}.0) {
    float m = smoothstep(0.12, 0.0, abs(r - 0.85)) * (1.0 - f) * (1.0 - f);
    c = v_color.rgb * m * v_color.a;
  } else {
    float m = exp(-r * r * 5.0) * (1.0 - f * f);
    c = v_color.rgb * m * v_color.a;
  }
  outColor = vec4(c, a);
}`;
	var FULLSCREEN_VERTEX = `${HEADER}
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
	/**
	* The quality governor renders the scene into the lower-left part of a target
	* allocated once at the backbuffer's ratio, so a render-scale step never
	* reallocates a GPU target. Post passes read that part only, clamped half a
	* texel inside it so linear filtering never reaches stale pixels beyond it.
	*/
	var SCENE_RECT_GLSL = `vec2 sceneUv(vec2 uv) {
  return min(uv, u_sceneRect.zw);
}`;
	/** Bright pass: keeps emissive and specular peaks only, above the contour ink. */
	var BRIGHT_FRAGMENT = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_source;
uniform vec2 u_texel;
uniform float u_threshold;
uniform vec4 u_sceneRect; // governed sub-rectangle of the scene target: uv scale, uv clamp
out vec4 outColor;
${SCENE_RECT_GLSL}
void main() {
  vec2 uv = v_uv * u_sceneRect.xy;
  vec3 s = (texture(u_source, sceneUv(uv + u_texel * vec2(-1.0, -1.0))).rgb
          + texture(u_source, sceneUv(uv + u_texel * vec2(1.0, -1.0))).rgb
          + texture(u_source, sceneUv(uv + u_texel * vec2(-1.0, 1.0))).rgb
          + texture(u_source, sceneUv(uv + u_texel * vec2(1.0, 1.0))).rgb) * 0.25;
  float l = max(s.r, max(s.g, s.b));
  float knee = clamp(l - u_threshold + 0.25, 0.0, 0.5);
  knee = knee * knee * 2.0;
  float weight = max(knee, l - u_threshold) / max(l, 1e-4);
  outColor = vec4(s * weight, 1.0);
}`;
	var BLUR_FRAGMENT = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_source;
uniform vec2 u_direction;
out vec4 outColor;
void main() {
  vec3 c = texture(u_source, v_uv).rgb * 0.2270270;
  c += (texture(u_source, v_uv + u_direction * 1.3846154).rgb
      + texture(u_source, v_uv - u_direction * 1.3846154).rgb) * 0.3162162;
  c += (texture(u_source, v_uv + u_direction * 3.2307692).rgb
      + texture(u_source, v_uv - u_direction * 3.2307692).rgb) * 0.0702703;
  outColor = vec4(c, 1.0);
}`;
	/** The composite covers the screen in this many tiles, each lit only by the floor lights that reach it. */
	var COMPOSITE_TILES = {
		across: 20,
		down: 12
	};
	var COMPOSITE_VERTEX = `${HEADER}
uniform vec4 u_world;    // view center x, y, visible world width, height
out vec2 v_uv;
flat out uint v_near;
${FLOOR_LIGHT_NEAR_GLSL}
void main() {
  const vec2 tiles = vec2(${glslFloat(COMPOSITE_TILES.across)}, ${glslFloat(COMPOSITE_TILES.down)});
  vec2 tile = vec2(float(gl_InstanceID % ${COMPOSITE_TILES.across}), float(gl_InstanceID / ${COMPOSITE_TILES.across}));
  v_uv = (tile + vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1))) / tiles;
  vec2 middle = u_world.xy + ((tile + 0.5) / tiles - 0.5) * vec2(u_world.z, -u_world.w);
  v_near = floorLightsNear(middle, length(u_world.zw / tiles) * 0.5);
  gl_Position = vec4(v_uv * 2.0 - 1.0, 0.0, 1.0);
}`;
	/**
	* One composite: the contour floor (the relief shaded per pixel, deep star dust,
	* floor-light pools raking across the relief and contact shadows) under the scene,
	* bloom, tonemap shoulder, vignette, dither. The scene target starts
	* transparent and every pass blends premultiplied, so its alpha is how much of the
	* floor is covered.
	*/
	var COMPOSITE_FRAGMENT = `${HEADER}
in vec2 v_uv;
flat in uint v_near;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform sampler2D u_floor;
uniform float u_bloomGain;
uniform float u_aspect;
uniform vec4 u_sceneRect;
uniform vec4 u_world;    // view center x, y, visible world width, height
uniform sampler2D u_floorControls;
uniform vec4 u_floorMap; // relief origin x, y, samples per world unit, 1 / samples per side (0: no floor)
uniform vec3 u_void;
uniform vec2 u_dustScale; // world units per device pixel, world units per CSS pixel
uniform vec2 u_sheenDrift; // where the light over the flats has slid to, in turns of its tiles
uniform vec2 u_dustStreak; // the dust's speed streak, half-length vector in world units
out vec4 outColor;
${SHADING_GLSL}
${SCENE_RECT_GLSL}
${RELIEF_GLSL}
${FLOOR_MATERIAL_GLSL}
${STAR_DUST_GLSL}
${FLOOR_LIGHT_GLSL}
${FLOOR_SURGE_GROUND_GLSL}
${POST_GLSL}
void main() {
  vec4 scene = texture(u_scene, sceneUv(v_uv * u_sceneRect.xy));
  vec2 world = u_world.xy + (v_uv - 0.5) * vec2(u_world.z, -u_world.w);
  vec3 floorColor = u_void;
  vec3 n = vec3(0.0, 0.0, 1.0);
  if (scene.a < 0.999) {
    vec3 swell = texture(u_surge, v_uv).rgb;
    if (u_floorMap.w > 0.0) {
      vec2 ground = world - surgeBow(v_uv);
      vec4 relief = sampleRelief(u_floor, u_floorControls, ground, u_floorMap);
      n = surgeNormal(v_uv, reliefSampleNormal(relief));
      floorColor = shadeRelief(relief, ground, u_dustScale.x, u_dustScale.y, n) * floorSheen(relief, ground, u_sheenDrift);
      floorColor += surgeGround(swell, floorColor, relief.w);
    }
    floorColor += starDust(world, u_world.xy, u_dustStreak, u_dustScale.x, u_dustScale.y);
    if (v_near != 0u) {
      // Floor lights pool their color on the relief; bodies sit in a soft contact shadow.
      float gain;
      vec3 tint;
      vec3 ground;
      float shade;
      floorLightOn(v_near, world, n, gain, tint, ground, shade);
      floorColor = floorColor * (1.0 - ${glslFloat(FLOOR_LIGHT.shadow)} * shade) + ground;
    }
  }
  vec3 c = scene.rgb + floorColor * (1.0 - scene.a) + texture(u_bloom, v_uv).rgb * u_bloomGain;
  c = vec3(tonemapShoulder(c.r), tonemapShoulder(c.g), tonemapShoulder(c.b));
  c = screenFinish(c, v_uv, u_aspect);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(c, 1.0);
}`;
	// ../basewt/src/rendering/scene/shipDetail.ts
	/** Half the side of the square a model's maps cover, in model units: its reach plus a margin. */
	var SHIP_DETAIL_REACH = 1.05;
	/** Marks on the plating every fit of a kit shares. */
	var HULL_MARKS = {
		scout: {
			plates: [
				[
					-.42,
					0,
					-.2,
					.2,
					138
				],
				[
					-.2,
					0,
					.08,
					.2,
					118
				],
				[
					.12,
					.06,
					.4,
					.2,
					140
				],
				[
					.4,
					0,
					.64,
					.16,
					116
				]
			],
			lines: [
				[
					-.42,
					-.2,
					-.42,
					.2
				],
				[
					-.2,
					-.2,
					-.2,
					.2
				],
				[
					.4,
					-.17,
					.4,
					.17
				],
				[
					.5,
					-.15,
					.5,
					.15
				],
				[
					.12,
					.115,
					.6,
					.075
				],
				[
					-.6,
					.14,
					.08,
					.145
				]
			],
			slots: [
				[
					-.56,
					.05,
					-.54,
					.11
				],
				[
					-.53,
					.05,
					-.51,
					.11
				],
				[
					-.12,
					.17,
					.02,
					.185
				],
				[
					-.12,
					.2,
					.02,
					.215
				],
				[
					-.12,
					.23,
					.02,
					.245
				]
			],
			rivets: [[
				-.4,
				.17,
				.06,
				.18
			]],
			livery: [[
				[-.4, .135],
				[.04, .13],
				[.04, .2],
				[-.4, .2]
			]],
			stencils: [[
				.68,
				-.02,
				.8,
				.02
			]]
		},
		hauler: {
			plates: [
				[
					-.38,
					.5,
					-.02,
					.9,
					114
				],
				[
					.06,
					.5,
					.32,
					.9,
					138
				],
				[
					.32,
					.5,
					.6,
					.9,
					122
				],
				[
					-.75,
					.28,
					-.4,
					.36,
					114
				],
				[
					-.4,
					.28,
					-.1,
					.36,
					142
				],
				[
					-.12,
					.08,
					.02,
					.24,
					140
				]
			],
			lines: [
				[
					.06,
					.46,
					.06,
					.92
				],
				[
					.34,
					.46,
					.34,
					.92
				],
				[
					.6,
					.46,
					.6,
					.92
				],
				[
					-.4,
					.55,
					.7,
					.55
				],
				[
					-.4,
					.845,
					.68,
					.845
				],
				[
					-.4,
					.28,
					-.4,
					.36
				],
				[
					-.7,
					.32,
					-.16,
					.32
				],
				[
					-.17,
					-.26,
					-.17,
					.26
				]
			],
			slots: [
				[
					.43,
					.6,
					.45,
					.7
				],
				[
					.465,
					.6,
					.485,
					.7
				],
				[
					.5,
					.6,
					.52,
					.7
				],
				[
					-.73,
					.05,
					-.7,
					.13
				],
				[
					-.73,
					.17,
					-.7,
					.25
				]
			],
			rivets: [
				[
					.1,
					.87,
					.58,
					.87
				],
				[
					.1,
					.52,
					.58,
					.52
				],
				[
					-.36,
					.87,
					0,
					.87
				],
				[
					-.66,
					.34,
					-.2,
					.34
				]
			],
			livery: [[
				[-.36, .475],
				[.66, .475],
				[.66, .505],
				[-.36, .505]
			]],
			stencils: [[
				-.115,
				-.03,
				-.105,
				.03
			]],
			enamel: [[
				-.045,
				.2,
				-.015,
				.27
			], [
				-.75,
				-.36,
				-.7,
				.36
			]],
			hazard: [[
				.62,
				.5,
				.67,
				.86
			]],
			soot: [[
				-.78,
				0,
				.2,
				.25
			]]
		}
	};
	/** Marks a fitted hull frame or drive brings with its own plating. */
	var MODULE_MARKS = {
		scout: {
			"frame-standard": {
				plates: [
					[
						-.42,
						.26,
						-.24,
						.48,
						142
					],
					[
						-.12,
						.26,
						.1,
						.4,
						114
					],
					[
						-.56,
						.4,
						-.42,
						.5,
						112
					]
				],
				lines: [
					[
						.06,
						.24,
						-.27,
						.6
					],
					[
						-.52,
						.27,
						-.56,
						.66
					],
					[
						-.24,
						.26,
						-.24,
						.56
					],
					[
						-.42,
						.48,
						-.42,
						.64
					],
					[
						-.1,
						.27,
						-.1,
						.34
					]
				],
				rivets: [[
					.02,
					.27,
					-.24,
					.56
				], [
					-.55,
					.3,
					-.59,
					.64
				]],
				hazard: [[
					-.62,
					.635,
					-.575,
					.69
				]],
				numbers: [[
					-.44,
					.44,
					.07
				]]
			},
			"frame-bastion": {
				plates: [[
					.05,
					.22,
					.18,
					.5,
					116
				], [
					-.6,
					.5,
					-.53,
					.7,
					114
				]],
				lines: [
					[
						-.55,
						.515,
						.22,
						.515
					],
					[
						.26,
						.22,
						.22,
						.52
					],
					[
						-.2,
						.702,
						-.2,
						.77
					]
				],
				rivets: [[
					-.54,
					.7,
					.14,
					.7
				], [
					.25,
					.25,
					.2,
					.66
				]],
				hazard: [[
					.19,
					.29,
					.245,
					.51
				]],
				numbers: [[
					-.225,
					.6,
					.075
				]]
			},
			"frame-gossamer": {
				lines: [
					[
						-.22,
						.27,
						-.5,
						.27
					],
					[
						-.34,
						.52,
						-.52,
						.52
					],
					[
						-.42,
						.26,
						-.5,
						.5
					]
				],
				rivets: [[
					-.32,
					.52,
					-.52,
					.74
				]],
				stencils: [[
					-.5,
					.6,
					-.47,
					.66
				]]
			},
			"engine-standard": {
				plates: [[
					-.6,
					.3,
					-.45,
					.46,
					116
				], [
					-.28,
					.3,
					-.14,
					.46,
					140
				]],
				lines: [
					[
						-.5,
						.28,
						-.5,
						.48
					],
					[
						-.2,
						.28,
						-.2,
						.48
					],
					[
						-.7,
						.38,
						-.12,
						.38
					]
				],
				slots: [[
					-.66,
					.335,
					-.6,
					.35
				], [
					-.66,
					.41,
					-.6,
					.425
				]],
				rivets: [[
					-.48,
					.31,
					-.22,
					.31
				], [
					-.48,
					.45,
					-.22,
					.45
				]]
			},
			"engine-torch": {
				plates: [[
					-.31,
					.23,
					-.25,
					.5,
					118
				]],
				lines: [
					[
						-.62,
						.23,
						-.62,
						.5
					],
					[
						-.31,
						.23,
						-.31,
						.5
					],
					[
						-.31,
						.365,
						-.08,
						.365
					]
				],
				slots: [[
					-.68,
					.3,
					-.64,
					.33
				], [
					-.68,
					.4,
					-.64,
					.43
				]],
				hazard: [[
					-.13,
					.24,
					-.095,
					.49
				]]
			},
			"engine-vane": {
				lines: [[
					-.56,
					.3,
					-.56,
					.46
				], [
					-.68,
					.38,
					-.24,
					.38
				]],
				enamel: [[
					-.3,
					.29,
					-.27,
					.47
				]]
			}
		},
		hauler: {
			"frame-standard": {
				plates: [[
					-.55,
					.88,
					-.38,
					1.12,
					138
				]],
				lines: [[
					-.38,
					.88,
					-.38,
					1.12
				]],
				slots: [[
					-.5,
					.92,
					-.32,
					.93
				]],
				rivets: [[
					-.52,
					1.07,
					-.24,
					1.07
				]],
				stencils: [[
					-.44,
					.97,
					-.34,
					1.01
				]],
				hazard: [[
					-.6,
					.9,
					-.555,
					1.08
				]]
			},
			"frame-bastion": {
				plates: [[
					-.54,
					.9,
					-.4,
					1.08,
					116
				], [
					.18,
					.9,
					.3,
					1.08,
					138
				]],
				lines: [[
					-.4,
					.9,
					-.4,
					1.08
				], [
					.3,
					.9,
					.3,
					1.08
				]],
				rivets: [[
					-.55,
					1.095,
					.44,
					1.095
				], [
					-.55,
					.885,
					.44,
					.885
				]],
				stencils: [[
					-.35,
					.97,
					-.29,
					1.01
				]],
				hazard: [[
					-.075,
					.905,
					-.015,
					1.075
				]]
			},
			"engine-standard": {
				plates: [[
					-.68,
					.7,
					-.6,
					.98,
					116
				]],
				lines: [[
					-.72,
					.83,
					-.4,
					.83
				]],
				slots: [[
					-.65,
					.76,
					-.61,
					.79
				], [
					-.65,
					.87,
					-.61,
					.9
				]]
			},
			"engine-torch": {
				lines: [[
					-.65,
					.62,
					-.65,
					.95
				], [
					-.72,
					.785,
					-.3,
					.785
				]],
				slots: [[
					-.71,
					.7,
					-.67,
					.73
				], [
					-.71,
					.84,
					-.67,
					.87
				]],
				hazard: [[
					-.345,
					.62,
					-.305,
					.95
				]]
			},
			"engine-vane": {
				lines: [[
					-.7,
					.83,
					-.4,
					.83
				]],
				enamel: [[
					-.47,
					.74,
					-.44,
					.92
				]]
			}
		}
	};
	/** Where a kit's fire marks and lights its plating, around the fitted bells and guns. */
	var FIRE = {
		scout: {
			/** Reach of each bell's light, spine first, and its soot: how far ahead, how wide, how deep. */
			bells: [
				.46,
				.38,
				.38
			],
			bellSoot: {
				ahead: .08,
				radius: [.26, .2],
				depth: .5
			},
			/** The muzzle flash's light sits ahead of the barrel and a little inboard. */
			gun: {
				ahead: .09,
				inboard: .005,
				reach: .26
			},
			gunSoot: {
				ahead: -.03,
				radius: .07
			}
		},
		hauler: {
			bells: [.52, .52],
			bellSoot: {
				ahead: .12,
				radius: [.3],
				depth: .55
			},
			gun: {
				ahead: .1,
				inboard: .055,
				reach: .34
			},
			gunSoot: {
				ahead: 0,
				radius: .09
			}
		}
	};
	function fitOf(entry) {
		if (!entry.ship) throw new Error(`${entry.id} is not a crew hull`);
		return entry.ship;
	}
	/** The marks of a ship as it is fitted. */
	function planOf({ kitId, loadout }) {
		const modules = MODULE_MARKS[kitId];
		const sources = [
			HULL_MARKS[kitId],
			modules[loadout.hull],
			modules[loadout.engine]
		];
		const all = (key) => sources.flatMap((marks) => [...marks?.[key] ?? []]);
		const { bellSoot, gunSoot } = FIRE[kitId];
		const bells = shipBells(kitId, loadout).filter((bell) => bell.p >= 0);
		const gun = shipGun(kitId, loadout);
		return {
			plates: all("plates"),
			lines: all("lines"),
			slots: all("slots"),
			rivets: all("rivets"),
			livery: all("livery"),
			stencils: all("stencils"),
			enamel: all("enamel"),
			hazard: all("hazard"),
			numbers: all("numbers"),
			soot: [
				...all("soot"),
				...bells.map(({ f, p }, i) => [
					f + bellSoot.ahead,
					p,
					bellSoot.radius[i] ?? .2,
					bellSoot.depth
				]),
				[
					gun.f + gunSoot.ahead,
					gun.p,
					gunSoot.radius,
					.5
				]
			]
		};
	}
	/** Where a hull's bells and guns throw light on it, in its normalized model units. */
	function shipLamps(entry) {
		const { kitId, loadout } = fitOf(entry);
		const fire = FIRE[kitId];
		const unit = entry.sourceScale;
		const lamp = (x, y, radius) => [
			x * unit,
			y * unit,
			radius * unit
		];
		const { f, p } = shipGun(kitId, loadout);
		const { ahead, inboard, reach } = fire.gun;
		return {
			bells: shipBells(kitId, loadout).map((bell, i) => lamp(bell.f, bell.p, fire.bells[i] ?? fire.bells[0])),
			guns: [1, -1].map((side) => lamp(f + ahead, (p - inboard) * side, reach))
		};
	}
	/** Paint one grey layer in outline units and return its pixels. */
	function layer(size, unit, ground, paint) {
		const canvas = document.createElement("canvas");
		canvas.width = size;
		canvas.height = size;
		const c = canvas.getContext("2d", { willReadFrequently: true });
		if (!c) throw new Error("Ship markings need a 2D canvas");
		c.fillStyle = grey(ground);
		c.fillRect(0, 0, size, size);
		const scale = size * unit / (2 * SHIP_DETAIL_REACH);
		c.setTransform(scale, 0, 0, scale, size / 2, size / 2);
		paint(c);
		return c.getImageData(0, 0, size, size);
	}
	function grey(tone, alpha = 1) {
		return `rgba(${tone},${tone},${tone},${alpha})`;
	}
	/** Run a drawing on both sides of the hull's long axis. */
	function bothSides(c, paint) {
		paint();
		c.save();
		c.scale(1, -1);
		paint();
		c.restore();
	}
	function box(c, [x0, y0, x1, y1]) {
		c.fillRect(x0, y0, x1 - x0, y1 - y0);
	}
	function stroke(c, [x0, y0, x1, y1], width, style, shift = 0) {
		c.strokeStyle = style;
		c.lineWidth = width;
		c.beginPath();
		c.moveTo(x0 + shift, y0 + shift);
		c.lineTo(x1 + shift, y1 + shift);
		c.stroke();
	}
	function paintTone(c, plan) {
		bothSides(c, () => {
			for (const [x0, y0, x1, y1, tone] of plan.plates) {
				c.fillStyle = grey(tone);
				box(c, [
					x0,
					y0,
					x1,
					y1
				]);
			}
			for (const [x, y, radius, depth] of plan.soot) {
				const smudge = c.createRadialGradient(x, y, radius * .15, x, y, radius);
				smudge.addColorStop(0, grey(24, depth));
				smudge.addColorStop(1, grey(24, 0));
				c.fillStyle = smudge;
				c.beginPath();
				c.arc(x, y, radius, 0, Math.PI * 2);
				c.fill();
			}
			for (const line of plan.lines) {
				stroke(c, line, .008, grey(190, .7), .008);
				stroke(c, line, .011, grey(34, .95));
			}
			for (const [x0, y0, x1, y1] of plan.rivets) {
				const count = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / .055));
				for (let i = 0; i <= count; i++) {
					const x = x0 + (x1 - x0) * i / count;
					const y = y0 + (y1 - y0) * i / count;
					c.fillStyle = grey(60);
					c.beginPath();
					c.arc(x + .003, y + .003, .008, 0, Math.PI * 2);
					c.fill();
					c.fillStyle = grey(196);
					c.beginPath();
					c.arc(x, y, .005, 0, Math.PI * 2);
					c.fill();
				}
			}
			c.fillStyle = grey(16);
			for (const slot of plan.slots) box(c, slot);
		});
	}
	/** Three hull numbers as block bars: legible as type at hangar size, as a stencil in play. */
	var DIGIT_BARS = [
		[[
			0,
			0,
			.55,
			.18
		], [
			.37,
			.18,
			.55,
			1
		]],
		[
			[
				0,
				0,
				.18,
				1
			],
			[
				.37,
				0,
				.55,
				1
			],
			[
				0,
				0,
				.55,
				.18
			],
			[
				0,
				.82,
				.55,
				1
			]
		],
		[
			[
				0,
				0,
				.55,
				.18
			],
			[
				0,
				.41,
				.55,
				.59
			],
			[
				0,
				.82,
				.55,
				1
			],
			[
				.37,
				0,
				.55,
				1
			]
		]
	];
	function paintWhite(c, plan) {
		c.fillStyle = grey(255);
		bothSides(c, () => {
			for (const block of plan.livery) {
				c.beginPath();
				for (const [x, y] of block) c.lineTo(x, y);
				c.closePath();
				c.fill();
			}
			for (const bar of [...plan.stencils, ...plan.hazard]) box(c, bar);
		});
		c.globalCompositeOperation = "difference";
		for (const [x, y, height] of plan.numbers) for (const side of [y, -y]) DIGIT_BARS.forEach((bars, digit) => {
			for (const [x0, y0, x1, y1] of bars) c.fillRect(x + digit * height * .75 + x0 * height, side - height / 2 + y0 * height, (x1 - x0) * height, (y1 - y0) * height);
		});
		c.globalCompositeOperation = "source-over";
		bothSides(c, () => paintHazardGaps(c, plan));
	}
	/** Slanted black gaps across every hazard bar, clipped to it. */
	function paintHazardGaps(c, plan) {
		for (const bar of plan.hazard) {
			const [x0, y0, x1, y1] = bar;
			c.save();
			c.beginPath();
			c.rect(x0, y0, x1 - x0, y1 - y0);
			c.clip();
			for (let y = y0 - .06; y < y1 + .06; y += .06) stroke(c, [
				x0 - .01,
				y,
				x1 + .01,
				y + .05
			], .026, grey(0));
			c.restore();
		}
	}
	/** Smooth hashed grain in 0..1: weathering that is the same on every hull and machine. */
	function grain(x, y) {
		const at = (column, row) => {
			let h = Math.imul(column, 374761393) + Math.imul(row, 668265263);
			h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
			return ((h ^ h >>> 16) >>> 0) / 0xffffffff;
		};
		const ix = Math.floor(x);
		const iy = Math.floor(y);
		const fx = x - ix;
		const fy = y - iy;
		const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
		return top + (at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx - top) * fy;
	}
	/** A hull's painted maps, `size` texels square: RGBA rows from -y to +y. */
	function paintShipDetail(entry, size) {
		const plan = planOf(fitOf(entry));
		const unit = entry.sourceScale;
		const tone = layer(size, unit, 128, (c) => paintTone(c, plan));
		const white = layer(size, unit, 0, (c) => paintWhite(c, plan)).data;
		const enamel = layer(size, unit, 0, (c) => {
			c.fillStyle = grey(255);
			bothSides(c, () => {
				for (const bar of [...plan.enamel, ...plan.hazard]) box(c, bar);
				paintHazardGaps(c, plan);
			});
		}).data;
		const out = tone.data;
		for (let i = 0; i < out.length; i += 4) {
			const texel = i / 4;
			const x = texel % size;
			const y = Math.floor(texel / size);
			const wear = grain(x / 34, y / 5) * .6 + grain(x / 7 + 90, y / 7) * .4;
			out[i] = out[i] * (.88 + .24 * wear);
			const chip = wear < .24 ? .35 : 1;
			out[i + 1] = white[i] * chip;
			out[i + 2] = enamel[i] * chip;
		}
		return tone;
	}
	// ../basewt/src/rendering/scene/shipLight.ts
	/**
	* How a crew hull takes light, beyond the shared rig in `shading.ts`. The hull is
	* the richest, highest-contrast thing on screen, so it gets a wide value range of
	* its own: a strong key, very little ambient, and a warm kicker low on the side
	* away from the key that cuts the outline out of the teal floor.
	*
	* Roll is made plain in light as well as in shape: the lights turn further than
	* the hull does, the side that rises brightens and the side that drops falls into
	* shade. The WebGL2 hero shader is built from these numbers and the Canvas 2D twin
	* reads the same ones.
	*/
	var SHIP_LIGHT = {
		key: [
			1,
			.965,
			.95
		],
		keyGain: 5.4,
		/** The key falls away faster than a matte face's would: lit flanks blaze, decks sit in mid-tone. */
		keyPower: 1.7,
		/** The twin's share of the key: its flat facets carry none of the baked shade that holds the plating down. */
		facetKeyShare: .62,
		/**
		* The hull is lit as one swelling body: each face leans outward by this much per unit of its
		* distance from the centre, along the hull and across it. That is what gives a ship a light side,
		* a middle and a near-black side that survive at any size, whatever its plating is doing.
		*/
		dome: [.38, 1],
		/** How much of the painted plating shows: panel lines, vents and wear are texture, not tone. */
		panel: .36,
		/** How white the one livery stripe, the hull numbers and the pilot's own marking are painted. */
		livery: .88,
		liveryPaint: [
			.82,
			.83,
			.82
		],
		/** Canopy glass: near black, with a little of the pilot's colour deep in it. */
		glass: [
			.1,
			.24,
			.42
		],
		/** How far a hull's paint is pushed from grey: enamel, not pastel. */
		vivid: 1.3,
		/** How far the hull's broad form (its blurred height) turns each face, so pods read as volumes. */
		form: 1,
		/** Sky light on a face turned down and on one turned up. */
		ambientLow: [
			.016,
			.022,
			.044
		],
		ambientHigh: [
			.2,
			.24,
			.33
		],
		/**
		* Lit paint brightens freely up to the knee, then levels off at the ceiling: a level ship's
		* enamel stays its pilot's colour, and only edges, glints and pale parts come near white.
		*/
		paintKnee: .4,
		paintCeiling: .76,
		/** The same ceiling for everything that is not crew paint: steel, ceramic, stripes. */
		bareCeiling: .98,
		/** Strength of the tight glint on glossy paint. */
		glint: .6,
		/** The kicker: furnace amber, low over the floor. */
		kicker: [
			1,
			.55,
			.22
		],
		kickerHeight: .3,
		kickerGain: .35,
		/** The amber glint just inside the outline where the hull turns furthest from the key; it dies out along the flanks. */
		kickerRim: .5,
		/** How much further than the hull the lights turn as it rolls. */
		rollTurn: 1.7,
		/** Light the raised side gains and the dropped side loses, per unit of height the roll gives it. */
		rollLift: 4,
		rollFloor: .2,
		rollCeiling: 2.1,
		/**
		* Light the raised side catches from open sky, whichever way the ship heads: without it a hull
		* that rolls away from the key goes dark on both sides and stops reading as leaning.
		*/
		rollSheen: .75,
		/** The hull's own fire on its plating: hot at the bell, the pilot's colour further out. */
		bellHot: [
			1,
			.6,
			.26
		],
		bellGain: 1.7,
		bellWash: .24,
		muzzle: [
			1,
			.86,
			.6
		],
		muzzleGain: 3,
		muzzleWash: .2
	};
	/**
	* What a hull is made of besides crew paint. A ship painted one colour all over reads as a
	* tinted copy, so near half of it is something else: black machinery in the gaps, bare steel
	* engines, struts and barrels, and warm off-white heat tiles. `crew` is the share of the
	* pilot's colour each picks up.
	*/
	var HULL_PARTS = [
		{
			material: MESH_MATERIAL.panel,
			tint: [
				.05,
				.056,
				.072
			],
			crew: .04,
			gloss: .55
		},
		{
			material: MESH_MATERIAL.metal,
			tint: [
				.46,
				.48,
				.53
			],
			crew: .05,
			gloss: 1.15
		},
		{
			material: MESH_MATERIAL.cargo,
			tint: [
				.15,
				.16,
				.19
			],
			crew: .05,
			gloss: .8
		},
		{
			material: MESH_MATERIAL.ceramic,
			tint: [
				.84,
				.8,
				.72
			],
			crew: .03,
			gloss: .6
		}
	];
	var HULL_PART_GLSL = `
void hullPart(float m, float jitter, vec3 identity, inout vec3 base, inout float gloss) {
  float tone = m == ${MESH_MATERIAL.cargo}.0 ? 1.0 : ${glslFloat(SHADING.facetJitterFloor)} + jitter;
${HULL_PARTS.map(({ material, tint, crew, gloss }) => `  if (m == ${material}.0) {
    base = mix(${glslVec3(tint)}, identity, ${glslFloat(crew)}) * tone;
    gloss = ${glslFloat(gloss)};
  }`).join("\n")}
}`;
	/**
	* Each pilot's own marking, painted pale over their colour on both wings or towers, so two
	* wingmen are two ships and not one ship twice. Boxes are in outline units: x along the hull,
	* y out from the spine.
	*/
	var PILOT_MARKS = {
		/** A stripe fore and aft, two bars, a slash, a half panel, a checkerboard. */
		count: 5,
		/** Model units, before the mesh is normalized. */
		box: {
			scout: [
				-.6,
				.53,
				-.16,
				.7
			],
			hauler: [
				-.34,
				.5,
				.58,
				.88
			]
		}
	};
	var CREW_PAINT_GLSL = `
bool isCrewPaint(float m) {
  return m == ${MESH_MATERIAL.body}.0 || m == ${MESH_MATERIAL.paint}.0 || m == ${MESH_MATERIAL.accent}.0;
}`;
	/** 0..1 coverage of a pilot's marking at (u, v) in its box; `m` is the pilot's mark, -1 for none. */
	var PILOT_MARK_GLSL = `
float band(float x, float from, float to) {
  float w = max(fwidth(x), 1e-4);
  return smoothstep(from - w, from + w, x) * (1.0 - smoothstep(to - w, to + w, x));
}
float pilotMark(vec2 p, float mark) {
  if (mark < -0.5) { return 0.0; }
  float inside = band(p.x, 0.0, 1.0) * band(p.y, 0.0, 1.0);
  float shape = band(p.y, 0.36, 0.72);
  if (mark > 3.5) {
    shape = abs(band(fract(p.x * 1.5), 0.5, 1.0) - band(p.y, 0.5, 1.1));
  } else if (mark > 2.5) {
    shape = band(p.x, -0.1, 0.42);
  } else if (mark > 1.5) {
    shape = band(p.x - 0.45 * p.y, 0.12, 0.42);
  } else if (mark > 0.5) {
    shape = max(band(p.x, 0.16, 0.36), band(p.x, 0.56, 0.76));
  }
  return shape * inside;
}`;
	/** Unit direction toward the kicker, in screen axes. */
	var KICKER_LIGHT = (() => {
		const length = Math.hypot(1, SHIP_LIGHT.kickerHeight);
		return [
			RIM_DIRECTION[0] / length,
			RIM_DIRECTION[1] / length,
			SHIP_LIGHT.kickerHeight / length
		];
	})();
	var VIVID_GLSL = `
vec3 vividPaint(vec3 paint) {
  return max(mix(vec3(dot(paint, vec3(0.3, 0.5, 0.2))), paint, ${glslFloat(SHIP_LIGHT.vivid)}), 0.0);
}`;
	var SCORCH = {
		spread: .62,
		soft: .2
	};
	/** Share of a charred face's light that is lost. */
	var SCORCH_DEPTH = .78;
	var SCORCH_GLSL = `
float hullScorch(vec2 p, float damage) {
  float blotch = 0.5 + 0.3 * sin(p.x * 8.0 + 1.3) * sin(p.y * 9.0 + 0.7) + 0.2 * sin(p.x * 19.0 - p.y * 15.0 + 2.0);
  float from = 1.0 - ${glslFloat(SCORCH.spread)} * damage;
  return damage > 0.0 ? smoothstep(from, from + ${glslFloat(SCORCH.soft)}, blotch) : 0.0;
}`;
	var PAINT_KNEE = glslFloat(SHIP_LIGHT.paintKnee);
	var PAINT_GLSL = `
vec3 paintShoulder(vec3 paint, float ceiling) {
  float peak = max(paint.r, max(paint.g, paint.b));
  if (peak <= ${PAINT_KNEE}) { return paint; }
  float room = ceiling - ${PAINT_KNEE};
  return paint * (${PAINT_KNEE} + room * (1.0 - exp(-(peak - ${PAINT_KNEE}) / room))) / peak;
}`;
	/** Model height the height map's full range covers. */
	var HEIGHT_RANGE = .5;
	/** Samples along each of the outline's two rims. */
	var RIM_TAPS = 5;
	var ATLAS_GLSL = `
uniform highp sampler2D u_atlas;
vec4 atlasTexel(int texel) {
  return texelFetch(u_atlas, ivec2(texel % ${ATLAS_WIDTH}, texel / ${ATLAS_WIDTH}), 0);
}`;
	var MAP_GLSL = `
const float HEIGHT_RANGE = ${glslFloat(HEIGHT_RANGE)};
vec2 mapUv(vec2 model) { return model * ${glslFloat(.5 / SHIP_DETAIL_REACH)} + 0.5; }
`;
	/** Bake 1: the model from above, as height and facing. */
	var HERO_RELIEF_VERTEX = `${HEADER}${ATLAS_GLSL}${MAP_GLSL}
uniform int u_base;
out float v_height;
out vec3 v_normal;
void main() {
  int texel = (u_base + gl_VertexID) * 2;
  vec4 t0 = atlasTexel(texel);
  v_height = t0.z;
  v_normal = atlasTexel(texel + 1).xyz;
  gl_Position = vec4(mapUv(t0.xy) * 2.0 - 1.0, 0.5 - t0.z, 1.0);
}`;
	var HERO_RELIEF_FRAGMENT = `${HEADER}${MAP_GLSL}
in float v_height;
in vec3 v_normal;
out vec4 outColor;
void main() {
  vec3 n = normalize(v_normal);
  outColor = vec4(clamp(v_height / HEIGHT_RANGE, 0.0, 1.0), n.xy * 0.5 + 0.5, 1.0);
}`;
	/** Bake 2: open sky (occlusion), edge wear, height and coverage. */
	var HERO_SURFACE_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec2 v_uv;
uniform sampler2D u_relief;
out vec4 outColor;
void main() {
  vec4 here = texture(u_relief, v_uv);
  float h = here.r * HEIGHT_RANGE;
  float open = 0.0;
  float around = 0.0;
  const float toModel = ${glslFloat(2 * SHIP_DETAIL_REACH)};
  for (int i = 0; i < 12; i++) {
    float a = (float(i) + 0.5) * ${glslFloat(Math.PI / 6)};
    vec2 dir = vec2(cos(a), sin(a));
    float horizon = 0.0;
    float r = 0.012;
    for (int k = 0; k < 6; k++) {
      vec4 there = texture(u_relief, v_uv + dir * r / toModel);
      horizon = max(horizon, (there.r * HEIGHT_RANGE * there.a - h - 0.004) / r);
      r *= 1.75;
    }
    open += 1.0 - horizon / sqrt(1.0 + horizon * horizon);
    vec4 near = texture(u_relief, v_uv + dir * 0.011 / toModel);
    around += clamp(h - near.r * HEIGHT_RANGE * near.a, -0.02, 0.02);
  }
  outColor = vec4(open / 12.0, clamp(0.5 + around / 12.0 * 28.0, 0.0, 1.0), here.r, here.a);
}`;
	/** Bake 3: groove slopes from the markings, and how each bell and gun lights each texel. */
	var HERO_LAMP_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec2 v_uv;
uniform sampler2D u_relief;
uniform sampler2D u_detail;
uniform vec3 u_bells[3]; // model x, y, reach (0: unused)
uniform vec3 u_guns[3];
out vec4 outColor;
float lamp(vec3 light, vec2 p, vec3 n) {
  if (light.z <= 0.0) { return 0.0; }
  vec2 to = light.xy - p;
  float d = length(to);
  float facing = 0.35 + 0.65 * max(dot(n, normalize(vec3(to / max(d, 1e-4), 0.45))), 0.0);
  return facing * exp(-d * d / (light.z * light.z));
}
void main() {
  const float texel = ${glslFloat(1 / 512)};
  vec4 relief = texture(u_relief, v_uv);
  vec3 n = vec3(relief.gb * 2.0 - 1.0, 0.0);
  n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
  vec2 groove = vec2(
    texture(u_detail, v_uv - vec2(texel, 0.0)).r - texture(u_detail, v_uv + vec2(texel, 0.0)).r,
    texture(u_detail, v_uv - vec2(0.0, texel)).r - texture(u_detail, v_uv + vec2(0.0, texel)).r);
  vec2 p = (v_uv - 0.5) * ${glslFloat(2 * SHIP_DETAIL_REACH)};
  float bells = 0.0;
  float guns = 0.0;
  for (int i = 0; i < 3; i++) {
    bells += lamp(u_bells[i], p, n);
    guns += lamp(u_guns[i], p, n);
  }
  outColor = vec4(groove * 0.5 + 0.5, min(bells, 1.0), min(guns, 1.0));
}`;
	/**
	* The hull itself, drawn multisampled into its tile. All lighting happens in the
	* model's own axes: the lights are turned into them once per hull.
	*/
	var HERO_VERTEX = `${HEADER}${ATLAS_GLSL}
layout(location = 0) in vec4 i_a; // x, y, scale, angle
layout(location = 1) in vec4 i_b; // base, count, bank, lift
layout(location = 2) in vec4 i_c; // identity rgb, gloss
layout(location = 3) in vec4 i_d; // albedo, flash, glow, alpha
layout(location = 4) in vec4 i_e; // depth bias, assembly spread, rim strength, hero
layout(location = 5) in vec4 i_f; // cargo fill, cargo lamp, muzzle light, lost health
layout(location = 6) in vec4 i_g; // wing marking, 0, 0, engine level
uniform vec4 u_view; // center x, center y, clip units per world unit x, y
uniform float u_time;
out vec3 v_local;
out vec3 v_normal;
out vec2 v_world;
out vec3 v_worldNormal;
flat out float v_material;
flat out float v_jitter;
flat out vec3 v_strobe;
flat out vec4 v_identity;
flat out vec4 v_look;
flat out vec4 v_cargo;
flat out vec4 v_pilot;
flat out vec3 v_key;
flat out vec3 v_kicker;
flat out vec3 v_eye;
flat out float v_rim;
flat out float v_roll;
${PLACEMENT_GLSL}
${BEACON_GLSL}
${SHADING_GLSL}
/** Undo the hull's turn and bank: a world direction in model axes. */
vec3 toModel(vec3 d, float bank, float angle) {
  float ca = cos(angle), sa = sin(angle), cb = cos(bank), sb = sin(bank);
  vec3 t = vec3(ca * d.x + sa * d.y, -sa * d.x + ca * d.y, d.z);
  return vec3(t.x, cb * t.y + sb * t.z, -sb * t.y + cb * t.z);
}
void main() {
  int texel = (int(i_b.x) + gl_VertexID) * 2;
  vec4 t0 = atlasTexel(texel);
  vec4 t1 = atlasTexel(texel + 1);
  vec3 local = t0.xyz;
  v_local = local;
  if (i_e.y > 0.0) {
    // A deploying hull: the facet starts out along its centroid direction.
    int first = (int(i_b.x) + gl_VertexID - gl_VertexID % 3) * 2;
    vec2 middle = atlasTexel(first).xy + atlasTexel(first + 2).xy + atlasTexel(first + 4).xy;
    float reach = length(middle);
    local = assembleVertex(local, reach > 1e-4 ? middle / reach : vec2(0.0), i_e.y);
  }
  vec3 p = bankVertex(local, i_b.z, i_a.w);
  v_normal = t1.xyz;
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_strobe = beaconLight(u_time, v_local);
  v_identity = i_c;
  v_look = i_d;
  v_cargo = i_f;
  v_pilot = i_g;
  v_rim = i_e.z;
  // The lights turn further than the hull, so a roll sweeps them across its plating.
  float litBank = i_b.z * ${glslFloat(SHIP_LIGHT.rollTurn)};
  v_key = toModel(KEY_LIGHT, litBank, i_a.w);
  v_kicker = toModel(${glslVec3(KICKER_LIGHT)}, litBank, i_a.w);
  v_roll = sin(i_b.z) * ${glslFloat(SHIP_LIGHT.rollLift)};
  v_eye = toModel(vec3(0.0, 0.0, 1.0), i_b.z, i_a.w);
  vec2 world = placeVertex(i_a.xy, p.xy, i_a.z);
  v_world = world;
  v_worldNormal = orientNormal(t1.xyz, i_b.z, i_a.w);
  gl_Position = vec4((world - u_view.xy) * u_view.zw, 0.3 - p.z * 0.5, 1.0);
}`;
	var HERO_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec3 v_local;
in vec3 v_normal;
in vec2 v_world;
in vec3 v_worldNormal;
flat in float v_material;
flat in float v_jitter;
flat in vec3 v_strobe;
flat in vec4 v_identity;
flat in vec4 v_look;
flat in vec4 v_cargo;
flat in vec4 v_pilot;
flat in vec3 v_key;
flat in vec3 v_kicker;
flat in vec3 v_eye;
flat in float v_rim;
flat in float v_roll;
uniform sampler2D u_surface; // open sky, edge wear, height, coverage
uniform sampler2D u_lamps;   // groove slope x, y, bell light, gun light
uniform sampler2D u_detail;  // tone, pale marking, callsign marking
uniform vec4 u_markBox;      // where the pilot's marking goes on each side, model x0, y0, x1, y1
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${ENAMEL_GLSL}
${HULL_PART_GLSL}
${CREW_PAINT_GLSL}
${PILOT_MARK_GLSL}
${CARGO_GLSL}
${PAINT_GLSL}
${VIVID_GLSL}
${SCORCH_GLSL}
${BURST_LIGHT_GLSL}
/** The shade other parts cast here: walk the height map toward the key light. */
float keyShadow(vec3 p) {
  float shade = 0.0;
  float step = 0.014;
  float t = 0.016;
  for (int i = 0; i < 18; i++) {
    vec3 q = p + v_key * t;
    vec4 s = textureLod(u_surface, mapUv(q.xy), 2.0);
    shade = max(shade, smoothstep(0.004, 0.03 + t * 0.2, s.b * HEIGHT_RANGE * s.a - q.z));
    t += step;
    step *= 1.07;
  }
  return 1.0 - shade;
}
/** The hull's broad form here: the slope of its blurred height, so a pod reads as one lit volume. */
vec2 formSlope(vec2 p) {
  const float reach = 0.055;
  vec4 a = textureLod(u_surface, mapUv(p - vec2(reach, 0.0)), 4.0);
  vec4 b = textureLod(u_surface, mapUv(p + vec2(reach, 0.0)), 4.0);
  vec4 c = textureLod(u_surface, mapUv(p - vec2(0.0, reach)), 4.0);
  vec4 d = textureLod(u_surface, mapUv(p + vec2(0.0, reach)), 4.0);
  return vec2(a.b * a.a - b.b * b.a, c.b * c.a - d.b * d.a) * HEIGHT_RANGE / (2.0 * reach);
}
/** What a polished surface mirrors: a dark floor, a cool horizon band and a bright key quarter. */
vec3 surroundings(vec3 r) {
  float up = dot(r, v_eye);
  float key = max(dot(r, v_key), 0.0);
  vec3 c = mix(vec3(0.02, 0.035, 0.07), vec3(0.15, 0.2, 0.3), smoothstep(-0.5, 0.5, up));
  c += vec3(0.42, 0.5, 0.62) * smoothstep(0.35, 0.8, key);
  return c + vec3(1.0, 0.95, 0.86) * pow(key, 10.0) * 1.1;
}
void main() {
  vec2 uv = mapUv(v_local.xy);
  vec4 surface = texture(u_surface, uv);
  vec4 lamps = texture(u_lamps, uv);
  vec3 detail = texture(u_detail, uv).rgb;
  vec3 base;
  float gloss;
  vec3 emissive;
  float m = v_material;
  resolveSurface(m, v_jitter, v_identity.rgb, v_look.x, v_identity.a, v_look.z, base, gloss, emissive);
  hullPart(m, v_jitter, v_identity.rgb, base, gloss);
  bool lamp = m == ${MESH_MATERIAL.emissive}.0 || m == ${MESH_MATERIAL.trim}.0 || m == ${MESH_MATERIAL.beacon}.0;
  if (m == ${MESH_MATERIAL.beacon}.0) {
    emissive *= v_strobe;
  } else if (m == ${MESH_MATERIAL.cargo}.0) {
    fillCargoCell(v_jitter, v_cargo.x, v_cargo.y, base, gloss, emissive);
  }
  float metal = m == ${MESH_MATERIAL.metal}.0 ? 1.0 : 0.0;
  float glass = m == ${MESH_MATERIAL.glass}.0 ? 1.0 : 0.0;
  float ceiling = isCrewPaint(m) ? ${glslFloat(SHIP_LIGHT.paintCeiling)} : ${glslFloat(SHIP_LIGHT.bareCeiling)};
  if (!lamp && glass < 0.5) {
    base = vividPaint(base);
    // Markings: enamel in the callsign color, pale livery and the pilot's own wing marking, amber
    // where enamel and livery both lie.
    base = mix(base, crewEnamel(v_identity.rgb), detail.b);
    vec2 span = (vec2(v_local.x, abs(v_local.y)) - u_markBox.xy) / (u_markBox.zw - u_markBox.xy);
    float pale = max(detail.g, isCrewPaint(m) ? pilotMark(span, v_pilot.x) : 0.0);
    pale *= mix(${glslFloat(SHIP_LIGHT.livery)}, 0.75, detail.b);
    base = mix(base, mix(${glslVec3(SHIP_LIGHT.liveryPaint)}, vec3(0.95, 0.6, 0.12), detail.b), pale);
    ceiling = mix(ceiling, ${glslFloat(SHIP_LIGHT.bareCeiling)}, pale);
    base *= 1.0 + (detail.r * 2.0 - 1.0) * ${glslFloat(SHIP_LIGHT.panel)};
    // Paint rubs through to bright steel along edges and collects soot in the corners.
    float wear = surface.g * 2.0 - 1.0;
    base = mix(base, base * 0.6 + vec3(0.36, 0.4, 0.44), clamp(wear * 0.8, 0.0, 0.34) * ${glslFloat(SHIP_LIGHT.panel)});
    base *= 1.0 - 0.2 * clamp(-wear, 0.0, 1.0);
  }
  // Lost hull is burnt into the plating, with the last of the heat round the edge of each burn.
  float burn = lamp ? 0.0 : hullScorch(v_local.xy, v_cargo.w);
  base *= 1.0 - ${glslFloat(SCORCH_DEPTH)} * burn;
  gloss *= 1.0 - burn;
  emissive += vec3(1.0, 0.36, 0.08) * burn * (1.0 - burn) * 2.2 * v_cargo.w;
  float open = surface.r;
  vec3 n = normalize(v_normal);
  n = normalize(n + vec3((lamps.rg * 2.0 - 1.0) * 1.6 * ${glslFloat(SHIP_LIGHT.panel)} * (1.0 - glass) + formSlope(v_local.xy) * ${glslFloat(SHIP_LIGHT.form)}
    + v_local.xy * vec2(${SHIP_LIGHT.dome.map(glslFloat).join(", ")}), 0.0));
  float shadow = keyShadow(v_local);
  float lambert = max(dot(n, v_key), 0.0) * shadow;
  float facing = clamp(dot(n, v_eye), 0.0, 1.0);
  vec3 h = normalize(v_key + v_eye);
  float exposure = clamp(1.0 + v_roll * v_local.y, ${glslFloat(SHIP_LIGHT.rollFloor)}, ${glslFloat(SHIP_LIGHT.rollCeiling)});
  vec3 ambient = mix(${glslVec3(SHIP_LIGHT.ambientLow)}, ${glslVec3(SHIP_LIGHT.ambientHigh)}, facing) * open * open;
  vec3 light = (ambient + ${glslVec3(SHIP_LIGHT.key)} * ${glslFloat(SHIP_LIGHT.keyGain)} * pow(lambert, ${glslFloat(SHIP_LIGHT.keyPower)})) * exposure;
  light += ${glslVec3(SHIP_LIGHT.key)} * ${glslFloat(SHIP_LIGHT.rollSheen)} * clamp(exposure - 1.0, 0.0, 1.0) * facing * open;
  // The warm kicker rakes the flanks the key cannot reach; flat decks never take it.
  float kick = max(dot(n, v_kicker), 0.0);
  light += ${glslVec3(SHIP_LIGHT.kicker)} * ${glslFloat(SHIP_LIGHT.kickerGain)} * kick * kick * kick * (1.0 - lambert) * open;
  vec3 color = paintShoulder(base * light * (1.0 - 0.45 * metal), ceiling);
  // A soft sheen, and one tight glint where the swelling hull faces the light: it slides over
  // the plating as the ship turns and banks.
  float shine = max(dot(n, h), 0.0);
  float highlight = (pow(shine, 14.0 + 46.0 * gloss) * (0.1 + 0.5 * gloss) + pow(shine, 220.0) * gloss * ${glslFloat(SHIP_LIGHT.glint)}) * shadow;
  vec3 mirror = surroundings(reflect(-v_eye, n)) * open * mix(0.2, 1.0, smoothstep(0.0, 0.5, lambert)) * exposure;
  float fresnel = pow(1.0 - facing, 4.0);
  color += vec3(1.0, 0.95, 0.87) * highlight;
  color += mirror * mix(vec3(0.05 + 0.3 * fresnel), base * 0.9, metal);
  // Canopy: near-black glass that glows where the key light passes through it to the far side,
  // under a crisp-edged patch of mirrored sky and one hot glint in it. The patch covers the side
  // toward the key, so it slides across the glass as the hull turns and banks.
  if (glass > 0.5) {
    float key = dot(reflect(-v_eye, n), v_key);
    float through = smoothstep(0.75, -0.25, dot(n, v_key));
    float sky = smoothstep(0.2, 0.26, key) * (0.3 + 0.9 * smoothstep(0.2, 0.95, key));
    float glint = smoothstep(0.9, 0.95, key);
    color = mix(${glslVec3(SHIP_LIGHT.glass)}, v_identity.rgb * v_identity.rgb, 0.3) * (0.1 + 0.3 * through) + mirror * (0.14 + 0.7 * fresnel)
      + (vec3(0.42, 0.62, 0.8) * sky + vec3(1.0, 0.97, 0.92) * 1.6 * glint) * (0.4 + 0.6 * shadow) + emissive * 0.4;
  } else {
    color += emissive;
  }
  // The hull's own fire: hot spill round the bells that dies with the throttle, and the guns' flash.
  float bells = pow(lamps.b, 1.4) * v_pilot.w;
  vec3 flame = mix(v_identity.rgb, ${glslVec3(SHIP_LIGHT.bellHot)}, clamp(lamps.b * 1.3, 0.0, 1.0));
  // Firelight is strong enough to show its own colour on any paint: teal glows amber, not green.
  vec3 warmed = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), 0.75);
  color += flame * bells * (${glslFloat(SHIP_LIGHT.bellWash)} + ${glslFloat(SHIP_LIGHT.bellGain)} * warmed) * (0.3 + 0.7 * open);
  color += ${glslVec3(SHIP_LIGHT.muzzle)} * lamps.a * v_cargo.z * (${glslFloat(SHIP_LIGHT.muzzleWash)} + ${glslFloat(SHIP_LIGHT.muzzleGain)} * base);
  // A blow or a rock bursting nearby lights the plating turned toward it.
  color += burstLight(v_world, normalize(v_worldNormal), 0.0) * (base + 0.12);
  // A thin crew-colored rim on faces that turn away from the eye.
  color += v_identity.rgb * fresnel * 0.12 * v_rim * open;
  color += v_look.y * v_look.y * vec3(1.0, 0.42, 0.1) * (1.4 + lambert);
  // Tone-mapped before the samples resolve, so bright edges blend instead of stepping.
  color = vec3(tonemapShoulder(color.r), tonemapShoulder(color.g), tonemapShoulder(color.b));
  outColor = vec4(color * v_look.w, v_look.w);
}`;
	/**
	* The hull's shadow on the floor: its own silhouette, read from a coarse level
	* of its coverage map so the edge is soft, rolled and turned with the hull and
	* set down away from the key; plus a tight contact shade straight below.
	*/
	var HERO_SHADOW_VERTEX = `${HEADER}
uniform vec4 u_view;
uniform vec4 u_place; // x, y, scale, angle
uniform vec4 u_cast;  // offset x, y, bank, 0
out vec2 v_model;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  v_model = corner * 1.7;
  vec2 turned = vec2(cos(u_place.w) * v_model.x - sin(u_place.w) * v_model.y,
                     sin(u_place.w) * v_model.x + cos(u_place.w) * v_model.y);
  gl_Position = vec4((u_place.xy + turned * u_place.z - u_view.xy) * u_view.zw, 0.5, 1.0);
}`;
	var HERO_SHADOW_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec2 v_model;
uniform sampler2D u_surface;
uniform vec4 u_place;
uniform vec4 u_cast;
uniform float u_alpha;
out vec4 outColor;
float cover(vec2 model, float level) {
  return textureLod(u_surface, mapUv(model), level).a;
}
void main() {
  float ca = cos(u_place.w), sa = sin(u_place.w);
  vec2 away = vec2(ca * u_cast.x + sa * u_cast.y, -sa * u_cast.x + ca * u_cast.y);
  float squash = 1.0 / max(cos(u_cast.z), 0.5);
  vec2 dropped = v_model - away;
  dropped.y *= squash;
  float drop = 0.0;
  float contact = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i < 2 ? -1.0 : 1.0, (i & 1) == 0 ? -1.0 : 1.0);
    drop += cover(dropped + o * 0.035, 4.6);
    contact += cover(v_model * vec2(1.0, squash) + o * 0.03, 4.0);
  }
  float shade = max(drop * 0.25 * 0.62, contact * 0.25 * 0.8);
  outColor = vec4(0.0, 0.0, 0.0, shade * u_alpha);
}`;
	/** Lay the finished tiles over the composited world, supersampled down, the local hull last. */
	var HERO_QUAD_VERTEX = `${HEADER}
uniform vec4 u_rect;  // clip x, y of the lower-left corner, clip width, height
uniform float u_span; // the share of the tile this hull was lit into
out vec2 v_uv;
out vec2 v_screen;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  v_uv = corner * u_span;
  vec2 clip = u_rect.xy + corner * u_rect.zw;
  v_screen = clip * 0.5 + 0.5;
  gl_Position = vec4(clip, 0.0, 1.0);
}`;
	var HERO_QUAD_FRAGMENT = `${HEADER}
in vec2 v_uv;
in vec2 v_screen;
uniform float u_span;
uniform vec4 u_rim; // rim color, rim width in tile uv
uniform float u_kicker; // strength of the warm rim on the far side
uniform sampler2D u_hero;
uniform sampler2D u_bloom;
uniform float u_bloomGain;
uniform float u_aspect;
out vec4 outColor;
${POST_GLSL}
vec4 tile(vec2 uv) { return texture(u_hero, clamp(uv, vec2(0.0), vec2(u_span))); }
void main() {
  // Four bilinear taps average the texels under this canvas pixel.
  vec2 dx = dFdx(v_uv) * 0.25;
  vec2 dy = dFdy(v_uv) * 0.25;
  vec4 h = (tile(v_uv + dx + dy) + tile(v_uv + dx - dy) + tile(v_uv - dx + dy) + tile(v_uv - dx - dy)) * 0.25;
  if (h.a <= 0.0) { discard; }
  // Two rims that glow inward from the outline: crew-colored where the key strikes, warm on the
  // far side. Each is a ramp over several taps, so the line has a soft inner edge at any size.
  vec2 toward = vec2(${glslFloat(-RIM_DIRECTION[0])}, ${glslFloat(RIM_DIRECTION[1])}) * u_rim.w;
  float open = 0.0;
  float far = 0.0;
  for (int i = 1; i <= ${RIM_TAPS}; i++) {
    float reach = float(i) * ${glslFloat(1 / RIM_TAPS)};
    open += 1.0 - tile(v_uv + toward * reach).a;
    far += 1.0 - tile(v_uv - toward * reach * 0.6).a;
  }
  open *= ${glslFloat(1 / RIM_TAPS)};
  // The warm glint lives where the outline is furthest from the key and dies out along the flanks.
  vec2 out2 = (v_uv / u_span - 0.5) * 2.0;
  far *= ${glslFloat(1 / RIM_TAPS)} * smoothstep(0.1, 0.75, dot(out2, -normalize(toward)));
  vec3 c = h.rgb + (u_rim.rgb * open + ${glslVec3(SHIP_LIGHT.kicker)} * u_kicker * far) * h.a;
  c += texture(u_bloom, v_screen).rgb * u_bloomGain * 0.35 * h.a;
  c = screenFinish(c, v_screen, u_aspect);
  outColor = vec4(c, h.a);
}`;
	// ../basewt/src/rendering/gl/heroHulls.ts
	/** Side of a hull's tile, in texels. */
	var TILE = 512;
	/**
	* The most of a tile a hull is lit into. Never all of it: Chromium's ANGLE lost one
	* hull's tile from the second frame on when several hulls each resolved the whole
	* shared multisampled target, and never when the resolve left a texel out.
	*/
	var LARGEST_HULL = 511;
	/** The most a hull is supersampled. */
	var MAX_SUPERSAMPLE = 3;
	var SAMPLES = 4;
	/** Canvas pixels kept clear round a hull's reach, for its filtered edge. */
	var PAD = 3;
	/**
	* The outline rims: width as a share of the hull's reach and never under `leastPixels` canvas
	* pixels, so a small hull's rim is a line rather than broken dots; and strength per unit of rim.
	*/
	var RIM = {
		width: .055,
		leastPixels: 2.5,
		gain: .2
	};
	/** How far a level hull's shadow falls from it, in hull radii, and how far a full bank slides it. */
	var SHADOW = {
		offset: .22,
		bankSlide: .42
	};
	/** Models whose maps are kept, the longest unflown dropped first: every hull of a frame, and a few to spare. */
	var MAPS_KEPT = 12;
	var HeroHulls = class {
		gl;
		owner;
		meshTexture;
		meshRows;
		hull;
		shadow;
		quad;
		reliefBake;
		surfaceBake;
		lampBake;
		rows;
		empty;
		/** The multisampled target every hull is lit into, then the resolved tile of each slot. */
		samplesFbo;
		tiles = [];
		/** Baked maps by model, the most recently flown last. */
		maps = /* @__PURE__ */ new Map();
		/** The maps of each hull that holds a tile this frame. */
		hullMaps = [];
		count = 0;
		heroRow = /* @__PURE__ */ new Int32Array(8);
		sizes = /* @__PURE__ */ new Float32Array(8);
		/** Side of each hull's quad on the canvas, in canvas pixels. */
		sides = /* @__PURE__ */ new Float32Array(8);
		/** World view of each tile: centre x, y, clip units per world unit x, y. */
		views = /* @__PURE__ */ new Float32Array(32);
		rects = /* @__PURE__ */ new Float32Array(32);
		constructor(gl, owner, meshTexture, meshRows) {
			this.gl = gl;
			this.owner = owner;
			this.meshTexture = meshTexture;
			this.meshRows = meshRows;
			this.hull = this.link(HERO_VERTEX, HERO_FRAGMENT, [
				"u_view",
				"u_time",
				"u_atlas",
				"u_surface",
				"u_lamps",
				"u_detail",
				"u_markBox",
				"u_bursts",
				"u_burstCount"
			]);
			this.shadow = this.link(HERO_SHADOW_VERTEX, HERO_SHADOW_FRAGMENT, [
				"u_view",
				"u_place",
				"u_cast",
				"u_surface",
				"u_alpha"
			]);
			this.quad = this.link(HERO_QUAD_VERTEX, HERO_QUAD_FRAGMENT, [
				"u_rect",
				"u_span",
				"u_rim",
				"u_kicker",
				"u_hero",
				"u_bloom",
				"u_bloomGain",
				"u_aspect"
			]);
			this.reliefBake = this.link(HERO_RELIEF_VERTEX, HERO_RELIEF_FRAGMENT, ["u_atlas", "u_base"]);
			this.surfaceBake = this.link(FULLSCREEN_VERTEX, HERO_SURFACE_FRAGMENT, ["u_relief"]);
			this.lampBake = this.link(FULLSCREEN_VERTEX, HERO_LAMP_FRAGMENT, [
				"u_relief",
				"u_detail",
				"u_bells",
				"u_guns"
			]);
			this.rows = owner.vertexArray();
			this.empty = owner.vertexArray();
			gl.bindVertexArray(this.rows);
			for (let a = 0; a < 7; a++) {
				gl.enableVertexAttribArray(a);
				gl.vertexAttribDivisor(a, 1);
			}
			gl.bindVertexArray(null);
			this.samplesFbo = owner.framebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.samplesFbo);
			const samples = Math.min(SAMPLES, gl.getParameter(gl.MAX_SAMPLES));
			for (const [attachment, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]]) {
				const buffer = owner.renderbuffer();
				gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
				gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, TILE, TILE);
				gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
			}
			this.requireComplete("hero tile");
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		}
		/** Hulls that hold a tile this frame. */
		drawn() {
			return this.count;
		}
		/** Bytes of the multisampled target, the tiles handed out so far and the baked maps. */
		bytes() {
			return TILE * TILE * 4 * (8 + this.tiles.length) + this.maps.size * 512 * 512 * 4 * 3 * (4 / 3);
		}
		/**
		* Give every hero hull on screen a tile, its corner on a whole canvas pixel. A
		* hull off screen keeps no tile, and its row leaves the scene as well.
		*/
		assign(frame, canvas) {
			const view = frame.view;
			const kx = view.zoom * canvas.width / view.width;
			const ky = view.zoom * canvas.height / view.height;
			const rows = frame.meshes;
			let count = 0;
			for (let h = 0; h < frame.heroCount; h++) {
				const row = frame.heroRows[h];
				const o = row * 28;
				const half = Math.ceil(frame.heroReach[h] * Math.max(kx, ky)) + PAD;
				const px = canvas.width / 2 + (rows[o] - view.centerX) * kx;
				const py = canvas.height / 2 - (rows[o + 1] - view.centerY) * ky;
				if (px + half < 0 || px - half > canvas.width || py + half < 0 || py - half > canvas.height) continue;
				const side = 2 * half;
				const cornerX = Math.floor(px - half);
				const cornerY = Math.floor(py - half);
				const size = Math.min(LARGEST_HULL, side * MAX_SUPERSAMPLE);
				const t = count * 4;
				this.views[t] = view.centerX + (cornerX + half - canvas.width / 2) / kx;
				this.views[t + 1] = view.centerY + (canvas.height / 2 - cornerY - half) / ky;
				this.views[t + 2] = 2 * kx / side;
				this.views[t + 3] = -2 * ky / side;
				this.rects[t] = 2 * cornerX / canvas.width - 1;
				this.rects[t + 1] = 2 * cornerY / canvas.height - 1;
				this.rects[t + 2] = 2 * side / canvas.width;
				this.rects[t + 3] = 2 * side / canvas.height;
				this.heroRow[count] = row;
				this.sizes[count] = size;
				this.sides[count] = side;
				count += 1;
			}
			this.count = count;
		}
		/**
		* Add every hull's own lights to the bound scene target for the bloom to spread,
		* with the renderer's mesh program and its uniforms already bound.
		*/
		drawGlow(frame) {
			const gl = this.gl;
			gl.bindVertexArray(this.rows);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.meshRows);
			for (let i = 0; i < this.count; i++) this.drawHull(frame, this.heroRow[i]);
			return this.count;
		}
		/** Draw one mesh row with the bound program: only its own vertices, not the atlas's longest mesh. */
		drawHull(frame, row) {
			const gl = this.gl;
			const o = row * 28;
			for (let a = 0; a < 7; a++) gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 112, (o + a * 4) * 4);
			gl.drawArraysInstanced(gl.TRIANGLES, 0, frame.meshes[o + 5], 1);
		}
		/** Lay each hull's soft shadow on the floor of the bound scene target (premultiplied blending on). */
		drawShadows(frame, viewX, viewY) {
			if (this.count === 0) return 0;
			const gl = this.gl;
			const rows = frame.meshes;
			gl.useProgram(this.shadow.program);
			const u = this.shadow.uniforms;
			gl.bindVertexArray(this.empty);
			gl.uniform4f(u.u_view, frame.view.centerX, frame.view.centerY, viewX, viewY);
			gl.uniform1i(u.u_surface, 1);
			gl.activeTexture(gl.TEXTURE1);
			for (let i = 0; i < this.count; i++) {
				const o = this.heroRow[i] * 28;
				const spread = rows[o + 17];
				const alpha = rows[o + 15] * Math.max(0, 1 - spread);
				if (alpha <= 0) continue;
				gl.bindTexture(gl.TEXTURE_2D, this.hullMaps[i].surface);
				gl.uniform4f(u.u_place, rows[o], rows[o + 1], rows[o + 2], rows[o + 3]);
				const bank = rows[o + 6];
				const angle = rows[o + 3];
				const slide = Math.sin(bank) * SHADOW.bankSlide;
				gl.uniform4f(u.u_cast, SHADOW_DIRECTION[0] * SHADOW.offset - Math.sin(angle) * slide, SHADOW_DIRECTION[1] * SHADOW.offset + Math.cos(angle) * slide, bank, 0);
				gl.uniform1f(u.u_alpha, alpha);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			}
			gl.activeTexture(gl.TEXTURE0);
			return this.count;
		}
		/**
		* Allocate the tiles this frame needs and bake the maps of any model flown for the
		* first time. Call before the frame binds a target, a texture or a program.
		*/
		prepare(frame) {
			this.gl.activeTexture(this.gl.TEXTURE0);
			while (this.tiles.length < this.count) {
				const texture = this.owner.texture(TILE, TILE, this.gl.RGBA8);
				this.filter(false);
				this.tiles.push({
					texture,
					fbo: this.target(texture)
				});
			}
			for (let i = 0; i < this.count; i++) {
				const model = meshAt(frame.meshes[this.heroRow[i] * 28 + 4]);
				const maps = this.maps.get(model) ?? this.bake(model);
				this.maps.delete(model);
				this.maps.set(model, maps);
				this.hullMaps[i] = maps;
			}
			for (const [model, { surface, lamps, detail }] of this.maps) {
				if (this.maps.size <= MAPS_KEPT) break;
				this.maps.delete(model);
				this.owner.releaseTargets([
					surface,
					lamps,
					detail
				], [], []);
			}
		}
		/** Light every hull into its tile. Leaves blending, depth and scissor off. */
		drawTiles(frame) {
			if (this.count === 0) return 0;
			const gl = this.gl;
			gl.useProgram(this.hull.program);
			const u = this.hull.uniforms;
			gl.uniform1f(u.u_time, frame.time);
			gl.uniform1i(u.u_atlas, 0);
			gl.uniform1i(u.u_surface, 1);
			gl.uniform1i(u.u_lamps, 2);
			gl.uniform1i(u.u_detail, 3);
			setBurstLights(gl, u.u_bursts, u.u_burstCount, frame);
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, this.meshTexture);
			gl.bindVertexArray(this.rows);
			gl.bindBuffer(gl.ARRAY_BUFFER, this.meshRows);
			gl.disable(gl.BLEND);
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			gl.depthMask(true);
			gl.clearColor(0, 0, 0, 0);
			gl.clearDepth(1);
			for (let i = 0; i < this.count; i++) {
				const row = this.heroRow[i];
				const size = this.sizes[i];
				const t = i * 4;
				gl.bindFramebuffer(gl.FRAMEBUFFER, this.samplesFbo);
				gl.viewport(0, 0, size, size);
				gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
				const maps = this.hullMaps[i];
				gl.activeTexture(gl.TEXTURE1);
				gl.bindTexture(gl.TEXTURE_2D, maps.surface);
				gl.activeTexture(gl.TEXTURE2);
				gl.bindTexture(gl.TEXTURE_2D, maps.lamps);
				gl.activeTexture(gl.TEXTURE3);
				gl.bindTexture(gl.TEXTURE_2D, maps.detail);
				gl.uniform4f(u.u_view, this.views[t], this.views[t + 1], this.views[t + 2], this.views[t + 3]);
				const model = meshAt(frame.meshes[row * 28 + 4]);
				const [x0, y0, x1, y1] = PILOT_MARKS.box[model.ship.kitId];
				const unit = model.sourceScale;
				gl.uniform4f(u.u_markBox, x0 * unit, y0 * unit, x1 * unit, y1 * unit);
				this.drawHull(frame, row);
				gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.samplesFbo);
				gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.tiles[i].fbo);
				gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.COLOR_BUFFER_BIT, gl.NEAREST);
			}
			gl.disable(gl.DEPTH_TEST);
			gl.activeTexture(gl.TEXTURE0);
			return this.count;
		}
		/** Lay the tiles over the world on the bound canvas, lowest priority first. */
		drawQuads(frame, bloom, bloomGain) {
			if (this.count === 0) return 0;
			const gl = this.gl;
			gl.useProgram(this.quad.program);
			const u = this.quad.uniforms;
			gl.bindVertexArray(this.empty);
			gl.uniform1i(u.u_hero, 0);
			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, bloom);
			gl.uniform1i(u.u_bloom, 1);
			gl.uniform1f(u.u_bloomGain, bloomGain);
			gl.uniform1f(u.u_aspect, frame.view.width / frame.view.height);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
			gl.activeTexture(gl.TEXTURE0);
			const rows = frame.meshes;
			for (let i = this.count - 1; i >= 0; i--) {
				const o = this.heroRow[i] * 28;
				const span = this.sizes[i] / TILE;
				const strength = rows[o + 18] * RIM.gain;
				const t = i * 4;
				gl.bindTexture(gl.TEXTURE_2D, this.tiles[i].texture);
				gl.uniform4f(u.u_rect, this.rects[t], this.rects[t + 1], this.rects[t + 2], this.rects[t + 3]);
				gl.uniform1f(u.u_span, span);
				gl.uniform4f(u.u_rim, rows[o + 8] * strength, rows[o + 9] * strength, rows[o + 10] * strength, Math.max(RIM.width / 2, RIM.leastPixels / this.sides[i]) * span);
				gl.uniform1f(u.u_kicker, SHIP_LIGHT.kickerRim * rows[o + 15] * Math.max(0, 1 - rows[o + 17]));
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			}
			gl.disable(gl.BLEND);
			return this.count;
		}
		/** Bake one model's surface maps; four passes, once per model and context. */
		bake(entry) {
			const gl = this.gl;
			const owner = this.owner;
			const levels = Math.log2(512) + 1;
			const detail = owner.texture(512, 512, gl.RGBA8, levels);
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, paintShipDetail(entry, 512));
			this.filter(true);
			gl.generateMipmap(gl.TEXTURE_2D);
			const relief = owner.texture(512, 512, gl.RGBA8);
			this.filter(false);
			const reliefFbo = this.target(relief);
			const depth = owner.renderbuffer();
			gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
			gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 512, 512);
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
			this.requireComplete("hull relief");
			gl.disable(gl.BLEND);
			gl.disable(gl.SCISSOR_TEST);
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			gl.depthMask(true);
			gl.viewport(0, 0, 512, 512);
			gl.clearColor(0, .5, .5, 0);
			gl.clearDepth(1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			const from = this.reliefBake;
			gl.useProgram(from.program);
			gl.bindVertexArray(this.empty);
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, this.meshTexture);
			gl.uniform1i(from.uniforms.u_atlas, 0);
			gl.uniform1i(from.uniforms.u_base, entry.base);
			gl.drawArrays(gl.TRIANGLES, 0, entry.count);
			gl.disable(gl.DEPTH_TEST);
			const surface = owner.texture(512, 512, gl.RGBA8, levels);
			const surfaceFbo = this.target(surface);
			const open = this.surfaceBake;
			gl.useProgram(open.program);
			gl.bindTexture(gl.TEXTURE_2D, relief);
			gl.uniform1i(open.uniforms.u_relief, 0);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.bindTexture(gl.TEXTURE_2D, surface);
			this.filter(true);
			gl.generateMipmap(gl.TEXTURE_2D);
			const lamps = owner.texture(512, 512, gl.RGBA8, levels);
			const lampsFbo = this.target(lamps);
			const lit = this.lampBake;
			gl.useProgram(lit.program);
			gl.bindTexture(gl.TEXTURE_2D, relief);
			gl.uniform1i(lit.uniforms.u_relief, 0);
			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, detail);
			gl.uniform1i(lit.uniforms.u_detail, 1);
			const sources = shipLamps(entry);
			gl.uniform3fv(lit.uniforms.u_bells, lampRows(sources.bells));
			gl.uniform3fv(lit.uniforms.u_guns, lampRows(sources.guns));
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, lamps);
			this.filter(true);
			gl.generateMipmap(gl.TEXTURE_2D);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			owner.releaseTargets([relief], [
				reliefFbo,
				surfaceFbo,
				lampsFbo
			], [depth]);
			return {
				surface,
				lamps,
				detail
			};
		}
		target(texture) {
			const gl = this.gl;
			const fbo = this.owner.framebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
			return fbo;
		}
		requireComplete(name) {
			const gl = this.gl;
			if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`The ${name} target is incomplete`);
		}
		filter(mipmapped) {
			const gl = this.gl;
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		}
		link(vertex, fragment, names) {
			const program = this.owner.program(vertex, fragment);
			const uniforms = {};
			for (const name of names) uniforms[name] = this.owner.uniform(program, name);
			return {
				program,
				uniforms
			};
		}
	};
	/** x, y, reach of up to `HERO_LAMPS` lights, zero where unused. */
	function lampRows(lamps) {
		if (lamps.length > 3) throw new Error(`A hull's maps hold 3 lights a kind, got ${lamps.length}`);
		const rows = /* @__PURE__ */ new Float32Array(9);
		lamps.forEach((lamp, i) => {
			rows.set(lamp, i * 3);
		});
		return rows;
	}
	// ../basewt/src/rendering/gl/glSceneRenderer.ts
	/**
	* The WebGL2 world backend. It draws one `SceneFrame` per animation frame in at
	* most 14 draw calls plus four per hero hull: the floor's surge field,
	* contours, floor lines, two
	* shadow passes, rocks, models, air lines, exhaust ribbons, particles, then bright
	* pass, two blur passes and one composite; each hero adds its shadow, its light
	* for the bloom, its tile and the quad that lays the tile over the finished world.
	*
	* Hero hulls (the crew's ships) are the objects the eye rests on, so they never
	* inherit the governed scene scale: `HeroHulls` shades each one, supersampled and
	* multisampled, in a tile of its own. In the scene pass a hero leaves only its
	* soft floor shadow and its emissive light.
	* The scene target starts transparent; the composite lays the baked contour
	* floor (elevation tint, haze and star dust) under whatever the scene left uncovered, so
	* the floor costs no draw call of its own. It never reads pixels back and never
	* copies itself into another canvas.
	*/
	var VOID = hexToRgb("#000011");
	/** Mip levels of the grain tile, down to one texel. */
	var GRAIN_LEVELS = Math.log2(256) + 1;
	var BLOOM_THRESHOLD = .92;
	var BLOOM_GAIN = .85;
	/** Vertices of the longest mesh the shared instanced draw covers; hero hulls draw their own. */
	function longestSceneMesh(frame) {
		let longest = 0;
		for (let i = 0; i < frame.meshCount; i++) {
			const o = i * 28;
			if (frame.meshes[o + 19] === 0) longest = Math.max(longest, frame.meshes[o + 5]);
		}
		return longest;
	}
	/** The strip one contour segment draws: `CONTOUR_COLUMNS` pairs of (share along it, side). */
	function contourStrip() {
		const corners = /* @__PURE__ */ new Float32Array(20);
		for (let i = 0; i < 5; i++) corners.set([
			i / 4,
			1,
			i / 4,
			-1
		], i * 4);
		return corners;
	}
	var GlSceneRenderer = class GlSceneRenderer {
		gl;
		owner;
		floatTargets;
		maxSamples;
		line;
		surge;
		headlight;
		mesh;
		rock;
		rockShadow;
		particle;
		ribbon;
		bright;
		blur;
		composite;
		atlas;
		grain;
		heroes;
		contourArray;
		contourBuffer;
		contourCapacity = 0;
		contourScratch = /* @__PURE__ */ new Float32Array(0);
		contourCount = 0;
		contourSources = [];
		ink = {
			color: [
				0,
				0,
				0
			],
			alpha: 0,
			halfWidth: 0,
			glow: 0
		};
		/** The relief twice: half floats to filter, and the heights as full floats to fetch. */
		floorTexture = null;
		floorControls = null;
		floorDim = 0;
		floorSource = null;
		floorArray;
		airArray;
		lineBuffer;
		floorCapacity;
		meshArray;
		meshBuffer;
		rockArray;
		rockBuffer;
		/** One row of planes per cut rock form (`rockForms`), and the version last uploaded. */
		formTexture;
		formVersion = 0;
		ribbonArray;
		ribbonBuffer;
		surgeArray;
		surgeBuffer;
		headlightArray;
		headlightBuffer;
		particleArray;
		particleBuffer;
		particleCapacity;
		emptyArray;
		targets = null;
		sceneScale = 1;
		targetBytes = 0;
		/** The refitted hull each atlas slot held when it was last uploaded. */
		fitsUploaded;
		/** Set while `warm` draws: every draw call runs, with one empty instance at least. */
		warming = false;
		dirty = {
			from: 0,
			to: 0
		};
		frameStats;
		/** Throws when WebGL2 or a required program is unavailable; the caller falls back to the 2D twin. */
		static create(canvas, capacity) {
			const gl = canvas.getContext("webgl2", {
				alpha: false,
				antialias: false,
				depth: false,
				stencil: false,
				premultipliedAlpha: true,
				preserveDrawingBuffer: false,
				powerPreference: "high-performance"
			});
			if (!gl) throw new Error("WebGL2 is unavailable");
			const owner = new GpuResources(gl);
			try {
				return new GlSceneRenderer(gl, owner, capacity);
			} catch (error) {
				owner.destroy();
				throw error;
			}
		}
		constructor(gl, owner, capacity) {
			this.gl = gl;
			this.owner = owner;
			this.floatTargets = gl.getExtension("EXT_color_buffer_float") !== null;
			this.maxSamples = gl.getParameter(gl.MAX_SAMPLES);
			this.line = this.link(LINE_VERTEX, LINE_FRAGMENT, [
				"u_view",
				"u_pixel",
				"u_height",
				"u_widthScale",
				"u_glowAlpha",
				"u_focusLine",
				"u_focus",
				"u_reach",
				"u_pulse",
				"u_focusColor",
				"u_floorLit",
				"u_floor",
				"u_floorMap",
				"u_lights",
				"u_lightCount",
				"u_surge",
				"u_surgeView",
				"u_surgeStep"
			]);
			this.surge = this.link(SURGE_VERTEX, SURGE_FRAGMENT, ["u_view"]);
			this.headlight = this.link(HEADLIGHT_VERTEX, HEADLIGHT_FRAGMENT, ["u_view"]);
			this.mesh = this.link(MESH_VERTEX, MESH_FRAGMENT, [
				"u_view",
				"u_atlas",
				"u_heroes",
				"u_shadow",
				"u_shadowDir",
				"u_bursts",
				"u_burstCount",
				"u_time"
			]);
			this.rock = this.link(ROCK_VERTEX, ROCK_FRAGMENT, [
				"u_view",
				"u_forms",
				"u_pixel",
				"u_bursts",
				"u_burstCount"
			]);
			this.rockShadow = this.link(ROCK_SHADOW_VERTEX, ROCK_SHADOW_FRAGMENT, [
				"u_view",
				"u_forms",
				"u_shadowDir"
			]);
			this.particle = this.link(PARTICLE_VERTEX, PARTICLE_FRAGMENT, ["u_view", "u_time"]);
			this.ribbon = this.link(RIBBON_VERTEX_SHADER, RIBBON_FRAGMENT, ["u_view"]);
			this.bright = this.link(FULLSCREEN_VERTEX, BRIGHT_FRAGMENT, [
				"u_source",
				"u_texel",
				"u_threshold",
				"u_sceneRect"
			]);
			this.blur = this.link(FULLSCREEN_VERTEX, BLUR_FRAGMENT, ["u_source", "u_direction"]);
			this.composite = this.link(COMPOSITE_VERTEX, COMPOSITE_FRAGMENT, [
				"u_scene",
				"u_bloom",
				"u_floor",
				"u_grain",
				"u_bloomGain",
				"u_aspect",
				"u_sceneRect",
				"u_world",
				"u_floorControls",
				"u_floorMap",
				"u_void",
				"u_dustScale",
				"u_dustStreak",
				"u_sheenDrift",
				"u_lights",
				"u_lightCount",
				"u_surge",
				"u_surgeStep"
			]);
			const atlasData = meshAtlas();
			const texels = atlasData.vertices.length / 4;
			const rows = Math.ceil(texels / ATLAS_WIDTH);
			const padded = new Float32Array(ATLAS_WIDTH * rows * 4);
			padded.set(atlasData.vertices);
			this.atlas = owner.texture(ATLAS_WIDTH, rows, gl.RGBA32F);
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ATLAS_WIDTH, rows, gl.RGBA, gl.FLOAT, padded);
			this.nearest();
			this.fitsUploaded = [...fittedShips()];
			this.grain = owner.texture(256, 256, gl.RGBA8, GRAIN_LEVELS);
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, floorGrainTile());
			gl.generateMipmap(gl.TEXTURE_2D);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
			const corners = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, corners);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
				0,
				-1,
				1,
				-1,
				0,
				1,
				1,
				1
			]), gl.STATIC_DRAW);
			const quad = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, quad);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
				-1,
				-1,
				1,
				-1,
				-1,
				1,
				1,
				1
			]), gl.STATIC_DRAW);
			this.contourBuffer = owner.buffer();
			const strip = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, strip);
			gl.bufferData(gl.ARRAY_BUFFER, contourStrip(), gl.STATIC_DRAW);
			this.contourArray = this.lineArray(strip, this.contourBuffer, 0);
			this.floorCapacity = capacity.floorLines;
			this.lineBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, (capacity.floorLines + capacity.lines) * 12 * 4, gl.DYNAMIC_DRAW);
			this.floorArray = this.lineArray(corners, this.lineBuffer, 0);
			this.airArray = this.lineArray(corners, this.lineBuffer, capacity.floorLines * 12 * 4);
			this.meshBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, capacity.meshes * 28 * 4, gl.DYNAMIC_DRAW);
			this.meshArray = this.instanceArray(this.meshBuffer, 28, 7, 0, null);
			this.heroes = new HeroHulls(gl, owner, this.atlas, this.meshBuffer);
			this.rockBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.rockBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, capacity.rocks * 24 * 4, gl.DYNAMIC_DRAW);
			this.rockArray = this.instanceArray(this.rockBuffer, 24, 6, 0, null);
			this.formTexture = owner.texture(ROCK_FORM_TEXELS, rockForms.slots, gl.RGBA32F);
			this.nearest();
			this.ribbonBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, capacity.ribbonSegments * 6 * 10 * 4, gl.DYNAMIC_DRAW);
			this.ribbonArray = owner.vertexArray();
			gl.bindVertexArray(this.ribbonArray);
			for (const [i, size] of [
				4,
				4,
				2
			].entries()) {
				gl.enableVertexAttribArray(i);
				gl.vertexAttribPointer(i, size, gl.FLOAT, false, 40, i * 16);
			}
			gl.bindVertexArray(null);
			this.surgeBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.surgeBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, capacity.surges * 12 * 4, gl.DYNAMIC_DRAW);
			this.surgeArray = this.instanceArray(this.surgeBuffer, 12, 3, 0, null);
			this.headlightBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.headlightBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, HEADLIGHT.capacity * 12 * 4, gl.DYNAMIC_DRAW);
			this.headlightArray = this.instanceArray(this.headlightBuffer, 12, 3, 0, null);
			this.particleCapacity = capacity.particles;
			this.particleBuffer = owner.buffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
			gl.bufferData(gl.ARRAY_BUFFER, capacity.particles * 16 * 4, gl.DYNAMIC_DRAW);
			this.particleArray = this.instanceArray(this.particleBuffer, 16, 4, 1, quad);
			this.emptyArray = owner.vertexArray();
			gl.bindVertexArray(null);
			this.frameStats = {
				frames: 0,
				drawCalls: 0,
				contourSegments: 0,
				contourUploads: 0,
				meshes: 0,
				rocks: 0,
				lines: 0,
				uploadedBytes: 0,
				floatTargets: this.floatTargets,
				samples: 0,
				bloomDivisor: 2,
				targetBytes: 0,
				heroTiles: 0
			};
		}
		isContextLost() {
			return this.gl.isContextLost();
		}
		stats() {
			return this.frameStats;
		}
		/**
		* Size the canvas and allocate the scene and bloom targets for a backing size.
		* A changed `sceneScale` alone allocates nothing.
		*/
		configure(config) {
			if (!(config.sceneScale > 0 && config.sceneScale <= 1)) throw new Error(`Scene scale ${config.sceneScale} is outside (0, 1]`);
			this.sceneScale = config.sceneScale;
			const samples = config.samples >= 2 ? Math.min(config.samples, this.maxSamples) : 0;
			const current = this.targets;
			const gl = this.gl;
			const canvas = gl.canvas;
			if (canvas.width !== config.width || canvas.height !== config.height) {
				canvas.width = config.width;
				canvas.height = config.height;
			}
			if (current && current.width === config.width && current.height === config.height && current.samples === samples && current.bloomDivisor === config.bloomDivisor) return;
			if (current) {
				this.owner.releaseTargets([
					current.scene,
					current.bloomA,
					current.bloomB,
					current.surge
				], [
					current.sceneFbo,
					current.bloomAFbo,
					current.bloomBFbo,
					current.surgeFbo,
					...current.msaaFbo ? [current.msaaFbo] : []
				], current.renderbuffers);
				this.targets = null;
			}
			const format = this.floatTargets ? gl.RGBA16F : gl.RGBA8;
			const texelBytes = this.floatTargets ? 8 : 4;
			const renderbuffers = [];
			const scene = this.owner.texture(config.width, config.height, format);
			this.linear();
			const sceneFbo = this.owner.framebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0);
			let msaaFbo = null;
			if (samples >= 2) {
				msaaFbo = this.owner.framebuffer();
				gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
				const color = this.owner.renderbuffer();
				gl.bindRenderbuffer(gl.RENDERBUFFER, color);
				gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, config.width, config.height);
				gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
				const depth = this.owner.renderbuffer();
				gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
				gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, config.width, config.height);
				gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
				renderbuffers.push(color, depth);
			} else {
				const depth = this.owner.renderbuffer();
				gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
				gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, config.width, config.height);
				gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
				renderbuffers.push(depth);
			}
			const bloomWidth = Math.max(1, Math.floor(config.width / config.bloomDivisor));
			const bloomHeight = Math.max(1, Math.floor(config.height / config.bloomDivisor));
			const bloomA = this.owner.texture(bloomWidth, bloomHeight, format);
			this.linear();
			const bloomB = this.owner.texture(bloomWidth, bloomHeight, format);
			this.linear();
			const bloomAFbo = this.owner.framebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, bloomAFbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomA, 0);
			const bloomBFbo = this.owner.framebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, bloomBFbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomB, 0);
			const surgeWidth = Math.max(1, Math.ceil(config.width / FLOOR_SURGE.divisor));
			const surgeHeight = Math.max(1, Math.ceil(config.height / FLOOR_SURGE.divisor));
			const surge = this.owner.texture(surgeWidth, surgeHeight, format);
			this.linear();
			const surgeFbo = this.owner.framebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, surgeFbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, surge, 0);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			const bytes = config.width * config.height * texelBytes * (samples >= 2 ? 1 + samples : 1) + config.width * config.height * 4 * Math.max(1, samples) + (bloomWidth * bloomHeight * 2 + surgeWidth * surgeHeight) * texelBytes;
			this.targets = {
				width: config.width,
				height: config.height,
				samples,
				bloomDivisor: config.bloomDivisor,
				scene,
				sceneFbo,
				msaaFbo,
				bloomA,
				bloomB,
				bloomAFbo,
				bloomBFbo,
				bloomWidth,
				bloomHeight,
				surge,
				surgeFbo,
				surgeWidth,
				surgeHeight,
				renderbuffers
			};
			this.frameStats.samples = samples;
			this.frameStats.bloomDivisor = config.bloomDivisor;
			this.targetBytes = bytes;
		}
		/**
		* Draw `frame` with every draw call issued at least once (an empty instance where the
		* frame has none), so the driver builds every program and pipeline now, behind the
		* title, instead of stalling the first busy frame of play mid-launch.
		*/
		warm(frame, pixelRatio) {
			this.warming = true;
			try {
				this.render(frame, pixelRatio);
			} finally {
				this.warming = false;
			}
		}
		/** Send the atlas any refitted hull composed since the last frame. */
		syncFits() {
			const gl = this.gl;
			let slot = 0;
			for (const entry of fittedShips()) {
				if (this.fitsUploaded[slot] !== entry) {
					this.fitsUploaded[slot] = entry;
					const rows = Math.ceil(entry.count / 512);
					const from = entry.base * 8;
					const floats = rows * 512 * 8;
					const texels = meshAtlas().vertices.subarray(from, from + floats);
					const row = entry.base / 512;
					gl.activeTexture(gl.TEXTURE0);
					gl.bindTexture(gl.TEXTURE_2D, this.atlas);
					gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, ATLAS_WIDTH, rows, gl.RGBA, gl.FLOAT, texels);
					this.frameStats.uploadedBytes += texels.byteLength;
				}
				slot += 1;
			}
		}
		/** Draw one frame. `pixelRatio` is scene-target pixels per CSS pixel at the governed scale. */
		render(frame, pixelRatio) {
			const targets = this.targets;
			if (!targets) throw new Error("GL targets must be configured before the first frame");
			const gl = this.gl;
			const stats = this.frameStats;
			stats.frames += 1;
			stats.drawCalls = 0;
			stats.uploadedBytes = 0;
			stats.meshes = frame.meshCount;
			stats.rocks = frame.rockCount;
			stats.lines = frame.floorLineCount + frame.lineCount;
			this.syncContours(frame.contours);
			this.syncFloor(frame.floor);
			this.syncForms();
			this.syncFits();
			this.heroes.assign(frame, targets);
			stats.heroTiles = this.heroes.drawn();
			this.heroes.prepare(frame);
			stats.targetBytes = this.targetBytes + this.heroes.bytes();
			this.upload(frame);
			const least = this.warming ? 1 : 0;
			const floorLineCount = Math.max(least, frame.floorLineCount);
			const headlightCount = Math.max(least, frame.headlightCount);
			const rockCount = Math.max(least, frame.rockCount);
			const meshCount = Math.max(least, frame.meshCount);
			const lineCount = Math.max(least, frame.lineCount);
			const ribbonSegmentCount = Math.max(least, frame.ribbonSegmentCount);
			const particles = Math.max(least, frame.particles.spawned);
			const view = frame.view;
			const viewX = 2 * view.zoom / view.width;
			const viewY = -2 * view.zoom / view.height;
			const pixel = 1 / (view.zoom * pixelRatio);
			const sceneWidth = Math.max(1, Math.round(targets.width * this.sceneScale));
			const sceneHeight = Math.max(1, Math.round(targets.height * this.sceneScale));
			this.gatherSurge(frame, targets, viewX, viewY);
			gl.bindFramebuffer(gl.FRAMEBUFFER, targets.msaaFbo ?? targets.sceneFbo);
			gl.viewport(0, 0, sceneWidth, sceneHeight);
			gl.clearColor(0, 0, 0, 0);
			gl.clearDepth(1);
			gl.depthMask(true);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			gl.disable(gl.DEPTH_TEST);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
			gl.useProgram(this.line.program);
			const lu = this.line.uniforms;
			gl.uniform4f(lu.u_view, view.centerX, view.centerY, viewX, viewY);
			gl.uniform1f(lu.u_pixel, pixel);
			gl.uniform1f(lu.u_height, 0);
			const focus = frame.contourFocus;
			const lockLight = focus.strength > 0 || focus.pulseStrength > 0 ? focus.strength * (1 + CONTOUR_LOCK_LOOK.leadGain) + focus.pulseStrength + focus.flowStrength : 0;
			gl.uniform3f(lu.u_focusLine, focus.level, focus.rail, lockLight);
			gl.uniform4f(lu.u_focus, focus.along, focus.loop, focus.way, focus.strength);
			gl.uniform4f(lu.u_reach, focus.ahead, focus.behind, focus.dark, focus.darkShare);
			gl.uniform4f(lu.u_pulse, focus.pulseReach, focus.pulseStrength, focus.flowAt, focus.flowStrength);
			gl.uniform3f(lu.u_focusColor, focus.color[0], focus.color[1], focus.color[2]);
			gl.uniform1f(lu.u_widthScale, 1 / view.zoom);
			gl.uniform1f(lu.u_glowAlpha, CONTOUR_INK.glowAlpha);
			gl.uniform1f(lu.u_floorLit, 1);
			this.bindFloor(lu.u_floor, lu.u_floorMap);
			this.setLights(lu.u_lights, lu.u_lightCount, frame);
			this.bindSurge(targets, view, lu.u_surge, lu.u_surgeStep);
			gl.uniform4f(lu.u_surgeView, view.centerX, view.centerY, view.zoom / view.width, view.zoom / view.height);
			if (this.contourCount > 0) {
				gl.blendEquation(gl.MAX);
				gl.bindVertexArray(this.contourArray);
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 10, this.contourCount);
				gl.blendEquation(gl.FUNC_ADD);
				stats.drawCalls += 1;
			}
			if (headlightCount > 0) {
				gl.useProgram(this.headlight.program);
				const hu = this.headlight.uniforms;
				gl.uniform4f(hu.u_view, view.centerX, view.centerY, viewX, viewY);
				gl.bindVertexArray(this.headlightArray);
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, headlightCount);
				stats.drawCalls += 1;
				gl.useProgram(this.line.program);
			}
			gl.uniform3f(lu.u_focusLine, 0, 0, 0);
			gl.uniform1f(lu.u_floorLit, 0);
			gl.uniform1f(lu.u_widthScale, 1);
			gl.uniform1f(lu.u_glowAlpha, LINE_GLOW_ALPHA);
			if (floorLineCount > 0) {
				gl.bindVertexArray(this.floorArray);
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, floorLineCount);
				stats.drawCalls += 1;
			}
			const shadowX = SHADOW_DIRECTION[0];
			const shadowY = SHADOW_DIRECTION[1];
			gl.useProgram(this.mesh.program);
			const mu = this.mesh.uniforms;
			gl.uniform4f(mu.u_view, view.centerX, view.centerY, viewX, viewY);
			gl.uniform2f(mu.u_shadowDir, shadowX, shadowY);
			gl.uniform1f(mu.u_time, frame.time);
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, this.atlas);
			gl.uniform1i(mu.u_atlas, 0);
			setBurstLights(gl, mu.u_bursts, mu.u_burstCount, frame);
			const longest = Math.max(least * 3, longestSceneMesh(frame));
			if (rockCount > 0) {
				gl.useProgram(this.rockShadow.program);
				const su = this.rockShadow.uniforms;
				gl.uniform4f(su.u_view, view.centerX, view.centerY, viewX, viewY);
				gl.uniform2f(su.u_shadowDir, shadowX, shadowY);
				this.bindForms(su.u_forms);
				gl.bindVertexArray(this.rockArray);
				gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, rockCount);
				stats.drawCalls += 1;
			}
			if (meshCount > 0) {
				gl.useProgram(this.mesh.program);
				gl.uniform1f(mu.u_shadow, 1);
				gl.uniform1f(mu.u_heroes, 0);
				gl.bindVertexArray(this.meshArray);
				gl.drawArraysInstanced(gl.TRIANGLES, 0, longest, meshCount);
				stats.drawCalls += 1;
			}
			stats.drawCalls += this.heroes.drawShadows(frame, viewX, viewY);
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			if (rockCount > 0) {
				gl.useProgram(this.rock.program);
				const ru = this.rock.uniforms;
				gl.uniform4f(ru.u_view, view.centerX, view.centerY, viewX, viewY);
				gl.uniform1f(ru.u_pixel, pixel);
				this.bindForms(ru.u_forms);
				setBurstLights(gl, ru.u_bursts, ru.u_burstCount, frame);
				gl.bindVertexArray(this.rockArray);
				gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, rockCount);
				stats.drawCalls += 1;
			}
			if (meshCount > 0) {
				gl.useProgram(this.mesh.program);
				gl.uniform1f(mu.u_shadow, 0);
				gl.bindVertexArray(this.meshArray);
				gl.drawArraysInstanced(gl.TRIANGLES, 0, longest, meshCount);
				gl.uniform1f(mu.u_heroes, 1);
				stats.drawCalls += 1 + this.heroes.drawGlow(frame);
			}
			gl.depthMask(false);
			if (lineCount > 0) {
				gl.useProgram(this.line.program);
				gl.uniform1f(lu.u_height, 12);
				gl.bindVertexArray(this.airArray);
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lineCount);
				stats.drawCalls += 1;
			}
			if (ribbonSegmentCount > 0) {
				gl.useProgram(this.ribbon.program);
				const ribbonUniforms = this.ribbon.uniforms;
				gl.uniform4f(ribbonUniforms.u_view, view.centerX, view.centerY, viewX, viewY);
				gl.bindVertexArray(this.ribbonArray);
				gl.drawArrays(gl.TRIANGLES, 0, ribbonSegmentCount * 6);
				stats.drawCalls += 1;
			}
			if (particles > 0) {
				gl.useProgram(this.particle.program);
				const pu = this.particle.uniforms;
				gl.uniform4f(pu.u_view, view.centerX, view.centerY, viewX, viewY);
				gl.uniform1f(pu.u_time, frame.time);
				gl.bindVertexArray(this.particleArray);
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleCapacity);
				stats.drawCalls += 1;
			}
			gl.depthMask(true);
			gl.disable(gl.DEPTH_TEST);
			gl.disable(gl.BLEND);
			gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
			if (targets.msaaFbo) {
				gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.msaaFbo);
				gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.sceneFbo);
				gl.blitFramebuffer(0, 0, sceneWidth, sceneHeight, 0, 0, sceneWidth, sceneHeight, gl.COLOR_BUFFER_BIT, gl.NEAREST);
				gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
			}
			gl.bindVertexArray(this.emptyArray);
			gl.activeTexture(gl.TEXTURE0);
			gl.useProgram(this.bright.program);
			const bu = this.bright.uniforms;
			gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomAFbo);
			gl.viewport(0, 0, targets.bloomWidth, targets.bloomHeight);
			gl.bindTexture(gl.TEXTURE_2D, targets.scene);
			gl.uniform1i(bu.u_source, 0);
			gl.uniform2f(bu.u_texel, 1 / targets.width, 1 / targets.height);
			gl.uniform1f(bu.u_threshold, BLOOM_THRESHOLD);
			const rectX = sceneWidth / targets.width;
			const rectY = sceneHeight / targets.height;
			const clampX = (sceneWidth - .5) / targets.width;
			const clampY = (sceneHeight - .5) / targets.height;
			gl.uniform4f(bu.u_sceneRect, rectX, rectY, clampX, clampY);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.useProgram(this.blur.program);
			const blu = this.blur.uniforms;
			gl.uniform1i(blu.u_source, 0);
			gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomBFbo);
			gl.bindTexture(gl.TEXTURE_2D, targets.bloomA);
			gl.uniform2f(blu.u_direction, 1 / targets.bloomWidth, 0);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomAFbo);
			gl.bindTexture(gl.TEXTURE_2D, targets.bloomB);
			gl.uniform2f(blu.u_direction, 0, 1 / targets.bloomHeight);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			stats.drawCalls += 3;
			stats.drawCalls += this.heroes.drawTiles(frame);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, targets.width, targets.height);
			gl.useProgram(this.composite.program);
			const cu = this.composite.uniforms;
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, targets.scene);
			gl.uniform1i(cu.u_scene, 0);
			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, targets.bloomA);
			gl.uniform1i(cu.u_bloom, 1);
			gl.uniform1f(cu.u_bloomGain, BLOOM_GAIN);
			gl.uniform1f(cu.u_aspect, view.width / view.height);
			gl.uniform4f(cu.u_sceneRect, rectX, rectY, clampX, clampY);
			gl.uniform4f(cu.u_world, view.centerX, view.centerY, view.width / view.zoom, view.height / view.zoom);
			gl.uniform3f(cu.u_void, VOID[0], VOID[1], VOID[2]);
			gl.uniform2f(cu.u_dustScale, view.width / (view.zoom * targets.width), 1 / view.zoom);
			gl.uniform2f(cu.u_dustStreak, frame.dustStreak[0], frame.dustStreak[1]);
			gl.uniform2f(cu.u_sheenDrift, frame.sheenDrift[0], frame.sheenDrift[1]);
			this.bindFloor(cu.u_floor, cu.u_floorMap);
			gl.activeTexture(gl.TEXTURE4);
			gl.bindTexture(gl.TEXTURE_2D, this.floorSource ? this.floorControls : null);
			gl.uniform1i(cu.u_floorControls, 4);
			gl.activeTexture(gl.TEXTURE3);
			gl.bindTexture(gl.TEXTURE_2D, this.grain);
			gl.uniform1i(cu.u_grain, 3);
			this.bindSurge(targets, view, cu.u_surge, cu.u_surgeStep);
			this.setLights(cu.u_lights, cu.u_lightCount, frame);
			const tiles = COMPOSITE_TILES.across * COMPOSITE_TILES.down;
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, tiles);
			stats.drawCalls += 1;
			stats.drawCalls += this.heroes.drawQuads(frame, targets.bloomA, BLOOM_GAIN);
			gl.bindVertexArray(null);
		}
		/**
		* Gather the frame's swells into the surge field. An empty field is cleared, not skipped, so
		* the last swell never stays on the floor.
		*/
		gatherSurge(frame, targets, viewX, viewY) {
			const gl = this.gl;
			const count = Math.max(this.warming ? 1 : 0, frame.surgeCount);
			gl.bindFramebuffer(gl.FRAMEBUFFER, targets.surgeFbo);
			gl.viewport(0, 0, targets.surgeWidth, targets.surgeHeight);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			if (count === 0) return;
			gl.useProgram(this.surge.program);
			gl.uniform4f(this.surge.uniforms.u_view, frame.view.centerX, frame.view.centerY, viewX, viewY);
			gl.disable(gl.DEPTH_TEST);
			gl.enable(gl.BLEND);
			gl.blendEquation(gl.MAX);
			gl.bindVertexArray(this.surgeArray);
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
			gl.blendEquation(gl.FUNC_ADD);
			this.frameStats.drawCalls += 1;
		}
		/** Bind the surge field to texture unit 5 for the bound program, with the size of its texels. */
		bindSurge(targets, view, sampler, step) {
			const gl = this.gl;
			gl.activeTexture(gl.TEXTURE5);
			gl.bindTexture(gl.TEXTURE_2D, targets.surge);
			gl.uniform1i(sampler, 5);
			gl.uniform4f(step, 1 / targets.surgeWidth, 1 / targets.surgeHeight, 2 * view.width / (view.zoom * targets.surgeWidth), 2 * view.height / (view.zoom * targets.surgeHeight));
			gl.activeTexture(gl.TEXTURE0);
		}
		/** Bind the current relief to texture unit 2 for the bound program, or mark it absent. */
		bindFloor(sampler, map) {
			const gl = this.gl;
			const floor = this.floorSource;
			gl.activeTexture(gl.TEXTURE2);
			gl.bindTexture(gl.TEXTURE_2D, floor ? this.floorTexture : null);
			gl.uniform1i(sampler, 2);
			if (floor) gl.uniform4f(map, floor.originX, floor.originY, 1 / floor.cell, 1 / floor.dim);
			else gl.uniform4f(map, 0, 0, 0, 0);
			gl.activeTexture(gl.TEXTURE0);
		}
		/** Upload this frame's floor lights to the bound program. */
		setLights(lights, count, frame) {
			const gl = this.gl;
			gl.uniform1i(count, frame.floorLightCount);
			if (frame.floorLightCount > 0) gl.uniform4fv(lights, frame.floorLights, 0, frame.floorLightCount * 8);
		}
		/** Put the cut rock forms on unit 1, which the hero hulls' shadows also use, for the bound program. */
		bindForms(sampler) {
			const gl = this.gl;
			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, this.formTexture);
			gl.uniform1i(sampler, 1);
			gl.activeTexture(gl.TEXTURE0);
		}
		/** Upload the rock forms cut since the last frame, one texture row each. */
		syncForms() {
			if (this.formVersion === rockForms.version) return;
			const gl = this.gl;
			const floats = ROCK_FORM_TEXELS * 4;
			gl.bindTexture(gl.TEXTURE_2D, this.formTexture);
			for (let slot = 0; slot < rockForms.slots; slot++) if (rockForms.changedSince(slot, this.formVersion)) {
				gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot, ROCK_FORM_TEXELS, 1, gl.RGBA, gl.FLOAT, rockForms.row(slot));
				this.frameStats.uploadedBytes += floats * 4;
			}
			this.formVersion = rockForms.version;
		}
		destroy() {
			this.owner.destroy();
			this.targets = null;
		}
		upload(frame) {
			const gl = this.gl;
			const stats = this.frameStats;
			if (frame.meshCount > 0) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.meshes, 0, frame.meshCount * 28);
				stats.uploadedBytes += frame.meshCount * 28 * 4;
			}
			if (frame.rockCount > 0) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.rockBuffer);
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.rocks, 0, frame.rockCount * 24);
				stats.uploadedBytes += frame.rockCount * 24 * 4;
			}
			if (frame.floorLineCount > 0 || frame.lineCount > 0) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
				if (frame.floorLineCount > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.floorLines, 0, frame.floorLineCount * 12);
				if (frame.lineCount > 0) gl.bufferSubData(gl.ARRAY_BUFFER, this.floorCapacity * 12 * 4, frame.lines, 0, frame.lineCount * 12);
				stats.uploadedBytes += (frame.floorLineCount + frame.lineCount) * 12 * 4;
			}
			if (frame.ribbonSegmentCount > 0) {
				const floats = frame.ribbonSegmentCount * 6 * 10;
				gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.ribbons, 0, floats);
				stats.uploadedBytes += floats * 4;
			}
			if (frame.surgeCount > 0) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.surgeBuffer);
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.surges, 0, frame.surgeCount * 12);
				stats.uploadedBytes += frame.surgeCount * 12 * 4;
			}
			if (frame.headlightCount > 0) {
				const floats = frame.headlightCount * 12;
				gl.bindBuffer(gl.ARRAY_BUFFER, this.headlightBuffer);
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.headlights, 0, floats);
				stats.uploadedBytes += floats * 4;
			}
			const dirty = frame.particles.takeDirty(this.dirty);
			if (dirty.to > dirty.from) {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
				gl.bufferSubData(gl.ARRAY_BUFFER, dirty.from * 16 * 4, frame.particles.data, dirty.from * 16, (dirty.to - dirty.from) * 16);
				stats.uploadedBytes += (dirty.to - dirty.from) * 16 * 4;
			}
		}
		/** Re-upload contour instances only when the visible candidate set changes. */
		syncContours(layers) {
			let changed = layers.length !== this.contourSources.length;
			if (!changed) {
				for (let i = 0; i < layers.length; i++) if (layers[i]?.segments !== this.contourSources[i]) {
					changed = true;
					break;
				}
			}
			if (!changed) return;
			let total = 0;
			for (const layer of layers) total += layer.segments.length;
			if (this.contourScratch.length < total * 12) this.contourScratch = new Float32Array(Math.ceil(total * 1.5) * 12);
			const data = this.contourScratch;
			const ink = this.ink;
			let o = 0;
			this.contourSources.length = 0;
			for (const layer of layers) {
				this.contourSources.push(layer.segments);
				contourInk(layer.index, ink);
				for (const segment of layer.segments) {
					data[o] = segment.ax;
					data[o + 1] = segment.ay;
					data[o + 2] = segment.bx;
					data[o + 3] = segment.by;
					data[o + 4] = ink.halfWidth;
					data[o + 5] = ink.glow;
					data[o + 6] = ink.color[0];
					data[o + 7] = ink.color[1];
					data[o + 8] = ink.color[2];
					data[o + 9] = ink.alpha;
					data[o + 10] = segment.along;
					data[o + 11] = contourRowKey(layer.index, segment.rail);
					o += 12;
				}
			}
			const gl = this.gl;
			gl.bindBuffer(gl.ARRAY_BUFFER, this.contourBuffer);
			if (total > this.contourCapacity) {
				this.contourCapacity = Math.ceil(total * 1.5);
				gl.bufferData(gl.ARRAY_BUFFER, this.contourCapacity * 12 * 4, gl.DYNAMIC_DRAW);
			}
			if (total > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, total * 12);
			this.contourCount = total;
			this.frameStats.contourSegments = total;
			this.frameStats.contourUploads += 1;
			this.frameStats.uploadedBytes += total * 12 * 4;
		}
		/** Upload a patch's baked relief when the visible patch changes; nothing per frame otherwise. */
		syncFloor(floor) {
			if (floor === this.floorSource) return;
			this.floorSource = floor;
			if (!floor) return;
			const gl = this.gl;
			if (this.floorTexture && this.floorControls && this.floorDim !== floor.dim) {
				this.owner.releaseTargets([this.floorTexture, this.floorControls], [], []);
				this.floorTexture = null;
				this.floorControls = null;
			}
			if (!this.floorTexture || !this.floorControls) {
				this.floorTexture = this.owner.texture(floor.dim, floor.dim, gl.RGBA16F);
				this.linear();
				this.floorControls = this.owner.texture(floor.dim, floor.dim, gl.RGBA32F);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
				this.floorDim = floor.dim;
			}
			for (const [texture, texels] of [[this.floorTexture, floor.samples], [this.floorControls, packFloorControls(floor)]]) {
				gl.bindTexture(gl.TEXTURE_2D, texture);
				gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, floor.dim, floor.dim, gl.RGBA, gl.FLOAT, texels);
			}
			this.frameStats.uploadedBytes += floor.samples.byteLength * 2;
		}
		link(vertex, fragment, names) {
			const program = this.owner.program(vertex, fragment);
			const uniforms = {};
			for (const name of names) uniforms[name] = this.owner.uniform(program, name);
			return {
				program,
				uniforms
			};
		}
		lineArray(corners, rows, byteOffset) {
			const gl = this.gl;
			const array = this.owner.vertexArray();
			gl.bindVertexArray(array);
			gl.bindBuffer(gl.ARRAY_BUFFER, corners);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			gl.bindBuffer(gl.ARRAY_BUFFER, rows);
			for (let i = 0; i < 3; i++) {
				gl.enableVertexAttribArray(i + 1);
				gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, byteOffset + i * 16);
				gl.vertexAttribDivisor(i + 1, 1);
			}
			gl.bindVertexArray(null);
			return array;
		}
		instanceArray(rows, floats, attributes, firstLocation, corners) {
			const gl = this.gl;
			const array = this.owner.vertexArray();
			gl.bindVertexArray(array);
			if (corners) {
				gl.bindBuffer(gl.ARRAY_BUFFER, corners);
				gl.enableVertexAttribArray(0);
				gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			}
			gl.bindBuffer(gl.ARRAY_BUFFER, rows);
			for (let i = 0; i < attributes; i++) {
				const location = firstLocation + i;
				gl.enableVertexAttribArray(location);
				gl.vertexAttribPointer(location, 4, gl.FLOAT, false, floats * 4, i * 16);
				gl.vertexAttribDivisor(location, 1);
			}
			gl.bindVertexArray(null);
			return array;
		}
		nearest() {
			const gl = this.gl;
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		}
		linear() {
			const gl = this.gl;
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		}
	};
	// ../basewt/shared/shipUtilities.ts
	var haulerUtilities = {
		tow_cable: "tow_cable",
		resource_tap: "resource_tap",
		boost_coupling: "boost_coupling"
	};
	var scoutUtilities = {
		mineral_scan: "mineral_scan",
		survey_probe: "survey_probe"
	};
	Object.values(haulerUtilities);
	Object.values(scoutUtilities);
	/** Haulers fly the freely available Tow Cable unless another owned tool is equipped. */
	var DEFAULT_HAULER_UTILITY = "tow_cable";
	function isHaulerUtilityId(value) {
		return typeof value === "string" && Object.hasOwn(haulerUtilities, value);
	}
	function parseHaulerUtilityId(value) {
		return isHaulerUtilityId(value) ? value : DEFAULT_HAULER_UTILITY;
	}
	function haulerUtilityOf(host) {
		return host.kitId === "hauler" ? parseHaulerUtilityId(host.haulerUtility) : DEFAULT_HAULER_UTILITY;
	}
	// ../basewt/src/entities/ship/cruiseMotion.ts
	/** Actual terrain speed, excluding collision impulses. */
	function contourSpeedStrength(ship) {
		const baseline = SHIP.MAX_VELOCITY;
		if (ship.knockbackVelocityLimit > baseline) return 0;
		return Math.max(0, Math.min(1, (Math.hypot(ship.velocity.x, ship.velocity.y) / baseline - 1) / TERRAIN.CONTOUR_SPEED_BONUS));
	}
	LASER.HIT_RADIUS * 1.6, LASER.HIT_RADIUS * 2.3;
	/** A lance's color deepens by this power, so its additive light stays the pilot's hue. */
	var LANCE_TINT = 1.8;
	/** Segments a lance is built of, and the share of its length that rounds off its head. */
	var LANCE = {
		segments: 9,
		nose: .16
	};
	hexToRgb("#FFFBEF"), LASER.HIT_RADIUS * .34;
	var fore = ribbonKnot();
	var aft = ribbonKnot();
	/**
	* A blade of light with its rounded head at (x, y) and its tail trailing `length` behind it,
	* against the unit direction (dx, dy): `heat` (0..1) sets how much of its middle burns white.
	*/
	function pushLance(frame, x, y, dx, dy, length, halfWidth, heat, alpha, color) {
		for (let i = 0; i <= LANCE.segments; i++) {
			const t = (i / LANCE.segments) ** 1.7;
			const left = 1 - t;
			[fore, aft] = [aft, fore];
			aft.x = x - dx * length * t;
			aft.y = y - dy * length * t;
			aft.nx = -dy;
			aft.ny = dx;
			aft.halfWidth = halfWidth * Math.sqrt(Math.min(1, t / LANCE.nose)) * left ** .9;
			aft.heat = heat * left ** 1.4;
			aft.r = color[0] ** LANCE_TINT;
			aft.g = color[1] ** LANCE_TINT;
			aft.b = color[2] ** LANCE_TINT;
			aft.alpha = alpha * left ** .7;
			if (i > 0) pushRibbonSegment(frame, fore, aft);
		}
	}
	// ../basewt/src/rendering/scene/enginePlume.ts
	var STOCK = {
		life: 1,
		width: 1,
		speed: 1,
		halo: 1,
		flame: [
			1,
			.58,
			.2
		],
		heat: 0
	};
	var PLUMES = {
		"engine-torch": {
			life: 1.55,
			width: .7,
			speed: 1.5,
			halo: 1.35,
			flame: [
				.58,
				.76,
				1
			],
			heat: .6
		},
		"engine-vane": {
			life: .7,
			width: 1.45,
			speed: .75,
			halo: .85,
			flame: [
				.42,
				1,
				.7
			],
			heat: .4
		}
	};
	/** The fitted drive's plume; a module that is not a drive burns as the stock one. */
	function enginePlume(id) {
		return (id === null ? void 0 : PLUMES[id]) ?? STOCK;
	}
	// ../basewt/src/rendering/scene/shipScene.ts
	/**
	* Crew hulls in the lit scene: each Scout and Hauler as its hero model, banked
	* into the turn with its lighting following the roll, a crew-colored rim and
	* underglow, engine bells that flare with thrust, a muzzle flare and recoil
	* kick when it fires, exhaust ribbons in the pilot's callsign colour, and the lit deploy
	* assembly. The Hauler does all of it heavier and slower than the Scout (`KIT_WEIGHT`).
	*
	* Exhaust is a continuous ribbon per nozzle. Every frame the nozzle's drawn
	* world position is sampled and given the exhaust velocity it leaves the bell
	* with (straight back from the heading at that moment, plus a share of the
	* ship's own drift); each sample then coasts and slows in closed form. The
	* ribbon joins the samples, newest first, so it starts on the bell, bends
	* where the hull turned, and billows out and thins as it fades over 200-500 ms.
	*
	* Banking, engine level, recoil and the flare are presentation only: they read
	* the ship's heading, motion and shots but never change them, so steering stays
	* instant. The per-ship state here is the only memory the effects need between
	* frames.
	*/
	/**
	* A deploying hull's facets start `spread` hull radii out along their centroid
	* directions and converge over `durationMs`; Motion off or the OS reduced-motion
	* request shows the finished hull at once. Running lights ignite as it closes.
	*/
	var HULL_ASSEMBLY = {
		durationMs: 700,
		spread: 2.5
	};
	/** Visual roll toward a turn. */
	var SHIP_BANK = {
		/** Deepest roll: 25 degrees, the art canon's limit. */
		maxRadians: 25 * Math.PI / 180,
		/**
		* Turn rate (radians per second) that reaches three quarters of the deepest roll. The roll
		* climbs fast and levels off (tanh), so a wide cruising turn leans about ten degrees and only
		* a hard one lies right over: a full-rate turn is 540 degrees a second, most turns a tenth of it.
		*/
		leanTurnRate: 95 * Math.PI / 180,
		/** Steering comes in steps (a pointer event, a snapshot): the turn rate is averaged over this. */
		steadyMs: 45,
		/** Time constant of the roll easing toward its target. */
		responseMs: 55,
		/** Slower time constant of the roll easing back to level once the turn lets go. */
		settleMs: 130
	};
	/**
	* Crew identity in light: a thin rim in the crew colour on the lit side of the
	* outline, and a faint pool on the floor. The local hull carries the brightest
	* of both. Neither may outshine the plating: the hull is read by its model.
	*/
	var CREW_LIGHT = {
		local: {
			rim: 2.4,
			underglow: .5
		},
		teammate: {
			rim: 1.9,
			underglow: .4
		},
		worker: {
			rim: 1.5,
			underglow: .3
		}
	};
	/** Radius of the crew-coloured pool of light on the floor under a hull, per hull radius. */
	var UNDERGLOW_PER_RADIUS = 1.05;
	/** What a blow does to the hull itself, and what a failing hull gives off. */
	var HULL_HIT = {
		/** Time constant of the flash over the plating. */
		flashMs: 90,
		/** The lost share of the hull that throws the most sparks and the brightest light. */
		heavy: .3,
		sparks: 22,
		sparkSpeed: 5.5,
		/** The burst's light on the hull and everything near it: reach per hull radius, strength, how long. */
		lightReach: 4,
		light: 1.5,
		/** Below this share of its hull a ship trails smoke and spits sparks, more the worse it is. */
		smokeBelow: .5,
		smokePerSecond: 16
	};
	var HIT_SPARK = [
		1,
		.66,
		.3
	];
	var HULL_SMOKE = [
		.1,
		.1,
		.13
	];
	/** Exhaust ribbons. */
	var ENGINE_TRAIL = {
		/** Sample life at idle-low and at full thrust, seconds. */
		minLife: .22,
		maxLife: .48,
		/** Sample life at full thrust while riding a contour at full bonus speed. */
		boostLife: .5,
		/** Share of the ship's own drift the exhaust keeps, so the plume trails off behind it. */
		carry: .6,
		/** Air drag on a sample, per second: the plume slows and spreads into a tail. */
		drag: 2.6,
		/** Brightness of the ribbon at the bell at full thrust. */
		alpha: 1,
		/** Share of that left while the hull rides a rail: the streamlines own the ride, not the plume. */
		lockedShare: .75,
		/** The heat at the lip of the bell; within `lip` of the core's length it is the pilot's colour. */
		sheath: [
			1,
			.42,
			.1
		],
		lip: .22,
		/** How steeply a sample's light falls over its life: the plume is hot at the bell, a wisp at the tail. */
		fadePower: 1.5,
		/** How much wider than the bell the gas has spread by the end of its life. */
		spread: .95,
		/**
		* Both free ends of a ribbon close to a point over this many hull radii, or this share of a
		* ribbon still shorter than that: a flame just lit is a short tongue, never a cut-off bar.
		*/
		taper: 1.5,
		taperShare: .7,
		/** Billows in the gas along one hull radius of exhaust, and how early in its life it breaks up. */
		billows: 3.4,
		churnFrom: .06,
		churnBy: .5,
		/**
		* The jet leaves along the heading averaged over this, but never further than `steadyLag`
		* radians from the true one: small corrections at the stick leave a straight wake and a real
		* turn still curls it.
		*/
		steadyMs: 320,
		steadyLag: .22,
		/**
		* Gas spreads into its neighbours as it ages, so the sway a weaving hull lays into its wake dies
		* out down the tail: by `diffuseBy` of its life each knot is the mean of the knots this many
		* either side of it. The root never leaves the bell.
		*/
		diffuse: 12,
		diffuseBy: .4,
		/**
		* The white-hot core cools to the crew colour over this share of a sample's life, or this many
		* hull radii from the bell, whichever comes first: a fast ship's flame never outgrows its hull.
		*/
		coolShare: .42,
		flameReach: 1.9,
		/** Standing shock diamonds in the hot core: how many fit in it, and how deep they cut. */
		shocks: 3,
		shockDepth: .55,
		/** How far the flame pinches in and dims between two diamonds. */
		shockPinch: .24,
		/**
		* The crew colour loses this much of the grey in it and is deepened by this power, so light
		* piled on light stays the pilot's hue: a wingman's exhaust alone tells the crews apart.
		*/
		tintGrey: .72,
		tintPower: 1.5,
		/** Each new sample's width varies by up to this share, smoothed, so the plume flickers and churns. */
		flicker: .36,
		/**
		* How fast (radians per second along the tail) and how far the last of the tail wavers, per half
		* width: a breath of turbulence. A ship flying straight leaves a straight jet; only turns curl it.
		*/
		wobbleRate: 17,
		wobble: .15,
		/** Passes that round off the path between samples, so a snapped heading bends the tail, never kinks it. */
		smoothing: 44,
		/**
		* The ribbon is no wider than this share of the radius it bends at, measured over `bendReach`
		* knots each way (but never thinner than `bendFloor` of itself), so a whipped-round tail draws
		* in through the bend instead of folding over itself.
		*/
		bendShare: .9,
		bendFloor: .55,
		bendReach: 3,
		/** A hard turn shortens the tail by up to this share, so a pivot leaves a thin hook, not a ring. */
		turnShorten: .45,
		/** Embers thrown out of each bell per second at full thrust, and how many times that in a full bank. */
		embersPerSecond: 14,
		emberTurnBoost: 1.6,
		/** Engine level a spool-up must cross to throw an ignition puff from the bells. */
		ignitePuffAt: .35,
		/** That relight also kicks the flame: how much wider and longer it burns at first, and how fast it settles. */
		kick: .7,
		kickMs: 150,
		/** Radius of the glow round each bell at full thrust, per hull radius. */
		haloPerRadius: .3,
		/** How far the light the fire throws on the plating and the floor jumps about, up and down. */
		lightFlicker: .4,
		/**
		* The fire's own pool on the floor behind the bells: its place, reach per hull radius, strength
		* at full thrust, and how far the pilot's colour in it is warmed toward the bell's heat.
		*/
		floorBehind: 1.45,
		floorReach: 2.7,
		floorLight: .7,
		floorWarmth: .3,
		/** Engine level easing: spooling up is quick, winding down lingers. */
		riseMs: 70,
		fallMs: 120,
		/** Samples kept per nozzle. */
		maxSamples: 128,
		/**
		* Samples laid per second of frame time, and per radian the heading turned, at least:
		* a slow frame or a hard turn is filled in between the two drawn poses, so the
		* ribbon bends smoothly at any frame rate instead of kinking at each frame.
		*/
		samplesPerSecond: 100,
		samplesPerRadian: 16,
		maxSamplesPerFrame: 16,
		/** Knots closer than this many world units to the previous one are merged. */
		minKnotSpacing: .6
	};
	/**
	* What each kit weighs in light. The Scout spits quick, narrow jets and light bolts; the Hauler
	* pushes broad, slow fire that hangs longer, and its shot rocks it and takes longer to die.
	*/
	var KIT_WEIGHT = {
		scout: {
			bore: [
				.165,
				.12,
				.12
			],
			exhaust: 4.3,
			life: .92,
			recoil: .24,
			recoilMs: 65,
			focus: 1.16,
			flash: .72,
			tongue: .13
		},
		hauler: {
			bore: [.205, .205],
			exhaust: 2.5,
			life: 1.12,
			recoil: .2,
			recoilMs: 115,
			focus: 1.12,
			flash: .62,
			tongue: .12
		}
	};
	/** Height of the bells above the floor, in outline units, so a banked hull's plume stays on them. */
	var BELL_HEIGHT = .12;
	/**
	* Firing. Every barrel's fire runs in to one point just ahead of the nose, where the shot is
	* born: the flash blooms there and the bolt leaves from it, so barrels, flash and bolt are one
	* line. Hero hulls draw over every effect, so the fire shows in the open air ahead of the hull.
	*/
	var MUZZLE = {
		flareLife: .09,
		tongueHeat: .85,
		/** The blade of fire thrown on ahead of the flash, and the two across it, per hull radius. */
		blade: 1.9,
		cross: .85,
		bladeWidth: .2,
		/** Time constant of the nose light and rim boost after a shot. */
		lightMs: 80,
		/** A shot further than this many hull radii from its ship is not a fresh one. */
		freshRadii: 3,
		/** The flash on the floor under the nose: its reach per hull radius and its strength. */
		floorReach: 3.8,
		floorLight: .85
	};
	var MUZZLE_FLASH = [
		1,
		.95,
		.82
	];
	/** The burning powder round the white heart of a flash: the same amber as the bells' heat. */
	var MUZZLE_FIRE = [
		1,
		.5,
		.14
	];
	/** What a flash throws on the floor. */
	var MUZZLE_GLOW = [
		1,
		.7,
		.4
	];
	/** The engine light of a hull riding a contour at full bonus speed: the contour-speed violet. */
	var CONTOUR_BOOST_LIGHT = hexToRgb("#B37BFF");
	var CHANNELS = [
		0,
		1,
		2
	];
	/** Share of the contour-speed violet an engine at full bonus speed takes on. */
	var BOOST_TINT_MAX = .2;
	/** A heading jump larger than this in one frame is a respawn or correction, not a turn. */
	var MAX_TURN_STEP = 1;
	/** Speed (world units per frame) that counts as full cruise for a teammate's engines. */
	var CRUISE_SPEED = SHIP.MAX_VELOCITY * .45;
	/** Engine level below which no exhaust leaves the bell. */
	var IDLE_LEVEL = .03;
	/** Floats per exhaust sample: x0, y0, vx, vy, t0, life, half width, alpha, starts-a-ribbon, billow place. */
	var SAMPLE = 10;
	/**
	* How much of `velocity * span` a Hermite tangent may take: all of it, unless that would reach
	* past 1.5 chords (a correction or a snap moved the drawn hull off its own velocity), where it
	* is cut back so the curve cannot loop.
	*/
	function tangentScale(vx, vy, span, chord) {
		const reach = Math.hypot(vx, vy) * span;
		return reach > 1.5 * chord && reach > 0 ? 1.5 * chord * span / reach : span;
	}
	/** A full hold's crates pulse (period `CARGO_LAMP.periodMs`); a part-full hold's glow steadily. */
	var CARGO_LAMP = {
		periodMs: 1600,
		depth: .45
	};
	function cargoLamp(fill, nowMs) {
		if (fill < 1) return 1;
		const wave = .5 + .5 * Math.sin(2 * Math.PI * nowMs / CARGO_LAMP.periodMs);
		return 1 - CARGO_LAMP.depth + 2 * CARGO_LAMP.depth * wave;
	}
	function easeToward(current, target, dtMs, tauMs) {
		return current + (target - current) * (1 - Math.exp(-dtMs / tauMs));
	}
	function wrapAngle(angle) {
		return Math.atan2(Math.sin(angle), Math.cos(angle));
	}
	function createTrail() {
		return {
			samples: new Float64Array(ENGINE_TRAIL.maxSamples * SAMPLE),
			head: 0,
			count: 0,
			lastX: NaN,
			lastY: NaN,
			idle: true,
			flicker: 1,
			billow: 0
		};
	}
	/**
	* Width of a sample along its life: a flame as wide as the bell that necks down over the hot
	* core, then gas that spreads as it cools. The ribbon's ends are closed by `endTaper`.
	*/
	function plumeShape(progress, cooled) {
		const flame = Math.max(0, 1 - cooled);
		const tongue = Math.min(1, .5 + .5 * Math.sqrt(cooled / .16));
		const pinch = 1 - ENGINE_TRAIL.shockPinch * shockAt(cooled) * flame;
		return (.6 + .7 * flame ** 1.3 + ENGINE_TRAIL.spread * progress ** 1.2) * tongue * pinch;
	}
	/** 0..1 how far a ribbon has opened `reach` world units from one of its free ends. */
	function endTaper(reach, length, hullRadius) {
		const over = Math.min(ENGINE_TRAIL.taper * hullRadius, ENGINE_TRAIL.taperShare * length);
		const t = over > 0 ? Math.min(1, reach / over) : 1;
		return t * (2 - t);
	}
	/** 0..1 how deep between two shock diamonds the flame is, `cooled` of the way down its core. */
	function shockAt(cooled) {
		return .5 - .5 * Math.cos(cooled * ENGINE_TRAIL.shocks * 2 * Math.PI);
	}
	/** Heat of the core along its life: white at the bell, with standing shock diamonds as it cools. */
	function plumeHeat(cooled) {
		if (cooled >= 1) return 0;
		return (1 - cooled) ** 1.35 * (1 - ENGINE_TRAIL.shockDepth * shockAt(cooled));
	}
	/** Per-ship presentation memory and the emitters for hulls, engines and trails. */
	var ShipScene = class {
		poses = /* @__PURE__ */ new Map();
		seed = 0x9e3779b9;
		corner = [
			0,
			0,
			0,
			0
		];
		flame = [
			0,
			0,
			0
		];
		tint = [
			0,
			0,
			0
		];
		glow = [
			0,
			0,
			0
		];
		knotX = new Float64Array(ENGINE_TRAIL.maxSamples);
		knotY = new Float64Array(ENGINE_TRAIL.maxSamples);
		knotSample = new Int32Array(ENGINE_TRAIL.maxSamples);
		knotProgress = new Float64Array(ENGINE_TRAIL.maxSamples);
		knotCooled = new Float64Array(ENGINE_TRAIL.maxSamples);
		knotReach = new Float64Array(ENGINE_TRAIL.maxSamples);
		knotSums = new Float64Array(ENGINE_TRAIL.maxSamples + 1);
		knotA = ribbonKnot();
		knotB = ribbonKnot();
		pool = {
			color: [
				0,
				0,
				0
			],
			halfWidth: 0,
			glow: 0,
			alpha: 0,
			occlusion: 0
		};
		/** Start a frame: hulls not emitted again before `endFrame` forget their pose. */
		beginFrame() {
			beginShipFits();
			for (const pose of this.poses.values()) pose.seen = false;
		}
		endFrame() {
			for (const [id, pose] of this.poses) if (!pose.seen) this.poses.delete(id);
		}
		reset() {
			this.poses.clear();
		}
		/**
		* Emit one live hull: its banked model, underglow, engine glow, exhaust and
		* muzzle flare. `still` is asked only while the hull is deploying (it reads the
		* motion preferences).
		*/
		emitHull(frame, input, dtMs, nowMs, still) {
			const { ship, crew, color } = input;
			const isLocal = crew === "local";
			const pose = this.pose(input.id, ship);
			const dt = Math.max(0, Math.min(dtMs, 100));
			const step = wrapAngle(ship.angle - pose.angle);
			pose.angle = ship.angle;
			const turnRate = dt > 0 && Math.abs(step) < MAX_TURN_STEP ? step / (dt / 1e3) : 0;
			pose.turnRate = easeToward(pose.turnRate, turnRate, dt, SHIP_BANK.steadyMs);
			const bankGoal = Math.tanh(pose.turnRate / SHIP_BANK.leanTurnRate) * SHIP_BANK.maxRadians;
			const settling = Math.abs(bankGoal) < Math.abs(pose.bank) && bankGoal * pose.bank >= 0;
			pose.bank = easeToward(pose.bank, bankGoal, dt, settling ? SHIP_BANK.settleMs : SHIP_BANK.responseMs);
			const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
			const engineGoal = isLocal ? ship.thrusting ? 1 : 0 : Math.max(0, Math.min(1, (speed - SHIP.MAX_VELOCITY * .08) / CRUISE_SPEED));
			pose.engine = easeToward(pose.engine, engineGoal, dt, engineGoal > pose.engine ? ENGINE_TRAIL.riseMs : ENGINE_TRAIL.fallMs);
			const look = CREW_LOOK[crew];
			const light = CREW_LIGHT[crew];
			const utility = ship.kitId === "hauler" ? haulerUtilityOf(ship) : null;
			const mesh = shipMesh(ship.kitId, utility, ship.loadout);
			const lost = ship.maxHealth > 0 ? 1 - Math.max(0, ship.health) / ship.maxHealth : 0;
			this.takeHit(frame, pose, ship, dt);
			const flash = Math.max(ship.impactFlashFrames > 0 ? ship.impactFlashFrames / SHIP.IMPACT_FLASH_FRAMES : 0, pose.hurt);
			const assembly = (nowMs - ship.hullAssemblyStartedAt) / HULL_ASSEMBLY.durationMs;
			let spread = 0;
			let ignition = 1;
			if (assembly < 1) {
				if (still()) pose.assembled = true;
				else {
					const remaining = 1 - Math.max(0, assembly);
					spread = HULL_ASSEMBLY.spread * remaining ** 3;
					ignition = Math.max(0, Math.min(1, (assembly - .55) / .45));
					pose.assembled = false;
				}
			} else if (!pose.assembled) {
				pose.assembled = true;
				if (Number.isFinite(ship.hullAssemblyStartedAt) && assembly < 2) this.assemblyFlare(frame, ship, color);
			}
			const forwardX = Math.cos(ship.angle);
			const forwardY = -Math.sin(ship.angle);
			const weight = KIT_WEIGHT[ship.kitId];
			const fired = this.noteShots(pose, ship);
			pose.recoil = fired ? 1 : pose.recoil * Math.exp(-dt / weight.recoilMs);
			pose.muzzle = fired ? 1 : pose.muzzle * Math.exp(-dt / MUZZLE.lightMs);
			const nudge = pose.recoil * weight.recoil * ship.r;
			const drawX = ship.position.x - forwardX * nudge;
			const drawY = ship.position.y - forwardY * nudge;
			const pool = this.pool;
			pool.color[0] = color[0];
			pool.color[1] = color[1];
			pool.color[2] = color[2];
			pool.glow = ship.r * UNDERGLOW_PER_RADIUS;
			pool.alpha = light.underglow * (.75 + .25 * pose.engine) * ignition;
			if (pool.alpha > 0) pushLine(frame, "floor", drawX, drawY, drawX, drawY, pool);
			pose.blaze += (this.random() - pose.blaze) * (1 - Math.exp(-dt / 28));
			const blaze = 1 + ENGINE_TRAIL.lightFlicker * (pose.blaze - .5);
			const fire = pose.engine * ignition;
			if (fire > IDLE_LEVEL) {
				const behind = ENGINE_TRAIL.floorBehind * ship.r;
				const glow = this.glow;
				for (const c of CHANNELS) glow[c] = color[c] + (ENGINE_TRAIL.sheath[c] - color[c]) * ENGINE_TRAIL.floorWarmth;
				pushFloorLight(frame, drawX - forwardX * behind, drawY - forwardY * behind, {
					color: glow,
					reach: ENGINE_TRAIL.floorReach * ship.r,
					intensity: ENGINE_TRAIL.floorLight * fire * blaze
				});
			}
			if (pose.muzzle > .05 && ignition > 0) pushFloorLight(frame, drawX + forwardX * ship.r, drawY + forwardY * ship.r, {
				color: MUZZLE_GLOW,
				reach: MUZZLE.floorReach * ship.r,
				intensity: MUZZLE.floorLight * pose.muzzle * pose.muzzle
			});
			pushMesh(frame, mesh, drawX, drawY, ship.r, -ship.angle, {
				identity: color,
				gloss: look.gloss,
				albedo: look.albedo,
				flash,
				glow: (.3 + .7 * pose.engine) * ignition,
				bank: pose.bank,
				lift: .5,
				depthBias: isLocal ? 30 : 0,
				spread,
				rim: light.rim * Math.max(.25, ignition),
				hero: true,
				mark: input.mark,
				engine: (.06 + .94 * pose.engine) * ignition * blaze,
				muzzle: pose.muzzle * ignition,
				damage: lost,
				cargo: input.cargo ?? 0,
				cargoLamp: cargoLamp(input.cargo ?? 0, nowMs) * ignition
			});
			const scale = ship.r / bankedReach(mesh, pose.bank);
			if (ignition > 0) {
				this.muzzleTongues(frame, ship, mesh, pose, drawX, drawY, scale, color);
				if (fired) this.muzzleFlare(frame, ship, mesh, pose.bank, drawX, drawY, scale, color);
			}
			this.exhaust(frame, ship, pose, mesh, color, dt, ignition, drawX, drawY, scale);
		}
		pose(id, ship) {
			let pose = this.poses.get(id);
			if (!pose || pose.kitId !== ship.kitId) {
				const shots = /* @__PURE__ */ new WeakSet();
				for (const laser of ship.lasers) shots.add(laser);
				pose = {
					kitId: ship.kitId,
					angle: ship.angle,
					turnRate: 0,
					jetLag: 0,
					blaze: .5,
					bank: 0,
					lastX: NaN,
					lastY: NaN,
					lastAngle: ship.angle,
					lastBank: 0,
					lastTime: NaN,
					lastVx: 0,
					lastVy: 0,
					engine: 0,
					lastLevel: 0,
					kick: 0,
					health: ship.health,
					hurt: 0,
					recoil: 0,
					muzzle: 0,
					trails: KIT_WEIGHT[ship.kitId].bore.map(createTrail),
					shots,
					seen: true,
					assembled: false
				};
				this.poses.set(id, pose);
			}
			pose.seen = true;
			return pose;
		}
		/** A blow shows on the hull: sparks and light thrown off it; a failing hull trails smoke. */
		takeHit(frame, pose, ship, dtMs) {
			const blow = ship.maxHealth > 0 ? (pose.health - ship.health) / ship.maxHealth : 0;
			pose.health = ship.health;
			pose.hurt *= Math.exp(-dtMs / HULL_HIT.flashMs);
			const { x, y } = ship.position;
			const carryX = ship.velocity.x * GAME.FPS;
			const carryY = ship.velocity.y * GAME.FPS;
			if (blow > 0) {
				const force = Math.min(1, blow / HULL_HIT.heavy);
				pose.hurt = Math.max(pose.hurt, .55 + .45 * force);
				const sparks = Math.round(HULL_HIT.sparks * (.35 + .65 * force));
				for (let i = 0; i < sparks; i++) {
					const out = this.random() * Math.PI * 2;
					const speed = ship.r * HULL_HIT.sparkSpeed * (.4 + this.random());
					const from = ship.r * .55;
					frame.particles.spawn({
						x: x + Math.cos(out) * from,
						y: y + Math.sin(out) * from,
						vx: carryX * .5 + Math.cos(out) * speed,
						vy: carryY * .5 + Math.sin(out) * speed,
						t0: frame.time,
						life: .18 + .3 * this.random(),
						size0: 2.1,
						size1: .4,
						r: HIT_SPARK[0],
						g: HIT_SPARK[1],
						b: HIT_SPARK[2],
						a: 1,
						kind: PARTICLE_KIND.spark,
						drag: 3.5,
						seed: this.random()
					});
				}
			}
			pushBurstLight(frame, x, y, ship.r * HULL_HIT.lightReach, HULL_HIT.light * pose.hurt * pose.hurt, HIT_SPARK);
			const left = ship.maxHealth > 0 ? ship.health / ship.maxHealth : 1;
			const failing = Math.max(0, 1 - left / HULL_HIT.smokeBelow);
			if (failing > 0 && this.random() < HULL_HIT.smokePerSecond * failing * (dtMs / 1e3)) {
				const side = (this.random() - .5) * ship.r;
				frame.particles.spawn({
					x: x + Math.sin(ship.angle) * side,
					y: y + Math.cos(ship.angle) * side,
					vx: carryX * .25,
					vy: carryY * .25,
					t0: frame.time,
					life: .55 + .35 * this.random(),
					size0: ship.r * .16,
					size1: ship.r * .5,
					r: HULL_SMOKE[0],
					g: HULL_SMOKE[1],
					b: HULL_SMOKE[2],
					a: .3 + .3 * failing,
					kind: PARTICLE_KIND.smoke,
					drag: 1.2,
					seed: this.random()
				});
			}
		}
		/** True when the ship has a shot this scene has not seen that is still at its guns. */
		noteShots(pose, ship) {
			let fired = false;
			const reach = ship.r * MUZZLE.freshRadii;
			for (const laser of ship.lasers) {
				if (pose.shots.has(laser)) continue;
				pose.shots.add(laser);
				const away = Math.hypot(laser.position.x - ship.position.x, laser.position.y - ship.position.y);
				fired ||= laser.explodeTime === 0 && away < reach;
			}
			return fired;
		}
		/**
		* Place a point given in the kit outline's units on the drawn, banked hull, at
		* `height` outline units above the floor, exactly as the mesh's own vertices are
		* placed. Leaves the world position in `corner`.
		*/
		placeOnHull(mesh, angle, bank, x, y, scale, f, p, height) {
			const corner = this.corner;
			const unit = mesh.sourceScale;
			corner[0] = f * unit;
			corner[1] = p * unit;
			corner[2] = height * unit;
			bankVertex(corner, Math.cos(bank), Math.sin(bank), Math.cos(-angle), Math.sin(-angle));
			corner[0] = x + corner[0] * scale;
			corner[1] = y + corner[1] * scale;
		}
		/** Where a shot is born: ahead of the nose, in line with the hull. Leaves it in `corner`. */
		placeFocus(ship, mesh, bank, x, y, scale) {
			const { focus } = KIT_WEIGHT[ship.kitId];
			this.placeOnHull(mesh, ship.angle, bank, x, y, scale, focus, 0, BELL_HEIGHT);
		}
		/**
		* The fire of a shot while it lasts: a tongue off every barrel in to the point the bolt left
		* from, and a blade thrown on ahead of it with two short ones across.
		*/
		muzzleTongues(frame, ship, mesh, pose, x, y, scale, color) {
			const level = pose.muzzle * pose.muzzle;
			if (level < .03) return;
			const weight = KIT_WEIGHT[ship.kitId];
			const forwardX = Math.cos(ship.angle);
			const forwardY = -Math.sin(ship.angle);
			const alpha = Math.min(1, .25 + level);
			const heat = MUZZLE.tongueHeat;
			const gun = shipGun(ship.kitId, ship.loadout);
			this.placeFocus(ship, mesh, pose.bank, x, y, scale);
			const [fx, fy] = this.corner;
			for (const p of [gun.p, -gun.p]) {
				this.placeOnHull(mesh, ship.angle, pose.bank, x, y, scale, gun.f, p, BELL_HEIGHT);
				const dx = fx - this.corner[0];
				const dy = fy - this.corner[1];
				const length = Math.hypot(dx, dy) || 1;
				const width = weight.tongue * ship.r * (.4 + .6 * level);
				pushLance(frame, fx, fy, dx / length, dy / length, length, width, heat, alpha, color);
			}
			const blade = MUZZLE.blade * weight.flash * ship.r * (.3 + .7 * level);
			const across = MUZZLE.cross * weight.flash * ship.r * level;
			const width = MUZZLE.bladeWidth * weight.flash * ship.r * (.4 + .6 * level);
			pushLance(frame, fx, fy, -forwardX, -forwardY, blade, width * 1.4, heat, alpha, color);
			for (const side of [1, -1]) {
				const dx = (forwardX * .35 - forwardY * side) / 1.06;
				const dy = (forwardY * .35 + forwardX * side) / 1.06;
				pushLance(frame, fx, fy, -dx, -dy, across, width * .7, heat, alpha, color);
			}
		}
		/** The instant of a shot: one flash where the barrels meet, and sparks spat on ahead and aside. */
		muzzleFlare(frame, ship, mesh, bank, x, y, scale, color) {
			const forwardX = Math.cos(ship.angle);
			const forwardY = -Math.sin(ship.angle);
			const carryX = ship.velocity.x * GAME.FPS;
			const carryY = ship.velocity.y * GAME.FPS;
			const size = ship.r * KIT_WEIGHT[ship.kitId].flash;
			this.placeFocus(ship, mesh, bank, x, y, scale);
			const fx = this.corner[0];
			const fy = this.corner[1];
			for (const [tone, share, life, alpha] of [
				[
					color,
					1.45,
					MUZZLE.flareLife * 1.5,
					.4
				],
				[
					MUZZLE_FIRE,
					.85,
					MUZZLE.flareLife * 1.2,
					.75
				],
				[
					MUZZLE_FLASH,
					.3,
					MUZZLE.flareLife,
					1
				]
			]) frame.particles.spawn({
				x: fx,
				y: fy,
				vx: carryX,
				vy: carryY,
				t0: frame.time,
				life,
				size0: size * share,
				size1: size * share * .5,
				r: tone[0],
				g: tone[1],
				b: tone[2],
				a: alpha,
				kind: PARTICLE_KIND.flash,
				drag: 0,
				seed: this.random()
			});
			for (let i = 0; i < 7; i++) {
				const turn = (this.random() - .5) * 1.5;
				const speed = ship.r * (6 + this.random() * 7);
				const cos = Math.cos(turn);
				const sin = Math.sin(turn);
				frame.particles.spawn({
					x: fx,
					y: fy,
					vx: carryX + (forwardX * cos - forwardY * sin) * speed,
					vy: carryY + (forwardX * sin + forwardY * cos) * speed,
					t0: frame.time,
					life: .1 + this.random() * .12,
					size0: 1.9,
					size1: .5,
					r: MUZZLE_FLASH[0],
					g: MUZZLE_FLASH[1],
					b: MUZZLE_FLASH[2],
					a: 1,
					kind: PARTICLE_KIND.spark,
					drag: 5,
					seed: this.random()
				});
			}
		}
		/**
		* Every nozzle's bell glow and exhaust ribbon. A new sample leaves the drawn
		* bell each frame while the engine runs; the ribbon then joins the live
		* samples, so it stays on the bell, curls where the hull turned and thins out.
		*/
		exhaust(frame, ship, pose, mesh, identity, dtMs, ignition, x, y, scale) {
			const bells = shipBells(ship.kitId, ship.loadout);
			const weight = KIT_WEIGHT[ship.kitId];
			const level = pose.engine * ignition;
			const dt = dtMs / 1e3;
			const boost = contourSpeedStrength(ship) * level;
			const turning = Math.min(1, Math.abs(pose.bank) / SHIP_BANK.maxRadians);
			const plume = enginePlume(ship.loadout.engine);
			const life = (ENGINE_TRAIL.minLife + (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level + (ENGINE_TRAIL.boostLife - ENGINE_TRAIL.maxLife) * boost) * plume.life * weight.life * (1 - ENGINE_TRAIL.turnShorten * turning * turning);
			const ignite = level >= ENGINE_TRAIL.ignitePuffAt && pose.lastLevel < ENGINE_TRAIL.ignitePuffAt;
			pose.lastLevel = level;
			pose.kick = ignite ? 1 : pose.kick * Math.exp(-dtMs / ENGINE_TRAIL.kickMs);
			const kick = 1 + ENGINE_TRAIL.kick * pose.kick;
			const flame = this.flame;
			for (const c of CHANNELS) {
				const hue = identity[c] + (CONTOUR_BOOST_LIGHT[c] - identity[c]) * boost * BOOST_TINT_MAX;
				flame[c] = hue + (plume.flame[c] - hue) * plume.heat * level;
			}
			const tint = this.tint;
			for (const c of CHANNELS) tint[c] = flame[c];
			const grey = ENGINE_TRAIL.tintGrey * Math.min(...tint);
			const full = Math.max(...tint) - grey;
			for (const c of CHANNELS) tint[c] = ((tint[c] - grey) / full) ** ENGINE_TRAIL.tintPower;
			const exhaust = weight.exhaust * ship.r * (.35 + .65 * level) * plume.speed * kick;
			const running = level >= IDLE_LEVEL && dt > 0 && ignition > 0;
			const resumed = Number.isFinite(pose.lastX) && Number.isFinite(pose.lastTime);
			const fromX = resumed ? pose.lastX : x;
			const fromY = resumed ? pose.lastY : y;
			const turn = resumed ? wrapAngle(ship.angle - pose.lastAngle) : 0;
			const fromAngle = ship.angle - turn;
			const fromBank = resumed ? pose.lastBank : pose.bank;
			const span = resumed ? Math.max(0, frame.time - pose.lastTime) : 0;
			const velocityX = ship.velocity.x * GAME.FPS;
			const velocityY = ship.velocity.y * GAME.FPS;
			const chord = Math.hypot(x - fromX, y - fromY);
			const carry = ENGINE_TRAIL.carry;
			const fromCarryX = (resumed ? pose.lastVx : velocityX) * carry;
			const fromCarryY = (resumed ? pose.lastVy : velocityY) * carry;
			const fromLag = pose.jetLag;
			pose.jetLag = Math.max(-ENGINE_TRAIL.steadyLag, Math.min(ENGINE_TRAIL.steadyLag, (pose.jetLag + turn) * Math.exp(-dtMs / ENGINE_TRAIL.steadyMs)));
			const t0 = tangentScale(pose.lastVx, pose.lastVy, span, chord);
			const t1 = tangentScale(velocityX, velocityY, span, chord);
			const fromTx = pose.lastVx * t0;
			const fromTy = pose.lastVy * t0;
			const toTx = velocityX * t1;
			const toTy = velocityY * t1;
			const steps = running ? Math.max(1, Math.min(ENGINE_TRAIL.maxSamplesPerFrame, Math.max(Math.ceil(dt * ENGINE_TRAIL.samplesPerSecond), Math.ceil(Math.abs(turn) * ENGINE_TRAIL.samplesPerRadian)))) : 0;
			pose.lastX = x;
			pose.lastY = y;
			pose.lastAngle = ship.angle;
			pose.lastBank = pose.bank;
			pose.lastTime = frame.time;
			pose.lastVx = velocityX;
			pose.lastVy = velocityY;
			for (const [n, nozzle] of bells.entries()) {
				const trail = pose.trails[n];
				this.placeOnHull(mesh, ship.angle, pose.bank, x, y, scale, nozzle.f, nozzle.p, BELL_HEIGHT);
				const bellX = this.corner[0];
				const bellY = this.corner[1];
				const jumped = Number.isFinite(trail.lastX) && Math.hypot(bellX - trail.lastX, bellY - trail.lastY) > ship.r * 4;
				trail.lastX = bellX;
				trail.lastY = bellY;
				if (ignition > 0) {
					const halo = ship.r * ENGINE_TRAIL.haloPerRadius * (.45 + .55 * level) * plume.halo * kick;
					frame.particles.spawn({
						x: bellX,
						y: bellY,
						vx: 0,
						vy: 0,
						t0: frame.time,
						life: .004,
						size0: halo,
						size1: halo,
						r: flame[0],
						g: flame[1],
						b: flame[2],
						a: (.25 + .35 * level) * ignition,
						kind: PARTICLE_KIND.glow,
						drag: 0,
						seed: this.random()
					});
				}
				if (running) {
					const rate = ENGINE_TRAIL.embersPerSecond * (1 + ENGINE_TRAIL.emberTurnBoost * turning);
					if (this.random() < rate * level * dt) this.ember(frame, ship, bellX, bellY, exhaust);
				}
				if (ignite) this.ignitionPuff(frame, ship, bellX, bellY, flame);
				const halfWidth = weight.bore[n] * ship.r * plume.width * (.4 + .75 * level) * (1 + .25 * boost) * kick;
				const alpha = ENGINE_TRAIL.alpha * (.4 + .6 * level) * (ship.contourLock === null ? 1 : ENGINE_TRAIL.lockedShare);
				const fresh = jumped || trail.idle;
				for (let i = fresh ? Math.max(1, steps) : 1; i <= steps; i++) {
					const u = i / steps;
					const angle = fromAngle + turn * u;
					const u2 = u * u;
					const u3 = u2 * u;
					const startWeight = 2 * u3 - 3 * u2 + 1;
					const endWeight = 3 * u2 - 2 * u3;
					const startTangent = u3 - 2 * u2 + u;
					const endTangent = u3 - u2;
					this.placeOnHull(mesh, angle, fromBank + (pose.bank - fromBank) * u, fromX * startWeight + x * endWeight + fromTx * startTangent + toTx * endTangent, fromY * startWeight + y * endWeight + fromTy * startTangent + toTy * endTangent, scale, nozzle.f, nozzle.p, BELL_HEIGHT);
					trail.flicker += (1 - ENGINE_TRAIL.flicker / 2 + ENGINE_TRAIL.flicker * this.random() - trail.flicker) * .22;
					const jet = angle - (fromLag + (pose.jetLag - fromLag) * u);
					trail.billow += ENGINE_TRAIL.billows * exhaust * (span / steps) / ship.r;
					this.pushSample(trail, this.corner[0], this.corner[1], fromCarryX + (velocityX * carry - fromCarryX) * u - Math.cos(jet) * exhaust, fromCarryY + (velocityY * carry - fromCarryY) * u + Math.sin(jet) * exhaust, frame.time - (1 - u) * span, life, halfWidth * trail.flicker, alpha * (.85 + .15 * trail.flicker), fresh && i === steps, trail.billow);
				}
				trail.idle = !running;
				this.ribbon(frame, trail, tint, ship.r, running);
			}
		}
		pushSample(trail, x, y, vx, vy, t0, life, halfWidth, alpha, starts, billow) {
			const o = trail.head * SAMPLE;
			const s = trail.samples;
			s[o] = x;
			s[o + 1] = y;
			s[o + 2] = vx;
			s[o + 3] = vy;
			s[o + 4] = t0;
			s[o + 5] = life;
			s[o + 6] = halfWidth;
			s[o + 7] = alpha;
			s[o + 8] = starts ? 1 : 0;
			s[o + 9] = billow;
			trail.head = (trail.head + 1) % ENGINE_TRAIL.maxSamples;
			trail.count = Math.min(trail.count + 1, ENGINE_TRAIL.maxSamples);
		}
		/** Join one nozzle's live samples, newest first, into ribbon segments; `lit` while its bell feeds them. */
		ribbon(frame, trail, tint, hullRadius, lit) {
			const s = trail.samples;
			const cap = ENGINE_TRAIL.maxSamples;
			const time = frame.time;
			let knots = 0;
			let live = 0;
			for (let i = 0; i < trail.count; i++) {
				const o = (trail.head - 1 - i + cap) % cap * SAMPLE;
				const age = Math.max(0, time - s[o + 4]);
				const life = s[o + 5];
				if (age >= life) break;
				live += 1;
				let px = particlePositionAt(s[o], s[o + 2], ENGINE_TRAIL.drag, age);
				let py = particlePositionAt(s[o + 1], s[o + 3], ENGINE_TRAIL.drag, age);
				const vx = s[o + 2];
				const vy = s[o + 3];
				const speed = Math.hypot(vx, vy);
				const progress = age / life;
				const reach = knots > 0 ? Math.hypot(px - this.knotX[0], py - this.knotY[0]) : 0;
				if (speed > .001) {
					const weave = ENGINE_TRAIL.wobble * Math.sin(s[o + 4] * ENGINE_TRAIL.wobbleRate) * s[o + 6] * progress * progress;
					px += -vy / speed * weave;
					py += vx / speed * weave;
				}
				const previous = knots - 1;
				if (!(previous >= 0 && Math.hypot(px - this.knotX[previous], py - this.knotY[previous]) < ENGINE_TRAIL.minKnotSpacing)) {
					this.knotX[knots] = px;
					this.knotY[knots] = py;
					this.knotSample[knots] = o;
					this.knotProgress[knots] = progress;
					this.knotCooled[knots] = Math.max(progress / ENGINE_TRAIL.coolShare, reach / (ENGINE_TRAIL.flameReach * hullRadius));
					knots += 1;
				}
				if (s[o + 8] > 0) break;
			}
			trail.count = live;
			this.smoothKnots(knots);
			this.knotReach[0] = 0;
			for (let k = 1; k < knots; k++) this.knotReach[k] = this.knotReach[k - 1] + Math.hypot(this.knotX[k] - this.knotX[k - 1], this.knotY[k] - this.knotY[k - 1]);
			for (let k = 0; k + 1 < knots; k++) {
				this.knot(this.knotA, s, k, knots, tint, hullRadius, lit);
				this.knot(this.knotB, s, k + 1, knots, tint, hullRadius, lit);
				pushRibbonSegment(frame, this.knotA, this.knotB);
			}
		}
		/** Round the path off and let its sway diffuse with age, holding both ends: the first stays on the bell. */
		smoothKnots(knots) {
			const sums = this.knotSums;
			for (const axis of [this.knotX, this.knotY]) {
				for (let pass = 0; pass < ENGINE_TRAIL.smoothing; pass++) {
					let before = axis[0];
					for (let k = 1; k + 1 < knots; k++) {
						const here = axis[k];
						axis[k] = (before + 2 * here + axis[k + 1]) / 4;
						before = here;
					}
				}
				for (let pass = 0; pass < 2; pass++) {
					sums[0] = 0;
					for (let k = 0; k < knots; k++) sums[k + 1] = sums[k] + axis[k];
					for (let k = 1; k + 1 < knots; k++) {
						const age = Math.min(1, this.knotProgress[k] / ENGINE_TRAIL.diffuseBy);
						const wide = Math.min(ENGINE_TRAIL.diffuse * age, k, knots - 1 - k);
						const whole = Math.floor(wide);
						const part = wide - whole;
						const inner = sums[k + whole + 1] - sums[k - whole];
						const outer = part > 0 ? (sums[k + whole + 2] - sums[k + whole + 1] + sums[k - whole] - sums[k - whole - 1]) * part : 0;
						axis[k] = (inner + outer) / (2 * wide + 1);
					}
				}
			}
		}
		/** Radius of the circle through knot `k` and the path a few knots either side of it. */
		bendRadius(k, knots) {
			const reach = Math.min(ENGINE_TRAIL.bendReach, k, knots - 1 - k);
			if (reach < 1) return 1e400;
			const x = this.knotX[k];
			const y = this.knotY[k];
			const ax = this.knotX[k - reach] - x;
			const ay = this.knotY[k - reach] - y;
			const bx = this.knotX[k + reach] - x;
			const by = this.knotY[k + reach] - y;
			const area = Math.abs(ax * by - ay * bx);
			if (area < 1e-6) return ax * bx + ay * by > 0 ? 0 : 1e400;
			return Math.hypot(ax, ay) * Math.hypot(bx, by) * Math.hypot(bx - ax, by - ay) / (2 * area);
		}
		/** Fill `out` with knot `k`: its place, the path's left normal there, width, heat and colour. */
		knot(out, samples, k, knots, tint, hullRadius, lit) {
			const o = this.knotSample[k];
			const progress = this.knotProgress[k];
			const cooled = this.knotCooled[k];
			const before = Math.max(0, k - 1);
			const after = Math.min(knots - 1, k + 1);
			const tx = this.knotX[before] - this.knotX[after];
			const ty = this.knotY[before] - this.knotY[after];
			const step = Math.hypot(tx, ty) || 1;
			out.x = this.knotX[k];
			out.y = this.knotY[k];
			out.nx = -ty / step;
			out.ny = tx / step;
			const length = this.knotReach[knots - 1];
			const reach = this.knotReach[k];
			const open = endTaper(length - reach, length, hullRadius) * (lit ? 1 : endTaper(reach, length, hullRadius));
			const width = samples[o + 6] * plumeShape(progress, cooled) * open;
			const bend = ENGINE_TRAIL.bendShare * this.bendRadius(k, knots);
			out.halfWidth = Math.min(width, Math.max(bend, ENGINE_TRAIL.bendFloor * width));
			out.heat = plumeHeat(cooled);
			const heat = Math.max(0, 1 - cooled / ENGINE_TRAIL.lip);
			out.r = tint[0] + (ENGINE_TRAIL.sheath[0] - tint[0]) * heat;
			out.g = tint[1] + (ENGINE_TRAIL.sheath[1] - tint[1]) * heat;
			out.b = tint[2] + (ENGINE_TRAIL.sheath[2] - tint[2]) * heat;
			out.alpha = samples[o + 7] * (1 - progress) ** ENGINE_TRAIL.fadePower * open;
			out.along = samples[o + 9];
			out.churn = Math.max(0, Math.min(1, (progress - ENGINE_TRAIL.churnFrom) / (ENGINE_TRAIL.churnBy - ENGINE_TRAIL.churnFrom)));
		}
		/** One ember spat out with the exhaust, drifting wide of the ribbon as it burns out. */
		ember(frame, ship, x, y, exhaust) {
			const turn = ship.angle + Math.PI + (this.random() - .5) * .7;
			const speed = exhaust * (.7 + .8 * this.random());
			frame.particles.spawn({
				x,
				y,
				vx: ship.velocity.x * GAME.FPS * ENGINE_TRAIL.carry + Math.cos(turn) * speed,
				vy: ship.velocity.y * GAME.FPS * ENGINE_TRAIL.carry - Math.sin(turn) * speed,
				t0: frame.time,
				life: .22 + .26 * this.random(),
				size0: 1.3,
				size1: .3,
				r: 1,
				g: .62,
				b: .24,
				a: .9,
				kind: PARTICLE_KIND.spark,
				drag: 3,
				seed: this.random()
			});
		}
		/** A spool-up throws a small puff of the crew's flame and a few sparks out of the bell. */
		ignitionPuff(frame, ship, x, y, flame) {
			const backX = -Math.cos(ship.angle);
			const backY = Math.sin(ship.angle);
			const carryX = ship.velocity.x * GAME.FPS;
			const carryY = ship.velocity.y * GAME.FPS;
			const size = ship.r * .22;
			frame.particles.spawn({
				x,
				y,
				vx: carryX + backX * ship.r * 2,
				vy: carryY + backY * ship.r * 2,
				t0: frame.time,
				life: .14,
				size0: size,
				size1: size * 1.7,
				r: flame[0],
				g: flame[1],
				b: flame[2],
				a: .6,
				kind: PARTICLE_KIND.glow,
				drag: 5,
				seed: this.random()
			});
			for (let i = 0; i < 4; i++) {
				const turn = (this.random() - .5) * 1.1;
				const speed = ship.r * (5 + this.random() * 4);
				const cos = Math.cos(turn);
				const sin = Math.sin(turn);
				frame.particles.spawn({
					x,
					y,
					vx: carryX + (backX * cos - backY * sin) * speed,
					vy: carryY + (backX * sin + backY * cos) * speed,
					t0: frame.time,
					life: .12 + this.random() * .1,
					size0: 1.6,
					size1: .5,
					r: flame[0],
					g: flame[1],
					b: flame[2],
					a: 1,
					kind: PARTICLE_KIND.spark,
					drag: 5,
					seed: this.random()
				});
			}
		}
		/** The deploy snap: a crew-coloured ring and a white flash as the facets lock together. */
		assemblyFlare(frame, ship, identity) {
			const { x, y } = ship.position;
			frame.particles.spawn({
				x,
				y,
				vx: 0,
				vy: 0,
				t0: frame.time,
				life: .38,
				size0: ship.r * .9,
				size1: ship.r * 2.6,
				r: identity[0],
				g: identity[1],
				b: identity[2],
				a: .9,
				kind: PARTICLE_KIND.ring,
				drag: 0,
				seed: this.random()
			});
			frame.particles.spawn({
				x,
				y,
				vx: 0,
				vy: 0,
				t0: frame.time,
				life: .16,
				size0: ship.r * 1.4,
				size1: ship.r * .6,
				r: 1,
				g: .97,
				b: .9,
				a: .8,
				kind: PARTICLE_KIND.flash,
				drag: 0,
				seed: this.random()
			});
		}
		/** Deterministic xorshift: effect layouts never depend on Math.random. */
		random() {
			let s = this.seed;
			s ^= s << 13;
			s ^= s >>> 17;
			s ^= s << 5;
			this.seed = s >>> 0 || 1;
			return this.seed / 4294967296;
		}
	};
	// \0entry.ts
	var COLORS = {
		teal: "#5EEAD4",
		blue: "#7DD3FC",
		pink: "#F9A8D4",
		lime: "#BEF264",
		bone: "#D2C6B0"
	};
	globalThis.base = (spec, canvas) => {
		const frame = new SceneFrame({
			meshes: 64,
			rocks: 4,
			floorLines: 512,
			lines: 256,
			ribbonSegments: 8192,
			particles: 4096,
			surges: 64
		});
		const scene = new ShipScene();
		const rScout = SHIP.SIZE / 2;
		const ships = spec.ships.map((s, i) => ({
			s,
			id: "p" + i,
			ship: {
				position: {
					x: s.x,
					y: s.y
				},
				velocity: {
					x: 0,
					y: 0
				},
				angle: s.angle * Math.PI / 180,
				thrusting: s.thrust > 0,
				kitId: s.kit,
				loadout: STOCK_LOADOUT,
				r: s.r ?? (s.kit === "scout" ? rScout : 50),
				impactFlashFrames: 0,
				hullAssemblyStartedAt: -1e400,
				lasers: [],
				knockbackVelocityLimit: 0,
				haulerUtility: "harpoon",
				blinkCount: 0,
				contourLock: null,
				health: (s.health ?? 1) * 100,
				maxHealth: 100
			}
		}));
		const dt = 1 / 60;
		const speed = SHIP.MAX_VELOCITY * (spec.speed ?? 1);
		const steps = spec.steps ?? 60;
		for (const o of ships) {
			const w = (o.s.turn ?? 0) * Math.PI / 180;
			o.path = [];
			let x = o.s.x, y = o.s.y, a = o.ship.angle;
			for (let k = steps; k >= 0; k--) {
				o.path[k] = {
					x,
					y,
					a
				};
				const on = o.s.turnFrom === void 0 || k > o.s.turnFrom ? 1 : 0;
				const prog = (o.s.turns ?? []).find((t) => k > t[0] && k <= t[1]);
				const v = o.s.thrust * speed;
				x -= Math.cos(a) * v;
				y += Math.sin(a) * v;
				a -= prog ? prog[2] * Math.PI / 180 * dt : w * dt * on;
			}
		}
		const W = spec.width, H = spec.height, dpr = spec.dpr ?? 1;
		canvas.style.width = W + "px";
		canvas.style.height = H + "px";
		let gl = null;
		if (!spec.twin) {
			gl = GlSceneRenderer.create(canvas, frame.capacity);
			gl.configure({
				width: W * dpr,
				height: H * dpr,
				samples: 4,
				bloomDivisor: 2,
				sceneScale: 1
			});
		} else {
			canvas.width = W * dpr;
			canvas.height = H * dpr;
		}
		let only = "scout";
		const stage = (k) => {
			const time = 100 + k * dt;
			frame.begin({
				centerX: 0,
				centerY: 0,
				zoom: spec.zoom ?? 1,
				width: W,
				height: H
			}, time);
			if (!spec.bare) for (let j = -7; j <= 7; j++) for (let i = -24; i < 24; i++) {
				const X = (t) => t * 34, Y = (t) => j * 62 + 26 * Math.sin(t * .32 + j * .9) + 12 * Math.sin(t * .71 + j * 2);
				pushLine(frame, "floor", X(i), Y(i), X(i + 1), Y(i + 1), {
					color: [
						.25,
						.5,
						.62
					],
					halfWidth: j % 3 ? .5 : .8,
					glow: 3,
					alpha: j % 3 ? .35 : .7,
					occlusion: 0
				});
			}
			scene.beginFrame();
			if (!spec.empty) for (const o of ships) {
				if (only && o.s.kit !== only) continue;
				const at = o.path[k], was = o.path[Math.max(0, k - 1)];
				o.ship.position = {
					x: at.x,
					y: at.y
				};
				o.ship.velocity = {
					x: at.x - was.x,
					y: at.y - was.y
				};
				o.ship.angle = at.a;
				o.ship.thrusting = o.s.thrust > 0;
				if (o.s.fire !== void 0 && steps - k === o.s.fire) o.ship.lasers.push({
					position: {
						x: at.x + Math.cos(at.a) * o.ship.r,
						y: at.y - Math.sin(at.a) * o.ship.r
					},
					explodeTime: 0
				});
				if (o.s.hit !== void 0 && steps - k === o.s.hit) o.ship.health -= 25;
				const crew = o.s.crew;
				const pool = crew === "local" ? FLOOR_LIGHT.localShip : FLOOR_LIGHT.crewShip;
				if (!spec.bare) pushFloorLight(frame, at.x, at.y, {
					color: CREW_LOOK[crew].identity,
					reach: pool.reach,
					intensity: pool.intensity,
					shadow: o.ship.r * pool.shadow
				});
				scene.emitHull(frame, {
					id: o.id,
					ship: o.ship,
					crew,
					color: hexToRgb(COLORS[o.s.color]),
					cargo: o.s.cargo ?? 0,
					mark: [
						"teal",
						"blue",
						"pink",
						"lime",
						"peri"
					].indexOf(o.s.color)
				}, dt * 1e3, k * dt * 1e3 + 1e6, () => false);
			}
			scene.endFrame();
		};
		const ctx = canvas.getContext("webgl2");
		const px = /* @__PURE__ */ new Uint8Array(4);
		const sync = () => ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
		for (let k = 0; k <= steps; k++) stage(k);
		gl.render(frame, dpr);
		sync();
		const timed = (k) => {
			sync();
			const t = performance.now();
			stage(k);
			gl.render(frame, dpr);
			sync();
			return +(performance.now() - t).toFixed(1);
		};
		const before = [];
		for (let f = 0; f < 12; f++) before.push(timed(steps - 12 + f));
		only = null;
		const arrive = [];
		for (let f = 0; f < 12; f++) arrive.push(timed(steps - 12 + f));
		const refits = () => {
			const rows = [];
			if (!globalThis.REFITS) return rows;
			for (const [n, fit] of globalThis.REFITS.entries()) {
				const usual = [];
				for (let f = 0; f < 8; f++) {
					sync();
					const t = performance.now();
					stage(steps - 12 + f);
					gl.render(frame, dpr);
					sync();
					usual.push(performance.now() - t);
				}
				const o = ships.find((q) => q.ship.kitId === fit.kitId);
				o.ship.loadout = fit.loadout;
				const over = [];
				let cpu = 0;
				for (let f = 0; f < 5; f++) {
					sync();
					const u = performance.now();
					stage(steps - 12 + f);
					gl.render(frame, dpr);
					cpu = Math.max(cpu, performance.now() - u);
					sync();
					over.push(performance.now() - u);
				}
				rows.push({
					kit: fit.kitId,
					plain: usual.map((v) => +v.toFixed(1)),
					usual: +usual.sort((a, b) => a - b)[4].toFixed(1),
					over: over.map((v) => +v.toFixed(1)),
					first: +Math.max(...over).toFixed(1),
					firstCpu: +cpu.toFixed(1),
					bakeMs: fit.ms
				});
			}
			return rows;
		};
		return {
			before,
			arrive,
			refits,
			batch: (frames) => {
				let cpu = 0;
				sync();
				const from = performance.now();
				for (let f = 0; f < frames; f++) {
					const t = performance.now();
					stage(steps - 12 + f % 12);
					gl.render(frame, dpr);
					cpu += performance.now() - t;
					sync();
				}
				return {
					frame: (performance.now() - from) / frames,
					cpu: cpu / frames
				};
			},
			renderer: (() => {
				const e = ctx.getExtension("WEBGL_debug_renderer_info");
				return e ? ctx.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?";
			})()
		};
	};
})();
