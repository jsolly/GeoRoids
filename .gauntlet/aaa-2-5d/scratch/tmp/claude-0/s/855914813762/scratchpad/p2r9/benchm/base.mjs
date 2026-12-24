(function() {
	// ../base/src/rendering/gpuResources.ts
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
	// ../base/shared/terrainConfig.ts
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
	// ../base/shared/heightfield.ts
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
	// ../base/src/constants/index.ts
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
	// ../base/src/rendering/scene/shading.ts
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
		floor: .42,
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
		/**
		* The lining of an engine bell: a low flame in the pilot's own color while the engine idles
		* (`ENGINE_IDLE_GLOW`), glowing amber as thrust soaks it with heat and cooling back after.
		*/
		emberColor: [
			1,
			.42,
			.1
		],
		emberGain: 1.7,
		pilotFlame: .75
	};
	/** A loaded cargo cell: a gold crate (the loot color) that glows faintly, brighter as the full hold pulses. */
	var CARGO_CRATE = {
		base: hexToRgb(PALETTE.LOOT),
		baseGain: .85,
		gloss: 1.2,
		/** Emissive share of the crate color at lamp 1. */
		glow: .32
	};
	/** The `glow` of a hull whose engine idles: running lights and pilot flames on, no heat in the bells. */
	var ENGINE_IDLE_GLOW = .3;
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
    float heat = max(0.0, (glow - ${glslFloat(ENGINE_IDLE_GLOW)}) / ${glslFloat(.7)});
    emissive = identity * ${glslFloat(MATERIAL_LOOK.pilotFlame)} * min(1.0, glow / ${glslFloat(ENGINE_IDLE_GLOW)}) * (1.0 - heat)
      + ${glslVec3(MATERIAL_LOOK.emberColor)} * ${glslFloat(MATERIAL_LOOK.emberGain)} * heat;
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
	// ../base/src/rendering/scene/floorLook.ts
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
		/** Lights one frame carries; when full, a stronger light replaces the weakest. */
		capacity: 16,
		/** Contour ink brightness with no light near it, as a share of its lit look. */
		ambient: .53,
		/** The most light can lift a line, as a share of its lit look. */
		maxGain: 1.4,
		/** How far a fully lit line turns toward the light's color. */
		tint: .6,
		/** Ground glow on the floor, per unit of light intensity, and how much tighter it falls off. */
		groundGlow: .22,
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
			reach: 110,
			reachPerRadius: 3,
			intensity: 1.05,
			shadow: 2.1
		},
		hearth: {
			reach: 220,
			reachPerRadius: 1.6,
			intensity: .95
		},
		/** A streamline wake lights the contours it passes: reach and intensity at full ride. */
		wake: {
			reach: 130,
			intensity: .55
		}
	};
	/**
	* GLSL twin of `floorLightAt`, `inkKeyShade` and `litInk`; `u_lights` holds two
	* vec4 per light. `floorLight` and `litInk` keep a flat face; the `On` forms
	* take the relief normal under the point and the lights to add up, one bit each, so a
	* vertex stage that lists the few near its piece of floor (`FLOOR_LIGHT_NEAR_GLSL`)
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
    tint += b.rgb * f;
    ground += b.rgb * f * t * t * ${glslFloat(FLOOR_LIGHT.groundGlow)};
    if (b.w > 0.0) {
      float s = max(0.0, 1.0 - d2 / (b.w * b.w));
      shade = max(shade, s * s);
    }
  }
}
void floorLight(vec2 world, out float gain, out vec3 tint, out vec3 ground, out float shade) {
  floorLightOn((1u << uint(u_lightCount)) - 1u, world, vec3(0.0, 0.0, 1.0), gain, tint, ground, shade);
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
			reach: 230,
			intensity: 1.5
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
		/** A released lock fades over this long instead of snapping off. */
		releaseSeconds: .24,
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
float railLight(float along, vec4 focus, vec2 reach, vec4 pulse) {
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
	// ../base/shared/world.ts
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
	Object.freeze({
		cx: 0,
		cy: 0,
		radius: WORLD.radius
	});
	// ../base/src/rendering/scene/rockMinerals.ts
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
				.2,
				.82,
				1.06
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
				.27,
				.1,
				.012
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
		flashMs: 90,
		flashHold: .35,
		/** Light the struck face takes at full flash, over its own color. */
		flashGain: .45,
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
		/** A bite's walls glow from the cut inward: hot at the bottom, over this height. */
		biteGlow: 1.1,
		biteDepth: .42,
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
	// ../base/src/rendering/scene/headlights.ts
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
	// ../base/shared/constants/gameplay.ts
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
		* Scout spans about 107 px of a 1440x900 screen (12% of its short side). The Hauler uses its kit size.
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
	// ../base/src/entities/satellite/eoOutlines.ts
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
	function cross(o, a, b) {
		return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	}
	function pointInTriangle(p, a, b, c) {
		const d1 = cross(a, b, p);
		const d2 = cross(b, c, p);
		const d3 = cross(c, a, p);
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
				const turn = cross(a, b, c);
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
	// ../base/shared/shipKits.ts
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
	// ../base/src/entities/ship/hullOutlines.ts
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
	// ../base/src/rendering/scene/shipMounts.ts
	var STOCK = {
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
		return MOVED[kitId][loadout.engine]?.bells ?? STOCK[kitId].bells;
	}
	/** The port muzzle: where its barrel ends. */
	function shipGun(kitId, loadout) {
		return MOVED[kitId][loadout.laser]?.gun ?? STOCK[kitId].gun;
	}
	// ../base/src/rendering/scene/shipModels.ts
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
				metal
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
				metal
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
					metal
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
				metal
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
			halfWidth: .016,
			base: .2,
			height: .02,
			material: metal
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
			material: paint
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
	// ../base/src/rendering/scene/meshes.ts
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
	// ../base/src/rendering/scene/meshPlacement.ts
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
	/** How a particle is drawn. Additive kinds add light; smoke darkens and occludes. */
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
		glow: 5
	};
	/**
	* Position along a damped straight path: v(t) = v0·e^(−k·t), so
	* x(t) = x0 + v0·(1 − e^(−k·t))/k. `PARTICLE_MOTION_GLSL` is the same formula.
	*/
	function particlePositionAt(x0, v0, drag, age) {
		return drag > .001 ? x0 + v0 * (1 - Math.exp(-drag * age)) / drag : x0 + v0 * age;
	}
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
		/** Floor lights (`FLOOR_LIGHT_ROW` floats each): ships, rocks and hearths lighting the ground. */
		floorLights = new Float32Array(FLOOR_LIGHT.capacity * 8);
		floorLightCount = 0;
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
			this.rocks = new Float32Array(capacity.rocks * 20);
			this.floorLines = new Float32Array(capacity.floorLines * 12);
			this.lines = new Float32Array(capacity.lines * 12);
			this.ribbons = new Float32Array(capacity.ribbonSegments * 6 * 10);
			this.surges = new Float32Array(capacity.surges * 8);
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
		d[o + 25] = look.struck ?? 0;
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
			slot = weakestLight(rows, 8, 8, intensity * reach * reach);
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
	/** Index of the weakest light row (reach at +2, intensity at +3) under `weight`, or -1. */
	function weakestLight(rows, count, stride, weight) {
		let weakest = weight;
		let slot = -1;
		for (let i = 0; i < count; i++) {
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
	* Add one floor light at (x, y). Lights out of view are skipped; when the frame
	* is full, the new light replaces the weakest (by intensity × reach²) if it is stronger.
	*/
	function pushFloorLight(frame, x, y, look) {
		if (!(look.reach > 0) || !(look.intensity > 0) || !frame.isVisible(x, y, look.reach)) return;
		const rows = frame.floorLights;
		const weight = look.intensity * look.reach * look.reach;
		let slot = frame.floorLightCount;
		if (slot >= FLOOR_LIGHT.capacity) {
			slot = weakestLight(rows, FLOOR_LIGHT.capacity, 8, weight);
			if (slot < 0) return;
		} else frame.floorLightCount += 1;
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
		billowGain: 1.45,
		/** What is left of it between two billows: thin gas, never a hole. */
		billowFloor: .3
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
	// ../base/src/rendering/scene/floorSurge.ts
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
		bow: 15,
		bowMost: 8,
		/** Light on the ground: a share that falls anywhere, and one that follows how lit the relief is. */
		ground: .07,
		relief: 2.1,
		/** Extra light a crest catches as a swell passes under it. */
		crest: 1.5,
		/** Ground light past `glare` rolls off within `glareRoom` more, so a flash keeps its color. */
		glare: .32,
		glareRoom: .26,
		/** How far the ink turns to the swell's color, and how much brighter it burns. */
		inkTint: .85,
		inkGain: 2.4,
		inkWiden: .55
	};
	({
		/** Speed (world units per second) at which the wake is at full strength. */
		fullSpeed: 250,
		/** The most a wake of any speed carries. */
		most: 1.15,
		/** Arms: where they leave the hull, how fast they open (world units per second), their width. */
		armOffset: .9,
		armSpread: 78,
		armRadius: .75,
		armGrowth: 40,
		armHeight: 13,
		armLight: .5,
		/** Cross waves: one stands in the ground every this many world units flown. */
		crossEvery: 52,
		crossHeight: 6,
		crossLight: .2,
		/** A swell rises over this many seconds. */
		rise: .05
	}).crossEvery;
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
	// ../base/src/rendering/scene/rockForms.ts
	/**
	* The shape of a rock: a height field cut by planes, one family of cuts per
	* mineral, so no two minerals share an outline or a relief. Over rock-local
	* (x, y) (unit radius) the height is the lowest of
	*
	* - the hull: steep side planes, whose foot is the convex part of the outline;
	* - the crown: the highest of a few blocks, each the lowest of its own planes
	*   (ice terraces, metal plates, rubble boulders, crystal prisms);
	* - the notches: V cuts that open real concavities in the outline. Damage bites
	*   more of them out of the rock.
	*
	* Where the height is below zero there is no rock. Every form is cut once from
	* its seed (`cutRock`) and fitted so its farthest point is exactly 1, the hit
	* size, and its outline never sinks under `ROCK_OUTLINE_FLOOR` while intact.
	* The WebGL2 rock shader reads the planes from `rockForms`'s texture rows and
	* finds the height, the face and the distance to its edges at every pixel
	* (`ROCK_FORM_GLSL`), walking only the planes its grid cell lists
	* (`nearPlanes`); the Canvas 2D twin and the title stage draw the same faces as
	* polygons (`rockFaces`).
	*/
	/** Floats per plane: height slope along x and y, height at the centre, tag. */
	var PLANE_FLOATS = 4;
	/**
	* A row lists, for each cell of a grid laid over the rock, the planes that can
	* show or meet another within it: a pixel tests about ten planes, not fifty.
	* A list holds plane numbers in groups, six bits each and four to a float: the
	* hull sides, then every block's planes after a `BLOCK_MARK`, then the notch
	* walls in pairs after `NOTCH_MARK`, up to `END_MARK`.
	*/
	var GRID = 12;
	/** The grid covers this far out from the centre; beyond it the border cells serve. */
	var GRID_REACH = 1.1;
	var LIST_TEXELS = 3;
	var LIST_ENTRIES = 48;
	var NOTCH_MARK = 61;
	var BLOCK_MARK = 62;
	var END_MARK = 63;
	/** Planes that meet the visible one this close count: past every seam, cleft and soft shadow edge. */
	var LIST_MARGIN = .22;
	var MAX_PLANES = NOTCH_MARK;
	/** Damage below this leaves the outline whole. */
	var ROCK_FIRST_BITE = [
		.26,
		.56,
		.8
	][0];
	/** The nearest an intact outline comes to its centre, notches included: the canon's band. */
	var ROCK_OUTLINE_FLOOR = .85;
	var TAU = Math.PI * 2;
	/** Seeded 0..1 value; `ROCK_HASH_GLSL`'s `rockHash` is the same number. */
	function rockHash(seed, salt) {
		return facetHash(seed, salt) / 4294967296;
	}
	var ROCK_HASH_GLSL = `
float rockHash(uint seed, uint salt) {
  return float(facetHash(seed, salt)) / 4294967296.0;
}`;
	var RockCutter = class {
		random;
		hull = [];
		blocks = [];
		notches = [];
		constructor(random) {
			this.random = random;
		}
		between(low, high) {
			return low + (high - low) * this.random();
		}
		/** Side plane whose foot lies `distance` out along `angle`, rising inward at `slope`. */
		side(angle, distance, slope) {
			this.hull.push(...this.rise(angle, distance, slope));
		}
		/** A plane that is zero at `distance` along `angle` and rises toward the centre at `slope`. */
		rise(angle, distance, slope, tag = this.random()) {
			return [
				-Math.cos(angle) * slope,
				-Math.sin(angle) * slope,
				distance * slope,
				tag
			];
		}
		/** A face `height` high at (x, y), falling at `slope` along `angle`. */
		face(x, y, height, angle, slope) {
			const gx = -Math.cos(angle) * slope;
			const gy = -Math.sin(angle) * slope;
			return [
				gx,
				gy,
				height - gx * x - gy * y,
				this.random()
			];
		}
		block(...planes) {
			this.blocks.push(planes.flat());
		}
		/**
		* A V cut with its bottom `depth` from the centre along `angle`, opening
		* outward to `spread` radians either side, its walls rising at `slope`.
		*/
		notch(angle, depth, spread, slope, bite = false) {
			const x = Math.cos(angle) * depth;
			const y = Math.sin(angle) * depth;
			for (const side of [1, -1]) {
				const wall = angle + side * (Math.PI / 2 - spread) + Math.PI;
				const gx = Math.cos(wall) * slope;
				const gy = Math.sin(wall) * slope;
				this.notches.push(gx, gy, -(gx * x + gy * y), this.random() + (bite ? 2 : 0));
			}
		}
		build() {
			const blockEnds = [];
			let end = this.hull.length / PLANE_FLOATS;
			for (const block of this.blocks) {
				end += block.length / PLANE_FLOATS;
				blockEnds.push(end);
			}
			return {
				planes: Float32Array.from([
					...this.hull,
					...this.blocks.flat(),
					...this.notches
				]),
				hull: this.hull.length / PLANE_FLOATS,
				blockEnds,
				notches: this.notches.length / 8
			};
		}
	};
	/** A block standing on an off-centre dome of `count` faces round (x, y), under a tilted top. */
	function boulder(cut, x, y, radius, height, count) {
		const turn = cut.random() * TAU;
		const planes = [cut.face(x, y, height, cut.random() * TAU, cut.between(.1, .32))];
		for (let i = 0; i < count; i++) {
			const angle = turn + (i + cut.between(-.24, .24)) / count * TAU;
			const slope = cut.between(.75, 1.35);
			const reach = radius * cut.between(.86, 1.1);
			const plane = cut.rise(angle, reach + x * Math.cos(angle) + y * Math.sin(angle), slope);
			planes.push(plane);
		}
		cut.block(...planes);
	}
	/** Ice: a long slab cleaved in parallel terraces, one end sheared off, the other broken. */
	function cutIce(cut) {
		const axis = cut.random() * TAU;
		const across = axis + Math.PI / 2;
		cut.side(across, .85, 2.6);
		cut.side(across + Math.PI + cut.between(-.04, .04), .85, 2.6);
		const shear = cut.random() < .5 ? 1 : -1;
		cut.side(axis + shear * cut.between(.44, .52), .855, 1.1);
		cut.side(axis - shear * cut.between(.5, .58), .875, 2.4);
		cut.side(axis + Math.PI + cut.between(.46, .56), .87, 1.9);
		cut.side(axis + Math.PI - cut.between(.46, .56), .86, 2.2);
		const lean = cut.random() < .5 ? 1 : -1;
		const ridge = lean * cut.between(.02, .22);
		const strip = (from, to, height, tilt, along) => {
			const mid = (from + to) / 2;
			const mx = Math.cos(across) * mid;
			const my = Math.sin(across) * mid;
			cut.block(cut.face(mx, my, height, across + (tilt < 0 ? Math.PI : 0), Math.abs(tilt)), cut.face(mx, my, height * 1.06, axis + (along < 0 ? Math.PI : 0), Math.abs(along)), cut.rise(across, to, 3.2), cut.rise(across + Math.PI, -from, 3.2));
		};
		strip(ridge - .34, ridge + .3, .66, .24 * lean, .34);
		strip(ridge + .12, 1, .42, .62, -.18);
		strip(-1, ridge - .16, .46, -.66, .2);
		strip(ridge - .72, ridge + .66, .34, -.1 * lean, -.24);
		cut.notch(axis - shear * cut.between(.86, .98), cut.between(.86, .88), 1.02, 2);
	}
	/** Metal: a squared block of folded plates, corners stepped out of it at right angles. */
	function cutMetal(cut) {
		const axis = cut.random() * TAU;
		const quarter = Math.PI / 2;
		for (let i = 0; i < 4; i++) cut.side(axis + i * quarter + cut.between(-.015, .015), .866, 2.2);
		metalPlates(cut, axis);
		for (let i = 0; i < 4; i++) cut.notch(axis + (i + .5) * quarter + cut.between(-.025, .025), cut.between(.866, .885), cut.between(1.2, 1.26), 2.8);
	}
	/** The folded bed of a metal block and the plates that lie on it, square to `axis`. */
	function metalPlates(cut, axis) {
		const quarter = Math.PI / 2;
		const plate = (x, y, halfX, halfY, height, turn, tilt) => {
			const at = axis + turn;
			const planes = [cut.face(x, y, height, at + cut.random() * TAU, tilt)];
			for (let i = 0; i < 4; i++) {
				const angle = at + i * quarter;
				const reach = i % 2 === 0 ? halfX : halfY;
				const slope = i === 1 || i === 2 ? 2.8 : .95;
				planes.push(cut.rise(angle, reach + height * .55 * (slope < 1 ? 1 : .35) + x * Math.cos(angle) + y * Math.sin(angle), slope));
			}
			cut.block(...planes);
		};
		const cos = Math.cos(axis);
		const sin = Math.sin(axis);
		const at = (u, v) => [cos * u - sin * v, sin * u + cos * v];
		const flip = cut.random() < .5 ? 1 : -1;
		const fold = axis + quarter + cut.between(-.25, .25);
		cut.block(cut.face(0, 0, .36, fold, .3), cut.face(0, 0, .36, fold + Math.PI, .42), cut.face(0, 0, .42, axis, .2));
		const [ax, ay] = at(cut.between(-.24, -.1), flip * cut.between(-.28, -.18));
		plate(ax, ay, .5, .36, .56, cut.between(-.08, .08), .12);
		const [bx, by] = at(cut.between(.24, .4), flip * cut.between(.22, .36));
		plate(bx, by, .34, .34, .48, cut.between(-.2, .2), .2);
		const [cx, cy] = at(cut.between(-.55, -.4), flip * cut.between(.34, .5));
		plate(cx, cy, .24, .2, .42, cut.between(-.15, .15), .26);
	}
	/** Rubble: a few boulders fused into a lump, parted by deep clefts and pitted. */
	function cutRubble(cut) {
		const lumps = cut.random() < .5 ? 4 : 5;
		const sides = lumps === 4 ? 13 : 11;
		const turn = cut.random() * TAU;
		for (let i = 0; i < sides; i++) {
			const angle = turn + (i + cut.between(-.2, .2)) / sides * TAU;
			cut.side(angle, cut.between(.94, .985), cut.between(1.4, 2.4));
		}
		let angle = cut.random() * TAU;
		const steps = [];
		for (let i = 0; i < lumps; i++) steps.push(cut.between(.75, 1.3));
		const total = steps.reduce((sum, step) => sum + step, 0);
		for (let i = 0; i < lumps; i++) {
			const half = steps[i] / total * Math.PI;
			angle += half;
			const reach = cut.between(.42, .56);
			boulder(cut, Math.cos(angle) * reach, Math.sin(angle) * reach, cut.between(.54, .68), cut.between(.46, .7), lumps === 4 ? 5 : 4);
			angle += half;
			cut.notch(angle, cut.between(.82, .845), cut.between(.84, 1.02), cut.between(1.3, 1.9));
		}
		const cap = cut.random() * TAU;
		boulder(cut, Math.cos(cap) * .12, Math.sin(cap) * .12, .42, .74, 4);
	}
	/** Sides of the bed a crystal stands in, the prisms on it, and the planes of each. */
	var CRYSTAL_BED = 7;
	var CRYSTAL_PRISMS = 7;
	var PRISM_PLANES = 6;
	/** Prisms gone at each damage stage. */
	var CRYSTAL_SNAPPED = [
		0,
		2,
		4,
		6
	];
	/**
	* Snap the points off the prisms nearest the struck side: each ends in a stump,
	* its broken face tagged so it glows.
	*/
	function snapped(form, seed, stage, struck) {
		const planes = form.planes.slice();
		const prisms = range(0, CRYSTAL_PRISMS).map((i) => {
			const o = (form.hull + CRYSTAL_BED + i * PRISM_PLANES + 2) * PLANE_FLOATS;
			const x = -planes[o] / Math.hypot(planes[o], planes[o + 1]);
			const y = -planes[o + 1] / Math.hypot(planes[o], planes[o + 1]);
			const x2 = -planes[o + 4] / Math.hypot(planes[o + 4], planes[o + 5]);
			const y2 = -planes[o + 5] / Math.hypot(planes[o + 4], planes[o + 5]);
			const angle = Math.atan2(y + y2, x + x2);
			return {
				i,
				o,
				angle,
				off: Math.abs(Math.atan2(Math.sin(angle - struck), Math.cos(angle - struck)))
			};
		});
		prisms.sort((a, b) => a.off - b.off);
		for (const { i, o, angle } of prisms.slice(0, CRYSTAL_SNAPPED[stage])) {
			const stump = .42 + .24 * rockHash(seed, SNAP_SALT + i);
			for (const [k, lean] of [.5, -.25].entries()) {
				const slope = 2.4;
				const at = o + k * PLANE_FLOATS;
				planes[at] = -Math.cos(angle + lean) * slope;
				planes[at + 1] = -Math.sin(angle + lean) * slope;
				planes[at + 2] = stump * slope;
				planes[at + 3] = 2 + rockHash(seed, SNAP_SALT + 20 + i * 2 + k);
			}
		}
		return {
			...form,
			planes
		};
	}
	/** Crystal: a cluster of pointed prisms fanned out of one off-centre root, in a dark matrix. */
	function cutCrystal(cut) {
		const root = cut.random() * TAU;
		const rootX = Math.cos(root) * .17;
		const rootY = Math.sin(root) * .17;
		const start = cut.random() * TAU;
		const bed = [];
		for (let i = 0; i < CRYSTAL_BED; i++) bed.push(cut.rise(start + (i + .5 + cut.between(-.06, .06)) / CRYSTAL_BED * TAU, cut.between(.864, .872), cut.between(.5, .78), 1 + cut.random() * .99));
		cut.block(...bed);
		for (let i = 0; i < CRYSTAL_PRISMS; i++) {
			const long = i % 2 === 0;
			const angle = start + (i + cut.between(-.16, .16)) / CRYSTAL_PRISMS * TAU;
			const tip = long ? cut.between(.98, 1) : cut.between(.93, .98);
			const half = long ? cut.between(.27, .33) : cut.between(.18, .23);
			const tipX = Math.cos(angle) * tip;
			const tipY = Math.sin(angle) * tip;
			const axis = Math.atan2(tipY - rootY, tipX - rootX);
			const side = axis + Math.PI / 2;
			const middle = Math.cos(side) * tipX + Math.sin(side) * tipY;
			const reach = Math.cos(axis) * tipX + Math.sin(axis) * tipY;
			const heel = Math.cos(axis) * rootX + Math.sin(axis) * rootY;
			const wide = long ? 2.1 : 2.4;
			const skew = cut.between(-.4, .4);
			const point = cut.between(.82, 1);
			cut.block(cut.rise(side, middle + half, wide * (1 + skew)), cut.rise(side + Math.PI, -middle + half, wide * (1 - skew)), cut.rise(axis + point, reach * Math.cos(point) + middle * Math.sin(point), 1.3), cut.rise(axis - point, reach * Math.cos(point) - middle * Math.sin(point), 1.7), cut.rise(axis + Math.PI, .3 - heel, 2.2), cut.face(rootX, rootY, long ? .8 : .66, axis, long ? .38 : .34));
		}
		const crown = [];
		for (let i = 0; i < 4; i++) {
			const angle = start + .4 + (i + cut.between(-.15, .15)) / 4 * TAU;
			const base = .42 + rootX * 1.2 * Math.cos(angle) + rootY * 1.2 * Math.sin(angle);
			crown.push(cut.rise(angle, base, cut.between(1.9, 2.5)));
		}
		cut.block(...crown);
	}
	/** A rock with no mineral: a plain, evenly broken stone. */
	function cutPlain(cut) {
		const turn = cut.random() * TAU;
		for (let i = 0; i < 11; i++) cut.side(turn + (i + cut.between(-.2, .2)) / 11 * TAU, cut.between(.89, .95), 1.7);
		const lean = cut.random() * TAU;
		boulder(cut, Math.cos(lean) * .18, Math.sin(lean) * .18, .82, .6, 6);
		boulder(cut, -Math.cos(lean) * .4, -Math.sin(lean) * .4, .62, .5, 5);
		cut.notch(cut.random() * TAU, .83, .8, 1.6);
	}
	/** A splinter of a broken rock. Debris has no hit size, so it is as long and jagged as it likes. */
	function cutShard(cut, mineral) {
		const axis = cut.random() * TAU;
		const long = mineral === ROCK_MINERAL.crystal ? .3 : mineral === ROCK_MINERAL.ice ? .4 : .62;
		const ends = mineral === ROCK_MINERAL.crystal ? .5 : .75;
		cut.side(axis + Math.PI / 2, long * cut.between(.85, 1.15), 2.4);
		cut.side(axis - Math.PI / 2, long * cut.between(.85, 1.15), 2.4);
		for (const end of [0, Math.PI]) {
			cut.side(axis + end + ends * cut.between(.7, 1.1), cut.between(.68, .9), 1.8);
			cut.side(axis + end - ends * cut.between(.7, 1.1), cut.between(.68, .9), 1.8);
		}
		const tilt = axis + cut.between(.9, 2.2);
		cut.block(cut.face(0, 0, .34, tilt, cut.between(.5, .9)), cut.face(0, 0, .34, tilt + Math.PI + cut.between(-.5, .5), cut.between(.5, 1)), cut.face(0, 0, .42, axis, cut.between(.2, .5)));
	}
	/**
	* A mirror rock: bolts bounce off the very polygon its offsets draw, so its
	* hull is that polygon, whole, with folded plates standing on it.
	*/
	function cutMirror(cut, offsets) {
		const count = offsets.length;
		const corner = (k) => {
			const angle = k % count / count * TAU;
			const reach = offsets[k % count];
			return [Math.cos(angle) * reach, Math.sin(angle) * reach];
		};
		for (let k = 0; k < count; k++) {
			const [ax, ay] = corner(k);
			const [bx, by] = corner(k + 1);
			const outward = Math.atan2(ax - bx, by - ay);
			cut.side(outward, ax * Math.cos(outward) + ay * Math.sin(outward), 1.6);
		}
		metalPlates(cut, 0);
	}
	var CUTS = {
		[ROCK_MINERAL.plain]: cutPlain,
		[ROCK_MINERAL.ice]: cutIce,
		[ROCK_MINERAL.metal]: cutMetal,
		[ROCK_MINERAL.rubble]: cutRubble,
		[ROCK_MINERAL.crystal]: cutCrystal,
		[ROCK_MINERAL.slag]: cutRubble
	};
	var sampled = {
		height: 0,
		index: -1
	};
	function planeAt(planes, i, x, y) {
		const o = i * PLANE_FLOATS;
		return planes[o] * x + planes[o + 1] * y + planes[o + 2];
	}
	/** Height and winning plane at rock-local (x, y); the TypeScript twin of `rockSurface` in GLSL. */
	function sampleRock(form, x, y, out) {
		const { planes, hull, blockEnds, notches } = form;
		let height = Number.POSITIVE_INFINITY;
		let index = -1;
		for (let i = 0; i < hull; i++) {
			const h = planeAt(planes, i, x, y);
			if (h < height) {
				height = h;
				index = i;
			}
		}
		let from = hull;
		let crown = Number.NEGATIVE_INFINITY;
		let crownIndex = -1;
		for (const end of blockEnds) {
			let low = Number.POSITIVE_INFINITY;
			let lowIndex = -1;
			for (let i = from; i < end; i++) {
				const h = planeAt(planes, i, x, y);
				if (h < low) {
					low = h;
					lowIndex = i;
				}
			}
			if (low > crown) {
				crown = low;
				crownIndex = lowIndex;
			}
			from = end;
		}
		if (crown < height) {
			height = crown;
			index = crownIndex;
		}
		for (let n = 0; n < notches; n++) {
			const a = planeAt(planes, from + n * 2, x, y);
			const b = planeAt(planes, from + n * 2 + 1, x, y);
			const h = Math.max(a, b);
			if (h < height) {
				height = h;
				index = from + n * 2 + (a > b ? 0 : 1);
			}
		}
		out.height = height;
		out.index = index;
		return out;
	}
	/** Radius of a form's outline along the unit direction (cos, sin): every notch opens outward. */
	function outlineRadius(form, cos, sin) {
		let low = 0;
		let high = 1.6;
		for (let step = 0; step < 11; step++) {
			const middle = (low + high) / 2;
			if (sampleRock(form, cos * middle, sin * middle, sampled).height >= 0) low = middle;
			else high = middle;
		}
		return low;
	}
	/** The planes that count near a point, one bit each: planes 0-30, then 31-61. */
	var nearby = {
		low: 0,
		high: 0
	};
	function markNear(plane) {
		if (plane < 31) nearby.low |= 1 << plane;
		else nearby.high |= 1 << plane - 31;
	}
	/** How far from (x, y) two planes meet, given their heights there. */
	function meetsWithin(planes, a, b, rise) {
		const p = a * PLANE_FLOATS;
		const q = b * PLANE_FLOATS;
		const dx = planes[p] - planes[q];
		const dy = planes[p + 1] - planes[q + 1];
		return Math.abs(rise) / Math.max(Math.hypot(dx, dy), .02);
	}
	/** Mark in `nearby` every plane that shows, or meets what shows, within `margin` of (x, y). */
	function nearPlanes(form, x, y, margin) {
		const { planes, hull, blockEnds, notches } = form;
		const { height, index } = sampleRock(form, x, y, sampled);
		const counts = (plane, against, base) => {
			const h = planeAt(planes, plane, x, y);
			const o = plane * PLANE_FLOATS;
			const slope = Math.hypot(planes[o], planes[o + 1]);
			return plane === against || meetsWithin(planes, plane, against, h - base) < margin || Math.abs(h) < margin * slope;
		};
		for (let i = 0; i < hull; i++) if (counts(i, index, height)) markNear(i);
		let from = hull;
		let crown = Number.NEGATIVE_INFINITY;
		let crownIndex = hull;
		const lows = [];
		for (const end of blockEnds) {
			let low = Number.POSITIVE_INFINITY;
			let plane = from;
			for (let i = from; i < end; i++) {
				const h = planeAt(planes, i, x, y);
				if (h < low) {
					low = h;
					plane = i;
				}
			}
			if (low > crown) {
				crown = low;
				crownIndex = plane;
			}
			lows.push({
				from,
				end,
				low,
				plane
			});
			from = end;
		}
		for (const block of lows) if (block.plane === crownIndex || meetsWithin(planes, block.plane, crownIndex, crown - block.low) < margin) {
			for (let i = block.from; i < block.end; i++) if (counts(i, block.plane, block.low)) markNear(i);
		}
		for (let n = 0; n < notches; n++) {
			const a = from + n * 2;
			if (counts(planeAt(planes, a, x, y) > planeAt(planes, a + 1, x, y) ? a : a + 1, index, height)) {
				markNear(a);
				markNear(a + 1);
			}
		}
	}
	function isNear(plane) {
		return ((plane < 31 ? nearby.low >> plane : nearby.high >> plane - 31) & 1) === 1;
	}
	/** The planes in `nearby` as a cell's list, or null when it does not fit. */
	function listNear(form) {
		const list = [];
		for (let i = 0; i < form.hull; i++) if (isNear(i)) list.push(i);
		let from = form.hull;
		for (const end of form.blockEnds) {
			const planes = range(from, end).filter(isNear);
			if (planes.length > 0) list.push(BLOCK_MARK, ...planes);
			from = end;
		}
		list.push(NOTCH_MARK);
		for (let i = from; i < from + form.notches * 2; i++) if (isNear(i)) list.push(i);
		return list.length <= LIST_ENTRIES ? list : null;
	}
	/** Points sampled along one side of the grid: every cell's corners, sides and middle. */
	var LATTICE = 25;
	var latticeLow = /* @__PURE__ */ new Int32Array(625);
	var latticeHigh = /* @__PURE__ */ new Int32Array(625);
	/** Neither the rock nor its soft shadow edge needs a list this far out. */
	var LIST_REACH = 1.16;
	/** Sample what counts at every lattice point within reach, for its cells to gather. */
	function sampleLattice(form, margin) {
		const half = GRID_REACH / GRID;
		for (let point = 0; point < 625; point++) {
			const x = point % LATTICE * half - GRID_REACH;
			const y = Math.floor(point / LATTICE) * half - GRID_REACH;
			nearby.low = 0;
			nearby.high = 0;
			if (x * x + y * y < LIST_REACH * LIST_REACH) nearPlanes(form, x, y, margin);
			latticeLow[point] = nearby.low;
			latticeHigh[point] = nearby.high;
		}
	}
	/** Write the lists of every grid cell of `form` into `out` from float `offset`. */
	function writeLists(form, out, offset) {
		let margin = LIST_MARGIN;
		sampleLattice(form, margin);
		for (let cell = 0; cell < 144; cell++) {
			const corner = Math.floor(cell / GRID) * 2 * LATTICE + cell % GRID * 2;
			nearby.low = 0;
			nearby.high = 0;
			for (let k = 0; k < 9; k++) {
				const point = corner + Math.floor(k / 3) * LATTICE + k % 3;
				nearby.low |= latticeLow[point];
				nearby.high |= latticeHigh[point];
			}
			const list = listNear(form);
			if (!list) {
				margin *= .7;
				sampleLattice(form, margin);
				cell--;
				continue;
			}
			const o = offset + cell * LIST_TEXELS * 4;
			for (let k = 0; k < LIST_ENTRIES; k++) {
				const float = o + (k >> 2);
				out[float] = out[float] + (list[k] ?? END_MARK) * 64 ** (k & 3);
			}
		}
	}
	/** Farthest and nearest outline radius of a form over `rays` directions. */
	function outlineReach(form, rays) {
		let near = Number.POSITIVE_INFINITY;
		let far = 0;
		for (let i = 0; i < rays; i++) {
			const angle = i / rays * TAU;
			const radius = outlineRadius(form, Math.cos(angle), Math.sin(angle));
			near = Math.min(near, radius);
			far = Math.max(far, radius);
		}
		return {
			near,
			far
		};
	}
	/** Scale a form's footprint by 1 / `far`, so its farthest point is the hit size. */
	function fitted(form, far) {
		const planes = form.planes.slice();
		for (let o = 0; o < planes.length; o += PLANE_FLOATS) {
			planes[o] = planes[o] * far;
			planes[o + 1] = planes[o + 1] * far;
		}
		return {
			...form,
			planes
		};
	}
	/**
	* Push out every plane that cuts nearer the centre than `floor`, until the
	* outline passes through it there. Only the cuts that went too deep move, so a
	* mineral keeps its notches and steps.
	*/
	function filled(form, floor, rays) {
		const planes = form.planes.slice();
		const raised = {
			...form,
			planes
		};
		for (let i = 0; i < rays; i++) {
			const x = Math.cos(i / rays * TAU) * floor;
			const y = Math.sin(i / rays * TAU) * floor;
			for (let behind = 0; behind < 4; behind++) {
				const { height, index } = sampleRock(raised, x, y, sampled);
				if (height >= 0) break;
				const o = index * PLANE_FLOATS + 2;
				planes[o] = planes[o] - height + 1e-4;
			}
		}
		return raised;
	}
	/** Attempts at a cut whose outline fits the band before the closest one is taken. */
	var CUT_ATTEMPTS = 12;
	/** Fine enough that the point of a notch cannot hide between two rays. */
	var FILL_RAYS = 360;
	var FIT_PASSES = 5;
	/** Fitted a little above the floor, so a cut between two rays stays inside the band too. */
	var FIT_FLOOR = .864;
	/** Cut an intact rock: the first seeded cut whose fitted outline stays above the floor, else the closest. */
	function cutIntact(seed, mineral) {
		const shape = CUTS[mineral];
		if (!shape) throw new Error(`No rock cut for mineral ${mineral}`);
		let best = null;
		let bestNear = 0;
		for (let attempt = 0; attempt < CUT_ATTEMPTS; attempt++) {
			let salt = attempt * 1009;
			const cut = new RockCutter(() => rockHash(seed, salt++));
			shape(cut);
			let form = cut.build();
			let { near, far } = outlineReach(form, FILL_RAYS);
			for (let pass = 0; pass < FIT_PASSES && near < far * ROCK_OUTLINE_FLOOR; pass++) {
				form = filled(fitted(form, far), FIT_FLOOR, FILL_RAYS);
				({near, far} = outlineReach(form, FILL_RAYS));
			}
			const share = near / far;
			if (share > bestNear) {
				bestNear = share;
				best = fitted(form, far);
			}
			if (share >= ROCK_OUTLINE_FLOOR) break;
		}
		if (!best) throw new Error(`No rock cut for seed ${seed}, mineral ${mineral}`);
		return best;
	}
	var BITE_SALT = 4e4;
	var SNAP_SALT = 41e3;
	/** Where each lost chunk sat, round from the side the rock was first struck. */
	var BITE_TURNS = [
		0,
		2.5,
		-1.6
	];
	/** Rock-local direction (radians) of the chunk lost at damage stage `bite` + 1. */
	function rockBiteAngle(seed, bite, struck) {
		return struck + BITE_TURNS[bite] + (rockHash(seed, 39999 - bite) - .5) * .4;
	}
	/**
	* Bite `stage` chunks out of a rock: the first where it was struck, the rest
	* round its rim. Each is a jagged V through the silhouette, deeper than any
	* natural notch, and its walls are tagged so they glow.
	*/
	function bitten(form, seed, stage, struck) {
		let salt = BITE_SALT;
		const cut = new RockCutter(() => rockHash(seed, salt++));
		for (let i = 0; i < stage; i++) {
			const angle = rockBiteAngle(seed, i, struck);
			cut.notch(angle, cut.between(.52, .6) + i * .05, cut.between(.78, 1), 2.3, true);
			if (i > 0) continue;
			cut.notch(angle + (cut.random() < .5 ? .5 : -.5), cut.between(.76, .82), cut.between(.8, 1.05), 2.6, true);
		}
		const planes = new Float32Array(form.planes.length + cut.notches.length);
		planes.set(form.planes);
		planes.set(cut.notches, form.planes.length);
		return {
			...form,
			planes,
			notches: form.notches + cut.notches.length / 8
		};
	}
	var FORM_SLOTS = 512;
	/** Struck directions are kept to this many steps, so a spinning fight never recuts a rock per hit. */
	var STRUCK_STEPS = 32;
	/**
	* Every rock form in use, one texture row each. A rock is cut when it is first
	* drawn and again when damage bites a chunk out of it; the row least recently
	* drawn makes room. `version` tells the GL backend which rows changed.
	*/
	var RockForms = class {
		slots = FORM_SLOTS;
		texels = /* @__PURE__ */ new Float32Array(1972);
		forms = new Array(FORM_SLOTS);
		keys = new Float64Array(FORM_SLOTS).fill(-1);
		used = new Float64Array(FORM_SLOTS);
		slotOf = /* @__PURE__ */ new Map();
		changes = new Float64Array(FORM_SLOTS);
		clock = 0;
		warmed = 0;
		version = 0;
		/**
		* The row of a rock's form. `struck` is the rock-local direction (radians) of
		* its first blow, where the first chunk leaves.
		*/
		rock(seed, mineral, stage, struck) {
			const step = stage === 0 ? 0 : Math.round(struck / TAU * STRUCK_STEPS) & 31;
			return this.slot(((seed * 8 + mineral) * 4 + stage) * STRUCK_STEPS + step, () => {
				const intact = cutIntact(seed, mineral);
				if (stage === 0) return intact;
				const from = step / STRUCK_STEPS * TAU;
				return bitten(mineral === ROCK_MINERAL.crystal ? snapped(intact, seed, stage, from) : intact, seed, stage, from);
			});
		}
		/** The row of a mirror rock's form, whose outline is the polygon bolts bounce off. */
		mirror(seed, offsets) {
			return this.slot(-1e3 - seed, () => {
				let salt = 0;
				const cut = new RockCutter(() => rockHash(seed, salt++));
				cutMirror(cut, offsets);
				return cut.build();
			});
		}
		/** The row of one of a mineral's splinter shapes. */
		shard(mineral, variant) {
			const key = -2 - (mineral * 8 + variant % 8);
			return this.slot(key, () => {
				let salt = 0;
				const cut = new RockCutter(() => rockHash(9001 - key, salt++));
				cutShard(cut, mineral);
				const form = cut.build();
				return fitted(form, outlineReach(form, FILL_RAYS).far);
			});
		}
		/**
		* Cut one more splinter shape, so a mineral's first break need not cut them all: once a frame.
		* A meteor bursts into fire, never into splinters.
		*/
		warmShard() {
			if (this.warmed < 8 * ROCK_MINERAL.slag) {
				this.shard(Math.floor(this.warmed / 8), this.warmed % 8);
				this.warmed += 1;
			}
		}
		/** How far the outline of row `slot` lies from its centre along `angle` (rock-local radians). */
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
			this.texels.fill(0);
			this.texels.set(form.planes);
			writeLists(form, this.texels, 244);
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
				const form = cut();
				this.write(slot, form);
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
			if (form.planes.length > 244) throw new Error(`A rock form holds at most ${MAX_PLANES} planes`);
			this.forms[slot] = form;
			this.version += 1;
			this.changes[slot] = this.version;
		}
	};
	var rockForms = new RockForms();
	function range(from, to) {
		return Array.from({ length: to - from }, (_, i) => from + i);
	}
	/**
	* The same height field per pixel. `rockOutline` is the signed distance to the
	* outline alone (positive inside). `rockShape` fills `RockHit`: the winning
	* plane (slope and tag), its height, its index, and `rim`. `rockEdges` then
	* walks every plane the winner can meet and calls `rockEdge(distance, pair,
	* valley, across)` for each: the distance in rock-local units to the line they
	* share, a symmetric 0..1 id of that seam, whether it is a valley, and the
	* slope across it. Expects `uniform highp sampler2D u_forms`.
	*/
	var ROCK_FORM_GLSL = `
struct RockHit {
  vec4 plane;
  float height;
  float rim;
  int index;
  int group; // which block or notch it belongs to
  int kind;  // 0 hull, 1 crown, 2 notch
};
vec4 rockPlane(int row, int i) {
  return texelFetch(u_forms, ivec2(i, row), 0);
}
float rockPlaneAt(vec4 plane, vec2 p) {
  return dot(plane.xy, p) + plane.z;
}
// The first texel of the list of planes near p.
int rockList(vec2 p) {
  ivec2 cell = clamp(ivec2((p + ${glslFloat(GRID_REACH)}) * ${glslFloat(GRID / (2 * GRID_REACH))}), 0, 11);
  return ${MAX_PLANES} + (cell.y * ${GRID} + cell.x) * ${LIST_TEXELS};
}
int rockEntry(uvec4 words, int k) {
  return int((words[(k >> 2) & 3] >> uint(6 * (k & 3))) & 63u);
}
RockHit rockShape(int row, vec2 p) {
  RockHit hit = RockHit(vec4(0.0), 1e6, 1e6, -1, 0, 0);
  RockHit top = RockHit(vec4(0.0), -1e6, -1e6, -1, 0, 1);
  RockHit low = RockHit(vec4(0.0), 1e6, 1e6, -1, 0, 1);
  vec4 wall = vec4(0.0);
  int kind = 0;
  int group = 0;
  bool paired = false;
  int list = rockList(p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    if ((k & 15) == 0) { words = uvec4(rockPlane(row, list + (k >> 4))); }
    int i = rockEntry(words, k);
    if (i == ${END_MARK}) { break; }
    if (i >= ${NOTCH_MARK}) {
      // A block ends: the crown is the highest of them, each as high as its lowest plane.
      if (kind == 1) {
        float crownRim = max(top.rim, low.rim);
        if (low.height > top.height) { top = low; }
        top.rim = crownRim;
      }
      if (i == ${NOTCH_MARK}) {
        float rim = min(hit.rim, top.rim);
        if (top.height < hit.height) { hit = top; }
        hit.rim = rim;
        kind = 2;
      } else {
        kind = 1;
      }
      group++;
      low = RockHit(vec4(0.0), 1e6, 1e6, -1, group, 1);
      continue;
    }
    vec4 q = rockPlane(row, i);
    if (kind == 2) {
      if (!paired) { wall = q; paired = true; continue; }
      paired = false;
      float ha = rockPlaneAt(wall, p);
      float hb = rockPlaneAt(q, p);
      float h = max(ha, hb);
      hit.rim = min(hit.rim, h / length(q.xy));
      if (h < hit.height) { hit = RockHit(ha > hb ? wall : q, h, hit.rim, ha > hb ? i - 1 : i, group, 2); }
      group++;
      continue;
    }
    float h = rockPlaneAt(q, p);
    float rim = h / max(length(q.xy), 0.05);
    if (kind == 0) {
      hit.rim = min(hit.rim, rim);
      if (h < hit.height) { hit.plane = q; hit.height = h; hit.index = i; }
    } else {
      low.rim = min(low.rim, rim);
      if (h < low.height) { low.plane = q; low.height = h; low.index = i; }
    }
  }
  return hit;
}
float rockOutline(int row, vec2 p) {
  return rockShape(row, p).rim;
}`;
	/** Expects `ROCK_FORM_GLSL` and a `void rockEdge(float, float, float, vec4)` before inclusion. */
	var ROCK_EDGE_GLSL = `
// One edge at most per entry, met in one place: a software renderer runs every copy of rockEdge.
void rockEdges(int row, vec2 p, RockHit hit) {
  vec4 low = vec4(0.0);
  float lowH = 1e6;
  vec4 top = vec4(0.0);
  float topH = -1e6;
  vec4 wall = vec4(0.0);
  int kind = 0;
  int group = 0;
  bool paired = false;
  int list = rockList(p);
  uvec4 words = uvec4(0u);
  for (int k = 0; k < ${LIST_ENTRIES}; k++) {
    if ((k & 15) == 0) { words = uvec4(rockPlane(row, list + (k >> 4))); }
    int i = rockEntry(words, k);
    if (i == ${END_MARK}) { break; }
    vec4 other = vec4(0.0);
    float h = 0.0;
    float valley = -1.0; // under zero: nothing meets here
    if (i >= ${NOTCH_MARK}) {
      // Another block: a valley where two of them meet, a ridge against hull and notch.
      if (kind == 1 && lowH < 1e5) {
        if (hit.kind == 1) { other = low; h = lowH; valley = 1.0; }
        else if (lowH > topH) { top = low; topH = lowH; }
      }
      lowH = 1e6;
      kind = i == ${NOTCH_MARK} ? 2 : 1;
      if (kind == 2 && topH > -1e5) { other = top; h = topH; valley = 0.0; }
      group++;
    } else {
      vec4 q = rockPlane(row, i);
      h = rockPlaneAt(q, p);
      if (kind == 2) {
        if (paired) {
          // Its own other wall lies across the bottom of the notch.
          bool own = hit.kind == 2 && hit.group == group;
          float hw = rockPlaneAt(wall, p);
          bool first = own ? hit.index == i : hw > h;
          other = first ? wall : q;
          h = first ? hw : h;
          valley = own ? 1.0 : 0.0;
          group++;
        }
        wall = q;
        paired = !paired;
      } else if (i != hit.index) {
        other = q;
        if (kind == 0 || (hit.kind == 1 && hit.group == group)) { valley = 0.0; }
        else if (h < lowH) { low = q; lowH = h; }
      }
    }
    if (valley >= 0.0) {
      rockEdge(abs(h - hit.height) / max(length(other.xy - hit.plane.xy), 0.02),
               fract((hit.plane.w + other.w) * 7.31 + hit.plane.w * other.w * 53.7), valley, other);
    }
  }
}`;
	// ../base/src/rendering/scene/shipFits.ts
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
	// ../base/src/rendering/gl/glCommon.ts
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
	// ../base/src/rendering/scene/rockCracks.ts
	/** Cracks reach `reach × damage` from the fault, over a front this wide (rock-local units). */
	var ROCK_FAULT = {
		reach: 2.5,
		front: .5,
		inset: .85
	};
	/**
	* Expects `rockHash`. `rockCrack` is the distance from rock-local `p` to the
	* nearest boundary and whether that boundary burns.
	*/
	var ROCK_CRACK_GLSL = `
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
float rockFaultSpread(uint seed, vec2 p, float damage, vec2 struck) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, 190u) * 6.28318530718;
  vec2 fault = (struck.x != 0.0 || struck.y != 0.0 ? struck : vec2(cos(angle), sin(angle))) * ${glslFloat(ROCK_FAULT.inset)};
  float t = clamp((damage * ${glslFloat(ROCK_FAULT.reach)} - length(p - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;
	// ../base/src/rendering/scene/rockLight.ts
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
	* `BURST_LIGHT_GLSL`. `turns` is (cos, sin) of the rock's angle, then of its grain, `sizePx` its
	* radius in device pixels, `hit` where a blow landed and `struckPlane` the plane it landed on.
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
vec3 rockNormal(vec2 slope, vec2 turn) {
  vec2 n = vec2(-turn.x * slope.x + turn.y * slope.y, -turn.y * slope.x - turn.x * slope.y);
  return normalize(vec3(n, 1.0));
}
// The edges round this pixel, gathered one by one in rockEdge. Only the nearest of each sort
// shows, so the walk keeps distances and rockSeams lights them once.
int g_mineral;
float g_sizePx;
float g_wear;
float g_heat;
float g_along;
float g_near;     // distance to the nearest edge
vec4 g_beyond;    // and the plane past it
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
vec4 rockPixel(int row, vec2 p, vec4 turns, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec2 hit, int struckPlane, float scorch, vec2 struck, vec2 world,
               float size) {
  vec2 turn = turns.xy;
  RockHit at = rockShape(row, p);
  float cover = clamp(at.rim * sizePx + 0.5, 0.0, 1.0);
  if (cover <= 0.0) { return vec4(0.0); }
  bool bite = at.plane.w >= ${f(2)};
  bool matrix = !bite && at.plane.w >= ${f(1)};
  float tone = fract(at.plane.w);
  float r = min(length(p), 1.0);
  vec3 ident = ROCK_IDENTITY[m];
  vec3 hot = ROCK_VEIN_COLOR[m];
  float detail = smoothstep(9.0, 26.0, sizePx);
  float mottle = rockNoise(p * 2.7 + 31.0, seed);
  float along = rockNoise(p * 3.1 + 5.0, seed + 21u);
  float spread = rockFaultSpread(seed, p, damage, struck);
  float wear = damage * spread;
  // The blow runs through the rock: a front that lights the seams and rocks the facets it passes.
  float ripple = 0.0;
  if (scorch > 0.0) {
    float behind = (length(p - hit) - (1.0 - scorch) * 3.4) / 0.2;
    ripple = exp(-behind * behind) * scorch * scorch;
    wearHeat += ripple * (m == ${ROCK_MINERAL.rubble} ? 0.35 : 0.7);
  }
  g_mineral = m;
  g_sizePx = sizePx;
  g_wear = wear;
  g_heat = wearHeat;
  g_along = along;
  g_near = 1e6;
  g_joint = 1e6;
  g_beyond = at.plane;
  g_dim = false;
  g_valley = 1e6;
  g_ridge = 1e6;
  g_burning = 1e6;
  g_faint = 1e6;
  rockEdges(row, p, at);
  rockSeams();
  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. Slabs of ice split along one grain, crystal along each prism, gold in square steps.
  vec2 grain = turns.zw;
  if (m == ${ROCK_MINERAL.crystal} && !matrix) { grain = normalize(at.plane.xy + vec2(1e-4, 0.0)); grain = vec2(-grain.y, grain.x); }
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(dot(p, vec2(-grain.y, grain.x)) * ROCK_STRETCH[m], dot(p, grain)) * cells;
  RockChip chip = rockChip(cut + tone * 97.0, seed);
  vec2 local = chip.tilt.x * vec2(-grain.y, grain.x) + chip.tilt.y * grain;
  vec2 slope = at.plane.xy * ROCK_RELIEF[m] + local * ROCK_CHIP_TILT[m];
  slope -= normalize(p - hit + 1e-4) * ripple * 0.7;
  // The whole mass turns away toward its outline.
  slope -= p * (0.12 + ROCK_DOME[m] * r * r * r);
  float edgePx = g_near * sizePx;
  float chipPx = chip.edge / cells * sizePx;
  // What lies past the nearest edge, of a face or of a chip on it: its lean and its tones.
  bool face = edgePx < chipPx;
  float nearest = min(edgePx, chipPx);
  vec2 apart = chip.past.xy - chip.tilt;
  apart = face ? (g_beyond.xy - at.plane.xy) * ROCK_RELIEF[m]
    : (apart.x * vec2(-grain.y, grain.x) + apart.y * grain) * ROCK_CHIP_TILT[m];
  float pastTone = face ? fract(g_beyond.w) : tone;
  float pastChip = face ? chip.tone : chip.past.z;
  float fineEdge = 9.0;
  float fineTone = 0.5;
  float pastFine = 0.5;
  for (bool close = sizePx > 24.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    float shown = smoothstep(24.0, 48.0, sizePx);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = shown * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    slope += chipped.tilt * ROCK_CHIP_TILT[m] * 0.42 * worn;
    fineEdge = mix(9.0, chipped.edge / (cells * 2.7) * sizePx, step(0.35, worn));
    fineTone = mix(0.5, chipped.tone, worn);
    pastFine = fineTone;
    if (fineEdge < nearest) {
      nearest = fineEdge;
      face = false;
      apart = (chipped.past.xy - chipped.tilt) * ROCK_CHIP_TILT[m] * 0.42 * worn;
      pastTone = tone;
      pastChip = chip.tone;
      pastFine = mix(0.5, chipped.past.z, worn);
    }
  }
  float pitShade = 1.0;
  for (bool pitted = ROCK_GRIT[m] > 0.4 && detail > 0.0 && !bite; pitted; pitted = false) {
    // Pits: one dish per cell, lit on its far lip and dark in its near one.
    vec2 pq = p * (2.4 + size * 0.022) + 7.0;
    vec2 cell = floor(pq);
    uint id = uint(int(cell.x) + 64) * 157u + uint(int(cell.y) + 64);
    vec2 centre = 0.32 + 0.36 * vec2(rockHash(seed, 9000u + id), rockHash(seed, 9400u + id));
    float dish = 0.12 + 0.2 * rockHash(seed, 9800u + id);
    vec2 away = pq - cell - centre;
    float inside = 1.0 - smoothstep(dish * 0.72, dish, length(away));
    if (rockHash(seed, 10200u + id) < 0.55) {
      slope += away / dish * inside * 1.1 * detail;
      pitShade = 1.0 - 0.35 * inside * detail;
    }
    float h0 = rockNoise(p * 9.0, seed + 3u);
    slope += vec2(rockNoise(p * 9.0 + vec2(0.4, 0.0), seed + 3u) - h0, rockNoise(p * 9.0 + vec2(0.0, 0.4), seed + 3u) - h0) * 0.9 * detail;
  }
  vec3 n = rockNormal(slope, turn);
  // A pixel an edge crosses shows both sides of it: each is lit by itself, then the two mix. A
  // normal between them would catch light that neither does.
  float beyond = rockAcross(nearest);
  float beyondFace = face ? beyond : 0.0;
  float torn = mix(float(bite), step(${f(2)}, g_beyond.w), beyondFace);
  float dark = mix(float(matrix), step(${f(1)}, g_beyond.w) - step(${f(2)}, g_beyond.w), beyondFace);
  vec3 past = rockNormal(slope + apart, turn);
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
  c = mix(c, ROCK_DEEP[m] * (0.4 + 0.5 * chipTone) + c * 0.3, dark);
  lit *= 1.0 - 0.7 * dark;
  // The far side is lit too, softly, by the light the floor throws back: it keeps its color.
  float back = mix(max(dot(n.xy, RIM_DIRECTION), 0.0), max(dot(past.xy, RIM_DIRECTION), 0.0), beyond);
  c += ROCK_FILL[m] * (1.0 - 0.7 * dark) * (0.25 + 1.1 * back) * (0.6 + 0.8 * chipTone) * (1.0 - lit);
  c *= pitShade * (1.0 - ${f(FOOT_SHADE)} + ${f(FOOT_SHADE)} * smoothstep(0.0, 0.45, at.height));

  // One mass, not a plate: bright toward the key, falling away across it to the far side.
  vec2 seen = vec2(turn.x * p.x - turn.y * p.y, turn.y * p.x + turn.x * p.y);
  float across = dot(seen, normalize(KEY_LIGHT.xy));
  c *= 0.86 + 0.42 * across - 0.16 * r * r * (1.0 - smoothstep(-0.2, 0.6, across));

  // What each mineral holds inside it.
  for (bool glass = m == ${ROCK_MINERAL.ice} && !bite; glass; glass = false) {
    // Seen through the top face, set back by its tilt: a web of old fractures and a cold bright core.
    vec2 deep = p * 0.86 + slope * 0.13;
    RockChip web = rockChip(vec2(dot(deep, vec2(-grain.y, grain.x)) * 0.6, dot(deep, grain)) * cells * 1.5 + 23.0, seed + 31u);
    float webPx = web.edge / (cells * 1.5) * sizePx;
    float webTone = mix(web.tone, web.past.z, rockAcross(webPx));
    float thread = (1.0 - smoothstep(0.3, 1.5, webPx)) * step(web.pair, 0.55) * smoothstep(0.35, 0.65, mottle);
    float node = exp(-web.joint * web.joint / 0.02);
    float heart = exp(-dot(deep, deep) / 0.34);
    c += hot * (heart * (0.1 + 0.3 * webTone) + thread * 0.45 + node * 0.4 * heart) * (1.0 - 0.75 * lit) * detail;
    // Frost: a cloudy cap where the light falls, crazed at its edge.
    float frost = smoothstep(0.42, 0.75, mottle * 0.7 + 0.45 * fineTone * along + 0.35 * dot(n.xy, KEY_LIGHT.xy));
    c = mix(c, vec3(0.42, 0.9, 1.06) * (0.35 + 0.65 * lit), frost * 0.4 * detail);
  }
  for (bool gem = m == ${ROCK_MINERAL.crystal} && !matrix && !bite; gem; gem = false) {
    // Light climbs each prism from its root and catches on flaws inside it.
    vec2 deep = p * 0.9 + slope * 0.1;
    float climb = exp(-r * r / 0.3);
    c += hot * climb * (0.18 + 0.4 * chipTone) * (1.0 - 0.6 * lit);
    vec2 dq = deep * 7.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 181u + uint(int(dc.y) + 64);
    vec2 dp = dq - dc - 0.2 - 0.6 * vec2(rockHash(seed, 12000u + did), rockHash(seed, 12600u + did));
    float spark = step(0.6, rockHash(seed, 13200u + did)) * exp(-dot(dp, dp) / 0.02);
    c += mix(hot, vec3(1.0), 0.4) * spark * (0.5 + 0.9 * climb) * detail;
  }
  for (bool gold = m == ${ROCK_MINERAL.metal} && !bite; gold; gold = false) {
    // Polished faces mirror a banded sky: hard strips of light that slide across as the block turns.
    vec2 bandAt = vec2(dot(reflect(vec3(0.0, 0.0, -1.0), n).xy, normalize(KEY_LIGHT.xy)),
                       dot(reflect(vec3(0.0, 0.0, -1.0), past).xy, normalize(KEY_LIGHT.xy))) * 1.5
      + dot(seen, vec2(0.55, -0.35)) + 0.35 * vec2(chip.tone, pastChip);
    vec2 strips = smoothstep(0.3, 0.38, bandAt) * (1.0 - smoothstep(0.72, 0.9, bandAt))
      + 0.55 * smoothstep(-0.62, -0.57, bandAt) * (1.0 - smoothstep(-0.46, -0.41, bandAt));
    float strip = mix(strips.x, strips.y, beyond);
    c = c * (0.62 + 0.3 * lit) + (ROCK_LIT[m] * 0.75 + vec3(0.16, 0.08, 0.05)) * strip * (0.35 + 0.75 * smoothstep(-0.7, 0.5, across));
    // Brushed and scored along the grain.
    vec2 brush = vec2(dot(p, grain) * 2.0, dot(p, vec2(-grain.y, grain.x)) * clamp(sizePx * 0.6, 8.0, 60.0));
    float score = rockNoise(brush, seed + 61u);
    c *= 1.0 + (score - 0.5) * 0.4 * detail;
    c += ROCK_LIT[m] * smoothstep(0.78, 0.94, score) * 0.22 * detail * (0.25 + lit);
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float dust = clamp(sizePx / ${f(L.gritPixels)}, 4.0, 72.0);
    c *= 1.0 - ROCK_GRIT[m] * (0.6 * rockNoise(p * dust, seed) + 0.4 * mottle - 0.12);
  }

  // Glass is brightest in its shell and darkest where you look down through it.
  if (m == ${ROCK_MINERAL.ice}) {
    c *= mix(0.45, 1.05, smoothstep(0.1, 0.62, length(seen - vec2(0.16, 0.2)) + 0.12 * (along - 0.5)));
  }

  // Chipped edges: a facet turned to the light shows a bright bevel; one turned away, a dark crease.
  float bevel = (1.0 - smoothstep(0.35, 1.3, chipPx)) * smoothstep(12.0, 26.0, sizePx);
  float hairs = (1.0 - smoothstep(0.2, 0.9, fineEdge)) * (ROCK_MIRROR[m] > 0.0 ? 0.15 : 0.4);
  float ridge = max(bevel, hairs);
  c = mix(c, c * 0.6, ridge * (1.0 - lit) * 0.6);
  c += mix(ROCK_LIT[m], ident, 0.6) * ridge * lit * (0.22 + 0.5 * chip.pair) * ROCK_BEVEL[m];

  // A seeded web of those edges burns: hairlines that swell to wide pools where the heat gathers.
  float pool = smoothstep(0.46, 0.76, along + 0.16 * wear + 0.35 * wearHeat);
  float share = ROCK_BURN[m] * (0.3 + 1.4 * pool) * smoothstep(8.0, 34.0, sizePx) + (m == ${ROCK_MINERAL.rubble} ? 0.14 : m == ${ROCK_MINERAL.metal} ? 0.04 : 0.24) * wear + 0.5 * wearHeat;
  for (bool fires = chip.pair < share && !matrix && !bite; fires; fires = false) {
    float widePx = ROCK_VEIN_WIDTH[m] * 3.4 / cells * (0.12 + 1.5 * pool * pool) * sizePx;
    float joint = exp(-chip.joint * chip.joint / 0.035);
    widePx *= 1.0 + 1.3 * joint;
    float drawn = max(widePx, 0.9);
    float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, chipPx)) * min(1.0, 0.3 + widePx / drawn);
    float spill = exp(-chipPx / (drawn * 1.6 + 0.045 * sizePx));
    float power = ROCK_VEIN[m] * (0.35 + 0.85 * pool) * (1.0 + 0.5 * wear + 0.6 * wearHeat);
    g_seam = max(g_seam, (mix(hot, vec3(1.0, 0.78, 0.36) * max(hot, vec3(0.6)), core * core * (0.35 * pool + 0.5 * joint)) * 1.5 * core + hot * spill * 0.42 * pool) * power);
  }

  c *= 1.0 - ${f(L.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 1.5 : 1.0);

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * g_cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * exp(-(g_joint * g_joint + g_near * g_near) / 0.0016);
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (g_dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L.hairFromPixels)}, ${f(L.hairFullPixels)}, sizePx);
  c += (g_seam * bead + hot * g_hair * fine * (0.55 + 0.6 * lit)) * inside * (1.0 - 0.65 * dark);

  for (bool worn = wear > 0.0 || wearHeat > 0.0; worn; worn = false) {
    // Cracks tear across the faces from the struck side, ragged, widest near it. What shows in
    // them is the mineral's own: molten rock, white crazed ice, torn bright metal, leaking light.
    vec2 rag = vec2(rockNoise(p * 7.0, seed + 41u), rockNoise(p * 7.0 + 19.0, seed + 42u)) - 0.5;
    vec2 crack = rockCrack(p + rag * 0.1, seed);
    float gash = clamp(wear * 1.5 + wearHeat, 0.0, 1.0);
    if (m == ${ROCK_MINERAL.ice}) {
      // Ice crazes: a white web spreads through it and the glass behind goes blind with frost.
      float crazed = max(1.0 - smoothstep(0.2, 1.5, chipPx), (1.0 - smoothstep(0.1, 1.0, fineEdge)) * 0.8);
      float blind = gash * smoothstep(0.25, 0.8, 0.5 * mottle + 0.35 * chip.tone + 0.45 * gash);
      c = mix(c, vec3(0.36, 0.62, 0.72) * (0.35 + 0.75 * lit), blind * 0.62);
      c += vec3(0.62, 0.86, 0.95) * crazed * gash * 0.6;
    }
    if (m == ${ROCK_MINERAL.metal}) {
      // Gold dents: hammered dishes with a bright near lip and a dark far wall.
      vec2 dq = p * 2.3 + 11.0;
      vec2 dc = floor(dq);
      uint did = uint(int(dc.x) + 64) * 211u + uint(int(dc.y) + 64);
      vec2 dd = dq - dc - 0.35 - 0.3 * vec2(rockHash(seed, 14000u + did), rockHash(seed, 14400u + did));
      float bowl = 0.2 + 0.14 * rockHash(seed, 14800u + did);
      float inner = (1.0 - smoothstep(bowl * 0.8, bowl, length(dd))) * step(rockHash(seed, 15200u + did), gash * 1.1);
      float tilt = dot(vec2(turn.x * dd.x - turn.y * dd.y, turn.y * dd.x + turn.x * dd.y) / bowl, normalize(KEY_LIGHT.xy));
      c *= 1.0 - inner * (0.35 + 0.5 * clamp(tilt, -0.4, 1.0));
      c += ROCK_LIT[m] * inner * smoothstep(0.2, 0.9, -tilt) * 0.75;
    }
    if (crack.y > 0.5) {
      float open = gash * smoothstep(0.3, 0.7, along + 0.3 * wear);
      float widthPx = ${f(L.crackWidth)} * (0.25 + 1.5 * open) * (m == ${ROCK_MINERAL.rubble} ? 2.0 : 1.0) * sizePx;
      float drawn = max(widthPx, 1.0);
      float d = crack.x * sizePx;
      float core = (1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.6, d)) * min(1.0, widthPx + 0.25);
      float lip = exp(-d * d / (drawn * drawn * 5.0));
      c *= 1.0 - 0.75 * lip * open;
      if (m == ${ROCK_MINERAL.metal}) {
        c = mix(c, ROCK_DEEP[m] * 0.35, core * open);
        c += ROCK_LIT[m] * open * smoothstep(drawn * 0.5, drawn * 0.5 + 0.8, d) * (1.0 - smoothstep(drawn * 0.5 + 0.8, drawn * 0.5 + 2.4, d)) * 0.9;
        c += hot * wearHeat * core;
      } else {
        c += hot * ${f(L.crackGain)} * (1.0 + 0.7 * wearHeat) * open * (core + 0.3 * lip) * inside;
      }
    }
  }
  if (torn > 0.0) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.0, ${f(L.biteDepth)}, at.height);
    float ember = rockNoise(p * 6.0, seed + 51u);
    c = mix(c, ROCK_DEEP[m] * 0.8 + c * 0.3 + hot * ${f(L.biteGlow)} * depth * depth * (0.25 + 0.9 * ember), torn);
  }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.07) * (0.35 + 0.5 * mottle);

  // The rim: the edge of the mass catches the key, wide and hot there, gone on the far side.
  vec2 o = seen / max(r, 1e-4);
  float toKey = smoothstep(0.05, 0.95, dot(o, normalize(KEY_LIGHT.xy)));
  float fromRim = max(at.rim, 0.0);
  float wide = (0.035 + 0.13 * toKey) * (0.55 + 0.9 * along);
  float line = exp(-fromRim / wide) * (0.35 + 0.65 * smoothstep(0.1, 0.9, facing + 0.35 * chipTone));
  float lip = (1.0 - smoothstep(0.6, 1.7, fromRim * sizePx)) * 0.8;
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (1.0 - 0.7 * dark);
  c += blazing * 0.8;
  // Opposite it, a breath of the light the floor throws back.
  float toFloor = smoothstep(0.3, 1.0, dot(o, RIM_DIRECTION));
  c += hot * toFloor * exp(-fromRim / 0.05) * 0.22 * (1.0 - 0.6 * dark);

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + g_seam * smoothstep(0.7, 1.6, max(g_seam.r, g_seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + 0.4 * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (scorch > 0.0) {
    vec2 pit = hit;
    float q = dot(p - pit, p - pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-q / ${f(L.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L.scorchGain)} * exp(-q / ${f(L.scorchSize)});
  }
  vec3 thrown = burstLight(world, between, at.height * size) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * (0.3 + 0.9 * shade) * ${f(L.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The struck face jumps, the blow's light rakes the faces turned toward it, the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    if (at.index == struckPlane) { thrown += blaze * ${f(L.flashGain)} * flash * (0.3 + 1.1 * shade) * (0.55 + 0.45 * r); }
    vec3 toward = vec3(hit * ${f(L.spillOut)} - p, ${f(L.spillHeight)} - at.height * 0.5);
    float far = length(toward);
    vec3 local = normalize(vec3(-slope, 1.0));
    float spill = max(dot(local, toward / far), 0.0) * exp(-far * far / ${f(L.spillReach * L.spillReach)});
    thrown += blaze * spill * ${f(L.spillGain)} * flash * (1.0 - 0.45 * lit) * (0.35 + 0.8 * shade);
    float wide = max(1.0, size / ${f(L.spotFullSize)});
    float q = dot(p - hit, p - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L.spotGain)} * (exp(-q / ${f(L.spotCore)}) + 0.35 * exp(-q / ${f(L.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  vec3 filled = c + thrown;
  float before = max(c.r, max(c.g, c.b));
  float after = max(filled.r, max(filled.g, filled.b));
  c = filled * min(1.0, max(before, ${f(L.thrownPeak)}) / max(after, 1e-4)) + contact;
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
uniform vec2 u_reach;      // ahead, behind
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
	var ROCK_ROW = `layout(location = 0) in vec4 i_a; // x, y, size, angle
layout(location = 1) in vec4 i_b; // form row, seed, flash, alpha
layout(location = 2) in vec4 i_c; // damage, hit x, hit y, squash
layout(location = 3) in vec4 i_d; // mineral, core glow, lift, heat
layout(location = 4) in vec4 i_e; // struck x, struck y (first blow), scorch, contact
// Rock-local to world. Pressed flatter along the blow: only ever inward.
vec2 rockWorld(vec2 local) {
  vec2 pressed = local - i_c.yz * dot(local, i_c.yz) * i_c.w;
  float c = cos(i_a.w);
  float s = sin(i_a.w);
  return i_a.xy + vec2(c * pressed.x - s * pressed.y, s * pressed.x + c * pressed.y) * i_a.z;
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
flat out ivec2 v_form; // form row, and whether its outline is whole
flat out float v_alpha;
flat out vec2 v_cast; // rock-local offset of the cast shadow
out vec2 v_local;
void main() {
  float c = cos(i_a.w);
  float s = sin(i_a.w);
  vec2 thrown = u_shadowDir * (i_d.z + ${glslFloat(ROCK_SHADOW.reach)});
  v_form = ivec2(int(i_b.x + 0.5), i_c.x < ${glslFloat(ROCK_FIRST_BITE)} ? 1 : 0);
  v_alpha = i_b.w;
  v_cast = vec2(c * thrown.x + s * thrown.y, -s * thrown.x + c * thrown.y);
  v_local = rockCorner() * (${glslFloat(ROCK_SHADOW.spread + ROCK_SHADOW.soft)} + length(thrown));
  gl_Position = clipAt(rockWorld(v_local), 0.0);
}`;
	var ROCK_SHADOW_FRAGMENT = `${HEADER}
uniform highp sampler2D u_forms;
flat in ivec2 v_form;
flat in float v_alpha;
flat in vec2 v_cast;
in vec2 v_local;
out vec4 outColor;
${ROCK_FORM_GLSL}
void main() {
  float contact = ${glslFloat(ROCK_SHADOW.contact)} * (1.0 - smoothstep(${glslFloat(ROCK_SHADOW.core * ROCK_SHADOW.spread)}, ${glslFloat(ROCK_SHADOW.spread)}, length(v_local - v_cast * 0.3)));
  // Only the ring its outline falls in needs the outline: inside it is dark, outside clear.
  vec2 at = v_local - v_cast;
  float from = length(at);
  float dark = from > ${glslFloat(1 + ROCK_SHADOW.soft)} ? 0.0 : 1.0;
  if (dark > 0.0 && from > (v_form.y == 1 ? ${glslFloat(.84 - ROCK_SHADOW.soft)} : ${glslFloat(.5 - ROCK_SHADOW.soft)})) {
    dark = smoothstep(${glslFloat(-ROCK_SHADOW.soft)}, ${glslFloat(ROCK_SHADOW.soft)}, rockOutline(v_form.x, at));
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
flat out int v_struckPlane;
flat out vec4 v_turn; // cos, sin of the rock's angle, then of its grain
out vec2 v_local;
out vec2 v_world;
${FACET_HASH_GLSL}
${ROCK_HASH_GLSL}
${ROCK_FORM_GLSL}
void main() {
  float grain = rockHash(uint(i_b.y), 151u) * 3.14159265;
  v_turn = vec4(cos(i_a.w), sin(i_a.w), cos(grain), sin(grain));
  v_a = i_a;
  v_b = i_b;
  v_c = i_c;
  v_d = i_d;
  v_e = i_e;
  v_struckPlane = i_b.z > 0.0 ? rockShape(int(i_b.x + 0.5), i_c.yz * (i_e.w - 0.06)).index : -1;
  v_local = rockCorner() * (1.0 + u_pixel / max(i_a.z, 1e-3));
  v_world = rockWorld(v_local);
  gl_Position = clipAt(v_world, (i_d.z + 0.3) * i_a.z);
}`;
	var ROCK_FRAGMENT = `${HEADER}
uniform highp sampler2D u_forms;
flat in vec4 v_a;
flat in vec4 v_b;
flat in vec4 v_c;
flat in vec4 v_d;
flat in vec4 v_e;
flat in int v_struckPlane;
flat in vec4 v_turn;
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
  float sizePx = v_a.z / u_pixel;
  vec4 lit = rockPixel(int(v_b.x + 0.5), v_local, v_turn, sizePx, int(v_d.x + 0.5), uint(v_b.y),
                       v_c.x, clamp(v_d.w, 0.0, 1.0), v_d.y, v_b.z, v_c.yz * (v_e.w - 0.05),
                       v_struckPlane, v_e.z, v_e.xy, v_world, v_a.z);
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
    haze *= mix(1.0, mix(${glslFloat(RIBBON_LOOK.billowFloor)}, ${glslFloat(RIBBON_LOOK.billowGain)}, smoothstep(0.28, 0.68, gas)), v_gas.y);
    core *= mix(1.0, 0.45 + 1.1 * gas, v_gas.y);
  }
  vec3 hue = v_color.rgb / max(max(v_color.r, max(v_color.g, v_color.b)), 1e-3);
  vec3 hot = mix(hue, ${glslVec3(RIBBON_LOOK.core)}, smoothstep(${glslFloat(RIBBON_LOOK.whiteFrom)}, 1.0, v_heat));
  vec3 c = (v_color.rgb * haze * ${glslFloat(RIBBON_LOOK.hazeGain)} + hot * core * ${glslFloat(RIBBON_LOOK.coreGain)}) * v_color.a;
  outColor = vec4(c, 0.0);
}`;
	/**
	* The floor's surge field: one soft swell per instance, gathered with a MAX blend into a target
	* `FLOOR_SURGE.divisor` times smaller than the canvas. Light in rgb, height in alpha.
	*/
	var SURGE_VERTEX = `${HEADER}
uniform vec4 u_view; // centre x, y, 2 * zoom / width, -2 * zoom / height
layout(location = 0) in vec4 i_place; // x, y, radius, height
layout(location = 1) in vec4 i_light;
out vec2 v_at;
flat out vec4 v_swell;
void main() {
  v_at = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 4.4 - 2.2;
  v_swell = vec4(i_light.rgb, i_place.w / ${glslFloat(FLOOR_SURGE.heightUnit)});
  gl_Position = vec4((i_place.xy + v_at * i_place.z - u_view.xy) * u_view.zw, 0.0, 1.0);
}`;
	var SURGE_FRAGMENT = `${HEADER}
in vec2 v_at;
flat in vec4 v_swell;
out vec4 outColor;
void main() {
  // A gaussian that reaches exactly zero at the quad's edge.
  outColor = v_swell * max(0.0, (exp(-dot(v_at, v_at)) - 0.0079) / 0.9921);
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
  v_uv = a_corner;
  v_color = p_c;
  v_kind = p_d;
  v_progress = progress;
  gl_Position = clipAt(position + axis * a_corner.x * extent.x + side * a_corner.y * extent.y, 12.0);
}`;
	var PARTICLE_FRAGMENT = `${HEADER}
in vec2 v_uv;
flat in vec4 v_color;
flat in vec4 v_kind;
in float v_progress;
flat in float v_stretch;
out vec4 outColor;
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
      floorColor = shadeRelief(relief, ground, u_dustScale.x, u_dustScale.y, n);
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
	// ../base/src/rendering/scene/shipLight.ts
	/**
	* How a crew hull takes light, beyond the shared rig in `shading.ts`. The hull is
	* the richest, highest-contrast thing on screen, so it gets a wide value range of
	* its own: a strong key, a cool fill in the pilot's color that keeps the shaded side
	* readable, and a warm kicker low on the side away from the key that cuts the outline
	* out of the teal floor. Enamel, steel, ceramic and glass each throw the lights back in
	* their own way (`GLEAM`), so the materials part by their highlights and not only by tone.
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
		panel: .44,
		/** How white the one livery stripe, the hull numbers and the pilot's own marking are painted. */
		livery: .74,
		liveryPaint: [
			.82,
			.83,
			.82
		],
		/** The pilot's colour in that pale paint, so a marking belongs to its hull and never reads as a blank block. */
		liveryCrew: .34,
		/** How far worn edges chip through to bare steel. */
		wear: .62,
		/** Canopy glass: near black, with a little of the pilot's colour deep in it. */
		glass: [
			.1,
			.24,
			.42
		],
		/** How far a hull's paint is pushed from grey: enamel, not pastel. */
		vivid: 1.42,
		/** How far the hull's broad form (its blurred height) turns each face, so pods read as volumes. */
		form: 1,
		/** Sky light on a face turned down and on one turned up. */
		ambientLow: [
			.03,
			.044,
			.08
		],
		ambientHigh: [
			.21,
			.26,
			.37
		],
		/**
		* The fill: cool light from the side away from the key, part of it the pilot's own color, that
		* no roll takes away. The shaded half of a hull goes deep and cool, never black. `fillBase` is
		* what it finds to light on even the darkest part, `fillWrap` how much reaches a face turned
		* straight up.
		*/
		fill: [
			.3,
			.5,
			1
		],
		fillCrew: .55,
		fillGain: .68,
		fillWrap: .26,
		fillBase: .055,
		/**
		* Lit paint brightens freely up to the knee, then levels off at the ceiling: a level ship's
		* enamel stays its pilot's colour, and only edges, glints and pale parts come near white.
		*/
		paintKnee: .4,
		paintCeiling: .85,
		/** The same ceiling for everything that is not crew paint: steel, ceramic, stripes. */
		bareCeiling: .98,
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
		rollFloor: .4,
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
		muzzleWash: .2,
		/** Light the world's own fires (a furnace, a rock bursting) find on a hull: its paint's share, and any part's. */
		burstBase: 1.9,
		/** How far each face leans out from the hull's middle for that light, so only the near side takes it. */
		burstLean: 1.2,
		burstWash: .14,
		/** A blow flares the struck side in the paint's own color, with a hot spot where it landed. */
		blow: [
			1,
			.78,
			.5
		],
		blowGain: 1.9,
		blowWash: .06,
		blowSpot: [
			1,
			.5,
			.16
		],
		blowSpotGain: .7
	};
	/**
	* How each material throws the key back, over its diffuse tone.
	* Enamel: a soft sheen under a clear coat that mirrors the key as a crisp patch round one tight
	* glint. Steel: brushed along the hull, so its light draws out into streaks fore and aft, warm on
	* the key's side and cool on the fill's, in the metal's own tint. Satin black: a wide low sheen that shows the shape of dark machinery.
	* Matte ceramic: a broad bloom of light and no glint. Glass has its own branch in the shader.
	*/
	var GLEAM = {
		/** Share of its diffuse light polished steel gives up to those streaks. */
		steelDark: .62,
		coatSheen: [22, .17],
		coatGlint: [260, 1.1],
		/** The clear coat mirrors the key's own panel: a patch with a crisp edge, this far round its middle. */
		coatPanel: [
			.86,
			.91,
			.24
		],
		steelAlong: .62,
		steelAcross: .16,
		steelGain: 1.35,
		steelCool: [
			.34,
			.5,
			.78
		],
		satin: [12, .13],
		matte: [7, .1]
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
				.088,
				.098,
				.128
			],
			crew: .09,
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
				.19,
				.205,
				.245
			],
			crew: .08,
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
	/** Unit direction toward the fill, in screen axes: low, straight across from the key. */
	var FILL_LIGHT = (() => {
		const planar = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
		const length = Math.hypot(1, .55);
		return [
			-KEY_LIGHT[0] / planar / length,
			-KEY_LIGHT[1] / planar / length,
			.55 / length
		];
	})();
	(() => {
		const length = Math.hypot(FILL_LIGHT[0], FILL_LIGHT[1], FILL_LIGHT[2] + 1);
		return [
			FILL_LIGHT[0] / length,
			FILL_LIGHT[1] / length,
			(FILL_LIGHT[2] + 1) / length
		];
	})();
	/** The shader's half of `GLEAM`: `streak` 0..1 is the grain of the brush at this pixel. */
	var GLEAM_GLSL = `
const float STEEL_DARK = ${glslFloat(GLEAM.steelDark)};
float brushed(vec3 n, vec3 h) {
  float up = dot(n, h);
  if (up <= 0.0) { return 0.0; }
  float along = h.x - up * n.x;
  float across2 = max(0.0, 1.0 - up * up - along * along);
  return exp(-(along * along / ${glslFloat(GLEAM.steelAlong ** 2)} + across2 / ${glslFloat(GLEAM.steelAcross ** 2)}) / (up * up));
}
vec3 hullGleam(vec3 n, vec3 key, vec3 keyHalf, vec3 fillHalf, vec3 eye, float m, float bare, vec3 base, float streak, float shadow) {
  vec3 white = vec3(1.0, 0.95, 0.87);
  float shine = max(dot(n, keyHalf), 0.0);
  vec3 steel = vec3(0.0);
  if (m == ${MESH_MATERIAL.metal}.0 || bare > 0.0) {
    float grain = 0.45 + 1.1 * streak;
    vec3 tint = 0.35 + base * 1.3;
    steel = (white * brushed(n, keyHalf) * shadow + ${glslVec3(GLEAM.steelCool)} * brushed(n, fillHalf))
      * tint * grain * ${glslFloat(GLEAM.steelGain)};
  }
  if (m == ${MESH_MATERIAL.metal}.0) { return steel; }
  vec3 own = white * shadow;
  if (isCrewPaint(m)) {
    own *= pow(shine, ${glslFloat(GLEAM.coatSheen[0])}) * ${glslFloat(GLEAM.coatSheen[1])} + pow(shine, ${glslFloat(GLEAM.coatGlint[0])}) * ${glslFloat(GLEAM.coatGlint[1])}
      + smoothstep(${glslFloat(GLEAM.coatPanel[0])}, ${glslFloat(GLEAM.coatPanel[1])}, dot(reflect(-eye, n), key)) * ${glslFloat(GLEAM.coatPanel[2])};
  } else if (m == ${MESH_MATERIAL.ceramic}.0) {
    own *= pow(shine, ${glslFloat(GLEAM.matte[0])}) * ${glslFloat(GLEAM.matte[1])};
  } else {
    own *= pow(shine, ${glslFloat(GLEAM.satin[0])}) * ${glslFloat(GLEAM.satin[1])};
  }
  return mix(own, steel, bare);
}`;
	/**
	* Heat stain on bare metal round a bell, by how much of the bell's light reaches it (0..1):
	* straw, then bronze, violet and steel blue, and sooted at the lip. `HEAT_STAIN_GLSL` is the
	* same ramp.
	*/
	var HEAT_STAIN = {
		from: .34,
		full: .6,
		depth: .66,
		/** Bell light over which the stain turns from straw to violet, blue and last soot. */
		toViolet: [.52, .68],
		toBlue: [.68, .82],
		toSoot: [.84, .98],
		straw: [
			.7,
			.54,
			.3
		],
		violet: [
			.42,
			.29,
			.46
		],
		blue: [
			.25,
			.36,
			.6
		],
		soot: [
			.17,
			.16,
			.17
		]
	};
	var HEAT_STAIN_GLSL = `
vec3 heatStain(vec3 base, float near) {
  vec3 stain = mix(${glslVec3(HEAT_STAIN.straw)}, ${glslVec3(HEAT_STAIN.violet)}, smoothstep(${HEAT_STAIN.toViolet.map(glslFloat).join(", ")}, near));
  stain = mix(stain, ${glslVec3(HEAT_STAIN.blue)}, smoothstep(${HEAT_STAIN.toBlue.map(glslFloat).join(", ")}, near));
  stain = mix(stain, ${glslVec3(HEAT_STAIN.soot)}, smoothstep(${HEAT_STAIN.toSoot.map(glslFloat).join(", ")}, near));
  return mix(base, stain, ${glslFloat(HEAT_STAIN.depth)} * smoothstep(${glslFloat(HEAT_STAIN.from)}, ${glslFloat(HEAT_STAIN.full)}, near));
}`;
	/**
	* The lit cockpit under the glass: a warm lamp over the seat on the center line, in the kit's
	* outline units, with the pilot's pale helmet in the middle of it.
	*/
	var CABIN = {
		/** x, y, and reach of the lamp. */
		seat: {
			scout: [
				.33,
				0,
				.17
			],
			hauler: [
				-.03,
				0,
				.17
			]
		},
		lamp: [
			1,
			.52,
			.18
		],
		gain: .85,
		helmet: [
			.66,
			.7,
			.74
		],
		/** The helmet's radius as a share of the lamp's reach. */
		helmetSize: .21
	};
	var BLOW_SIDE = {
		from: -.1,
		full: .7,
		flat: .45
	};
	var BLOW_GLSL = `
float blowShare(vec2 at, vec2 toward, vec2 lean) {
  return smoothstep(${glslFloat(BLOW_SIDE.from)}, ${glslFloat(BLOW_SIDE.full)}, dot(at, toward))
    * mix(${glslFloat(BLOW_SIDE.flat)}, 1.0, max(dot(lean, toward), 0.0));
}`;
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
	// ../base/src/rendering/scene/shipDetail.ts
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
			guns: [1, -1].map((side) => lamp(f + ahead, (p - inboard) * side, reach)),
			seat: lamp(...CABIN.seat[kitId])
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
			out[i + 3] = 255 * wear;
		}
		return tone;
	}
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
layout(location = 6) in vec4 i_g; // wing marking, bearing of the last blow, 0, engine level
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
flat out vec3 v_fill;
flat out vec2 v_struck;
out vec2 v_out;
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
  v_fill = toModel(${glslVec3(FILL_LIGHT)}, litBank, i_a.w);
  v_struck = vec2(cos(i_g.y), sin(i_g.y));
  v_out = p.xy;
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
flat in vec3 v_fill;
flat in vec2 v_struck; // unit world direction from the hull's centre to the last blow
in vec2 v_out;         // place on the banked hull, world axes, model units
flat in vec3 v_eye;
flat in float v_rim;
flat in float v_roll;
uniform sampler2D u_surface; // open sky, edge wear, height, coverage
uniform sampler2D u_lamps;   // groove slope x, y, bell light, gun light
uniform sampler2D u_detail;  // tone, pale marking, callsign marking, grain
uniform vec4 u_markBox;      // where the pilot's marking goes on each side, model x0, y0, x1, y1
uniform vec3 u_cabin;        // the seat under the glass: model x, y and its lamp's reach
uniform float u_fine;        // 0..1: how much of the fine marking this hull is drawn large enough to show
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${ENAMEL_GLSL}
${HULL_PART_GLSL}
${CREW_PAINT_GLSL}
${GLEAM_GLSL}
${HEAT_STAIN_GLSL}
${PILOT_MARK_GLSL}
${CARGO_GLSL}
${PAINT_GLSL}
${VIVID_GLSL}
${SCORCH_GLSL}
${BURST_LIGHT_GLSL}
${BLOW_GLSL}
/** The shade other parts cast here: walk the height map toward the key light. */
float keyShadow(vec3 p) {
  float shade = 0.0;
  float step = 0.016;
  float t = 0.016;
  for (int i = 0; i < 13; i++) {
    vec3 q = p + v_key * t;
    vec4 s = textureLod(u_surface, mapUv(q.xy), 2.0);
    shade = max(shade, smoothstep(0.004, 0.03 + t * 0.2, s.b * HEIGHT_RANGE * s.a - q.z));
    t += step;
    step *= 1.13;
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
  // A hull drawn small shows its big colour blocks and lets the fine print go, before it can shimmer.
  vec4 detail = texture(u_detail, uv, (1.0 - u_fine) * 1.6);
  float fine = 0.4 + 0.6 * u_fine;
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
    base = mix(base, mix(mix(${glslVec3(SHIP_LIGHT.liveryPaint)}, v_identity.rgb, ${glslFloat(SHIP_LIGHT.liveryCrew)}), vec3(0.95, 0.6, 0.12), detail.b), pale);
    ceiling = mix(ceiling, ${glslFloat(SHIP_LIGHT.bareCeiling)}, pale);
    base *= 1.0 + (detail.r * 2.0 - 1.0) * ${glslFloat(SHIP_LIGHT.panel)} * fine;
    base *= 1.0 - 0.26 * clamp(1.0 - surface.g * 2.0, 0.0, 1.0);
  }
  base = m == ${MESH_MATERIAL.metal}.0 ? heatStain(base, lamps.b) : base;
  // Paint and ceramic chip to bare steel along worn edges, where the grain runs thin, and scorch by the bells.
  float bare = 0.0;
  if (metal < 0.5 && glass < 0.5 && !lamp) {
    bare = ${glslFloat(SHIP_LIGHT.wear)} * smoothstep(0.3, 0.75, surface.g * 2.0 - 1.0 + (detail.a - 0.5) * 1.5);
    base = mix(base, heatStain(vec3(0.44, 0.46, 0.5), lamps.b), bare);
    base *= 1.0 - 0.42 * smoothstep(0.5, 0.95, lamps.b);
  }
  // Lost hull is burnt into the plating, with the last of the heat round the edge of each burn.
  float burn = lamp ? 0.0 : hullScorch(v_local.xy, v_cargo.w);
  base *= 1.0 - ${glslFloat(SCORCH_DEPTH)} * burn;
  gloss *= 1.0 - burn;
  emissive += vec3(1.0, 0.36, 0.08) * burn * (1.0 - burn) * 2.2 * v_cargo.w;
  float open = surface.r;
  vec3 n = normalize(v_normal);
  n = normalize(n + vec3((lamps.rg * 2.0 - 1.0) * 1.6 * fine * ${glslFloat(SHIP_LIGHT.panel)} * (1.0 - glass) + formSlope(v_local.xy) * ${glslFloat(SHIP_LIGHT.form)}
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
  vec3 color = paintShoulder(base * light * (1.0 - STEEL_DARK * metal), ceiling);
  // The fill reaches where the key cannot, in cool light tinted by the pilot's colour.
  float fill = ${glslFloat(SHIP_LIGHT.fillGain)} * mix(${glslFloat(SHIP_LIGHT.fillWrap)}, 1.0, max(dot(n, v_fill), 0.0)) * (0.4 + 0.6 * exposure) * (0.3 + 0.7 * open);
  color += (base + ${glslFloat(SHIP_LIGHT.fillBase)}) * mix(${glslVec3(SHIP_LIGHT.fill)}, v_identity.rgb, ${glslFloat(SHIP_LIGHT.fillCrew)}) * fill;
  // Each material's own highlight slides over the plating as the ship turns and banks.
  color += hullGleam(n, v_key, h, normalize(v_fill + v_eye), v_eye, m, bare, base, mix(0.5, detail.a, fine), shadow) * exposure * (1.0 - glass) * (1.0 - burn);
  vec3 mirror = surroundings(reflect(-v_eye, n)) * open * mix(0.2, 1.0, smoothstep(0.0, 0.5, lambert)) * exposure;
  float fresnel = pow(1.0 - facing, 4.0);
  color += mirror * mix(vec3(0.05 + 0.3 * fresnel) * gloss, base * 0.7, metal);
  // Canopy: near-black glass that glows where the key light passes through it to the far side,
  // under a crisp-edged patch of mirrored sky and one hot glint in it. The patch covers the side
  // toward the key, so it slides across the glass as the hull turns and banks.
  if (glass > 0.5) {
    float key = dot(reflect(-v_eye, n), v_key);
    float through = smoothstep(0.75, -0.25, dot(n, v_key));
    float sky = smoothstep(0.2, 0.26, key) * (0.3 + 0.9 * smoothstep(0.2, 0.95, key));
    float glint = smoothstep(0.9, 0.95, key);
    // The cockpit is lit: a warm lamp over the seat, and the pilot's helmet in it.
    vec2 seat = (v_local.xy - u_cabin.xy) / u_cabin.z;
    float lampLight = exp(-dot(seat, seat) * 1.6) * clamp(v_look.z / ${glslFloat(ENGINE_IDLE_GLOW)}, 0.0, 1.0);
    float r = length(seat) / ${glslFloat(CABIN.helmetSize)};
    float edge = max(fwidth(r), 0.08);
    float helmet = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
    float visor = helmet * smoothstep(0.2, 0.55, seat.x / ${glslFloat(CABIN.helmetSize)});
    vec3 inside = mix(${glslVec3(CABIN.lamp)}, ${glslVec3(CABIN.helmet)} * (1.1 - 0.6 * r * r), helmet);
    inside = mix(inside, v_identity.rgb * 0.35, visor);
    color = mix(${glslVec3(SHIP_LIGHT.glass)}, v_identity.rgb * v_identity.rgb, 0.3) * (0.16 + 0.34 * through)
      + inside * lampLight * ${glslFloat(CABIN.gain)} * (1.0 - 0.6 * sky)
      + mirror * (0.14 + 0.7 * fresnel)
      + (vec3(0.42, 0.62, 0.8) * sky + vec3(1.0, 0.97, 0.92) * 1.6 * glint) * (0.4 + 0.6 * shadow) * 0.85 + emissive * 0.4;
  } else {
    color += emissive;
  }
  // The hull's own fire: hot spill round the bells that dies with the throttle, and the guns' flash.
  float bells = pow(lamps.b, 1.4) * v_pilot.w;
  // An idling engine lights its plating in the pilot's colour; a hot bell, in its own.
  float bellHeat = max(0.0, (v_look.z - ${glslFloat(ENGINE_IDLE_GLOW)}) / ${glslFloat(1 - ENGINE_IDLE_GLOW)});
  vec3 flame = mix(v_identity.rgb, ${glslVec3(SHIP_LIGHT.bellHot)}, clamp(lamps.b * 1.3, 0.0, 1.0) * bellHeat);
  // Firelight is strong enough to show its own colour on any paint: teal glows amber, not green.
  vec3 warmed = mix(base, vec3(dot(base, vec3(0.3, 0.5, 0.2))), 0.75);
  color += flame * bells * (${glslFloat(SHIP_LIGHT.bellWash)} + ${glslFloat(SHIP_LIGHT.bellGain)} * warmed) * (0.3 + 0.7 * open);
  color += ${glslVec3(SHIP_LIGHT.muzzle)} * lamps.a * v_cargo.z * (${glslFloat(SHIP_LIGHT.muzzleWash)} + ${glslFloat(SHIP_LIGHT.muzzleGain)} * base);
  // The world's fires, a furnace or a rock bursting, light the plating turned toward them.
  color += burstLight(v_world, normalize(v_worldNormal + vec3(v_out * ${glslFloat(SHIP_LIGHT.burstLean)}, 0.0)), 0.0) * (base * ${glslFloat(SHIP_LIGHT.burstBase)} + ${glslFloat(SHIP_LIGHT.burstWash)});
  // A thin crew-colored rim on faces that turn away from the eye.
  color += v_identity.rgb * fresnel * 0.12 * v_rim * open;
  // A blow flares the struck side alone, so the hull keeps its shading and its pilot's colour.
  float blow = v_look.y * v_look.y;
  if (blow > 0.0) {
    float side = blowShare(v_out, v_struck, normalize(v_worldNormal).xy);
    vec2 at = v_out - v_struck * 0.8;
    color += blow * (${glslVec3(SHIP_LIGHT.blow)} * side * (${glslFloat(SHIP_LIGHT.blowWash)} + ${glslFloat(SHIP_LIGHT.blowGain)} * base)
      + ${glslVec3(SHIP_LIGHT.blowSpot)} * ${glslFloat(SHIP_LIGHT.blowSpotGain)} * exp(-dot(at, at) * 9.0));
  }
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
	// ../base/src/rendering/gl/heroHulls.ts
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
	/**
	* A hull this many canvas pixels across starts to show its lettering, rivets and panel lines, and
	* from `full` shows them all; a smaller one keeps its big blocks of colour clean.
	*/
	var FINE_DETAIL = {
		from: 110,
		full: 250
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
				"u_cabin",
				"u_fine",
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
				const { kitId } = model.ship;
				const [x0, y0, x1, y1] = PILOT_MARKS.box[kitId];
				const [seatX, seatY, seatReach] = CABIN.seat[kitId];
				const unit = model.sourceScale;
				gl.uniform3f(u.u_cabin, seatX * unit, seatY * unit, seatReach * unit);
				gl.uniform1f(u.u_fine, fineShare(this.sides[i]));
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
	/** 0..1 how much of the fine marking a hull `side` canvas pixels across has room to show. */
	function fineShare(side) {
		return Math.max(0, Math.min(1, (side - FINE_DETAIL.from) / (FINE_DETAIL.full - FINE_DETAIL.from)));
	}
	/** x, y, reach of up to `HERO_LAMPS` lights, zero where unused. */
	function lampRows(lamps) {
		if (lamps.length > 3) throw new Error(`A hull's maps hold 3 lights a kind, got ${lamps.length}`);
		const rows = /* @__PURE__ */ new Float32Array(9);
		lamps.forEach((lamp, i) => {
			rows.set(lamp, i * 3);
		});
		return rows;
	}
	// ../base/src/rendering/gl/glSceneRenderer.ts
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
			gl.bufferData(gl.ARRAY_BUFFER, capacity.rocks * 20 * 4, gl.DYNAMIC_DRAW);
			this.rockArray = this.instanceArray(this.rockBuffer, 20, 5, 0, null);
			this.formTexture = owner.texture(493, rockForms.slots, gl.RGBA32F);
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
			gl.bufferData(gl.ARRAY_BUFFER, capacity.surges * 8 * 4, gl.DYNAMIC_DRAW);
			this.surgeArray = this.instanceArray(this.surgeBuffer, 8, 2, 0, null);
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
			gl.uniform2f(lu.u_reach, focus.ahead, focus.behind);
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
			const floats = 1972;
			gl.bindTexture(gl.TEXTURE_2D, this.formTexture);
			for (let slot = 0; slot < rockForms.slots; slot++) if (rockForms.changedSince(slot, this.formVersion)) {
				gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, slot, 493, 1, gl.RGBA, gl.FLOAT, rockForms.row(slot));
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
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.rocks, 0, frame.rockCount * 20);
				stats.uploadedBytes += frame.rockCount * 20 * 4;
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
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.surges, 0, frame.surgeCount * 8);
				stats.uploadedBytes += frame.surgeCount * 8 * 4;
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
	// ../base/shared/shipUtilities.ts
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
	// ../base/src/entities/ship/cruiseMotion.ts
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
	// ../base/src/rendering/scene/shipScene.ts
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
	* Crew identity in light: a soft rim in the crew colour on the lit side of the
	* outline, and a faint pool on the floor. The local hull carries the brightest
	* of both, so it wins where the crew overlaps. Neither may outshine the plating: the hull is read by its model.
	*/
	var CREW_LIGHT = {
		local: {
			rim: 3,
			underglow: .62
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
		/** The burst's light on everything near it, from this far out on the struck side: reach and place per hull radius, strength. */
		lightReach: 4,
		lightOut: 1.25,
		light: .8,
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
		/** Sample life at idle and at full thrust, seconds. */
		minLife: .2,
		maxLife: .5,
		/** How much faster the gas leaves the bell while riding a contour at full bonus speed. */
		boostSpeed: .3,
		/**
		* Share of the ship's own drift the exhaust keeps. Little: the gas lies where it was blown, so
		* the plume draws out behind a cruising ship and a turn leaves its arc in the world.
		*/
		carry: .15,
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
		lip: .34,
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
		flameReach: 2.3,
		/** How deep the standing shock diamonds cut into the hot core. */
		shockDepth: .78,
		/** How far the flame pinches in and dims between two diamonds. */
		shockPinch: .34,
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
		turnShorten: .25,
		/** Embers thrown out of each bell per second at full thrust, and how many times that in a full bank. */
		embersPerSecond: 8,
		emberTurnBoost: .8,
		/** Engine level a spool-up must cross to throw an ignition puff from the bells. */
		ignitePuffAt: .35,
		/** That relight also kicks the flame: how much wider and longer it burns at first, and how fast it settles. */
		kick: 1.1,
		kickMs: 170,
		/** An idling engine still burns this low, in the pilot's own colour: a ship at rest is never dead. */
		idle: .14,
		/** The bells soak up heat as fast as this and give it back slower: orange for about half a second. */
		soakMs: 90,
		coolMs: 230,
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
		fallMs: 110,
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
	var KIT_WEIGHT = {
		scout: {
			bore: [
				.165,
				.12,
				.12
			],
			exhaust: 6.4,
			shocks: 4,
			wobble: .15,
			recoil: .24,
			recoilMs: 65,
			focus: 1.16,
			flash: .72,
			tongue: .13
		},
		hauler: {
			bore: [.25, .25],
			exhaust: 4.7,
			shocks: 3,
			wobble: .5,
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
	/**
	* The fitted drive's plume, so a refit reads in flight: the Torch burns a
	* long, narrow, white-hot jet; the Vane thrusters a short, broad wash; the
	* Kestrel the stock ribbon. Scales apply to sample life, plume width, exhaust
	* speed and the bell's halo; `heat` mixes the flame toward white at full thrust.
	*/
	var ENGINE_PLUME = {
		"engine-torch": {
			life: 1.55,
			width: .7,
			speed: 1.5,
			halo: 1.35,
			heat: .55
		},
		"engine-vane": {
			life: .7,
			width: 1.45,
			speed: .75,
			halo: .85,
			heat: 0
		}
	};
	var STOCK_PLUME = {
		life: 1,
		width: 1,
		speed: 1,
		halo: 1,
		heat: 0
	};
	var PLUME_WHITE = [
		1,
		.97,
		.9
	];
	/** A heading jump larger than this in one frame is a respawn or correction, not a turn. */
	var MAX_TURN_STEP = 1;
	/** Speed (world units per frame) that counts as full cruise for a teammate's engines. */
	var CRUISE_SPEED = SHIP.MAX_VELOCITY * .45;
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
	/** `nozzle` starts each bell's gas at its own billow, so parallel plumes never break up in step. */
	function createTrail(nozzle) {
		return {
			samples: new Float64Array(ENGINE_TRAIL.maxSamples * SAMPLE),
			head: 0,
			count: 0,
			lastX: NaN,
			lastY: NaN,
			idle: true,
			flicker: 1,
			billow: nozzle * 7.3
		};
	}
	/**
	* Width of a sample along its life: a flame as wide as the bell that necks down over the hot
	* core, then gas that spreads as it cools. The ribbon's ends are closed by `endTaper`.
	*/
	function plumeShape(progress, cooled, shocks) {
		const flame = Math.max(0, 1 - cooled);
		const tongue = Math.min(1, .5 + .5 * Math.sqrt(cooled / .16));
		const pinch = 1 - ENGINE_TRAIL.shockPinch * shockAt(cooled, shocks) * flame;
		return (.6 + .7 * flame ** 1.3 + ENGINE_TRAIL.spread * progress ** 1.2) * tongue * pinch;
	}
	/** 0..1 how far a ribbon has opened `reach` world units from one of its free ends. */
	function endTaper(reach, length, hullRadius) {
		const over = Math.min(ENGINE_TRAIL.taper * hullRadius, ENGINE_TRAIL.taperShare * length);
		const t = over > 0 ? Math.min(1, reach / over) : 1;
		return t * (2 - t);
	}
	/** 0..1 how deep between two shock diamonds the flame is, `cooled` of the way down its core. */
	function shockAt(cooled, shocks) {
		return .5 - .5 * Math.cos(cooled * shocks * 2 * Math.PI);
	}
	/** Heat of the core along its life: white at the bell, with standing shock diamonds as it cools. */
	function plumeHeat(cooled, shocks) {
		if (cooled >= 1) return 0;
		return (1 - cooled) ** .9 * (1 - ENGINE_TRAIL.shockDepth * shockAt(cooled, shocks));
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
		* motion preferences), `blowFrom` only when it lost health: the canvas bearing toward what
		* hit it, NaN when nothing is there.
		*/
		emitHull(frame, input, dtMs, nowMs, still, blowFrom) {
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
			pose.heat = easeToward(pose.heat, pose.engine, dt, pose.engine > pose.heat ? ENGINE_TRAIL.soakMs : ENGINE_TRAIL.coolMs);
			const look = CREW_LOOK[crew];
			const light = CREW_LIGHT[crew];
			const utility = ship.kitId === "hauler" ? haulerUtilityOf(ship) : null;
			const mesh = shipMesh(ship.kitId, utility, ship.loadout);
			const lost = ship.maxHealth > 0 ? 1 - Math.max(0, ship.health) / ship.maxHealth : 0;
			this.takeHit(frame, pose, ship, dt, blowFrom);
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
			const fire = Math.max(ENGINE_TRAIL.idle, pose.engine) * ignition;
			if (fire > 0) {
				const behind = ENGINE_TRAIL.floorBehind * ship.r;
				const glow = this.glow;
				for (const c of CHANNELS) glow[c] = color[c] + (ENGINE_TRAIL.sheath[c] - color[c]) * ENGINE_TRAIL.floorWarmth * pose.heat;
				pushFloorLight(frame, drawX - forwardX * behind, drawY - forwardY * behind, {
					color: glow,
					reach: ENGINE_TRAIL.floorReach * ship.r,
					intensity: ENGINE_TRAIL.floorLight * fire * blaze * (1 + pose.kick)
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
				struck: pose.struck,
				glow: (ENGINE_IDLE_GLOW + (1 - ENGINE_IDLE_GLOW) * pose.heat) * ignition,
				bank: pose.bank,
				lift: .5,
				depthBias: isLocal ? 30 : 0,
				spread,
				rim: light.rim * Math.max(.25, ignition),
				hero: true,
				mark: input.mark,
				engine: Math.max(fire, .4 * pose.heat * ignition) * blaze,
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
					heat: 0,
					health: ship.health,
					hurt: 0,
					struck: 0,
					recoil: 0,
					muzzle: 0,
					trails: KIT_WEIGHT[ship.kitId].bore.map((_, nozzle) => createTrail(nozzle)),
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
		takeHit(frame, pose, ship, dtMs, blowFrom) {
			const blow = ship.maxHealth > 0 ? (pose.health - ship.health) / ship.maxHealth : 0;
			pose.health = ship.health;
			pose.hurt *= Math.exp(-dtMs / HULL_HIT.flashMs);
			const { x, y } = ship.position;
			const carryX = ship.velocity.x * GAME.FPS;
			const carryY = ship.velocity.y * GAME.FPS;
			if (blow > 0) {
				const force = Math.min(1, blow / HULL_HIT.heavy);
				pose.hurt = Math.max(pose.hurt, .55 + .45 * force);
				const bearing = blowFrom(ship);
				pose.struck = Number.isNaN(bearing) ? -ship.angle : bearing;
				const sparks = Math.round(HULL_HIT.sparks * (.35 + .65 * force));
				for (let i = 0; i < sparks; i++) {
					const out = pose.struck + (this.random() - .5) * 2.4;
					const speed = ship.r * HULL_HIT.sparkSpeed * (.4 + this.random());
					const from = ship.r * .75;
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
			pushBurstLight(frame, x + Math.cos(pose.struck) * ship.r * HULL_HIT.lightOut, y + Math.sin(pose.struck) * ship.r * HULL_HIT.lightOut, ship.r * HULL_HIT.lightReach, HULL_HIT.light * pose.hurt * pose.hurt, HIT_SPARK);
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
			const level = Math.max(ENGINE_TRAIL.idle, pose.engine) * ignition;
			const dt = dtMs / 1e3;
			const boost = contourSpeedStrength(ship) * level;
			const turning = Math.min(1, Math.abs(pose.bank) / SHIP_BANK.maxRadians);
			const plume = ENGINE_PLUME[ship.loadout.engine] ?? STOCK_PLUME;
			const life = (ENGINE_TRAIL.minLife + (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level) * plume.life * (1 - ENGINE_TRAIL.turnShorten * turning * turning);
			const ignite = level >= ENGINE_TRAIL.ignitePuffAt && pose.lastLevel < ENGINE_TRAIL.ignitePuffAt;
			pose.lastLevel = level;
			pose.kick = ignite ? 1 : pose.kick * Math.exp(-dtMs / ENGINE_TRAIL.kickMs);
			const kick = 1 + ENGINE_TRAIL.kick * pose.kick;
			const flame = this.flame;
			for (const c of CHANNELS) {
				const hue = identity[c] + (CONTOUR_BOOST_LIGHT[c] - identity[c]) * boost * BOOST_TINT_MAX;
				flame[c] = hue + (PLUME_WHITE[c] - hue) * plume.heat * level;
			}
			const tint = this.tint;
			for (const c of CHANNELS) tint[c] = flame[c];
			const grey = ENGINE_TRAIL.tintGrey * Math.min(...tint);
			const full = Math.max(...tint) - grey;
			for (const c of CHANNELS) tint[c] = ((tint[c] - grey) / full) ** ENGINE_TRAIL.tintPower;
			const exhaust = weight.exhaust * ship.r * (.12 + .88 * level) * (1 + ENGINE_TRAIL.boostSpeed * boost) * plume.speed * kick;
			const running = dt > 0 && ignition > 0;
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
						r: flame[0] + (ENGINE_TRAIL.sheath[0] - flame[0]) * pose.heat,
						g: flame[1] + (ENGINE_TRAIL.sheath[1] - flame[1]) * pose.heat,
						b: flame[2] + (ENGINE_TRAIL.sheath[2] - flame[2]) * pose.heat,
						a: (.34 + .3 * level) * ignition,
						kind: PARTICLE_KIND.glow,
						drag: 0,
						seed: this.random()
					});
				}
				if (running) {
					const rate = ENGINE_TRAIL.embersPerSecond * (1 + ENGINE_TRAIL.emberTurnBoost * turning);
					if (this.random() < rate * pose.engine * ignition * dt) this.ember(frame, ship, bellX, bellY, exhaust);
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
				this.ribbon(frame, trail, tint, ship.r, running, weight, pose.heat);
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
		ribbon(frame, trail, tint, hullRadius, lit, weight, hot) {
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
					const weave = weight.wobble * Math.sin(s[o + 4] * ENGINE_TRAIL.wobbleRate) * s[o + 6] * progress * progress;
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
				this.knot(this.knotA, s, k, knots, tint, hullRadius, lit, weight.shocks, hot);
				this.knot(this.knotB, s, k + 1, knots, tint, hullRadius, lit, weight.shocks, hot);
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
		knot(out, samples, k, knots, tint, hullRadius, lit, shocks, hot) {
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
			const width = samples[o + 6] * plumeShape(progress, cooled, shocks) * open;
			const bend = ENGINE_TRAIL.bendShare * this.bendRadius(k, knots);
			out.halfWidth = Math.min(width, Math.max(bend, ENGINE_TRAIL.bendFloor * width));
			out.heat = plumeHeat(cooled, shocks) * (.35 + .65 * hot);
			const heat = hot * Math.max(0, 1 - cooled / ENGINE_TRAIL.lip);
			const own = 1 - heat * heat;
			out.r = Math.min(1, tint[0] * own + ENGINE_TRAIL.sheath[0] * heat);
			out.g = Math.min(1, tint[1] * own + ENGINE_TRAIL.sheath[1] * heat);
			out.b = Math.min(1, tint[2] * own + ENGINE_TRAIL.sheath[2] * heat);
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
			const size = ship.r * .34;
			frame.particles.spawn({
				x,
				y,
				vx: carryX + backX * ship.r * 2,
				vy: carryY + backY * ship.r * 2,
				t0: frame.time,
				life: .2,
				size0: size,
				size1: size * 1.9,
				r: flame[0],
				g: flame[1],
				b: flame[2],
				a: .85,
				kind: PARTICLE_KIND.glow,
				drag: 5,
				seed: this.random()
			});
			for (let i = 0; i < 9; i++) {
				const turn = (this.random() - .5) * 1.3;
				const speed = ship.r * (5 + this.random() * 7);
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
					yields: 0,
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
		return {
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
