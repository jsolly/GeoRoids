// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __esmMin = (fn, res, err) => () => {
	if (err) throw err[0];
	try {
		return fn && (res = fn(fn = 0)), res;
	} catch (e) {
		throw err = [e], e;
	}
};
var __exportAll = (all, flags) => {
	let target = Object.setPrototypeOf({}, null);
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!(flags & 1)) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return flags & 2 ? target : Object.preventExtensions(target);
};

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

/**
* Shared iso-contour terrain tunables. Client render and server ship physics
* both read these so every player in a room gets the same contours and the same current.
*/
var TERRAIN = {
	DEFAULT_SEED: 8306717,
	/** Height samples across the arena diameter for marching squares. */
	GRID_SIZE: 224,
	/** Fixed levels keep each visible rail stable across camera patches. */
	CONTOUR_INTERVAL: .08,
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
	GRADIENT_EPS: 6,
	/** Sparse contours keep ordinary handling; tight contours reach the full speed bonus. */
	TRAVEL_FLAT_GRADIENT: 2e-4,
	TRAVEL_STEEP_GRADIENT: .0025,
	/** Maximum extra cruise speed when following a contour in either direction. */
	CONTOUR_SPEED_BONUS: 1.15,
	/** Maximum time to shed the full contour bonus after turning across the grain. */
	CONTOUR_RELEASE_SECONDS: .35,
	/** Below this, contour-laser ticks stay off (flat spawn saddle stays quiet). */
	CONTOUR_LASER_MIN_GRAD: 45e-5
};

/**
* Client presentation constants. Gameplay rules the server also enforces live in
* shared/constants/gameplay.ts.
*/
var TOUCH = {
	PHONE_MAX_WIDTH: 500,
	PHONE_LANDSCAPE_MAX_HEIGHT: 430,
	PHONE_LANDSCAPE_MAX_WIDTH: 1e3,
	TABLET_MIN_SIDE: 820
};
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
var VISUAL = {
	SHIP_STROKE_WIDTH: 1.25,
	SHIP_GLOW: 1.25,
	LASER_STROKE_WIDTH: 16,
	LASER_CORE_WIDTH: 3.5,
	LASER_CORE_COLOR: "#FFF8E1",
	LASER_LENGTH: 14,
	LASER_TRAIL_LENGTH: 0,
	LASER_EXPLODE_RADIUS: 10,
	LASER_GLOW: 2,
	LASER_HIT_TICKS: 4,
	HEALTH_CAPSULE_HEIGHT: 1.5,
	BOUNDARY_STROKE_WIDTH: 1.25,
	BOUNDARY_GLOW: 1.25,
	ROID_STROKE_COLOSSAL: 2.5,
	ROID_STROKE_LARGE: 2,
	ROID_STROKE_MEDIUM: 1.5,
	ROID_STROKE_SMALL: 1.25,
	ROID_GLOW: 2.25,
	ROID_INNER_SCALE: .46,
	ROID_SHATTER_MS: 280,
	ROID_SHATTER_SPREAD: 1.8,
	/** Short furnace-intake smoke; same budget as a laser shatter's hit ticks. */
	ROID_FURNACE_SMOKE_WISPS: 4,
	THRUSTER_STROKE_WIDTH: 1.25,
	THRUSTER_GLOW: 2.25,
	THRUSTER_LENGTH_RATIO: .68,
	THRUSTER_FLICKER_RATIO: .4,
	THRUSTER_CORE_RATIO: .42,
	THRUSTER_FLICKER_MS: 50,
	FURNACE_STROKE_WIDTH: 1.25,
	FURNACE_GLOW: 1.4,
	FURNACE_FLAME_STROKE_WIDTH: 2,
	FURNACE_FLAME_GLOW: 3.75,
	EXPLOSION_STROKE_WIDTH: 1.25,
	EXPLOSION_SPREAD_RATIO: 2.05,
	EXPLOSION_SPARKS: 8,
	EXPLOSION_RING_RATIO: 2.35,
	LOOT_STROKE_WIDTH: 2,
	LOOT_GLOW: 2,
	/** Tap canister aura is slightly larger than its stroke. */
	TAP_LOOT_GLOW: 2.5,
	TAP_LOOT_PULSE_MS: 1200,
	LOOT_UNDERSTROKE: 3.5,
	LOOT_SHARD_INNER: .42,
	LOOT_SHARD_DENSE_INNER: .68,
	/** Positive screen-space radius keeps tiny world drops visible at deep zoom. */
	LOOT_MIN_SCREEN_PX: 5,
	HUD_INSET: 16,
	NAME_LABEL_FONT: "600 12px Inter, system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif",
	CONTOUR_STROKE_WIDTH: 1,
	CONTOUR_ALPHA: .28,
	CONTOUR_INDEX_ALPHA: .42,
	CONTOUR_INDEX_EVERY: 3,
	CONTOUR_LASER_LENGTH: 20,
	CONTOUR_LASER_STROKE_WIDTH: 2,
	CONTOUR_LASER_ALPHA: .5
};
var AUDIO = {
	FALLBACK_MAX_DISTANCE: 1200,
	MIN_IN_VIEWPORT_VOLUME: .2
};
var LOG_LEVEL_NAMES = [
	"error",
	"warn",
	"info",
	"debug"
];
var LOGGING = {
	FORWARD_TO_SERVER: true,
	WRITE_TO_CONSOLE: true
};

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
/** Highlight compression shared by the GL composite and the Canvas twin. */
function tonemapShoulder(value) {
	const knee = SHADING.shoulderKnee;
	return value < knee ? value : knee + (1 - knee) * (1 - Math.exp(-(value - knee) / (1 - knee)));
}
var CHANNELS$2 = [
	0,
	1,
	2
];
/** Light one face. The GLSL `shadeFacet` in `SHADING_GLSL` is the same expression. */
function shadeFacet(input, out) {
	const { nx, ny, nz } = input;
	const lambert = Math.max(nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2], 0);
	const specular = Math.max(nx * HALF_VECTOR[0] + ny * HALF_VECTOR[1] + nz * HALF_VECTOR[2], 0) ** (SHADING.specularExponent + SHADING.specularExponentPerGloss * input.gloss) * (SHADING.specularBase + SHADING.specularPerGloss * input.gloss);
	const planar = Math.hypot(nx, ny);
	const side = planar > 1e-4 ? Math.max(nx / planar * RIM_DIRECTION[0] + ny / planar * RIM_DIRECTION[1], 0) : 0;
	const rim = input.edge ** 3 * (SHADING.rimFloor + SHADING.rimSide * side * side * side) * (.4 + .6 * (1 - nz)) * input.rimStrength;
	const flash = input.flash * input.flash;
	const occlusion = 1 - SHADING.edgeOcclusion * input.edge * input.edge;
	for (const channel of CHANNELS$2) {
		const ambient = SHADING.ambientLow[channel] + (SHADING.ambientHigh[channel] - SHADING.ambientLow[channel]) * Math.max(nz, 0);
		const rimColor = input.identity[channel] + (1 - input.identity[channel]) * SHADING.rimWhiteMix;
		const specularColor = SHADING.specularColor[channel] + (input.identity[channel] * SHADING.metalSpecularGain - SHADING.specularColor[channel]) * input.metal;
		out[channel] = input.base[channel] * (ambient + lambert * SHADING.diffuse) * occlusion + specular * specularColor + rimColor * rim + input.emissive[channel] + flash * SHADING.flashColor[channel] * (2.4 + lambert);
	}
	return out;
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
	sideY: .05
};
/** Strobe phase (share of a period) of a beacon at model lateral position `y`. */
function beaconPhase(y) {
	return y > BEACON.sideY ? 0 : y < -BEACON.sideY ? .5 : .25;
}
/** Beacon brightness 0..1 at `time` seconds; `BEACON_GLSL` is the same expression. */
function beaconStrobe(time, phase) {
	const cycle = time / BEACON.periodS + phase;
	const t = (cycle - Math.floor(cycle)) * BEACON.periodS;
	const level = t < BEACON.flashS ? 1 : Math.exp(-(t - BEACON.flashS) / BEACON.decayS);
	return BEACON.floor + (1 - BEACON.floor) * level;
}
var BEACON_GLSL = `
float beaconPhase(vec3 p) {
  return p.y > ${glslFloat(BEACON.sideY)} ? 0.0 : (p.y < ${glslFloat(-BEACON.sideY)} ? 0.5 : 0.25);
}
float beaconStrobe(float time, float phase) {
  float t = fract(time / ${glslFloat(BEACON.periodS)} + phase) * ${glslFloat(BEACON.periodS)};
  float level = t < ${glslFloat(BEACON.flashS)} ? 1.0 : exp(-(t - ${glslFloat(BEACON.flashS)}) / ${glslFloat(BEACON.decayS)});
  return ${glslFloat(BEACON.floor)} + ${glslFloat(1 - BEACON.floor)} * level;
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
	paintPower: 1.7,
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
	/** Beacons: the crew colour lifted toward white, bright enough to bloom at the flash. */
	beaconWhite: .35,
	beaconGain: 3.2,
	/** An empty cargo cell: a crew-tinted steel hatch, darker than the frames round it. */
	cargoTint: [
		.3,
		.33,
		.38
	],
	cargoMix: .52,
	cargoTone: .8,
	cargoGloss: .9,
	/** Callsign enamel: the pilot's callsign color laid on as paint (`accentPaint` colors it). */
	accentPower: 1.5,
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
/**
* Base color, gloss and emissive light of one face, from its mesh material and
* the instance's identity color. `glow` scales emissive parts (engines idle low).
* `GLSL resolveSurface` in `MATERIAL_GLSL` is the same mapping.
*/
function resolveSurface(material, jitter, identity, albedo, gloss, glow, out) {
	const tone = SHADING.facetJitterFloor + jitter;
	for (const c of CHANNELS$2) {
		const id = identity[c];
		if (material === 1) {
			out.base[c] = (id + (MATERIAL_LOOK.panelTint[c] - id) * MATERIAL_LOOK.panelMix) * tone;
			out.emissive[c] = 0;
		} else if (material === 2) {
			out.base[c] = MATERIAL_LOOK.glassBase[c] * tone;
			out.emissive[c] = id * MATERIAL_LOOK.glassGlow * glow;
		} else if (material === 3) {
			out.base[c] = 0;
			out.emissive[c] = (id * MATERIAL_LOOK.emissiveGain + MATERIAL_LOOK.emissiveLift) * glow;
		} else if (material === 4) {
			out.base[c] = (id + (MATERIAL_LOOK.metalTint[c] - id) * MATERIAL_LOOK.metalMix) * tone;
			out.emissive[c] = 0;
		} else if (material === 5) {
			out.base[c] = 0;
			out.emissive[c] = id * MATERIAL_LOOK.trimGain * Math.min(1, glow * MATERIAL_LOOK.trimGlowScale);
		} else if (material === 6) {
			out.base[c] = id ** MATERIAL_LOOK.paintPower * albedo * tone;
			out.emissive[c] = 0;
		} else if (material === 7) {
			out.base[c] = 0;
			out.emissive[c] = (id + (1 - id) * MATERIAL_LOOK.beaconWhite) * MATERIAL_LOOK.beaconGain * Math.min(1, glow * MATERIAL_LOOK.trimGlowScale);
		} else if (material === 8) {
			out.base[c] = (id + (MATERIAL_LOOK.cargoTint[c] - id) * MATERIAL_LOOK.cargoMix) * MATERIAL_LOOK.cargoTone;
			out.emissive[c] = 0;
		} else if (material === 9) {
			out.base[c] = id ** MATERIAL_LOOK.accentPower * tone;
			out.emissive[c] = 0;
		} else if (material === 10) {
			out.base[c] = (id + (MATERIAL_LOOK.ceramicTint[c] - id) * MATERIAL_LOOK.ceramicMix) * tone;
			out.emissive[c] = 0;
		} else if (material === 11) {
			out.base[c] = MATERIAL_LOOK.emberColor[c] * .12;
			out.emissive[c] = MATERIAL_LOOK.emberColor[c] * MATERIAL_LOOK.emberGain * glow;
		} else if (material === 12) {
			out.base[c] = id * albedo * MATERIAL_LOOK.seamShade;
			out.emissive[c] = 0;
		} else if (material === 13) {
			out.base[c] = MATERIAL_LOOK.liveryBase[c] * tone;
			out.emissive[c] = 0;
		} else {
			out.base[c] = id * albedo * tone;
			out.emissive[c] = 0;
		}
	}
	out.gloss = material === 1 ? MATERIAL_LOOK.panelGloss : material === 2 ? MATERIAL_LOOK.glassGloss : material === 4 ? MATERIAL_LOOK.metalGloss : material === 6 || material === 13 ? MATERIAL_LOOK.paintGloss : material === 8 ? MATERIAL_LOOK.cargoGloss : material === 9 ? MATERIAL_LOOK.accentGloss : material === 10 || material === 11 ? MATERIAL_LOOK.ceramicGloss : material === 12 ? 0 : gloss;
	return out;
}
/**
* Paint an enamel panel (`MESH_MATERIAL.accent`) in the pilot's callsign color, so two
* teammates in the same sky-blue crew paint read apart by their hulls alone.
* `GLSL accentPaint` is the same rule.
*/
function accentPaint(accent, jitter, out) {
	for (const c of CHANNELS$2) out.base[c] = accent[c] ** MATERIAL_LOOK.accentPower * (SHADING.facetJitterFloor + jitter);
}
/**
* Light a cargo cell (`MESH_MATERIAL.cargo`) as a gold crate once the hold's
* `fill` (0..1) passes its place in the fill order (`order`, its tone fraction).
* `lamp` scales the crate's glow: 1 normally, pulsing while the hold is full.
* `GLSL fillCargoCell` is the same rule.
*/
function fillCargoCell(order, fill, lamp, out) {
	if (fill > order) {
		for (const c of CHANNELS$2) {
			out.base[c] = CARGO_CRATE.base[c] * CARGO_CRATE.baseGain;
			out.emissive[c] = CARGO_CRATE.base[c] * CARGO_CRATE.glow * lamp;
		}
		out.gloss = CARGO_CRATE.gloss;
	}
	return out;
}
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
    emissive = mix(identity, vec3(1.0), ${glslFloat(MATERIAL_LOOK.beaconWhite)})
      * ${glslFloat(MATERIAL_LOOK.beaconGain)} * min(1.0, glow * ${glslFloat(MATERIAL_LOOK.trimGlowScale)});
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
var ACCENT_GLSL = `
vec3 accentPaint(vec3 accent, float jitter) {
  return pow(accent, vec3(${glslFloat(MATERIAL_LOOK.accentPower)})) * (${glslFloat(SHADING.facetJitterFloor)} + jitter);
}`;
var CARGO_GLSL = `
void fillCargoCell(float order, float fill, float lamp, inout vec3 base, inout float surfaceGloss,
                   inout vec3 emissive) {
  if (fill > order) {
    base = ${glslVec3(CARGO_CRATE.base)} * ${glslFloat(CARGO_CRATE.baseGain)};
    emissive = ${glslVec3(CARGO_CRATE.base)} * ${glslFloat(CARGO_CRATE.glow)} * lamp;
    surfaceGloss = ${glslFloat(CARGO_CRATE.gloss)};
  }
}`;
/** Crew hulls: teal for the local pilot, sky blue for teammates, green for AI Workers. */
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
		identity: hexToRgb("#65D6A4"),
		gloss: .8,
		albedo: .74
	}
};

/**
* The contour floor's look, shared by the WebGL2 backend and the Canvas 2D twin.
*
* - The floor is lit terrain: a relief shaded from the same heights the contours
*   are marched from. Each terrain patch bakes its heights, slopes and cavities
*   once (`floorReliefFor`); the GL composite shades that relief per pixel from a
*   smooth (B-spline) reconstruction and the 2D twin per sample, with one model
*   (`shadeRelief`): a hypsometric tint (indigo basins, navy flanks, teal-grey
*   ridges), slope light from the objects' key light with a warm lift on slopes
*   facing it and a cool fill in their shadows, soft occlusion in hollows and
*   where lines bunch, and violet haze pooling in the basins.
* - Contour ink climbs from deep blue in valleys to pale teal on ridges; every
*   fifth (index) line is half again as heavy, and a faint glowless hairline runs
*   halfway between each pair of levels. Widths are CSS pixels, so lines stay
*   crisp at every zoom and device pixel ratio. Ink on a slope facing the key
*   light reads brighter than ink on its shadowed side.
* - The ink is dim until something lights it: ships, rocks and hearths are floor
*   lights that lift nearby lines toward full in their own color, pool a soft
*   ground glow that rakes across the relief (slopes facing the light catch it,
*   their backs stay dark) and cast a contact shadow (`FLOOR_LIGHT`).
* - Contour lock lights the ridden level in the pilot's color around the ship
*   on the frame the lock lands, sends a pulse running out along the rail, and
*   fades over a short release when the lock lets go.
* - Star dust lies deep under the floor and scrolls at `STAR_DUST.parallax` of
*   the camera's motion, so fast and slow flight read differently.
*/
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
		.036,
		.02,
		.084
	],
	flank: [
		.016,
		.042,
		.104
	],
	high: [
		.05,
		.122,
		.162
	],
	/** Height at which the tint is ~76% of the way from the middle to an extreme. */
	elevationScale: .32,
	/** How much of a terrace's tint follows its own level rather than the height under the point. */
	terrace: .7,
	/** How much the broad slopes are steepened before they meet the key light. */
	exaggeration: 170,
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
	/** Below this slope (height per world unit) terraces are too far apart to cast steps. */
	stepSlope: 15e-5,
	/** Cavity: a sample this far (in height) under its neighbourhood's mean is fully occluded. */
	cavityScale: .09,
	/** Neighbourhood half width, in samples, the cavity is measured against. */
	cavityRadius: 5,
	/** How dark a full cavity gets, and how much a crest (the opposite) lifts toward the ridge tint. */
	cavityShade: .5,
	crestLift: .3,
	/** Haze: world size of its largest wisps, coverage threshold and peak strength. */
	hazeScale: 2600,
	hazeFrom: .38,
	hazeTo: .8,
	hazeStrength: .15,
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
	ambient: .3,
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
		shadow: 2.6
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
		shadow: 1.4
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
var FLAT = [
	0,
	0,
	1
];
/**
* How much more (or less) light a face with normal `n` catches from a light
* `dx`, `dy` away from it (light minus point) and `lift` above the floor, than a
* flat face would.
*/
function reliefCatch(n, dx, dy, lift) {
	const facing = Math.max(0, n[0] * dx + n[1] * dy + n[2] * lift) / lift;
	return 1 + (Math.min(FLOOR_LIGHT.reliefMax, facing) - 1) * FLOOR_LIGHT.relief;
}
/**
* The floor light at a world point from `count` rows of `lights`, on a face
* with normal `normal` (flat when omitted). A light falls off as (1 - d²/R²)²
* on the ink and as its square on the ground glow, both scaled by how squarely
* the face turns toward it.
*/
function floorLightAt(lights, count, x, y, out, normal = FLAT) {
	out.gain = 0;
	out.shade = 0;
	for (let c = 0; c < 3; c++) {
		out.tint[c] = 0;
		out.ground[c] = 0;
	}
	for (let i = 0; i < count; i++) {
		const o = i * 8;
		const dx = x - lights[o];
		const dy = y - lights[o + 1];
		const d2 = dx * dx + dy * dy;
		const reach = lights[o + 2];
		const t = Math.max(0, 1 - d2 / (reach * reach));
		if (t <= 0) continue;
		const f = t * t * lights[o + 3] * reliefCatch(normal, -dx, -dy, reach * FLOOR_LIGHT.height);
		out.gain += f;
		for (let c = 0; c < 3; c++) {
			const color = lights[o + 4 + c];
			out.tint[c] = out.tint[c] + color * f;
			out.ground[c] = out.ground[c] + color * f * t * t * FLOOR_LIGHT.groundGlow;
		}
		const shadow = lights[o + 7];
		if (shadow > 0) {
			const s = Math.max(0, 1 - d2 / (shadow * shadow));
			out.shade = Math.max(out.shade, s * s);
		}
	}
	return out;
}
/** The share of its light contour ink keeps on a face with normal `n` under the key light. */
function inkKeyShade(n) {
	const facing = Math.max(0, n[0] * KEY_LIGHT[0] + n[1] * KEY_LIGHT[1] + n[2] * KEY_LIGHT[2]);
	const shadow = CONTOUR_INK.keyShadow;
	return shadow + (1 - shadow) * facing / KEY_LIGHT[2];
}
/**
* Light the ink of one contour line point: the same arithmetic as the GL line
* shader's `litInk` with its contact shadow applied. (The twin paints the
* contact shadows over the lock afterwards, as the shader applies it after
* the lock.) `keyShade` is `inkKeyShade` of the face under the point (1: flat).
* Writes into `out`, starting from the line's own ink.
*/
function litInk(ink, light, out, keyShade = 1) {
	const lift = Math.min(FLOOR_LIGHT.maxGain, FLOOR_LIGHT.ambient * keyShade + light.gain) * (1 - FLOOR_LIGHT.shadow * light.shade);
	const turn = light.gain > 1e-4 ? Math.min(1, light.gain) * FLOOR_LIGHT.tint : 0;
	for (let c = 0; c < 3; c++) {
		const base = ink.color[c];
		const toward = turn > 0 ? light.tint[c] / light.gain : base;
		out.color[c] = base + (toward - base) * turn;
	}
	out.alpha = ink.alpha * lift;
	out.halfWidth = ink.halfWidth;
	out.glow = ink.glow;
	return out;
}
/**
* GLSL twin of `floorLightAt`, `inkKeyShade` and `litInk`; `u_lights` holds two
* vec4 per light. `floorLight` and `litInk` keep a flat face; the `On` forms
* take the relief normal under the point.
*/
var FLOOR_LIGHT_GLSL = `
uniform vec4 u_lights[${FLOOR_LIGHT.capacity * 2}];
uniform int u_lightCount;
void floorLightOn(vec2 world, vec3 n, out float gain, out vec3 tint, out vec3 ground, out float shade) {
  gain = 0.0;
  tint = vec3(0.0);
  ground = vec3(0.0);
  shade = 0.0;
  for (int i = 0; i < ${FLOOR_LIGHT.capacity}; i++) {
    if (i >= u_lightCount) { break; }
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
  floorLightOn(world, vec3(0.0, 0.0, 1.0), gain, tint, ground, shade);
}
float inkKeyShade(vec3 n) {
  return ${glslFloat(CONTOUR_INK.keyShadow)} + ${glslFloat(1 - CONTOUR_INK.keyShadow)}
    * max(0.0, dot(n, ${glslVec3(KEY_LIGHT)})) / ${glslFloat(KEY_LIGHT[2])};
}
// Lifts and tints the ink; returns how much the contact shadow keeps (1: none), which the
// caller applies after the lock, so a hull sits in a dark pocket even on its own lit rail.
float litInkOn(vec2 world, vec3 n, inout vec3 color, inout float alpha) {
  float gain;
  vec3 tint;
  vec3 ground;
  float shade;
  floorLightOn(world, n, gain, tint, ground, shade);
  float lift = min(${glslFloat(FLOOR_LIGHT.maxGain)}, ${glslFloat(FLOOR_LIGHT.ambient)} * inkKeyShade(n) + gain);
  if (gain > 1e-4) {
    color = mix(color, tint / gain, min(1.0, gain) * ${glslFloat(FLOOR_LIGHT.tint)});
  }
  alpha *= lift;
  return 1.0 - ${glslFloat(FLOOR_LIGHT.shadow)} * shade;
}
float litInk(vec2 world, inout vec3 color, inout float alpha) {
  return litInkOn(world, vec3(0.0, 0.0, 1.0), color, alpha);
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
	/** World radius (gaussian) over which a lock lights the ridden level. */
	radius: 320,
	/**
	* A tighter hot spot right under the ship: world radius and extra lock
	* strength. Kept low so the hull's silhouette and rim stay on top of the rail.
	*/
	hotRadius: 110,
	hotGain: .2,
	/** How far the lit line turns to the pilot's color, and how opaque it gets. */
	colorMix: 1,
	opacity: .95,
	/** Extra core half width (CSS px), glow radius factor and glow strength factor at full lock. */
	widen: .85,
	glowGrowth: 1.6,
	glowGain: 1.8,
	/** Above full lock (the pulse riding over the lit rail) the core runs toward white. */
	hotWhite: .3,
	/** A capture in reach breathes at this strength and rate. */
	candidate: .34,
	candidateSwing: .1,
	candidateHz: 1.1,
	/** Engage pulse: seconds, world reach, band half width and peak strength. */
	pulseSeconds: .38,
	pulseReach: 1100,
	pulseBand: 44,
	pulseGain: 1.1,
	/** A released lock fades over this long instead of snapping off. */
	releaseSeconds: .24,
	/**
	* The lock's hit under the hull (seconds and sizes in hull radii): a flash,
	* a ring snapping out, sparks thrown both ways along the rail at this speed
	* (world units per second), and a softer ring on release.
	*/
	burst: {
		flashSeconds: .12,
		flashSize: 2.6,
		ringSeconds: .34,
		ring: 6.5,
		sparks: 10,
		sparkSpeed: 420,
		releaseSeconds: .3,
		releaseRing: 4
	}
};
/**
* The lit look of a contour line at lock strength `lock` (0 off, 1 full, above
* 1 where the pulse rides over the lit rail), shared by both backends. It
* writes into `out`, starting from the line's own ink.
*/
function lockedInk(ink, lock, focusColor, out) {
	const look = CONTOUR_LOCK_LOOK;
	const lit = Math.min(1, lock);
	const hot = Math.min(1, Math.max(0, lock - 1)) * look.hotWhite;
	for (let c = 0; c < 3; c++) {
		const base = ink.color[c];
		const toward = base + (focusColor[c] - base) * lit * look.colorMix;
		out.color[c] = toward + (1 - toward) * hot;
	}
	out.alpha = ink.alpha + (look.opacity - ink.alpha) * lit;
	out.halfWidth = ink.halfWidth + look.widen * lock;
	out.glow = ink.glow * (1 + look.glowGrowth * lock);
	return out;
}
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
function hash2$1(ix, iy, seed) {
	let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed | 0;
	h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
	return ((h ^ h >>> 16) >>> 0) / 4294967296;
}
function smooth$1(t) {
	return t * t * (3 - 2 * t);
}
function valueNoise(x, y, seed) {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const fx = smooth$1(x - ix);
	const fy = smooth$1(y - iy);
	const a = hash2$1(ix, iy, seed);
	const b = hash2$1(ix + 1, iy, seed);
	const c = hash2$1(ix, iy + 1, seed);
	const d = hash2$1(ix + 1, iy + 1, seed);
	return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
/** Seeds of the haze's three octaves and of its hue drift. */
var HAZE_SEEDS = [
	20973,
	10907,
	31763,
	2910
];
/** Wispy haze density 0..1 at a world point: three octaves, folded into ridges. */
function hazeDensity(x, y) {
	const u = x / RELIEF.hazeScale;
	const v = y / RELIEF.hazeScale;
	const n = valueNoise(u, v, HAZE_SEEDS[0]) * .55 + valueNoise(u * 2.3 + 17.1, v * 2.3 - 4.7, HAZE_SEEDS[1]) * .3 + valueNoise(u * 5.1 - 9.3, v * 5.1 + 3.9, HAZE_SEEDS[2]) * .15;
	return smooth$1(Math.min(1, Math.max(0, (n - RELIEF.hazeFrom) / (RELIEF.hazeTo - RELIEF.hazeFrom))));
}
/** The relief's unit normal for a slope, steepened by `RELIEF.exaggeration`. */
function reliefNormal(sample, out) {
	const x = -sample.slopeX * RELIEF.exaggeration;
	const y = -sample.slopeY * RELIEF.exaggeration;
	const length = Math.hypot(x, y, 1);
	out[0] = x / length;
	out[1] = y / length;
	out[2] = 1 / length;
	return out;
}
var shadeNormal = [
	0,
	0,
	1
];
/**
* The terrace steps around a point: the step up (the next contour level, which
* is the drawn line uphill of it) shadows the point when that step faces away
* from the key light, and the point's own terrace edge (the line downhill of
* it) catches a lip of light when it faces the light. Distances to the two
* steps come from the height and slope. `footprint` is the world size of one
* pixel or sample: narrow features widen to it and dim in step, so they neither
* alias nor vanish.
*/
function terraceAt(sample, footprint, out) {
	const r = RELIEF;
	const steep = Math.hypot(sample.slopeX, sample.slopeY);
	out.shadow = 0;
	out.lip = 0;
	out.upX = 0;
	out.upY = 0;
	if (steep < r.stepSlope) return out;
	out.upX = sample.slopeX / steep;
	out.upY = sample.slopeY / steep;
	const level = sample.height / TERRAIN.CONTOUR_INTERVAL;
	const above = level - Math.floor(level);
	const toUp = (1 - above) * TERRAIN.CONTOUR_INTERVAL / steep;
	const toDown = above * TERRAIN.CONTOUR_INTERVAL / steep;
	const facing = out.upX * KEY_PLANAR[0] + out.upY * KEY_PLANAR[1];
	if (facing > 0) {
		const width = r.stepShadow * facing + footprint;
		const t = Math.max(0, 1 - toUp / width);
		out.shadow = t * t;
	} else {
		const width = r.lipWidth + footprint;
		const t = Math.max(0, 1 - toDown / width);
		out.lip = t * t * -facing * (r.lipWidth / width);
	}
	return out;
}
var shadeTerrace = {
	shadow: 0,
	lip: 0,
	upX: 0,
	upY: 0
};
/**
* The floor's color at world point (`x`, `y`) from its relief sample, before
* any floor light: terraces tinted by their level, broad slope light from the
* key, step shadows and lit lips, occlusion in hollows, crest lift and basin
* haze. `footprint` is the world size of one pixel or sample. `RELIEF_GLSL`'s
* `shadeRelief` is the same expression.
*/
function shadeRelief(sample, x, y, footprint, out) {
	const r = RELIEF;
	const interval = TERRAIN.CONTOUR_INTERVAL;
	const terraceHeight = (Math.floor(sample.height / interval) + .5) * interval;
	const tone = elevationTone(sample.height + (terraceHeight - sample.height) * r.terrace);
	const n = reliefNormal(sample, shadeNormal);
	const key = Math.max(0, n[0] * KEY_LIGHT[0] + n[1] * KEY_LIGHT[1] + n[2] * KEY_LIGHT[2]) / KEY_LIGHT[2];
	const step = terraceAt(sample, footprint, shadeTerrace);
	const hollow = Math.max(0, sample.cavity);
	const crest = Math.max(0, -sample.cavity);
	const occlusion = (1 - r.cavityShade * hollow) * (1 - r.stepShadowShade * step.shadow);
	const light = (r.ambient + r.direct * key) * occlusion;
	const lift = Math.max(0, key - 1) * occlusion;
	const fill = Math.max(0, 1 - key) * occlusion;
	const haze = hazeDensity(x, y) * r.hazeStrength * (r.hazeRidge + (1 - r.hazeRidge) * (1 - tone) ** 2);
	const hue = valueNoise(x / r.hazeHueScale, y / r.hazeHueScale, HAZE_SEEDS[3]);
	for (let c = 0; c < 3; c++) {
		const low = tone < .5 ? r.deep[c] : r.flank[c];
		const up = tone < .5 ? r.flank[c] : r.high[c];
		const at = tone < .5 ? tone * 2 : tone * 2 - 1;
		let albedo = low + (up - low) * at;
		albedo += (r.high[c] - albedo) * crest * r.crestLift;
		const cool = r.hazeCool[c];
		out[c] = albedo * light + r.keyLift[c] * lift + r.skyFill[c] * fill + r.lip[c] * step.lip + haze * (cool + (r.hazeWarm[c] - cool) * hue);
	}
	return out;
}
var reliefs = /* @__PURE__ */ new WeakMap();
/** Box-blur `source` (dim × dim) by `radius` samples, clamped at the edges, into `out`. */
function boxBlur(source, dim, radius, out) {
	const row = new Float32Array(dim * dim);
	const span = radius * 2 + 1;
	for (let j = 0; j < dim; j++) for (let i = 0; i < dim; i++) {
		let sum = 0;
		for (let k = -radius; k <= radius; k++) sum += source[j * dim + Math.min(dim - 1, Math.max(0, i + k))];
		row[j * dim + i] = sum / span;
	}
	for (let j = 0; j < dim; j++) for (let i = 0; i < dim; i++) {
		let sum = 0;
		for (let k = -radius; k <= radius; k++) sum += row[Math.min(dim - 1, Math.max(0, j + k)) * dim + i];
		out[j * dim + i] = sum / span;
	}
}
/** The baked relief of a patch, computed once per patch and reused while it stays current. */
function floorReliefFor(terrain) {
	const cached = reliefs.get(terrain);
	if (cached) return cached;
	const { dim, originX, originY, cell, heights } = terrain;
	if (heights.length !== dim * dim) throw new Error(`Floor relief needs ${dim * dim} heights, got ${heights.length}`);
	const mean = new Float32Array(dim * dim);
	boxBlur(heights, dim, RELIEF.cavityRadius, mean);
	const samples = new Float32Array(dim * dim * 4);
	for (let j = 0; j < dim; j++) {
		const up = Math.max(0, j - 1);
		const down = Math.min(dim - 1, j + 1);
		for (let i = 0; i < dim; i++) {
			const left = Math.max(0, i - 1);
			const right = Math.min(dim - 1, i + 1);
			const k = j * dim + i;
			const height = heights[k];
			const slopeX = (heights[j * dim + right] - heights[j * dim + left]) / ((right - left) * cell);
			const slopeY = (heights[down * dim + i] - heights[up * dim + i]) / ((down - up) * cell);
			samples[k * 4] = height;
			samples[k * 4 + 1] = slopeX * RELIEF.slopeStore;
			samples[k * 4 + 2] = slopeY * RELIEF.slopeStore;
			samples[k * 4 + 3] = Math.min(1, Math.max(-1, (mean[k] - height) / RELIEF.cavityScale));
		}
	}
	const relief = {
		samples,
		dim,
		originX,
		originY,
		cell
	};
	reliefs.set(terrain, relief);
	return relief;
}
/** The relief at a world point, filtered bilinearly between lattice samples (clamped to the patch). */
function reliefAt(relief, x, y, out) {
	const { dim, cell, samples } = relief;
	const u = Math.min(dim - 1, Math.max(0, (x - relief.originX) / cell));
	const v = Math.min(dim - 1, Math.max(0, (y - relief.originY) / cell));
	const i = Math.min(dim - 2, Math.floor(u));
	const j = Math.min(dim - 2, Math.floor(v));
	const fx = u - i;
	const fy = v - j;
	const at = (channel) => {
		const a = samples[(j * dim + i) * 4 + channel];
		const b = samples[(j * dim + i + 1) * 4 + channel];
		const c = samples[((j + 1) * dim + i) * 4 + channel];
		const d = samples[((j + 1) * dim + i + 1) * 4 + channel];
		return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
	};
	out.height = at(0);
	out.slopeX = at(1) / RELIEF.slopeStore;
	out.slopeY = at(2) / RELIEF.slopeStore;
	out.cavity = at(3);
	return out;
}
/** The twin shades this many samples per bake cell along each axis. */
var TWIN_SUBDIVISION = 2;
var shadedImages = /* @__PURE__ */ new WeakMap();
var bakeSample = {
	height: 0,
	slopeX: 0,
	slopeY: 0,
	cavity: 0
};
var bakeColor = [
	0,
	0,
	0
];
/**
* The relief shaded once per patch with `shadeRelief`, on a lattice
* `TWIN_SUBDIVISION` times as fine as the bake (relief filtered bilinearly
* between bake samples), for the Canvas 2D twin, which paints one rectangle
* per sample where the GL composite shades per pixel.
*/
function shadedReliefFor(relief) {
	const cached = shadedImages.get(relief);
	if (cached) return cached;
	const dim = (relief.dim - 1) * TWIN_SUBDIVISION + 1;
	const cell = relief.cell / TWIN_SUBDIVISION;
	const colors = new Uint8Array(dim * dim * 3);
	for (let j = 0; j < dim; j++) {
		const y = relief.originY + j * cell;
		for (let i = 0; i < dim; i++) {
			const x = relief.originX + i * cell;
			reliefAt(relief, x, y, bakeSample);
			shadeRelief(bakeSample, x, y, cell, bakeColor);
			const k = (j * dim + i) * 3;
			colors[k] = Math.round(Math.min(1, bakeColor[0]) * 255);
			colors[k + 1] = Math.round(Math.min(1, bakeColor[1]) * 255);
			colors[k + 2] = Math.round(Math.min(1, bakeColor[2]) * 255);
		}
	}
	const shaded = {
		colors,
		dim,
		originX: relief.originX,
		originY: relief.originY,
		cell
	};
	shadedImages.set(relief, shaded);
	return shaded;
}
/**
* GLSL twin of the relief: `sampleRelief` reconstructs a patch's bake at a
* world point with a cubic B-spline (four bilinear taps), so slope light has no
* seams at lattice lines; `reliefSampleNormal` and `shadeRelief` are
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
vec4 reliefTap(sampler2D bake, vec2 texel, float inverseDim) {
  vec4 s = texture(bake, texel * inverseDim);
  return vec4(s.x, s.yz / ${glslFloat(RELIEF.slopeStore)}, s.w);
}
// height, slope x, slope y (height per world unit), cavity.
vec4 sampleRelief(sampler2D bake, vec2 world, vec4 map) {
  vec2 st = (world - map.xy) * map.z;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = i - 0.5 + w1 / g0;
  vec2 h1 = i + 1.5 + w3 / g1;
  return g0.y * (g0.x * reliefTap(bake, vec2(h0.x, h0.y), map.w) + g1.x * reliefTap(bake, vec2(h1.x, h0.y), map.w))
    + g1.y * (g0.x * reliefTap(bake, vec2(h0.x, h1.y), map.w) + g1.x * reliefTap(bake, vec2(h1.x, h1.y), map.w));
}
// One bilinear tap: enough for a line fragment's normal.
vec4 sampleReliefFast(sampler2D bake, vec2 world, vec4 map) {
  return reliefTap(bake, (world - map.xy) * map.z + 0.5, map.w);
}
vec3 reliefSampleNormal(vec4 relief) {
  return normalize(vec3(-relief.yz * ${glslFloat(RELIEF.exaggeration)}, 1.0));
}
// shadow, lip, uphill x, uphill y: the GLSL twin of terraceAt.
vec4 terraceAt(vec4 relief, float footprint) {
  float steep = length(relief.yz);
  if (steep < ${glslFloat(RELIEF.stepSlope)}) { return vec4(0.0); }
  vec2 up = relief.yz / steep;
  float level = relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float above = level - floor(level);
  float toUp = (1.0 - above) * ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / steep;
  float toDown = above * ${glslFloat(TERRAIN.CONTOUR_INTERVAL)} / steep;
  float facing = dot(up, vec2(${glslFloat(KEY_PLANAR[0])}, ${glslFloat(KEY_PLANAR[1])}));
  float shadow = 0.0;
  float lip = 0.0;
  if (facing > 0.0) {
    float t = max(0.0, 1.0 - toUp / (${glslFloat(RELIEF.stepShadow)} * facing + footprint));
    shadow = t * t;
  } else {
    float width = ${glslFloat(RELIEF.lipWidth)} + footprint;
    float t = max(0.0, 1.0 - toDown / width);
    lip = t * t * -facing * ${glslFloat(RELIEF.lipWidth)} / width;
  }
  return vec4(shadow, lip, up);
}
vec3 shadeRelief(vec4 relief, vec2 world, float footprint) {
  float terraceHeight = (floor(relief.x / ${glslFloat(TERRAIN.CONTOUR_INTERVAL)}) + 0.5) * ${glslFloat(TERRAIN.CONTOUR_INTERVAL)};
  float tone = 0.5 + 0.5 * tanh(mix(relief.x, terraceHeight, ${glslFloat(RELIEF.terrace)}) / ${glslFloat(RELIEF.elevationScale)});
  vec3 n = reliefSampleNormal(relief);
  float key = max(0.0, dot(n, ${glslVec3(KEY_LIGHT)})) / ${glslFloat(KEY_LIGHT[2])};
  vec4 step = terraceAt(relief, footprint);
  float hollow = max(0.0, relief.w);
  float crest = max(0.0, -relief.w);
  float occlusion = (1.0 - ${glslFloat(RELIEF.cavityShade)} * hollow) * (1.0 - ${glslFloat(RELIEF.stepShadowShade)} * step.x);
  float light = (${glslFloat(RELIEF.ambient)} + ${glslFloat(RELIEF.direct)} * key) * occlusion;
  vec3 albedo = tone < 0.5
    ? mix(${glslVec3(RELIEF.deep)}, ${glslVec3(RELIEF.flank)}, tone * 2.0)
    : mix(${glslVec3(RELIEF.flank)}, ${glslVec3(RELIEF.high)}, tone * 2.0 - 1.0);
  albedo += (${glslVec3(RELIEF.high)} - albedo) * crest * ${glslFloat(RELIEF.crestLift)};
  float basin = 1.0 - tone;
  float haze = hazeDensity(world) * ${glslFloat(RELIEF.hazeStrength)}
    * (${glslFloat(RELIEF.hazeRidge)} + ${glslFloat(1 - RELIEF.hazeRidge)} * basin * basin);
  float hue = valueNoise(world / ${glslFloat(RELIEF.hazeHueScale)}, ${HAZE_SEEDS[3]}u);
  return albedo * light
    + ${glslVec3(RELIEF.keyLift)} * max(0.0, key - 1.0) * occlusion
    + ${glslVec3(RELIEF.skyFill)} * max(0.0, 1.0 - key) * occlusion
    + ${glslVec3(RELIEF.lip)} * step.y
    + haze * mix(${glslVec3(RELIEF.hazeCool)}, ${glslVec3(RELIEF.hazeWarm)}, hue);
}`;
/**
* Star dust: a faint sprinkle of stars deep under the floor. One cell of the
* dust lattice holds at most one star; a hash of the cell picks whether it does,
* where, how bright and how warm. The dust scrolls at `parallax` of the camera's
* motion (a point of dust at lattice position p shows at world position
* p + camera × (1 - parallax)), so the floor visibly slides over it. The GL
* composite evaluates it per pixel and the 2D twin per visible cell, from the
* same hash, so the sky costs no per-frame state and is identical on every client.
*/
var STAR_DUST = {
	/** Lattice units per cell. */
	cell: 54,
	/** How far the dust moves for each unit the camera moves (1: fixed to the floor). */
	parallax: .86,
	/**
	* Speed streaks: above `streakFrom` (world units per second of camera motion)
	* each star smears along the motion, `streakPerSpeed` world units of half
	* length per unit of speed beyond it, up to `maxStreak`, keeping its light, so
	* top-speed flight reads in the floor. A jump faster than `streakJump` (a
	* respawn or a snap) streaks nothing.
	*/
	streakFrom: 450,
	streakPerSpeed: .02,
	maxStreak: 9,
	streakJump: 6e3,
	/** Share of cells that hold a star. */
	presence: .4,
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
/** How far the dust lattice is shifted for a camera centred on `center` (world units). */
function dustShift(center) {
	return center * (1 - STAR_DUST.parallax);
}
/** The star of lattice cell (`cellX`, `cellY`), written to `out`, or false when the cell is empty. */
function dustStarAt(cellX, cellY, out) {
	const dust = STAR_DUST;
	const [present, seedX, seedY, seedBright, seedTint] = dust.seeds;
	if (hash2$1(cellX, cellY, present) >= dust.presence) return false;
	const span = 1 - 2 * dust.margin;
	out.x = (cellX + dust.margin + span * hash2$1(cellX, cellY, seedX)) * dust.cell;
	out.y = (cellY + dust.margin + span * hash2$1(cellX, cellY, seedY)) * dust.cell;
	const u = hash2$1(cellX, cellY, seedBright);
	out.brightness = dust.minBrightness + (dust.maxBrightness - dust.minBrightness) * u * u * u;
	out.radius = dust.minRadius + (dust.maxRadius - dust.minRadius) * u;
	out.warm = hash2$1(cellX, cellY, seedTint) < dust.warmShare;
	return true;
}
/**
* The half-length vector of this frame's speed streak, written to `out`, for a
* camera that moved by (`dx`, `dy`) world units in `seconds`.
*/
function dustStreak(dx, dy, seconds, out) {
	out[0] = 0;
	out[1] = 0;
	const moved = Math.hypot(dx, dy);
	if (seconds <= 0 || moved <= 1e-6) return;
	const speed = moved / seconds;
	if (speed >= STAR_DUST.streakJump) return;
	const half = Math.min(STAR_DUST.maxStreak, Math.max(0, speed - STAR_DUST.streakFrom) * STAR_DUST.streakPerSpeed);
	out[0] = dx / moved * half;
	out[1] = dy / moved * half;
}
/**
* GLSL twin of `dustStarAt`: the dust light at a world point under a camera
* centred on `center`, each star smeared along `streak` (its half-length
* vector, world units). Expects `RELIEF_GLSL` (its `cellHash`) before inclusion.
*/
var STAR_DUST_GLSL = `
// world point, camera centre, streak, world units per device pixel, world units per CSS pixel.
vec3 starDust(vec2 world, vec2 center, vec2 streak, float worldPerPixel, float worldPerCss) {
  vec2 lattice = world - center * ${glslFloat(1 - STAR_DUST.parallax)};
  ivec2 c = ivec2(floor(lattice / ${glslFloat(STAR_DUST.cell)}));
  if (cellHash(c, ${STAR_DUST.seeds[0]}u) >= ${glslFloat(STAR_DUST.presence)}) {
    return vec3(0.0);
  }
  float span = ${glslFloat(1 - 2 * STAR_DUST.margin)};
  vec2 centre = (vec2(c) + ${glslFloat(STAR_DUST.margin)}
    + span * vec2(cellHash(c, ${STAR_DUST.seeds[1]}u), cellHash(c, ${STAR_DUST.seeds[2]}u)))
    * ${glslFloat(STAR_DUST.cell)};
  float u = cellHash(c, ${STAR_DUST.seeds[3]}u);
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
  vec3 tint = cellHash(c, ${STAR_DUST.seeds[4]}u) < ${glslFloat(STAR_DUST.warmShare)}
    ? ${glslVec3(STAR_DUST.warm)} : ${glslVec3(STAR_DUST.cool)};
  return tint * (core + halo) * brightness;
}`;
/**
* Shared GLSL for the contour lock's light on one line fragment: the lock
* strength at a world point, then the same `lockedInk` the 2D twin applies.
*/
var CONTOUR_LOCK_GLSL = `
float contourLock(vec2 world, vec4 focus, vec2 pulse) {
  vec2 f = world - focus.xy;
  float r2 = dot(f, f);
  float lock = (exp(-r2 / ${glslFloat(CONTOUR_LOCK_LOOK.radius * CONTOUR_LOCK_LOOK.radius)})
    + exp(-r2 / ${glslFloat(CONTOUR_LOCK_LOOK.hotRadius * CONTOUR_LOCK_LOOK.hotRadius)})
    * ${glslFloat(CONTOUR_LOCK_LOOK.hotGain)}) * focus.z;
  if (pulse.y > 0.0) {
    float band = (sqrt(r2) - pulse.x) / ${glslFloat(CONTOUR_LOCK_LOOK.pulseBand)};
    lock += exp(-band * band) * pulse.y;
  }
  return lock;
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
	* of loading stale progress. Generation 2 is the snapshot-v4 world; every
	* generation-1 save predates it.
	*/
	generation: 2,
	spawnClusterRadius: 150,
	spawnInset: 220
};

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
var DAMAGE = {
	LASER_HIT: 25,
	ASTEROID_COLLISION: 25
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
var ROID = {
	/** Server asteroid velocity uses pixels per 60 Hz tick, unlike SPEED. */
	SERVER_VELOCITY_MAX: 4 * GAME.MOTION_SCALE,
	DRIFT_SPEED_MIN: .2 * GAME.MOTION_SCALE,
	DRIFT_SPEED_MAX: 2.4 * GAME.MOTION_SCALE,
	FAST_DRIFT_CHANCE: .07,
	/** Above the fastest ordinary drift, so streakers read as their own class. */
	FAST_DRIFT_SPEED_MIN: 3.2 * GAME.MOTION_SCALE,
	/** Radians per server frame; heavy-tailed so most rocks turn slowly. */
	SPIN_MIN: 8e-4,
	SPIN_MAX: .024,
	/** Ordinary deposits stay below the colossal class. */
	DEPOSIT_SIZE_MIN: 12,
	DEPOSIT_SIZE_MAX: 84,
	/** Above 1 favors small rocks; large ones stay common enough to fill a field. */
	DEPOSIT_SIZE_SKEW: 1.7,
	/** Drift and spin multipliers from the largest to the smallest deposit. */
	LARGE_ROCK_PACE: .6,
	SMALL_ROCK_PACE: 1.3,
	LARGE_ROCK_SPIN: .5,
	SMALL_ROCK_SPIN: 1.5,
	/** Relative outline jitter per material; crystal keeps its faceted symmetry. */
	OUTLINE_JITTER: {
		crystal: .08,
		ice: .14,
		metal: .06,
		rubble: .2
	},
	/** Up to this many vertices beyond the material's base outline. */
	EXTRA_VERTICES: {
		crystal: 0,
		ice: 2,
		metal: 2,
		rubble: 3
	},
	DEPOSIT_JAGGEDNESS: {
		rubble: .6,
		solid: .2
	},
	/** Laser hits that break a metal deposit; other materials break in one. */
	METAL_HITS: 3,
	DEPOSIT_JAGGEDNESS_SPREAD: .15,
	SIZE: 50,
	LARGE_MIN_SIZE: 40,
	POINTS_COLOSSAL: 200,
	POINTS_LARGE: 20,
	POINTS_MEDIUM: 50,
	POINTS_SMALL: 100,
	COLOSSAL_MIN_SIZE: 90,
	COLOSSAL_SIZE: 120,
	COLOSSAL_LASER_HITS: 16,
	COLOSSAL_CREW: 2,
	COLOSSAL_SECTOR_PERIOD: 5,
	COLOSSAL_CORE_EXCLUSION: 2,
	INITIAL_ROID_COUNT: 20,
	/** Splits stop adding fragments when this many rocks crowd one sector-wide circle. */
	SPLIT_NEARBY_LIMIT: 1600
};
WORLD.interestRadius;
.08 * GAME.MOTION_SCALE, 120 * GAME.FPS;
/** Colors the server stamps on snapshot rows; clients draw the same inks. */
var WIRE_PALETTE = {
	REMOTE: "#7DD3FC",
	/** Collectible EO hardware. */
	SATELLITE: "#C4B5FD"
};

var PAINT_COLORS = /* @__PURE__ */ new Set([
	"#F97316",
	"#C084FC",
	"#FBBF24",
	"#F8FAFC"
]);
/** Retain hull colors owned before the store became a placeholder catalog. */
function purchasedHullColor(color) {
	return PAINT_COLORS.has(color);
}
var MODULES = new Map([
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
function shipModule(id) {
	const module = MODULES.get(id);
	if (!module) throw new Error(`Unknown ship module ${id}`);
	return module;
}
/** The product of every mounted module's multiplier for `key` on this kit. */
function loadoutFactor(host, key) {
	const loadout = host.loadout ?? STOCK_LOADOUT;
	let value = 1;
	for (const slot of KIT_SLOTS[host.kitId === "hauler" ? "hauler" : "scout"]) value *= shipModule(loadout[slot]).effect[key] ?? 1;
	return value;
}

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
function cross$2(o, a, b) {
	return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}
function pointInTriangle(p, a, b, c) {
	const d1 = cross$2(a, b, p);
	const d2 = cross$2(b, c, p);
	const d3 = cross$2(c, a, p);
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
			const turn = cross$2(a, b, c);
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
function distanceToSegment$1(p, a, b) {
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const length2 = dx * dx + dy * dy;
	const t = length2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
	return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}
function distanceToOutline(p, points) {
	let best = 1e400;
	for (let i = 0; i < points.length; i++) best = Math.min(best, distanceToSegment$1(p, points[i], points[(i + 1) % points.length]));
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
function addFace$1(builder, corners, material, fraction) {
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
	addFace$1(builder, [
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
		for (let k = 0; k < bands; k++) addFace$1(builder, [
			near[k],
			near[k + 1],
			far[k + 1],
			far[k]
		], materials ? materials[k] : options.material, options.fraction);
	}
	if (options.smooth === true) smoothNormals(builder, from);
}

var SHIP_KIT_IDS = ["scout", "hauler"];
var DEFAULT_SHIP_KIT_ID = "scout";
/**
* Hauler hull length in world units (hit radius 48): about 1.25 times the Scout's `SHIP.SIZE`,
* so the barge reads larger without dwarfing the Scout.
*/
var HAULER_SIZE = 96;
var SHIP_ABILITY = {
	HARPOON_RANGE: 280,
	/** Cable separation tolerance before cargo detaches. */
	HARPOON_SLACK: 1.25,
	/** Resource Tap extract completes after this latch duration. */
	TAP_EXTRACT_FRAMES: 90,
	TAP_EXTRACT_BURSTS: 4,
	SCAN_RANGE: 1200,
	/** Mineral Scan fires this many radar pulses, then ends. */
	SCAN_PULSES: 1,
	/** Active classification window: one pulse at the previous per-pulse speed. */
	SCAN_FRAMES: 2 * GAME.FPS,
	ASTEROID_DAMAGE_MULTIPLIER: 2,
	COOLDOWN_FRAMES: {
		/** Time from activation until Mineral Scan can fire again. */
		scout: 20 * GAME.FPS,
		hauler: 180
	}
};
var KITS = {
	scout: {
		id: "scout",
		name: "Scout",
		abilityId: "surveyScan",
		abilityName: "Mineral scan",
		maxHealth: SHIP.MAX_HEALTH,
		size: SHIP.SIZE,
		mass: 260,
		shotCooldown: 250
	},
	hauler: {
		id: "hauler",
		name: "Hauler",
		abilityId: "harpoon",
		abilityName: "Harpoon",
		maxHealth: 140,
		size: HAULER_SIZE,
		mass: 1100,
		shotCooldown: 280
	}
};
function isShipKitId(value) {
	return typeof value === "string" && SHIP_KIT_IDS.includes(value);
}
function parseShipKitId(value) {
	return isShipKitId(value) ? value : DEFAULT_SHIP_KIT_ID;
}
function getShipKit(kitId) {
	return KITS[parseShipKitId(kitId)];
}
/** Draw, collision, latch, and loot all use this kit hull radius. */
function hullRadiusForKit(kitId) {
	return getShipKit(kitId).size / 2;
}
/** Shared kit application with the target's loadout. Does not touch playfield colors. */
function applyShipKitStats(target, kitId) {
	const kit = getShipKit(kitId);
	target.kitId = kit.id;
	target.maxHealth = Math.round(kit.maxHealth * loadoutFactor(target, "hull"));
	target.health = target.maxHealth;
	return kit;
}
function applyShipKitToShip(ship, kitId) {
	const kit = applyShipKitStats(ship, kitId);
	ship.r = hullRadiusForKit(kit.id);
	ship.shotCooldown = Math.round(kit.shotCooldown * loadoutFactor(ship, "fireInterval"));
	return kit;
}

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

var { paint, panel, glass, emissive, metal, trim, beacon, cargo, accent: accent$1, ceramic, ember: ember$1 } = MESH_MATERIAL;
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
	tube(builder, [station(x + length * .36, y, mouth * .86, height * .72, base), station(x + length * .08, y, mouth * .9, height * .6, base)], ember$1, both);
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
/** The survey frame: a dark structural layer, a painted skin on it and an enamel outer panel. */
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
		station(-.33, .42, .235, .05, .058),
		station(-.345, .45, .225, .05, .057)
	], {
		profile: WING_PROFILE,
		across: FORWARD,
		material: paint,
		outlineEdge: .3
	});
	pair(builder, [
		station(-.375, .5, .2, .05, .055),
		station(-.445, .65, .13, .045, .05),
		station(-.46, .685, .11, .02, .048)
	], {
		profile: WING_PROFILE,
		across: FORWARD,
		material: accent$1,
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
			accent$1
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
		material: accent$1,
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
			metal,
			metal,
			metal,
			metal,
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
		x: [.16, .6],
		y: 0,
		halfWidth: [.115, .07],
		base: .24,
		height: .055,
		bevel: .05,
		material: panel
	});
	addLoft(builder, [
		station(.17, 0, .02, .015, .29),
		station(.21, 0, .075, .065, .285),
		station(.3, 0, .095, .085, .28),
		station(.42, 0, .085, .075, .27),
		station(.52, 0, .055, .05, .26),
		station(.57, 0, .015, .02, .26)
	], {
		profile: LOFT_PROFILE.tube,
		material: glass,
		outlineEdge: .3,
		smooth: true
	});
	collar(builder, .265, 0, .022, .096, .09, .28, metal, false);
	plate(builder, {
		x: [-.5, .04],
		y: 0,
		halfWidth: .125,
		base: .29,
		height: .045,
		material: panel
	});
	cargoBay(builder, {
		aft: -.47,
		fore: .01,
		halfWidth: .105,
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
			accent$1,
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
		paint,
		paint,
		paint,
		paint,
		panel
	], true);
	collar(builder, fore, y, .05, .116 * girth, .225 * girth, .04, metal, true);
	tube(builder, [
		station(fore + .01, y, .085 * girth, .18 * girth, .05),
		station(fore + .12, y, .058 * girth, .13 * girth, .055),
		station(fore + .2, y, .02 * girth, .05, .075),
		station(fore + .215, y, .004, .02, .09)
	], ceramic, true);
	if (torch) {
		for (const x of [
			-.56,
			-.46,
			-.36
		]) collar(builder, x, y, .05, .128 * girth, .245 * girth, .04, ember$1, true);
		collar(builder, -.2, y, .08, .124 * girth, .24 * girth, .042, accent$1, true);
	} else collar(builder, vane ? -.42 : -.34, y, .1, .124 * girth, .24 * girth, .042, accent$1, true);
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
			addDome(builder, .07, y * side, .055, .052, .165, .05, accent$1, 10, true);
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
		tube(builder, [station(.77, 0, .25, .12, .03), station(.86, 0, .2, .08, .03)], ember$1, false);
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
			material: metal
		});
		addLoft(builder, [station(.21, -.24, .12, .17, .11), station(.21, .24, .12, .17, .11)], {
			profile: LOFT_PROFILE.tube,
			across: FORWARD,
			material: metal,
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
			paint,
			paint,
			paint,
			paint,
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
		station(-.1, 0, .17, .02, .33),
		station(-.075, 0, .19, .045, .32),
		station(.015, 0, .18, .04, .29),
		station(.045, 0, .15, .02, .24)
	], {
		profile: LOFT_PROFILE.box,
		across: ACROSS,
		material: glass,
		outlineEdge: .2,
		smooth: true
	});
	for (const y of [-.065, .065]) plate(builder, {
		x: [-.09, .03],
		y,
		halfWidth: .008,
		base: .31,
		height: .055,
		material: metal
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
			paint,
			paint,
			paint,
			paint,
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
		material: accent$1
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
	for (const x of [
		-.27,
		-.2,
		-.13,
		-.06
	]) plate(builder, {
		x: [x, x + .036],
		y: .755,
		halfWidth: .05,
		base: .24,
		height: .045,
		bevel: .01,
		material: metal
	}, true);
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
		collar(builder, -.275, 1.012, .04, .058, .12, .042, accent$1, true);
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
			paint,
			metal,
			panel
		]
	});
	plate(builder, {
		x: [-.49, -.29],
		y: .99,
		halfWidth: .06,
		base: .175,
		height: .018,
		material: ceramic
	}, true);
	for (const side of [1, -1]) addDome(builder, -.2, .99 * side, .032, .032, .165, .035, beacon, 8, true);
}
/** Outboard engines: a painted drum and a big recessed bell under each sponson. */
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
			accent$1,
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
		paint,
		paint,
		metal,
		panel
	], true);
	if (torch) {
		for (const x of [-.6, -.5]) collar(builder, x, y, .055, .16 * girth, .245 * girth, .028, ember$1, true);
		collar(builder, -.39, y, .07, .158 * girth, .24 * girth, .028, accent$1, true);
	} else collar(builder, -.55, y, .07, .158 * girth, .24 * girth, .028, accent$1, true);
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
		collar(builder, .07, y, .07, .075, .13, .185, accent$1, true);
		collar(builder, muzzle.f - .05, y, .07, .05, .1, .15, trim, true);
		return;
	}
	if (loadout.laser === "laser-stitcher") {
		for (const side of [1, -1]) {
			addDome(builder, .66, y * side, .125, .12, .19, .13, metal, 14, true);
			addDome(builder, .66, y * side, .07, .068, .275, .06, accent$1, 10, true);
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
		reel(.06, .19, .04, accent$1);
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
/** Abdomen markings vary the guards' silhouettes; the red always matches the infested isolines. */
var SPIDER_MARKINGS = [
	"plain",
	"stripe",
	"chevrons",
	"spots"
];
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
function eoMeshId(typeId) {
	return `eo-${typeId}`;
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
/** Radians per second of a curling particle's sway. */
var CURL_RATE = 7.5;
/**
* Sideways offset of a curling particle, along the left normal of its launch
* velocity: a sway that starts at zero and widens as the particle ages.
* `PARTICLE_MOTION_GLSL` is the same formula.
*/
function particleCurlAt(curl, seed, age, progress) {
	return curl * Math.sin(age * CURL_RATE + seed * 6.2831853) * progress;
}
/** Size grows from size0 toward size1 on an ease-out curve. */
function particleSizeAt(size0, size1, progress) {
	const eased = 1 - (1 - progress) * (1 - progress);
	return size0 + (size1 - size0) * eased;
}
var PARTICLE_MOTION_GLSL = `
float particleAxis(float x0, float v0, float drag, float age) {
  return drag > 0.001 ? x0 + v0 * (1.0 - exp(-drag * age)) / drag : x0 + v0 * age;
}
float particleCurl(float curl, float seed, float age, float progress) {
  return curl * sin(age * ${CURL_RATE.toFixed(4)} + seed * 6.2831853) * progress;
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

/** Row value of a rock's mineral; `plain` is a rock with no material. */
var ROCK_MINERAL = {
	plain: 0,
	ice: 1,
	metal: 2,
	rubble: 3,
	crystal: 4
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
* The soft shadow round a rock's foot and the one it casts: contact spreads
* `spread` times the outline at `contact`; the cast shadow is the outline set
* `reach` of the lift plus relief away from the key, feathered by `soft`.
*/
var ROCK_SHADOW = {
	spread: 1.16,
	contact: .5,
	reach: .34,
	soft: .13
};
function rockMineralId(material) {
	return material ? ROCK_MINERAL[material] : ROCK_MINERAL.plain;
}
function rockSurface(mineral) {
	const surface = SURFACES[mineral];
	if (!surface) throw new Error(`No rock surface for mineral ${mineral}`);
	return surface;
}
/** Rim band width of a rock `sizePixels` device pixels in radius, in device pixels. */
function rockRimWidth(sizePixels) {
	return Math.min(ROCK_LIGHT.rimWidthMax, Math.max(ROCK_LIGHT.rimWidthMin, sizePixels * ROCK_LIGHT.rimWidth));
}
/** A mineral's look, for bursts and other effects in its color. */
function mineralLook(material) {
	return rockSurface(rockMineralId(material));
}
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
/** Damage stages: bites opened out of the silhouette. */
var ROCK_WEAR_STAGES = [
	.26,
	.56,
	.8
];
/** Damage below this leaves the outline whole. */
var ROCK_FIRST_BITE = ROCK_WEAR_STAGES[0];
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
	[ROCK_MINERAL.crystal]: cutCrystal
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
/** Bites a rock has lost at 0..1 `damage`. */
function rockWearStage(damage) {
	return ROCK_WEAR_STAGES.filter((from) => damage >= from).length;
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
	/** Cut one more splinter shape, so a mineral's first break need not cut them all: once a frame. */
	warmShard() {
		if (this.warmed < 8 * Object.keys(ROCK_MINERAL).length) {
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
var faceCache = /* @__PURE__ */ new WeakMap();
/** Pieces smaller than this are thinner than any drawn line. */
var SMALLEST_FACE = 2e-4;
/**
* A form's faces as flat convex polygons: for each plane, the part of the
* ground where it sets the height. It must lie under every plane of its own
* block and hull; where another block stands higher, or a notch cuts lower, that
* convex patch is taken away, which leaves convex pieces.
*/
function rockFaces(form) {
	const cached = faceCache.get(form);
	if (cached) return cached;
	const groups = [];
	let from = form.hull;
	for (const end of form.blockEnds) {
		groups.push(range(from, end));
		from = end;
	}
	const hull = range(0, form.hull);
	const notches = Array.from({ length: form.notches }, (_, n) => [from + n * 2, from + n * 2 + 1]);
	const faces = [];
	const cut = (plane, group, kind) => {
		const under = (others) => others.filter((other) => other !== plane).map((other) => meeting(form, other, plane));
		const over = (others) => others.map((other) => meeting(form, plane, other));
		let pieces = [[
			-1.1,
			-1.1,
			1.1,
			-1.1,
			1.1,
			1.1,
			-1.1,
			1.1
		]];
		pieces = inside(pieces, [footLine(form, plane), ...under(hull)]);
		if (kind === "notch") pieces = inside(pieces, over(group.filter((other) => other !== plane)));
		if (kind === "crown") {
			pieces = inside(pieces, under(group));
			for (const other of groups) if (other !== group) pieces = outside(pieces, under(other));
		} else {
			const shown = [];
			for (const block of groups) {
				shown.push(...inside(pieces, under(block)));
				pieces = outside(pieces, under(block));
			}
			pieces = shown;
		}
		for (const notch of notches) if (notch !== group) pieces = outside(pieces, over(notch));
		for (const points of pieces) addFace(form, plane, points, faces);
	};
	for (const plane of hull) cut(plane, hull, "hull");
	for (const group of groups) for (const plane of group) cut(plane, group, "crown");
	for (const notch of notches) for (const plane of notch) cut(plane, notch, "notch");
	faceCache.set(form, faces);
	return faces;
}
var drawings = /* @__PURE__ */ new WeakMap();
/** The surface is this close to the floor along the silhouette, in rock radii. */
var FOOT_HEIGHT = .001;
function rockDrawing(form) {
	const cached = drawings.get(form);
	if (cached) return cached;
	const byPlane = Map.groupBy(rockFaces(form), (face) => face.plane);
	const facets = [];
	const rim = [];
	for (const pieces of byPlane.values()) {
		let x = 0;
		let y = 0;
		let area = 0;
		for (const { points } of pieces) for (let k = 0; k < points.length; k += 2) {
			const ax = points[k];
			const ay = points[k + 1];
			const bx = points[(k + 2) % points.length];
			const by = points[(k + 3) % points.length];
			const cross = ax * by - bx * ay;
			x += (ax + bx) * cross;
			y += (ay + by) * cross;
			area += cross;
			const mx = (ax + bx) / 2;
			const my = (ay + by) / 2;
			if (sampleRock(form, mx, my, sampled).height < FOOT_HEIGHT) rim.push({
				angle: Math.atan2(my, mx),
				ax,
				ay,
				bx,
				by
			});
		}
		const { plane, gx, gy, c, tag } = pieces[0];
		facets.push({
			plane,
			gx,
			gy,
			c,
			tag,
			pieces,
			x: x / (3 * area),
			y: y / (3 * area)
		});
	}
	rim.sort((a, b) => a.angle - b.angle);
	const drawing = {
		facets,
		outline: rim.flatMap(({ ax, ay, bx, by }) => [
			ax,
			ay,
			bx,
			by
		])
	};
	drawings.set(form, drawing);
	return drawing;
}
function range(from, to) {
	return Array.from({ length: to - from }, (_, i) => from + i);
}
/** The parts of `pieces` on the positive side of every line. */
function inside(pieces, lines) {
	return pieces.flatMap((piece) => {
		let kept = piece;
		for (const line of lines) kept = clip(kept, line)[0];
		return kept.length >= 6 ? [kept] : [];
	});
}
/** The parts of `pieces` outside the convex patch on the positive side of every line. */
function outside(pieces, lines) {
	return pieces.flatMap((piece) => {
		const parts = [];
		let rest = piece;
		for (const line of lines) {
			const [front, back] = clip(rest, line);
			if (back.length >= 6) parts.push(back);
			rest = front;
		}
		return parts;
	});
}
function addFace(form, plane, points, out) {
	const count = points.length / 2;
	let cx = 0;
	let cy = 0;
	let area = 0;
	for (let k = 0; k < count; k++) {
		const x = points[k * 2];
		const y = points[k * 2 + 1];
		const nx = points[(k + 1) % count * 2];
		const ny = points[(k + 1) % count * 2 + 1];
		cx += x / count;
		cy += y / count;
		area += (x * ny - nx * y) / 2;
	}
	if (Math.abs(area) < SMALLEST_FACE) return;
	const across = [];
	for (let k = 0; k < count; k++) {
		const x = (points[k * 2] + points[(k + 1) % count * 2]) / 2;
		const y = (points[k * 2 + 1] + points[(k + 1) % count * 2 + 1]) / 2;
		const reach = Math.hypot(x - cx, y - cy) || 1;
		const beyond = sampleRock(form, x + (x - cx) / reach * .012, y + (y - cy) / reach * .012, sampled);
		across.push(beyond.height < 0 ? -1 : beyond.index);
	}
	const o = plane * PLANE_FLOATS;
	out.push({
		points,
		across,
		plane,
		gx: form.planes[o],
		gy: form.planes[o + 1],
		c: form.planes[o + 2],
		tag: form.planes[o + 3]
	});
}
/** The tag of one of a form's planes. */
function rockPlaneTag(form, plane) {
	return form.planes[plane * PLANE_FLOATS + 3];
}
/** Whether two faces meet in a valley: two crown blocks, or the walls of one notch. */
function rockValley(form, a, b) {
	const crown = form.blockEnds.at(-1) ?? form.hull;
	if (a >= crown && b >= crown) return Math.floor((a - crown) / 2) === Math.floor((b - crown) / 2);
	if (a < form.hull || b < form.hull || a >= crown || b >= crown) return false;
	return form.blockEnds.findIndex((end) => a < end) !== form.blockEnds.findIndex((end) => b < end);
}
/** The line a plane meets the floor on. */
function footLine(form, plane) {
	const o = plane * PLANE_FLOATS;
	return [
		form.planes[o],
		form.planes[o + 1],
		form.planes[o + 2]
	];
}
/** The line two planes meet on, positive where `a` is the higher. */
function meeting(form, a, b) {
	const p = footLine(form, a);
	const q = footLine(form, b);
	return [
		p[0] - q[0],
		p[1] - q[1],
		p[2] - q[2]
	];
}
/** Cut a convex polygon along the line where gx·x + gy·y + c is zero. */
function clip(points, line) {
	const front = [];
	const back = [];
	const count = points.length / 2;
	for (let k = 0; k < count; k++) {
		const ax = points[k * 2];
		const ay = points[k * 2 + 1];
		const bx = points[(k + 1) % count * 2];
		const by = points[(k + 1) % count * 2 + 1];
		const a = line[0] * ax + line[1] * ay + line[2];
		const b = line[0] * bx + line[1] * by + line[2];
		if (a >= 0) front.push(ax, ay);
		if (a <= 0) back.push(ax, ay);
		if (a > 0 && b < 0 || a < 0 && b > 0) {
			const t = a / (a - b);
			const x = ax + (bx - ax) * t;
			const y = ay + (by - ay) * t;
			front.push(x, y);
			back.push(x, y);
		}
	}
	return [front, back];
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
/** Expects `ROCK_FORM_GLSL` and a `void rockEdge(float, float, float, vec2)` before inclusion. */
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
               fract((hit.plane.w + other.w) * 7.31 + hit.plane.w * other.w * 53.7), valley, other.xy);
    }
  }
}`;
/** Light the bursts in `rows` throw on a face with normal (nx, ny, nz) at world (x, y). */
function burstLightOn(rows, count, x, y, nx, ny, nz, out) {
	out[0] = 0;
	out[1] = 0;
	out[2] = 0;
	for (let i = 0; i < count; i++) {
		const o = i * 8;
		const reach = rows[o + 2];
		const dx = rows[o] - x;
		const dy = rows[o + 1] - y;
		const near = Math.max(0, 1 - (dx * dx + dy * dy) / (reach * reach));
		if (near <= 0) continue;
		const length = Math.hypot(dx, dy, ROCK_LIGHT.burstHeight);
		const facing = Math.max(0, (nx * dx + ny * dy + nz * ROCK_LIGHT.burstHeight) / length);
		const light = near * near * facing * rows[o + 3];
		out[0] += rows[o + 4] * light;
		out[1] += rows[o + 5] * light;
		out[2] += rows[o + 6] * light;
	}
	return out;
}
var BURST_LIGHT_GLSL = `
uniform vec4 u_bursts[16];
uniform int u_burstCount;
vec3 burstLight(vec2 world, vec3 n, float height) {
  vec3 light = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= u_burstCount) { break; }
    vec4 a = u_bursts[i * 2];
    vec3 d = vec3(a.xy - world, max(${glslFloat(ROCK_LIGHT.burstHeight)} - height, 6.0));
    float near = max(0.0, 1.0 - dot(d.xy, d.xy) / (a.z * a.z));
    light += u_bursts[i * 2 + 1].rgb * near * near * a.w * max(dot(n, normalize(d)), 0.0);
  }
  return light;
}`;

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
* 2. Bank: roll about the model's long (x) axis.
* 3. Turn: rotate in the floor plane to the heading.
* 4. Place: scale to world units and move to the instance position.
*/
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
/** Step 1 on numbers: `(towardX, towardY)` is the facet's unit centroid direction. */
function assembleVertex(x, y, z, towardX, towardY, spread, out) {
	const [ax, ay, az] = assemble(numbers, x, y, z, towardX, towardY, spread);
	out[0] = ax;
	out[1] = ay;
	out[2] = az;
}
/** Steps 2 and 3 on numbers, in place on `out` (x, y, z; the fourth lane is left alone). */
function orientVertex(out, cb, sb, ca, sa) {
	const [x, y, z] = orient(numbers, out[0], out[1], out[2], cb, sb, ca, sa);
	out[0] = x;
	out[1] = y;
	out[2] = z;
}
/** Step 4 on numbers: an oriented model point to world coordinates. */
function placeVertex(atX, atY, x, y, scale, out) {
	const [wx, wy] = place(numbers, atX, atY, x, y, scale);
	out.x = wx;
	out.y = wy;
}
/** The same steps as GLSL functions, generated from the definitions above. */
var PLACEMENT_GLSL = (() => {
	const [ax, ay, az] = assemble(glsl, "p.x", "p.y", "p.z", "toward.x", "toward.y", "spread");
	const [ox, oy, oz] = orient(glsl, "p.x", "p.y", "p.z", "cb", "sb", "ca", "sa");
	const [px, py] = place(glsl, "at.x", "at.y", "p.x", "p.y", "scale");
	return `
vec3 assembleVertex(vec3 p, vec2 toward, float spread) {
  return vec3(${ax}, ${ay}, ${az});
}
vec3 orientVertex(vec3 p, float cb, float sb, float ca, float sa) {
  return vec3(${ox}, ${oy}, ${oz});
}
vec3 bankAndTurn(vec3 p, float bank, float angle) {
  return orientVertex(p, cos(bank), sin(bank), cos(angle), sin(angle));
}
vec2 placeVertex(vec2 at, vec2 p, float scale) {
  return vec2(${px}, ${py});
}`;
})();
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
			radius = Math.max(radius, Math.hypot(...point));
		}
		const all = Float64Array.from([...points.values()].flat());
		const samples = 180;
		let shortest = 1e400;
		for (let i = 0; i < samples; i++) shortest = Math.min(shortest, reachAt(all, i / samples * Math.PI));
		const floor = shortest - Math.PI / samples * radius;
		found = Float64Array.from([...points.values()].filter((p) => Math.hypot(...p) >= floor).flat());
		extremes.set(mesh, found);
	}
	return found;
}
function reachAt(points, bank) {
	const cb = Math.cos(bank);
	const sb = Math.sin(bank);
	let squared = 0;
	for (let i = 0; i < points.length; i += 3) {
		const [x, y] = orient(numbers, points[i], points[i + 1], points[i + 2], cb, sb, 1, 0);
		squared = Math.max(squared, x * x + y * y);
	}
	return Math.sqrt(squared);
}
/**
* Farthest planar reach of a mesh banked by `bank`, in model units. Banking
* tilts the hull, so its footprint narrows; `pushMesh` divides by this to keep
* the drawn extent on the hit radius at every bank. A refitted hull takes its
* stock hull's reach, so every fit of a kit is drawn at one scale; should a
* module ever stand out past it in a bank, the refit shrinks to stay inside.
*/
function bankedReach(mesh, bank) {
	const own = bank === 0 ? mesh.extent : reachAt(meshExtremes(mesh), bank);
	return mesh.stock ? Math.max(own, bankedReach(mesh.stock, bank)) : own;
}
/** Where a mesh row keeps the light its own guns throw on the hull (0..1). */
var MESH_MUZZLE = 22;
var SceneFrame = class {
	capacity;
	meshes;
	rocks;
	floorLines;
	lines;
	ribbons;
	meshCount = 0;
	/** Mesh rows marked as heroes, in priority order (the local hull first), and each one's world reach. */
	heroRows = /* @__PURE__ */ new Int32Array(8);
	heroReach = /* @__PURE__ */ new Float32Array(8);
	heroCount = 0;
	rockCount = 0;
	floorLineCount = 0;
	lineCount = 0;
	ribbonSegmentCount = 0;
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
	/** How many of those, the last rows, are flashes. */
	floorFlashCount = 0;
	/** Burst lights (`BURST_LIGHT_ROW` floats each): impacts lighting the bodies round them. */
	burstLights = /* @__PURE__ */ new Float32Array(64);
	burstLightCount = 0;
	/**
	* Contour lock: the contour level `level` brightens around this point, in
	* `color`, which is how the catchable track reads. Strength 0 turns it off.
	* An engage pulse lights the same level in a ring `pulseRadius` from the
	* point, at `pulseStrength` (0 when no pulse runs).
	*/
	contourFocus = {
		x: 0,
		y: 0,
		level: 0,
		/** The connected line of `level` that lights; -1 lights every line of the level. */
		rail: -1,
		strength: 0,
		color: [
			0,
			0,
			0
		],
		pulseRadius: 0,
		pulseStrength: 0
	};
	droppedMeshes = 0;
	droppedRocks = 0;
	droppedLines = 0;
	droppedRibbons = 0;
	constructor(capacity) {
		this.capacity = capacity;
		this.meshes = new Float32Array(capacity.meshes * 28);
		this.rocks = new Float32Array(capacity.rocks * 20);
		this.floorLines = new Float32Array(capacity.floorLines * 12);
		this.lines = new Float32Array(capacity.lines * 12);
		this.ribbons = new Float32Array(capacity.ribbonSegments * 6 * 8);
		this.particles = new ParticleRing(capacity.particles);
	}
	begin(view, time) {
		this.meshCount = 0;
		this.heroCount = 0;
		this.rockCount = 0;
		this.floorLineCount = 0;
		this.lineCount = 0;
		this.floorLightCount = 0;
		this.floorFlashCount = 0;
		this.burstLightCount = 0;
		this.ribbonSegmentCount = 0;
		this.droppedMeshes = 0;
		this.droppedRocks = 0;
		this.droppedLines = 0;
		this.droppedRibbons = 0;
		this.view.centerX = view.centerX;
		this.view.centerY = view.centerY;
		this.view.zoom = view.zoom;
		this.view.width = view.width;
		this.view.height = view.height;
		this.time = time;
		this.contourFocus.strength = 0;
		this.contourFocus.pulseStrength = 0;
		this.particles.retire(time);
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
	if (frame.meshCount >= frame.capacity.meshes) {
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
	d[o + MESH_MUZZLE] = look.muzzle ?? 0;
	d[o + 23] = 0;
	const accent = look.accent ?? look.identity;
	d[o + 24] = accent[0];
	d[o + 24 + 1] = accent[1];
	d[o + 24 + 2] = accent[2];
	d[o + 24 + 3] = look.engine ?? 0;
	if (hero) {
		frame.heroRows[frame.heroCount] = frame.meshCount;
		frame.heroReach[frame.heroCount] = scale * (1 + (look.spread ?? 0));
		frame.heroCount += 1;
	}
	frame.meshCount += 1;
}
/** Add one rock (or splinter) whose farthest point lies `size` from its centre. */
function pushRock(frame, x, y, size, angle, look) {
	if (frame.rockCount >= frame.capacity.rocks) {
		frame.droppedRocks += 1;
		return;
	}
	const o = frame.rockCount * 20;
	const d = frame.rocks;
	d[o] = x;
	d[o + 1] = y;
	d[o + 2] = size;
	d[o + 3] = angle;
	d[o + 4] = look.form;
	d[o + 5] = look.seed;
	d[o + 6] = look.flash ?? 0;
	d[o + 7] = look.alpha ?? 1;
	d[o + 8] = look.damage ?? 0;
	d[o + 9] = look.hitX ?? 1;
	d[o + 10] = look.hitY ?? 0;
	d[o + 11] = look.squash ?? 0;
	d[o + 12] = look.mineral;
	d[o + 13] = look.glow ?? 0;
	d[o + 14] = look.lift ?? .25;
	d[o + 15] = look.heat ?? 0;
	d[o + 16] = look.struckX ?? 0;
	d[o + 17] = look.struckY ?? 0;
	d[o + 18] = look.scorch ?? 0;
	d[o + 19] = look.contact ?? 1;
	frame.rockCount += 1;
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
	if (count >= (floor ? frame.capacity.floorLines : frame.capacity.lines)) {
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
/** Glow strength relative to the core for every line but the contours. */
var LINE_GLOW_ALPHA = .22;
/**
* How a ribbon's light falls across its width; the GL fragment and the Canvas 2D
* twin both read it. The core is a hot white-blue streak down the middle.
*/
var RIBBON_LOOK = {
	hazeFalloff: 2.6,
	hazeGain: 1.25,
	coreFalloff: 9,
	coreGain: 1.9,
	core: [
		1,
		.9,
		.72
	]
};
function writeRibbonVertex(d, o, k, side) {
	d[o] = k.x + k.nx * k.halfWidth * side;
	d[o + 1] = k.y + k.ny * k.halfWidth * side;
	d[o + 2] = side;
	d[o + 3] = k.heat;
	d[o + 4] = k.r;
	d[o + 5] = k.g;
	d[o + 6] = k.b;
	d[o + 7] = k.alpha;
}
/**
* Add one additive ribbon segment between two knots. A ribbon is a run of
* segments that share their knots, so it is continuous however hard its path bends.
*/
function pushRibbonSegment(frame, a, b) {
	if (frame.ribbonSegmentCount >= frame.capacity.ribbonSegments) {
		frame.droppedRibbons += 1;
		return;
	}
	const d = frame.ribbons;
	const o = frame.ribbonSegmentCount * 6 * 8;
	writeRibbonVertex(d, o, a, -1);
	writeRibbonVertex(d, o + 8, a, 1);
	writeRibbonVertex(d, o + 16, b, 1);
	writeRibbonVertex(d, o + 24, a, -1);
	writeRibbonVertex(d, o + 32, b, 1);
	writeRibbonVertex(d, o + 40, b, -1);
	frame.ribbonSegmentCount += 1;
}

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

/**
* The cracks damage opens across a rock's faces: the cell boundaries between
* sites jittered on a grid, of which a seeded share burns, spreading from the
* side the rock was first struck. A fresh rock has none, so its light runs only
* along the real edges of its faces. The WebGL2 shader measures each pixel's
* distance to the nearest boundary (`ROCK_CRACK_GLSL`); the Canvas 2D twin
* strokes the same boundaries as segments (`rockCrackSegments`).
*/
/** Cracks reach `reach × damage` from the fault, over a front this wide (rock-local units). */
var ROCK_FAULT = {
	reach: 2.5,
	front: .5,
	inset: .85
};
var FAULT_SALT = 190;
var SITE_SALT = 230;
var PAIR_SALT = 7e4;
/** Sites are searched over grid cells this far from the rock's centre (unit disk plus margin). */
var SITE_REACH = 1.3;
/** Rock-local direction (radians) damage spreads from: the first blow's, or a seeded one. */
function rockFaultAngle(seed, struckX, struckY) {
	return struckX !== 0 || struckY !== 0 ? Math.atan2(struckY, struckX) : rockHash(seed, FAULT_SALT) * Math.PI * 2;
}
/** How far the cracks at rock-local (x, y) have opened: 0 beyond the front, 1 well behind it. */
function rockFaultSpread(fault, x, y, damage) {
	if (damage <= 0) return 0;
	const distance = Math.hypot(x - Math.cos(fault) * ROCK_FAULT.inset, y - Math.sin(fault) * ROCK_FAULT.inset);
	const t = Math.min(1, Math.max(0, (damage * ROCK_FAULT.reach - distance) / ROCK_FAULT.front));
	return t * t * (3 - 2 * t);
}
function cellId(cx, cy) {
	return (cx + 64) * 131 + (cy + 64);
}
var segmentCache = /* @__PURE__ */ new Map();
/**
* The burning boundaries as segments in rock-local units, four floats each:
* ax, ay, bx, by. Cached per seed.
*/
function rockCrackSegments(seed) {
	const cached = segmentCache.get(seed);
	if (cached) return cached;
	const scale = ROCK_LIGHT.crackScale;
	const xs = [];
	const ys = [];
	const ids = [];
	const cells = Math.ceil(SITE_REACH * scale);
	for (let cx = -cells; cx < cells; cx++) for (let cy = -cells; cy < cells; cy++) {
		const salt = SITE_SALT + cellId(cx, cy) * 2;
		const x = (cx + .12 + .76 * rockHash(seed, salt)) / scale;
		const y = (cy + .12 + .76 * rockHash(seed, salt + 1)) / scale;
		if (Math.hypot(x, y) <= SITE_REACH) {
			xs.push(x);
			ys.push(y);
			ids.push(cellId(cx, cy));
		}
	}
	const segments = cellBoundaries(xs, ys, (i, j) => {
		const a = ids[i];
		const b = ids[j];
		return rockHash(seed, PAIR_SALT + Math.min(a, b) * 977 + Math.max(a, b)) < ROCK_LIGHT.crackShare;
	});
	if (segmentCache.size > 1024) segmentCache.clear();
	segmentCache.set(seed, segments);
	return segments;
}
/** The Voronoi cell boundaries of sites (xs, ys) inside the unit disk, where `open` says so. */
function cellBoundaries(xs, ys, open) {
	const count = xs.length;
	const out = [];
	for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
		const pix = xs[i];
		const piy = ys[i];
		const pjx = xs[j];
		const pjy = ys[j];
		const mx = (pix + pjx) / 2;
		const my = (piy + pjy) / 2;
		const length = Math.hypot(pjx - pix, pjy - piy);
		const dx = -(pjy - piy) / length;
		const dy = (pjx - pix) / length;
		const b = mx * dx + my * dy;
		const disc = b * b - (mx * mx + my * my - 1);
		if (disc <= 0 || !open(i, j)) continue;
		let t0 = -b - Math.sqrt(disc);
		let t1 = -b + Math.sqrt(disc);
		for (let k = 0; k < count && t0 < t1; k++) {
			if (k === i || k === j) continue;
			const pkx = xs[k];
			const pky = ys[k];
			const ex = pkx - pix;
			const ey = pky - piy;
			const limit = (pkx * pkx + pky * pky - pix * pix - piy * piy) / 2 - (mx * ex + my * ey);
			const slope = dx * ex + dy * ey;
			if (Math.abs(slope) < 1e-9) {
				if (limit < 0) t1 = t0;
			} else if (slope > 0) t1 = Math.min(t1, limit / slope);
			else t0 = Math.max(t0, limit / slope);
		}
		if (t1 - t0 > 1e-4) out.push(mx + dx * t0, my + dy * t0, mx + dx * t1, my + dy * t1);
	}
	return Float32Array.from(out);
}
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
    uint salt = uint(${SITE_SALT} + id * 2);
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
  uint pair = uint(${PAIR_SALT} + min(a, b) * 977 + max(a, b));
  return vec2(d, rockHash(seed, pair) < ${glslFloat(ROCK_LIGHT.crackShare)} ? 1.0 : 0.0);
}
float rockFaultSpread(uint seed, vec2 p, float damage, vec2 struck) {
  if (damage <= 0.0) { return 0.0; }
  float angle = rockHash(seed, ${FAULT_SALT}u) * 6.28318530718;
  vec2 fault = (struck.x != 0.0 || struck.y != 0.0 ? struck : vec2(cos(angle), sin(angle))) * ${glslFloat(ROCK_FAULT.inset)};
  float t = clamp((damage * ${glslFloat(ROCK_FAULT.reach)} - length(p - fault)) / ${glslFloat(ROCK_FAULT.front)}, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`;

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
var L$1 = ROCK_LIGHT;
var f = glslFloat;
var CHANNELS$1 = [
	0,
	1,
	2
];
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
function smooth(from, to, value) {
	const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
	return t * t * (3 - 2 * t);
}
/**
* Color of a face with unit normal (nx, ny, nz) in screen axes, `tone` its
* seeded 0..1 tag. The GLSL `rockFace` is the same expression.
*/
function rockFaceLight(mineral, nx, ny, nz, tone, out) {
	const surface = rockSurface(mineral);
	const lambert = nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2];
	let band = smooth(surface.litFrom, surface.litTo, lambert);
	if (surface.mirror > 0) {
		const sky = 2 * nz * (nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1]) + (2 * nz * nz - 1) * KEY_LIGHT[2];
		const mirrored = smooth(MIRROR.from, MIRROR.to, sky) * .85 + smooth(MIRROR.low, MIRROR.lowTo, Math.abs(sky)) * MIRROR.lowGain;
		band += (Math.min(1, mirrored) - band) * surface.mirror;
	}
	band *= 1 + TONE_RANGE * (tone - .65);
	const toward = Math.max(nx * HALF_VECTOR[0] + ny * HALF_VECTOR[1] + nz * HALF_VECTOR[2], 0);
	const glint = surface.glint * toward ** surface.glintExponent;
	for (const c of CHANNELS$1) out[c] = surface.deep[c] + (surface.lit[c] - surface.deep[c]) * band + glint * surface.identity[c];
	return out;
}
/** How dark a point `height` over the floor sits (rock-local units): the foot is darkest. */
function rockFootShade(height) {
	return .5800000000000001 + FOOT_SHADE * smooth(0, .45, height);
}
/** What a seam between two faces does: how strongly it burns and whether it shows at all. */
function rockSeam(mineral, tagA, tagB, valley, wear, out) {
	const surface = rockSurface(mineral);
	const mixed = (tagA + tagB) * 7.31 + tagA * tagB * 53.7;
	const pair = mixed - Math.floor(mixed);
	out.burn = pair < surface.veinShare * (valley ? 2.4 : 1) + ROCK_LIGHT.veinDamage * wear ? surface.vein * (1 + .6 * wear) : 0;
	out.hair = pair < surface.hairShare ? surface.hairline : 0;
}
/** How far the unit direction (ox, oy) from a rock's centre, in screen axes, lies toward the key: -1 to 1. */
function rockTowardKey(ox, oy) {
	return (ox * KEY_LIGHT[0] + oy * KEY_LIGHT[1]) / Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
}
/** Rim strength on the outline in the unit direction (ox, oy): hot toward the key, none on the far side. */
function rockRim(mineral, ox, oy) {
	return rockSurface(mineral).rim * smooth(.05, .95, rockTowardKey(ox, oy));
}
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
  float rim = ROCK_RIM[m] * (${f(L$1.rimFloor)} + ${f(1 - L$1.rimFloor)} * side) * pow(edge, ${f(SOLID.rimPower)}) * ${f(SOLID.rim)};
  return rockFace(n, tone, m) + rim * ROCK_IDENTITY[m] + glow * ${f(SOLID.core)} * ROCK_VEIN_COLOR[m];
}`;
/**
* Expects `ROCK_FACE_GLSL`, `ROCK_FORM_GLSL`, `ROCK_CRACK_GLSL` and
* `BURST_LIGHT_GLSL`. `turn` is (cos, sin) of the rock's angle, `sizePx` its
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
  float pair;  // a 0..1 id of that edge
};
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
  uint own = facetHash(seed + 77u, uint(a));
  RockChip chip;
  chip.tilt = vec2(float(own & 1023u), float((own >> 10) & 1023u)) / 511.5 - 1.0;
  chip.tone = float((own >> 20) & 1023u) / 1023.0;
  vec2 axis = pb - pa;
  chip.edge = abs(dot(q - (pa + pb) * 0.5, axis / max(length(axis), 1e-5)));
  chip.joint = max(chip.edge, sqrt(near.z) - sqrt(near.y));
  chip.pair = float(facetHash(seed + 99u, uint(min(a, b) * 977 + max(a, b))) & 65535u) / 65535.0;
  return chip;
}
vec3 rockNormal(vec2 slope, vec2 turn) {
  vec2 n = vec2(-turn.x * slope.x + turn.y * slope.y, -turn.y * slope.x - turn.x * slope.y);
  return normalize(vec3(n, 1.0));
}
// What the seams round this pixel add up to, gathered edge by edge in rockEdge.
int g_mineral;
float g_sizePx;
float g_wear;
float g_heat;
float g_along;
float g_near = 0.0; // distance to the nearest edge
vec2 g_across;    // and the slope beyond it
float g_cleft;    // darkness of the valleys
vec3 g_seam;      // light of the burning seams
float g_hair;     // light of the faint ones
float g_joint;    // distance to the next nearest
bool g_dim;       // the nearest edge does not burn
float g_edge;     // pixels to the nearest edge of any kind, for the caller's second look
void rockEdge(float d, float pair, float valley, vec2 across) {
  int m = g_mineral;
  float width = valley > 0.5 ? 0.075 : 0.02;
  g_cleft = max(g_cleft, (valley > 0.5 ? 0.85 : 0.25) * exp(-d * d / (width * width)));
  float share = ROCK_VEIN_SHARE[m] * (valley > 0.5 ? 2.4 : 1.0) + ${f(L$1.veinDamage)} * g_wear + g_heat;
  if (d < g_near) { g_joint = g_near; g_near = d; g_across = across; g_dim = pair >= share; }
  else if (d < g_joint) { g_joint = d; }
  float px = d * g_sizePx;
  if (pair >= share) {
    if (pair < ROCK_HAIR_SHARE[m]) {
      g_hair = max(g_hair, (1.0 - smoothstep(0.2, 1.1, px)) * ROCK_HAIRLINE[m] * smoothstep(0.3, 0.8, g_along));
    }
  }
  // A loop run once at most: few edges burn, and a software renderer skips only loops.
  for (bool burning = pair < share && d < 0.35; burning; burning = false) {
    float taper = smoothstep(0.26, 0.74, g_along + 0.35 * g_wear + 0.4 * g_heat);
    float widthPx = ROCK_VEIN_WIDTH[m] * (0.25 + 1.0 * taper) * (1.0 + 0.4 * g_wear) * g_sizePx;
    float drawn = max(widthPx, ${f(L$1.veinMinPixels)});
    float strength = ROCK_VEIN[m] * (1.0 + 0.3 * g_wear + ${f(L$1.heatVein)} * g_heat) * taper * min(1.0, 0.35 + 0.65 * widthPx / drawn);
    float core = 1.0 - smoothstep(drawn * 0.5 - 0.5, drawn * 0.5 + 0.7, px);
    float reach = drawn * ${f(L$1.veinGlow)};
    float bloom = exp(-px / (reach * 0.5)) * 0.4;
    vec3 hot = ROCK_VEIN_COLOR[m];
    g_seam = max(g_seam, (mix(hot, vec3(1.0), 0.1 * core) * 1.25 * core + hot * bloom) * strength);
  }
}
${ROCK_EDGE_GLSL}
vec4 rockPixel(int row, vec2 p, vec2 turn, float sizePx, int m, uint seed, float damage, float wearHeat,
               float glow, float flash, vec2 hit, int struckPlane, float scorch, vec2 struck, vec2 world,
               float size) {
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
  g_across = vec2(0.0);
  g_cleft = 0.0;
  g_seam = vec3(0.0);
  g_hair = 0.0;
  g_dim = false;
  g_edge = 1e6;
  rockEdges(row, p, at);

  // The big face breaks into smaller ones: more of them on a bigger rock, so its size shows as
  // detail. Slabs of ice split along one grain, crystal along each prism, gold in square steps.
  float grainTurn = rockHash(seed, 151u) * 3.14159265;
  vec2 grain = vec2(cos(grainTurn), sin(grainTurn));
  if (m == ${ROCK_MINERAL.crystal} && !matrix) { grain = normalize(at.plane.xy + vec2(1e-4, 0.0)); grain = vec2(-grain.y, grain.x); }
  float cells = ROCK_CHIPS[m] * clamp(0.62 + size / 75.0, 0.7, 2.0);
  vec2 cut = vec2(dot(p, vec2(-grain.y, grain.x)) * ROCK_STRETCH[m], dot(p, grain)) * cells;
  RockChip chip = rockChip(cut + tone * 97.0, seed);
  vec2 local = chip.tilt.x * vec2(-grain.y, grain.x) + chip.tilt.y * grain;
  vec2 slope = at.plane.xy * ROCK_RELIEF[m] + local * ROCK_CHIP_TILT[m];
  slope -= normalize(p - hit + 1e-4) * ripple * 0.7;
  // The whole mass turns away toward its outline.
  slope -= p * (0.12 + ROCK_DOME[m] * r * r * r);
  float chipPx = chip.edge / cells * sizePx;
  float fineEdge = 9.0;
  float fineTone = 0.5;
  for (bool close = sizePx > 24.0; close; close = false) {
    RockChip chipped = rockChip(cut * 2.7 + chip.tone * 61.0, seed + 5u);
    float shown = smoothstep(24.0, 48.0, sizePx);
    // Chips crowd round the edges and joints; the middle of a face stays calmer.
    float worn = shown * mix(0.35, 1.0, smoothstep(0.42, 0.62, along));
    slope += chipped.tilt * ROCK_CHIP_TILT[m] * 0.42 * worn;
    fineEdge = mix(9.0, chipped.edge / (cells * 2.7) * sizePx, step(0.35, worn));
    fineTone = mix(0.5, chipped.tone, worn);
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
  float shade = fract(tone + chip.tone * 0.62 + fineTone * 0.25);
  vec3 c = rockFace(n, shade, m);
  float edgePx = g_near * sizePx;
  float facing = dot(n, KEY_LIGHT);
  float lit = smoothstep(ROCK_LIT_FROM[m], ROCK_LIT_TO[m], facing);
  if (matrix) { c = ROCK_DEEP[m] * (0.4 + 0.5 * chip.tone) + c * 0.3; lit *= 0.3; }
  // The far side is lit too, softly, by the light the floor throws back: it keeps its color.
  float back = max(dot(n.xy, RIM_DIRECTION), 0.0);
  c += ROCK_FILL[m] * (matrix ? 0.3 : 1.0) * (0.25 + 1.1 * back) * (0.6 + 0.8 * chip.tone) * (1.0 - lit);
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
    float thread = (1.0 - smoothstep(0.3, 1.5, webPx)) * step(web.pair, 0.55) * smoothstep(0.35, 0.65, mottle);
    float node = exp(-web.joint * web.joint / 0.02);
    float heart = exp(-dot(deep, deep) / 0.34);
    c += hot * (heart * (0.1 + 0.3 * web.tone) + thread * 0.45 + node * 0.4 * heart) * (1.0 - 0.75 * lit) * detail;
    // Frost: a cloudy cap where the light falls, crazed at its edge.
    float frost = smoothstep(0.42, 0.75, mottle * 0.7 + 0.45 * fineTone * along + 0.35 * dot(n.xy, KEY_LIGHT.xy));
    c = mix(c, vec3(0.42, 0.9, 1.06) * (0.35 + 0.65 * lit), frost * 0.4 * detail);
  }
  for (bool gem = m == ${ROCK_MINERAL.crystal} && !matrix && !bite; gem; gem = false) {
    // Light climbs each prism from its root and catches on flaws inside it.
    vec2 deep = p * 0.9 + slope * 0.1;
    float climb = exp(-r * r / 0.3);
    c += hot * climb * (0.18 + 0.4 * chip.tone) * (1.0 - 0.6 * lit);
    vec2 dq = deep * 7.0;
    vec2 dc = floor(dq);
    uint did = uint(int(dc.x) + 64) * 181u + uint(int(dc.y) + 64);
    vec2 dp = dq - dc - 0.2 - 0.6 * vec2(rockHash(seed, 12000u + did), rockHash(seed, 12600u + did));
    float spark = step(0.6, rockHash(seed, 13200u + did)) * exp(-dot(dp, dp) / 0.02);
    c += mix(hot, vec3(1.0), 0.4) * spark * (0.5 + 0.9 * climb) * detail;
  }
  for (bool gold = m == ${ROCK_MINERAL.metal} && !bite; gold; gold = false) {
    // Polished faces mirror a banded sky: hard strips of light that slide across as the block turns.
    vec3 sky = reflect(vec3(0.0, 0.0, -1.0), n);
    float bandAt = dot(sky.xy, normalize(KEY_LIGHT.xy)) * 1.5 + dot(seen, vec2(0.55, -0.35)) + 0.35 * chip.tone;
    float strip = smoothstep(0.3, 0.38, bandAt) * (1.0 - smoothstep(0.72, 0.9, bandAt))
      + 0.55 * smoothstep(-0.62, -0.57, bandAt) * (1.0 - smoothstep(-0.46, -0.41, bandAt));
    c = c * (0.62 + 0.3 * lit) + (ROCK_LIT[m] * 0.75 + vec3(0.16, 0.08, 0.05)) * strip * (0.35 + 0.75 * smoothstep(-0.7, 0.5, across));
    // Brushed and scored along the grain.
    vec2 brush = vec2(dot(p, grain) * 2.0, dot(p, vec2(-grain.y, grain.x)) * clamp(sizePx * 0.6, 8.0, 60.0));
    float score = rockNoise(brush, seed + 61u);
    c *= 1.0 + (score - 0.5) * 0.4 * detail;
    c += ROCK_LIT[m] * step(0.86, score) * 0.22 * detail * (0.25 + lit);
  }
  for (bool gritty = ROCK_GRIT[m] > 0.0; gritty; gritty = false) {
    float dust = clamp(sizePx / ${f(L$1.gritPixels)}, 4.0, 72.0);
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

  c *= 1.0 - ${f(L$1.damageDim)} * damage * (m == ${ROCK_MINERAL.rubble} ? 1.5 : 1.0);

  // The valley between two blocks falls dark before anything burns in it; a seeded few of the
  // real edges burn, tapering out and pooling into a bright bead where two of them meet.
  c *= 1.0 - ROCK_CLEFT[m] * g_cleft;
  float inside = smoothstep(0.0, 0.04, at.rim);
  float bead = 1.0 + 0.8 * exp(-(g_joint * g_joint + g_near * g_near) / 0.0016);
  // A seam's light stops at the next face: it fades over the last pixel, so that edge stays smooth.
  if (g_dim) { bead *= smoothstep(0.0, 1.6, edgePx); }
  float fine = smoothstep(${f(L$1.hairFromPixels)}, ${f(L$1.hairFullPixels)}, sizePx);
  c += (g_seam * bead + hot * g_hair * fine * (0.55 + 0.6 * lit)) * inside * (matrix ? 0.35 : 1.0);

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
      c = mix(c, vec3(0.3, 0.58, 0.72) * (0.28 + 0.72 * lit), blind * 0.58);
      c += vec3(0.56, 0.84, 0.95) * crazed * gash * (0.26 + 0.3 * lit);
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
      float widthPx = ${f(L$1.crackWidth)} * (0.25 + 1.5 * open) * (m == ${ROCK_MINERAL.rubble} ? 2.0 : 1.0) * sizePx;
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
        c += hot * ${f(L$1.crackGain)} * (1.0 + 0.7 * wearHeat) * open * (core + 0.3 * lip) * inside;
      }
      g_edge = min(g_edge, abs(d - drawn * 0.5));
    }
  }
  if (bite) {
    // A torn face: dark stone at the lip, burning toward the bottom of the cut.
    float depth = 1.0 - smoothstep(0.0, ${f(L$1.biteDepth)}, at.height);
    float ember = rockNoise(p * 6.0, seed + 51u);
    c = ROCK_DEEP[m] * 0.8 + c * 0.3 + hot * ${f(L$1.biteGlow)} * depth * depth * (0.25 + 0.9 * ember);
  }
  // The crystal's root: light at the heart of the cluster.
  c += hot * glow * exp(-r * r / 0.07) * (0.35 + 0.5 * mottle);

  // The rim: the edge of the mass catches the key, wide and hot there, gone on the far side.
  vec2 o = seen / max(r, 1e-4);
  float toKey = smoothstep(0.05, 0.95, dot(o, normalize(KEY_LIGHT.xy)));
  float fromRim = max(at.rim, 0.0);
  float wide = (0.035 + 0.13 * toKey) * (0.55 + 0.9 * along);
  float line = exp(-fromRim / wide) * (0.35 + 0.65 * smoothstep(0.1, 0.9, facing + 0.35 * chip.tone));
  float lip = (1.0 - smoothstep(0.6, 1.7, fromRim * sizePx)) * 0.8;
  vec3 blazing = mix(ident, hot, 0.35) * ROCK_RIM[m] * toKey * (line + lip) * (matrix ? 0.3 : 1.0);
  c += blazing * 0.8;
  // Opposite it, a breath of the light the floor throws back.
  float toFloor = smoothstep(0.3, 1.0, dot(o, RIM_DIRECTION));
  c += hot * toFloor * exp(-fromRim / 0.05) * 0.22 * (matrix ? 0.4 : 1.0);

  g_edge = min(g_edge, min(min(edgePx, chipPx), fineEdge));

  // Everything so far stays under white and keeps its hue; only blows, bursts and heat go past it.
  float peak = max(c.r, max(c.g, c.b));
  c = c * 1.2 / max(1.2, peak) + clamp(peak - 1.2, 0.0, 1.0) * 0.6 * sqrt(hot);
  // The hot edge and the pooled seams do go past it: they are what glows.
  c += (blazing * line * 0.7 + g_seam * smoothstep(0.7, 1.6, max(g_seam.r, g_seam.b)) * 0.55) * (1.0 - 0.5 * damage);
  c *= 1.0 + 0.4 * (1.0 - smoothstep(13.0, 34.0, sizePx));
  if (scorch > 0.0) {
    vec2 pit = hit;
    float q = dot(p - pit, p - pit) * (0.8 + 0.6 * along);
    c *= 1.0 - 0.6 * min(1.0, scorch * 1.4) * exp(-q / ${f(L$1.scorchSize * 2.6)});
    c += mix(${glslVec3(SHADING.flashColor)}, hot, 0.85) * scorch * scorch * ${f(L$1.scorchGain)} * exp(-q / ${f(L$1.scorchSize)});
  }
  vec3 thrown = burstLight(world, n, at.height * size) * mix(ROCK_LIT[m], vec3(1.0), 0.12) * (0.3 + 0.9 * shade) * ${f(L$1.burstGain)};
  vec3 contact = vec3(0.0);
  if (flash > 0.0) {
    // The struck face jumps, the blow's light rakes the faces turned toward it, the contact burns.
    vec3 blaze = mix(${glslVec3(SHADING.flashColor)}, ROCK_LIT[m], 0.85);
    if (at.index == struckPlane) { thrown += blaze * ${f(L$1.flashGain)} * flash * (0.3 + 1.1 * shade) * (0.55 + 0.45 * r); }
    vec3 toward = vec3(hit * ${f(L$1.spillOut)} - p, ${f(L$1.spillHeight)} - at.height * 0.5);
    float far = length(toward);
    vec3 local = normalize(vec3(-slope, 1.0));
    float spill = max(dot(local, toward / far), 0.0) * exp(-far * far / ${f(L$1.spillReach * L$1.spillReach)});
    thrown += blaze * spill * ${f(L$1.spillGain)} * flash * (1.0 - 0.45 * lit) * (0.35 + 0.8 * shade);
    float wide = max(1.0, size / ${f(L$1.spotFullSize)});
    float q = dot(p - hit, p - hit) * wide * wide;
    contact = mix(blaze, vec3(1.0, 0.95, 0.86), 0.4) * flash * ${f(L$1.spotGain)} * (exp(-q / ${f(L$1.spotCore)}) + 0.35 * exp(-q / ${f(L$1.spotBloom)}));
  }
  // Thrown light fills a face up to its cap in its own hue; only the contact point burns white.
  vec3 filled = c + thrown;
  float before = max(c.r, max(c.g, c.b));
  float after = max(filled.r, max(filled.g, filled.b));
  float most = min(${f(L$1.thrownPeak)}, before * ${f(L$1.thrownLift)} + ${f(L$1.thrownFloor)});
  c = filled * min(1.0, max(before, most) / max(after, 1e-4)) + contact;
  c *= 1.0 + ${f(L$1.heatLift)} * wearHeat;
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
/**
* Instanced SDF capsules: contours, stars, conduits, spokes, shots and cables.
* `u_widthScale` converts row widths to world units: 1 for world-sized lines,
* world units per CSS pixel for the contour floor, whose ink is sized on screen.
* Contour rows carry their level and rail in `i_tail.w` (`contourRowKey`; a hairline's level
* is half-integer, so the lock never matches it); the lock lights the level `u_focus.w`,
* only along the rail `u_focusRail` when that is not -1. With `u_floorLit` on (the
* contour pass) the floor lights lift the dim ink around every ship, rock and hearth,
* and the relief under each fragment (`u_floor`) shades it: ink on a slope facing the
* key light or a floor light reads brighter than ink on its far side.
*/
var LINE_VERTEX = `${HEADER}${VIEW}
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_segment;
layout(location = 2) in vec4 i_style; // half width, glow, r, g
layout(location = 3) in vec4 i_tail;  // b, alpha, occlusion, contour level and rail key
uniform float u_pixel;      // world units per device pixel
uniform float u_height;     // draw height for depth testing
uniform float u_widthScale; // world units per row width unit
uniform vec4 u_focus;       // x, y, strength (0 = off), contour level
uniform vec2 u_pulse;       // engage pulse radius, strength
uniform float u_focusRail;  // the lit rail of the focus level; -1: all of them
out vec2 v_local;
out vec2 v_world;
flat out float v_length;
flat out vec4 v_style;
flat out vec4 v_tail;
flat out float v_focused;
${CONTOUR_RAIL_GLSL}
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
  bool onRail = u_focusRail < 0.0 || abs(levelRail.y - u_focusRail) < 0.5;
  float focused = (u_focus.z > 0.0 || u_pulse.y > 0.0) && abs(levelRail.x - u_focus.w) < 0.25 && onRail
    ? 1.0 : 0.0;
  float lockMax = focused * (u_focus.z + u_pulse.y);
  float reach = halfWidth + ${glslFloat(CONTOUR_LOCK_LOOK.widen)} * u_widthScale * lockMax
    + glow * (1.0 + ${glslFloat(CONTOUR_LOCK_LOOK.glowGrowth)} * lockMax) * 2.5 + u_pixel * 1.5;
  float along = mix(-reach, len + reach, a_corner.x);
  v_local = vec2(along, a_corner.y * reach);
  vec2 world = a + t * along + n * a_corner.y * reach;
  v_world = world;
  v_length = len;
  v_style = vec4(halfWidth, glow, i_style.zw);
  v_tail = i_tail;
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
uniform float u_pixel;
uniform float u_widthScale;
uniform float u_glowAlpha;
uniform vec4 u_focus;      // x, y, strength (0 = off), contour level
uniform vec2 u_pulse;      // engage pulse radius, strength
uniform vec3 u_focusColor;
uniform float u_floorLit;  // 1: contour ink, lit by the floor lights
uniform sampler2D u_floor;
uniform vec4 u_floorMap;   // relief origin x, y, samples per world unit, 1 / samples per side (0: none)
out vec4 outColor;
${CONTOUR_LOCK_GLSL}
${FLOOR_LIGHT_GLSL}
${RELIEF_GLSL}
void main() {
  float dx = max(max(-v_local.x, v_local.x - v_length), 0.0);
  float d = length(vec2(dx, v_local.y));
  vec3 color = vec3(v_style.z, v_style.w, v_tail.x);
  float alpha = v_tail.y;
  float pocket = 1.0;
  if (u_floorLit > 0.5) {
    vec3 n = u_floorMap.w > 0.0
      ? reliefSampleNormal(sampleReliefFast(u_floor, v_world, u_floorMap))
      : vec3(0.0, 0.0, 1.0);
    pocket = litInkOn(v_world, n, color, alpha);
  }
  float halfWidth = v_style.x;
  float glowRadius = max(v_style.y, 1e-4);
  float glowGain = 1.0;
  if (v_focused > 0.5) {
    // The lock look is sized in CSS pixels, like the contour ink it lights.
    float lock = contourLock(v_world, u_focus, u_pulse);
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
  outColor = vec4(color * light, min(1.0, core * alpha) * v_tail.z);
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
layout(location = 6) in vec4 i_g; // callsign rgb, engine level
flat out vec2 v_cargo;
flat out vec3 v_accent;
uniform float u_heroes; // 1: drawing only hero hulls' light; 0: everything else
${`
uniform float u_shadow;
uniform vec2 u_shadowDir;
uniform float u_time;     // effects-clock seconds, for the beacon strobe
out vec3 v_normal;
flat out float v_glowOnly;
flat out float v_strobe;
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
  vec3 p = bankAndTurn(local, i_b.z, i_a.w);
  v_normal = bankAndTurn(t1.xyz, i_b.z, i_a.w);
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_edge = t0.w;
  v_identity = i_c;
  v_look = i_d;
  v_cargo = i_f.xy;
  v_accent = i_g.rgb;
  v_rim = i_e.z;
  // A hero hull is drawn whole in its own tile (heroHulls.ts); the scene keeps only its light for the bloom.
  v_glowOnly = i_e.w > 0.5 ? 1.0 : 0.0;
  v_strobe = beaconStrobe(u_time, beaconPhase(local));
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
  float contact = ${glslFloat(ROCK_SHADOW.contact)} * (1.0 - smoothstep(0.5, ${glslFloat(ROCK_SHADOW.spread)}, length(v_local - v_cast * 0.3)));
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
out vec2 v_local;
out vec2 v_world;
${ROCK_FORM_GLSL}
void main() {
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
  // Facets, seams and chips meet at hard edges: near one, three more looks smooth it. A loop, not
  // a branch: a software renderer skips only what a loop leaves out. Each look counts for less the
  // brighter it is, so a white-hot seam does not step.
  vec3 light = vec3(0.0);
  float weight = 0.0;
  float cover = 0.0;
  float looks = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 apart = (i == 0 ? vec2(-0.12, -0.37) : i == 1 ? vec2(0.12, 0.37) : i == 2 ? vec2(0.37, -0.12) : vec2(-0.37, 0.12)) / sizePx;
    vec4 lit = rockPixel(int(v_b.x + 0.5), v_local + apart, vec2(cos(v_a.w), sin(v_a.w)),
                         sizePx, int(v_d.x + 0.5), uint(v_b.y), v_c.x, clamp(v_d.w, 0.0, 1.0), v_d.y,
                         v_b.z, v_c.yz * (v_e.w - 0.05), v_struckPlane, v_e.z, v_e.xy, v_world, v_a.z);
    float counts = lit.a / (1.0 + max(lit.r, max(lit.g, lit.b)));
    light += lit.rgb * counts;
    weight += counts;
    cover += lit.a;
    looks += 1.0;
    if (lit.a >= 1.0 && g_edge > 1.4) { break; }
  }
  if (cover <= 0.0) { discard; }
  cover /= looks;
  light /= weight;
  // A half-covered pixel of a rim brighter than white must still read as half.
  light *= mix(1.0 / max(1.0, max(light.r, max(light.g, light.b))), 1.0, cover);
  outColor = vec4(light * cover, cover) * v_b.w;
}`;
var MESH_FRAGMENT = `${HEADER}
in vec3 v_normal;
flat in float v_glowOnly;
flat in float v_strobe;
flat in float v_material;
flat in float v_jitter;
in float v_edge;
flat in vec4 v_identity;
flat in vec4 v_look;
flat in float v_rim;
in vec2 v_world;
flat in vec2 v_cargo;
flat in vec3 v_accent;
uniform float u_shadow;
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${BURST_LIGHT_GLSL}
${ACCENT_GLSL}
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
  } else if (v_material == ${MESH_MATERIAL.accent}.0) {
    base = accentPaint(v_accent, v_jitter);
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
* white-hot core where the ribbon is still hot.
*/
var RIBBON_VERTEX_SHADER = `${HEADER}${VIEW}
layout(location = 0) in vec4 a_point; // x, y, across, heat
layout(location = 1) in vec4 a_color;
out float v_across;
out float v_heat;
out vec4 v_color;
void main() {
  v_across = a_point.z;
  v_heat = a_point.w;
  v_color = a_color;
  gl_Position = clipAt(a_point.xy, 12.0);
}`;
var RIBBON_FRAGMENT = `${HEADER}
in float v_across;
in float v_heat;
in vec4 v_color;
out vec4 outColor;
void main() {
  float across = v_across * v_across;
  float haze = exp(-across * ${glslFloat(RIBBON_LOOK.hazeFalloff)});
  float core = exp(-across * ${glslFloat(RIBBON_LOOK.coreFalloff)}) * v_heat;
  vec3 c = (v_color.rgb * haze * ${glslFloat(RIBBON_LOOK.hazeGain)}
    + ${glslVec3(RIBBON_LOOK.core)} * core * ${glslFloat(RIBBON_LOOK.coreGain)}) * v_color.a;
  outColor = vec4(c, 0.0);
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
/**
* One composite: the contour floor (the relief shaded per pixel, deep star dust,
* floor-light pools raking across the relief and contact shadows) under the scene,
* bloom, tonemap shoulder, vignette, dither. The scene target starts
* transparent and every pass blends premultiplied, so its alpha is how much of the
* floor is covered.
*/
var COMPOSITE_FRAGMENT = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform sampler2D u_floor;
uniform float u_bloomGain;
uniform float u_aspect;
uniform vec4 u_sceneRect;
uniform vec4 u_world;    // view center x, y, visible world width, height
uniform vec4 u_floorMap; // relief origin x, y, samples per world unit, 1 / samples per side (0: no floor)
uniform vec3 u_void;
uniform vec2 u_dustScale; // world units per device pixel, world units per CSS pixel
uniform vec2 u_dustStreak; // the dust's speed streak, half-length vector in world units
out vec4 outColor;
${SHADING_GLSL}
${SCENE_RECT_GLSL}
${RELIEF_GLSL}
${STAR_DUST_GLSL}
${FLOOR_LIGHT_GLSL}
${POST_GLSL}
void main() {
  vec4 scene = texture(u_scene, sceneUv(v_uv * u_sceneRect.xy));
  vec2 world = u_world.xy + (v_uv - 0.5) * vec2(u_world.z, -u_world.w);
  vec3 floorColor = u_void;
  vec3 n = vec3(0.0, 0.0, 1.0);
  if (scene.a < 0.999) {
    if (u_floorMap.w > 0.0) {
      vec4 relief = sampleRelief(u_floor, world, u_floorMap);
      n = reliefSampleNormal(relief);
      floorColor = shadeRelief(relief, world, u_dustScale.x);
    }
    floorColor += starDust(world, u_world.xy, u_dustStreak, u_dustScale.x, u_dustScale.y);
    if (u_lightCount > 0) {
      // Floor lights pool their color on the relief; bodies sit in a soft contact shadow.
      float gain;
      vec3 tint;
      vec3 ground;
      float shade;
      floorLightOn(world, n, gain, tint, ground, shade);
      floorColor = floorColor * (1.0 - ${glslFloat(FLOOR_LIGHT.shadow)} * shade) + ground;
    }
  }
  vec3 c = scene.rgb + floorColor * (1.0 - scene.a) + texture(u_bloom, v_uv).rgb * u_bloomGain;
  c = vec3(tonemapShoulder(c.r), tonemapShoulder(c.g), tonemapShoulder(c.b));
  c = screenFinish(c, v_uv, u_aspect);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(c, 1.0);
}`;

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
		stencils: [[
			.68,
			-.02,
			.8,
			.02
		]],
		enamel: [[
			.42,
			-.15,
			.48,
			.15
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
		stencils: [[
			.17,
			.79,
			.32,
			.805
		], [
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
		numbers: [[
			.16,
			.66,
			.1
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
			stencils: [[
				-.5,
				.56,
				-.36,
				.572
			]],
			hazard: [[
				-.62,
				.52,
				-.575,
				.68
			]],
			numbers: [[
				-.34,
				.625,
				.05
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
			]],
			enamel: [[
				-.18,
				.255,
				-.14,
				.52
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
var FIRE$1 = {
	scout: {
		/** Reach of each bell's light, spine first, and its soot: how far ahead, how wide, how deep. */
		bells: [
			.3,
			.24,
			.24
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
		bells: [.34, .34],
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
	const { bellSoot, gunSoot } = FIRE$1[kitId];
	const bells = shipBells(kitId, loadout).filter((bell) => bell.p >= 0);
	const gun = shipGun(kitId, loadout);
	return {
		plates: all("plates"),
		lines: all("lines"),
		slots: all("slots"),
		rivets: all("rivets"),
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
	const fire = FIRE$1[kitId];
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
		for (const bar of [...plan.stencils, ...plan.hazard]) box(c, bar);
	});
	for (const [x, y, height] of plan.numbers) for (const side of [y, -y]) DIGIT_BARS.forEach((bars, digit) => {
		for (const [x0, y0, x1, y1] of bars) c.fillRect(x + digit * height * .75 + x0 * height, side - height / 2 + y0 * height, (x1 - x0) * height, (y1 - y0) * height);
	});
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
/** Model height the height map's full range covers. */
var HEIGHT_RANGE = .5;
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
layout(location = 5) in vec4 i_f; // cargo fill, cargo lamp, muzzle light, unused
layout(location = 6) in vec4 i_g; // callsign rgb, engine level
uniform vec4 u_view; // center x, center y, clip units per world unit x, y
uniform float u_time;
out vec3 v_local;
out vec3 v_normal;
out vec2 v_world;
out vec3 v_worldNormal;
flat out float v_material;
flat out float v_jitter;
flat out float v_strobe;
flat out vec4 v_identity;
flat out vec4 v_look;
flat out vec4 v_cargo;
flat out vec4 v_accent;
flat out vec3 v_key;
flat out vec3 v_eye;
flat out float v_rim;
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
  vec3 p = bankAndTurn(local, i_b.z, i_a.w);
  v_normal = t1.xyz;
  v_material = floor(t1.w + 0.001);
  v_jitter = t1.w - v_material;
  v_strobe = beaconStrobe(u_time, beaconPhase(v_local));
  v_identity = i_c;
  v_look = i_d;
  v_cargo = i_f;
  v_accent = i_g;
  v_rim = i_e.z;
  v_key = toModel(KEY_LIGHT, i_b.z, i_a.w);
  v_eye = toModel(vec3(0.0, 0.0, 1.0), i_b.z, i_a.w);
  vec2 world = placeVertex(i_a.xy, p.xy, i_a.z);
  v_world = world;
  v_worldNormal = bankAndTurn(t1.xyz, i_b.z, i_a.w);
  gl_Position = vec4((world - u_view.xy) * u_view.zw, 0.3 - p.z * 0.5, 1.0);
}`;
var HERO_FRAGMENT = `${HEADER}${MAP_GLSL}
in vec3 v_local;
in vec3 v_normal;
in vec2 v_world;
in vec3 v_worldNormal;
flat in float v_material;
flat in float v_jitter;
flat in float v_strobe;
flat in vec4 v_identity;
flat in vec4 v_look;
flat in vec4 v_cargo;
flat in vec4 v_accent;
flat in vec3 v_key;
flat in vec3 v_eye;
flat in float v_rim;
uniform sampler2D u_surface; // open sky, edge wear, height, coverage
uniform sampler2D u_lamps;   // groove slope x, y, bell light, gun light
uniform sampler2D u_detail;  // tone, white marking, callsign marking
out vec4 outColor;
${SHADING_GLSL}
${MATERIAL_GLSL}
${ACCENT_GLSL}
${CARGO_GLSL}
${BURST_LIGHT_GLSL}
/** The shade other parts cast here: walk the height map toward the key light. */
float keyShadow(vec3 p) {
  float shade = 0.0;
  float step = 0.018;
  float t = 0.02;
  for (int i = 0; i < 9; i++) {
    vec3 q = p + v_key * t;
    vec4 s = textureLod(u_surface, mapUv(q.xy), 0.0);
    shade = max(shade, smoothstep(0.004, 0.022 + t * 0.12, s.b * HEIGHT_RANGE * s.a - q.z));
    t += step;
    step *= 1.22;
  }
  return 1.0 - shade;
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
  bool lamp = m == ${MESH_MATERIAL.emissive}.0 || m == ${MESH_MATERIAL.trim}.0 || m == ${MESH_MATERIAL.beacon}.0;
  if (m == ${MESH_MATERIAL.beacon}.0) {
    emissive *= v_strobe;
  } else if (m == ${MESH_MATERIAL.cargo}.0) {
    fillCargoCell(v_jitter, v_cargo.x, v_cargo.y, base, gloss, emissive);
  } else if (m == ${MESH_MATERIAL.accent}.0) {
    base = accentPaint(v_accent.rgb, v_jitter);
  }
  float metal = m == ${MESH_MATERIAL.metal}.0 ? 1.0 : 0.0;
  float glass = m == ${MESH_MATERIAL.glass}.0 ? 1.0 : 0.0;
  if (!lamp && glass < 0.5) {
    // Markings: enamel in the callsign color, white stencils, amber where both lie.
    vec3 white = vec3(0.8, 0.84, 0.87);
    base = mix(base, accentPaint(v_accent.rgb, 0.08), detail.b);
    base = mix(base, mix(white, vec3(0.95, 0.6, 0.12), detail.b), detail.g);
    base *= detail.r * 2.0;
    // Paint rubs through to bright steel along edges and collects soot in the corners.
    float wear = surface.g * 2.0 - 1.0;
    base = mix(base, base * 0.6 + vec3(0.36, 0.4, 0.44), clamp(wear * 1.1, 0.0, 0.62));
    base *= 1.0 - 0.45 * clamp(-wear, 0.0, 1.0);
  }
  float open = surface.r;
  vec3 n = normalize(v_normal);
  n = normalize(n + vec3((lamps.rg * 2.0 - 1.0) * 1.6 * (1.0 - glass), 0.0));
  float shadow = keyShadow(v_local);
  float lambert = max(dot(n, v_key), 0.0) * shadow;
  float facing = clamp(dot(n, v_eye), 0.0, 1.0);
  vec3 h = normalize(v_key + v_eye);
  // Sky from above, a cool fill from the far side, and crew light bounced off the floor.
  vec3 ambient = mix(vec3(0.045, 0.06, 0.1), vec3(0.2, 0.24, 0.33), facing) * open * open;
  vec3 light = ambient + vec3(1.0, 0.965, 0.9) * 1.55 * lambert
    + v_identity.rgb * 0.1 * (1.0 - facing) * open;
  vec3 color = base * light * (1.0 - 0.45 * metal);
  float highlight = pow(max(dot(n, h), 0.0), 14.0 + 46.0 * gloss) * (0.1 + 0.5 * gloss) * shadow;
  vec3 mirror = surroundings(reflect(-v_eye, n)) * (0.35 + 0.65 * open) * mix(0.4, 1.0, shadow);
  float fresnel = pow(1.0 - facing, 4.0);
  color += vec3(1.0, 0.95, 0.87) * highlight;
  color += mirror * mix(vec3(0.05 + 0.3 * fresnel), base * 1.25, metal);
  // Canopy: deep crew-tinted glass that glows where the key light passes through it to the far
  // side, under two crisp window reflections that slide over it as the hull turns and banks.
  if (glass > 0.5) {
    float key = dot(reflect(-v_eye, n), v_key);
    float through = smoothstep(0.75, -0.25, dot(n, v_key));
    float windows = smoothstep(0.86, 0.9, key) + 0.35 * smoothstep(0.62, 0.66, key) * smoothstep(0.76, 0.72, key);
    color = v_identity.rgb * v_identity.rgb * (0.08 + 0.85 * through) + mirror * (0.12 + 0.7 * fresnel)
      + vec3(1.0, 0.97, 0.92) * windows * (0.4 + 0.6 * shadow) + emissive;
  } else {
    color += emissive;
  }
  // Bell light washes the tail in the exhaust color, warmed near the fire; guns flash the nose.
  vec3 flame = mix(v_accent.rgb, vec3(1.0, 0.62, 0.3), 0.45);
  color += flame * lamps.b * v_accent.a * (0.12 + 1.5 * base) * (0.4 + 0.6 * open);
  color += vec3(1.0, 0.9, 0.68) * lamps.a * v_cargo.z * (0.08 + 0.9 * base);
  // A blow or a rock bursting nearby lights the plating turned toward it.
  color += burstLight(v_world, normalize(v_worldNormal), 0.0) * (base + 0.12);
  // A thin crew-colored rim on faces that turn away from the eye.
  color += v_identity.rgb * fresnel * 0.22 * v_rim * open;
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
  // A thin crew-colored rim just inside the outline on the side the key light strikes.
  vec2 toward = vec2(${glslFloat(-RIM_DIRECTION[0])}, ${glslFloat(RIM_DIRECTION[1])}) * u_rim.w;
  float open = 1.0 - (tile(v_uv + toward * 0.5).a * 0.5 + tile(v_uv + toward).a * 0.5);
  vec3 c = h.rgb + u_rim.rgb * open * h.a;
  c += texture(u_bloom, v_screen).rgb * u_bloomGain * 0.35 * h.a;
  c = screenFinish(c, v_screen, u_aspect);
  outColor = vec4(c, h.a);
}`;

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
/** The outline rim: width as a share of the hull's reach, and its strength per unit of rim. */
var RIM = {
	width: .03,
	gain: .26
};
/** How far a level hull's shadow falls from it, in hull radii, and how far a full bank slides it. */
var SHADOW = {
	offset: .2,
	bankSlide: .22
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
			gl.uniform4f(u.u_rim, rows[o + 8] * strength, rows[o + 9] * strength, rows[o + 10] * strength, RIM.width * span / 2);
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

var VOID = hexToRgb("#000011");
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
var GlSceneRenderer = class GlSceneRenderer {
	gl;
	owner;
	floatTargets;
	maxSamples;
	line;
	mesh;
	rock;
	rockShadow;
	particle;
	ribbon;
	bright;
	blur;
	composite;
	atlas;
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
	floorTexture = null;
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
			"u_focus",
			"u_pulse",
			"u_focusColor",
			"u_focusRail",
			"u_floorLit",
			"u_floor",
			"u_floorMap",
			"u_lights",
			"u_lightCount"
		]);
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
		this.composite = this.link(FULLSCREEN_VERTEX, COMPOSITE_FRAGMENT, [
			"u_scene",
			"u_bloom",
			"u_floor",
			"u_bloomGain",
			"u_aspect",
			"u_sceneRect",
			"u_world",
			"u_floorMap",
			"u_void",
			"u_dustScale",
			"u_dustStreak",
			"u_lights",
			"u_lightCount"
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
		this.contourArray = this.lineArray(corners, this.contourBuffer, 0);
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
		gl.bufferData(gl.ARRAY_BUFFER, capacity.ribbonSegments * 6 * 8 * 4, gl.DYNAMIC_DRAW);
		this.ribbonArray = owner.vertexArray();
		gl.bindVertexArray(this.ribbonArray);
		for (let i = 0; i < 2; i++) {
			gl.enableVertexAttribArray(i);
			gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
		}
		gl.bindVertexArray(null);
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
				current.bloomB
			], [
				current.sceneFbo,
				current.bloomAFbo,
				current.bloomBFbo,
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
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		const bytes = config.width * config.height * texelBytes * (samples >= 2 ? 1 + samples : 1) + config.width * config.height * 4 * Math.max(1, samples) + bloomWidth * bloomHeight * texelBytes * 2;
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
		gl.uniform4f(lu.u_focus, focus.x, focus.y, focus.strength, focus.level);
		gl.uniform1f(lu.u_focusRail, focus.rail);
		gl.uniform2f(lu.u_pulse, focus.pulseRadius, focus.pulseStrength);
		gl.uniform3f(lu.u_focusColor, focus.color[0], focus.color[1], focus.color[2]);
		gl.uniform1f(lu.u_widthScale, 1 / view.zoom);
		gl.uniform1f(lu.u_glowAlpha, CONTOUR_INK.glowAlpha);
		gl.uniform1f(lu.u_floorLit, 1);
		this.bindFloor(lu.u_floor, lu.u_floorMap);
		this.setLights(lu.u_lights, lu.u_lightCount, frame);
		if (this.contourCount > 0) {
			gl.blendEquation(gl.MAX);
			gl.bindVertexArray(this.contourArray);
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.contourCount);
			gl.blendEquation(gl.FUNC_ADD);
			stats.drawCalls += 1;
		}
		gl.uniform4f(lu.u_focus, 0, 0, 0, 0);
		gl.uniform2f(lu.u_pulse, 0, 0);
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
		if (targets.msaaFbo) {
			gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.msaaFbo);
			gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.sceneFbo);
			gl.blitFramebuffer(0, 0, sceneWidth, sceneHeight, 0, 0, sceneWidth, sceneHeight, gl.COLOR_BUFFER_BIT, gl.NEAREST);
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
		this.setLights(cu.u_lights, cu.u_lightCount, frame);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		stats.drawCalls += 1;
		stats.drawCalls += this.heroes.drawQuads(frame, targets.bloomA, BLOOM_GAIN);
		gl.bindVertexArray(null);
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
			const floats = frame.ribbonSegmentCount * 6 * 8;
			gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.ribbons, 0, floats);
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
				data[o + 10] = 0;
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
		if (this.floorTexture && this.floorDim !== floor.dim) {
			this.owner.releaseTargets([this.floorTexture], [], []);
			this.floorTexture = null;
		}
		if (!this.floorTexture) {
			this.floorTexture = this.owner.texture(floor.dim, floor.dim, gl.RGBA16F);
			this.floorDim = floor.dim;
			this.linear();
		}
		gl.bindTexture(gl.TEXTURE_2D, this.floorTexture);
		gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, floor.dim, floor.dim, gl.RGBA, gl.FLOAT, floor.samples);
		this.frameStats.uploadedBytes += floor.samples.byteLength;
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

/** The Canvas 2D surface the scene's twin paints on, and its cached color strings. */
var colorStyles = /* @__PURE__ */ new Map();
/** Display color (0..1+, tonemapped) as a cached CSS color string. */
function colorStyle(r, g, b, alpha = 1) {
	return byteStyle(Math.round(Math.min(1, Math.max(0, tonemapShoulder(r))) * 255), Math.round(Math.min(1, Math.max(0, tonemapShoulder(g))) * 255), Math.round(Math.min(1, Math.max(0, tonemapShoulder(b))) * 255), alpha);
}
function byteStyle(ri, gi, bi, alpha) {
	const ai = Math.round(Math.min(1, Math.max(0, alpha)) * 100);
	const key = ((ri * 256 + gi) * 256 + bi) * 101 + ai;
	let style = colorStyles.get(key);
	if (style === void 0) {
		if (colorStyles.size > 8192) colorStyles.clear();
		style = ai === 100 ? `rgb(${ri},${gi},${bi})` : `rgba(${ri},${gi},${bi},${ai / 100})`;
		colorStyles.set(key, style);
	}
	return style;
}
/**
* The steps, in bytes, of light drawn as lines. Relief, floor lights and faults tint every segment
* a little differently, so exact colors would cost a stroke a segment; steps this small do not
* show on a line a pixel or two wide.
*/
var LINE_LIGHT_STEP = 4;
/**
* What a line of display color `(r, g, b)` at `alpha` adds to the pixels under it, in whole
* `LINE_LIGHT_STEP`s; null when it would add nothing. Only for strokes that add light.
*/
function lineLight(r, g, b, alpha) {
	const steps = Math.min(1, Math.max(0, alpha)) * 255 / LINE_LIGHT_STEP;
	const byte = (value) => {
		const added = Math.round(Math.min(1, Math.max(0, tonemapShoulder(value))) * steps);
		return Math.min(255, added * LINE_LIGHT_STEP);
	};
	const [ri, gi, bi] = [
		byte(r),
		byte(g),
		byte(b)
	];
	return ri + gi + bi === 0 ? null : byteStyle(ri, gi, bi, 1);
}

/**
* Rocks in the Canvas 2D twin: the faces their planes cut (`rockDrawing`) filled
* with the light the WebGL2 shader gives them, then the seams that burn along
* their edges, the cracks and bites of damage, the rim, the crystal's core, a
* hit's flash and scorch, and the shadows. The per-pixel grain, veils and pits
* are the shader's alone.
*/
var L = ROCK_LIGHT;
var rock = {
	x: 0,
	y: 0,
	size: 1,
	cos: 1,
	sin: 0,
	alpha: 1,
	hitX: 1,
	hitY: 0,
	squash: 0,
	mineral: 0,
	seed: 0,
	damage: 0,
	heat: 0,
	fault: 0
};
var color = [
	0,
	0,
	0
];
var burst$1 = [
	0,
	0,
	0
];
var seam = {
	burn: 0,
	hair: 0
};
var BLACK = [
	0,
	0,
	0
];
/** Rocks over this radius (device pixels) show the smaller facets their faces are chipped into. */
var CHIPPED_FROM = 18;
var CHIP_CONTRAST = .75;
function read(d, o) {
	const angle = d[o + 3];
	rock.x = d[o];
	rock.y = d[o + 1];
	rock.size = d[o + 2];
	rock.cos = Math.cos(angle);
	rock.sin = Math.sin(angle);
	rock.seed = d[o + 5];
	rock.alpha = d[o + 7];
	rock.damage = d[o + 8];
	rock.hitX = d[o + 9];
	rock.hitY = d[o + 10];
	rock.squash = d[o + 11];
	rock.mineral = d[o + 12];
	rock.heat = Math.min(1, Math.max(0, d[o + 15]));
	rock.fault = rockFaultAngle(rock.seed, d[o + 16], d[o + 17]);
}
function worldX(lx, ly) {
	const along = (lx * rock.hitX + ly * rock.hitY) * rock.squash;
	const x = lx - rock.hitX * along;
	const y = ly - rock.hitY * along;
	return rock.x + (rock.cos * x - rock.sin * y) * rock.size;
}
function worldY(lx, ly) {
	const along = (lx * rock.hitX + ly * rock.hitY) * rock.squash;
	const x = lx - rock.hitX * along;
	const y = ly - rock.hitY * along;
	return rock.y + (rock.sin * x + rock.cos * y) * rock.size;
}
/** Add one polygon (rock-local corners) to the current path, offset by (dx, dy) world units. */
function trace(ctx, at, dx, dy) {
	for (let k = 0; k < at.length; k += 2) {
		const x = worldX(at[k], at[k + 1]) + dx;
		const y = worldY(at[k], at[k + 1]) + dy;
		if (k === 0) ctx.moveTo(x, y);
		else ctx.lineTo(x, y);
	}
	ctx.closePath();
}
/** A light style: `c` scaled by `gain` and the rock's alpha, for additive strokes and fills. */
function light(c, gain) {
	const k = gain * rock.alpha;
	return colorStyle(c[0] * k, c[1] * k, c[2] * k);
}
/** Brightness steps the edges of a rock are stroked in: one path a step, however many edges it has. */
var EDGE_STEPS = [
	.2,
	.5,
	1
];
/** Edges of one kind waiting to be stroked, grouped by `EDGE_STEPS`; each step shines at its mean. */
var EdgeBatch = class {
	steps = [0, ...EDGE_STEPS].map(() => ({
		at: [],
		total: 0
	}));
	add(gain, ax, ay, bx, by) {
		const step = this.steps[EDGE_STEPS.filter((from) => gain >= from).length];
		if (gain > 0 && step) {
			step.at.push(worldX(ax, ay), worldY(ax, ay), worldX(bx, by), worldY(bx, by));
			step.total += gain;
		}
	}
	/** Stroke every step with each `[share of its gain, width]`, then empty the batch. */
	stroke(ctx, c, passes) {
		for (const step of this.steps) {
			const { at } = step;
			if (at.length === 0) continue;
			ctx.beginPath();
			for (let k = 0; k < at.length; k += 4) {
				ctx.moveTo(at[k], at[k + 1]);
				ctx.lineTo(at[k + 2], at[k + 3]);
			}
			const gain = step.total / (at.length / 4);
			for (const [share, width] of passes) {
				ctx.strokeStyle = light(c, gain * share);
				ctx.lineWidth = width;
				ctx.stroke();
			}
			at.length = 0;
			step.total = 0;
		}
	}
};
var CanvasRocks = class {
	rims = new EdgeBatch();
	burns = new EdgeBatch();
	hairs = new EdgeBatch();
	/** The soft contact shadow round each foot and the outline cast along (sx, sy). */
	paintShadows(ctx, frame, sx, sy) {
		const d = frame.rocks;
		for (let i = 0; i < frame.rockCount; i++) {
			const o = i * 20;
			read(d, o);
			const reach = (d[o + 14] + ROCK_SHADOW.reach) * rock.size;
			const cx = rock.x + sx * reach * .3;
			const cy = rock.y + sy * reach * .3;
			const spread = ROCK_SHADOW.spread * rock.size;
			const contact = ctx.createRadialGradient(cx, cy, 0, cx, cy, spread);
			contact.addColorStop(0, colorStyle(0, 0, 0, ROCK_SHADOW.contact * rock.alpha));
			contact.addColorStop(.45, colorStyle(0, 0, 0, ROCK_SHADOW.contact * rock.alpha));
			contact.addColorStop(1, colorStyle(0, 0, 0, 0));
			ctx.fillStyle = contact;
			ctx.beginPath();
			ctx.arc(cx, cy, spread, 0, Math.PI * 2);
			ctx.fill();
			ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * rock.alpha);
			ctx.beginPath();
			const { outline } = rockDrawing(rockForms.form(d[o + 4]));
			trace(ctx, outline, sx * reach, sy * reach);
			ctx.fill();
		}
	}
	paint(ctx, frame, pixel) {
		const d = frame.rocks;
		for (let i = 0; i < frame.rockCount; i++) {
			const o = i * 20;
			read(d, o);
			const form = rockForms.form(d[o + 4]);
			const { facets, outline } = rockDrawing(form);
			const flash = d[o + 6];
			const a = rock.alpha;
			ctx.globalCompositeOperation = "source-over";
			const { deep } = rockSurface(rock.mineral);
			ctx.fillStyle = colorStyle(deep[0] * a, deep[1] * a, deep[2] * a, a);
			ctx.beginPath();
			trace(ctx, outline, 0, 0);
			ctx.fill();
			for (const facet of facets) {
				this.lightFacet(frame, facet, flash);
				ctx.fillStyle = colorStyle(color[0] * a, color[1] * a, color[2] * a, a);
				ctx.beginPath();
				for (const piece of facet.pieces) trace(ctx, piece.points, 0, 0);
				ctx.fill();
				if (rock.size / pixel > CHIPPED_FROM) this.chip(ctx, facet);
			}
			ctx.save();
			ctx.beginPath();
			trace(ctx, outline, 0, 0);
			ctx.clip();
			this.round(ctx);
			ctx.globalCompositeOperation = "lighter";
			this.strokeSeams(ctx, form, facets, pixel);
			this.strokeCracks(ctx, pixel);
			this.spot(ctx, 0, 0, Math.sqrt(.07) * 1.6, rockSurface(rock.mineral).veinColor, d[o + 13] * .5);
			const inset = d[o + 19] - .05;
			const pitX = rock.hitX * inset;
			const pitY = rock.hitY * inset;
			const scorch = d[o + 18];
			if (scorch > 0) {
				const reach = Math.sqrt(L.scorchSize) * 1.6;
				const { veinColor } = rockSurface(rock.mineral);
				this.spot(ctx, pitX, pitY, reach, veinColor, scorch * scorch * L.scorchGain * .6);
			}
			if (flash > 0) {
				const wide = Math.max(1, rock.size / L.spotFullSize);
				const bloom = Math.sqrt(L.spotBloom) * 1.6 / wide;
				this.spot(ctx, pitX, pitY, bloom, SHADING.flashColor, flash * .8);
				this.spot(ctx, pitX, pitY, Math.sqrt(L.spotCore) * 1.6 / wide, [
					1,
					.95,
					.86
				], flash * L.spotGain);
			}
			ctx.restore();
		}
		ctx.globalCompositeOperation = "source-over";
	}
	/** Break a big face into wedges round an off-centre point, each a shade lighter or darker than it. */
	chip(ctx, facet) {
		for (const { points } of facet.pieces) {
			const count = points.length / 2;
			let cx = 0;
			let cy = 0;
			let share = 0;
			for (let k = 0; k < count; k++) {
				const weight = .25 + rockHash(rock.seed + facet.plane, 300 + k);
				cx += points[k * 2] * weight;
				cy += points[k * 2 + 1] * weight;
				share += weight;
			}
			cx /= share;
			cy /= share;
			for (let k = 0; k < count; k++) {
				const next = (k + 1) % count;
				const tone = rockHash(rock.seed + facet.plane, 340 + k) - .55;
				const c = tone > 0 ? rockSurface(rock.mineral).lit : BLACK;
				const alpha = Math.abs(tone) * CHIP_CONTRAST * rock.alpha;
				ctx.fillStyle = colorStyle(c[0] * alpha, c[1] * alpha, c[2] * alpha, alpha);
				ctx.beginPath();
				trace(ctx, [
					cx,
					cy,
					points[k * 2],
					points[k * 2 + 1],
					points[next * 2],
					points[next * 2 + 1]
				], 0, 0);
				ctx.fill();
			}
		}
	}
	/** One mass, not a plate: lit toward the key, falling dark across to the far side. */
	round(ctx) {
		const flat = Math.hypot(KEY_LIGHT[0], KEY_LIGHT[1]);
		const dx = KEY_LIGHT[0] / flat * rock.size;
		const dy = KEY_LIGHT[1] / flat * rock.size;
		const { lit } = rockSurface(rock.mineral);
		const across = ctx.createLinearGradient(rock.x + dx, rock.y + dy, rock.x - dx, rock.y - dy);
		const a = .3 * rock.alpha;
		across.addColorStop(0, colorStyle(lit[0] * a, lit[1] * a, lit[2] * a, a));
		across.addColorStop(.4, colorStyle(0, 0, 0, 0));
		across.addColorStop(1, colorStyle(0, 0, 0, .5 * rock.alpha));
		ctx.fillStyle = across;
		ctx.fillRect(rock.x - rock.size, rock.y - rock.size, rock.size * 2, rock.size * 2);
	}
	/** The color of one whole facet, as the shader lights its middle. */
	lightFacet(frame, face, flash) {
		const surface = rockSurface(rock.mineral);
		const length = Math.hypot(face.gx, face.gy, 1);
		const nx = (-rock.cos * face.gx + rock.sin * face.gy) / length;
		const ny = (-rock.sin * face.gx - rock.cos * face.gy) / length;
		const nz = 1 / length;
		const { x: cx, y: cy } = face;
		const height = face.gx * cx + face.gy * cy + face.c;
		const bite = face.tag >= 2;
		const tone = face.tag - Math.floor(face.tag);
		rockFaceLight(rock.mineral, nx, ny, nz, tone, color);
		if (!bite && face.tag >= 1) for (const c of [
			0,
			1,
			2
		]) color[c] = surface.deep[c] * (.7 + .8 * tone) + color[c] * .12;
		const back = .25 + 1.1 * Math.max(0, -rockTowardKey(nx, ny));
		for (const c of [
			0,
			1,
			2
		]) color[c] += surface.fill[c] * back;
		const shade = rockFootShade(height) * (1 - L.damageDim * rock.damage) * (1 - surface.grit * .5);
		const deep = bite ? Math.max(0, 1 - height / L.biteDepth) ** 2 * L.biteGlow * .6 : 0;
		burstLightOn(frame.burstLights, frame.burstLightCount, worldX(cx, cy), worldY(cx, cy), nx, ny, nz, burst$1);
		const dx = rock.hitX * L.spillOut - cx;
		const dy = rock.hitY * L.spillOut - cy;
		const dz = L.spillHeight - height * .5;
		const far = Math.hypot(dx, dy, dz);
		const facing = Math.max(0, (-face.gx * dx - face.gy * dy + dz) / (length * far));
		const spill = flash * L.spillGain * facing * Math.exp(-(far * far) / (L.spillReach * L.spillReach));
		let before = 0;
		for (const c of [
			0,
			1,
			2
		]) {
			const own = Math.min(1.2, bite ? surface.deep[c] * .8 + color[c] * .3 : color[c] * shade);
			const blaze = SHADING.flashColor[c] + (surface.identity[c] - SHADING.flashColor[c]) * .75;
			const self = (own + surface.veinColor[c] * deep) * (1 + L.heatLift * rock.heat);
			before = Math.max(before, self);
			color[c] = self + (blaze * spill + burst$1[c] * (surface.lit[c] * .88 + .12) * L.burstGain) * (1 + L.heatLift * rock.heat);
		}
		const peak = Math.max(color[0], color[1], color[2]);
		const most = Math.min(L.thrownPeak, before * L.thrownLift + L.thrownFloor);
		const kept = Math.min(1, Math.max(before, most) / Math.max(peak, 1e-4));
		for (const c of [
			0,
			1,
			2
		]) color[c] *= kept;
	}
	/** The burning seams, the faint ones, and the rim along the outline. */
	strokeSeams(ctx, form, facets, pixel) {
		const surface = rockSurface(rock.mineral);
		const sizePx = rock.size / pixel;
		const fine = Math.min(1, Math.max(0, (sizePx - L.hairFromPixels) / (L.hairFullPixels - L.hairFromPixels)));
		const rimWide = rockRimWidth(sizePx) * pixel;
		for (const face of facets.flatMap(({ pieces }) => pieces)) {
			const count = face.across.length;
			for (let k = 0; k < count; k++) {
				const other = face.across[k];
				if (other === face.plane || other >= 0 && other < face.plane) continue;
				const ax = face.points[k * 2];
				const ay = face.points[k * 2 + 1];
				const bx = face.points[(k + 1) % count * 2];
				const by = face.points[(k + 1) % count * 2 + 1];
				const mx = (ax + bx) / 2;
				const my = (ay + by) / 2;
				if (other < 0) {
					const r = Math.hypot(mx, my) || 1;
					const rim = rockRim(rock.mineral, (rock.cos * mx - rock.sin * my) / r, (rock.sin * mx + rock.cos * my) / r);
					this.rims.add(rim, ax, ay, bx, by);
					continue;
				}
				const wear = rock.damage * rockFaultSpread(rock.fault, mx, my, rock.damage);
				rockSeam(rock.mineral, rockPlaneTag(form, face.plane), rockPlaneTag(form, other), rockValley(form, face.plane, other), wear + rock.heat, seam);
				if (seam.burn > 0) this.burns.add(seam.burn * (1 + L.heatVein * rock.heat) * .8, ax, ay, bx, by);
				else this.hairs.add(seam.hair * fine * .5, ax, ay, bx, by);
			}
		}
		const width = Math.max(pixel, surface.veinWidth * (.8 + .4 * rock.damage) * rock.size);
		this.rims.stroke(ctx, surface.identity, [
			[.08, rimWide * 5],
			[.14, rimWide * 2.6],
			[.5, rimWide]
		]);
		this.burns.stroke(ctx, surface.veinColor, [[.2, width * L.veinGlow], [1, width]]);
		this.hairs.stroke(ctx, surface.veinColor, [[1, pixel]]);
	}
	strokeCracks(ctx, pixel) {
		if (rock.damage <= 0 && rock.heat <= 0) return;
		const hot = rockSurface(rock.mineral).veinColor;
		const segments = rockCrackSegments(rock.seed);
		for (let i = 0; i < segments.length; i += 4) {
			const ax = segments[i];
			const ay = segments[i + 1];
			const bx = segments[i + 2];
			const by = segments[i + 3];
			const spread = rockFaultSpread(rock.fault, (ax + bx) / 2, (ay + by) / 2, rock.damage);
			const open = Math.min(1, rock.damage * spread * 1.1 + rock.heat);
			if (open <= .05) continue;
			ctx.beginPath();
			ctx.moveTo(worldX(ax, ay), worldY(ax, ay));
			ctx.lineTo(worldX(bx, by), worldY(bx, by));
			const width = Math.max(pixel, L.crackWidth * (.25 + 1.3 * open) * rock.size);
			this.strokeLight(ctx, hot, L.crackGain * open * .8, width);
		}
	}
	strokeLight(ctx, c, gain, width) {
		ctx.strokeStyle = light(c, gain);
		ctx.lineWidth = width;
		ctx.stroke();
	}
	/** A soft round light at rock-local (lx, ly), `reach` radii wide. */
	spot(ctx, lx, ly, reach, c, gain) {
		if (gain <= 0) return;
		const x = worldX(lx, ly);
		const y = worldY(lx, ly);
		const radius = reach * rock.size;
		const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
		glow.addColorStop(0, light(c, gain));
		glow.addColorStop(.4, light(c, gain * .45));
		glow.addColorStop(1, light(c, 0));
		ctx.fillStyle = glow;
		ctx.beginPath();
		ctx.arc(x, y, radius, 0, Math.PI * 2);
		ctx.fill();
	}
};

/**
* Lines of light for the Canvas 2D twin, stroked one path for each width and style. Added light
* lands the same in any order, and a scene's thousands of short segments share a few hundred
* looks, where a stroke for each segment would cost most of a frame.
*/
var LightStrokes = class {
	/** Segment ends (ax, ay, bx, by, ...) by line width, then by stroke style. */
	widths = /* @__PURE__ */ new Map();
	/** Adds one segment; a null `style` is light too faint to draw. */
	add(width, style, ax, ay, bx, by) {
		if (style === null) return;
		let styles = this.widths.get(width);
		if (styles === void 0) {
			styles = /* @__PURE__ */ new Map();
			this.widths.set(width, styles);
		}
		const ends = styles.get(style);
		if (ends === void 0) styles.set(style, [
			ax,
			ay,
			bx,
			by
		]);
		else ends.push(ax, ay, bx, by);
	}
	/** Strokes every line added since the last call. The context must be adding light. */
	stroke(ctx) {
		for (const [width, styles] of this.widths) {
			ctx.lineWidth = width;
			for (const [style, ends] of styles) {
				ctx.strokeStyle = style;
				ctx.beginPath();
				for (let i = 0; i < ends.length; i += 4) {
					ctx.moveTo(ends[i], ends[i + 1]);
					ctx.lineTo(ends[i + 2], ends[i + 3]);
				}
				ctx.stroke();
			}
		}
		this.widths.clear();
	}
};

/**
* The Canvas 2D twin of the WebGL2 world renderer. It paints the same
* `SceneFrame` rows with the same shading functions, facet by facet, so a
* browser without WebGL2, a lost GL context and the Node (Cairo) Wiki media
* recorder all show the same lit scene. It is deterministic: it reads no clock
* and no random source beyond the frame it is given.
*/
var VOID_STYLE = "#000011";
var corner0 = [
	0,
	0,
	0,
	0
];
/** Gaussian falloff exp(-(d/glow)^2) sampled at stops out to 1.6 glow radii. */
var GLOW_FALLOFF = [
	0,
	.25,
	.5,
	.75,
	1
].map((at) => [at, Math.exp(-((at * 1.6) ** 2))]);
var corner1 = [
	0,
	0,
	0,
	0
];
var corner2 = [
	0,
	0,
	0,
	0
];
var surface = {
	base: [
		0,
		0,
		0
	],
	gloss: 0,
	emissive: [
		0,
		0,
		0
	]
};
var shaded = [
	0,
	0,
	0
];
var burst = [
	0,
	0,
	0
];
var identity$1 = [
	0,
	0,
	0
];
var accent = [
	0,
	0,
	0
];
var normal = [
	0,
	0,
	0,
	0
];
var point = {
	x: 0,
	y: 0
};
var ink = {
	color: [
		0,
		0,
		0
	],
	alpha: 0,
	halfWidth: 0,
	glow: 0
};
var lit = {
	color: [
		0,
		0,
		0
	],
	alpha: 0,
	halfWidth: 0,
	glow: 0
};
var dust = {
	x: 0,
	y: 0,
	radius: 0,
	brightness: 0,
	warm: false
};
var floorSample = {
	gain: 0,
	tint: [
		0,
		0,
		0
	],
	ground: [
		0,
		0,
		0
	],
	shade: 0
};
var lightInk = {
	color: [
		0,
		0,
		0
	],
	alpha: 0,
	halfWidth: 0,
	glow: 0
};
/** The contour ink or fault light being painted, reused across frames. */
var lightStrokes = new LightStrokes();
/** (1 - u)² sampled for the ground glow's (1 - d²/R²)⁴ falloff, by radius share. */
var GROUND_FALLOFF = [
	0,
	.2,
	.4,
	.6,
	.8,
	1
].map((at) => [at, (1 - at * at) ** 4]);
/** Gaussian lock bands the twin re-strokes the locked level in, by lock strength. */
var LOCK_BANDS = [
	.25,
	.55,
	.9
];
var floorStyles = /* @__PURE__ */ new WeakMap();
var segmentRelief = {
	height: 0,
	slopeX: 0,
	slopeY: 0,
	cavity: 0
};
var segmentNormal = [
	0,
	0,
	1
];
/** The CSS color of one shaded floor sample, cached per patch. */
function floorStyle(relief, k) {
	let styles = floorStyles.get(relief);
	if (!styles) {
		styles = [];
		floorStyles.set(relief, styles);
	}
	let style = styles[k];
	if (style === void 0) {
		const c = relief.colors;
		style = `rgb(${c[k * 3]},${c[k * 3 + 1]},${c[k * 3 + 2]})`;
		styles[k] = style;
	}
	return style;
}
var CanvasSceneRenderer = class {
	rocks = new CanvasRocks();
	/**
	* Paint `frame` into `ctx`, whose backing store is `pixelRatio` device pixels per
	* CSS pixel. Leaves the context transform at identity.
	*/
	render(ctx, frame, pixelRatio) {
		const view = frame.view;
		ctx.save();
		try {
			ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
			ctx.globalCompositeOperation = "source-over";
			ctx.globalAlpha = 1;
			ctx.fillStyle = VOID_STYLE;
			ctx.fillRect(0, 0, view.width, view.height);
			const scale = pixelRatio * view.zoom;
			ctx.setTransform(scale, 0, 0, scale, pixelRatio * (view.width / 2 - view.centerX * view.zoom), pixelRatio * (view.height / 2 - view.centerY * view.zoom));
			const pixel = 1 / scale;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			this.paintFloor(ctx, frame);
			this.paintStarDust(ctx, frame, scale);
			this.paintGroundGlow(ctx, frame);
			this.paintContours(ctx, frame, pixel);
			this.paintContactShadows(ctx, frame);
			this.paintLines(ctx, frame.floorLines, frame.floorLineCount, pixel);
			this.paintShadows(ctx, frame);
			this.paintParticles(ctx, frame, pixel, "dust");
			this.paintRibbons(ctx, frame);
			this.rocks.paint(ctx, frame, pixel);
			this.paintMeshes(ctx, frame, pixel);
			this.paintLines(ctx, frame.lines, frame.lineCount, pixel);
			this.paintParticles(ctx, frame, pixel, "effects");
			ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
			ctx.globalCompositeOperation = "source-over";
			ctx.globalAlpha = 1;
			this.paintVignette(ctx, frame);
		} finally {
			ctx.restore();
		}
	}
	/**
	* The shaded relief: one rectangle per sample of `shadedReliefFor` centred on
	* it, merged into runs of equal color, where the GL composite shades the same
	* relief per pixel.
	*/
	paintFloor(ctx, frame) {
		if (!frame.floor) return;
		const relief = shadedReliefFor(frame.floor);
		const view = frame.view;
		const halfWidth = view.width / (2 * view.zoom);
		const halfHeight = view.height / (2 * view.zoom);
		const { cell, dim, originX, originY } = relief;
		const clampIndex = (value) => Math.min(dim - 1, Math.max(0, value));
		const i0 = clampIndex(Math.floor((view.centerX - halfWidth - originX) / cell + .5));
		const i1 = clampIndex(Math.ceil((view.centerX + halfWidth - originX) / cell + .5));
		const j0 = clampIndex(Math.floor((view.centerY - halfHeight - originY) / cell + .5));
		const j1 = clampIndex(Math.ceil((view.centerY + halfHeight - originY) / cell + .5));
		for (let j = j0; j <= j1; j++) {
			const y = originY + (j - .5) * cell;
			let runStart = i0;
			let runStyle = floorStyle(relief, j * dim + i0);
			for (let i = i0 + 1; i <= i1 + 1; i++) {
				const style = i <= i1 ? floorStyle(relief, j * dim + i) : "";
				if (style !== runStyle) {
					ctx.fillStyle = runStyle;
					ctx.fillRect(originX + (runStart - .5) * cell, y, (i - runStart) * cell + .5, cell + .5);
					runStart = i;
					runStyle = style;
				}
			}
		}
	}
	/** The deep star dust the GL composite lays per pixel, painted per visible lattice cell. */
	paintStarDust(ctx, frame, scale) {
		const view = frame.view;
		const cell = STAR_DUST.cell;
		const halfWidth = view.width / (2 * view.zoom);
		const halfHeight = view.height / (2 * view.zoom);
		const cssWorld = 1 / view.zoom;
		const devicePixel = 1 / scale;
		const shiftX = dustShift(view.centerX);
		const shiftY = dustShift(view.centerY);
		const [streakX, streakY] = frame.dustStreak;
		const streak = Math.hypot(streakX, streakY);
		const x0 = Math.floor((view.centerX - shiftX - halfWidth) / cell);
		const x1 = Math.floor((view.centerX - shiftX + halfWidth) / cell);
		const y0 = Math.floor((view.centerY - shiftY - halfHeight) / cell);
		const y1 = Math.floor((view.centerY - shiftY + halfHeight) / cell);
		for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
			if (!dustStarAt(cx, cy, dust)) continue;
			const [r, g, b] = dust.warm ? STAR_DUST.warm : STAR_DUST.cool;
			const size = Math.max(dust.radius * 2 * cssWorld, devicePixel);
			const coverage = Math.min(1, dust.radius * 2 * cssWorld / devicePixel);
			const spread = size / (size + 2 * streak);
			const style = colorStyle(r, g, b, Math.min(1, dust.brightness * coverage * spread));
			const x = dust.x + shiftX;
			const y = dust.y + shiftY;
			if (streak > 0) {
				ctx.strokeStyle = style;
				ctx.lineWidth = size;
				ctx.beginPath();
				ctx.moveTo(x - streakX, y - streakY);
				ctx.lineTo(x + streakX, y + streakY);
				ctx.stroke();
			} else {
				ctx.fillStyle = style;
				ctx.fillRect(x - size / 2, y - size / 2, size, size);
			}
		}
	}
	/** Each floor light pools its color on the void, as the GL composite adds its ground glow. */
	paintGroundGlow(ctx, frame) {
		const rows = frame.floorLights;
		ctx.globalCompositeOperation = "lighter";
		for (let i = 0; i < frame.floorLightCount; i++) {
			const o = i * 8;
			const x = rows[o];
			const y = rows[o + 1];
			const reach = rows[o + 2];
			const strength = rows[o + 3] * FLOOR_LIGHT.groundGlow;
			const glow = ctx.createRadialGradient(x, y, 0, x, y, reach);
			for (const [at, share] of GROUND_FALLOFF) glow.addColorStop(at, colorStyle(rows[o + 4] * strength * share, rows[o + 5] * strength * share, rows[o + 6] * strength * share));
			ctx.fillStyle = glow;
			ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
		}
		ctx.globalCompositeOperation = "source-over";
	}
	/** Bodies sit in a soft contact shadow that darkens the floor and its ink under them. */
	paintContactShadows(ctx, frame) {
		const rows = frame.floorLights;
		for (let i = 0; i < frame.floorLightCount; i++) {
			const o = i * 8;
			const radius = rows[o + 7];
			if (radius <= 0) continue;
			const x = rows[o];
			const y = rows[o + 1];
			const shadow = ctx.createRadialGradient(x, y, 0, x, y, radius);
			for (const [at, share] of GROUND_FALLOFF) shadow.addColorStop(at, `rgba(0,0,0,${(FLOOR_LIGHT.shadow * Math.sqrt(share)).toFixed(3)})`);
			ctx.fillStyle = shadow;
			ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
		}
	}
	/**
	* Contour ink, lit per segment by the floor lights with the same `litInk` as
	* the GL line shader.
	*/
	paintContours(ctx, frame, pixel) {
		const widthScale = 1 / frame.view.zoom;
		const lights = frame.floorLights;
		const lightCount = frame.floorLightCount;
		ctx.globalCompositeOperation = "lighter";
		for (const layer of frame.contours) {
			const segments = layer.segments;
			if (segments.length === 0) continue;
			contourInk(layer.index, ink);
			const coreWidth = Math.max(ink.halfWidth * 2 * widthScale, pixel);
			const glowWidth = Math.max((ink.halfWidth + ink.glow) * 2 * widthScale, pixel);
			for (const segment of segments) {
				const x = (segment.ax + segment.bx) / 2;
				const y = (segment.ay + segment.by) / 2;
				if (frame.floor) reliefNormal(reliefAt(frame.floor, x, y, segmentRelief), segmentNormal);
				else {
					segmentNormal[0] = 0;
					segmentNormal[1] = 0;
					segmentNormal[2] = 1;
				}
				floorLightAt(lights, lightCount, x, y, floorSample, segmentNormal);
				litInk(ink, floorSample, lightInk, inkKeyShade(segmentNormal));
				const [r, g, b] = lightInk.color;
				const { ax, ay, bx, by } = segment;
				lightStrokes.add(coreWidth, lineLight(r, g, b, lightInk.alpha), ax, ay, bx, by);
				if (ink.glow > 0) {
					const glow = lineLight(r, g, b, lightInk.alpha * CONTOUR_INK.glowAlpha * .6);
					lightStrokes.add(glowWidth, glow, ax, ay, bx, by);
				}
			}
		}
		lightStrokes.stroke(ctx);
		this.paintContourLock(ctx, frame, widthScale, pixel);
		ctx.globalCompositeOperation = "source-over";
	}
	/**
	* Contour lock: the same `lockedInk` as the GL line shader, sampled in three
	* nested gaussian bands around the ship and its hot spot, plus the engage
	* pulse's ring.
	*/
	paintContourLock(ctx, frame, widthScale, pixel) {
		const focus = frame.contourFocus;
		if (focus.strength <= 0 && focus.pulseStrength <= 0) return;
		const look = CONTOUR_LOCK_LOOK;
		const radius2 = look.radius * look.radius;
		const target = frame.contours.find((layer) => layer.index === focus.level);
		if (!target) return;
		contourInk(target.index, ink);
		const lockStroke = (lock, share, near) => {
			lockedInk(ink, lock, focus.color, lit);
			const [r, g, b] = lit.color;
			const glowGain = 1 + (look.glowGain - 1) * Math.min(1, lock);
			const strokeNear = (width, style) => {
				ctx.lineWidth = Math.max(width, pixel);
				ctx.strokeStyle = style;
				ctx.beginPath();
				for (const segment of target.segments) {
					if (focus.rail >= 0 && segment.rail !== focus.rail) continue;
					const mx = (segment.ax + segment.bx) / 2 - focus.x;
					const my = (segment.ay + segment.by) / 2 - focus.y;
					if (near(mx * mx + my * my)) {
						ctx.moveTo(segment.ax, segment.ay);
						ctx.lineTo(segment.bx, segment.by);
					}
				}
				ctx.stroke();
			};
			strokeNear((lit.halfWidth + lit.glow) * 2 * widthScale, colorStyle(r, g, b, lit.alpha * CONTOUR_INK.glowAlpha * glowGain * .6 * share));
			strokeNear(lit.halfWidth * 2 * widthScale, colorStyle(r, g, b, lit.alpha * share));
		};
		if (focus.strength > 0) {
			for (const band of LOCK_BANDS) {
				const reach2 = -Math.log(band) * radius2;
				lockStroke(band * focus.strength, 1 / LOCK_BANDS.length, (distance2) => distance2 <= reach2);
			}
			const hotReach2 = -Math.log(.5) * look.hotRadius * look.hotRadius;
			lockStroke(focus.strength * (1 + look.hotGain * .75), .5, (distance2) => distance2 <= hotReach2);
		}
		if (focus.pulseStrength > 0) {
			const inner = Math.max(0, focus.pulseRadius - look.pulseBand);
			const outer = focus.pulseRadius + look.pulseBand;
			lockStroke(focus.strength * Math.exp(-(focus.pulseRadius * focus.pulseRadius) / radius2) + focus.pulseStrength, 1, (distance2) => distance2 >= inner * inner && distance2 <= outer * outer);
		}
	}
	paintLines(ctx, rows, count, pixel) {
		for (let i = 0; i < count; i++) {
			const o = i * 12;
			const halfWidth = rows[o + 4];
			const glow = rows[o + 5];
			const r = rows[o + 6];
			const g = rows[o + 7];
			const b = rows[o + 8];
			const alpha = rows[o + 9];
			const occlusion = rows[o + 10];
			const ax = rows[o];
			const ay = rows[o + 1];
			const bx = rows[o + 2];
			const by = rows[o + 3];
			if (glow > 0 && halfWidth <= 0 && ax === bx && ay === by) {
				ctx.globalCompositeOperation = "lighter";
				const light = ctx.createRadialGradient(ax, ay, 0, ax, ay, glow * 1.6);
				for (const [at, share] of GLOW_FALLOFF) light.addColorStop(at, colorStyle(r, g, b, alpha * CONTOUR_INK.glowAlpha * share));
				ctx.fillStyle = light;
				ctx.beginPath();
				ctx.arc(ax, ay, glow * 1.6, 0, Math.PI * 2);
				ctx.fill();
				continue;
			}
			if (glow > 0) {
				ctx.globalCompositeOperation = "lighter";
				ctx.lineWidth = Math.max((halfWidth + glow) * 2, pixel);
				ctx.strokeStyle = colorStyle(r, g, b, alpha * LINE_GLOW_ALPHA);
				ctx.beginPath();
				ctx.moveTo(ax, ay);
				ctx.lineTo(bx + (ax === bx && ay === by ? pixel * .01 : 0), by);
				ctx.stroke();
			}
			ctx.globalCompositeOperation = occlusion > .5 ? "source-over" : "lighter";
			ctx.lineWidth = Math.max(halfWidth * 2, pixel);
			ctx.strokeStyle = colorStyle(r, g, b, Math.min(1, alpha));
			ctx.beginPath();
			ctx.moveTo(ax, ay);
			ctx.lineTo(bx + (ax === bx && ay === by ? pixel * .01 : 0), by);
			ctx.stroke();
		}
		ctx.globalCompositeOperation = "source-over";
	}
	/**
	* Exhaust ribbons, segment by segment: a full-width haze quad, then a half-width
	* core quad, both additive, approximating the GL falloff across the width.
	*/
	paintRibbons(ctx, frame) {
		const d = frame.ribbons;
		const stride = 48;
		ctx.globalCompositeOperation = "lighter";
		for (let i = 0; i < frame.ribbonSegmentCount; i++) {
			const o = i * stride;
			const ar = o;
			const al = o + 8;
			const bl = o + 16;
			const br = o + 40;
			const alpha = (d[ar + 7] + d[br + 7]) / 2;
			if (alpha <= .004) continue;
			const heat = (d[ar + 3] + d[br + 3]) / 2;
			const r = (d[ar + 4] + d[br + 4]) / 2;
			const g = (d[ar + 5] + d[br + 5]) / 2;
			const b = (d[ar + 6] + d[br + 6]) / 2;
			const haze = alpha * RIBBON_LOOK.hazeGain * .45;
			ctx.fillStyle = colorStyle(r * haze, g * haze, b * haze);
			this.ribbonQuad(ctx, d, ar, al, bl, br, 1);
			const core = alpha * RIBBON_LOOK.hazeGain * .55;
			const hot = alpha * heat * RIBBON_LOOK.coreGain;
			const c = RIBBON_LOOK.core;
			ctx.fillStyle = colorStyle(r * core + c[0] * hot, g * core + c[1] * hot, b * core + c[2] * hot);
			this.ribbonQuad(ctx, d, ar, al, bl, br, .4);
		}
		ctx.globalCompositeOperation = "source-over";
	}
	/** Fill the quad of one ribbon segment, narrowed to `width` of its span about the centre. */
	ribbonQuad(ctx, d, ar, al, bl, br, width) {
		const inset = (1 - width) / 2;
		const ax = d[ar];
		const ay = d[ar + 1];
		const aLx = d[al];
		const aLy = d[al + 1];
		const bx = d[br];
		const by = d[br + 1];
		const bLx = d[bl];
		const bLy = d[bl + 1];
		ctx.beginPath();
		ctx.moveTo(ax + (aLx - ax) * inset, ay + (aLy - ay) * inset);
		ctx.lineTo(aLx + (ax - aLx) * inset, aLy + (ay - aLy) * inset);
		ctx.lineTo(bLx + (bx - bLx) * inset, bLy + (by - bLy) * inset);
		ctx.lineTo(bx + (bLx - bx) * inset, by + (bLy - by) * inset);
		ctx.closePath();
		ctx.fill();
	}
	paintShadows(ctx, frame) {
		const [sx, sy] = SHADOW_DIRECTION;
		this.rocks.paintShadows(ctx, frame, sx, sy);
		for (let i = 0; i < frame.meshCount; i++) {
			const o = i * 28;
			const d = frame.meshes;
			const entry = meshAt(d[o + 4]);
			const scale = d[o + 2];
			const angle = d[o + 3];
			const lift = d[o + 7];
			const x = d[o] + sx * lift * scale;
			const y = d[o + 1] + sy * lift * scale;
			const cos = Math.cos(angle);
			const sin = Math.sin(angle);
			const outline = entry.silhouette;
			ctx.fillStyle = colorStyle(0, 0, 0, SHADING.shadowAlpha * d[o + 15]);
			ctx.beginPath();
			for (let k = 0; k < outline.length; k += 2) {
				const lx = outline[k] * scale;
				const ly = outline[k + 1] * scale;
				const px = x + cos * lx - sin * ly;
				const py = y + sin * lx + cos * ly;
				if (k === 0) ctx.moveTo(px, py);
				else ctx.lineTo(px, py);
			}
			ctx.closePath();
			ctx.fill();
		}
	}
	/** Path the triangle held in corner0..2 (oriented model units). */
	traceFacet(ctx, x, y, scale) {
		ctx.beginPath();
		placeVertex(x, y, corner0[0], corner0[1], scale, point);
		ctx.moveTo(point.x, point.y);
		placeVertex(x, y, corner1[0], corner1[1], scale, point);
		ctx.lineTo(point.x, point.y);
		placeVertex(x, y, corner2[0], corner2[1], scale, point);
		ctx.lineTo(point.x, point.y);
		ctx.closePath();
	}
	paintMeshes(ctx, frame, pixel) {
		const vertices = meshAtlas().vertices;
		const d = frame.meshes;
		ctx.lineWidth = pixel * .8;
		for (let i = 0; i < frame.meshCount; i++) {
			const o = i * 28;
			const x = d[o];
			const y = d[o + 1];
			const scale = d[o + 2];
			const angle = d[o + 3];
			const base = d[o + 4];
			const count = d[o + 5];
			const bank = d[o + 6];
			identity$1[0] = d[o + 8];
			identity$1[1] = d[o + 9];
			identity$1[2] = d[o + 10];
			const gloss = d[o + 11];
			const albedo = d[o + 12];
			const flash = d[o + 13];
			const glow = d[o + 14];
			const alpha = d[o + 15];
			const spread = d[o + 17];
			const rim = d[o + 18];
			const cargo = d[o + 20];
			const cargoLamp = d[o + 20 + 1];
			const cos = Math.cos(angle);
			const sin = Math.sin(angle);
			const cb = Math.cos(bank);
			const sb = Math.sin(bank);
			for (let v = 0; v < count; v += 3) {
				const at = (base + v) * 8;
				readFacet(vertices, at, spread);
				orientVertex(corner0, cb, sb, cos, sin);
				orientVertex(corner1, cb, sb, cos, sin);
				orientVertex(corner2, cb, sb, cos, sin);
				const step = 8;
				normal[0] = vertices[at + 4] + vertices[at + step + 4] + vertices[at + 16 + 4];
				normal[1] = vertices[at + 5] + vertices[at + step + 5] + vertices[at + 16 + 5];
				normal[2] = vertices[at + 6] + vertices[at + step + 6] + vertices[at + 16 + 6];
				const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
				normal[0] /= length;
				normal[1] /= length;
				normal[2] /= length;
				orientVertex(normal, cb, sb, cos, sin);
				const tone = vertices[at + 7];
				const material = Math.floor(tone + .001);
				resolveSurface(material, tone - material, identity$1, albedo, gloss, glow, surface);
				if (material === MESH_MATERIAL.beacon) {
					const strobe = beaconStrobe(frame.time, beaconPhase(vertices[at + 1]));
					surface.emissive[0] *= strobe;
					surface.emissive[1] *= strobe;
					surface.emissive[2] *= strobe;
				} else if (material === MESH_MATERIAL.cargo) fillCargoCell(tone - material, cargo, cargoLamp, surface);
				else if (material === MESH_MATERIAL.accent) {
					accent[0] = d[o + 24];
					accent[1] = d[o + 24 + 1];
					accent[2] = d[o + 24 + 2];
					accentPaint(accent, tone - material, surface);
				}
				this.fillFacet(ctx, frame, x, y, scale, surface, flash, alpha, rim);
			}
		}
	}
	/** Shade and fill one triangle held in corner0..2 (oriented model units) facing `normal`. */
	fillFacet(ctx, frame, x, y, scale, look, flash, alpha, rim) {
		const edge = (corner0[3] + corner1[3] + corner2[3]) / 3;
		shadeFacet({
			nx: normal[0],
			ny: normal[1],
			nz: normal[2],
			base: look.base,
			gloss: look.gloss,
			edge,
			identity: identity$1,
			rimStrength: rim,
			flash,
			emissive: look.emissive,
			metal: 0
		}, shaded);
		if (frame.burstLightCount > 0) {
			burstLightOn(frame.burstLights, frame.burstLightCount, x + (corner0[0] + corner1[0] + corner2[0]) * scale * (1 / 3), y + (corner0[1] + corner1[1] + corner2[1]) * scale * (1 / 3), normal[0], normal[1], normal[2], burst);
			for (let c = 0; c < 3; c++) shaded[c] = shaded[c] + burst[c] * (look.base[c] + .12);
		}
		const style = colorStyle(shaded[0] * alpha, shaded[1] * alpha, shaded[2] * alpha, alpha);
		ctx.fillStyle = style;
		ctx.strokeStyle = style;
		this.traceFacet(ctx, x, y, scale);
		ctx.fill();
		ctx.stroke();
	}
	/** Dust hangs low, under every body; everything else a burst throws flies over them. */
	paintParticles(ctx, frame, pixel, layer) {
		const ring = frame.particles;
		const d = ring.data;
		const time = frame.time;
		for (let i = ring.tail; i !== ring.head; i = (i + 1) % ring.capacity) {
			const o = i * 16;
			const t0 = d[o + 4];
			const life = d[o + 5];
			const age = time - t0;
			if (d[o + 12] === PARTICLE_KIND.dust !== (layer === "dust")) continue;
			if (age < 0 || age > life || life <= 0) continue;
			const progress = age / life;
			const drag = d[o + 13];
			const vx = d[o + 2];
			const vy = d[o + 3];
			let x = particlePositionAt(d[o], vx, drag, age);
			let y = particlePositionAt(d[o + 1], vy, drag, age);
			const curl = d[o + 14];
			if (curl !== 0) {
				const launch = Math.hypot(vx, vy);
				const sway = particleCurlAt(curl, d[o + 15], age, progress);
				if (launch > .001) {
					x += -vy / launch * sway;
					y += vx / launch * sway;
				} else y += sway;
			}
			const size = Math.max(pixel, particleSizeAt(d[o + 6], d[o + 7], progress));
			const kind = d[o + 12];
			const r = d[o + 8];
			const g = d[o + 9];
			const b = d[o + 10];
			const a = d[o + 11];
			const fade = 1 - progress;
			if (kind === PARTICLE_KIND.smoke) {
				ctx.globalCompositeOperation = "source-over";
				paintPuff(ctx, x, y, size, pixel, [
					r,
					g,
					b,
					a * fade * Math.min(1, progress / .12) * .8
				]);
				continue;
			}
			if (kind === PARTICLE_KIND.dust) {
				ctx.globalCompositeOperation = "source-over";
				const fray = Math.max(0, progress - DUST_LOOK.frayFrom) / (1 - DUST_LOOK.frayFrom);
				const alpha = a * Math.min(1, progress / .04) * (1 - fray) * .8;
				const cooling = Math.max(0, 1 - progress / DUST_LOOK.coolBy) ** 2 * DUST_LOOK.glow * .85;
				const far = DUST_LOOK.far + cooling;
				const near = DUST_LOOK.key * .8 + cooling;
				const span = size * (1 - .35 * fray);
				paintPuff(ctx, x, y, span, pixel, [
					r * far,
					g * far,
					b * far,
					alpha
				]);
				paintPuff(ctx, x + KEY_LIGHT[0] * span * .3, y + KEY_LIGHT[1] * span * .3, span * .7, pixel, [
					r * near,
					g * near,
					b * near,
					alpha * .8
				]);
				continue;
			}
			ctx.globalCompositeOperation = "lighter";
			if (kind === PARTICLE_KIND.spark) {
				const decay = Math.exp(-drag * age);
				const sx = vx * decay * .035;
				const sy = vy * decay * .035;
				ctx.lineWidth = size;
				ctx.strokeStyle = colorStyle(r, g, b, a * fade);
				ctx.beginPath();
				ctx.moveTo(x - sx, y - sy);
				ctx.lineTo(x + sx, y + sy);
				ctx.stroke();
			} else if (kind === PARTICLE_KIND.ring) {
				ctx.lineWidth = Math.max(pixel, size * .12);
				ctx.strokeStyle = colorStyle(r, g, b, a * fade * fade);
				ctx.beginPath();
				ctx.arc(x, y, size * .85, 0, Math.PI * 2);
				ctx.stroke();
			} else {
				const heat = kind === PARTICLE_KIND.fire ? 1 + (1 - Math.min(1, progress / .3)) * 1.2 : 1;
				paintPuff(ctx, x, y, size * .8, pixel, [
					r * heat,
					g * heat,
					b * heat,
					a * fade
				]);
			}
		}
		ctx.globalCompositeOperation = "source-over";
	}
	paintVignette(ctx, frame) {
		const { width, height } = frame.view;
		const radius = Math.hypot(width, height) / 2;
		const gradient = ctx.createRadialGradient(width / 2, height / 2, radius * .45, width / 2, height / 2, radius);
		gradient.addColorStop(0, "rgba(0,0,0,0)");
		gradient.addColorStop(1, "rgba(0,0,0,0.45)");
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, width, height);
	}
};
/** Puffs under this radius in device pixels are plain dots: too small to show a soft edge. */
var SOFT_PUFF_PIXELS = 4;
/** A round puff, thick in the middle and gone at its edge. */
function paintPuff(ctx, x, y, size, pixel, [r, g, b, a]) {
	if (size < SOFT_PUFF_PIXELS * pixel) ctx.fillStyle = colorStyle(r, g, b, a * .8);
	else {
		const soft = ctx.createRadialGradient(x, y, 0, x, y, size);
		soft.addColorStop(0, colorStyle(r, g, b, a));
		soft.addColorStop(.35, colorStyle(r, g, b, a * .7));
		soft.addColorStop(1, colorStyle(r, g, b, 0));
		ctx.fillStyle = soft;
	}
	ctx.beginPath();
	ctx.arc(x, y, size, 0, Math.PI * 2);
	ctx.fill();
}
/**
* Read one atlas triangle into corner0..2 (x, y, z, edge). A deploying hull
* pushes the whole facet out along its centroid direction by `spread`.
*/
function readFacet(vertices, at, spread) {
	const corners = [
		corner0,
		corner1,
		corner2
	];
	let towardX = 0;
	let towardY = 0;
	if (spread > 0) {
		for (let k = 0; k < 3; k++) {
			towardX += vertices[at + k * 8];
			towardY += vertices[at + k * 8 + 1];
		}
		const length = Math.hypot(towardX, towardY);
		towardX = length > 1e-4 ? towardX / length : 0;
		towardY = length > 1e-4 ? towardY / length : 0;
	}
	for (let k = 0; k < 3; k++) {
		const corner = corners[k];
		const o = at + k * 8;
		assembleVertex(vertices[o], vertices[o + 1], vertices[o + 2], towardX, towardY, spread, corner);
		corner[3] = vertices[o + 3];
	}
}

/** The circular world is fixed for this runtime and shared by all consumers. */
var WORLD_BOUNDARY = Object.freeze({
	cx: 0,
	cy: 0,
	radius: WORLD.radius
});
/** First exit from the circular world along a laser's swept segment.
* Authoritative shots originate inside the world; a local outward muzzle prediction
* beyond the wall reflects immediately until its shot receipt arrives. */
function findWorldBoundaryImpact(start, end) {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const length = Math.hypot(dx, dy);
	if (length === 0 || Math.hypot(end.x, end.y) < WORLD.radius) return null;
	const startRadius = Math.hypot(start.x, start.y);
	const nx = dx / length;
	const ny = dy / length;
	const projection = start.x * nx + start.y * ny;
	const distance = startRadius >= WORLD.radius ? 0 : -projection + Math.sqrt(Math.max(0, projection * projection + WORLD.radius * WORLD.radius - startRadius * startRadius));
	if (distance > length) return null;
	const x = start.x + nx * distance;
	const y = start.y + ny * distance;
	const radius = Math.hypot(x, y);
	const normal = {
		x: x / radius,
		y: y / radius
	};
	return {
		point: {
			x: normal.x * WORLD.radius,
			y: normal.y * WORLD.radius
		},
		normal,
		distance
	};
}

/** Direct crew shots pass through hulls; only ricochets can hit them. */
function laserDamagesShips(bounces) {
	return bounces > 0;
}

var ECONOMY = {
	scoutCapacity: 500,
	haulerCapacity: 1500,
	cargoPointsPerHp: 10,
	cargoSpillEjectFrames: 30,
	cargoSpillSpeed: 9,
	offloadIntervalFrames: 12,
	offloadPoints: 25,
	pointLootMs: 12e4
};
function cargoCapacity(kit) {
	return kit === "hauler" ? ECONOMY.haulerCapacity : ECONOMY.scoutCapacity;
}
function emptySettlement() {
	return {
		level: 1,
		points: 0,
		resources: {
			ice: 0,
			metal: 0,
			rubble: 0,
			crystal: 0
		}
	};
}

/** One public landmark near Town Square, outside its launch and respawn ring. */
var RICOCHET_COURT = {
	name: "Ricochet Court",
	center: {
		x: 800,
		y: -650
	},
	radius: 360
};
/** Corner panels leave wide cardinal entrances. Ships pass through every panel. */
var COURT_REFLECTORS = [
	{
		start: {
			x: 110,
			y: -310
		},
		end: {
			x: 310,
			y: -110
		}
	},
	{
		start: {
			x: 310,
			y: 110
		},
		end: {
			x: 110,
			y: 310
		}
	},
	{
		start: {
			x: -110,
			y: 310
		},
		end: {
			x: -310,
			y: 110
		}
	},
	{
		start: {
			x: -310,
			y: -110
		},
		end: {
			x: -110,
			y: -310
		}
	}
].map(({ start, end }) => ({
	start: {
		x: start.x + RICOCHET_COURT.center.x,
		y: start.y + RICOCHET_COURT.center.y
	},
	end: {
		x: end.x + RICOCHET_COURT.center.x,
		y: end.y + RICOCHET_COURT.center.y
	}
}));
/** Swept, two-sided line contact, including endpoints and a muzzle on a panel. */
function findCourtImpact(start, end) {
	const dx = end.x - start.x;
	const dy = end.y - start.y;
	const distance = Math.hypot(dx, dy);
	if (distance === 0) return null;
	let nearest = null;
	for (const panel of COURT_REFLECTORS) {
		const px = panel.end.x - panel.start.x;
		const py = panel.end.y - panel.start.y;
		const cross = dx * py - dy * px;
		if (Math.abs(cross) < 1e-9) continue;
		const qx = panel.start.x - start.x;
		const qy = panel.start.y - start.y;
		const t = (qx * py - qy * px) / cross;
		const u = (qx * dy - qy * dx) / cross;
		if (t < 0 || t > 1 || u < 0 || u > 1 || nearest && t * distance >= nearest.distance) continue;
		const length = Math.hypot(px, py);
		const sign = cross > 0 ? 1 : -1;
		nearest = {
			point: {
				x: start.x + dx * t,
				y: start.y + dy * t
			},
			normal: {
				x: py / length * sign,
				y: -px / length * sign
			},
			distance: t * distance
		};
	}
	return nearest;
}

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
var DEFAULT_SCOUT_UTILITY = "mineral_scan";
function isHaulerUtilityId(value) {
	return typeof value === "string" && Object.hasOwn(haulerUtilities, value);
}
function isScoutUtilityId(value) {
	return typeof value === "string" && Object.hasOwn(scoutUtilities, value);
}
function parseHaulerUtilityId(value) {
	return isHaulerUtilityId(value) ? value : DEFAULT_HAULER_UTILITY;
}
function parseScoutUtilityId(value) {
	return isScoutUtilityId(value) ? value : DEFAULT_SCOUT_UTILITY;
}
function haulerUtilityOf(host) {
	return host.kitId === "hauler" ? parseHaulerUtilityId(host.haulerUtility) : DEFAULT_HAULER_UTILITY;
}
function scoutUtilityOf(host) {
	return host.kitId === "scout" ? parseScoutUtilityId(host.scoutUtility) : DEFAULT_SCOUT_UTILITY;
}
function isTowCableUtility(host) {
	return host.kitId === "hauler" && haulerUtilityOf(host) === "tow_cable";
}
function isResourceTapUtility(host) {
	return host.kitId === "hauler" && haulerUtilityOf(host) === "resource_tap";
}

/**
* Best-effort web storage. When cookies/storage are blocked, localStorage
* get/set can throw (Firefox, Safari private mode, "block all cookies").
* Fall back to in-memory values for this tab only so callers never crash.
*/
var memory = /* @__PURE__ */ new Map();
var persistAvailable;
var reportedFailures = /* @__PURE__ */ new Set();
function normalizeFailureCause(error) {
	try {
		let cause = "unknown-error";
		if (error instanceof Error) cause = error.name || "Error";
		else if (typeof error === "object" && error !== null) {
			const candidate = error;
			if (typeof candidate["name"] === "string" && candidate["name"] !== "") cause = candidate["name"];
			else if (typeof candidate["code"] === "string" || typeof candidate["code"] === "number") cause = `code-${String(candidate["code"])}`;
		}
		return cause.replace(/[^a-zA-Z0-9_.:-]/gu, "_").slice(0, 64) || "unknown-error";
	} catch {
		return "unknown-error";
	}
}
function reportStorageFallback(operation, error) {
	if (reportedFailures.has(operation)) return;
	reportedFailures.add(operation);
	const cause = error === void 0 ? "unavailable" : normalizeFailureCause(error);
	try {
		console.error(`[STORAGE] localStorage unavailable during ${operation} (${cause}); using in-memory fallback`);
	} catch {}
}
function getLocalStorage() {
	try {
		return globalThis.localStorage ?? null;
	} catch (error) {
		reportStorageFallback("access", error);
		return null;
	}
}
function getPersistentStorage() {
	if (persistAvailable === false) return null;
	const storage = getLocalStorage();
	if (!storage) {
		persistAvailable = false;
		reportStorageFallback("probe");
		return null;
	}
	if (persistAvailable === true) return storage;
	try {
		const probeKey = "__georoids_storage_probe__";
		storage.setItem(probeKey, "1");
		storage.removeItem(probeKey);
		persistAvailable = true;
		return storage;
	} catch (error) {
		persistAvailable = false;
		reportStorageFallback("probe", error);
		return null;
	}
}
function getStoredItem(key) {
	const storage = getPersistentStorage();
	if (storage) try {
		return storage.getItem(key) ?? null;
	} catch (error) {
		persistAvailable = false;
		reportStorageFallback("read", error);
	}
	return memory.get(key) ?? null;
}

var LOCAL_STORAGE_KEYS = {
	soundOn: "soundOn",
	musicOn: "musicOn",
	hapticsOn: "hapticsOn",
	motionOn: "motionOn",
	debugHudHidden: "debugHudHidden"
};
/** Camera motion (shake, zoom pulses, hit-stop). On unless the pilot turned it off. */
function motionIsOn() {
	return getStoredItem(LOCAL_STORAGE_KEYS.motionOn) !== "false";
}
/** The in-game Motion setting and the operating system's reduced-motion request both apply. */
function cameraMotionAllowed() {
	const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
	return motionIsOn() && !reduced;
}
function soundIsOn() {
	return getStoredItem(LOCAL_STORAGE_KEYS.soundOn) !== "false";
}
function musicIsOn() {
	return getStoredItem(LOCAL_STORAGE_KEYS.musicOn) !== "false";
}
/** Diagnostics are scoped to the debug route, never remembered on the player page. */
function debugIsOn() {
	return typeof window !== "undefined" && (window.location.pathname === "/debug" || window.location.pathname === "/debug/");
}
function clientLogLevel() {
	if (!debugIsOn()) return "info";
	const level = new URLSearchParams(window.location.search).get("log-level");
	return LOG_LEVEL_NAMES.find((name) => name === level && name !== "error") ?? "info";
}

/** Client snapshot of server-authoritative loot. */
var LootField = class LootField {
	static instance;
	loot = [];
	blast = null;
	static getInstance() {
		if (LootField.instance == null) LootField.instance = new LootField();
		return LootField.instance;
	}
	applySnapshot(loot) {
		this.loot = loot.map((drop) => ({
			id: drop.id,
			position: {
				x: drop.position.x,
				y: drop.position.y
			},
			mass: drop.mass,
			radius: drop.radius,
			kind: drop.kind,
			...drop.salvage ? { salvage: drop.salvage } : {},
			...drop.mineral ? { mineral: drop.mineral } : {},
			...drop.points !== void 0 ? { points: drop.points } : {}
		}));
	}
	getAll() {
		return this.loot;
	}
	remove(lootId) {
		this.loot = this.loot.filter((drop) => drop.id !== lootId);
	}
	/** A shot pickup blows: it leaves the field, and its blast keeps its mineral. */
	explode(lootId, position, radius, durationMs = 220) {
		const mineral = this.loot.find((drop) => drop.id === lootId)?.mineral;
		this.remove(lootId);
		this.blast = {
			position: {
				x: position.x,
				y: position.y
			},
			radius,
			mineral,
			until: performance.now() + durationMs
		};
	}
	getBlast() {
		if (!this.blast) return null;
		if (performance.now() > this.blast.until) {
			this.blast = null;
			return null;
		}
		return this.blast;
	}
	clear() {
		this.loot = [];
		this.blast = null;
	}
};

/** Rare salvage. Starter tools never need a drop. */
var EQUIPMENT = {
	resource_tap: {
		name: "Resource Tap",
		kitId: "hauler"
	},
	boost_coupling: {
		name: "Boost Coupling",
		kitId: "hauler"
	},
	survey_probe: {
		name: "Survey Probe",
		kitId: "scout"
	}
};
function isEquipmentId(value) {
	return value === "resource_tap" || value === "boost_coupling" || value === "survey_probe";
}
function canEquipUtility(host, utility) {
	if (utility === "tow_cable") return host.kitId === "hauler";
	if (utility === "mineral_scan") return host.kitId === "scout";
	return isEquipmentId(utility) && EQUIPMENT[utility].kitId === host.kitId && (host.equipment?.includes(utility) ?? false);
}

/** Equipment and tap canisters float and carry a name; ordinary drops never animate. */
function isProminentLoot(drop) {
	return isEquipmentId(drop.kind) || drop.kind === "tap";
}
/** World-space float of a rare pickup at `now`; zero when motion is off. */
function lootBob(drop, now, still) {
	return still ? 0 : Math.sin(now / 450 + drop.position.x * .01) * 6;
}
/** Breath of a rare pickup's glow at `now`; 1 when motion is off. */
function lootPulse(now, still) {
	return still ? 1 : 1 + .08 * Math.sin(now / VISUAL.TAP_LOOT_PULSE_MS * Math.PI * 2);
}

/** Cruise acceleration, in world units per second per frame (`SHIP.THRUST` units). */
function loadoutThrust(host) {
	return SHIP.THRUST * loadoutFactor(host, "thrust");
}
/** How far the tow line flies to latch. */
function loadoutTowReach(host) {
	return Math.round(SHIP_ABILITY.HARPOON_RANGE * loadoutFactor(host, "towReach"));
}
/** Mineral Scan reach in world units. */
function loadoutScanReach(host) {
	return Math.round(SHIP_ABILITY.SCAN_RANGE * loadoutFactor(host, "scanReach"));
}
/** Mineral Scan recharge in frames. */
function loadoutScanCooldownFrames(host) {
	return Math.round(SHIP_ABILITY.COOLDOWN_FRAMES.scout * loadoutFactor(host, "scanCooldown"));
}

function cruiseVelocity(angle, speed) {
	return {
		x: Math.cos(angle) * speed,
		y: -Math.sin(angle) * speed
	};
}

/** Narrow interconnected cuts; all sampling is constant-time, without route state. */
var PASSAGES = {
	SPACING: 1100,
	HALF_WIDTH: 90,
	RELIEF_RETAINED: .08,
	HORIZONTAL_OFFSET: 330,
	VERTICAL_OFFSET: 570,
	VERTICAL_PHASE: 2.1
};
function passagePhase(seed) {
	return (seed >>> 0) % 65536 / 65536 * Math.PI * 2;
}
function passageAxis(value, phase) {
	const a = value / 620 + phase;
	const b = value / 277 - phase;
	return {
		offset: 190 * Math.sin(a) + 55 * Math.sin(b),
		width: PASSAGES.HALF_WIDTH * Math.hypot(1, 190 / 620 * Math.cos(a) + 55 / 277 * Math.cos(b))
	};
}
function passageBand(value, width, envelope) {
	const distance = Math.abs(value - Math.round(value / PASSAGES.SPACING) * PASSAGES.SPACING);
	const t = Math.max(0, 1 - distance / width);
	return t * t * (3 - 2 * t) * envelope;
}
function passageEnvelope(lx, ly, worldRadius) {
	const radius = Math.hypot(lx, ly);
	const fade = Math.max(0, Math.min(1, (radius - 450) / 350, (worldRadius - radius) / 260));
	return fade * fade * (3 - 2 * fade);
}
/** Two warped families shape the contour field into narrow, connected cuts. */
function samplePassages(field, x, y) {
	const lx = x - field.cx;
	const ly = y - field.cy;
	const envelope = passageEnvelope(lx, ly, field.radius);
	const phase = passagePhase(field.seed);
	const horizontal = passageAxis(lx, phase);
	const vertical = passageAxis(ly, phase + PASSAGES.VERTICAL_PHASE);
	return [{ strength: passageBand(ly - horizontal.offset - PASSAGES.HORIZONTAL_OFFSET, horizontal.width, envelope) }, { strength: passageBand(lx - vertical.offset - PASSAGES.VERTICAL_OFFSET, vertical.width, envelope) }];
}
function passageStrength(field, x, y) {
	const [horizontal, vertical] = samplePassages(field, x, y);
	return Math.max(horizontal.strength, vertical.strength);
}

function mulberry32(seed) {
	let state = seed >>> 0;
	return () => {
		state = state + 0x6d2b79f5 >>> 0;
		let t = state;
		t = Math.imul(t ^ t >>> 15, t | 1);
		t ^= t + Math.imul(t ^ t >>> 7, t | 61);
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	};
}
function hash2(ix, iy, seed) {
	let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + (seed | 0);
	h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
	return ((h ^ h >>> 16) >>> 0) / 4294967296;
}
function fade(t) {
	return t * t * t * (t * (t * 6 - 15) + 10);
}
function lerp$1(a, b, t) {
	return a + (b - a) * t;
}
function latticeNoise(ix, iy, fx, fy, seed) {
	const v00 = hash2(ix, iy, seed);
	const v10 = hash2(ix + 1, iy, seed);
	const v01 = hash2(ix, iy + 1, seed);
	const v11 = hash2(ix + 1, iy + 1, seed);
	return lerp$1(lerp$1(v00, v10, fx), lerp$1(v01, v11, fx), fy) * 2 - 1;
}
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
var NOISE = noiseOctaves();
function fbm(x, y, seed) {
	let sum = 0;
	for (const octave of NOISE.octaves) {
		const nx = x * octave.frequency;
		const ny = y * octave.frequency;
		const ix = Math.floor(nx);
		const iy = Math.floor(ny);
		sum += octave.amplitude * latticeNoise(ix, iy, fade(nx - ix), fade(ny - iy), seed + octave.seedOffset);
	}
	return NOISE.normalization > 0 ? sum / NOISE.normalization : 0;
}
function buildLandmarks(seed, radius) {
	const rng = mulberry32(seed ^ 0x9e3779b9);
	const landmarks = [];
	const span = TERRAIN.LANDMARK_MAX_RADIUS - TERRAIN.LANDMARK_MIN_RADIUS;
	const sigmaSpan = TERRAIN.LANDMARK_SIGMA_MAX - TERRAIN.LANDMARK_SIGMA_MIN;
	for (let i = 0; i < TERRAIN.LANDMARK_COUNT; i++) {
		const angle = rng() * Math.PI * 2;
		const dist = (TERRAIN.LANDMARK_MIN_RADIUS + rng() * span) * radius;
		landmarks.push({
			x: Math.cos(angle) * dist,
			y: Math.sin(angle) * dist,
			amp: (rng() * 2 - 1) * TERRAIN.LANDMARK_AMP,
			sigma: TERRAIN.LANDMARK_SIGMA_MIN + rng() * sigmaSpan
		});
	}
	return landmarks;
}
function createHeightfield(seed, bounds) {
	return {
		seed,
		cx: bounds.cx ?? 0,
		cy: bounds.cy ?? 0,
		radius: bounds.radius,
		landmarks: buildLandmarks(seed, bounds.radius)
	};
}
/**
* Scalar field shaping the contours. The origin has zero gradient so
* spawn keeps ordinary cruise; landmarks sit in the mid-ring.
*/
function sampleHeight(field, x, y) {
	const lx = x - field.cx;
	const ly = y - field.cy;
	const r2 = lx * lx + ly * ly;
	const radius = field.radius;
	if (r2 > radius * radius) return 0;
	return shapeHeight(field, lx, ly, r2, fbm(lx / TERRAIN.FEATURE_SCALE, ly / TERRAIN.FEATURE_SCALE, field.seed), passageStrength(field, x, y));
}
function shapeHeight(field, lx, ly, r2, noise, passages) {
	let h = noise;
	for (const landmark of field.landmarks) {
		const dx = lx - landmark.x;
		const dy = ly - landmark.y;
		const q = (dx * dx + dy * dy) / (2 * landmark.sigma * landmark.sigma);
		if (q < 12) h += landmark.amp * Math.exp(-q);
	}
	const flatten = 1 - Math.exp(-r2 / (2 * TERRAIN.FLATTEN_SIGMA * TERRAIN.FLATTEN_SIGMA));
	const rim = Math.min(1, Math.max(0, (field.radius - Math.sqrt(r2)) / TERRAIN.RIM_FADE_WIDTH));
	const cut = 1 - (1 - PASSAGES.RELIEF_RETAINED) * passages;
	return h * flatten * fade(rim) * cut;
}
/** Build one bounded row-major grid, reusing calculations shared by each axis. */
function createHeightGrid(field, gridSize, bounds) {
	const dim = gridSize + 1;
	const cell = 2 * bounds.radius / gridSize;
	const originX = bounds.cx - bounds.radius;
	const originY = bounds.cy - bounds.radius;
	const octaves = NOISE.octaves.length;
	const xs = new Float64Array(dim);
	const ys = new Float64Array(dim);
	const xIndex = new Float64Array(dim * octaves);
	const yIndex = new Float64Array(dim * octaves);
	const xFade = new Float64Array(dim * octaves);
	const yFade = new Float64Array(dim * octaves);
	const xPassageOffset = new Float64Array(dim);
	const yPassageOffset = new Float64Array(dim);
	const xPassageWidth = new Float64Array(dim);
	const yPassageWidth = new Float64Array(dim);
	const phase = passagePhase(field.seed);
	for (let index = 0; index < dim; index++) {
		const lx = originX + index * cell - field.cx;
		const ly = originY + index * cell - field.cy;
		xs[index] = lx;
		ys[index] = ly;
		const x = lx / TERRAIN.FEATURE_SCALE;
		const y = ly / TERRAIN.FEATURE_SCALE;
		for (let octave = 0; octave < octaves; octave++) {
			const frequency = NOISE.octaves[octave]?.frequency ?? 0;
			const nx = x * frequency;
			const ny = y * frequency;
			const ix = Math.floor(nx);
			const iy = Math.floor(ny);
			const offset = index * octaves + octave;
			xIndex[offset] = ix;
			yIndex[offset] = iy;
			xFade[offset] = fade(nx - ix);
			yFade[offset] = fade(ny - iy);
		}
		const horizontal = passageAxis(lx, phase);
		const vertical = passageAxis(ly, phase + PASSAGES.VERTICAL_PHASE);
		xPassageOffset[index] = horizontal.offset;
		yPassageOffset[index] = vertical.offset;
		xPassageWidth[index] = horizontal.width;
		yPassageWidth[index] = vertical.width;
	}
	const heights = new Float64Array(dim * dim);
	let minH = Number.POSITIVE_INFINITY;
	let maxH = Number.NEGATIVE_INFINITY;
	for (let j = 0; j < dim; j++) {
		const ly = ys[j] ?? 0;
		const yBase = j * octaves;
		for (let i = 0; i < dim; i++) {
			const lx = xs[i] ?? 0;
			const r2 = lx * lx + ly * ly;
			let height = 0;
			if (!(r2 > field.radius * field.radius)) {
				let sum = 0;
				let octaveIndex = 0;
				for (const octave of NOISE.octaves) {
					const xOffset = i * octaves + octaveIndex;
					const yOffset = yBase + octaveIndex;
					sum += octave.amplitude * latticeNoise(xIndex[xOffset] ?? 0, yIndex[yOffset] ?? 0, xFade[xOffset] ?? 0, yFade[yOffset] ?? 0, field.seed + octave.seedOffset);
					octaveIndex++;
				}
				const noise = NOISE.normalization > 0 ? sum / NOISE.normalization : 0;
				const envelope = passageEnvelope(lx, ly, field.radius);
				height = shapeHeight(field, lx, ly, r2, noise, Math.max(passageBand(ly - (xPassageOffset[i] ?? 0) - PASSAGES.HORIZONTAL_OFFSET, xPassageWidth[i] ?? 0, envelope), passageBand(lx - (yPassageOffset[j] ?? 0) - PASSAGES.VERTICAL_OFFSET, yPassageWidth[j] ?? 0, envelope)));
			}
			heights[j * dim + i] = height;
			if (height < minH) minH = height;
			if (height > maxH) maxH = height;
		}
	}
	return {
		heights,
		minH,
		maxH
	};
}
function sampleGradientInto(out, field, x, y, epsilon = TERRAIN.GRADIENT_EPS) {
	if (Math.hypot(x - field.cx, y - field.cy) >= field.radius) {
		out.x = 0;
		out.y = 0;
		return out;
	}
	const e = epsilon;
	out.x = (sampleHeight(field, x + e, y) - sampleHeight(field, x - e, y)) / (2 * e);
	out.y = (sampleHeight(field, x, y + e) - sampleHeight(field, x, y - e)) / (2 * e);
	return out;
}
function sampleGradient(field, x, y, epsilon = TERRAIN.GRADIENT_EPS) {
	return sampleGradientInto({
		x: 0,
		y: 0
	}, field, x, y, epsilon);
}

var field$1 = null;
function ensureTerrain(seed = TERRAIN.DEFAULT_SEED, bounds = WORLD_BOUNDARY) {
	if (field$1 && field$1.seed === seed && field$1.cx === bounds.cx && field$1.cy === bounds.cy && field$1.radius === bounds.radius) return field$1;
	field$1 = createHeightfield(seed, bounds);
	return field$1;
}
function getTerrainField() {
	return field$1 ?? ensureTerrain();
}

function travelGradient(position) {
	const gradient = sampleGradient(getTerrainField(), position.x, position.y);
	const magnitude = Math.hypot(gradient.x, gradient.y);
	const strength = Math.max(0, Math.min(1, (magnitude - TERRAIN.TRAVEL_FLAT_GRADIENT) / (TERRAIN.TRAVEL_STEEP_GRADIENT - TERRAIN.TRAVEL_FLAT_GRADIENT)));
	return magnitude > 0 ? {
		x: gradient.x / magnitude,
		y: gradient.y / magnitude,
		strength
	} : {
		x: 0,
		y: 0,
		strength: 0
	};
}
/** Following a contour earns speed in either direction; crossing keeps ordinary cruise. */
function terrainCruiseVelocity(position, angle, cruise) {
	const gradient = travelGradient(position);
	const heading = cruiseVelocity(angle, 1);
	const across = Math.max(-1, Math.min(1, heading.x * gradient.x + heading.y * gradient.y));
	const alignment = 1 - across * across;
	const speed = cruise * (1 + TERRAIN.CONTOUR_SPEED_BONUS * gradient.strength * alignment);
	return {
		x: heading.x * speed,
		y: heading.y * speed
	};
}
/**
* Heading-independent local ceiling for pose validation and blasts. Free flight
* remains client-owned: this bounds speed, not contour alignment.
* Travel/time/world limits remain enforced separately by PlayerMotionService.
*/
function terrainSpeedLimit(position, cruise) {
	return cruise * (1 + TERRAIN.CONTOUR_SPEED_BONUS * travelGradient(position).strength);
}

/**
* Cruise follows the nose with a bidirectional bonus for following contours.
* The engines push along the nose and hold off any drift across it, so only the
* speed the hull already has along the nose carries on. That speed is negative
* for a hull a tow cable or a bounce sent backwards, and the engines have to
* win it back.
*/
function advanceCruiseVelocity(ship, speedLimit) {
	const nose = cruiseVelocity(ship.angle, 1);
	const speed = ship.velocity.x * nose.x + ship.velocity.y * nose.y;
	const acceleration = loadoutThrust(ship) / GAME.FPS;
	const target = terrainCruiseVelocity(ship.position, ship.angle, speedLimit);
	const targetSpeed = Math.hypot(target.x, target.y);
	const propelledSpeed = speed > targetSpeed ? Math.max(targetSpeed, speed - speedLimit * TERRAIN.CONTOUR_SPEED_BONUS / (GAME.FPS * TERRAIN.CONTOUR_RELEASE_SECONDS)) : Math.min(targetSpeed, speed + acceleration * (targetSpeed / speedLimit));
	const scale = targetSpeed > 0 ? propelledSpeed / targetSpeed : 0;
	ship.velocity = {
		x: target.x * scale,
		y: target.y * scale
	};
}
/** Actual terrain speed, excluding collision impulses. */
function contourSpeedStrength(ship) {
	const baseline = SHIP.MAX_VELOCITY;
	if (ship.knockbackVelocityLimit > baseline) return 0;
	return Math.max(0, Math.min(1, (Math.hypot(ship.velocity.x, ship.velocity.y) / baseline - 1) / TERRAIN.CONTOUR_SPEED_BONUS));
}

var QUEEN_COMBAT = {
	radius: 65,
	oppositeCosine: -.8,
	oppositeWindowMs: 1500,
	shieldWindowMs: 2e3
};
var COOPERATIVE = {
	schemaVersion: 1,
	swarmSlots: 12,
	shipmentValue: 1e3,
	queenHealth: 500,
	birthFrames: 480,
	childrenPerHive: 6,
	sacHealth: 50,
	sacSpacing: 450,
	sacWindowMs: 2e4,
	restoreValue: 9600,
	atlasRadius: 1200,
	initialInnerRadius: 11e3,
	initialOuterRadius: 2e4,
	expandedOuterRadius: 57500,
	downedMs: 3e4,
	reviveMs: 3e3,
	reviveRadius: 100,
	reviveHealthFraction: .35
};

/** Crew-scale rocks sit well above the ordinary large class. */
function isColossalAsteroid(size) {
	return size >= ROID.COLOSSAL_MIN_SIZE;
}
/** Ordinary rocks need one Hauler; a colossal deposit needs a crew. */
function asteroidCrewNeeded(size) {
	return isColossalAsteroid(size) ? ROID.COLOSSAL_CREW : 1;
}

var CELL = 5e3;
var FRONTIER_ID = /^frontier:(-?\d+),(-?\d+)$/u;
/** Stable coordinates never depend on visited sectors or player count. */
function frontierSite(id) {
	const match = FRONTIER_ID.exec(id);
	if (!match) return;
	const x = Number(match[1]), y = Number(match[2]);
	if (id !== `frontier:${x},${y}` || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || Math.abs(x) > 12 || Math.abs(y) > 12) return;
	const position = {
		x: x * CELL + CELL / 2,
		y: y * CELL + CELL / 2
	};
	const distance = Math.hypot(position.x, position.y);
	if (distance < COOPERATIVE.initialInnerRadius || distance > COOPERATIVE.expandedOuterRadius) return;
	return {
		id,
		name: `Frontier ${x},${y}`,
		position,
		radius: 85,
		frontier: distance <= COOPERATIVE.initialOuterRadius ? "initial" : "expanded"
	};
}
function sacPosition(position, index, count) {
	const radius = count === 2 ? COOPERATIVE.sacSpacing / 2 : COOPERATIVE.sacSpacing / Math.sqrt(3);
	const angle = index * Math.PI * 2 / count;
	return {
		x: position.x + Math.cos(angle) * radius,
		y: position.y + Math.sin(angle) * radius
	};
}

var TOWN_HEARTH = {
	id: "town-square",
	name: "Town Square",
	position: {
		x: 0,
		y: 0
	},
	radius: 85
};
/** Always-lit hearths. Furnace lots start dark and join this set when built. */
var FURNACES = [TOWN_HEARTH];
var DIRECTION_NAMES = [
	"East",
	"Northeast",
	"North",
	"West",
	"South",
	"Southeast"
];
var ROMAN = [
	"",
	"I",
	"II",
	"III"
];
var RINGS = [
	{
		ring: 1,
		count: 6,
		radius: 1600,
		cost: 1500,
		offsetDeg: 15
	},
	{
		ring: 2,
		count: 12,
		radius: 4200,
		cost: 6e3,
		offsetDeg: 15
	},
	{
		ring: 3,
		count: 24,
		radius: 8600,
		cost: 24e3,
		offsetDeg: 7.5
	}
];
function boundaryDistance(x, y) {
	const size = WORLD.sectorSize;
	const mx = (x % size + size) % size;
	const my = (y % size + size) % size;
	return Math.min(mx, size - mx, my, size - my);
}
function unitHash(seed) {
	let value = seed | 0;
	value ^= value << 13;
	value ^= value >>> 17;
	value ^= value << 5;
	return (value >>> 0) / 4294967296;
}
function layoutHash(ring, index, channel) {
	return unitHash(Math.imul(ring + 3, 0x9e3779b1) ^ Math.imul(index + 11, 0x85ebca6b) ^ Math.imul(channel + 5, 0xc2b2ae35));
}
/** How far a lot may leave its ring, in world units and degrees. */
var RADIAL_SPREAD = {
	1: 480,
	2: 900,
	3: 1400
};
var ANGULAR_SPREAD_DEG = {
	1: 14,
	2: 9,
	3: 4.5
};
function placeOnRing(radius, angle, placed) {
	const step = .25 * Math.PI / 180;
	for (let attempt = 0; attempt < 96; attempt++) {
		const theta = angle + (attempt === 0 ? 0 : attempt % 2 === 1 ? 1 : -1) * Math.ceil(attempt / 2) * step;
		const position = {
			x: radius * Math.cos(theta),
			y: radius * Math.sin(theta)
		};
		if (boundaryDistance(position.x, position.y) < TOWN_HEARTH.radius) continue;
		if (Math.hypot(position.x, position.y) > WORLD.radius - 500) continue;
		if (Math.hypot(position.x, position.y) < 400) continue;
		if (placed.some((site) => Math.hypot(site.x - position.x, site.y - position.y) < 400)) continue;
		return position;
	}
	throw new Error(`No furnace lot at radius ${radius}`);
}
function directionIndex(ring, index) {
	if (ring === 1) return index;
	if (ring === 2) return Math.floor(index / 2);
	return Math.floor(index / 4);
}
function layoutCivicLots() {
	const drafts = [];
	const placed = [];
	for (const spec of RINGS) {
		const step = 2 * Math.PI / spec.count;
		const offset = spec.offsetDeg * Math.PI / 180;
		for (let index = 0; index < spec.count; index++) {
			const radial = (layoutHash(spec.ring, index, 0) - .5) * 2 * RADIAL_SPREAD[spec.ring];
			const angular = (layoutHash(spec.ring, index, 1) - .5) * 2 * ANGULAR_SPREAD_DEG[spec.ring] * Math.PI / 180;
			const position = placeOnRing(spec.radius + radial, offset + index * step + angular, placed);
			placed.push(position);
			const direction = directionIndex(spec.ring, index);
			const previousRing = RINGS[RINGS.indexOf(spec) - 1];
			const parentSlot = previousRing ? Math.floor(index / (spec.count / previousRing.count)) : 0;
			const parentId = previousRing ? `street-${previousRing.ring}-${parentSlot}` : TOWN_HEARTH.id;
			drafts.push({
				id: `street-${spec.ring}-${index}`,
				position,
				radius: TOWN_HEARTH.radius,
				ring: spec.ring,
				cost: spec.cost,
				parentId,
				direction
			});
		}
	}
	const counts = /* @__PURE__ */ new Map();
	return drafts.map((draft) => {
		const key = `${draft.direction}:${draft.ring}`;
		const seen = counts.get(key) ?? 0;
		counts.set(key, seen + 1);
		const base = `${DIRECTION_NAMES[draft.direction] ?? "Outer"} Furnace ${ROMAN[draft.ring]}`;
		const name = drafts.filter((other) => other.direction === draft.direction && other.ring === draft.ring).length > 1 ? `${base} ${String.fromCharCode(65 + seen)}` : base;
		return {
			id: draft.id,
			name,
			position: draft.position,
			radius: draft.radius,
			ring: draft.ring,
			cost: draft.cost,
			parentId: draft.parentId
		};
	});
}
var CIVIC_LOTS = layoutCivicLots();
var LOT_BY_ID = new Map(CIVIC_LOTS.map((lot) => [lot.id, lot]));
function hearthPosition(id) {
	if (id === TOWN_HEARTH.id) return TOWN_HEARTH.position;
	return LOT_BY_ID.get(id)?.position;
}
function routeSalt(fromId, toId) {
	let hash = 0x811c9dc5;
	const label = `${fromId}>${toId}`;
	for (let index = 0; index < label.length; index += 1) {
		hash ^= label.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}
function appendPoint(path, point) {
	const last = path[path.length - 1];
	if (last && last.x === point.x && last.y === point.y) return;
	path.push({
		x: point.x,
		y: point.y
	});
}
function distanceToSegment(point, start, end) {
	const abx = end.x - start.x;
	const aby = end.y - start.y;
	const lengthSquared = abx * abx + aby * aby;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * abx + (point.y - start.y) * aby) / lengthSquared));
	return Math.hypot(point.x - (start.x + abx * t), point.y - (start.y + aby * t));
}
/**
* Playfield underglow is 2.2×2.6 px at 1:1, so the centerline stays this far
* outside every other grate and the stroke does not paint into that ring.
*/
var PIPE_STROKE_CLEARANCE = 6;
/** A run may enter only its own grate and its parent's, and only on those end segments. */
function tailClearsOtherGrates(from, to, tail) {
	const points = [from, ...tail];
	const grates = [TOWN_HEARTH, ...CIVIC_LOTS];
	for (let index = 0; index < points.length - 1; index += 1) {
		const start = points[index];
		const end = points[index + 1];
		if (start == null || !end) continue;
		const first = index === 0;
		const last = index === points.length - 2;
		for (const grate of grates) {
			const atFrom = Math.hypot(grate.position.x - from.x, grate.position.y - from.y) < 1;
			const atTo = Math.hypot(grate.position.x - to.x, grate.position.y - to.y) < 1;
			if (atFrom && first || atTo && last) continue;
			if (distanceToSegment(grate.position, start, end) < grate.radius + PIPE_STROKE_CLEARANCE) return false;
		}
	}
	return true;
}
function orthogonalTail(from, to, split, side, jog, horizontalFirst) {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const nudge = jog + 80;
	const tail = [];
	if (horizontalFirst) {
		const midX = from.x + dx * split;
		let shelfY = from.y + side * jog;
		if (Math.abs(shelfY - from.y) < 1 || Math.abs(shelfY - to.y) < 1) shelfY = from.y + side * nudge;
		appendPoint(tail, {
			x: midX,
			y: from.y
		});
		appendPoint(tail, {
			x: midX,
			y: shelfY
		});
		appendPoint(tail, {
			x: to.x,
			y: shelfY
		});
	} else {
		const midY = from.y + dy * split;
		let shelfX = from.x + side * jog;
		if (Math.abs(shelfX - from.x) < 1 || Math.abs(shelfX - to.x) < 1) shelfX = from.x + side * nudge;
		appendPoint(tail, {
			x: from.x,
			y: midY
		});
		appendPoint(tail, {
			x: shelfX,
			y: midY
		});
		appendPoint(tail, {
			x: shelfX,
			y: to.y
		});
	}
	appendPoint(tail, to);
	return tail;
}
/** Right-angle elbows from `from` (excluded) through `to`, kept out of every other grate. */
function cityBlockTail(from, to, salt) {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const spanX = Math.abs(dx);
	const spanY = Math.abs(dy);
	if (spanX < 1 && spanY < 1) return [];
	if (spanX < 1 || spanY < 1) {
		const straight = [{
			x: to.x,
			y: to.y
		}];
		if (tailClearsOtherGrates(from, to, straight)) return straight;
		const long = Math.max(spanX, spanY, TOWN_HEARTH.radius * 4);
		for (const side of [1, -1]) {
			const dogleg = orthogonalTail(from, to, .5, side, long * .25, spanX >= spanY);
			if (tailClearsOtherGrates(from, to, dogleg)) return dogleg;
		}
		return straight;
	}
	const baseSplit = .42 + unitHash(salt) * .16;
	const baseSide = unitHash(salt ^ 20973) < .5 ? -1 : 1;
	const baseJog = (.28 + unitHash(salt ^ 40236) * .22) * Math.max(spanX, spanY);
	const preferHorizontal = unitHash(salt ^ 6059) < .5;
	let fallback = [];
	let chosen;
	let chosenBend = Number.POSITIVE_INFINITY;
	for (const horizontalFirst of [preferHorizontal, !preferHorizontal]) for (const side of [baseSide, -baseSide]) for (const split of [
		baseSplit,
		.3,
		.55,
		.72
	]) for (const jog of [
		baseJog,
		baseJog * .55,
		baseJog * 1.35,
		Math.max(spanX, spanY) * .5
	]) {
		const tail = orthogonalTail(from, to, split, side, jog, horizontalFirst);
		if (fallback.length === 0) fallback = tail;
		if (!tailClearsOtherGrates(from, to, tail)) continue;
		const bend = tail.reduce((best, point) => Math.max(best, distanceToSegment(point, from, to)), 0);
		if (bend < chosenBend) {
			chosen = tail;
			chosenBend = bend;
		}
	}
	return chosen ?? fallback;
}
function buildPipeHops() {
	const hops = /* @__PURE__ */ new Map();
	for (const lot of CIVIC_LOTS) {
		const parent = hearthPosition(lot.parentId);
		if (!parent) continue;
		const path = [{
			x: lot.position.x,
			y: lot.position.y
		}];
		for (const point of cityBlockTail(lot.position, parent, routeSalt(lot.id, lot.parentId))) appendPoint(path, point);
		hops.set(lot.id, path);
	}
	return hops;
}
var PIPE_HOPS = buildPipeHops();
/** Grate-to-parent run, including both ends. Empty when the lot is unknown. */
function pipeHopToParent(lotId) {
	return PIPE_HOPS.get(lotId) ?? [];
}
/**
* Right-angle run from the furnace that took the delivery back to Town Square.
* The first point is the source. Town Square itself is a single point.
*/
function pipeToTownSquare(furnaceId) {
	const frontier = frontierSite(furnaceId);
	if (frontier) return [
		frontier.position,
		{
			x: 0,
			y: frontier.position.y
		},
		TOWN_HEARTH.position
	];
	if (furnaceId === TOWN_HEARTH.id) return [TOWN_HEARTH.position];
	const path = [];
	const seen = /* @__PURE__ */ new Set();
	let id = furnaceId;
	while (id !== TOWN_HEARTH.id) {
		if (seen.has(id)) return [];
		seen.add(id);
		const hop = PIPE_HOPS.get(id);
		const lot = LOT_BY_ID.get(id);
		if (!hop || hop.length < 2 || lot == null) return [];
		const points = path.length === 0 ? hop : hop.slice(1);
		for (const point of points) appendPoint(path, point);
		id = lot.parentId;
	}
	return path;
}
function civicLot(id) {
	return LOT_BY_ID.get(id);
}
/** The dark or lit foundation within action reach of this point, if any. */
function civicLotAt(position) {
	let found;
	let best = Number.POSITIVE_INFINITY;
	for (const lot of CIVIC_LOTS) {
		const distance = Math.hypot(position.x - lot.position.x, position.y - lot.position.y);
		if (distance <= lot.radius + 120 && distance < best) {
			found = lot;
			best = distance;
		}
	}
	return found;
}
/** Display name of a furnace paid for by one Scout. */
function civicModuleName(builderName, furnaceName) {
	const builder = builderName.trim().replace(/\s+/gu, " ");
	if (!builder) return furnaceName;
	return `${builder}'s ${furnaceName}`;
}
/** The Town Square is the only pre-lit landmark. */
function nearestFurnace(position) {
	return FURNACES.reduce((nearest, site) => Math.hypot(position.x - site.position.x, position.y - site.position.y) < Math.hypot(position.x - nearest.position.x, position.y - nearest.position.y) ? site : nearest);
}

function boostOwnerIds(boost) {
	if (!boost) return [];
	if (boost.couplings && boost.couplings.length > 0) return [...new Set(boost.couplings)];
	return [boost.ownerId];
}
function packBoost(phase, ownerId, angle, owners) {
	return owners.length > 1 ? {
		phase,
		ownerId,
		angle,
		couplings: [...owners]
	} : {
		phase,
		ownerId,
		angle
	};
}
/** Armed couplings gather a crew; a burning colossal accepts late couplings. */
function addBoostOwner(boost, ownerId) {
	const owners = boostOwnerIds(boost);
	if (!owners.includes(ownerId)) owners.push(ownerId);
	return packBoost(boost.phase, boost.ownerId, boost.angle, owners);
}
function removeBoostOwner(boost, ownerId) {
	if (boost.phase !== "armed") return boost;
	const owners = boostOwnerIds(boost).filter((id) => id !== ownerId);
	if (owners.length === 0) return null;
	return packBoost("armed", owners.includes(boost.ownerId) ? boost.ownerId : owners[0] ?? ownerId, boost.angle, owners);
}
function igniteBoost(boost, angle) {
	return packBoost("burning", boost.ownerId, angle, boostOwnerIds(boost));
}
function furnaceHeading(position, furnaces) {
	const target = (furnaces?.nearest(position) ?? nearestFurnace(position)).position;
	return Math.atan2(position.y - target.y, target.x - position.x);
}

/** Invalid/excessive geometry fails before tracing; never omit a nearer obstacle. */
var REFLECTION_LIMITS = {
	coordinate: 1e7,
	distance: 1e6,
	vertices: 64,
	asteroids: 512,
	bounces: 32
};
var EPSILON = 1e-7;
var CORNER_PROBE = EPSILON * 32;
var preparedContours = /* @__PURE__ */ new WeakMap();
function sameContour(asteroid, cached) {
	if (!Object.is(asteroid.position.x, cached.x) || !Object.is(asteroid.position.y, cached.y) || !Object.is(asteroid.size, cached.size) || !Object.is(asteroid.rotation, cached.rotation) || asteroid.vertices !== cached.vertices || asteroid.offsets.length !== cached.offsets.length || isMirrorRock(asteroid) !== cached.mirror) return false;
	for (let index = 0; index < asteroid.offsets.length; index++) if (!Object.is(asteroid.offsets[index], cached.offsets[index])) return false;
	return true;
}
function prepareContour(asteroid) {
	const cached = preparedContours.get(asteroid);
	if (cached && sameContour(asteroid, cached)) return cached;
	const points = asteroidPolygonPoints(asteroid);
	const prepared = {
		asteroid,
		points,
		x: asteroid.position.x,
		y: asteroid.position.y,
		size: asteroid.size,
		rotation: asteroid.rotation,
		vertices: asteroid.vertices,
		offsets: [...asteroid.offsets],
		mirror: isMirrorRock(asteroid),
		minX: 1e400,
		maxX: -1e400,
		minY: 1e400,
		maxY: -1e400
	};
	for (const point of points) {
		prepared.minX = Math.min(prepared.minX, point.x);
		prepared.maxX = Math.max(prepared.maxX, point.x);
		prepared.minY = Math.min(prepared.minY, point.y);
		prepared.maxY = Math.max(prepared.maxY, point.y);
	}
	preparedContours.set(asteroid, prepared);
	return prepared;
}
function assertPoint(point) {
	if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) > REFLECTION_LIMITS.coordinate || Math.abs(point.y) > REFLECTION_LIMITS.coordinate) throw new RangeError("Reflection coordinates must be finite and within world limits");
}
function assertDistance(distance) {
	if (!Number.isFinite(distance) || distance < 0 || distance > REFLECTION_LIMITS.distance) throw new RangeError("Reflection distance exceeds the finite tracing limit");
}
function cross$1(a, b) {
	return a.x * b.y - a.y * b.x;
}
function subtract(a, b) {
	return {
		x: a.x - b.x,
		y: a.y - b.y
	};
}
function advance(start, direction, distance) {
	return {
		x: start.x + direction.x * distance,
		y: start.y + direction.y * distance
	};
}
/** Sides standing in for a hit circle: they stray less than 1% inside it. */
var CIRCLE_SIDES = 24;
/** A mirror rock's flat faces throw bolts back, so its hit shape is the polygon it is drawn as. */
function isMirrorRock(asteroid) {
	return asteroid.phenomenon?.kind === "reflective";
}
/**
* The outline bolts, tools and crawlers meet: the hit circle every other
* collision uses, or a mirror rock's own polygon.
*/
function asteroidPolygonPoints(asteroid) {
	assertPoint(asteroid.position);
	if (!Number.isFinite(asteroid.size) || asteroid.size <= 0 || asteroid.size > REFLECTION_LIMITS.distance || !Number.isFinite(asteroid.rotation) || !Number.isInteger(asteroid.vertices) || asteroid.vertices < 3 || asteroid.vertices > REFLECTION_LIMITS.vertices || asteroid.offsets.length > REFLECTION_LIMITS.vertices) throw new RangeError("Invalid reflection asteroid contour");
	const points = [];
	const mirror = isMirrorRock(asteroid);
	const sides = mirror ? asteroid.vertices : CIRCLE_SIDES;
	for (let index = 0; index < sides; index += 1) {
		const offset = mirror ? asteroid.offsets[index] ?? 1 : 1;
		if (!Number.isFinite(offset) || offset < 0 || offset > 4) throw new RangeError("Invalid reflection asteroid radial offset");
		const angle = asteroid.rotation + index * Math.PI * 2 / sides;
		const point = {
			x: asteroid.position.x + asteroid.size * offset * Math.cos(angle),
			y: asteroid.position.y + asteroid.size * offset * Math.sin(angle)
		};
		assertPoint(point);
		points.push(point);
	}
	let twiceArea = 0;
	for (let index = 0; index < points.length; index += 1) {
		const a = points[index];
		const b = points[(index + 1) % points.length];
		if (a && b) twiceArea += cross$1(subtract(a, asteroid.position), subtract(b, asteroid.position));
	}
	if (twiceArea <= EPSILON * EPSILON) throw new RangeError("Reflection asteroid has no polygon interior");
	return points;
}
function prepare(asteroids) {
	if (asteroids.length > REFLECTION_LIMITS.asteroids) throw new RangeError("Reflection obstacle count exceeds the tracing limit");
	const ids = /* @__PURE__ */ new Set();
	return asteroids.map((asteroid) => {
		if (!asteroid.id || ids.has(asteroid.id)) throw new RangeError("Reflection obstacles require unique nonempty IDs");
		ids.add(asteroid.id);
		return prepareContour(asteroid);
	});
}
/** -1 outside, 0 on the boundary, 1 inside (including concave radial contours). */
function containment(point, polygon) {
	let inside = false;
	for (let index = 0; index < polygon.length; index += 1) {
		const a = polygon[index];
		const b = polygon[(index + 1) % polygon.length];
		if (!a || !b) continue;
		const edge = subtract(b, a);
		const relative = subtract(point, a);
		const length = Math.hypot(edge.x, edge.y);
		if (length <= EPSILON) continue;
		const along = (relative.x * edge.x + relative.y * edge.y) / length;
		if (Math.abs(cross$1(edge, relative)) / length <= EPSILON && along >= -1e-7 && along <= length + EPSILON) return 0;
		if (a.y > point.y !== b.y > point.y && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside ? 1 : -1;
}
function polygonImpact(start, direction, maxDistance, prepared, ignoreOriginAsteroidId) {
	let closest = null;
	const normalSum = {
		x: 0,
		y: 0
	};
	const { asteroid, points } = prepared;
	for (let index = 0; index < points.length; index += 1) {
		const a = points[index];
		const b = points[(index + 1) % points.length];
		if (!a || !b) continue;
		const edge = subtract(b, a);
		const length = Math.hypot(edge.x, edge.y);
		const denominator = cross$1(direction, edge);
		if (length <= EPSILON || Math.abs(denominator) <= Number.EPSILON * 16 * length) continue;
		const relative = subtract(a, start);
		const distance = cross$1(relative, edge) / denominator;
		const along = cross$1(relative, direction) / denominator;
		if (distance < -1e-7 || distance > maxDistance + EPSILON || along < -1e-7 / length || along > 1 + EPSILON / length || asteroid.id === ignoreOriginAsteroidId && distance <= EPSILON) continue;
		const clampedDistance = Math.max(0, Math.min(maxDistance, distance));
		const point = advance(start, direction, clampedDistance);
		if (along * length <= EPSILON || (1 - along) * length <= EPSILON) {
			const before = containment(advance(point, direction, -32e-7), points);
			const after = containment(advance(point, direction, CORNER_PROBE), points);
			if (before === after || before === 0 || after === 0) continue;
		}
		const normal = {
			x: edge.y / length,
			y: -edge.x / length
		};
		if (clampedDistance <= EPSILON && direction.x * normal.x + direction.y * normal.y >= 0) continue;
		if (!closest || clampedDistance < closest.distance - EPSILON) {
			closest = {
				asteroidId: asteroid.id,
				point,
				normal,
				edgeIndex: index,
				distance: clampedDistance
			};
			normalSum.x = normal.x;
			normalSum.y = normal.y;
		} else if (Math.abs(clampedDistance - closest.distance) <= EPSILON) {
			normalSum.x += normal.x;
			normalSum.y += normal.y;
		}
	}
	if (closest) {
		const length = Math.hypot(normalSum.x, normalSum.y);
		if (length > EPSILON) closest.normal = {
			x: normalSum.x / length,
			y: normalSum.y / length
		};
	}
	return closest;
}
function nearestImpact(start, direction, distance, asteroids, ignoreOriginAsteroidId) {
	let nearest = null;
	const end = advance(start, direction, distance);
	const padding = CORNER_PROBE + Number.EPSILON * 16 * Math.max(1, Math.abs(start.x), Math.abs(start.y), Math.abs(end.x), Math.abs(end.y));
	const minX = Math.min(start.x, end.x) - padding;
	const maxX = Math.max(start.x, end.x) + padding;
	const minY = Math.min(start.y, end.y) - padding;
	const maxY = Math.max(start.y, end.y) + padding;
	for (const asteroid of asteroids) {
		if (asteroid.maxX < minX || asteroid.minX > maxX || asteroid.maxY < minY || asteroid.minY > maxY) continue;
		const hit = polygonImpact(start, direction, distance, asteroid, ignoreOriginAsteroidId);
		if (hit && (!nearest || hit.distance < nearest.distance - EPSILON || Math.abs(hit.distance - nearest.distance) <= EPSILON && hit.asteroidId < nearest.asteroidId)) nearest = hit;
	}
	return nearest;
}
/** Swept point-laser collision; starting inside returns the first exit surface. */
function findNearestAsteroidImpact(start, end, asteroids, ignoreOriginAsteroidId) {
	assertPoint(start);
	assertPoint(end);
	const delta = subtract(end, start);
	const distance = Math.hypot(delta.x, delta.y);
	assertDistance(distance);
	const prepared = prepare(asteroids);
	if (distance <= EPSILON) return null;
	return nearestImpact(start, {
		x: delta.x / distance,
		y: delta.y / distance
	}, distance, prepared, ignoreOriginAsteroidId);
}
/** Pure specular reflection retains vector magnitude; energy upgrades belong to gameplay. */
function reflectVector(vector, outwardNormal) {
	assertPoint(vector);
	assertPoint(outwardNormal);
	const length = Math.hypot(outwardNormal.x, outwardNormal.y);
	if (length <= EPSILON) throw new RangeError("A reflection requires a nonzero surface normal");
	const nx = outwardNormal.x / length;
	const ny = outwardNormal.y / length;
	const projection = vector.x * nx + vector.y * ny;
	return {
		x: vector.x - 2 * projection * nx,
		y: vector.y - 2 * projection * ny
	};
}

var ASTEROID_INTERACTIONS = {
	clusterCount: 2,
	rocksPerCluster: 3,
	clusterRadius: 44,
	reflectiveSize: 32,
	reflectiveEnergy: 6,
	laserEnergyGain: 1.5,
	maxLaserEnergy: 8,
	maxBounces: 8,
	/** Inverse-scaled age guard keeps reflection travel distance unchanged. */
	maxLaserFrames: Math.ceil(300 / GAME.MOTION_SCALE)
};
/** Fraction of a swept segment at first circle contact, including an inside origin. */
function segmentCircleContact(start, end, center, radius) {
	const dx = end.x - start.x, dy = end.y - start.y;
	const ox = start.x - center.x, oy = start.y - center.y;
	const c = ox * ox + oy * oy - radius * radius;
	if (c <= 0) return 0;
	const a = dx * dx + dy * dy;
	if (a <= 1e-12) return;
	const b = 2 * (ox * dx + oy * dy);
	const discriminant = b * b - 4 * a * c;
	if (discriminant < 0) return;
	const fraction = (-b - Math.sqrt(discriminant)) / (2 * a);
	return fraction >= 0 && fraction <= 1 ? fraction : void 0;
}
ROID.SERVER_VELOCITY_MAX, ROID.SPIN_MAX * ROID.SMALL_ROCK_SPIN;
60 * (1e3 / GAME.FPS);
({
	/**
	* A pose the browser already pushed clear sits within the slop of the rock
	* it predicted. The server's rock can be a few px further off by prediction
	* error, so a bounce the pose names still counts inside this band.
	*/
	POSE_SKIN: 4,
	/** Most rocks one pose may name as bounced off: more than ever fit around a hull at once. */
	MAX_BOUNCES: 16,
	/**
	* A late pose is checked against rocks rewound at most this many ticks: every
	* step a page that paints late may owe, since it flies them all at once and
	* each met the rocks of its own tick.
	*/
	MAX_REWIND_TICKS: 60,
	/**
	* Fastest a knocked rock is assumed to move when its rewind window is
	* searched, so the broad-phase box still holds every rock that could have
	* touched the pose: it went faster still the further back it is run.
	*/
	REWIND_SEARCH_SPEED: 4,
	/** Speed above the server's own post-contact result that a pose may report. */
	SPEED_TOLERANCE: .35,
	/**
	* Furthest a contact pushes a client-flown hull out of a rock in one tick,
	* in px. A ram overlaps by less than a tick of closing speed and the bounce
	* itself carries the hull clear; a deep overlap only appears when a
	* snapshot corrects a predicted rock onto the hull, and that eases out
	* over a few ticks instead of throwing the ship.
	*/
	HULL_PUSH_PER_TICK: 2
}).HULL_PUSH_PER_TICK;

/**
* The tow cable is a damped spring rope between a Hauler and its cargo. Units
* follow the belt: px, px per 60 Hz tick, and tension as the impulse the cable
* carries in one tick (mass·px per tick, the masses of `shared/physics/body.ts`).
*/
var TOW_SPRING = {
	/** Relative pull per px of stretch, per tick: a taut cable rings about once a second. */
	STIFFNESS: .01,
	/** Relative pull per px per tick of separating speed: the cable's own damping. */
	DAMPING: .06,
	/**
	* Drag on hauled cargo, in px of hit radius: a rock sheds
	* `CARGO_DRAG / (density × size)` of its speed each tick, so drag grows with
	* its width while its mass grows with its area, and a heavy rock coasts
	* where a light one is checked. Behind a moving Hauler this drag hangs the
	* cargo off the stern the way weight hangs a pendulum, so cargo swung out of
	* line swings back, overshoots and settles; a light rock swings quick and
	* settles fast, a heavy one swings wide and slow.
	*/
	CARGO_DRAG: .3,
	/** No cargo sheds more than this share of its speed in one tick. */
	MAX_CARGO_DRAG: .03,
	/**
	* The most tension the cable carries in one tick. It sits above the most a
	* Hauler's engines can pull (`towHullInvMass` mass times its strongest
	* acceleration, about 170 running a contour rail), so a steady pull never
	* reaches it: towing, and thrusting full away from a moored bumper, where
	* the line holds the hull still at the engines' own pull. Only a yank does:
	* the line running out of slack faster than the cap can stop the hull.
	*/
	TENSION_CAP: 240,
	/**
	* Past the cap a cable stretches instead of pulling harder, and one already
	* over its cap that has stretched this far past its rest length snaps. A
	* slack line yanked at open-field cruise, even at the top speed of a run
	* along the contours, stops the hull within three quarters of this on a
	* moored bumper; one yanked by a hull sprinting a contour rail away from a
	* moored bumper runs past it and snaps.
	* The same bound breaks a line whose hull is reported running on against
	* it, as a browser that drops its share of the load would.
	*/
	SNAP_STRETCH: 64,
	/** The hook bites this much slack out of the line, so a fresh cable starts with a tug. */
	ATTACH_TAKEUP: 10,
	/** Rest length never falls below hull and cargo touching plus this gap. */
	HULL_GAP: 16,
	/**
	* Cargo a cable lets go of while moving at least `SLING_MIN_SPEED` px per
	* tick stays its crew's for `SLING_FRAMES`: slung into an intake, it is
	* still their delivery (`FurnaceDeliveryManager`).
	*/
	SLING_MIN_SPEED: .5,
	SLING_FRAMES: 180
};
function towedRadius(body) {
	const value = body.size ?? body.r;
	return typeof value === "number" && Number.isFinite(value) ? Math.max(1, value) : 20;
}
/**
* Attach a cable from `host` to `cargo`. The cargo keeps its position and
* momentum; the hook takes up `TOW_SPRING.ATTACH_TAKEUP` of slack, so a line
* fired from range starts taut and tugs both ends. The cable is written to the
* host's own row, so it travels in snapshots and survives a reconnect.
*/
function attachTowCable(host, cargo) {
	const touching = hullRadiusForKit(host.kitId) + towedRadius(cargo) + TOW_SPRING.HULL_GAP;
	const distance = Math.hypot(cargo.position.x - host.position.x, cargo.position.y - host.position.y);
	host.towCable = {
		targetId: cargo.id,
		restLength: Math.max(touching, distance - TOW_SPRING.ATTACH_TAKEUP)
	};
}

/** Authoritative Scout probe tuning shared by the server and renderer. */
var SURVEY_PROBE = {
	/** Radius of the scan around the beacon. */
	RANGE: 600,
	/** Maximum distance traveled by a launched probe. */
	LAUNCH_RANGE: 700,
	/** Time between authoritative scan pulses. */
	PULSE_MS: 3e3,
	/** Time a beacon remains attached to its host. */
	LIFETIME_MS: 3e5,
	/** Maximum active beacons credited to one Scout. */
	MAX_PER_OWNER: 3,
	/** Collision and rendered radius of the beacon. */
	RADIUS: 10,
	/** Beacon hull health. */
	MAX_HEALTH: 40,
	/** Client warning threshold before expiry. */
	WARNING_MS: 3e4,
	/** Frames before the same Scout may launch another beacon. */
	COOLDOWN_FRAMES: 180
};
/**
* Resolve the beacon's world position from its host pose.
*
* `angle` is deliberately local to the host. A beacon therefore follows
* both translation and rotation without storing a second world position.
*/
function probePosition(host, probe) {
	const angle = ("rotation" in host ? host.rotation : host.angle) + probe.angle;
	return {
		x: host.position.x + Math.cos(angle) * probe.radialOffset,
		y: host.position.y + Math.sin(angle) * probe.radialOffset
	};
}

/** Shift the shot's origin into the target's end-of-frame coordinates. */
function relativeFlightStart(start, current, previous) {
	return {
		x: start.x + current.x - previous.x,
		y: start.y + current.y - previous.y
	};
}
function cross(a, b) {
	return a.x * b.y - a.y * b.x;
}
function difference(a, b) {
	return {
		x: a.x - b.x,
		y: a.y - b.y
	};
}
function at(start, end, fraction) {
	return {
		x: start.x + (end.x - start.x) * fraction,
		y: start.y + (end.y - start.y) * fraction
	};
}
/** Contact between a traveling point and an edge whose endpoints move linearly. */
function movingEdgeContact(start, end, a, b, nextA, nextB) {
	const u = difference(start, a);
	const du = difference(difference(end, start), difference(nextA, a));
	const v = difference(b, a);
	const dv = difference(difference(nextB, nextA), v);
	const c0 = cross(u, v);
	const c1 = cross(du, v) + cross(u, dv);
	const c2 = cross(du, dv);
	const roots = [];
	if (Math.abs(c2) < 1e-9) {
		if (Math.abs(c1) > 1e-9) roots.push(-c0 / c1);
	} else {
		const discriminant = c1 * c1 - 4 * c2 * c0;
		if (discriminant >= 0) {
			const sqrt = Math.sqrt(discriminant);
			roots.push((-c1 - sqrt) / (2 * c2), (-c1 + sqrt) / (2 * c2));
		}
	}
	let nearest;
	for (const fraction of roots) {
		if (fraction < 0 || fraction > 1) continue;
		const edgeA = at(a, nextA, fraction);
		const edgeB = at(b, nextB, fraction);
		const point = at(start, end, fraction);
		const edge = difference(edgeB, edgeA);
		const offset = difference(point, edgeA);
		const length2 = edge.x * edge.x + edge.y * edge.y;
		const along = length2 > 0 ? (offset.x * edge.x + offset.y * edge.y) / length2 : -1;
		if (along >= 0 && along <= 1 && (nearest === void 0 || fraction < nearest)) nearest = fraction;
	}
	return nearest;
}
function movingAsteroidContact(start, end, asteroid, previous = asteroid.position) {
	const relativeStart = relativeFlightStart(start, asteroid.position, previous);
	const delta = Math.atan2(Math.sin(asteroid.rotation - (previous.rotation ?? asteroid.rotation)), Math.cos(asteroid.rotation - (previous.rotation ?? asteroid.rotation)));
	if (!isMirrorRock(asteroid) || Math.abs(delta) < 1e-9) {
		const length = Math.hypot(end.x - relativeStart.x, end.y - relativeStart.y);
		const impact = findNearestAsteroidImpact(relativeStart, end, [asteroid]);
		return impact && length > 0 ? impact.distance / length : void 0;
	}
	const steps = Math.min(64, Math.max(1, Math.ceil(Math.abs(delta) / .025)));
	const rotation = asteroid.rotation - delta;
	let points = asteroidPolygonPoints({
		...asteroid,
		rotation
	});
	for (let step = 0; step < steps; step++) {
		const next = asteroidPolygonPoints({
			...asteroid,
			rotation: rotation + delta * (step + 1) / steps
		});
		const from = at(relativeStart, end, step / steps);
		const to = at(relativeStart, end, (step + 1) / steps);
		let hit;
		for (let i = 0; i < points.length; i++) {
			const a = points[i], b = points[(i + 1) % points.length], nextA = next[i], nextB = next[(i + 1) % next.length];
			if (!a || !b || !nextA || !nextB) continue;
			const fraction = movingEdgeContact(from, to, a, b, nextA, nextB);
			if (fraction !== void 0 && (hit === void 0 || fraction < hit)) hit = fraction;
		}
		if (hit !== void 0) return (step + hit) / steps;
		points = next;
	}
}
/** Choose the first contact; the world wall wins a tie with a hull. */
function firstToolFlightContact(start, end, bodies, contactFraction) {
	let hit;
	for (const body of bodies) {
		const fraction = contactFraction(body);
		if (fraction !== void 0 && (!hit || fraction < hit.fraction)) hit = {
			body,
			fraction
		};
	}
	const boundary = findWorldBoundaryImpact(start, end);
	const length = Math.hypot(end.x - start.x, end.y - start.y);
	if (boundary && (!hit || boundary.distance <= hit.fraction * length)) return {
		kind: "boundary",
		point: boundary.point
	};
	return hit ? {
		kind: "body",
		...hit,
		point: at(start, end, hit.fraction)
	} : void 0;
}

var UTILITY_FLIGHT = {
	TOW_SPEED: 1200 / GAME.FPS,
	PROBE_SPEED: 1200 / GAME.FPS,
	REEL_SPEED: 12,
	REEL_MAX_FRAMES: 120,
	DISINTEGRATE_FRAMES: 24
};
function launchUtilityFlight(host, kind, nose, range) {
	const dx = Math.cos(host.angle);
	const dy = -Math.sin(host.angle);
	const speed = kind === "tow" ? UTILITY_FLIGHT.TOW_SPEED : UTILITY_FLIGHT.PROBE_SPEED;
	return {
		kind,
		phase: "outbound",
		position: {
			x: host.position.x + dx * nose,
			y: host.position.y + dy * nose
		},
		velocity: {
			x: dx * speed,
			y: dy * speed
		},
		remainingDistance: range
	};
}
/** End flight on a miss or obstruction; returning cables never attach. */
function missUtilityFlight(host) {
	const flight = host.utilityFlight;
	if (flight?.phase !== "outbound") return;
	host.utilityFlight = flight.kind === "tow" ? {
		kind: "tow",
		phase: "reeling",
		position: { ...flight.position },
		framesLeft: UTILITY_FLIGHT.REEL_MAX_FRAMES
	} : {
		kind: "probe",
		phase: "disintegrating",
		position: { ...flight.position },
		framesLeft: UTILITY_FLIGHT.DISINTEGRATE_FRAMES
	};
}
/** Advance one simulation frame, returning only the outbound swept segment. */
function advanceUtilityFlight(host) {
	const flight = host.utilityFlight;
	if (!flight) return;
	if (flight.phase === "disintegrating") {
		if (--flight.framesLeft <= 0) host.utilityFlight = null;
		return;
	}
	if (flight.phase === "reeling") {
		const dx = host.position.x - flight.position.x;
		const dy = host.position.y - flight.position.y;
		const distance = Math.hypot(dx, dy);
		if (distance <= UTILITY_FLIGHT.REEL_SPEED || --flight.framesLeft <= 0) {
			host.utilityFlight = null;
			return;
		}
		flight.position.x += dx / distance * UTILITY_FLIGHT.REEL_SPEED;
		flight.position.y += dy / distance * UTILITY_FLIGHT.REEL_SPEED;
		return;
	}
	if (flight.remainingDistance <= 0) {
		missUtilityFlight(host);
		return;
	}
	const start = { ...flight.position };
	const speed = Math.hypot(flight.velocity.x, flight.velocity.y);
	const step = Math.min(speed, flight.remainingDistance);
	const ratio = speed > 0 ? step / speed : 0;
	flight.position.x += flight.velocity.x * ratio;
	flight.position.y += flight.velocity.y * ratio;
	flight.remainingDistance = Math.max(0, flight.remainingDistance - step);
	return {
		start,
		end: { ...flight.position }
	};
}

function canActivateAbility(host) {
	return !host.exploding && host.health > 0 && (host.abilityCooldownFrames <= 0 || host.utilityFlight?.kind === "tow" && host.utilityFlight.phase === "outbound" || host.kitId === "hauler" && Boolean(host.harpoonTargetId));
}
/**
* Start the one recharge all of a ship's tools share, and note how long it is: the meters read
* that length, because the pilot may wheel to another tool, or refit, while it runs.
*/
function startAbilityRecharge(host, frames) {
	host.abilityCooldownFrames = frames;
	host.abilityRechargeFrames = frames;
}
/** How long a recharge the equipped tool starts when it is used. */
function abilityCooldownFramesFor(host) {
	const kitId = getShipKit(host.kitId).id;
	if (kitId === "scout") return scoutUtilityOf({
		kitId,
		scoutUtility: host.scoutUtility
	}) === "survey_probe" ? SURVEY_PROBE.COOLDOWN_FRAMES : loadoutScanCooldownFrames({
		kitId,
		loadout: host.loadout
	});
	return SHIP_ABILITY.COOLDOWN_FRAMES[kitId];
}
function clearHaulerLatch(host) {
	host.harpoonTargetId = null;
	delete host.harpoonLatchPos;
	host.towCable = null;
	delete host.tapExtractFrames;
	delete host.tapExtractCompleted;
}
/** A break fragment is debris on its way out: no tow line or coupling takes hold of it. */
function isHarpoonableBody(body) {
	return body.exploding !== true && (body.health === void 0 || body.health > 0) && body.fragment === void 0;
}
function tickAbilityHost(host) {
	if (host.abilityCooldownFrames > 0) host.abilityCooldownFrames -= 1;
	if (host.abilityActiveFrames > 0) host.abilityActiveFrames -= 1;
	if (host.exploding || host.health <= 0) host.utilityFlight = null;
	if (host.kitId !== "hauler" || host.exploding || host.health <= 0) clearHaulerLatch(host);
}
function bodyRadius(body) {
	const value = body.r ?? body.size;
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
}
function hostHullRadius(host) {
	return hullRadiusForKit(host.kitId);
}
/** Gap from hull to hull. Negative means the ship is inside the target. */
function harpoonSurfaceGap(host, body) {
	return Math.hypot(body.position.x - host.position.x, body.position.y - host.position.y) - hostHullRadius(host) - bodyRadius(body);
}
var NEAREST_GAP_TIE_WU = 24;
function pickNearestHarpoonBody(host, bodies, range) {
	const hx = Math.cos(host.angle);
	const hy = -Math.sin(host.angle);
	let best;
	for (const body of bodies) {
		const dx = body.position.x - host.position.x;
		const dy = body.position.y - host.position.y;
		const dist = Math.hypot(dx, dy);
		const gap = dist - hostHullRadius(host) - bodyRadius(body);
		if (gap > range) continue;
		const facing = dist < 1 ? 1 : (dx * hx + dy * hy) / dist;
		if (!best || gap < best.gap - NEAREST_GAP_TIE_WU || Math.abs(gap - best.gap) <= NEAREST_GAP_TIE_WU && facing > best.facing || Math.abs(gap - best.gap) <= NEAREST_GAP_TIE_WU && facing === best.facing && gap < best.gap) best = {
			body,
			gap,
			facing
		};
	}
	return best?.body;
}
function findHarpoonTarget(host, bodies, range = SHIP_ABILITY.HARPOON_RANGE) {
	return pickNearestHarpoonBody(host, bodies.filter(isHarpoonableBody), range);
}
function latchStillValid(host, target, range = SHIP_ABILITY.HARPOON_RANGE) {
	if (!isHarpoonableBody(target)) return false;
	return harpoonSurfaceGap(host, target) <= range * SHIP_ABILITY.HARPOON_SLACK;
}
function abilityBodySize(body) {
	const value = body.size ?? body.r;
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function canLatchBoostedBody(host, body) {
	if (body.kind === "spider" && haulerUtilityOf(host) === "boost_coupling") return false;
	if (!body.boost) return true;
	if (haulerUtilityOf(host) !== "boost_coupling" || !isColossalAsteroid(abilityBodySize(body))) return false;
	const owners = boostOwnerIds(body.boost);
	if (host.id != null && host.id !== "" && owners.includes(host.id)) return false;
	return owners.length < asteroidCrewNeeded(abilityBodySize(body));
}
/**
* Authoritative activation. World effects (boost coupling, tow attachment)
* apply to the supplied world.
*/
function activateAbilityOnHost(host, world) {
	return activateAbility(host, world.asteroids, world);
}
/**
* Offline prediction against a client's asteroid field. It changes only the
* host: no boost ownership, ignition, or tow attachment.
*/
function predictAbilityOnHost(host, asteroids) {
	return activateAbility(host, asteroids);
}
function activateAbility(host, candidates, world) {
	if (!canActivateAbility(host)) return { activated: false };
	if (host.kitId === "hauler" && host.harpoonTargetId != null && host.harpoonTargetId !== "") {
		if (haulerUtilityOf(host) === "boost_coupling") {
			const target = world?.asteroids.find((body) => body.id === host.harpoonTargetId);
			const armed = target?.boost?.phase === "armed" ? target.boost : null;
			const ownsArmedBoost = Boolean(host.id != null && host.id !== "" && armed && boostOwnerIds(armed).includes(host.id));
			if (ownsArmedBoost && target && armed && latchStillValid(host, target, SHIP_ABILITY.HARPOON_RANGE * 3)) {
				target.boost = igniteBoost(armed, furnaceHeading(target.position, world?.furnaces));
				startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES.hauler);
			} else if (world) {
				if (ownsArmedBoost && host.id != null && host.id !== "" && armed && target) target.boost = removeBoostOwner(armed, host.id);
				clearHaulerLatch(host);
				return { activated: false };
			}
		}
		clearHaulerLatch(host);
		return {
			activated: true,
			abilityId: "harpoon"
		};
	}
	if (host.utilityFlight?.kind === "tow" && host.utilityFlight.phase === "outbound") {
		missUtilityFlight(host);
		return {
			activated: true,
			abilityId: "harpoon"
		};
	}
	if (host.utilityFlight) return { activated: false };
	const kit = getShipKit(host.kitId);
	if (kit.abilityId === "surveyScan") {
		startAbilityRecharge(host, abilityCooldownFramesFor(host));
		host.abilityActiveFrames = scoutUtilityOf(host) === "mineral_scan" ? SHIP_ABILITY.SCAN_FRAMES : 0;
		return {
			activated: true,
			abilityId: kit.abilityId
		};
	}
	if (kit.abilityId === "harpoon") {
		if (host.kitId !== "hauler") return { activated: false };
		if (isTowCableUtility(host)) {
			host.utilityFlight = launchUtilityFlight(host, "tow", hostHullRadius(host), loadoutTowReach(host));
			startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES.hauler);
			return {
				activated: true,
				abilityId: "harpoon"
			};
		}
		const latchRange = loadoutTowReach(host);
		const target = findHarpoonTarget(host, candidates.filter((body) => canLatchBoostedBody(host, body)), latchRange);
		if (!target) return { activated: false };
		if (world && haulerUtilityOf(host) === "boost_coupling") {
			if (host.id == null || host.id === "") return { activated: false };
			if (target.boost?.phase === "burning") {
				target.boost = addBoostOwner(target.boost, host.id);
				startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES[kit.id]);
				return {
					activated: true,
					abilityId: "harpoon"
				};
			}
			target.boost = target.boost ? addBoostOwner(target.boost, host.id) : {
				phase: "armed",
				ownerId: host.id,
				angle: furnaceHeading(target.position, world?.furnaces)
			};
		}
		startAbilityRecharge(host, SHIP_ABILITY.COOLDOWN_FRAMES[kit.id]);
		host.harpoonTargetId = target.id;
		host.tapExtractFrames = 0;
		host.tapExtractCompleted = false;
		host.harpoonLatchPos = {
			x: target.position.x,
			y: target.position.y
		};
		return {
			activated: true,
			abilityId: "harpoon"
		};
	}
	return { activated: false };
}
/** Swept contact latches the first live hull struck, never a nearby off-axis body. */
function tickTowLine(host, bodies, canLatch = () => true, previousPositions = /* @__PURE__ */ new Map()) {
	if (host.utilityFlight?.kind !== "tow") return;
	if (!isTowCableUtility(host) || host.exploding || host.health <= 0) {
		host.utilityFlight = null;
		return;
	}
	const segment = advanceUtilityFlight(host);
	if (!segment) return;
	const hit = firstToolFlightContact(segment.start, segment.end, bodies.filter(isHarpoonableBody), (body) => {
		const previous = previousPositions.get(body.id) ?? body.position;
		return body.size !== void 0 && body.rotation !== void 0 && body.vertices !== void 0 && body.offsets !== void 0 ? movingAsteroidContact(segment.start, segment.end, {
			id: body.id,
			position: body.position,
			size: body.size,
			rotation: body.rotation,
			vertices: body.vertices,
			offsets: body.offsets,
			...body.phenomenon ? { phenomenon: body.phenomenon } : {}
		}, previous) : segmentCircleContact(relativeFlightStart(segment.start, body.position, previous), segment.end, body.position, bodyRadius(body));
	});
	if (hit && host.utilityFlight) host.utilityFlight.position = { ...hit.point };
	if (hit?.kind === "boundary") {
		missUtilityFlight(host);
		return;
	}
	if (hit) {
		if (!canLatch(hit.body) || !canLatchBoostedBody(host, hit.body)) {
			missUtilityFlight(host);
			return;
		}
		host.harpoonTargetId = hit.body.id;
		host.harpoonLatchPos = { ...hit.body.position };
		host.utilityFlight = null;
		attachTowCable(host, hit.body);
	} else if (host.utilityFlight?.phase === "outbound" && host.utilityFlight.remainingDistance <= 0) missUtilityFlight(host);
}

var CELLS_PER_SECTOR = 16;
var CELL_SIZE$2 = WORLD.sectorSize / CELLS_PER_SECTOR;
var EXPLORATION_GRID_SIZE = WORLD.radius * 2 / CELL_SIZE$2;
var EMPTY_EXPLORATION = [];
"00".repeat(CELLS_PER_SECTOR ** 2 / 8);
function explorationCellAt(position) {
	const col = Math.floor((position.x + WORLD.radius) / CELL_SIZE$2);
	const row = Math.floor((position.y + WORLD.radius) / CELL_SIZE$2);
	return col >= 0 && row >= 0 && col < EXPLORATION_GRID_SIZE && row < EXPLORATION_GRID_SIZE ? row * EXPLORATION_GRID_SIZE + col : null;
}
var SECTORS_PER_AXIS = EXPLORATION_GRID_SIZE / CELLS_PER_SECTOR;
var MAX_EXPLORATION_TILES = SECTORS_PER_AXIS ** 2;
2 ** Math.ceil(Math.log2(MAX_EXPLORATION_TILES));
var indexes = /* @__PURE__ */ new WeakMap();
function explorationIndex(tiles) {
	let index = indexes.get(tiles);
	if (!index) {
		index = /* @__PURE__ */ new Map();
		for (const tile of tiles) {
			const id = tile.id;
			const comma = id.indexOf(",");
			const col = Number(id.slice(0, comma));
			const row = Number(id.slice(comma + 1));
			if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row) || col < 0 || row < 0 || col >= SECTORS_PER_AXIS || row >= SECTORS_PER_AXIS || `${col},${row}` !== id) continue;
			index.set(row * SECTORS_PER_AXIS + col, tile.bits);
		}
		indexes.set(tiles, index);
	}
	return index;
}
function tileBytes(index, key) {
	let bytes = index.get(key);
	if (bytes === void 0) return;
	if (typeof bytes === "string") {
		const encoded = bytes;
		bytes = new Uint8Array(Math.ceil(encoded.length / 2));
		for (let byte = 0; byte < bytes.length; byte++) bytes[byte] = Number.parseInt(encoded.slice(byte * 2, byte * 2 + 2), 16);
		index.set(key, bytes);
	}
	return bytes;
}
function isCellExplored(tiles, cell) {
	const col = cell % EXPLORATION_GRID_SIZE;
	const row = Math.floor(cell / EXPLORATION_GRID_SIZE);
	const sectorCol = Math.floor(col / CELLS_PER_SECTOR);
	const sectorRow = Math.floor(row / CELLS_PER_SECTOR);
	if (sectorCol < 0 || sectorRow < 0 || sectorCol >= SECTORS_PER_AXIS || sectorRow >= SECTORS_PER_AXIS) return false;
	const bytes = tileBytes(explorationIndex(tiles), sectorRow * SECTORS_PER_AXIS + sectorCol);
	const offset = row % CELLS_PER_SECTOR * CELLS_PER_SECTOR + col % CELLS_PER_SECTOR;
	return ((bytes?.[Math.floor(offset / 8)] ?? 0) & 1 << offset % 8) !== 0;
}
TOWN_HEARTH.radius;
/**
* The one "near a dark furnace" test: the ship's center is on an unlit lot or
* within FURNACE_ACTION_MARGIN of its rim. Scout Build, the Hauler hint, and
* the server build check agree.
*/
function withinDarkFurnaceReach(position, isLit) {
	const lot = civicLotAt(position);
	return Boolean(lot && !isLit(lot.id));
}
var CELL_SIZE$1 = 1e3;
function hearthTree(sites, depth = 0) {
	if (sites.length === 0) return null;
	const axis = depth % 2 === 0 ? "x" : "y";
	sites.sort((a, b) => a.position[axis] - b.position[axis] || a.id.localeCompare(b.id));
	const middle = Math.floor(sites.length / 2), hearth = sites[middle];
	if (!hearth) return null;
	return {
		hearth,
		axis,
		left: hearthTree(sites.slice(0, middle), depth + 1),
		right: hearthTree(sites.slice(middle + 1), depth + 1)
	};
}
/** Lit hearths only. Dark furnace lots stay out of intake, guidance, and spider safety. */
var FurnaceField = class {
	modules = [];
	frontier = [];
	frontierIds = /* @__PURE__ */ new Set();
	tree = null;
	lit = /* @__PURE__ */ new Set();
	labels = /* @__PURE__ */ new Map();
	cells = /* @__PURE__ */ new Map();
	constructor() {
		this.reindex();
	}
	replaceFrontier(ids) {
		const next = ids.flatMap((id) => {
			const site = frontierSite(id);
			return site ? [site] : [];
		});
		if (next.length === this.frontier.length && next.every((site, i) => site.id === this.frontier[i]?.id)) return;
		this.frontier = next;
		this.frontierIds.clear();
		for (const site of next) this.frontierIds.add(site.id);
		this.reindex();
	}
	frontierHearths() {
		return this.frontier;
	}
	litModules() {
		return this.modules;
	}
	/** Name shown for a lit module, or the plan name while the lot is still dark. */
	displayName(id) {
		return this.labels.get(id) ?? frontierSite(id)?.name ?? civicLot(id)?.name ?? (id === TOWN_HEARTH.id ? TOWN_HEARTH.name : "");
	}
	isLit(id) {
		return id === TOWN_HEARTH.id || this.lit.has(id) || this.frontierIds.has(id);
	}
	replaceLit(modules) {
		if (modules.length === this.modules.length && modules.every((module, index) => module.id === this.modules[index]?.id && module.builderName === this.modules[index]?.builderName && module.builderId === this.modules[index]?.builderId)) return;
		this.modules = modules.map((module) => ({
			id: module.id,
			builderName: module.builderName,
			...module.builderId ? { builderId: module.builderId } : {}
		}));
		this.lit.clear();
		for (const module of this.modules) this.lit.add(module.id);
		this.reindex();
	}
	light(id, builderName = "", builderId = "") {
		if (this.lit.has(id) || !civicLot(id)) return;
		this.modules = [...this.modules, builderId ? {
			id,
			builderName,
			builderId
		} : {
			id,
			builderName
		}];
		this.lit.add(id);
		this.reindex();
	}
	reindex() {
		this.cells.clear();
		this.labels.clear();
		for (const site of this.frontier) this.index(site);
		for (const site of FURNACES) this.index(site);
		for (const module of this.modules) {
			const lot = civicLot(module.id);
			if (!lot) continue;
			const name = civicModuleName(module.builderName, lot.name);
			this.labels.set(lot.id, name);
			this.index({
				id: lot.id,
				name,
				position: lot.position,
				radius: lot.radius
			});
		}
		this.tree = hearthTree([...this.cells.values()].flat());
	}
	index(site) {
		const key = `${Math.floor(site.position.x / CELL_SIZE$1)},${Math.floor(site.position.y / CELL_SIZE$1)}`;
		const cell = this.cells.get(key) ?? [];
		cell.push(site);
		this.cells.set(key, cell);
	}
	nearby(position, radius) {
		const found = [];
		for (let x = Math.floor((position.x - radius) / CELL_SIZE$1); x <= Math.floor((position.x + radius) / CELL_SIZE$1); x++) for (let y = Math.floor((position.y - radius) / CELL_SIZE$1); y <= Math.floor((position.y + radius) / CELL_SIZE$1); y++) for (const site of this.cells.get(`${x},${y}`) ?? []) if (Math.hypot(position.x - site.position.x, position.y - site.position.y) <= radius) found.push(site);
		return found;
	}
	/** Hull contact can reach the intake rim; point deliveries use the grate itself. */
	intakeAt(position, hullRadius = 0) {
		return this.nearby(position, TOWN_HEARTH.radius + hullRadius).find((site) => Math.hypot(position.x - site.position.x, position.y - site.position.y) <= site.radius + hullRadius);
	}
	nearest(position) {
		let nearest = TOWN_HEARTH;
		let distance = Math.hypot(position.x - nearest.position.x, position.y - nearest.position.y);
		const visit = (branch) => {
			if (!branch) return;
			const site = branch.hearth;
			const candidate = Math.hypot(position.x - site.position.x, position.y - site.position.y);
			if (candidate < distance || candidate === distance && site.id.localeCompare(nearest.id) < 0) {
				nearest = site;
				distance = candidate;
			}
			const delta = position[branch.axis] - site.position[branch.axis];
			visit(delta < 0 ? branch.left : branch.right);
			if (Math.abs(delta) <= distance) visit(delta < 0 ? branch.right : branch.left);
		};
		visit(this.tree);
		return nearest;
	}
};

var worldFurnaces = new FurnaceField();
var settlement = emptySettlement();
function getSettlement() {
	return settlement;
}
var exploration = EMPTY_EXPLORATION;
function setWorldMapAssets(value) {
	value.filter((asset) => asset.kind === "ship-remains" || asset.kind === "nest-remains");
}
function getWorldExploration() {
	return exploration;
}

var field = [];
var holdEmptyField = false;
var fieldSource = null;
function syncHarpoonFieldFromPlay() {
	if (fieldSource) publishHarpoonField(fieldSource());
	return getHarpoonField();
}
function publishHarpoonField(asteroids) {
	if (asteroids.length === 0 && holdEmptyField) return;
	if (asteroids.length > 0) holdEmptyField = false;
	field = asteroids;
}
function getHarpoonField() {
	return [...field, ...[].filter((h) => h.clearedAt === null).map((h) => ({
		id: h.id,
		kind: "spider",
		position: h.position,
		velocity: {
			x: 0,
			y: 0
		},
		size: QUEEN_COMBAT.radius,
		health: h.queenHealth
	}))];
}
function findHarpoonFieldBody(id) {
	return getHarpoonField().find((body) => body.id === id);
}
function rememberLatchPos(host, snapshot) {
	if (snapshot?.harpoonLatchPos) {
		host.harpoonLatchPos = {
			x: snapshot.harpoonLatchPos.x,
			y: snapshot.harpoonLatchPos.y
		};
		return;
	}
	const body = findHarpoonFieldBody(host.harpoonTargetId);
	if (body) host.harpoonLatchPos = {
		x: body.position.x,
		y: body.position.y
	};
}
/**
* Put a ship's outgoing line, or probe, and its latch where the server has them. Explicit null
* detaches the tow on every client; the row's cable follows it.
*/
function applySharedToolLine(host, snapshot) {
	if (snapshot.utilityFlight !== void 0) host.utilityFlight = snapshot.utilityFlight ? structuredClone(snapshot.utilityFlight) : null;
	if (host.kitId !== "hauler") {
		clearHaulerLatch(host);
		return;
	}
	if (snapshot.towCable !== void 0) host.towCable = snapshot.towCable === null ? null : { ...snapshot.towCable };
	if (snapshot.harpoonTargetId === void 0) return;
	host.harpoonTargetId = snapshot.harpoonTargetId;
	if (host.harpoonTargetId === null) {
		delete host.harpoonLatchPos;
		host.towCable = null;
	} else rememberLatchPos(host, snapshot);
}

/** Follow existing pipe runs only, turning at the shared ancestor grate. */
function planFurnaceRoute(sourceId, destinationId) {
	const source = pipeToTownSquare(sourceId);
	const destination = pipeToTownSquare(destinationId);
	if (!source.length || !destination.length || sourceId === destinationId) return [];
	let from = source.length - 1;
	let to = destination.length - 1;
	while (from > 0 && to > 0 && source[from - 1]?.x === destination[to - 1]?.x && source[from - 1]?.y === destination[to - 1]?.y) {
		from--;
		to--;
	}
	return [...source.slice(0, from + 1), ...destination.slice(0, to).reverse()].map((point) => ({ ...point }));
}
var routes = /* @__PURE__ */ new Map();
function furnaceTravelPose(transit, now) {
	const key = `${transit.sourceId}>${transit.destinationId}`;
	let route = routes.get(key);
	if (!route) {
		const points = planFurnaceRoute(transit.sourceId, transit.destinationId);
		const lengths = points.slice(1).map((point, index) => {
			const previous = points[index];
			return previous ? Math.hypot(point.x - previous.x, point.y - previous.y) : 0;
		});
		route = {
			points,
			lengths,
			total: lengths.reduce((sum, length) => sum + length, 0)
		};
		if (points.length < 2) throw new Error("Invalid furnace travel route");
		routes.set(key, route);
	}
	const progress = Math.max(0, Math.min(1, (now - transit.startedAt) / transit.durationMs));
	let remaining = route.total * progress;
	for (let index = 0; index < route.lengths.length; index++) {
		const length = route.lengths[index] ?? 0;
		const start = route.points[index];
		const end = route.points[index + 1];
		if (!start || !end) continue;
		if (remaining <= length || index === route.lengths.length - 1) {
			const portion = length > 0 ? Math.min(1, remaining / length) : 1;
			return {
				position: {
					x: start.x + (end.x - start.x) * portion,
					y: start.y + (end.y - start.y) * portion
				},
				angle: Math.atan2(-(end.y - start.y), end.x - start.x),
				progress
			};
		}
		remaining -= length;
	}
	throw new Error("Furnace travel route has no segments");
}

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
/** Local normal distance to the selected level; flat ground cannot supply a rail. */
function contourLockDistance(position, state) {
	const field = getTerrainField();
	const gradient = sampleGradient(field, position.x, position.y, .25);
	const magnitude = Math.hypot(gradient.x, gradient.y);
	return magnitude > CONTOUR_LOCK.minimumGradient ? Math.abs(sampleHeight(field, position.x, position.y) - state.height) / magnitude : 1e400;
}
/** Local direction field; guidance needs a finer derivative than ordinary terrain boost. */
function contourDirection(position, state, speed) {
	const field = getTerrainField();
	const gradient = sampleGradient(field, position.x, position.y, .25);
	const magnitude = Math.hypot(gradient.x, gradient.y);
	if (magnitude <= CONTOUR_LOCK.minimumGradient) return null;
	const distance = (state.height - sampleHeight(field, position.x, position.y)) / magnitude;
	if (Math.abs(distance) > CONTOUR_LOCK.hopRadius) return null;
	const normal = Math.max(-speed * .75, Math.min(speed * .75, distance * .25));
	const tangent = Math.sqrt(speed * speed - normal * normal) * state.direction;
	return {
		x: (-gradient.y * tangent + gradient.x * normal) / magnitude,
		y: (gradient.x * tangent + gradient.y * normal) / magnitude
	};
}
/**
* One tick along the rail at `speed` px, wherever the speed came from: live
* flight, a hull a tow cable holds back, and the server's route validation.
* Integrate the bend in bounded substeps; return the actual displacement as velocity.
*/
function contourRailVelocity(position, state, speed) {
	const steps = Math.min(16, Math.max(1, Math.ceil(speed)));
	const dt = 1 / steps;
	let cursor = { ...position };
	for (let step = 0; step < steps; step++) {
		const first = contourDirection(cursor, state, speed);
		if (!first) return null;
		const middle = contourDirection({
			x: cursor.x + first.x * dt / 2,
			y: cursor.y + first.y * dt / 2
		}, state, speed);
		if (!middle) return null;
		cursor = {
			x: cursor.x + middle.x * dt,
			y: cursor.y + middle.y * dt
		};
	}
	const dx = cursor.x - position.x;
	const dy = cursor.y - position.y;
	const length = Math.hypot(dx, dy);
	return length > 0 ? {
		x: dx * speed / length,
		y: dy * speed / length
	} : {
		x: 0,
		y: 0
	};
}
/** Shared curved movement for live flight, previews and authoritative route validation. */
function contourLockVelocity(position, state, cruise) {
	return contourRailVelocity(position, state, contourLockSpeed(cruise));
}
/** A settled pilot may reverse on the current rail or catch one adjacent level. */
function canHopContour(position, previous, candidate) {
	return (previous.height === candidate.height && previous.direction !== candidate.direction || Math.abs(Math.abs(previous.height - candidate.height) - TERRAIN.CONTOUR_INTERVAL) < 1e-9) && contourLockDistance(position, previous) <= CONTOUR_LOCK.railTolerance && contourLockDistance(position, candidate) <= CONTOUR_LOCK.hopRadius;
}
/** The same accelerated guidance drives both live flight and a bounded hop preview. */
function acceleratedContourVelocity(position, state, cruise, speed, acceleration) {
	const targetSpeed = contourLockSpeed(cruise);
	return contourRailVelocity(position, state, Math.min(targetSpeed, speed + acceleration * targetSpeed / cruise));
}
/** Refuse a line whose intervening bend or flat patch would drop guidance mid-glide. */
function canReachContour(position, state, cruise, speed, acceleration) {
	let cursor = { ...position };
	let currentSpeed = speed;
	for (let frame = 0; frame < Math.ceil(CONTOUR_LOCK.acquisitionMs * GAME.FPS / 1e3); frame++) {
		const velocity = acceleratedContourVelocity(cursor, state, cruise, currentSpeed, acceleration);
		if (!velocity) return false;
		cursor = {
			x: cursor.x + velocity.x,
			y: cursor.y + velocity.y
		};
		currentSpeed = Math.hypot(velocity.x, velocity.y);
		if (contourLockDistance(cursor, state) <= CONTOUR_LOCK.railTolerance) return true;
	}
	return false;
}

var NAVIGATION_SALVAGE = {
	frames: GAME.FPS * 20,
	captureRadius: 60,
	iceRepair: 12,
	metalCargo: 4
};
function navigationCaptureRadius(frames) {
	return (frames ?? 0) > 0 ? NAVIGATION_SALVAGE.captureRadius : CONTOUR_LOCK.captureRadius;
}

/** Application-owned canvas backing estimate, not browser CPU/GPU memory or an OOM threshold. */
var BITMAP_BUDGET_BYTES = 67108864;
var allocations = /* @__PURE__ */ new WeakMap();
var owners = /* @__PURE__ */ new Map();
var liveBytes = 0;
var highWaterBytes = 0;
var deniedAllocations = 0;
var presentationBytes = 0;
function account(canvas, next) {
	const old = allocations.get(canvas);
	if (old) {
		liveBytes -= old.bytes;
		owners.set(old.owner, (owners.get(old.owner) ?? 0) - old.bytes);
		if (old.policy === "presentation") presentationBytes -= old.bytes;
	}
	allocations.set(canvas, next);
	liveBytes += next.bytes;
	owners.set(next.owner, (owners.get(next.owner) ?? 0) + next.bytes);
	if (next.policy === "presentation") presentationBytes += next.bytes;
	highWaterBytes = Math.max(highWaterBytes, liveBytes);
}
/** Resize credit replaces this canvas's old allocation. Presentation is mandatory and may exceed budget. */
function resizeBitmap(canvas, width, height, owner, policy = "presentation", reset = false) {
	if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 0 || height < 0 || !Number.isSafeInteger(width * height * 4)) throw new Error("Invalid canvas bitmap dimensions");
	const bytes = width * height * 4;
	const prior = allocations.get(canvas);
	if (!reset && canvas.width === width && canvas.height === height && prior?.bytes === bytes && prior.owner === owner && prior.policy === policy) return true;
	if (policy === "cache" && liveBytes - (allocations.get(canvas)?.bytes ?? 0) + bytes > BITMAP_BUDGET_BYTES) {
		deniedAllocations++;
		releaseBitmap(canvas);
		return false;
	}
	try {
		if (canvas.width !== width && canvas.height !== height) {
			canvas.width = 0;
			canvas.height = height;
			canvas.width = width;
		} else {
			if (reset || canvas.width !== width) canvas.width = width;
			if (reset || canvas.height !== height) canvas.height = height;
		}
		account(canvas, {
			owner,
			bytes: canvas.width * canvas.height * 4,
			policy
		});
		return true;
	} catch (error) {
		releaseBitmap(canvas);
		throw error;
	}
}
/** Owners call this before relinquishing a handle; the ledger never retains a DOM node. */
function releaseBitmap(canvas) {
	canvas.width = 0;
	canvas.height = 0;
	const old = allocations.get(canvas);
	if (!old) return;
	liveBytes -= old.bytes;
	owners.set(old.owner, (owners.get(old.owner) ?? 0) - old.bytes);
	if (old.policy === "presentation") presentationBytes -= old.bytes;
	allocations.delete(canvas);
}
function readBitmapBudget() {
	return {
		estimate: "owned-canvas-width-height-rgba8",
		budgetBytes: BITMAP_BUDGET_BYTES,
		policy: "deny-optional-caches-admit-presentation",
		liveBytes,
		livePixels: liveBytes / 4,
		presentationBytes,
		cacheBytes: liveBytes - presentationBytes,
		highWaterBytes,
		highWaterPixels: highWaterBytes / 4,
		overBudgetBytes: Math.max(0, liveBytes - BITMAP_BUDGET_BYTES),
		deniedAllocations,
		owners: Object.fromEntries([...owners].filter(([, bytes]) => bytes > 0))
	};
}

function readReleaseId(value) {
	if (value === "dev") return "dev";
	if (typeof value === "string" && GIT_SHA.test(value)) return value.toLowerCase();
}
var GIT_SHA;
var init_releaseId = __esmMin((() => {
	GIT_SHA = /^[a-f0-9]{40}$/iu;
}));

/** Host/Git identity or opaque build token, or `dev` when Vite did not inject one. */
function getClientReleaseId() {
	return readReleaseId({
		"BASE_URL": "/",
		"DEV": false,
		"MODE": "production",
		"PROD": true,
		"SSR": false
	}["VITE_COMMIT_SHA"]) ?? "dev";
}
var init_buildInfo = __esmMin((() => {
	init_releaseId();
}));

function isQueryMarker(character) {
	return character === "?" || character === "#";
}
/** Whether `run` holds a `/` at or after `from` with at least one character after it. */
function slashBeforeEnd(run, from) {
	const slash = run.indexOf("/", from);
	return slash !== -1 && slash < run.length - 1;
}
/**
* The scan both exports share. `runs` finds maximal runs; a run followed by `?`
* or `#` that `ownsQuery` accepts keeps its text and loses the query, which
* `query` measures from the marker. The next run starts where the query ended:
* a quote ends a path query yet is a path character, so a run may start there.
*/
function dropQueries(text, runs, ownsQuery, query) {
	let result = "";
	let copied = 0;
	runs.lastIndex = 0;
	for (let run = runs.exec(text); run; run = runs.exec(text)) {
		const end = runs.lastIndex;
		if (!isQueryMarker(text[end]) || !ownsQuery(run[0])) continue;
		query.lastIndex = end;
		query.exec(text);
		result += text.slice(copied, end);
		copied = query.lastIndex;
		runs.lastIndex = copied;
	}
	return result + text.slice(copied);
}
/**
* Same output as replacing global, case-insensitive Unicode matches of
* `((?:https?:\/\/[^\s?#]+|\/[a-z0-9._~!$&'()*+,;=:@%/-]+))[?#][^\s]*` with `$1`.
*
* Both alternatives end where a run of characters other than whitespace, `?`
* and `#` ends, so a run followed by `?` or `#` matches when it holds an
* `http://` or `https://` with something after it, or ends in a path-character
* suffix holding a `/` that is not its last character. The query, up to
* whitespace, is dropped.
*/
function dropLinkQueries(text) {
	return dropQueries(text, LINK_WORD, linkOwnsQuery, LINK_QUERY);
}
function linkOwnsQuery(word) {
	if (LINK_WITH_HOST.test(word)) return true;
	let suffix = word.length;
	while (suffix > 0 && PATH_CHARACTER.test(word.charAt(suffix - 1))) suffix--;
	return slashBeforeEnd(word, suffix);
}
var PATH_CHARACTER, LINK_WORD, LINK_QUERY, LINK_WITH_HOST;
var init_queryRedaction = __esmMin((() => {
	PATH_CHARACTER = /^[a-z0-9._~!$&'()*+,;=:@%/-]$/iu;
	LINK_WORD = /[^\s?#]+/gu;
	LINK_QUERY = /\S*/uy;
	LINK_WITH_HOST = /https?:\/\/[^\s?#]/iu;
}));

function cleanText(value, max = MAX_TEXT) {
	if (typeof value !== "string") return;
	const redacted = dropLinkQueries(value).replace(/\b(Bearer)\s+\S+/giu, "$1 [redacted]").replace(/\b(authorization|cookie|password|resumeToken|secret|token)\s*[:=]\s*[^\s,;&]+/giu, "$1=[redacted]");
	return Array.from(redacted, (character) => {
		const code = character.codePointAt(0) ?? 0;
		return code <= 31 || code >= 127 && code <= 159 || code === 8232 || code === 8233 ? " " : character;
	}).join("").slice(0, max);
}
function isSensitiveKey(value) {
	const normalized = value.replace(NORMALIZED_KEY_PATTERN, "").toLowerCase();
	return SECRET_KEYS.has(normalized) || SENSITIVE_KEY_SUFFIX_PATTERN.test(normalized) || SENSITIVE_KEY_EXACT_PATTERN.test(normalized);
}
function isPrivateContentKey(value) {
	const normalized = value.replace(/[^a-z0-9]/giu, "").toLowerCase();
	return PRIVATE_CONTENT_KEYS.has(normalized) || normalized.startsWith("raw") || normalized.endsWith("packet") || normalized.endsWith("payload");
}
function safeValue(value, depth, seen) {
	if (value === null || typeof value === "boolean") return value;
	if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
	if (typeof value === "string") return cleanText(value, MAX_CONTEXT_TEXT) ?? "";
	if (typeof value === "bigint" || typeof value === "symbol" || typeof value === "function") return String(value).slice(0, MAX_CONTEXT_TEXT);
	if (typeof value !== "object") return String(value).slice(0, MAX_CONTEXT_TEXT);
	if (seen.has(value)) return "[circular]";
	if (value instanceof Error) {
		seen.add(value);
		const code = "code" in value ? value.code : void 0;
		const result = {
			errorName: cleanText(value.name, 128) ?? "Error",
			message: cleanText(value.message) ?? "",
			...typeof code === "string" ? { code: cleanText(code, 128) } : {},
			...value.stack ? { stack: cleanText(value.stack) } : {}
		};
		if (value.cause !== void 0) result["cause"] = depth + 1 >= MAX_DEPTH ? "[depth-limit]" : safeValue(value.cause, depth + 1, seen);
		if (value instanceof AggregateError) result["errors"] = depth + 1 >= MAX_DEPTH ? "[depth-limit]" : safeValue(value.errors, depth + 1, seen);
		seen.delete(value);
		return result;
	}
	if (depth >= MAX_DEPTH) return "[depth-limit]";
	seen.add(value);
	if (Array.isArray(value)) {
		const result = value.slice(0, MAX_ARRAY_ITEMS).map((item) => safeValue(item, depth + 1, seen));
		seen.delete(value);
		return result;
	}
	const result = {};
	for (const [rawKey, child] of Object.entries(value).slice(0, MAX_CONTEXT_KEYS)) {
		const key = cleanText(rawKey, 128);
		if (key == null || key === "") continue;
		result[key] = isSensitiveKey(key) || isPrivateContentKey(key) ? "[redacted]" : safeValue(child, depth + 1, seen);
	}
	seen.delete(value);
	return result;
}
function detachLogContext(value) {
	if (value === void 0) return;
	const detached = safeValue(value, 0, /* @__PURE__ */ new WeakSet());
	return Array.isArray(detached) ? { values: detached } : typeof detached === "object" && detached != null ? detached : { value: detached };
}
function cleanId(value) {
	const cleaned = cleanText(value, 128);
	return cleaned != null && cleaned !== "" ? cleaned : void 0;
}
function createLogRecord(input) {
	const context = detachLogContext(input.context);
	const sessionId = cleanId(input.sessionId);
	const playerId = cleanId(input.playerId);
	const connectionId = cleanId(input.connectionId);
	const receiverReleaseId = cleanId(input.receiverReleaseId);
	return {
		version: LOG_ENVELOPE_VERSION,
		timestamp: cleanText(input.timestamp, 64) ?? UNIX_EPOCH,
		source: input.source,
		level: input.level,
		releaseId: cleanId(input.releaseId) ?? "unknown",
		message: cleanText(input.message) ?? "",
		...input.category != null && input.category !== "" ? { category: cleanText(input.category, 64) ?? "" } : {},
		...context && Object.keys(context).length > 0 ? { context } : {},
		...sessionId != null && sessionId !== "" ? { sessionId } : {},
		...playerId != null && playerId !== "" ? { playerId } : {},
		...connectionId != null && connectionId !== "" ? { connectionId } : {},
		...input.receivedAt != null && input.receivedAt !== "" ? { receivedAt: cleanText(input.receivedAt, 64) ?? "" } : {},
		...receiverReleaseId != null && receiverReleaseId !== "" ? { receiverReleaseId } : {}
	};
}
function parseLogRecord(line) {
	let value;
	try {
		value = JSON.parse(line);
	} catch {
		return;
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return;
	const record = value;
	const receivedAt = typeof record["receivedAt"] === "string" && Number.isFinite(Date.parse(record["receivedAt"])) ? record["receivedAt"] : void 0;
	if (record["version"] !== LOG_ENVELOPE_VERSION || !["client", "server"].includes(String(record["source"])) || ![
		"debug",
		"info",
		"warn",
		"error"
	].includes(String(record["level"])) || typeof record["timestamp"] !== "string" || !Number.isFinite(Date.parse(record["timestamp"])) || typeof record["message"] !== "string") return;
	return createLogRecord({
		timestamp: record["timestamp"],
		source: record["source"],
		level: record["level"],
		releaseId: typeof record["releaseId"] === "string" ? record["releaseId"] : "unknown",
		message: record["message"],
		...typeof record["category"] === "string" ? { category: record["category"] } : {},
		..."context" in record ? { context: record["context"] } : {},
		...typeof record["sessionId"] === "string" ? { sessionId: record["sessionId"] } : {},
		...typeof record["playerId"] === "string" ? { playerId: record["playerId"] } : {},
		...typeof record["connectionId"] === "string" ? { connectionId: record["connectionId"] } : {},
		...receivedAt != null && receivedAt !== "" ? { receivedAt } : {},
		...typeof record["receiverReleaseId"] === "string" ? { receiverReleaseId: record["receiverReleaseId"] } : {}
	});
}
function truncateUtf8(value, maxBytes) {
	const encoder = new TextEncoder();
	let result = "";
	let bytes = 0;
	for (const character of value) {
		const characterBytes = encoder.encode(character).byteLength;
		if (bytes + characterBytes > maxBytes) break;
		result += character;
		bytes += characterBytes;
	}
	return result;
}
function stringifyLogRecord(envelope) {
	const rendered = JSON.stringify(envelope);
	if (new TextEncoder().encode(rendered).byteLength <= 8192) return rendered;
	return JSON.stringify({
		...envelope,
		message: truncateUtf8(envelope.message, 1024),
		context: { truncated: true }
	});
}
/**
* Builds a loss report's context from the forwarder's running totals and the
* losses no earlier report carried. `handedToSocket` counts handoffs, never
* deliveries.
*/
function clientLogLossReportContext(totals, sinceLastReport) {
	return {
		lostLocallyRecords: totals.lostLocally,
		lostLocallySinceLastReport: sinceLastReport.lostLocally,
		unsentAtCloseRecords: totals.unsentAtClose,
		unsentAtCloseSinceLastReport: sinceLastReport.unsentAtClose,
		handedToSocketRecords: totals.handedToSocket
	};
}
var LOG_ENVELOPE_VERSION, SECRET_KEYS, PRIVATE_CONTENT_KEYS, MAX_TEXT, MAX_CONTEXT_TEXT, MAX_CONTEXT_KEYS, MAX_ARRAY_ITEMS, MAX_DEPTH, NORMALIZED_KEY_PATTERN, SENSITIVE_KEY_SUFFIX_PATTERN, SENSITIVE_KEY_EXACT_PATTERN, UNIX_EPOCH;
var init_logRecords = __esmMin((() => {
	init_queryRedaction();
	LOG_ENVELOPE_VERSION = 1;
	SECRET_KEYS = /* @__PURE__ */ new Set([
		"auth",
		"authentication",
		"authorization",
		"authorizationheader",
		"proxyauthorization",
		"xapikey",
		"bearer",
		"cookie",
		"setcookie"
	]);
	PRIVATE_CONTENT_KEYS = /* @__PURE__ */ new Set([
		"botname",
		"chat",
		"chattext",
		"displayname",
		"messagetext",
		"name",
		"packet",
		"playername"
	]);
	MAX_TEXT = 2048;
	MAX_CONTEXT_TEXT = 512;
	MAX_CONTEXT_KEYS = 24;
	MAX_ARRAY_ITEMS = 20;
	MAX_DEPTH = 4;
	NORMALIZED_KEY_PATTERN = /[^a-z0-9]/giu;
	SENSITIVE_KEY_SUFFIX_PATTERN = /(?:credential|credentials|password|secret|token)$/u;
	SENSITIVE_KEY_EXACT_PATTERN = /^(?:apikey|privatekey)$/u;
	UNIX_EPOCH = "1970-01-01T00:00:00.000Z";
}));

function getClientLogContext() {
	return {
		sessionId,
		...identity
	};
}
var sessionId, identity;
var init_clientLogContext = __esmMin((() => {
	sessionId = crypto.randomUUID();
	identity = {};
}));

init_buildInfo();
init_logRecords();
init_clientLogContext();
var PRODUCTION_STATE_INFO = /* @__PURE__ */ new Set(["player_died", "player_respawned"]);
/**
* Production forwards warnings, errors, and rare death or respawn transitions.
* Reconnect and snapshot info stay in the browser. Development also forwards
* other STATE info. Debug and forwarder self-logs never open a socket.
*/
function shouldForwardClientLog(level, category, production, message = "") {
	if (category === "LOG_FORWARD") return false;
	if (level === "warn" || level === "error") return true;
	if (level !== "info" || category !== "STATE") return false;
	if (!production) return true;
	return PRODUCTION_STATE_INFO.has(message);
}

var LogLevel = /* @__PURE__ */ function(LogLevel) {
	LogLevel[LogLevel["ERROR"] = 0] = "ERROR";
	LogLevel[LogLevel["WARN"] = 1] = "WARN";
	LogLevel[LogLevel["INFO"] = 2] = "INFO";
	LogLevel[LogLevel["DEBUG"] = 3] = "DEBUG";
	return LogLevel;
}({});
/**
* Standard severity filter: emit when the message is at or above the
* threshold (ERROR is most severe). The previous `level < threshold`
* comparison inverted this, so `debug()` always printed and `error()`
* remains separate from transport forwarding policy.
*/
function shouldEmitLog(messageLevel, threshold) {
	return messageLevel <= threshold;
}
// \0vite/preload-helper.js
var scriptRel = "modulepreload";
var assetsURL = function(dep) {
	return "/" + dep;
};
var seen = {};
var failedCssLinks = {};
var isCssPreloadUrl = function isCssPreloadUrl(url) {
	return url.pathname.endsWith(".css");
};
var preloadOnce = function preloadOnce(seen, href, preload) {
	if (href in seen) return seen[href];
	const promise = preload();
	if (!promise) {
		seen[href] = void 0;
		return;
	}
	const preloadPromise = promise.then(() => {
		seen[href] = void 0;
	}, (err) => {
		delete seen[href];
		throw err;
	});
	seen[href] = preloadPromise;
	return preloadPromise;
};
var __vitePreload = function preload(baseModule, deps, importerUrl) {
	let promise = Promise.resolve();
	if (deps && deps.length > 0) {
		let preloadedHrefs;
		const cspNonceMeta = document.querySelector("meta[property=csp-nonce]");
		const cspNonce = cspNonceMeta?.nonce || cspNonceMeta?.getAttribute("nonce");
		function allSettled(promises) {
			return Promise.all(promises.map((p) => Promise.resolve(p).then((value) => ({
				status: "fulfilled",
				value
			}), (reason) => ({
				status: "rejected",
				reason
			}))));
		}
		function importMetaResolve(specifier) {
			if (import.meta.resolve) return new URL(import.meta.resolve(specifier));
			return new URL(
				specifier,
				/** #__KEEP__ */
				import.meta.url
			);
		}
		promise = allSettled(deps.map((depString) => {
			depString = assetsURL(depString, importerUrl);
			const dep = importMetaResolve(depString);
			const isCss = isCssPreloadUrl(dep);
			return preloadOnce(seen, dep.href, () => {
				if (preloadedHrefs === void 0) {
					preloadedHrefs = {
						all: /* @__PURE__ */ new Set(),
						styles: /* @__PURE__ */ new Set()
					};
					const links = document.getElementsByTagName("link");
					for (let i = links.length - 1; i >= 0; i--) {
						const link = links[i];
						preloadedHrefs.all.add(link.href);
						if (link.rel === "stylesheet") preloadedHrefs.styles.add(link.href);
					}
				}
				const preloadedHrefSet = isCss ? preloadedHrefs.styles : preloadedHrefs.all;
				const failedCssLink = isCss ? failedCssLinks[dep.href] : void 0;
				if (!failedCssLink && preloadedHrefSet.has(dep.href)) return;
				const link = document.createElement("link");
				link.rel = isCss ? "stylesheet" : scriptRel;
				if (!isCss) link.as = "script";
				link.crossOrigin = "";
				link.href = dep.href;
				if (cspNonce) link.setAttribute("nonce", cspNonce);
				if (failedCssLink) delete failedCssLinks[dep.href];
				if (failedCssLink?.isConnected) failedCssLink.replaceWith(link);
				else document.head.appendChild(link);
				if (isCss) return new Promise((res, rej) => {
					const handleSettle = (e) => {
						link.removeEventListener("load", handleSettle);
						link.removeEventListener("error", handleSettle);
						if (e.type === "error") {
							failedCssLinks[dep.href] = link;
							rej(/* @__PURE__ */ new Error(`Unable to preload CSS for ${dep}`));
						} else res(e);
					};
					link.addEventListener("load", handleSettle);
					link.addEventListener("error", handleSettle);
				});
			});
		}).filter((p) => p !== void 0));
	}
	function handlePreloadError(err) {
		const e = new Event("vite:preloadError", { cancelable: true });
		e.payload = err;
		window.dispatchEvent(e);
		if (!e.defaultPrevented) throw err;
	}
	return promise.then((res) => {
		for (const item of res || []) {
			if (item.status !== "rejected") continue;
			handlePreloadError(item.reason);
		}
		return baseModule().catch(handlePreloadError);
	});
};

/**
* Derive the client-log WebSocket from the gameplay URL so production
* talks to Railway `/logs` instead of `www.georoids.com:3001/logs`.
*/
function logsWebSocketUrlFromGameplay(gameplayUrl, pageHost, isSecure) {
	if (typeof gameplayUrl === "string" && gameplayUrl.length > 0) {
		if (WS_PATH_SUFFIX_PATTERN.test(gameplayUrl)) return gameplayUrl.replace(WS_PATH_SUFFIX_PATTERN, "/logs");
		return `${gameplayUrl.replace(TRAILING_SLASH_PATTERN, "")}/logs`;
	}
	return `${isSecure ? "wss" : "ws"}://${pageHost}/logs`;
}
var WS_PATH_SUFFIX_PATTERN, TRAILING_SLASH_PATTERN;
var init_logsWebSocketUrl = __esmMin((() => {
	WS_PATH_SUFFIX_PATTERN = /\/ws\/?$/u;
	TRAILING_SLASH_PATTERN = /\/$/u;
}));

var logForwarder_exports = /* @__PURE__ */ __exportAll({
	MIN_SOCKET_GAP_MS: () => MIN_SOCKET_GAP_MS,
	forwardLogToServer: () => forwardLogToServer,
	startClientLogForwarder: () => startClientLogForwarder,
	stopClientLogForwarder: () => stopClientLogForwarder
});
function byteLength(value) {
	return new TextEncoder().encode(value).byteLength;
}
function normalizeLine(line) {
	let normalized = line;
	if (byteLength(normalized) > 8192) {
		const parsed = parseLogRecord(line);
		normalized = stringifyLogRecord(createLogRecord({
			timestamp: parsed?.timestamp ?? (/* @__PURE__ */ new Date()).toISOString(),
			source: "client",
			level: parsed?.level ?? "warn",
			releaseId: parsed?.releaseId ?? getClientReleaseId(),
			category: parsed?.category ?? "LOG_FORWARD",
			message: parsed?.message ?? "Oversized client log record",
			context: { truncated: true },
			...getClientLogContext()
		}));
	}
	return {
		line: normalized,
		bytes: byteLength(normalized)
	};
}
function enqueue(item) {
	if (item.bytes > MAX_QUEUE_BYTES) {
		lostLocallyCount++;
		return;
	}
	while (queuedBytes + item.bytes > MAX_QUEUE_BYTES && messageQueue.length > 0) {
		const dropped = messageQueue.shift();
		queuedBytes -= dropped?.bytes ?? 0;
		lostLocallyCount++;
	}
	messageQueue.push(item);
	queuedBytes += item.bytes;
	if (lostLocallyCount % 100 === 1) reportTransportFailure("Client log queue lost records before handing them to a socket", {
		lostLocallyCount,
		queuedBytes
	});
}
function reportTransportFailure(message, context) {
	if (transportFailureReported) return;
	transportFailureReported = true;
	try {
		console.error(`[LOG_FORWARD] ${message}`, context ?? {});
	} catch {}
}
function clearHandshakeTimer() {
	if (handshakeTimer !== null) {
		clearTimeout(handshakeTimer);
		handshakeTimer = null;
	}
}
function getLogsWebSocketUrl() {
	return logsWebSocketUrlFromGameplay(void 0, location.host || location.hostname || "localhost:3001", location.protocol === "https:");
}
function unreportedLosses() {
	return {
		lostLocally: lostLocallyCount - reportedLostLocallyCount,
		unsentAtClose: unsentAtCloseCount - reportedUnsentAtCloseCount
	};
}
function pendingDelivery() {
	const losses = unreportedLosses();
	return messageQueue.length > 0 || losses.lostLocally !== 0 || losses.unsentAtClose !== 0;
}
/**
* Remembers a frame handed to `socket`. Older frames are dropped from the
* record once the newer ones alone cover `bufferedAmount`: those older bytes
* have left the browser's send buffer.
*/
function recordHandoff(socket, handoff) {
	let handoffs = handoffsBySocket.get(socket);
	if (!handoffs) {
		handoffs = {
			entries: [],
			bytes: 0
		};
		handoffsBySocket.set(socket, handoffs);
	}
	handoffs.entries.push(handoff);
	handoffs.bytes += handoff.wireBytes;
	let oldest = handoffs.entries[0];
	while (oldest && handoffs.bytes - oldest.wireBytes >= socket.bufferedAmount) {
		handoffs.entries.shift();
		handoffs.bytes -= oldest.wireBytes;
		oldest = handoffs.entries[0];
	}
}
/**
* Counts the handed records a closed socket never transmitted: the newest
* frames that cover its final `bufferedAmount`, which per the WebSocket
* standard does not reset when the connection closes. A loss report among
* them returns its counts to the unreported total.
*/
function accountClosedSocket(socket) {
	const handoffs = handoffsBySocket.get(socket);
	handoffsBySocket.delete(socket);
	let untransmitted = socket.bufferedAmount;
	if (!handoffs || untransmitted <= 0) return;
	for (let index = handoffs.entries.length - 1; index >= 0 && untransmitted > 0; index--) {
		const handoff = handoffs.entries[index];
		if (!handoff) break;
		untransmitted -= handoff.wireBytes;
		unsentAtCloseCount++;
		reportedLostLocallyCount -= handoff.lostLocally;
		reportedUnsentAtCloseCount -= handoff.unsentAtClose;
	}
	reportTransportFailure("Log transport closed before sending handed records", { unsentAtCloseCount });
}
function transportBusy() {
	return ws?.readyState === WebSocket.OPEN || ws?.readyState === WebSocket.CONNECTING || ws?.readyState === WebSocket.CLOSING;
}
function scheduleReconnect() {
	if (!isInitialized || reconnectTimer !== null || transportBusy() || !pendingDelivery()) return;
	const elapsed = lastSocketAttemptAt === 0 ? MIN_SOCKET_GAP_MS : Date.now() - lastSocketAttemptAt;
	const delay = Math.max(0, MIN_SOCKET_GAP_MS - elapsed);
	reconnectTimer = window.setTimeout(() => {
		reconnectTimer = null;
		connectWebSocket();
	}, delay);
}
function retireSocket(socket) {
	if (ws !== socket) return;
	clearHandshakeTimer();
	ws = null;
	try {
		socket.close();
	} catch (error) {
		reportTransportFailure("Failed to close retired log transport; reconnecting", { error: error instanceof Error ? error.message : String(error) });
	}
	scheduleReconnect();
}
function wirePayload(item) {
	const record = parseLogRecord(item.line);
	const context = getClientLogContext();
	return JSON.stringify({
		type: "clientLog",
		timestamp: Date.now(),
		data: {
			sessionId: record?.sessionId ?? context.sessionId,
			level: record?.level ?? "info",
			line: item.line,
			userAgent: navigator.userAgent,
			pageUrl: `${location.origin}${location.pathname}`
		}
	});
}
/**
* Hands one record to the socket. `true` means only that `send` accepted it,
* not that the receiver did; see the delivery contract above.
*/
function handToSocket(socket, item, reported = {
	lostLocally: 0,
	unsentAtClose: 0
}) {
	if (socket.bufferedAmount > MAX_SOCKET_BUFFERED_BYTES) {
		reportTransportFailure("Log transport backpressure; retaining records for reconnect", { bufferedBytes: socket.bufferedAmount });
		retireSocket(socket);
		return false;
	}
	try {
		const payload = wirePayload(item);
		socket.send(payload);
		handedToSocketCount++;
		recordHandoff(socket, {
			wireBytes: byteLength(payload),
			...reported
		});
		transportFailureReported = false;
		return true;
	} catch (error) {
		reportTransportFailure("Failed to send client log; retaining it for reconnect", { error: error instanceof Error ? error.message : String(error) });
		retireSocket(socket);
		return false;
	}
}
function sendLossReport(socket) {
	const losses = unreportedLosses();
	if (losses.lostLocally === 0 && losses.unsentAtClose === 0) return true;
	if (!handToSocket(socket, normalizeLine(stringifyLogRecord(createLogRecord({
		timestamp: (/* @__PURE__ */ new Date()).toISOString(),
		source: "client",
		level: "error",
		releaseId: getClientReleaseId(),
		category: "STATE",
		message: "Client log records lost before reaching the server",
		context: clientLogLossReportContext({
			lostLocally: lostLocallyCount,
			unsentAtClose: unsentAtCloseCount,
			handedToSocket: handedToSocketCount
		}, losses),
		...getClientLogContext()
	}))), losses)) return false;
	reportedLostLocallyCount += losses.lostLocally;
	reportedUnsentAtCloseCount += losses.unsentAtClose;
	return true;
}
function flushQueue(socket) {
	while (messageQueue.length > 0) {
		if (ws !== socket || socket.readyState !== WebSocket.OPEN) return;
		const item = messageQueue[0];
		if (!item || !handToSocket(socket, item)) return;
		messageQueue.shift();
		queuedBytes -= item.bytes;
	}
}
/** Hands an open socket the unreported losses first, then the queued records. */
function deliverPending(socket) {
	if (sendLossReport(socket)) flushQueue(socket);
}
/**
* Reports what a socket's close just counted. A socket retired earlier can
* finish closing after its replacement opened, so the losses go on that open
* replacement; otherwise the next socket reports them.
*/
function reportAfterClose() {
	if (ws?.readyState === WebSocket.OPEN) {
		deliverPending(ws);
		return;
	}
	scheduleReconnect();
}
function connectWebSocket() {
	if (!isInitialized || transportBusy() || reconnectTimer !== null) return;
	if (lastSocketAttemptAt !== 0 && Date.now() - lastSocketAttemptAt < 5e3) {
		scheduleReconnect();
		return;
	}
	ws = null;
	try {
		lastSocketAttemptAt = Date.now();
		const socket = new WebSocket(getLogsWebSocketUrl());
		ws = socket;
		handshakeTimer = window.setTimeout(() => {
			if (ws === socket && socket.readyState === WebSocket.CONNECTING) {
				reportTransportFailure("Log transport handshake timed out; retaining queued records");
				retireSocket(socket);
			}
		}, HANDSHAKE_TIMEOUT_MS);
		socket.onopen = () => {
			if (ws === socket) {
				clearHandshakeTimer();
				transportFailureReported = false;
				deliverPending(socket);
			}
		};
		socket.onclose = (event) => {
			accountClosedSocket(socket);
			if (ws === socket) {
				clearHandshakeTimer();
				ws = null;
				reportTransportFailure("Log transport disconnected", {
					code: event.code,
					reason: event.reason
				});
			}
			reportAfterClose();
		};
		socket.onerror = () => {
			if (ws === socket) {
				reportTransportFailure("Log transport socket error; retaining queued records for reconnect");
				retireSocket(socket);
			}
		};
	} catch (error) {
		clearHandshakeTimer();
		ws = null;
		reportTransportFailure("Failed to create log transport", { error: error instanceof Error ? error.message : String(error) });
		scheduleReconnect();
	}
}
function startClientLogForwarder() {
	if (isInitialized) return;
	isInitialized = true;
	connectWebSocket();
}
function stopClientLogForwarder() {
	isInitialized = false;
	clearHandshakeTimer();
	if (reconnectTimer !== null) {
		clearTimeout(reconnectTimer);
		reconnectTimer = null;
	}
	if (ws) {
		const socket = ws;
		ws = null;
		socket.onopen = null;
		socket.onerror = null;
		socket.onclose = null;
		try {
			socket.close();
		} catch (error) {
			reportTransportFailure("Failed to close log transport during stop; discarding queued records", { error: error instanceof Error ? error.message : String(error) });
		}
	}
	messageQueue = [];
	queuedBytes = 0;
	reportedLostLocallyCount = lostLocallyCount;
	reportedUnsentAtCloseCount = unsentAtCloseCount;
	lastSocketAttemptAt = 0;
}
function forwardLogToServer(line) {
	const item = normalizeLine(line);
	if (ws?.readyState === WebSocket.OPEN && handToSocket(ws, item)) return;
	enqueue(item);
	scheduleReconnect();
}
var ws, messageQueue, queuedBytes, reconnectTimer, handshakeTimer, isInitialized, lostLocallyCount, reportedLostLocallyCount, unsentAtCloseCount, reportedUnsentAtCloseCount, handedToSocketCount, handoffsBySocket, transportFailureReported, lastSocketAttemptAt, MAX_QUEUE_BYTES, MIN_SOCKET_GAP_MS, HANDSHAKE_TIMEOUT_MS, MAX_SOCKET_BUFFERED_BYTES;
var init_logForwarder = __esmMin((() => {
	init_logsWebSocketUrl();
	ws = null;
	messageQueue = [];
	queuedBytes = 0;
	reconnectTimer = null;
	handshakeTimer = null;
	isInitialized = false;
	lostLocallyCount = 0;
	reportedLostLocallyCount = 0;
	unsentAtCloseCount = 0;
	reportedUnsentAtCloseCount = 0;
	handedToSocketCount = 0;
	handoffsBySocket = /* @__PURE__ */ new WeakMap();
	transportFailureReported = false;
	lastSocketAttemptAt = 0;
	MAX_QUEUE_BYTES = 262144;
	MIN_SOCKET_GAP_MS = 5e3;
	HANDSHAKE_TIMEOUT_MS = 1e4;
	MAX_SOCKET_BUFFERED_BYTES = 65536;
}));

init_logRecords();
init_buildInfo();
init_clientLogContext();
function describeForwardingFailure(error) {
	try {
		return error instanceof Error ? error.message : String(error);
	} catch {
		return "unknown forwarding error";
	}
}
function levelName(level) {
	return LogLevel[level].toLowerCase();
}
var logger = class Logger {
	static forwardingFailureReported = false;
	static instance;
	currentLevel;
	recentDiagnostics = [];
	forwardingLeases = /* @__PURE__ */ new Map();
	runtimeGeneration = 0;
	activeForwarder;
	static forwarderLoad = null;
	constructor() {
		this.currentLevel = LogLevel.INFO;
		this.applyConfiguredLogLevel();
	}
	static getInstance() {
		if (Logger.instance == null) Logger.instance = new Logger();
		return Logger.instance;
	}
	/** Apply the route-scoped diagnostic verbosity. */
	applyConfiguredLogLevel() {
		const configured = clientLogLevel();
		this.currentLevel = configured === "debug" ? LogLevel.DEBUG : configured === "warn" ? LogLevel.WARN : LogLevel.INFO;
	}
	debug(category, message, context) {
		this.log(LogLevel.DEBUG, category, message, context);
	}
	info(category, message, context) {
		this.log(LogLevel.INFO, category, message, context);
	}
	warn(category, message, context) {
		this.log(LogLevel.WARN, category, message, context);
	}
	error(category, message, error, context) {
		this.log(LogLevel.ERROR, category, message, context, error);
	}
	getRecentDiagnostics() {
		return [...this.recentDiagnostics];
	}
	log(level, category, message, context, error) {
		if (!shouldEmitLog(level, this.currentLevel)) return;
		const line = stringifyLogRecord(createLogRecord({
			timestamp: (/* @__PURE__ */ new Date()).toISOString(),
			source: "client",
			level: levelName(level),
			releaseId: getClientReleaseId(),
			category,
			message,
			context: error ? {
				...context,
				error
			} : context,
			...getClientLogContext()
		}));
		if (level <= LogLevel.WARN || category === "STATE") {
			this.recentDiagnostics.push(line);
			if (this.recentDiagnostics.length > 80) this.recentDiagnostics.shift();
		}
		if (LOGGING.WRITE_TO_CONSOLE) this.writeToConsole(level, line);
		if (LOGGING.FORWARD_TO_SERVER && shouldForwardClientLog(levelName(level), category, true, message)) this.forwardToServer(line);
	}
	loadForwarder() {
		Logger.forwarderLoad ??= __vitePreload(() => Promise.resolve().then(() => (init_logForwarder(), logForwarder_exports)), void 0).catch((error) => {
			Logger.forwarderLoad = null;
			throw error;
		});
		return Logger.forwarderLoad;
	}
	attachForwarding(forwarder) {
		if (this.forwardingLeases.size === 0) Logger.forwardingFailureReported = false;
		const lease = Symbol("log-forwarding");
		this.forwardingLeases.set(lease, forwarder);
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.releaseForwardingLease(lease);
		};
	}
	releaseForwardingLease(lease) {
		if (!this.forwardingLeases.delete(lease) || this.forwardingLeases.size > 0) return;
		this.runtimeGeneration++;
		const forwarder = this.activeForwarder;
		this.activeForwarder = void 0;
		Logger.forwardingFailureReported = false;
		if (forwarder) try {
			forwarder.stopClientLogForwarder?.();
		} catch (error) {
			this.reportForwardingFailure(error);
		}
	}
	resolveProvidedForwarder() {
		for (const provided of this.forwardingLeases.values()) if (provided !== void 0) return provided;
	}
	deliverToForwarder(forwarder, line) {
		try {
			this.activeForwarder = forwarder;
			forwarder.startClientLogForwarder();
			forwarder.forwardLogToServer(line);
			Logger.forwardingFailureReported = false;
		} catch (error) {
			this.reportForwardingFailure(error);
		}
	}
	reportForwardingFailure(error) {
		if (Logger.forwardingFailureReported) return;
		Logger.forwardingFailureReported = true;
		try {
			console.error(`[LOG_FORWARD] Client log forwarding unavailable: ${describeForwardingFailure(error)}`);
		} catch {}
	}
	forwardToServer(line) {
		if (this.forwardingLeases.size === 0) return;
		const provided = this.activeForwarder ?? this.resolveProvidedForwarder();
		if (provided !== void 0) {
			this.deliverToForwarder(provided, line);
			return;
		}
		const generation = this.runtimeGeneration;
		this.loadForwarder().then((forwarder) => {
			if (this.forwardingLeases.size === 0 || generation !== this.runtimeGeneration) return;
			this.deliverToForwarder(forwarder, line);
		}).catch((error) => {
			if (this.forwardingLeases.size === 0 || generation !== this.runtimeGeneration) return;
			this.reportForwardingFailure(error);
		});
	}
	writeToConsole(level, line) {
		try {
			switch (level) {
				case LogLevel.ERROR:
					console.error(line);
					break;
				case LogLevel.WARN:
					console.warn(line);
					break;
				case LogLevel.INFO:
					console.info(line);
					break;
				case LogLevel.DEBUG:
					console.debug(line);
					break;
				default: throw new Error(`Unexpected log level: ${level}`);
			}
		} catch (error) {
			if (error instanceof Error && error.message.startsWith("Unexpected log level:")) throw error;
		}
	}
}.getInstance();

init_buildInfo();
var SAMPLE_LIMIT = 4096;
var SLOW_FRAME_LIMIT = 16;
var encoder = new TextEncoder();
var PRESENTATION_STATE_LIMIT = 16;
var STAGE_INTERVAL = {
	flight: "flightFrameIntervalMs",
	enter: "scanEnterFrameIntervalMs",
	wide: "scanWideFrameIntervalMs",
	return: "scanReturnFrameIntervalMs"
};
var SCAN_ALIASES = {
	updateMs: "scanUpdateMs",
	renderMs: "scanRenderMs",
	frameCpuMs: "scanFrameCpuMs",
	parseMs: "scanParseMs",
	keyframeDecodeMs: "scanKeyframeDecodeMs",
	deltaDecodeMs: "scanDeltaDecodeMs",
	applyMs: "scanApplyMs"
};
/** Bounded opt-in observations; retained values are a prefix, never an implied full run. */
var ClientPerformanceMetrics = class {
	enabled;
	series = /* @__PURE__ */ new Map();
	counters = {};
	scanStage = "flight";
	visibleSpiders = 0;
	previousFrameValid = false;
	previousStage = "flight";
	previousVisibleSpiders = 0;
	previousUpdateMs = 0;
	previousRenderMs = 0;
	previousCpuMs = 0;
	observedSlowFrames = 0;
	slowFrames = [];
	lastSnapshot;
	lastKeyframeSequence = 0;
	snapshotSession = 0;
	appliedSnapshotCount = 0;
	appliedSnapshots = [];
	/** Snapshot sequence numbers belong to one transport/join session. */
	resetSnapshotWitness() {
		this.lastSnapshot = void 0;
		this.lastKeyframeSequence = 0;
		this.snapshotSession++;
	}
	snapshotApplied(snapshot) {
		this.lastSnapshot = {
			sequence: snapshot.sequence,
			kind: snapshot.kind,
			gameTime: snapshot.gameTime,
			serverTime: snapshot.serverTime
		};
		if (this.enabled) {
			this.appliedSnapshotCount++;
			if (this.appliedSnapshots.length < 4096) this.appliedSnapshots.push({
				...snapshot,
				session: this.snapshotSession,
				appliedAt: performance.now()
			});
		}
		if (snapshot.kind === "keyframe") this.lastKeyframeSequence = snapshot.sequence;
	}
	phase = "menu";
	phaseStartedAt = performance.now();
	drainOwner;
	claimDrain(owner) {
		if (this.drainOwner !== void 0 && this.drainOwner !== owner) throw new Error(`Performance drain owned by ${this.drainOwner}`);
		this.drainOwner = owner;
	}
	releaseDrain(owner) {
		if (this.drainOwner === owner) this.drainOwner = void 0;
	}
	phaseDurations = {
		menu: 0,
		play: 0,
		respawn: 0,
		hidden: 0
	};
	messageBytes = /* @__PURE__ */ new Map();
	messageCounts = /* @__PURE__ */ new Map();
	lastMessageAt;
	probeSequence = 0;
	pendingProbes = /* @__PURE__ */ new Map();
	completedProbes = /* @__PURE__ */ new Set();
	graphicsSettings = {};
	graphicsPolicyChanges = 0;
	presentation = null;
	presentationStateKey = "";
	presentationDirty = true;
	presentationStateCount = 0;
	presentationStates = [];
	setPresentation(presentation) {
		this.presentation = presentation ? { ...presentation } : null;
		this.presentationDirty = true;
		this.observePresentation();
	}
	observePresentation() {
		if (!this.presentationDirty) return;
		this.presentationDirty = false;
		const current = this.presentation ? {
			...this.presentation,
			stage: this.scanStage
		} : null;
		const key = JSON.stringify(current);
		if (key === this.presentationStateKey) return;
		this.presentationStateKey = key;
		if (this.enabled && current) {
			this.presentationStateCount++;
			if (this.presentationStates.length < PRESENTATION_STATE_LIMIT) this.presentationStates.push(current);
		}
	}
	rendererRequested = "canvas";
	rendererFrames = {
		canvas: 0,
		webgl2: 0
	};
	rendererObserver = null;
	setRendererObservation(requested, observe) {
		this.rendererRequested = requested;
		this.rendererObserver = observe;
	}
	/** After CPU timing closes, retain changed presentation stages without GPU queries. */
	recordRendererFrame(backend) {
		this.observePresentation();
		if (this.enabled) this.rendererFrames[backend]++;
	}
	setGraphicsSettings(settings) {
		const keys = Object.keys(settings);
		if (this.enabled && Object.keys(this.graphicsSettings).length > 0 && (keys.length !== Object.keys(this.graphicsSettings).length || keys.some((key) => settings[key] !== this.graphicsSettings[key]))) this.graphicsPolicyChanges++;
		this.graphicsSettings = { ...settings };
	}
	message(kind, payload, now) {
		if (!this.enabled) return;
		this.messageBytes.set(kind, (this.messageBytes.get(kind) ?? 0) + encoder.encode(payload).byteLength);
		this.messageCounts.set(kind, (this.messageCounts.get(kind) ?? 0) + 1);
		if (this.lastMessageAt !== void 0) this.record("messageGapMs", now - this.lastMessageAt);
		this.lastMessageAt = now;
	}
	probe(now) {
		for (const _id of this.pendingProbes.keys()) this.count("unansweredProbes");
		this.pendingProbes.clear();
		const id = ++this.probeSequence;
		if (this.enabled) this.pendingProbes.set(id, now);
		return id;
	}
	pong(id, now) {
		if (!this.enabled) return;
		if (id === void 0) {
			this.count("barePongs");
			return;
		}
		if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
			this.count("invalidPongs");
			return;
		}
		const started = this.pendingProbes.get(id);
		if (started === void 0) {
			this.count(this.completedProbes.has(id) ? "duplicatePongs" : "stalePongs");
			return;
		}
		this.pendingProbes.delete(id);
		this.completedProbes.add(id);
		if (this.completedProbes.size > 64) this.completedProbes.delete(this.completedProbes.values().next().value ?? id);
		this.record("rttMs", now - started);
	}
	clearProbes() {
		for (const _id of this.pendingProbes.keys()) this.count("unansweredProbes");
		this.pendingProbes.clear();
		this.lastMessageAt = void 0;
	}
	pendingInputAt;
	authoritativeStateReady = false;
	joinStartedAt;
	recoveryStartedAt;
	startedAt = this.phaseStartedAt;
	nextExportAt = this.startedAt + 15e3;
	readServerReleaseId;
	constructor(enabled) {
		this.enabled = enabled;
	}
	observeServerRelease(observe) {
		this.readServerReleaseId = observe;
	}
	setPhase(phase) {
		const now = performance.now();
		if (this.enabled) this.phaseDurations[this.phase] += now - this.phaseStartedAt;
		this.phaseStartedAt = now;
		this.phase = phase;
		if (phase !== "play" && phase !== "respawn") {
			this.pendingInputAt = void 0;
			this.resetFrameScene();
		}
	}
	/** Camera stages include the ease-back tail after the ability timer ends. */
	setScanScene(stage) {
		if (this.scanStage !== stage) {
			this.scanStage = stage;
			this.presentationDirty = true;
		}
		if (!this.enabled) return;
		this.visibleSpiders = 0;
	}
	recordVisibleSpiders(count) {
		if (this.enabled) this.visibleSpiders = count;
	}
	/** A lifecycle break has no preceding presented scene to attribute. */
	resetFrameScene() {
		this.scanStage = "flight";
		this.visibleSpiders = 0;
		this.previousFrameValid = false;
	}
	/** Called before update; this interval follows the last completed render. */
	recordFrameInterval(milliseconds, rafTime) {
		this.record("frameIntervalMs", milliseconds);
		if (!this.enabled || !Number.isFinite(milliseconds) || milliseconds < 0) return;
		this.retainSample(this.previousFrameValid ? STAGE_INTERVAL[this.previousStage] : "unclassifiedFrameIntervalMs", milliseconds);
		if (this.previousFrameValid && this.previousStage !== "flight") this.retainSample("scanFrameIntervalMs", milliseconds);
		if (milliseconds <= 25) return;
		this.observedSlowFrames++;
		const smallest = this.slowFrames.at(-1);
		if (this.slowFrames.length === SLOW_FRAME_LIMIT && smallest !== void 0 && milliseconds <= smallest.intervalMs) return;
		this.slowFrames.push({
			atMs: rafTime,
			intervalMs: milliseconds,
			previousFrame: this.previousFrameValid ? {
				stage: this.previousStage,
				visibleSpiders: this.previousVisibleSpiders,
				updateMs: this.previousUpdateMs,
				renderMs: this.previousRenderMs,
				frameCpuMs: this.previousCpuMs
			} : null
		});
		this.slowFrames.sort((left, right) => right.intervalMs - left.intervalMs || left.atMs - right.atMs);
		this.slowFrames.length = Math.min(SLOW_FRAME_LIMIT, this.slowFrames.length);
	}
	/** Timings close before retaining context or allocating a slow-frame witness. */
	recordFrameWork(updateMs, renderMs, frameCpuMs) {
		if (!this.enabled) return;
		this.record("updateMs", updateMs);
		this.record("renderMs", renderMs);
		this.record("frameCpuMs", frameCpuMs);
		this.previousFrameValid = Number.isFinite(updateMs) && Number.isFinite(renderMs) && Number.isFinite(frameCpuMs) && updateMs >= 0 && renderMs >= 0 && frameCpuMs >= 0;
		this.previousStage = this.scanStage;
		this.previousVisibleSpiders = this.visibleSpiders;
		this.previousUpdateMs = updateMs;
		this.previousRenderMs = renderMs;
		this.previousCpuMs = frameCpuMs;
	}
	record(metric, milliseconds) {
		if (!this.enabled) return;
		if (!Number.isFinite(milliseconds) || milliseconds < 0) {
			this.count("invalidSamples");
			return;
		}
		this.retainSample(metric, milliseconds);
		const scanAlias = SCAN_ALIASES[metric];
		if (this.scanStage !== "flight" && scanAlias !== void 0) this.retainSample(scanAlias, milliseconds);
	}
	retainSample(metric, milliseconds) {
		const key = `${this.phase}.${metric}`;
		let samples = this.series.get(key);
		if (!samples) {
			samples = {
				values: [],
				count: 0,
				sum: 0,
				max: 0,
				over33Ms: 0
			};
			this.series.set(key, samples);
		}
		samples.count++;
		samples.sum += milliseconds;
		samples.max = Math.max(samples.max, milliseconds);
		if (milliseconds > 1e3 / 30) samples.over33Ms++;
		if (samples.values.length < SAMPLE_LIMIT) samples.values.push(milliseconds);
	}
	count(name) {
		if (this.enabled) this.counters[name] = (this.counters[name] ?? 0) + 1;
	}
	input(now, kind = "event") {
		if (this.enabled && (this.phase === "play" || this.phase === "respawn")) {
			this.count("inputEvents");
			if (kind === "release") this.count("inputReleases");
			if (kind === "cancel") {
				this.count("inputCancellations");
				this.pendingInputAt = void 0;
				return;
			}
			this.pendingInputAt ??= now;
		}
	}
	rendered(now) {
		if (this.authoritativeStateReady) {
			if (this.joinStartedAt !== void 0) {
				this.record("joinMs", now - this.joinStartedAt);
				this.joinStartedAt = void 0;
			}
			if (this.recoveryStartedAt !== void 0) {
				this.record("recoveryMs", now - this.recoveryStartedAt);
				this.recoveryStartedAt = void 0;
			}
			this.authoritativeStateReady = false;
		}
		if (this.pendingInputAt !== void 0) {
			this.record("inputToRenderMs", now - this.pendingInputAt);
			this.pendingInputAt = void 0;
		}
	}
	join(now) {
		if (!this.enabled) return;
		this.count("joinAttempts");
		this.joinStartedAt = now;
		this.authoritativeStateReady = false;
	}
	recover(now) {
		if (!this.enabled) return;
		if (this.recoveryStartedAt !== void 0) return;
		this.count("recoveryAttempts");
		this.pendingInputAt = void 0;
		this.recoveryStartedAt = now;
		this.authoritativeStateReady = false;
	}
	reconnect(attempt, now) {
		if (attempt === 1) this.count("disconnects");
		this.recover(now);
	}
	joinFailed() {
		if (this.joinStartedAt === void 0) return;
		this.count("joinFailures");
		this.joinStartedAt = void 0;
	}
	/**
	* A retryable resume refusal ends the join attempt as its own outcome, so
	* attempts still equal successes plus failures plus refusals.
	*/
	joinRefused() {
		if (this.joinStartedAt === void 0) return;
		this.count("joinRefusals");
		this.joinStartedAt = void 0;
	}
	recoveryFailed() {
		if (this.recoveryStartedAt === void 0) return;
		this.count("recoveryFailures");
		this.recoveryStartedAt = void 0;
	}
	/**
	* A reconnect run whose last attempt the server refused with the pilot's
	* credential kept ends the recovery as its own outcome, as `joinRefused`
	* does for a join.
	*/
	recoveryRefused() {
		if (this.recoveryStartedAt === void 0) return;
		this.count("recoveryRefusals");
		this.recoveryStartedAt = void 0;
	}
	/** Clear recovery state when a session is intentionally torn down. */
	cancelRecovery() {
		if (!this.enabled) return;
		this.recoveryStartedAt = void 0;
		this.pendingInputAt = void 0;
		this.authoritativeStateReady = false;
	}
	stateApplied() {
		if (this.enabled) this.authoritativeStateReady = true;
	}
	read(reset = false, owner) {
		if (reset && this.drainOwner !== void 0 && owner !== this.drainOwner) throw new Error(`Performance drain owned by ${this.drainOwner}`);
		const now = performance.now();
		const renderer = this.rendererObserver?.();
		const result = {
			schemaVersion: 2,
			lastSnapshot: this.lastSnapshot ? { ...this.lastSnapshot } : void 0,
			appliedSnapshots: {
				count: this.appliedSnapshotCount,
				omittedSamples: this.appliedSnapshotCount - this.appliedSnapshots.length,
				values: this.appliedSnapshots.map((snapshot) => ({ ...snapshot }))
			},
			snapshotSession: this.snapshotSession,
			lastKeyframeSequence: this.lastKeyframeSequence,
			phaseDurationsMs: {
				...this.phaseDurations,
				[this.phase]: this.phaseDurations[this.phase] + (this.enabled ? now - this.phaseStartedAt : 0)
			},
			messageBytes: Object.fromEntries(this.messageBytes),
			messageCounts: Object.fromEntries(this.messageCounts),
			graphicsSettings: { ...this.graphicsSettings },
			graphicsPolicyChanges: this.graphicsPolicyChanges,
			bitmapBudget: readBitmapBudget(),
			presentation: this.presentation ? {
				...this.presentation,
				stage: this.scanStage
			} : null,
			presentationStates: {
				observedCount: this.presentationStateCount,
				omittedStates: this.presentationStateCount - this.presentationStates.length,
				limit: PRESENTATION_STATE_LIMIT,
				values: this.presentationStates.map((state) => ({ ...state }))
			},
			renderer: {
				requested: this.rendererRequested,
				backend: renderer?.backend ?? "canvas",
				frames: { ...this.rendererFrames },
				gpuStats: renderer?.gpuStats ?? null,
				droppedRows: renderer?.droppedRows ?? null
			},
			clientReleaseId: getClientReleaseId(),
			serverReleaseId: this.readServerReleaseId?.() ?? "unknown",
			durationMs: now - this.startedAt,
			phase: this.phase,
			pendingJoin: this.joinStartedAt !== void 0,
			pendingRecovery: this.recoveryStartedAt !== void 0,
			counters: { ...this.counters },
			slowFrames: {
				observedCount: this.observedSlowFrames,
				limit: SLOW_FRAME_LIMIT,
				selection: "largest intervals over 25 ms; work belongs to preceding completed render",
				values: this.slowFrames.map((frame) => ({
					...frame,
					previousFrame: frame.previousFrame ? { ...frame.previousFrame } : null
				}))
			},
			metrics: Object.fromEntries([...this.series].map(([key, samples]) => [key, {
				...samples,
				values: [...samples.values],
				omittedSamples: samples.count - samples.values.length
			}]))
		};
		if (reset) {
			this.graphicsPolicyChanges = 0;
			this.presentationStates.length = 0;
			this.presentationStateCount = 0;
			this.presentationStateKey = "";
			this.presentationDirty = true;
			this.observePresentation();
			this.appliedSnapshots.length = 0;
			this.appliedSnapshotCount = 0;
			this.series.clear();
			this.slowFrames.length = 0;
			this.observedSlowFrames = 0;
			this.rendererFrames.canvas = 0;
			this.rendererFrames.webgl2 = 0;
			for (const phase of Object.keys(this.phaseDurations)) this.phaseDurations[phase] = 0;
			this.phaseStartedAt = now;
			this.messageBytes.clear();
			this.messageCounts.clear();
			for (const key of Object.keys(this.counters)) delete this.counters[key];
			this.startedAt = now;
		}
		return result;
	}
	exportIfDue(now) {
		if (!this.enabled || now < this.nextExportAt) return;
		this.nextExportAt = now + 15e3;
		if (new URLSearchParams(window.location.search).get("performance") === "collect") return;
		const report = this.read(true);
		logger.info("PERFORMANCE", "client_interval", {
			...report,
			metrics: Object.fromEntries(Object.entries(report.metrics).map(([name, samples]) => {
				const sorted = samples.values.toSorted((a, b) => a - b);
				return [name, {
					count: samples.count,
					max: samples.max,
					mean: samples.count ? samples.sum / samples.count : 0,
					p95OfRetainedSamples: sorted[Math.max(0, Math.ceil(sorted.length * .95) - 1)] ?? null,
					omittedSamples: samples.omittedSamples,
					over33Ms: samples.over33Ms
				}];
			}))
		});
	}
};
var clientPerformance = new ClientPerformanceMetrics(typeof window !== "undefined" && ["1", "collect"].includes(new URLSearchParams(window.location.search).get("performance") ?? ""));

var CELL_SIZE = 256;
var cache$1 = /* @__PURE__ */ new WeakMap();
function indexFor(levels) {
	const existing = cache$1.get(levels);
	if (existing) return existing;
	const indices = levels.map(buildIndex);
	cache$1.set(levels, indices);
	return indices;
}
/** Build the viewport candidate grid off the crossing frame. */
function warmContourSpatialIndex(levels) {
	indexFor(levels);
}
function buildIndex(level) {
	const index = {
		cells: /* @__PURE__ */ new Map(),
		minX: 1e400,
		maxX: -1e400,
		minY: 1e400,
		maxY: -1e400
	};
	for (const [ordinal, segment] of level.segments.entries()) {
		const { ax, ay, bx, by } = segment;
		const minX = Math.floor(Math.min(ax, bx) / CELL_SIZE);
		const maxX = Math.floor(Math.max(ax, bx) / CELL_SIZE);
		const minY = Math.floor(Math.min(ay, by) / CELL_SIZE);
		const maxY = Math.floor(Math.max(ay, by) / CELL_SIZE);
		index.minX = Math.min(index.minX, minX);
		index.maxX = Math.max(index.maxX, maxX);
		index.minY = Math.min(index.minY, minY);
		index.maxY = Math.max(index.maxY, maxY);
		for (let x = minX; x <= maxX; x++) {
			let column = index.cells.get(x);
			if (!column) {
				column = /* @__PURE__ */ new Map();
				index.cells.set(x, column);
			}
			for (let y = minY; y <= maxY; y++) {
				let cell = column.get(y);
				if (cell == null) {
					cell = [];
					column.set(y, cell);
				}
				cell.push(ordinal);
			}
		}
	}
	return index;
}
/** Each consumer retains one rectangle per level without competing with other queries. */
function createContourQuery() {
	const queries = /* @__PURE__ */ new WeakMap();
	return (levels, levelOrdinal, view) => contourCandidates(queries, levels, levelOrdinal, view);
}
/** Conservative viewport candidates in source order; Canvas clips the cached path. */
function contourCandidates(queries, levels, levelOrdinal, view) {
	const level = levels[levelOrdinal];
	if (!level) return [];
	if (![
		view.x,
		view.y,
		view.width,
		view.height,
		view.scale,
		view.pad
	].every(Number.isFinite) || view.scale <= 0) return level.segments;
	const index = indexFor(levels)[levelOrdinal];
	if (!index) return level.segments;
	const halfWidth = (view.width / 2 + view.pad) / view.scale;
	const halfHeight = (view.height / 2 + view.pad) / view.scale;
	const epsilon = Number.EPSILON * 16 * Math.max(1, Math.abs(view.x), Math.abs(view.y), halfWidth, halfHeight);
	const minX = Math.max(index.minX, Math.floor((view.x - halfWidth - epsilon) / CELL_SIZE));
	const maxX = Math.min(index.maxX, Math.floor((view.x + halfWidth + epsilon) / CELL_SIZE));
	const minY = Math.max(index.minY, Math.floor((view.y - halfHeight - epsilon) / CELL_SIZE));
	const maxY = Math.min(index.maxY, Math.floor((view.y + halfHeight + epsilon) / CELL_SIZE));
	let results = queries.get(levels);
	if (!results) {
		results = [];
		queries.set(levels, results);
	}
	const previous = results[levelOrdinal];
	if (previous && previous.minX === minX && previous.maxX === maxX && previous.minY === minY && previous.maxY === maxY) return previous.candidates;
	const ordinals = /* @__PURE__ */ new Set();
	for (let x = minX; x <= maxX; x++) {
		const column = index.cells.get(x);
		if (!column) continue;
		for (let y = minY; y <= maxY; y++) {
			const cell = column.get(y);
			if (cell) for (const ordinal of cell) ordinals.add(ordinal);
		}
	}
	const candidates = [];
	for (const ordinal of [...ordinals].sort((a, b) => a - b)) {
		const segment = level.segments[ordinal];
		if (segment) candidates.push(segment);
	}
	results[levelOrdinal] = {
		minX,
		maxX,
		minY,
		maxY,
		candidates
	};
	return candidates;
}

function interp(x0, y0, h0, x1, y1, h1, level) {
	const t = (level - h0) / (h1 - h0 || 1e-9);
	return {
		x: x0 + (x1 - x0) * t,
		y: y0 + (y1 - y0) * t
	};
}
function addSegment(segments, a, b, field) {
	const mx = (a.x + b.x) * .5 - field.cx;
	const my = (a.y + b.y) * .5 - field.cy;
	if (mx * mx + my * my > field.radius * field.radius) return;
	segments.push({
		ax: a.x,
		ay: a.y,
		bx: b.x,
		by: b.y
	});
}
/**
* Marching squares on a regular grid of the original terrain shape. Same seed → same lines
* on every client and the server.
*/
function extractIsoContours(field, gridSize = TERRAIN.GRID_SIZE, interval = TERRAIN.CONTOUR_INTERVAL, bounds = field) {
	return marchHeightGrid(field, createHeightGrid(field, gridSize, bounds), gridSize, interval, bounds);
}
/**
* Marching squares over a height grid already sampled for `bounds` at `gridSize` cells.
* Levels sit at `(index + phase) × interval`: phase 0 gives the lockable contours and
* 0.5 the hairlines drawn halfway between them. Each cell visits only the levels its
* corners span, so the cost follows the grid and the lines, not grid × levels.
*/
function marchHeightGrid(field, grid, gridSize, interval, bounds, phase = 0) {
	const n = gridSize;
	const cell = 2 * bounds.radius / n;
	const originX = bounds.cx - bounds.radius;
	const originY = bounds.cy - bounds.radius;
	const dim = n + 1;
	const { heights, minH, maxH } = grid;
	const span = maxH - minH;
	if (!Number.isFinite(span) || span < 1e-6) return [];
	const first = Math.ceil(minH / interval - phase);
	const last = Math.floor(maxH / interval - phase);
	const levels = [];
	for (let li = first; li <= last; li++) levels.push({
		index: li + phase,
		height: (li + phase) * interval,
		segments: []
	});
	if (levels.length === 0) return levels;
	for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
		const h00 = heights[j * dim + i] ?? 0;
		const h10 = heights[j * dim + i + 1] ?? 0;
		const h11 = heights[(j + 1) * dim + i + 1] ?? 0;
		const h01 = heights[(j + 1) * dim + i] ?? 0;
		const low = Math.min(h00, h10, h11, h01);
		const high = Math.max(h00, h10, h11, h01);
		const from = Math.max(first, Math.ceil(low / interval - phase) - 1);
		const to = Math.min(last, Math.floor(high / interval - phase) + 1);
		if (from > to) continue;
		const x0 = originX + i * cell;
		const y0 = originY + j * cell;
		const x1 = x0 + cell;
		const y1 = y0 + cell;
		for (let li = from; li <= to; li++) {
			const level = levels[li - first];
			const height = level.height;
			let code = 0;
			if (h00 >= height) code |= 1;
			if (h10 >= height) code |= 2;
			if (h11 >= height) code |= 4;
			if (h01 >= height) code |= 8;
			if (code === 0 || code === 15) continue;
			marchCell(level.segments, field, code, x0, y0, x1, y1, h00, h10, h11, h01, height);
		}
	}
	return levels;
}
function marchCell(segments, field, code, x0, y0, x1, y1, h00, h10, h11, h01, height) {
	const bottom = interp(x0, y0, h00, x1, y0, h10, height);
	const right = interp(x1, y0, h10, x1, y1, h11, height);
	const top = interp(x0, y1, h01, x1, y1, h11, height);
	const left = interp(x0, y0, h00, x0, y1, h01, height);
	switch (code) {
		case 1:
		case 14:
			addSegment(segments, left, bottom, field);
			break;
		case 2:
		case 13:
			addSegment(segments, bottom, right, field);
			break;
		case 3:
		case 12:
			addSegment(segments, left, right, field);
			break;
		case 4:
		case 11:
			addSegment(segments, right, top, field);
			break;
		case 6:
		case 9:
			addSegment(segments, bottom, top, field);
			break;
		case 7:
		case 8:
			addSegment(segments, left, top, field);
			break;
		case 5:
			addSegment(segments, left, top, field);
			addSegment(segments, bottom, right, field);
			break;
		case 10:
			addSegment(segments, left, bottom, field);
			addSegment(segments, top, right, field);
	}
}
/**
* Quantized endpoint key: neighbouring cells compute a shared edge point to within
* float noise. A number (x and y at 1/64 world unit, packed), so chaining a patch
* builds no strings.
*/
var KEY_OFFSET = 2 ** 24;
var KEY_SPAN = 2 ** 25;
function pointKey(x, y) {
	return (Math.round(x * 64) + KEY_OFFSET) * KEY_SPAN + (Math.round(y * 64) + KEY_OFFSET);
}
function endX(segment, end) {
	return end === 0 ? segment.ax : segment.bx;
}
function endY(segment, end) {
	return end === 0 ? segment.ay : segment.by;
}
/**
* Chain one level's unordered marching-squares segments into polylines (x, y
* pairs). Segment ends (`2 × segment + 0` for a, `+ 1` for b) sharing a point
* are linked in a list per point key.
*/
function chainSegments(segments) {
	const count = segments.length;
	const firstAt = /* @__PURE__ */ new Map();
	const nextEnd = new Int32Array(count * 2).fill(-1);
	for (let end = 0; end < count * 2; end++) {
		const segment = segments[end >> 1];
		const key = pointKey(endX(segment, end & 1), endY(segment, end & 1));
		const head = firstAt.get(key);
		if (head !== void 0) nextEnd[end] = head;
		firstAt.set(key, end);
	}
	const used = new Uint8Array(count);
	const walk = (end, out) => {
		let at = end;
		for (;;) {
			const segment = segments[at >> 1];
			let other = firstAt.get(pointKey(endX(segment, at & 1), endY(segment, at & 1))) ?? -1;
			while (other >= 0 && used[other >> 1]) other = nextEnd[other];
			if (other < 0) return;
			used[other >> 1] = 1;
			at = other ^ 1;
			const next = segments[at >> 1];
			out.push(endX(next, at & 1), endY(next, at & 1));
		}
	};
	const chains = [];
	const behind = [];
	for (let index = 0; index < count; index++) {
		if (used[index]) continue;
		used[index] = 1;
		const segment = segments[index];
		const chain = [];
		behind.length = 0;
		walk(index * 2, behind);
		for (let k = behind.length - 2; k >= 0; k -= 2) chain.push(behind[k], behind[k + 1]);
		chain.push(segment.ax, segment.ay, segment.bx, segment.by);
		walk(index * 2 + 1, chain);
		chains.push(chain);
	}
	return chains;
}
/**
* A smoothed span is cut into pieces at most this long (world units), and into
* at least one piece per `SMOOTH_TURN` radians the line turns across it, up to
* `SMOOTH_MAX_CUTS`: long straight spans stay cheap, tight bends stay round.
*/
var SMOOTH_STEP = 9;
var SMOOTH_TURN = .2;
var SMOOTH_MAX_CUTS = 8;
function knot(ax, ay, bx, by) {
	return Math.max(Math.hypot(bx - ax, by - ay) ** .5, 1e-4);
}
function lerpKnot(a, b, ta, tb, t) {
	return (a * (tb - t) + b * (t - ta)) / (tb - ta);
}
/**
* One centripetal Catmull-Rom point between p1 and p2 at share `u` (Barry-Goldman form).
* Centripetal knots never loop or cusp on the uneven spacing marching squares leaves.
*/
function catmullRom(chain, i0, i1, i2, i3, u, out) {
	const x0 = chain[i0];
	const y0 = chain[i0 + 1];
	const x1 = chain[i1];
	const y1 = chain[i1 + 1];
	const x2 = chain[i2];
	const y2 = chain[i2 + 1];
	const x3 = chain[i3];
	const y3 = chain[i3 + 1];
	const t1 = knot(x0, y0, x1, y1);
	const t2 = t1 + knot(x1, y1, x2, y2);
	const t3 = t2 + knot(x2, y2, x3, y3);
	const t = t1 + (t2 - t1) * u;
	const a1x = lerpKnot(x0, x1, 0, t1, t);
	const a1y = lerpKnot(y0, y1, 0, t1, t);
	const a2x = lerpKnot(x1, x2, t1, t2, t);
	const a2y = lerpKnot(y1, y2, t1, t2, t);
	const a3x = lerpKnot(x2, x3, t2, t3, t);
	const a3y = lerpKnot(y2, y3, t2, t3, t);
	const b1x = lerpKnot(a1x, a2x, 0, t2, t);
	const b1y = lerpKnot(a1y, a2y, 0, t2, t);
	const b2x = lerpKnot(a2x, a3x, t1, t3, t);
	const b2y = lerpKnot(a2y, a3y, t1, t3, t);
	out[0] = lerpKnot(b1x, b2x, t1, t2, t);
	out[1] = lerpKnot(b1y, b2y, t1, t2, t);
}
/** The angle (radians) between the directions a→b and c→d; 0 when either is degenerate. */
function turnBetween(chain, a, b, c, d) {
	const ux = chain[b] - chain[a];
	const uy = chain[b + 1] - chain[a + 1];
	const vx = chain[d] - chain[c];
	const vy = chain[d + 1] - chain[c + 1];
	const lengths = Math.hypot(ux, uy) * Math.hypot(vx, vy);
	if (lengths < 1e-9) return 0;
	return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / lengths)));
}
var curvePoint = [0, 0];
/**
* Smooth every level's lines in place: chain the cell segments into polylines and
* run a centripetal Catmull-Rom spline through their points. The spline passes
* through every marched point (each lies on the true iso-line), so the drawn rail
* stays on the level the ship rides while the cell-sized kinks between them vanish.
*/
function smoothContourLevels(levels) {
	for (const level of levels) {
		const smoothed = [];
		const chains = chainSegments(level.segments);
		for (let rail = 0; rail < chains.length; rail++) {
			const chain = chains[rail];
			const points = chain.length / 2;
			const closed = points > 3 && pointKey(chain[0], chain[1]) === pointKey(chain[chain.length - 2], chain[chain.length - 1]);
			const last = closed ? points - 2 : points - 1;
			const wrap = last + 1;
			const at = (k) => (closed ? (k % wrap + wrap) % wrap : Math.min(last, Math.max(0, k))) * 2;
			const spans = closed ? wrap : last;
			for (let k = 0; k < spans; k++) {
				const i0 = at(k - 1);
				const i1 = at(k);
				const i2 = at(k + 1);
				const i3 = at(k + 2);
				const ax = chain[i1];
				const ay = chain[i1 + 1];
				const bx = chain[i2];
				const by = chain[i2 + 1];
				const turn = turnBetween(chain, i0, i1, i2, i3);
				const cuts = Math.min(SMOOTH_MAX_CUTS, Math.max(Math.ceil(Math.hypot(bx - ax, by - ay) / SMOOTH_STEP), Math.ceil(turn / SMOOTH_TURN), 1));
				let px = ax;
				let py = ay;
				for (let c = 1; c <= cuts; c++) {
					if (c === cuts) {
						curvePoint[0] = bx;
						curvePoint[1] = by;
					} else catmullRom(chain, i0, i1, i2, i3, c / cuts, curvePoint);
					const qx = curvePoint[0];
					const qy = curvePoint[1];
					smoothed.push({
						ax: px,
						ay: py,
						bx: qx,
						by: qy,
						rail
					});
					px = qx;
					py = qy;
				}
			}
		}
		level.segments = smoothed;
	}
}

var cache = null;
var contourPatches = /* @__PURE__ */ new Map();
var contourPatchAccess = 0;
var prefetchTimer;
var prefetchSuspended = false;
var CONTOUR_REGION_STEP = 1024;
var CONTOUR_REGION_RADIUS = 1536;
var CONTOUR_REGION_GRID_SIZE = 96;
var EAGER_CONTOUR_RADIUS = 8e3;
var MAX_CONTOUR_PATCHES = 9;
function regionKey(region) {
	return `${region.cx}:${region.cy}:${region.radius}:${region.gridSize}`;
}
function stopTerrainPrefetch() {
	if (prefetchTimer !== void 0) {
		clearTimeout(prefetchTimer);
		prefetchTimer = void 0;
	}
}
/** Keep required local navigation geometry, but retire speculative work during simple Scan. */
function suspendTerrainPrefetch(suspended) {
	prefetchSuspended = suspended;
	if (suspended) stopTerrainPrefetch();
}
function clearContourPatches() {
	stopTerrainPrefetch();
	contourPatches.clear();
	contourPatchAccess = 0;
}
/** The contour cache for the current shared field, discarding drawings of a replaced field. */
function syncContourCache() {
	const field = getTerrainField();
	if (cache?.field !== field) {
		clearContourPatches();
		cache = {
			field,
			contours: [],
			contourRegion: null,
			floor: null
		};
	}
	return cache;
}
function evictUnusedContourPatches() {
	if (contourPatches.size <= MAX_CONTOUR_PATCHES) return;
	const oldest = [...contourPatches.entries()].sort((left, right) => left[1].usedAt - right[1].usedAt);
	for (const [key] of oldest.slice(0, contourPatches.size - MAX_CONTOUR_PATCHES)) contourPatches.delete(key);
}
function touchContourPatch(patch) {
	contourPatchAccess += 1;
	patch.usedAt = contourPatchAccess;
	return patch;
}
/** March one region's levels and hairlines from one height grid, and keep the heights. */
function marchRegion(field, region) {
	const grid = createHeightGrid(field, region.gridSize, region);
	const interval = TERRAIN.CONTOUR_INTERVAL;
	const levels = marchHeightGrid(field, grid, region.gridSize, interval, region);
	const hairlines = marchHeightGrid(field, grid, region.gridSize, interval, region, .5);
	smoothContourLevels(levels);
	smoothContourLevels(hairlines);
	warmContourSpatialIndex(levels);
	warmContourSpatialIndex(hairlines);
	const heights = {
		heights: Float32Array.from(grid.heights),
		dim: region.gridSize + 1,
		originX: region.cx - region.radius,
		originY: region.cy - region.radius,
		cell: 2 * region.radius / region.gridSize
	};
	floorReliefFor(heights);
	return {
		levels,
		floor: {
			heights,
			hairlines
		}
	};
}
function buildContourPatch(field, region) {
	const { levels, floor } = marchRegion(field, region);
	return touchContourPatch({
		levels,
		floor,
		usedAt: 0
	});
}
function loadContourPatch(field, region) {
	const key = regionKey(region);
	const existing = contourPatches.get(key);
	if (existing) return touchContourPatch(existing);
	const patch = buildContourPatch(field, region);
	contourPatches.set(key, patch);
	evictUnusedContourPatches();
	return patch;
}
function contourRegionFor(center, viewRadius) {
	const requestedRadius = Number.isFinite(viewRadius) ? Math.max(CONTOUR_REGION_RADIUS, viewRadius ?? CONTOUR_REGION_RADIUS) : CONTOUR_REGION_RADIUS;
	return {
		cx: Math.round(center.x / CONTOUR_REGION_STEP) * CONTOUR_REGION_STEP,
		cy: Math.round(center.y / CONTOUR_REGION_STEP) * CONTOUR_REGION_STEP,
		radius: Math.ceil((requestedRadius + CONTOUR_REGION_STEP / 2) / CONTOUR_REGION_STEP) * CONTOUR_REGION_STEP,
		gridSize: CONTOUR_REGION_GRID_SIZE
	};
}
function neighborRegions(region, center) {
	const towardX = center.x - region.cx;
	const towardY = center.y - region.cy;
	return [
		{
			...region,
			cx: region.cx + CONTOUR_REGION_STEP
		},
		{
			...region,
			cx: region.cx - CONTOUR_REGION_STEP
		},
		{
			...region,
			cy: region.cy + CONTOUR_REGION_STEP
		},
		{
			...region,
			cy: region.cy - CONTOUR_REGION_STEP
		}
	].sort((left, right) => (right.cx - region.cx) * towardX + (right.cy - region.cy) * towardY - ((left.cx - region.cx) * towardX + (left.cy - region.cy) * towardY));
}
function scheduleNeighborPrefetch(field, region, center) {
	if (prefetchSuspended || prefetchTimer !== void 0) return;
	prefetchTimer = setTimeout(() => {
		prefetchTimer = void 0;
		if (syncContourCache().field !== field) return;
		const missing = neighborRegions(region, center).find((candidate) => !contourPatches.has(regionKey(candidate)));
		if (missing === void 0) return;
		loadContourPatch(field, missing);
		if (neighborRegions(region, center).some((candidate) => !contourPatches.has(regionKey(candidate)))) scheduleNeighborPrefetch(field, region, center);
	}, 0);
}
function getTerrainContours(center, viewRadius) {
	const current = syncContourCache();
	const field = current.field;
	if (fieldRadiusIsSmallEnoughForFullContours(field)) {
		if (!current.contourRegion) {
			const region = {
				cx: field.cx,
				cy: field.cy,
				radius: field.radius,
				gridSize: TERRAIN.GRID_SIZE
			};
			const marched = marchRegion(field, region);
			current.contours = marched.levels;
			current.floor = marched.floor;
			current.contourRegion = region;
		}
		return current.contours;
	}
	const requestedCenter = center ?? {
		x: field.cx,
		y: field.cy
	};
	const region = contourRegionFor(requestedCenter, viewRadius);
	const previous = current.contourRegion;
	if (previous && previous.cx === region.cx && previous.cy === region.cy && previous.radius === region.radius && previous.gridSize === region.gridSize) {
		scheduleNeighborPrefetch(field, region, requestedCenter);
		return current.contours;
	}
	const patch = loadContourPatch(field, region);
	current.contours = patch.levels;
	current.floor = patch.floor;
	current.contourRegion = region;
	scheduleNeighborPrefetch(field, region, requestedCenter);
	return patch.levels;
}
/** The floor under the contours `getTerrainContours` returned last, or null before the first call. */
function currentTerrainFloor() {
	return syncContourCache().floor;
}
function fieldRadiusIsSmallEnoughForFullContours(field) {
	return field.radius <= EAGER_CONTOUR_RADIUS;
}

function matchesMedia(win, query) {
	if (typeof win.matchMedia !== "function") return false;
	return win.matchMedia(query).matches;
}
function queryViewport(win = window) {
	const vv = win.visualViewport;
	return {
		width: Math.max(1, Math.round(vv?.width ?? win.innerWidth)),
		height: Math.max(1, Math.round(vv?.height ?? win.innerHeight)),
		maxTouchPoints: win.navigator?.maxTouchPoints ?? 0,
		coarsePointer: matchesMedia(win, "(pointer: coarse)"),
		hoverNone: matchesMedia(win, "(hover: none)")
	};
}
/** Phone/tablet viewport or a coarse pointer — show the full touch control set. */
function shouldUseTouchControls(query = queryViewport()) {
	if (query.coarsePointer || query.hoverNone) return true;
	if (query.width <= TOUCH.PHONE_MAX_WIDTH) return true;
	if (query.height <= TOUCH.PHONE_LANDSCAPE_MAX_HEIGHT && query.width <= TOUCH.PHONE_LANDSCAPE_MAX_WIDTH) return true;
	return query.maxTouchPoints > 0 && Math.min(query.width, query.height) <= TOUCH.TABLET_MIN_SIDE;
}
/**
* How far from the ship, on either axis, a view may reach. The server sends a scanning pilot the
* rocks whose centers lie in the `WORLD.interestRadius` square, so a view stops the largest rock's
* radius short of it, and no rock half inside the view can be missing.
*/
var VIEW_REACH = WORLD.interestRadius - ROID.COLOSSAL_SIZE;
/** The furthest a ship-centered view of `width` by `height` CSS pixels may zoom out. */
function widestViewZoom(width, height) {
	return Math.max(width, height) / 2 / (VIEW_REACH * 1);
}
/** Ship-centered projection. Scale 1 matches today's 1:1 camera. */
function projectWorldToScreenInto(out, world, ship, canvas, scale = 1) {
	out.x = world.x - ship.x;
	out.y = world.y - ship.y;
	out.x = canvas.width / 2 + out.x * scale;
	out.y = canvas.height / 2 + out.y * scale;
	return out;
}
var EMPTY_OFFSETS = [1];
/** Keep an asteroid's stroke visible when its snapshot has no radial offsets. */
function drawingOffsets(offsets) {
	return offsets.length > 0 ? offsets : EMPTY_OFFSETS;
}

/**
* Presentation camera. It decides where the world is framed on screen: a soft
* follow spring, a lead along the ship's velocity, a speed zoom, a stack of
* directional shakes and visual hit-stop timers. It never moves the ship, never
* smooths the local ship's pose, and never feeds gameplay: input, audio and
* contour capture keep using the ship-centered projection plus the published
* ship offset (`shipScreenOffset`).
*
* The local ship always stays inside the central 30% of the screen: the framing
* offset is clamped to 15% of the viewport on each axis. A wide Scan view also never reaches
* past `VIEW_REACH`, where the server's rocks end: the speed zoom and the framing give way.
*/
var CAMERA_TUNING = {
	/** Follow spring time constant (critically damped). */
	followMs: 90,
	/** Lead along velocity at cruise, as a share of the short screen side. */
	leadShare: .11,
	leadMs: 260,
	/** Zoom out at top speed, and while riding a Contour Lock. */
	speedZoomOut: .08,
	lockZoomOut: .09,
	zoomEaseMs: 550,
	/** The ship's framing offset never exceeds this share of the viewport per axis. */
	centralBox: .15,
	shakeFrequencyHz: 26,
	maxShakes: 8
};
/** How far the view center may sit from the ship along an axis the view spans `span` units of. */
function framingLimit(span) {
	return Math.max(0, Math.min(span * CAMERA_TUNING.centralBox, VIEW_REACH - span / 2));
}
var PresentationCamera = class {
	followX = 0;
	followY = 0;
	followVx = 0;
	followVy = 0;
	leadX = 0;
	leadY = 0;
	speedZoom = 1;
	initialized = false;
	shakes = [];
	shakeX = 0;
	shakeY = 0;
	hitStopMs = 0;
	slowMs = 0;
	effectsClock = 0;
	motionAllowed = true;
	frameState = {
		centerX: 0,
		centerY: 0,
		zoom: 1,
		effectsTime: 0
	};
	offset = {
		x: 0,
		y: 0
	};
	/** Reduced motion (OS setting or the in-game Motion switch off) disables shake, zoom pulses and hit-stop. */
	setMotionAllowed(allowed) {
		this.motionAllowed = allowed;
		if (!allowed) {
			this.shakes.length = 0;
			this.shakeX = 0;
			this.shakeY = 0;
			this.hitStopMs = 0;
			this.slowMs = 0;
			this.speedZoom = 1;
		}
	}
	/** Whether motion effects may run, for HUD layers that slam or shake with the camera. */
	allowsMotion() {
		return this.motionAllowed;
	}
	/** Jump to the target with no lag, e.g. on spawn or teleport. */
	snapTo(target) {
		this.followX = target.x;
		this.followY = target.y;
		this.followVx = 0;
		this.followVy = 0;
		this.leadX = 0;
		this.leadY = 0;
		this.initialized = true;
	}
	/**
	* Add a directional shake. `amplitude` is the peak offset in CSS pixels and
	* `(dirX, dirY)` the direction the impact pushes the view.
	*/
	shake(amplitude, durationMs, dirX = 0, dirY = 0) {
		if (!this.motionAllowed || !(amplitude > 0) || !(durationMs > 0)) return;
		const length = Math.hypot(dirX, dirY);
		if (this.shakes.length >= CAMERA_TUNING.maxShakes) this.shakes.shift();
		this.shakes.push({
			amplitude,
			dirX: length > 1e-6 ? dirX / length : 0,
			dirY: length > 1e-6 ? dirY / length : 0,
			durationMs,
			ageMs: 0,
			phase: length > 1e-6 ? Math.PI / 2 : this.shakes.length * 1.7
		});
	}
	/** Freeze the effects clock (never the simulation) for a short beat. */
	hitStop(ms) {
		if (this.motionAllowed && ms > 0) this.hitStopMs = Math.max(this.hitStopMs, ms);
	}
	/** Run effects at reduced speed (never the simulation), e.g. on the local ship's death. */
	slowEffects(ms) {
		if (this.motionAllowed && ms > 0) this.slowMs = Math.max(this.slowMs, ms);
	}
	/**
	* Advance by `dtMs` of real time and frame `target` in a viewport of
	* `width` × `height` CSS pixels at base zoom `baseZoom` (Scan widens it).
	*/
	update(target, dtMs, width, height, baseZoom) {
		const dt = Math.min(Math.max(dtMs, 0), 100);
		if (!this.initialized) this.snapTo(target);
		const omega = 2 / (CAMERA_TUNING.followMs / 1e3);
		const seconds = dt / 1e3;
		const x = omega * seconds;
		const decay = 1 / (1 + x + .48 * x * x + .235 * x * x * x);
		const dx = this.followX - target.x;
		const dy = this.followY - target.y;
		const tempX = (this.followVx + omega * dx) * seconds;
		const tempY = (this.followVy + omega * dy) * seconds;
		this.followVx = (this.followVx - omega * tempX) * decay;
		this.followVy = (this.followVy - omega * tempY) * decay;
		this.followX = target.x + (dx + tempX) * decay;
		this.followY = target.y + (dy + tempY) * decay;
		const shortSide = Math.min(width, height);
		const speed = Math.hypot(target.vx, target.vy);
		const speedShare = target.cruiseSpeed > 0 ? Math.min(1, speed / target.cruiseSpeed) : 0;
		const leadReach = CAMERA_TUNING.leadShare * shortSide;
		const goalLeadX = speed > 1e-6 ? target.vx / speed * leadReach * speedShare : 0;
		const goalLeadY = speed > 1e-6 ? target.vy / speed * leadReach * speedShare : 0;
		const leadBlend = 1 - Math.exp(-dt / CAMERA_TUNING.leadMs);
		this.leadX += (goalLeadX - this.leadX) * leadBlend;
		this.leadY += (goalLeadY - this.leadY) * leadBlend;
		const pullOut = Math.max(CAMERA_TUNING.speedZoomOut * speedShare * speedShare, target.locked ? CAMERA_TUNING.lockZoomOut : 0);
		const goalZoom = this.motionAllowed ? 1 - pullOut : 1;
		this.speedZoom += (goalZoom - this.speedZoom) * (1 - Math.exp(-dt / CAMERA_TUNING.zoomEaseMs));
		this.advanceShakes(dt);
		this.advanceEffectsClock(dt);
		const zoom = Math.max(baseZoom * this.speedZoom, widestViewZoom(width, height));
		let frameX = this.followX - target.x + this.leadX + this.shakeX / zoom;
		let frameY = this.followY - target.y + this.leadY + this.shakeY / zoom;
		const limitX = framingLimit(width / zoom);
		const limitY = framingLimit(height / zoom);
		frameX = Math.max(-limitX, Math.min(limitX, frameX));
		frameY = Math.max(-limitY, Math.min(limitY, frameY));
		this.frameState.centerX = target.x + frameX;
		this.frameState.centerY = target.y + frameY;
		this.frameState.zoom = zoom;
		this.frameState.effectsTime = this.effectsClock;
		this.offset.x = -frameX * zoom;
		this.offset.y = -frameY * zoom;
		return this.frameState;
	}
	/** Where the local ship sits relative to the screen center, in CSS pixels. */
	shipScreenOffset() {
		return this.offset;
	}
	reset() {
		this.initialized = false;
		this.shakes.length = 0;
		this.shakeX = 0;
		this.shakeY = 0;
		this.hitStopMs = 0;
		this.slowMs = 0;
		this.speedZoom = 1;
		this.leadX = 0;
		this.leadY = 0;
		this.offset.x = 0;
		this.offset.y = 0;
	}
	advanceShakes(dt) {
		let sx = 0;
		let sy = 0;
		for (let i = this.shakes.length - 1; i >= 0; i--) {
			const shake = this.shakes[i];
			shake.ageMs += dt;
			if (shake.ageMs >= shake.durationMs) {
				this.shakes.splice(i, 1);
				continue;
			}
			const life = 1 - shake.ageMs / shake.durationMs;
			const envelope = shake.amplitude * life * life;
			const wave = Math.sin(shake.phase + shake.ageMs / 1e3 * CAMERA_TUNING.shakeFrequencyHz * Math.PI * 2);
			const cross = Math.sin(shake.phase * 2.3 + shake.ageMs / 1e3 * CAMERA_TUNING.shakeFrequencyHz * 1.37 * Math.PI * 2);
			if (shake.dirX !== 0 || shake.dirY !== 0) {
				sx += envelope * (shake.dirX * wave - shake.dirY * cross * .35);
				sy += envelope * (shake.dirY * wave + shake.dirX * cross * .35);
			} else {
				sx += envelope * wave;
				sy += envelope * cross;
			}
		}
		this.shakeX = sx;
		this.shakeY = sy;
	}
	advanceEffectsClock(dt) {
		let scale = 1;
		if (this.hitStopMs > 0) {
			this.hitStopMs = Math.max(0, this.hitStopMs - dt);
			scale = 0;
		} else if (this.slowMs > 0) {
			this.slowMs = Math.max(0, this.slowMs - dt);
			scale = .35;
		}
		this.effectsClock += dt / 1e3 * scale;
	}
};

/** Clear every physical pixel, including fractional-DPR backing padding. */
function paintOpaqueBackground(context) {
	context.save();
	try {
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.globalAlpha = 1;
		context.globalCompositeOperation = "source-over";
		context.filter = "none";
		context.fillStyle = PALETTE.BG;
		context.fillRect(0, 0, context.canvas.width, context.canvas.height);
	} finally {
		context.restore();
	}
}

var measuredFireModel = /\bKFTUWI\b/iu;
/** The Fire HD 10 whose physical recordings set the low-end flight and Scan policies. */
function isMeasuredFireModel(userAgent) {
	return measuredFireModel.test(userAgent);
}
/**
* Resolve once per session from supplied browser hints, outside the drawing loop.
* Flight glow and Mineral Scan detail both apply this one rule to the same hints.
*/
function classifyDevice(hints) {
	if (isMeasuredFireModel(hints.userAgent)) return "low-end";
	const { deviceMemory, hardwareConcurrency } = hints;
	if (deviceMemory === null || !Number.isFinite(deviceMemory) || deviceMemory <= 0 || hardwareConcurrency === null || !Number.isInteger(hardwareConcurrency) || hardwareConcurrency <= 0) return "unknown";
	if (hints.coarsePointer && deviceMemory <= 4 && hardwareConcurrency <= 4) return "low-end";
	if (deviceMemory >= 8 && hardwareConcurrency >= 8) return "high-end";
	return "commodity";
}

function currentDevicePixelRatio() {
	const dpr = window.devicePixelRatio;
	return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}
function watchDevicePixelRatio(onChange) {
	let mediaQuery = null;
	let stopped = false;
	const handleChange = () => {
		if (stopped) return;
		bindToCurrentRatio();
		onChange();
	};
	const bindToCurrentRatio = () => {
		mediaQuery?.removeEventListener("change", handleChange);
		mediaQuery = window.matchMedia(`(resolution: ${currentDevicePixelRatio()}dppx)`);
		mediaQuery.addEventListener("change", handleChange);
	};
	bindToCurrentRatio();
	return () => {
		stopped = true;
		mediaQuery?.removeEventListener("change", handleChange);
		mediaQuery = null;
	};
}

function getPlayerColor(type) {
	switch (type) {
		case "local": return PALETTE.LOCAL;
		case "remote": return WIRE_PALETTE.REMOTE;
		default: throw new Error(`Unexpected player color type: ${type}`);
	}
}
/** Bounced bolts read as hazards; direct shots keep the ordinary laser color. */
function laserBoltColor(baseColor, bounces = 0) {
	return laserDamagesShips(bounces) ? PALETTE.DANGER : baseColor;
}
PALETTE.HUD, PALETTE.HUD_MUTED, PALETTE.DANGER, PALETTE.HEALTH, PALETTE.LOCAL, WIRE_PALETTE.REMOTE, PALETTE.LOOT;

/** Width of the faceted bezel ring outside the radar disc. */
function radarBezelWidth(size) {
	return Math.max(5, Math.round(size * .045));
}

var ZERO_SAFE = {
	top: 0,
	right: 0,
	bottom: 0,
	left: 0
};
/** The desktop HUD is drawn at 1:1 up to this screen and grows with larger ones. */
var DESKTOP_REFERENCE = {
	width: 1200,
	height: 760
};
var DESKTOP_MAX_SCALE = 1.4;
/** Screen pixels per HUD unit on a desktop screen of this size. */
function desktopHudScale(viewport) {
	const fit = Math.min(viewport.width / DESKTOP_REFERENCE.width, viewport.height / DESKTOP_REFERENCE.height);
	return Math.round(Math.max(1, Math.min(DESKTOP_MAX_SCALE, fit)) * 100) / 100;
}
var DESKTOP_EDGE = VISUAL.HUD_INSET;
/** Desktop panel sizes. The roster grows a row per pilot up to its cap. */
var DESKTOP = {
	pilotWidth: 304,
	pilotHeight: 112,
	objectiveHeight: 62,
	rosterWidth: 244,
	rosterHeader: 24,
	rosterRow: 30,
	rosterRows: 6,
	radar: 184,
	gap: 10,
	eventMinWidth: 300,
	/** The bottom action dock (Equipment and Brake), with room for longer tool names. */
	dockHalfWidth: 246,
	dockHeight: 60,
	promptHalfWidth: 150
};
/**
* Phone panel sizes, sized for a 390-point-wide portrait screen: one slim top band, the pilot
* panel on the left and the partner rows over the build-order strip on the right, with labels of
* at least 11 px.
*/
var PHONE = {
	pilotMaxWidth: 204,
	pilotHeight: 90,
	objectiveHeight: 28,
	rosterHeader: 0,
	rosterRow: 25,
	rosterRows: 2,
	radar: 112,
	radarShort: 72,
	gap: 6,
	/** The radar's range plate hangs this far under its rim. */
	radarPlate: 8,
	/** The pads left of the radar: Hangar over Brake, Lock and Tool (`ActionControls.svelte`). */
	padsWidth: 262,
	padsHeight: 136,
	/** The pads themselves (the sizes in `ActionControls.svelte`): open sky is left beside Hangar. */
	pads: {
		left: 16,
		bottom: 20,
		row: 60,
		hangar: 52,
		gutter: 170,
		minWidth: 48,
		maxWidth: 76
	},
	shortPads: {
		bottom: 12,
		row: 52
	}
};
/** The mineral key: one row a mineral, standing left of the radar. */
var MINERAL_KEY = {
	width: 92,
	height: 74,
	gap: 18
};
/** The page's context prompt ("Enter"): one touch target tall, over the bottom controls. */
var PROMPT_HEIGHT = 44;
var PROMPT_GAP = 10;
/** The phone's prompt clears the radar's bezel and its north tab. */
var PHONE_PROMPT_GAP = 24;
/** Notices start this far under the phone's top cluster. */
var PHONE_NOTICE_GAP = 14;
function safeAreaProbe() {
	return typeof document === "undefined" ? null : document.querySelector("#safe-area-probe");
}
function readSafeAreaInsets(probe) {
	if (!probe) return { ...ZERO_SAFE };
	const style = getComputedStyle(probe);
	return {
		top: Number.parseFloat(style.paddingTop) || 0,
		right: Number.parseFloat(style.paddingRight) || 0,
		bottom: Number.parseFloat(style.paddingBottom) || 0,
		left: Number.parseFloat(style.paddingLeft) || 0
	};
}
function computeHudLayout(viewport, options) {
	const safe = options?.safeArea ?? ZERO_SAFE;
	if (!(options?.touchControls ?? shouldUseTouchControls({
		...queryViewport(),
		width: viewport.width,
		height: viewport.height
	}))) {
		const scale = desktopHudScale(viewport);
		const units = {
			width: viewport.width / scale,
			height: viewport.height / scale
		};
		const edge = DESKTOP_EDGE;
		const pilot = {
			x: edge,
			y: edge,
			width: DESKTOP.pilotWidth,
			height: DESKTOP.pilotHeight
		};
		const objective = {
			x: edge,
			y: pilot.y + pilot.height + DESKTOP.gap,
			width: DESKTOP.pilotWidth,
			height: DESKTOP.objectiveHeight
		};
		const roster = {
			x: units.width - DESKTOP.rosterWidth - edge,
			y: edge,
			width: DESKTOP.rosterWidth,
			headerHeight: DESKTOP.rosterHeader,
			rowHeight: DESKTOP.rosterRow,
			maxRows: DESKTOP.rosterRows
		};
		const leftColumnBottom = objective.y + objective.height;
		const rosterBottom = roster.y + roster.headerHeight + roster.rowHeight * roster.maxRows;
		const between = roster.x - (pilot.x + pilot.width) - 2 * DESKTOP.gap;
		const event = between >= DESKTOP.eventMinWidth ? {
			centerX: units.width / 2,
			y: edge + 18,
			maxWidth: Math.min(460, between)
		} : {
			centerX: units.width / 2,
			y: Math.max(leftColumnBottom, rosterBottom) + 24,
			maxWidth: units.width - 2 * edge
		};
		const size = Math.min(DESKTOP.radar, Math.round(units.height * .3));
		const miniMap = {
			x: units.width - edge - size,
			y: units.height - edge - size,
			size
		};
		const controls = {
			x: units.width / 2 - DESKTOP.dockHalfWidth,
			y: units.height - edge - DESKTOP.dockHeight,
			width: DESKTOP.dockHalfWidth * 2,
			height: DESKTOP.dockHeight + edge
		};
		return {
			compact: false,
			scale,
			padRight: 0,
			balance: {
				x: pilot.x,
				y: pilot.y
			},
			pilot,
			objective,
			roster,
			event,
			notificationY: event.y + 34,
			miniMap,
			mineralKey: besideRadar(miniMap),
			controls,
			lowerCover: [controls, radarCover(miniMap)],
			prompt: {
				x: units.width / 2 - DESKTOP.promptHalfWidth,
				y: units.height - edge - DESKTOP.dockHeight - PROMPT_GAP - PROMPT_HEIGHT,
				width: DESKTOP.promptHalfWidth * 2,
				height: PROMPT_HEIGHT
			},
			economyBottomY: leftColumnBottom,
			topClusterBottom: Math.max(leftColumnBottom, rosterBottom)
		};
	}
	const padLeft = Math.max(12, safe.left + 8);
	const padRight = Math.max(12, safe.right + 8);
	const padTop = Math.max(12, safe.top + 8);
	const padBottom = Math.max(12, safe.bottom + 8);
	const compactHeight = viewport.height < 500;
	const pilot = {
		x: padLeft,
		y: padTop,
		width: Math.min(PHONE.pilotMaxWidth, Math.round(viewport.width * .53) - padLeft),
		height: PHONE.pilotHeight
	};
	const rosterX = pilot.x + pilot.width + PHONE.gap;
	const rosterWidth = Math.min(236, viewport.width - padRight - rosterX);
	const roster = {
		x: viewport.width - padRight - rosterWidth,
		y: padTop,
		width: rosterWidth,
		headerHeight: PHONE.rosterHeader,
		rowHeight: PHONE.rosterRow,
		maxRows: PHONE.rosterRows
	};
	const rosterBottom = roster.y + roster.headerHeight + roster.rowHeight * roster.maxRows + 6;
	const objective = {
		x: roster.x,
		y: rosterBottom + PHONE.gap,
		width: rosterWidth,
		height: PHONE.objectiveHeight
	};
	const leftColumnBottom = pilot.y + pilot.height;
	const topClusterBottom = Math.max(leftColumnBottom, objective.y + objective.height);
	const miniMapSize = compactHeight ? PHONE.radarShort : PHONE.radar;
	const miniMap = {
		x: viewport.width - padRight - miniMapSize,
		y: viewport.height - Math.max(padBottom, 20) - PHONE.radarPlate - miniMapSize,
		size: miniMapSize
	};
	const short = compactHeight ? PHONE.shortPads : PHONE.pads;
	const flightRowTop = viewport.height - Math.max(short.bottom, safe.bottom) - short.row;
	const padWidth = Math.max(PHONE.pads.minWidth, Math.min(PHONE.pads.maxWidth, (viewport.width - PHONE.pads.gutter) / 3));
	const padsRight = PHONE.pads.left + padWidth * 3 + 16;
	const mineralKey = besideRadar(miniMap);
	if (mineralKey.x < padsRight) mineralKey.y = flightRowTop - PHONE.gap - mineralKey.height;
	const eventY = leftColumnBottom + 18;
	return {
		compact: true,
		scale: 1,
		padRight,
		balance: {
			x: pilot.x,
			y: pilot.y
		},
		pilot,
		objective,
		roster,
		event: {
			centerX: pilot.x + pilot.width / 2,
			y: eventY,
			maxWidth: pilot.width
		},
		notificationY: topClusterBottom + PHONE_NOTICE_GAP,
		miniMap,
		mineralKey,
		controls: {
			x: 0,
			y: viewport.height - PHONE.padsHeight - Math.max(0, safe.bottom - 20),
			width: Math.min(PHONE.padsWidth, viewport.width),
			height: PHONE.padsHeight + Math.max(0, safe.bottom - 20)
		},
		lowerCover: [
			{
				x: 0,
				y: flightRowTop,
				width: padsRight,
				height: viewport.height - flightRowTop
			},
			{
				x: 0,
				y: flightRowTop - PHONE.pads.hangar,
				width: PHONE.pads.left + padWidth,
				height: PHONE.pads.hangar
			},
			radarCover(miniMap)
		],
		prompt: {
			x: 12,
			y: miniMap.y - PHONE_PROMPT_GAP - PROMPT_HEIGHT,
			width: viewport.width - 24,
			height: PROMPT_HEIGHT
		},
		economyBottomY: leftColumnBottom,
		topClusterBottom
	};
}
/** The mineral key's place left of the radar, level with its middle. */
function besideRadar(miniMap) {
	const { width, height, gap } = MINERAL_KEY;
	return {
		x: miniMap.x - gap - width,
		y: miniMap.y + (miniMap.size - height) / 2,
		width,
		height
	};
}
/** The radar's disc and the bezel around it. */
function radarCover(miniMap) {
	const bezel = radarBezelWidth(miniMap.size);
	return {
		x: miniMap.x - bezel,
		y: miniMap.y - bezel,
		width: miniMap.size + bezel * 2,
		height: miniMap.size + bezel * 2,
		round: true
	};
}
/** The gap the in-play performance collector keeps before the radar. */
var COLLECTOR_RADAR_GAP = 12;
/**
* Places the in-play performance collector on the HUD's left edge and gives it the room up to
* the radar, so a phone pilot recording diagnostics can still press and hold the radar for the
* map. The panel's own 24rem cap stays in CSS; a screen too narrow for any room gets none.
*/
function performanceCollectorSpan(hud) {
	const left = hud.balance.x * hud.scale;
	return {
		left,
		room: Math.max(0, hud.miniMap.x * hud.scale - COLLECTOR_RADAR_GAP - left)
	};
}
/** Read browser layout at resize boundaries, rather than forcing style/media reads each frame. */
function refreshHudLayoutForCanvas(viewport) {
	const probe = safeAreaProbe();
	const layout = computeHudLayout(viewport, { safeArea: readSafeAreaInsets(probe) });
	viewport.width, viewport.height, probe?.getAttribute("style"), probe?.getAttribute("class");
	return layout;
}

var PRESETS = Object.freeze({
	desktop: { maxDpr: 2 },
	touch: { maxDpr: 2 },
	"low-end": { maxDpr: 2 }
});
var activeQuality = {
	...PRESETS.desktop,
	source: "desktop-default"
};
/** Shared by the client and manual benchmark so a requested cap cannot silently differ. */
function parseRenderDprLimit(value) {
	switch (value) {
		case "native": return "native";
		case "0.75": return .75;
		case "1": return 1;
		case "1.5": return 1.5;
		case "2": return 2;
		default: throw new Error("renderDpr must be native, 2, 1.5, 1, or 0.75");
	}
}
/** Low-end wins over touch: the measured low-end constraint applies whatever the controls. */
function qualityAudience(deviceCategory, touchControls) {
	if (deviceCategory === "low-end") return "low-end";
	return touchControls ? "touch" : "desktop";
}
/** Resolve once at the canvas resize/session boundary, never inside a drawing loop. */
function configureRenderQuality(search, audience) {
	const params = new URLSearchParams(search);
	const diagnostic = ["1", "collect"].includes(params.get("performance") ?? "");
	let maxDpr = PRESETS[audience].maxDpr;
	const dprOverride = diagnostic ? params.get("renderDpr") : null;
	if (dprOverride !== null) maxDpr = parseRenderDprLimit(dprOverride);
	activeQuality = Object.freeze({
		maxDpr,
		source: dprOverride !== null ? "diagnostic" : `${audience}-default`
	});
	return activeQuality;
}

/** Resolve once per session from supplied browser hints, outside the drawing loop. */
function resolveScanDetail(search, hints) {
	const params = new URLSearchParams(search);
	switch (["1", "collect"].includes(params.get("performance") ?? "") ? params.get("scanDetail") : null) {
		case "full": return {
			mode: "full",
			reason: "forced-full"
		};
		case "simple": return {
			mode: "simple",
			reason: "forced-simple"
		};
		case null:
		case "auto": break;
		default: throw new Error("scanDetail must be auto, full, or simple");
	}
	if (classifyDevice(hints) === "low-end") return {
		mode: "simple",
		reason: isMeasuredFireModel(hints.userAgent) ? "known-fire-model" : "low-capacity-coarse-pointer"
	};
	return {
		mode: "full",
		reason: "default-full"
	};
}

/** The same visibility threshold applies to the playfield and both navigation maps. */
function isAsteroidLit(rock) {
	return !rock.glowtoy || rock.glowtoy.charge > .015;
}

var ROLY_POLY = {
	maximumActive: 32,
	habitatSize: 1200,
	radius: 16,
	curlDistance: 110,
	crawlSpeed: .15,
	rollSpeed: 1.7,
	rollFrames: 180
};

/**
* Shared spider tuning. Distances are world units and speeds are world units
* per authoritative 60 Hz frame, matching server asteroid motion and the
* client's GAME.MOTION_SCALE.
*/
var SPIDER = {
	MAX_ACTIVE: 48,
	SILK_BURSTS: 4,
	SHUDDER_FRAMES: 30,
	MAX_ROAMERS: 1,
	RESCUE_ATTRACT_DISTANCE: 2600,
	RESCUE_SPAWN_INTERVAL_FRAMES: 12 * GAME.FPS,
	MAX_RESCUE_ROAMERS: 4,
	NEST_SPACING: 5e3,
	NEST_WAKE_DISTANCE: 4200,
	NEST_SPAWN_SAFE_RADIUS: 1600,
	NEST_PATROL_RADIUS: 240,
	NEST_ACQUIRE_DISTANCE: 420,
	NEST_LEASH_DISTANCE: 850,
	NEST_CHASE_FRAMES: 8 * GAME.FPS,
	NEST_GUARDS: 10,
	INFLUENCE_RADIUS: 280,
	SCUTTLE_SPEED: 1.25 * GAME.MOTION_SCALE,
	HUNT_SPEED: 4 * GAME.MOTION_SCALE,
	TURN_RATE: .04,
	HUNT_ACQUIRE_DISTANCE: 900,
	HUNT_RELEASE_DISTANCE: 2600,
	MAX_HEALTH: DAMAGE.LASER_HIT,
	BITE_DISTANCE: 44,
	HIT_RADIUS: 36,
	BITE_COOLDOWN_FRAMES: 60,
	SPAWN_INTERVAL_FRAMES: 180 * GAME.FPS,
	SPAWN_INTERVAL_MAX_FRAMES: 300 * GAME.FPS,
	SPAWN_RADIUS_MIN: 1600,
	SPAWN_RADIUS_MAX: 2200,
	FURNACE_SAFE_RADIUS: 360,
	STARTER_SAFE_RADIUS: 720,
	WORLD_INSET: 500,
	DESPAWN_DISTANCE: 5600
};
/** Size classes: hit radius and drawing scale grow together. */
var SPIDER_SIZES = [
	.72,
	1,
	1.38
];
/**
* Stable per-spider hash (FNV-1a over the ID) so the server and every client
* derive the same size and look without new wire fields.
*/
function spiderHash(id) {
	let hash = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
	return hash >>> 0;
}
/** Roughly 30% small, 45% medium, 25% large. */
function spiderScale(id) {
	const roll = spiderHash(id) % 100;
	return SPIDER_SIZES[roll < 30 ? 0 : roll < 75 ? 1 : 2];
}
function spiderHitRadius(id) {
	return SPIDER.HIT_RADIUS * spiderScale(id);
}

/** Reuse the terrain generator's two warped corridor families, with no world-sized route list. */
function onTravelRoute(field, position) {
	return passageStrength(field, position.x, position.y) >= .45;
}
function nearbyRouteWaypoints(field, viewer) {
	const points = [];
	const spacing = PASSAGES.SPACING;
	const phase = passagePhase(field.seed);
	for (const orientation of ["horizontal", "vertical"]) {
		const along = orientation === "horizontal" ? viewer.x - field.cx : viewer.y - field.cy;
		const across = orientation === "horizontal" ? viewer.y - field.cy : viewer.x - field.cx;
		const segment = Math.round(along / spacing);
		for (let i = segment - 1; i <= segment + 1; i++) {
			const coordinate = i * spacing;
			const offset = passageAxis(coordinate, phase + (orientation === "vertical" ? PASSAGES.VERTICAL_PHASE : 0)).offset + (orientation === "horizontal" ? PASSAGES.HORIZONTAL_OFFSET : PASSAGES.VERTICAL_OFFSET);
			const lane = Math.round((across - offset) / spacing);
			const position = orientation === "horizontal" ? {
				x: coordinate + field.cx,
				y: lane * spacing + offset + field.cy
			} : {
				x: lane * spacing + offset + field.cx,
				y: coordinate + field.cy
			};
			if (onTravelRoute(field, position) && Math.hypot(position.x - viewer.x, position.y - viewer.y) < spacing * 1.5) points.push({
				id: `${orientation}:${i}:${lane}`,
				position
			});
		}
	}
	return points;
}

/**
* Banked points read identically on every player-facing surface.
*
* Pinned to en-US rather than the viewer's locale because the client is
* English-only — every document is `lang="en"` and there is no translation
* layer. Following the viewer's locale here instead would mean grouping digits
* one way inside English sentences that spell the units out.
*
* `src/wiki/gameReference.ts` is NOT the precedent for that: it pins en-US for
* the furnace-lot cost at :77 but interpolates the Town Store offer costs raw
* at :103, so the Wiki reference reads "1000 banked points" where the store
* panel now reads "1,000". That split is out of this module's reach -- the Wiki
* reference is generated prose owned by `src/wiki/gameReference.ts` -- and is
* recorded rather than cited as agreement.
*
* The practical hazard is a comma-decimal locale: a furnace plate reading
* "SCORE 24,000" is twenty-four thousand in en-US and twenty-four in de-DE.
*/
var POINTS = new Intl.NumberFormat("en-US");
function formatPoints(value) {
	return POINTS.format(value);
}

function asteroidMapInk(material) {
	switch (material) {
		case "crystal": return "#D8B4FE";
		case "ice": return "#A5F3FC";
		case "metal": return "#FDE68A";
		case "rubble": return "#FDBA74";
		case void 0: return PALETTE.ROID;
		default: throw new Error(`Unexpected asteroid material: ${material}`);
	}
}
/** Append screen-space paths so dense radar fields can batch a single stroke. */
function addResourceMapPath(ctx, kind, x, y, size, material) {
	const move = (a, b) => ctx.moveTo(x + a * size, y + b * size);
	const line = (a, b) => ctx.lineTo(x + a * size, y + b * size);
	switch (kind) {
		case "asteroid":
			move(-.95, -.25);
			line(-.5, -.9);
			line(.15, -1);
			line(.8, -.55);
			line(1, .15);
			line(.5, .85);
			line(-.25, 1);
			line(-.85, .5);
			ctx.closePath();
			if (size >= 3.5) {
				if (material === "ice") {
					move(-.35, -.5);
					line(0, -.05);
					line(-.25, .4);
					move(0, -.05);
					line(.45, -.25);
				} else if (material === "metal") {
					move(-.45, .25);
					line(.35, -.4);
					move(-.1, .55);
					line(.6, -.05);
				} else if (material === "crystal") {
					move(0, -.6);
					line(.3, 0);
					line(0, .6);
					line(-.3, 0);
					ctx.closePath();
				} else {
					move(-.45, -.25);
					line(-.1, -.4);
					line(.1, -.05);
					move(.25, .45);
					line(.55, .3);
				}
			}
			return;
		case "satellite":
			ctx.rect(x - size * .22, y - size * .4, size * .44, size * .8);
			ctx.rect(x - size, y - size * .65, size * .55, size * 1.3);
			ctx.rect(x + size * .45, y - size * .65, size * .55, size * 1.3);
			move(-1, 0);
			line(1, 0);
			move(0, -.4);
			line(0, -.9);
			line(.3, -1.1);
			return;
		case "nest":
			for (let spoke = 0; spoke < 8; spoke++) {
				const angle = spoke * Math.PI / 4;
				move(Math.cos(angle) * .28, Math.sin(angle) * .28);
				line(Math.cos(angle), Math.sin(angle));
			}
			for (const radius of [.55, .88]) {
				move(radius, 0);
				for (let spoke = 1; spoke <= 8; spoke++) {
					const angle = spoke * Math.PI / 4;
					const middle = angle - Math.PI / 8;
					ctx.quadraticCurveTo(x + Math.cos(middle) * size * radius * .65, y + Math.sin(middle) * size * radius * .65, x + Math.cos(angle) * size * radius, y + Math.sin(angle) * size * radius);
				}
			}
			return;
		case "wreckage":
			move(0, -1);
			line(.85, 0);
			line(0, 1);
			line(-.85, 0);
			ctx.closePath();
			return;
		case "shard":
			move(-.65, .7);
			line(-.3, -.45);
			line(.8, -1);
			line(.6, .4);
			line(-.1, .9);
			ctx.closePath();
			if (size >= 4) {
				move(-.1, .9);
				line(.2, -.25);
				line(.8, -1);
			}
			return;
		case "silk":
			for (const offset of [
				-.35,
				0,
				.35
			]) {
				move(-.7, offset - .35);
				ctx.quadraticCurveTo(x + size, y + (offset - .7) * size, x + size * .65, y + (offset + .15) * size);
				ctx.quadraticCurveTo(x - size * .4, y + (offset + .85) * size, x - size * .7, y + (offset - .35) * size);
			}
			return;
		case "boost_coupling":
			move(-.65, -.75);
			line(.65, -.75);
			line(.45, .35);
			line(-.45, .35);
			ctx.closePath();
			move(-.4, .35);
			line(0, 1.1);
			line(.4, .35);
			move(-.9, -.3);
			line(.9, -.3);
			return;
		case "survey_probe":
			move(0, -1);
			line(.55, 0);
			line(0, .8);
			line(-.55, 0);
			ctx.closePath();
			move(-1, -.55);
			line(-.7, 0);
			line(-1, .55);
			move(1, -.55);
			line(.7, 0);
			line(1, .55);
			return;
		case "resource_tap":
		case "points":
		case "tap":
			move(-.55, -.35);
			line(-.55, .6);
			line(0, .95);
			line(.55, .6);
			line(.55, -.35);
			ctx.closePath();
			move(-.25, -.35);
			line(-.25, -.9);
			line(.25, -.9);
			line(.25, -.35);
			move(-.55, .2);
			line(.55, .2);
			return;
		default: throw new Error(`Unexpected resource map icon: ${kind}`);
	}
}

/** One visual-only coarse patch. It never enters the gameplay contour cache. */
var SimpleScanTerrain = class {
	patch = null;
	reset() {
		this.patch = null;
	}
	draw(ctx, field, viewer, viewport, scale) {
		const halfWidth = viewport.width / (2 * scale);
		const halfHeight = viewport.height / (2 * scale);
		let patch = this.patch;
		let terrainBuilt = false;
		let terrainBuildMs = 0;
		if (!patch || patch.field !== field || Math.abs(viewer.x - patch.center.x) + halfWidth > patch.radius || Math.abs(viewer.y - patch.center.y) + halfHeight > patch.radius) {
			const started = performance.now();
			const radius = 2 ** Math.ceil(Math.log2(Math.max(SHIP_ABILITY.SCAN_RANGE * 1.5, halfWidth * 1.5, halfHeight * 1.5)));
			const center = {
				x: viewer.x,
				y: viewer.y
			};
			patch = {
				field,
				center,
				radius,
				levels: extractIsoContours(field, 32, TERRAIN.CONTOUR_INTERVAL * 4, {
					cx: center.x,
					cy: center.y,
					radius
				})
			};
			this.patch = patch;
			terrainBuilt = true;
			terrainBuildMs = performance.now() - started;
		}
		let terrainSegments = 0;
		ctx.strokeStyle = "#35515d";
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (const level of patch.levels) for (const segment of level.segments) {
			const ax = (segment.ax - viewer.x) * scale + viewport.width / 2;
			const ay = (segment.ay - viewer.y) * scale + viewport.height / 2;
			const bx = (segment.bx - viewer.x) * scale + viewport.width / 2;
			const by = (segment.by - viewer.y) * scale + viewport.height / 2;
			if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > viewport.width || Math.max(ay, by) < 0 || Math.min(ay, by) > viewport.height) continue;
			ctx.moveTo(ax, ay);
			ctx.lineTo(bx, by);
			terrainSegments++;
		}
		ctx.stroke();
		return {
			terrainBuilt,
			terrainBuildMs,
			terrainSegments,
			terrainSamples: terrainBuilt ? 1089 : 0
		};
	}
};

/** Paints live state into a caller-owned screen-sized surface, without manager globals. */
var SimpleScanRenderer = class {
	terrain = new SimpleScanTerrain();
	reset() {
		this.terrain.reset();
	}
	draw(ctx, view, scene) {
		ctx.save();
		try {
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = "source-over";
			ctx.setLineDash([]);
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.fillStyle = PALETTE.BG;
			ctx.fillRect(0, 0, view.viewport.width, view.viewport.height);
			const terrain = this.terrain.draw(ctx, scene.terrain, view.viewer, view.viewport, view.worldScale);
			const frame = new ScanFrame(ctx, view, scene);
			frame.draw();
			return {
				...terrain,
				...frame.counts,
				geometrySegments: terrain.terrainSegments + frame.geometrySegments
			};
		} finally {
			ctx.restore();
		}
	}
};
var ScanFrame = class {
	ctx;
	view;
	scene;
	counts = {
		visibleAsteroids: 0,
		visibleSpiders: 0,
		visibleMeteors: 0,
		visibleShots: 0,
		visibleLoot: 0,
		primitivePaths: 0,
		glyphPaths: 0
	};
	geometrySegments = 0;
	targets = /* @__PURE__ */ new Map();
	constructor(ctx, view, scene) {
		this.ctx = ctx;
		this.view = view;
		this.scene = scene;
	}
	at(position) {
		return {
			x: (position.x - this.view.viewer.x) * this.view.worldScale + this.view.viewport.width / 2,
			y: (position.y - this.view.viewer.y) * this.view.worldScale + this.view.viewport.height / 2
		};
	}
	visible(at, radius = 8) {
		return Number.isFinite(at.x) && Number.isFinite(at.y) && at.x + radius >= 0 && at.y + radius >= 0 && at.x - radius <= this.view.viewport.width && at.y - radius <= this.view.viewport.height;
	}
	line(a, b, ink, width = 1) {
		const { ctx } = this;
		if (Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > this.view.viewport.width || Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > this.view.viewport.height) return;
		ctx.strokeStyle = ink;
		ctx.lineWidth = width;
		ctx.beginPath();
		ctx.moveTo(a.x, a.y);
		ctx.lineTo(b.x, b.y);
		ctx.stroke();
		this.geometrySegments++;
		this.counts.primitivePaths++;
	}
	circle(at, radius, ink, width = 1) {
		if (!(radius > 0) || !this.visible(at, radius)) return;
		this.ctx.strokeStyle = ink;
		this.ctx.lineWidth = width;
		this.ctx.beginPath();
		this.ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
		this.ctx.stroke();
		this.counts.primitivePaths++;
	}
	label(text, at, ink) {
		if (!this.visible(at, 80)) return;
		this.ctx.font = "10px sans-serif";
		this.ctx.textAlign = "center";
		this.ctx.fillStyle = ink;
		this.ctx.fillText(text, at.x, at.y);
	}
	glyph(kind, at, size, ink, material) {
		this.ctx.strokeStyle = ink;
		this.ctx.lineWidth = 1.2;
		this.ctx.beginPath();
		addResourceMapPath(this.ctx, kind, at.x, at.y, size, material);
		this.ctx.stroke();
		this.counts.glyphPaths++;
	}
	draw() {
		this.travelAndTerrainCues();
		this.boundary();
		this.asteroids();
		this.spiders();
		this.campaign();
		this.resources();
		this.furnaces();
		this.players();
	}
	travelAndTerrainCues() {
		const { ctx, scene, view } = this;
		for (const waypoint of nearbyRouteWaypoints(scene.terrain, view.viewer)) {
			const at = this.at(waypoint.position);
			if (!this.visible(at)) continue;
			for (const side of [-1, 1]) {
				this.line({
					x: at.x + side * 4,
					y: at.y - 4
				}, {
					x: at.x + side * 7,
					y: at.y
				}, "#718c96");
				this.line({
					x: at.x + side * 7,
					y: at.y
				}, {
					x: at.x + side * 4,
					y: at.y + 4
				}, "#718c96");
			}
		}
		for (const bridge of scene.bridges) {
			const from = this.at(bridge.from), to = this.at(bridge.to);
			ctx.setLineDash(bridge.charged ? [] : [3, 4]);
			this.line(from, to, bridge.charged ? "#a4eeff" : "#738389", bridge.charged ? 2 : 1);
			ctx.setLineDash([]);
			if (bridge.charged) {
				this.circle(from, 5, "#a4eeff");
				this.label("3 · DRAFT", {
					x: from.x,
					y: from.y - 9
				}, "#a4eeff");
			}
		}
		for (const remains of scene.remains) {
			const at = this.at(remains.position);
			if (!this.visible(at)) continue;
			const nest = remains.kind === "nest-remains";
			this.line({
				x: at.x - 5,
				y: at.y + 3
			}, {
				x: at.x - 1,
				y: at.y
			}, "#687d88");
			this.line({
				x: at.x + 1,
				y: at.y
			}, {
				x: at.x + 5,
				y: at.y - 3
			}, "#687d88");
			if (nest) this.line({
				x: at.x - 4,
				y: at.y - 4
			}, {
				x: at.x + 4,
				y: at.y + 4
			}, "#687d88");
		}
		for (const animal of scene.rolyPolys) {
			const at = this.at(animal.position), r = Math.max(3, ROLY_POLY.radius * view.worldScale);
			if (!this.visible(at, r)) continue;
			ctx.strokeStyle = "#a6c5a8";
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.ellipse(at.x, at.y, r, r * (animal.phase === "walking" ? .65 : 1), 0, 0, Math.PI * 2);
			ctx.stroke();
			this.counts.primitivePaths++;
		}
		ctx.setLineDash([4, 3]);
		for (const reflector of COURT_REFLECTORS) {
			const a = this.at(reflector.start), b = this.at(reflector.end);
			this.line(a, b, "#88c9ef");
			this.circle(a, 2, "#88c9ef");
			this.circle(b, 2, "#88c9ef");
		}
		ctx.setLineDash([]);
	}
	boundary() {
		const center = this.at({
			x: WORLD_BOUNDARY.cx,
			y: WORLD_BOUNDARY.cy
		});
		const r = WORLD_BOUNDARY.radius * this.view.worldScale;
		const distance = Math.hypot(center.x - this.view.viewport.width / 2, center.y - this.view.viewport.height / 2);
		if (Math.abs(distance - r) <= Math.hypot(this.view.viewport.width, this.view.viewport.height) / 2 + 4) this.circle(center, r, "#ff986f", 2);
	}
	asteroids() {
		const { ctx, view, scene } = this;
		for (const rock of scene.roids) {
			this.targets.set(rock.id, rock.position);
			if (rock.health > 0) {
				if (rock.probe) this.probe(rock.probe, probePosition({
					position: rock.position,
					rotation: rock.angle
				}, rock.probe));
			}
			if (rock.health <= 0 || !isAsteroidLit(rock)) continue;
			const at = this.at(rock.position), r = Math.max(3.5, rock.r * view.worldScale);
			if (!Number.isFinite(r) || !this.visible(at, r)) continue;
			this.counts.visibleAsteroids++;
			this.glyph("asteroid", at, r, asteroidMapInk(rock.material), rock.material);
			if (rock.phenomenon?.kind === "reflective") this.line({
				x: at.x - r / 2,
				y: at.y + r / 2
			}, {
				x: at.x + r / 2,
				y: at.y - r / 2
			}, "#ffffff");
			if (rock.surge === true) {
				this.circle(at, r + 3, PALETTE.SURGE);
				this.circle(at, r + 6, PALETTE.SURGE);
			}
			if (rock.contourRider) this.circle(at, r + 3, "#a4eeff");
			if (rock.supply) this.label(`SUPPLY ${rock.supply.value}`, {
				x: at.x,
				y: at.y - r - 4
			}, "#78dddc");
			if (rock.glowtoy) {
				this.circle(at, r + 2 + rock.glowtoy.charge * 4, "#a2ffcf");
				if (!rock.glowtoy.cacheRevealed && rock.glowtoy.charge >= .7) {
					ctx.setLineDash([2, 5]);
					this.line(at, this.at(rock.glowtoy.cachePosition), "#a2ffcf");
					ctx.setLineDash([]);
				}
			}
			if (rock.boost) {
				const end = {
					x: at.x + Math.cos(rock.boost.angle) * (r + 9),
					y: at.y - Math.sin(rock.boost.angle) * (r + 9)
				};
				this.line(at, end, rock.boost.phase === "burning" ? "#ffad72" : "#78dddc", 2);
				this.circle(end, 2, "#ffad72");
			}
		}
		for (const warning of scene.recovery) {
			const at = this.at(warning.position), r = Math.max(5, warning.size * view.worldScale);
			if (!this.visible(at, r)) continue;
			ctx.setLineDash([4, 3]);
			this.circle(at, r + 3, "#ffc477", 2);
			ctx.setLineDash([]);
			this.label(`REFORMING ${Math.max(0, Math.ceil((warning.recoverAt - view.serverNow) / 1e3))}s`, {
				x: at.x,
				y: at.y - r - 6
			}, "#ffc477");
		}
	}
	probe(probe, position) {
		if (probe.health <= 0) return;
		const at = this.at(position);
		const range = SURVEY_PROBE.RANGE * this.view.worldScale;
		if (!this.visible(at, range)) return;
		const ink = probe.expiresAt - this.view.serverNow <= SURVEY_PROBE.WARNING_MS ? "#ffad72" : "#67e8f9";
		const phase = Math.max(0, this.view.serverNow - probe.attachedAt) % SURVEY_PROBE.PULSE_MS / SURVEY_PROBE.PULSE_MS;
		this.ctx.globalAlpha = .25 * (1 - phase);
		this.circle(at, range * phase, ink);
		this.ctx.globalAlpha = 1;
		if (this.visible(at)) {
			this.glyph("survey_probe", at, 4, ink);
			this.health(at, 5, probe.health, probe.maxHealth, ink);
		}
	}
	health(at, r, health, max, ink) {
		if (!(max > 0)) return;
		this.line({
			x: at.x - r,
			y: at.y - r - 4
		}, {
			x: at.x + r,
			y: at.y - r - 4
		}, "#35404d", 2);
		this.line({
			x: at.x - r,
			y: at.y - r - 4
		}, {
			x: at.x - r + 2 * r * Math.max(0, Math.min(1, health / max)),
			y: at.y - r - 4
		}, ink, 2);
	}
	spiders() {
		for (const spider of this.scene.spiders.spiders) {
			this.targets.set(spider.id, spider.position);
			if (spider.health <= 0) continue;
			const at = this.at(spider.position), r = Math.max(4, spiderHitRadius(spider.id) * this.view.worldScale);
			if (this.visible(at, r + 8)) {
				this.counts.visibleSpiders++;
				const warning = spider.phase === "hunting" || spider.crawler?.phase === "winding" || spider.crawler?.phase === "lunging";
				const ink = warning ? "#ff6075" : spider.crawler ? "#bd8291" : "#d04c66";
				this.circle(at, r, ink, 1.5);
				for (const side of [-1, 1]) this.line({
					x: at.x - r,
					y: at.y + side * r
				}, {
					x: at.x + r,
					y: at.y - side * r
				}, ink);
				this.line(at, {
					x: at.x + Math.cos(spider.angle) * (r + (warning ? 8 : 3)),
					y: at.y + Math.sin(spider.angle) * (r + (warning ? 8 : 3))
				}, ink, 2);
				if (spider.health < spider.maxHealth) this.health(at, r, spider.health, spider.maxHealth, ink);
			}
			if (spider.probe) this.probe(spider.probe, probePosition(spider, spider.probe));
		}
	}
	campaign() {
		const campaign = this.scene.campaign;
		if (!campaign) return;
		for (const hive of campaign.hives) {
			this.targets.set(hive.id, hive.position);
			const at = this.at(hive.position), r = Math.max(8, QUEEN_COMBAT.radius * this.view.worldScale);
			if (hive.clearedAt === null && this.visible(at, r)) {
				const ink = hive.shieldOpen ? "#ffad72" : "#af97ef";
				this.circle(at, r, ink, 2);
				this.circle(at, r * .65, ink);
				this.health(at, r, hive.queenHealth, COOPERATIVE.queenHealth, ink);
				this.label(hive.shieldOpen ? "QUEEN EXPOSED" : "QUEEN SHIELDED", {
					x: at.x,
					y: at.y + r + 12
				}, ink);
			} else if (hive.clearedAt !== null && hive.commissionedAt === null && this.visible(at, r)) {
				this.glyph("wreckage", at, r, "#78dddc");
				this.label(`RESTORE ${hive.restoredValue}/${COOPERATIVE.restoreValue}`, {
					x: at.x,
					y: at.y + r + 12
				}, "#78dddc");
			}
			for (let i = 0; i < hive.sacs.length; i++) {
				const health = hive.sacs[i] ?? 0;
				if (health <= 0) continue;
				const sac = this.at(sacPosition(hive.position, i, hive.sacs.length));
				const radius = Math.max(4, 34 * this.view.worldScale);
				if (!this.visible(sac, radius)) continue;
				this.circle(sac, radius, "#d4db8d");
				this.health(sac, radius, health, COOPERATIVE.sacHealth, "#d4db8d");
			}
			if (hive.sacDeadline !== null && this.visible(at, r)) this.label(`SACS ${Math.max(0, Math.ceil((hive.sacDeadline - this.view.serverNow) / 1e3))}s`, {
				x: at.x,
				y: at.y + r + 24
			}, "#d4db8d");
		}
		for (const meteor of campaign.meteors) {
			const at = this.at(meteor.position), r = Math.max(4, 16 * this.view.worldScale);
			if (!this.visible(at, r)) continue;
			this.counts.visibleMeteors++;
			this.circle(at, r, "#ffad72", 2);
			this.line({
				x: at.x - r / 2,
				y: at.y - r / 2
			}, {
				x: at.x + r / 2,
				y: at.y + r / 2
			}, "#ffad72");
		}
	}
	resources() {
		const { scene, view } = this;
		if (scene.lootBlast !== null) this.circle(this.at(scene.lootBlast.position), scene.lootBlast.radius * view.worldScale, PALETTE.DANGER, 2);
		for (const drop of scene.loot) {
			const at = this.at(drop.position), r = Math.max(drop.kind === "shard" || drop.kind === "points" || drop.kind === "silk" ? 2.5 : 5, drop.radius * view.worldScale);
			if (!this.visible(at, r)) continue;
			this.counts.visibleLoot++;
			this.glyph(drop.kind, at, r, PALETTE.LOOT);
			if (drop.kind !== "shard" && drop.kind !== "points" && drop.kind !== "silk") this.label(drop.kind.replaceAll("_", " ").toUpperCase(), {
				x: at.x,
				y: at.y + r + 10
			}, PALETTE.LOOT);
		}
		for (const pickup of scene.pickups) {
			if (pickup.health <= 0 || pickup.state !== "loose" && pickup.state !== "orbiting") continue;
			const at = this.at(pickup.position), r = Math.max(4, pickup.radius * view.worldScale);
			if (!this.visible(at, r)) continue;
			this.glyph("satellite", at, r, pickup.color || "#8bc7ef");
			if (pickup.state === "orbiting") this.circle(at, r + 2, "#78dddc");
			if (pickup.health < pickup.maxHealth) this.health(at, r, pickup.health, pickup.maxHealth, "#78dddc");
		}
	}
	route(points, ink) {
		for (let i = 1; i < points.length; i++) {
			const previous = points[i - 1], current = points[i];
			if (previous && current) this.line(this.at(previous), this.at(current), ink);
		}
	}
	furnaces() {
		const { scene, view, ctx } = this;
		const reach = Math.hypot(view.viewport.width, view.viewport.height) / (2 * view.worldScale) + 300;
		const nearby = scene.furnaces.nearby(view.viewer, reach);
		for (const furnace of nearby) {
			const cell = explorationCellAt(furnace.position);
			if (cell === null || !isCellExplored(scene.exploration, cell)) continue;
			const at = this.at(furnace.position), r = Math.max(6, furnace.radius * view.worldScale);
			if (!this.visible(at, r)) continue;
			this.route(furnace.id.startsWith("frontier:") ? pipeToTownSquare(furnace.id) : pipeHopToParent(furnace.id), "#745b43");
			this.circle(at, r, "#ffb966", 2);
			this.circle(at, r * .35, "#ffb966");
			this.label(`${furnace.name} · ${furnace.id === TOWN_HEARTH.id ? "STORE" : "DELIVERY"}`, {
				x: at.x,
				y: at.y + r + 12
			}, "#ffb966");
		}
		for (const lot of CIVIC_LOTS) {
			if (scene.furnaces.isLit(lot.id)) continue;
			const at = this.at(lot.position), r = Math.max(6, lot.radius * view.worldScale);
			if (!this.visible(at, r)) continue;
			ctx.setLineDash([4, 3]);
			this.circle(at, r, "#86766b");
			ctx.setLineDash([]);
			this.label(`${lot.name} · SCORE ${formatPoints(lot.cost)}`, {
				x: at.x,
				y: at.y + r + 12
			}, "#b7a492");
		}
	}
	players() {
		const { scene, view, ctx } = this;
		for (const player of scene.players) {
			const ship = player.ship, at = this.at(ship.position);
			const r = Math.max(player.id === scene.localPlayer.id ? 6 : 4, ship.r * view.worldScale);
			const alive = !ship.exploding && ship.health > 0;
			if (alive && ship.kitId === "scout" && ship.abilityActiveFrames > 0) {
				const elapsed = Math.max(0, SHIP_ABILITY.SCAN_FRAMES - ship.abilityActiveFrames);
				const pulseFrames = SHIP_ABILITY.SCAN_FRAMES / SHIP_ABILITY.SCAN_PULSES;
				for (let pulse = 0; pulse < SHIP_ABILITY.SCAN_PULSES; pulse++) {
					const progress = (elapsed - pulse * pulseFrames) / pulseFrames;
					if (progress < 0 || progress >= 1) continue;
					const inner = ship.r * view.worldScale;
					const radius = inner + (loadoutScanReach(ship) * view.worldScale - inner) * progress;
					ctx.globalAlpha = .5 * (progress <= .75 ? 1 : (1 - progress) / .25);
					this.circle(at, radius, "#67e8f9", 2);
					ctx.globalAlpha = 1;
				}
			}
			if (ship.utilityFlight) {
				const tip = this.at(ship.utilityFlight.position);
				if (ship.utilityFlight.kind === "tow") this.line(at, tip, PALETTE.LOOT);
				if (this.visible(tip)) this.glyph(ship.utilityFlight.kind === "probe" ? "survey_probe" : "wreckage", tip, 4, "#67e8f9");
			}
			if (ship.harpoonTargetId) {
				const target = this.targets.get(ship.harpoonTargetId) ?? ship.harpoonLatchPos;
				if (target) {
					ctx.setLineDash([3, 3]);
					const tip = this.at(target);
					this.line(at, tip, PALETTE.LOOT);
					ctx.setLineDash([]);
					this.circle(tip, 2, PALETTE.LASER_LOCAL);
				}
			}
			if (ship.furnaceTransit) this.route(planFurnaceRoute(ship.furnaceTransit.sourceId, ship.furnaceTransit.destinationId), "#ffad72");
			if (this.visible(at, r + 10)) {
				if (ship.exploding) this.circle(at, r * 1.5, "#ffad72");
				if (alive && (ship.blinkCount <= 0 || ship.blinkOn)) {
					const cos = Math.cos(ship.angle), sin = -Math.sin(ship.angle);
					const nose = {
						x: at.x + cos * r,
						y: at.y + sin * r
					};
					const left = {
						x: at.x - cos * r - sin * r * .7,
						y: at.y - sin * r + cos * r * .7
					};
					const right = {
						x: at.x - cos * r + sin * r * .7,
						y: at.y - sin * r - cos * r * .7
					};
					this.line(nose, left, player.color, 1.5);
					this.line(left, right, player.color, 1.5);
					this.line(right, nose, player.color, 1.5);
					if (ship.kitId === "hauler") this.line(left, {
						x: at.x + sin * r * .7,
						y: at.y - cos * r * .7
					}, player.color);
					if (ship.thrusting) this.line({
						x: at.x - cos * r,
						y: at.y - sin * r
					}, {
						x: at.x - cos * r * 1.8,
						y: at.y - sin * r * 1.8
					}, "#ffad72");
					this.health(at, r, ship.health, ship.maxHealth, player.color);
					if (ship.weaponChargeFrames > 0 || ship.weaponChargeStartedAt !== null) this.circle(at, r + 4, PALETTE.LASER_LOCAL);
					if (ship.navigationAssistFrames > 0 || ship.contourLock) this.circle(at, r + 6, "#a4eeff");
					const cargo = player.cargo / cargoCapacity(ship.kitId);
					if (cargo > 0) this.line({
						x: at.x - r,
						y: at.y + r + 3
					}, {
						x: at.x - r + 2 * r * Math.min(1, cargo),
						y: at.y + r + 3
					}, PALETTE.LOOT, 2);
					if (cargo >= 1) this.label("CARGO FULL", {
						x: at.x,
						y: at.y + r + 13
					}, PALETTE.LOOT);
					if (player.id !== scene.localPlayer.id) this.label(player.name, {
						x: at.x,
						y: at.y + r + 24
					}, player.color);
				}
			}
			if (player.id === scene.localPlayer.id || alive) for (const shot of ship.lasers) {
				if (shot.explodeTime !== 0 || shot.hasExploded) continue;
				const tip = this.at(shot.position);
				if (!this.visible(tip)) continue;
				this.counts.visibleShots++;
				const magnitude = Math.hypot(shot.velocity.x, shot.velocity.y) || 1;
				this.line(tip, {
					x: tip.x - shot.velocity.x / magnitude * 5,
					y: tip.y - shot.velocity.y / magnitude * 5
				}, laserBoltColor(PALETTE.LASER_LOCAL, shot.bounceCount), 2);
			}
			if (ship.downedUntil) {
				const beacon = this.at(ship.position);
				beacon.x = Math.max(20, Math.min(view.viewport.width - 20, beacon.x));
				beacon.y = Math.max(20, Math.min(view.viewport.height - 20, beacon.y));
				const ink = "#ffbd69";
				this.circle(beacon, 7, ink, 2);
				this.line({
					x: beacon.x - 4,
					y: beacon.y
				}, {
					x: beacon.x + 4,
					y: beacon.y
				}, ink);
				this.label(`${player.name} · RESCUE`, {
					x: beacon.x,
					y: beacon.y + 17
				}, ink);
			}
		}
	}
};

var MAX_ERROR_TEXT = 2048;
function boundedText(value, max = MAX_ERROR_TEXT) {
	return Array.from(value.replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/gu, "$1"), (character) => {
		const code = character.codePointAt(0) ?? 0;
		return code <= 31 || code >= 127 && code <= 159 ? " " : character;
	}).join("").slice(0, max);
}
/** How many `cause` links (and `AggregateError` members) a diagnostic error keeps. */
var MAX_ERROR_CAUSE_DEPTH = 4;
var MAX_AGGREGATE_ERRORS = 8;
function isInstanceOf(value, ctor) {
	try {
		return value instanceof ctor;
	} catch {
		return false;
	}
}
function isErrorInstance(value) {
	return isInstanceOf(value, Error);
}
function readErrorProperty(value, key) {
	try {
		return value[key];
	} catch {
		return;
	}
}
function readBoundedAggregateMembers(rawErrors, depth) {
	if (!Array.isArray(rawErrors)) return;
	const rawLength = readErrorProperty(rawErrors, "length");
	const count = typeof rawLength === "number" && Number.isFinite(rawLength) && rawLength > 0 ? Math.min(Math.floor(rawLength), MAX_AGGREGATE_ERRORS) : 0;
	const members = [];
	for (let index = 0; index < count; index++) {
		const member = readErrorProperty(rawErrors, String(index));
		members.push(boundedDiagnosticError(member, "Unknown error", depth + 1));
	}
	return members;
}
/**
* Preserve a useful error, its `cause` chain and `AggregateError` members
* without serializing arbitrary rejected objects or URL secrets.
*/
function boundedDiagnosticError(value, fallback, depth = 0) {
	if (!isErrorInstance(value)) {
		const raw = typeof value === "string" ? boundedText(value) : "";
		return new Error(raw.trim().length > 0 ? raw : boundedText(fallback));
	}
	const rawCause = readErrorProperty(value, "cause");
	const options = rawCause !== void 0 && depth < MAX_ERROR_CAUSE_DEPTH ? { cause: boundedDiagnosticError(rawCause, "Unknown cause", depth + 1) } : {};
	const rawMessage = readErrorProperty(value, "message");
	const trimmedMessage = typeof rawMessage === "string" ? boundedText(rawMessage) : "";
	const message = trimmedMessage.trim().length > 0 ? trimmedMessage : boundedText(fallback);
	const members = readBoundedAggregateMembers(isInstanceOf(value, AggregateError) && depth < MAX_ERROR_CAUSE_DEPTH ? readErrorProperty(value, "errors") : void 0, depth);
	const error = members !== void 0 ? new AggregateError(members, message, options) : new Error(message, options);
	const rawName = readErrorProperty(value, "name");
	error.name = boundedText(typeof rawName === "string" && rawName.length > 0 ? rawName : "Error", 128);
	const rawStack = readErrorProperty(value, "stack");
	if (typeof rawStack === "string" && rawStack.length > 0) error.stack = boundedText(rawStack);
	const rawCode = readErrorProperty(value, "code");
	if (typeof rawCode === "string" && rawCode.length > 0) Object.assign(error, { code: boundedText(rawCode, 128) });
	return error;
}

/**
* Render-scale governor for the world canvas. It starts at the device's capped
* pixel ratio and steps down one level (… → 1.5 → 1.25 → 1.0) when a window of
* frames runs long, and back up only after a sustained run of fast windows. It
* scales only the offscreen scene target: the world canvas backbuffer stays at
* the capped ratio, so a step never reallocates it, and the HUD canvas never
* changes resolution with it, so text stays crisp. A diagnostic `renderDpr` holds it
* at that ratio, so a comparison or a capture never changes resolution midway.
*/
var GOVERNOR_TUNING = {
	/** Highest backing ratio any device renders the world at. */
	dprCap: 2,
	steps: [
		1.5,
		1.25,
		1
	],
	windowFrames: 45,
	/** Step down when a window's mean frame interval exceeds this. */
	slowMs: 21,
	/** Step up only after this many consecutive windows under `fastMs`. */
	fastMs: 15,
	fastWindows: 6
};
var QualityGovernor = class {
	levels = [1];
	level = 0;
	windowTotal = 0;
	windowCount = 0;
	fastStreak = 0;
	/** Reset for a device pixel ratio, or hold at it when `fixed`. */
	configure(devicePixelRatio, fixed) {
		const top = Math.max(1, Math.min(devicePixelRatio, GOVERNOR_TUNING.dprCap));
		const levels = [top];
		if (!fixed) {
			for (const step of GOVERNOR_TUNING.steps) if (step < top - 1e-6) levels.push(step);
		}
		this.levels = levels;
		this.level = 0;
		this.windowTotal = 0;
		this.windowCount = 0;
		this.fastStreak = 0;
	}
	/** The capped device pixel ratio: the backbuffer ratio every step renders into. */
	top() {
		return this.levels[0] ?? 1;
	}
	scale() {
		return this.levels[this.level] ?? 1;
	}
	/** Feed one frame interval; returns true when the render scale changed. */
	observe(frameMs) {
		if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) return false;
		this.windowTotal += frameMs;
		this.windowCount += 1;
		if (this.windowCount < GOVERNOR_TUNING.windowFrames) return false;
		const mean = this.windowTotal / this.windowCount;
		this.windowTotal = 0;
		this.windowCount = 0;
		if (mean > GOVERNOR_TUNING.slowMs && this.level < this.levels.length - 1) {
			this.level += 1;
			this.fastStreak = 0;
			return true;
		}
		if (mean < GOVERNOR_TUNING.fastMs) {
			this.fastStreak += 1;
			if (this.fastStreak >= GOVERNOR_TUNING.fastWindows && this.level > 0) {
				this.level -= 1;
				this.fastStreak = 0;
				return true;
			}
		} else this.fastStreak = 0;
		return false;
	}
};

/**
* Owns the world backend: the WebGL2 scene renderer on the world canvas, or the
* Canvas 2D twin painting the same scene into the HUD canvas when WebGL2 is
* missing, forced off (`?worldRenderer=canvas2d`) or its context is lost. A lost
* context switches to the twin on the next frame and a restored one switches
* back, without a reload and without a second animation loop: the game's own
* EventLoop frame calls `present` either way.
*/
/** Particle caps: phones keep fewer live sparks than desktops. */
var PARTICLE_CAPS = {
	desktop: 3e3,
	phone: 1800
};
/** MSAA only pays off when the world's backbuffer ratio is below this. */
var MSAA_BELOW_DPR = 1.5;
var MSAA_SAMPLES = 4;
function sceneCapacity(phone) {
	return {
		meshes: 512,
		rocks: 768,
		floorLines: 6144,
		lines: 1536,
		ribbonSegments: 2048,
		particles: phone ? PARTICLE_CAPS.phone : PARTICLE_CAPS.desktop
	};
}
/** `?worldRenderer=canvas2d` forces the 2D twin for diagnostics and fallback checks. */
function forcedWorldBackend(search) {
	return new URLSearchParams(search).get("worldRenderer") === "canvas2d" ? "canvas2d" : null;
}
var WorldRenderer = class {
	frame;
	twin = new CanvasSceneRenderer();
	governor = new QualityGovernor();
	gl = null;
	canvas = null;
	phone;
	contextLost = false;
	losses = 0;
	restores = 0;
	cssWidth = 1;
	cssHeight = 1;
	devicePixelRatio = 1;
	fixedScale = false;
	lastPresentAt = null;
	lastBackend = "canvas2d";
	/** Rows the frame had no room for, summed over every presented frame. */
	dropped = {
		meshes: 0,
		rocks: 0,
		lines: 0,
		ribbons: 0
	};
	droppedReported = false;
	/** Whether the programs have been drawn once at a real size (see `warmOnce`). */
	warmed = false;
	onLost = (event) => {
		event.preventDefault();
		this.contextLost = true;
		this.losses += 1;
		logger.warn("RENDER", "WebGL2 context lost; painting the world with the Canvas 2D twin");
	};
	onRestored = () => {
		this.restores += 1;
		this.gl?.destroy();
		this.gl = null;
		this.contextLost = false;
		this.warmed = false;
		this.frame.particles.clear();
		this.createGl();
	};
	constructor(phone) {
		this.phone = phone;
		this.frame = new SceneFrame(sceneCapacity(phone));
	}
	/** Attach to the world canvas; `null` (or a forced twin) paints into the HUD canvas instead. */
	attach(canvas, forced) {
		this.canvas = canvas;
		if (!canvas || forced === "canvas2d") return;
		canvas.addEventListener("webglcontextlost", this.onLost);
		canvas.addEventListener("webglcontextrestored", this.onRestored);
		this.createGl();
	}
	createGl() {
		if (!this.canvas) return;
		try {
			this.gl = GlSceneRenderer.create(this.canvas, this.frame.capacity);
			this.configureTargets();
			this.warmOnce();
		} catch (error) {
			this.gl = null;
			logger.error("RENDER", "WebGL2 world renderer unavailable; using the Canvas 2D twin", boundedDiagnosticError(error, "Unknown browser failure"));
		}
	}
	/** `fixedScale` holds the render scale at `devicePixelRatio` whatever the frame rate. */
	resize(cssWidth, cssHeight, devicePixelRatio, fixedScale) {
		this.cssWidth = cssWidth;
		this.cssHeight = cssHeight;
		if (devicePixelRatio !== this.devicePixelRatio || fixedScale !== this.fixedScale) {
			this.devicePixelRatio = devicePixelRatio;
			this.fixedScale = fixedScale;
			this.governor.configure(devicePixelRatio, fixedScale);
		}
		if (this.canvas) {
			const width = `${cssWidth}px`;
			const height = `${cssHeight}px`;
			if (this.canvas.style.width !== width) this.canvas.style.width = width;
			if (this.canvas.style.height !== height) this.canvas.style.height = height;
		}
		this.configureTargets();
		this.warmOnce();
	}
	/**
	* Once the canvas has its real size (at boot, while the title is up), draw every program
	* once so the driver compiles them then: a software GPU otherwise stalls the title launch
	* for a second on play's first full frame.
	*/
	warmOnce() {
		if (this.warmed || !this.gl || this.contextLost || this.cssWidth <= 1 || this.cssHeight <= 1) return;
		this.warmed = true;
		this.frame.begin({
			centerX: 0,
			centerY: 0,
			zoom: 1,
			width: this.cssWidth,
			height: this.cssHeight
		}, 0);
		this.gl.warm(this.frame, this.governor.scale());
	}
	configureTargets() {
		if (!this.gl || this.contextLost) return;
		const top = this.governor.top();
		this.gl.configure({
			width: Math.max(1, Math.round(this.cssWidth * top)),
			height: Math.max(1, Math.round(this.cssHeight * top)),
			sceneScale: this.governor.scale() / top,
			samples: !this.phone && top < MSAA_BELOW_DPR ? MSAA_SAMPLES : 0,
			bloomDivisor: this.phone ? 4 : 2
		});
	}
	/**
	* Paint the built frame. With WebGL2 the HUD canvas is cleared to transparent;
	* with the twin the scene is painted opaque into the HUD canvas.
	*/
	present(hud, hudPixelRatio, now) {
		const interval = this.lastPresentAt === null ? 0 : now - this.lastPresentAt;
		this.lastPresentAt = now;
		this.countDroppedRows();
		const gl = this.gl;
		if (gl && !this.contextLost && !gl.isContextLost()) {
			if (this.governor.observe(interval)) this.configureTargets();
			gl.render(this.frame, this.governor.scale());
			hud.save();
			hud.setTransform(1, 0, 0, 1, 0, 0);
			hud.clearRect(0, 0, Math.round(this.cssWidth * hudPixelRatio), Math.round(this.cssHeight * hudPixelRatio));
			hud.restore();
			this.lastBackend = "webgl2";
			return "webgl2";
		}
		this.twin.render(hud, this.frame, hudPixelRatio);
		this.lastBackend = "canvas2d";
		return "canvas2d";
	}
	/**
	* A full frame drops entities rather than overrunning its buffers. That is a
	* capacity bug, not a quality choice, so the first one in a session is an error.
	*/
	countDroppedRows() {
		const frame = this.frame;
		if (frame.droppedMeshes + frame.droppedRocks + frame.droppedLines + frame.droppedRibbons === 0) return;
		this.dropped.meshes += frame.droppedMeshes;
		this.dropped.rocks += frame.droppedRocks;
		this.dropped.lines += frame.droppedLines;
		this.dropped.ribbons += frame.droppedRibbons;
		if (this.droppedReported) return;
		this.droppedReported = true;
		logger.error("RENDER", "Scene frame full; entities were left out of the drawn world", void 0, {
			droppedMeshes: frame.droppedMeshes,
			droppedRocks: frame.droppedRocks,
			droppedLines: frame.droppedLines,
			droppedRibbons: frame.droppedRibbons,
			capacity: { ...frame.capacity }
		});
	}
	backend() {
		return this.lastBackend;
	}
	diagnostics() {
		return {
			backend: this.lastBackend,
			renderScale: this.governor.scale(),
			contextLosses: this.losses,
			contextRestores: this.restores,
			gl: this.gl?.stats() ?? null,
			particles: this.frame.particles.liveCount(this.frame.time),
			particleCap: this.frame.capacity.particles,
			droppedRows: { ...this.dropped }
		};
	}
	destroy() {
		if (this.canvas) {
			this.canvas.removeEventListener("webglcontextlost", this.onLost);
			this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
		}
		this.gl?.destroy();
		this.gl = null;
		this.canvas = null;
		this.contextLost = false;
		this.lastPresentAt = null;
	}
};

/** Time constants for the camera easing out to a wide view and back to flight. */
var CAMERA_ZOOM_OUT_SECONDS = .14;
var CAMERA_ZOOM_IN_SECONDS = .2;
var SIMPLE_SCAN_MAX_PIXELS = 1e6;
var SIMPLE_SCAN_MAX_DIMENSION = 1536;
var SIMPLE_SCAN_DPR = .75;
/** Canvas DOM, viewport, and world/screen mapping. Scene composition lives in `canvas.ts`
* so entity/HUD painters can import this module without forming an import cycle. */
var CanvasManager = class {
	canvas = null;
	context = null;
	resizeHandler = null;
	resizeFrame = null;
	stopDevicePixelRatioWatcher = null;
	viewport = {
		width: 1,
		height: 1
	};
	devicePixelRatio = 1;
	zoom = 1;
	/** The camera's speed zoom; times the Scan zoom it gives what the world is drawn at. */
	cameraZoom = 1;
	zoomUpdatedAt = null;
	screenViewport = {
		width: 1,
		height: 1
	};
	worldLayersZoomed = false;
	world = null;
	camera = new PresentationCamera();
	/** Local ship minus camera center, in world units: overlay painters add it. */
	cameraOffset = {
		x: 0,
		y: 0
	};
	cameraUpdatedAt = null;
	/**
	* The title launch's camera while its dive reveals play (`StageLanding`): where the local
	* ship's point lands on screen and at what scale. Play's own camera keeps running under it
	* (the arrival the launch lands on reads that), and takes over when the launch clears this.
	*/
	launchView = null;
	inputMediaQueries = [];
	scanDetail = {
		mode: "full",
		reason: "default-full"
	};
	scanHints = {
		deviceMemory: "unknown",
		hardwareConcurrency: "unknown"
	};
	simpleScanActive = false;
	deviceCategory = "unknown";
	touchControls = false;
	simpleScanRenderer = new SimpleScanRenderer();
	simpleScanLastStats = null;
	publishGeometry;
	initialize(canvas, publishGeometry, worldCanvas = null) {
		if (this.canvas) this.destroy();
		if (!canvas) throw new Error("The game canvas is missing.");
		this.canvas = canvas;
		this.publishGeometry = publishGeometry;
		const memory = "deviceMemory" in navigator && typeof navigator.deviceMemory === "number" ? navigator.deviceMemory : null;
		const cores = navigator.hardwareConcurrency;
		this.scanHints = {
			deviceMemory: memory ?? "unknown",
			hardwareConcurrency: cores || "unknown"
		};
		const deviceHints = {
			userAgent: navigator.userAgent,
			coarsePointer: window.matchMedia("(pointer: coarse)").matches,
			deviceMemory: memory,
			hardwareConcurrency: cores
		};
		this.deviceCategory = classifyDevice(deviceHints);
		this.scanDetail = resolveScanDetail(window.location.search, deviceHints);
		this.context = canvas.getContext("2d", { alpha: worldCanvas !== null });
		if (!this.context) {
			this.destroy();
			throw new Error("A canvas rendering context is unavailable.");
		}
		const forced = forcedWorldBackend(window.location.search);
		this.world = new WorldRenderer(deviceHints.coarsePointer);
		this.world.attach(worldCanvas, forced);
		this.camera.reset();
		this.camera.setMotionAllowed(cameraMotionAllowed());
		this.resizeHandler = () => {
			if (this.resizeFrame !== null) return;
			if (typeof window.requestAnimationFrame !== "function") {
				this.handleCanvasResize();
				return;
			}
			this.resizeFrame = window.requestAnimationFrame(() => {
				this.resizeFrame = null;
				this.handleCanvasResize();
			});
		};
		window.addEventListener("resize", this.resizeHandler);
		window.visualViewport?.addEventListener("resize", this.resizeHandler);
		window.visualViewport?.addEventListener("scroll", this.resizeHandler);
		const onResize = this.resizeHandler;
		this.inputMediaQueries = ["(pointer: coarse)", "(hover: none)"].map((query) => {
			const media = window.matchMedia(query);
			media.addEventListener("change", onResize);
			return media;
		});
		this.stopDevicePixelRatioWatcher = watchDevicePixelRatio(() => {
			this.handleCanvasResize();
		});
		this.handleCanvasResize();
		clientPerformance.setRendererObservation(worldCanvas !== null && forced === null ? "webgl2" : "canvas", () => ({
			backend: this.getRendererBackend(),
			gpuStats: this.world?.diagnostics().gl ?? null,
			droppedRows: this.world?.diagnostics().droppedRows ?? null
		}));
	}
	viewportSize() {
		const vv = window.visualViewport;
		return {
			width: Math.max(1, Math.round(vv?.width ?? window.innerWidth)),
			height: Math.max(1, Math.round(vv?.height ?? window.innerHeight))
		};
	}
	currentDevicePixelRatio() {
		const dpr = window.devicePixelRatio;
		return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
	}
	applyViewportSize() {
		if (!this.canvas) return false;
		const { width, height } = this.viewportSize();
		const deviceDpr = this.currentDevicePixelRatio();
		const touchControls = shouldUseTouchControls();
		this.touchControls = touchControls;
		const quality = configureRenderQuality(window.location.search, qualityAudience(this.deviceCategory, touchControls));
		const flightDpr = quality.maxDpr === "native" ? deviceDpr : Math.min(deviceDpr, quality.maxDpr);
		const dpr = this.simpleScanActive ? Math.min(flightDpr, SIMPLE_SCAN_DPR, Math.sqrt(SIMPLE_SCAN_MAX_PIXELS / (width * height)), SIMPLE_SCAN_MAX_DIMENSION / Math.max(width, height)) : flightDpr;
		const backingWidth = Math.max(1, this.simpleScanActive ? Math.floor(width * dpr) : Math.round(width * dpr));
		const backingHeight = Math.max(1, this.simpleScanActive ? Math.floor(height * dpr) : Math.round(height * dpr));
		const backingSizeChanged = this.canvas.width !== backingWidth || this.canvas.height !== backingHeight;
		const devicePixelRatioChanged = this.devicePixelRatio !== dpr;
		this.viewport.width = width;
		this.viewport.height = height;
		this.syncPlayfieldChrome(width, height, refreshHudLayoutForCanvas(this.viewport), touchControls);
		resizeBitmap(this.canvas, backingWidth, backingHeight, "playfield");
		const cssWidth = `${width}px`;
		const cssHeight = `${height}px`;
		if (this.canvas.style.width !== cssWidth) this.canvas.style.width = cssWidth;
		if (this.canvas.style.height !== cssHeight) this.canvas.style.height = cssHeight;
		this.world?.resize(width, height, Math.min(deviceDpr, flightDpr), quality.source === "diagnostic");
		if (backingSizeChanged || devicePixelRatioChanged) this.restorePresentationContext();
		this.devicePixelRatio = dpr;
		clientPerformance.setGraphicsSettings({
			deviceDpr,
			flightEffectiveDpr: flightDpr,
			maxDpr: quality.maxDpr,
			source: quality.source,
			touchControls,
			cssWidth: width,
			cssHeight: height,
			flightBackingWidth: Math.max(1, Math.round(width * flightDpr)),
			flightBackingHeight: Math.max(1, Math.round(height * flightDpr)),
			scanDetail: this.scanDetail.mode,
			deviceCategory: this.deviceCategory,
			scanDetailReason: this.scanDetail.reason,
			scanDeviceMemory: this.scanHints.deviceMemory,
			scanLogicalCores: this.scanHints.hardwareConcurrency,
			simpleScanDprCap: SIMPLE_SCAN_DPR,
			simpleScanPixelCap: SIMPLE_SCAN_MAX_PIXELS,
			simpleScanMaxDimension: SIMPLE_SCAN_MAX_DIMENSION,
			presentationPolicy: "visible-canvas-simple-scan-v1"
		});
		clientPerformance.setPresentation({
			mode: this.simpleScanActive ? "simple-scan" : "flight",
			cssWidth: width,
			cssHeight: height,
			backingWidth,
			backingHeight,
			dprX: backingWidth / width,
			dprY: backingHeight / height
		});
		return backingSizeChanged || devicePixelRatioChanged;
	}
	/** Publishes the DOM chrome's placement from the HUD layout just refreshed for this size. */
	syncPlayfieldChrome(width, height, hud, touchControls) {
		const { miniMap, scale } = hud;
		const collector = performanceCollectorSpan(hud);
		this.publishGeometry?.({
			width,
			height,
			touchControls,
			mobileControlsTop: (hud.topClusterBottom + 10) * scale,
			mapX: miniMap.x * scale,
			radarY: miniMap.y * scale,
			radarSize: miniMap.size * scale,
			collectorLeft: collector.left,
			collectorRoom: collector.room
		});
	}
	handleCanvasResize() {
		if (this.canvas && this.context) {
			if (this.applyViewportSize()) {
				this.simpleScanRenderer.reset();
				this.context.imageSmoothingEnabled = true;
				this.context.imageSmoothingQuality = "high";
			}
		}
	}
	destroy() {
		this.simpleScanRenderer.reset();
		this.simpleScanLastStats = null;
		this.simpleScanActive = false;
		this.touchControls = false;
		suspendTerrainPrefetch(false);
		this.publishGeometry = void 0;
		this.stopDevicePixelRatioWatcher?.();
		this.stopDevicePixelRatioWatcher = null;
		if (this.resizeFrame !== null) {
			window.cancelAnimationFrame(this.resizeFrame);
			this.resizeFrame = null;
		}
		if (this.resizeHandler) {
			window.removeEventListener("resize", this.resizeHandler);
			window.visualViewport?.removeEventListener("resize", this.resizeHandler);
			window.visualViewport?.removeEventListener("scroll", this.resizeHandler);
			for (const media of this.inputMediaQueries) media.removeEventListener("change", this.resizeHandler);
			this.resizeHandler = null;
		}
		this.inputMediaQueries = [];
		clientPerformance.setRendererObservation("canvas", null);
		clientPerformance.setPresentation(null);
		this.world?.destroy();
		this.world = null;
		this.camera.reset();
		this.cameraOffset.x = 0;
		this.cameraOffset.y = 0;
		this.cameraUpdatedAt = null;
		this.cameraZoom = 1;
		this.launchView = null;
		clientPerformance.setScanScene("flight");
		if (this.canvas) releaseBitmap(this.canvas);
		this.canvas = null;
		this.context = null;
		this.viewport.width = 1;
		this.viewport.height = 1;
		this.devicePixelRatio = 1;
		this.zoom = 1;
		this.zoomUpdatedAt = null;
		this.worldLayersZoomed = false;
		this.scanDetail = {
			mode: "full",
			reason: "default-full"
		};
		this.deviceCategory = "unknown";
		configureRenderQuality("", "desktop");
	}
	get presentationZoom() {
		return this.zoom * this.cameraZoom;
	}
	getRendererBackend() {
		return this.world?.backend() === "webgl2" ? "webgl2" : "canvas";
	}
	/** World backend, render scale, context-loss counts and GL frame statistics. */
	readWorldDiagnostics() {
		return this.world?.diagnostics() ?? null;
	}
	/**
	* Advance the presentation camera toward the local ship and open this frame's
	* scene. The ship's own pose is never smoothed: only the framing moves.
	*/
	beginScene(target, now) {
		const world = this.world;
		if (!world) return null;
		const dt = this.cameraUpdatedAt === null ? 0 : now - this.cameraUpdatedAt;
		this.cameraUpdatedAt = now;
		const view = this.camera.update(target, dt, this.viewport.width, this.viewport.height, this.zoom);
		this.cameraZoom = view.zoom / this.zoom;
		this.cameraOffset.x = target.x - view.centerX;
		this.cameraOffset.y = target.y - view.centerY;
		let centerX = view.centerX;
		let centerY = view.centerY;
		let zoom = view.zoom * 1;
		const launch = this.launchView;
		const rect = launch ? this.canvas?.getBoundingClientRect() : void 0;
		if (launch && rect && rect.width > 0) {
			zoom = launch.scale;
			centerX = target.x - (launch.x - rect.left - rect.width / 2) / zoom;
			centerY = target.y - (launch.y - rect.top - rect.height / 2) / zoom;
		}
		world.frame.begin({
			centerX,
			centerY,
			zoom,
			width: this.viewport.width,
			height: this.viewport.height
		}, view.effectsTime);
		return world.frame;
	}
	/** The title launch steers the world's camera under its dive; null hands it back to play. */
	setLaunchView(view) {
		this.launchView = view;
	}
	/** The title launch is still flying the pilot in over play's world. */
	isLaunchViewOn() {
		return this.launchView !== null;
	}
	/** Paint the built scene: WebGL2 under a cleared HUD, or the 2D twin into the HUD canvas. */
	presentScene(now) {
		const world = this.world;
		const context = this.context;
		if (!world || !context) return null;
		return world.present(context, this.devicePixelRatio, now);
	}
	/** Where the local ship sits relative to the screen center, in CSS pixels (input reads this). */
	shipScreenOffset() {
		return this.camera.shipScreenOffset();
	}
	getCanvas() {
		return this.canvas;
	}
	getContext() {
		return this.context;
	}
	getViewportSize() {
		return this.viewport;
	}
	clearPlayfield() {
		const ctx = this.context;
		const canvas = this.canvas;
		if (!ctx || !canvas) return;
		paintOpaqueBackground(ctx);
	}
	/**
	* Where play draws the local ship, in client CSS pixels, and how many CSS pixels one world
	* unit spans there: the title's launch lands its ship on this. Null before the playfield
	* has a laid-out canvas.
	*/
	localShipView() {
		const rect = this.canvas?.getBoundingClientRect();
		if (!rect || rect.width <= 0 || rect.height <= 0) return null;
		const scale = 1 * this.presentationZoom;
		return {
			x: rect.left + rect.width / 2 + this.cameraOffset.x * scale,
			y: rect.top + rect.height / 2 + this.cameraOffset.y * scale,
			scale
		};
	}
	requireCanvas() {
		if (!this.canvas) throw new Error("Canvas not initialized");
		return this.canvas;
	}
	requireContext() {
		if (!this.context) throw new Error("Canvas context not initialized");
		return this.context;
	}
	/** Apply the same projection to painters that retain paths in world coordinates. */
	applyWorldTransform(ctx, center) {
		const viewport = this.getViewportSize();
		const scale = this.getPlayfieldScale();
		ctx.translate(viewport.width / 2, viewport.height / 2);
		ctx.scale(scale, scale);
		ctx.translate(-center.x + this.cameraOffset.x, -center.y + this.cameraOffset.y);
	}
	/** Ease the camera toward `target` (1 = flight view, below 1 = zoomed out) in log space. */
	easeZoomToward(target, now) {
		const dtSeconds = this.zoomUpdatedAt === null ? 0 : Math.max(0, (now - this.zoomUpdatedAt) / 1e3);
		this.zoomUpdatedAt = now;
		const seconds = target < this.zoom ? CAMERA_ZOOM_OUT_SECONDS : CAMERA_ZOOM_IN_SECONDS;
		const blend = 1 - Math.exp(-Math.min(dtSeconds, 1) / seconds);
		const next = Math.exp(Math.log(this.zoom) + (Math.log(target) - Math.log(this.zoom)) * blend);
		const snapTolerance = this.scanDetail.mode === "simple" && target === 1 ? .02 : .002;
		this.zoom = Math.abs(next - target) < snapTolerance ? target : next;
		clientPerformance.setScanScene(target < 1 ? this.zoom === target ? "wide" : "enter" : this.zoom < 1 ? "return" : "flight");
		const scanning = target < 1 || this.zoom < 1;
		const simple = this.scanDetail.mode === "simple" && scanning;
		if (simple !== this.simpleScanActive) {
			this.simpleScanActive = simple;
			suspendTerrainPrefetch(simple);
			this.applyViewportSize();
			if (!simple) this.simpleScanRenderer.reset();
		}
		if (scanning && !simple) clientPerformance.count("fullScanFrames");
	}
	usesSimpleScan() {
		return this.simpleScanActive;
	}
	getDeviceCategory() {
		return this.deviceCategory;
	}
	readSimpleScanDiagnostics() {
		return {
			active: this.simpleScanActive,
			mode: this.scanDetail.mode,
			reason: this.scanDetail.reason,
			presentation: "visible-canvas",
			backingWidth: this.canvas?.width ?? 0,
			backingHeight: this.canvas?.height ?? 0,
			lastFrame: this.simpleScanLastStats
		};
	}
	restorePresentationContext() {
		if (!this.context || !this.canvas) return;
		this.context.setTransform(this.canvas.width / this.viewport.width, 0, 0, this.canvas.height / this.viewport.height, 0, 0);
		this.context.imageSmoothingEnabled = true;
		this.context.imageSmoothingQuality = "high";
	}
	recordSimpleScanTerrainBuild() {
		if (this.simpleScanLastStats?.terrainBuilt) {
			clientPerformance.count("simpleScanTerrainBuilds");
			clientPerformance.record("simpleScanTerrainBuildMs", this.simpleScanLastStats.terrainBuildMs);
		}
	}
	/** Paint the live world directly into the bounded visible canvas. */
	drawSimpleScan(scene, now) {
		const context = this.requireContext();
		const view = {
			viewport: this.viewport,
			viewer: scene.localPlayer.ship.position,
			worldScale: this.getPlayfieldScale() * this.zoom,
			zoom: this.zoom,
			now,
			serverNow: Date.now() + scene.localPlayer.ship.furnaceClockOffsetMs
		};
		context.save();
		try {
			this.simpleScanLastStats = this.simpleScanRenderer.draw(context, view, scene);
			this.recordSimpleScanTerrainBuild();
			clientPerformance.count("simpleScanDirectFrames");
		} finally {
			context.restore();
		}
		clientPerformance.recordVisibleSpiders(this.simpleScanLastStats?.visibleSpiders ?? 0);
		clientPerformance.count("simpleScanFrames");
	}
	/**
	* World painters keep drawing at scale 1 into a larger virtual viewport; the context
	* transform shrinks it onto the real screen. Pair with `endWorldLayers` before the HUD.
	* The zoom is presentation only: update-time rules that read the viewport (contour
	* capture, audio culling) deliberately stay at flight scale during a scan.
	*/
	beginWorldLayers(ctx) {
		if (this.presentationZoom === 1) return;
		this.worldLayersZoomed = true;
		this.screenViewport.width = this.viewport.width;
		this.screenViewport.height = this.viewport.height;
		this.viewport.width = this.screenViewport.width / this.presentationZoom;
		this.viewport.height = this.screenViewport.height / this.presentationZoom;
		ctx.save();
		this.applyScanTransform(ctx);
	}
	applyScanTransform(ctx) {
		ctx.translate(this.screenViewport.width / 2, this.screenViewport.height / 2);
		ctx.scale(this.presentationZoom, this.presentationZoom);
		ctx.translate(-this.viewport.width / 2, -this.viewport.height / 2);
	}
	endWorldLayers(ctx, painterFailed = false) {
		if (this.worldLayersZoomed) {
			this.worldLayersZoomed = false;
			ctx.restore();
			this.viewport.width = this.screenViewport.width;
			this.viewport.height = this.screenViewport.height;
		}
		if (painterFailed) this.restorePresentationContext();
	}
	/** Whether the last viewport sizing chose phone controls; read per frame without media queries. */
	usesTouchControls() {
		return this.touchControls;
	}
	getPlayfieldScale() {
		return 1;
	}
	worldToScreenInto(out, worldPos, shipPos) {
		const scale = 1;
		projectWorldToScreenInto(out, worldPos, shipPos, this.viewport, scale);
		out.x += this.cameraOffset.x * scale;
		out.y += this.cameraOffset.y * scale;
		return out;
	}
	/** CSS pixels per world unit on the real screen, with the Scan zoom applied. */
	presentedWorldScale() {
		return 1 * this.presentationZoom;
	}
	/**
	* Where a world point lands on the real screen, in CSS pixels, with the camera's speed and
	* Scan zoom applied: for HUD painters, which draw after the world layers have closed.
	*/
	worldToPresentedScreenInto(out, worldPos, shipPos) {
		const scale = this.presentedWorldScale();
		out.x = this.viewport.width / 2 + (worldPos.x - shipPos.x + this.cameraOffset.x) * scale;
		out.y = this.viewport.height / 2 + (worldPos.y - shipPos.y + this.cameraOffset.y) * scale;
		return out;
	}
	worldToScreen(worldPos, shipPos) {
		return this.worldToScreenInto({
			x: 0,
			y: 0
		}, worldPos, shipPos);
	}
};
var canvasManager = new CanvasManager();

/** Tether geometry is already in screen space, so its width stays fixed at every zoom. */
function harpoonTetherStyle() {
	return {
		dash: [],
		lineWidth: 1.5,
		tipRadius: 3.5
	};
}
var SCOUT_SCAN_PULSE_COUNT = SHIP_ABILITY.SCAN_PULSES;
SHIP_ABILITY.SCAN_FRAMES / SCOUT_SCAN_PULSE_COUNT;

function addVectors(a, b) {
	return {
		x: a.x + b.x,
		y: a.y + b.y
	};
}
function addPositionAndVelocity(pos, vel) {
	return {
		x: pos.x + vel.x,
		y: pos.y + vel.y
	};
}
function getVelocityMagnitude(vel) {
	return Math.hypot(vel.x, vel.y);
}
function getDistance(pos1, pos2) {
	return Math.hypot(pos1.x - pos2.x, pos1.y - pos2.y);
}
function createPositionFromAngle(angle, magnitude) {
	return {
		x: Math.cos(angle) * magnitude,
		y: -Math.sin(angle) * magnitude
	};
}
function addPositions(pos1, pos2) {
	return {
		x: pos1.x + pos2.x,
		y: pos1.y + pos2.y
	};
}

/** Only a positive timer is an active respawn countdown. Omitted or 0 is not dead. */
function isServerRespawnActive(respawnTimer) {
	return respawnTimer !== void 0 && respawnTimer > 0;
}
/** Explode / clear the exploding flag. Shared by local and remote ships. */
function applySharedShipExplodingFlag(ship, exploding) {
	if (exploding === true) {
		if (!ship.exploding && ship.health > 0) ship.explode();
		return;
	}
	if (exploding === false) ship.exploding = false;
}
/** True when the hull should be drawn — not an explosion and not a dead corpse. */
function shouldDrawShipHull(ship) {
	return !ship.exploding && ship.health > 0;
}
/** Arm blink after death→alive. Leftover server timers sync remaining frames only. */
function applySharedShipRespawnCue(ship, wasDeadOrExploding, spawnProtectionTimer) {
	if (wasDeadOrExploding && ship.health > 0) {
		if (ship.exploding) {
			ship.exploding = false;
			ship.explodeTime = 0;
		}
		applyShipSpawnProtection(ship);
		return;
	}
	if (ship.health <= 0 || spawnProtectionTimer === void 0) return;
	if (spawnProtectionTimer <= 0) {
		clearShipSpawnProtection(ship);
		return;
	}
	if (ship.blinkCount <= 0) applyShipSpawnProtectionForRemainingFrames(ship, spawnProtectionTimer);
}
/** Arm the client blink window used after respawn. */
function applyShipSpawnProtection(ship) {
	applyShipSpawnProtectionForRemainingFrames(ship, SHIP.INVINCIBILITY_DURATION_FRAMES);
}
/** Drop leftover blink so a finished server timer cannot restack invuln. */
function clearShipSpawnProtection(ship) {
	ship.blinkCount = 0;
	ship.spawnProtectionTimer = 0;
}
/** Match client blink to the remaining server protection window — never a full restack. */
function applyShipSpawnProtectionForRemainingFrames(ship, remainingFrames) {
	const frames = Math.max(0, Math.floor(remainingFrames));
	if (frames <= 0) {
		clearShipSpawnProtection(ship);
		return;
	}
	const blink = SHIP.INVINCIBILITY_BLINK_DURATION_FRAMES;
	ship.blinkCount = Math.ceil(frames / blink);
	const phase = frames % blink;
	ship.spawnProtectionTimer = phase === 0 ? blink : phase;
	ship.setBlinkOn();
}
function tickShipImpactFlash(ship) {
	if (ship.impactFlashFrames > 0) ship.impactFlashFrames -= 1;
}
function calculateHealthAfterDamage(currentHealth, damage, maxHealth) {
	const afterDamage = currentHealth - damage;
	return Math.min(maxHealth, Math.max(0, afterDamage));
}
function calculateLaserStartPosition(shipPosition, shipAngle, shipRadius) {
	return addPositions(shipPosition, createPositionFromAngle(shipAngle, 4 / 3 * shipRadius));
}
/**
* Thrust / friction step for ships carrying combat knockback.
* Callers pass their own thrust (`loadoutThrust`; 0 coasts) and friction.
*/
function applyThrustOrFriction(velocity, angle, acceleration, frictionCoefficient, maxVelocity) {
	if (acceleration > 0) {
		const nextX = velocity.x + Math.cos(angle) * acceleration;
		const nextY = velocity.y - Math.sin(angle) * acceleration;
		const currentSpeed = Math.hypot(nextX, nextY);
		if (currentSpeed > maxVelocity) {
			const scale = maxVelocity / currentSpeed;
			return {
				x: nextX * scale,
				y: nextY * scale
			};
		}
		return {
			x: nextX,
			y: nextY
		};
	}
	const frictionScale = 1 - frictionCoefficient / GAME.FPS;
	return {
		x: velocity.x * frictionScale,
		y: velocity.y * frictionScale
	};
}

var playfieldCandidates = createContourQuery();
/**
* The same local candidate sequence feeds the Canvas and GPU rear layers: the
* patch's hairlines (half-integer indices, never lockable) first, then its contours.
*/
function visibleContourLayers(shipPosition, viewport, scale) {
	const pad = 32;
	const levels = getTerrainContours(shipPosition, Math.hypot(viewport.width / 2, viewport.height / 2) / Math.max(scale, Number.EPSILON) + pad / Math.max(scale, Number.EPSILON));
	const hairlines = currentTerrainFloor()?.hairlines ?? [];
	const view = {
		...shipPosition,
		width: viewport.width,
		height: viewport.height,
		scale,
		pad
	};
	const visible = (set) => set.map((level, ordinal) => ({
		index: level.index,
		segments: playfieldCandidates(set, ordinal, view)
	}));
	return [...visible(hairlines), ...visible(levels)];
}

/**
* Partner callsign colors, in the order partners take them. The first is the canon teammate sky
* blue, so the two-pilot game the art canon describes looks exactly as written; a third and
* fourth pilot take pink, lime and periwinkle, hues no mineral, danger, health or satellite mark
* uses, so every partner on one screen reads apart from every other at a glance.
*/
var PARTNER_CALLSIGNS = [
	"#7DD3FC",
	"#F9A8D4",
	"#BEF264",
	"#A5B4FC"
];
/** The callsign colors in words, for the screen-reader crew readout. */
var CALLSIGN_NAMES = {
	[PALETTE.LOCAL]: "teal",
	"#7DD3FC": "sky blue",
	"#F9A8D4": "pink",
	"#BEF264": "lime",
	"#A5B4FC": "periwinkle"
};
/**
* Each pilot's identity color on this screen, read once a frame. The local pilot is always teal;
* partners (human pilots, not AI workers) take the callsign palette in join order. A color belongs
* to its pilot for the whole session: nobody else's color moves when a pilot leaves, and one who
* comes back under the same name gets theirs back. One color carries a pilot through their hull's
* livery and engine trail, world nameplate and hull arc, roster row, radar arrow and screen-edge
* beacon.
*/
var CrewCallsigns = class {
	hex = /* @__PURE__ */ new Map();
	rgb = /* @__PURE__ */ new Map();
	/** Palette slots by pilot id, and by name for a pilot who rejoins under a new id. */
	slots = /* @__PURE__ */ new Map();
	slotByName = /* @__PURE__ */ new Map();
	present = [];
	update(localId, players) {
		if (!this.hex.has(localId)) {
			this.hex.set(localId, PALETTE.LOCAL);
			this.rgb.set(localId, hexToRgb(PALETTE.LOCAL));
		}
		const { present } = this;
		present.length = 0;
		let newcomer = false;
		for (const player of players) if (player.id !== localId && player.botRole === void 0) {
			present.push(player);
			newcomer ||= !this.slots.has(player.id);
		}
		if (!newcomer) return;
		present.sort((a, b) => joinOrder(a.id, b.id));
		for (const player of present) {
			if (this.slots.has(player.id)) continue;
			const slot = this.freeSlot(player.name);
			this.slots.set(player.id, slot);
			this.slotByName.set(player.name, slot);
			const color = PARTNER_CALLSIGNS[slot] ?? PARTNER_CALLSIGNS[0];
			this.hex.set(player.id, color);
			this.rgb.set(player.id, hexToRgb(color));
		}
	}
	/**
	* The slot a newcomer takes: their own from earlier in the session, else the first no pilot has
	* worn, else the first no present pilot is wearing. A crew larger than the palette shares.
	*/
	freeSlot(name) {
		const worn = /* @__PURE__ */ new Set();
		for (const player of this.present) {
			const slot = this.slots.get(player.id);
			if (slot !== void 0) worn.add(slot);
		}
		const own = this.slotByName.get(name);
		if (own !== void 0 && !worn.has(own)) return own;
		const reserved = new Set(this.slotByName.values());
		const palette = PARTNER_CALLSIGNS.map((_, slot) => slot);
		return palette.find((slot) => !(worn.has(slot) || reserved.has(slot))) ?? palette.find((slot) => !worn.has(slot)) ?? this.present.length % PARTNER_CALLSIGNS.length;
	}
	/** The pilot's callsign color, or `fallback` for a hull that is not crew (an AI worker). */
	colorOf(id, fallback) {
		return this.hex.get(id) ?? fallback;
	}
	/** The pilot's callsign color in words, such as `pink`, or null for a hull that is not crew. */
	nameOf(id) {
		const hex = this.hex.get(id);
		return hex === void 0 ? null : CALLSIGN_NAMES[hex] ?? null;
	}
	/** The callsign as 0..1 channels for the lit scene, or null for a hull that is not crew. */
	rgbOf(id) {
		return this.rgb.get(id) ?? null;
	}
	reset() {
		this.hex.clear();
		this.rgb.clear();
		this.slots.clear();
		this.slotByName.clear();
	}
};
/** Server ids carry a join counter (`pilot-7`); compare it numerically so pilot-10 follows pilot-9. */
function joinOrder(a, b) {
	return a.localeCompare(b, "en", { numeric: true });
}
var crewCallsigns = new CrewCallsigns();

/** How long the lit pipe stays bright after the light reaches Town Square. */
var FURNACE_PIPE_FADE_MS = 400;
var pulses = [];
function pipeLength(points) {
	let length = 0;
	for (let index = 0; index < points.length - 1; index += 1) {
		const start = points[index];
		const end = points[index + 1];
		if (!start || !end) continue;
		length += Math.hypot(end.x - start.x, end.y - start.y);
	}
	return length;
}
function pointAlongPipe(points, distance) {
	let remaining = Math.max(0, distance);
	for (let index = 0; index < points.length - 1; index += 1) {
		const start = points[index];
		const end = points[index + 1];
		if (!start || !end) continue;
		const span = Math.hypot(end.x - start.x, end.y - start.y);
		if (remaining <= span || index === points.length - 2) {
			const t = span === 0 ? 1 : Math.min(1, remaining / span);
			return {
				x: start.x + (end.x - start.x) * t,
				y: start.y + (end.y - start.y) * t
			};
		}
		remaining -= span;
	}
	const last = points[points.length - 1];
	return last ? {
		x: last.x,
		y: last.y
	} : {
		x: 0,
		y: 0
	};
}
function furnacePipeFrame(pulse, now) {
	const elapsed = now - pulse.startedAt;
	if (elapsed < 0 || elapsed > pulse.travelMs + FURNACE_PIPE_FADE_MS + 1e-4) return;
	const travel = Math.min(1, pulse.travelMs === 0 ? 1 : elapsed / pulse.travelMs);
	const rawAlpha = elapsed <= pulse.travelMs ? 1 : 1 - (elapsed - pulse.travelMs) / FURNACE_PIPE_FADE_MS;
	const alpha = rawAlpha <= 1e-6 ? 0 : rawAlpha;
	if (pulse.travelMs === 0 || elapsed + 1e-4 >= pulse.travelMs) {
		const last = pulse.points[pulse.points.length - 1];
		return {
			head: last ? {
				x: last.x,
				y: last.y
			} : {
				x: 0,
				y: 0
			},
			alpha
		};
	}
	return {
		head: pointAlongPipe(pulse.points, travel * pipeLength(pulse.points)),
		alpha
	};
}
function activeFurnacePipePulses(now = performance.now()) {
	for (let index = pulses.length - 1; index >= 0; index -= 1) {
		const pulse = pulses[index];
		if (pulse && now - pulse.startedAt > pulse.travelMs + FURNACE_PIPE_FADE_MS + 1e-4) pulses.splice(index, 1);
	}
	return pulses;
}

/**
* Furnaces, Town Square and their orange conduits as scene rows: lit hearth
* models, the docking deck and arms, intake rings on the floor, golden flame
* particles roaring off each grate, and the pipelines (with their running
* embers and delivery pulses) back to Town Square. Work stays local: only
* furnaces, foundations and pipe segments near the view are emitted.
*/
var RING_COLOR = hexToRgb(WIRE_PALETTE.SATELLITE);
var CONDUIT_GLOW = hexToRgb("#FB923C");
var CONDUIT_CORE = hexToRgb(PALETTE.LASER_LOCAL);
var EMBER_A = hexToRgb(PALETTE.LASER_LOCAL);
var EMBER_B = hexToRgb(PALETTE.LOOT);
var DECK_RING = hexToRgb("#4D6C86");
var FURNACE_LOOK = {
	identity: hexToRgb("#FB923C"),
	gloss: .5,
	albedo: .55
};
/** The golden light a hearth throws across the floor around it. */
var HEARTH_LIGHT = hexToRgb("#FBBF24");
var DECK_LOOK = {
	identity: hexToRgb("#91A7C0"),
	gloss: .7,
	albedo: .62
};
/** The hearth model's drawn radius as a share of the furnace intake radius. */
var HEARTH_SHARE = .42;
/** Town Square's octagonal deck, as a share of its intake radius. */
var DECK_SHARE = 1.6;
/** Where the grate sits below the furnace centre, in intake radii. */
var MOUTH_DROP = .42;
var RING_SEGMENTS = 48;
/** World units between embers riding a lit conduit, and their speed share. */
var EMBER_SPACING = 28;
var EMBER_SPEED = .85;
/**
* A blast-furnace draft: one narrow column roaring straight up the intake, two
* vortices curling off its base, and a bright pool on the grate. Each tongue's
* reach breathes on three detuned clocks, so the fire never repeats a pose.
*/
var FLAME_TONGUES = [
	{
		heightScale: 1.16,
		halfWidth: .31,
		lean: 0,
		sway: .05,
		curl: 0,
		phase: .31,
		color: EMBER_B,
		size: 1.15
	},
	{
		heightScale: 1.14,
		halfWidth: .19,
		lean: 0,
		sway: .08,
		curl: .03,
		phase: 1.43,
		color: EMBER_A,
		size: 1
	},
	{
		heightScale: .78,
		halfWidth: .14,
		lean: -.21,
		sway: .3,
		curl: -.16,
		phase: 3.27,
		color: EMBER_A,
		size: .85
	},
	{
		heightScale: .72,
		halfWidth: .13,
		lean: .22,
		sway: .32,
		curl: .17,
		phase: 5.02,
		color: EMBER_A,
		size: .85
	},
	{
		heightScale: .42,
		halfWidth: .28,
		lean: 0,
		sway: .06,
		curl: 0,
		phase: 2.07,
		color: EMBER_A,
		size: 1.1
	}
];
/** How long each flame particle lives, in effects seconds. */
var FLAME_LIFE = .5;
/** Breath of one tongue at effects time `seconds`: 0.38..1.3 of its full reach. */
function flameRoar(phase, seconds) {
	return .84 + Math.sin(seconds * 4.61 + phase) * .26 + Math.sin(seconds * 7.93 + phase * 1.7) * .12 + Math.sin(seconds * 1.27 + phase * 2.3) * .08;
}
/** How far a tongue reaches above the grate, in world units, capped inside the intake. */
function flameReach(radius, heightScale, roar) {
	return Math.min(radius * heightScale * roar, radius * 1.39);
}
var ringLook = {
	color: RING_COLOR,
	halfWidth: .9,
	glow: 5,
	alpha: .32,
	occlusion: 0
};
var conduitGlow = {
	color: CONDUIT_GLOW,
	halfWidth: 2.4,
	glow: 9,
	alpha: .85,
	occlusion: 1
};
var conduitCore = {
	color: CONDUIT_CORE,
	halfWidth: .9,
	glow: 0,
	alpha: 1,
	occlusion: 1
};
var emberLook = {
	color: EMBER_A,
	halfWidth: 2,
	glow: 6,
	alpha: .95,
	occlusion: 0
};
var pulseLook = {
	color: CONDUIT_CORE,
	halfWidth: 1.6,
	glow: 10,
	alpha: 1,
	occlusion: 0
};
var segmentStart = {
	x: 0,
	y: 0
};
var segmentEnd = {
	x: 0,
	y: 0
};
var ember = {
	x: 0,
	y: 0
};
var frontierSegments = /* @__PURE__ */ new Set();
/** Emit every nearby furnace, foundation and conduit. `emit` flame particles per tongue. */
function emitFurnaces(frame, nowMs, emit, random) {
	const view = frame.view;
	const center = {
		x: view.centerX,
		y: view.centerY
	};
	const reach = Math.hypot(view.width, view.height) / view.zoom + 200;
	emitConduits(frame, center, reach, nowMs);
	emitFoundations(frame, center, reach);
	const exploration = getWorldExploration();
	for (const furnace of worldFurnaces.nearby(center, reach)) {
		const cell = explorationCellAt(furnace.position);
		if (cell === null || !isCellExplored(exploration, cell)) continue;
		const town = furnace.id === TOWN_HEARTH.id;
		const footprint = town ? furnace.radius * DECK_SHARE * 2.2 : furnace.radius * 1.4;
		if (!frame.isVisible(furnace.position.x, furnace.position.y, footprint)) continue;
		const { x, y } = furnace.position;
		if (town) emitTownSquare(frame, x, y, furnace.radius, getSettlement().level);
		emitHearth(frame, x, y, furnace.radius, nowMs, emit, random);
	}
}
/** One lit hearth: delivery ring, pulsing intake, the stove model and its flames. */
function emitHearth(frame, x, y, radius, nowMs, emit, random) {
	const flicker = .92 + .08 * Math.sin(frame.time * 9 + x * .01);
	pushFloorLight(frame, x, y, {
		color: HEARTH_LIGHT,
		reach: FLOOR_LIGHT.hearth.reach + radius * FLOOR_LIGHT.hearth.reachPerRadius,
		intensity: FLOOR_LIGHT.hearth.intensity * flicker
	});
	emitRing(frame, x, y, radius, ringLook, 1, 0);
	ringLook.alpha = .75 * (.78 + Math.sin(nowMs / 850) * .12);
	emitRing(frame, x, y, radius * .88, ringLook, 2, frame.time * .05);
	ringLook.alpha = .32;
	pushMesh(frame, meshAtlas().entries["furnace-hearth"], x, y, radius * HEARTH_SHARE, frame.time * .15, {
		...FURNACE_LOOK,
		glow: .85 + .15 * Math.sin(frame.time * 9 + x * .01),
		lift: .12
	});
	if (emit > 0) emitFlames(frame, x, y, radius, emit, random);
}
/** One closed ring of floor segments; `dashEvery` 2 leaves every other segment out. */
function emitRing(frame, x, y, radius, look, dashEvery, phase) {
	const segments = dashEvery === 1 ? RING_SEGMENTS : 44;
	const step = Math.PI * 2 / segments;
	for (let i = 0; i < segments; i += dashEvery) {
		const a = phase + i * step;
		const b = a + step * (dashEvery === 2 ? .62 : 1);
		pushLine(frame, "floor", x + Math.cos(a) * radius, y + Math.sin(a) * radius, x + Math.cos(b) * radius, y + Math.sin(b) * radius, look);
	}
}
function emitFlames(frame, x, y, radius, emit, random) {
	const mouthY = y + radius * MOUTH_DROP;
	for (const tongue of FLAME_TONGUES) {
		const roar = flameRoar(tongue.phase, frame.time);
		const reach = flameReach(radius, tongue.heightScale, roar);
		for (let n = 0; n < emit; n++) {
			const life = FLAME_LIFE * (.8 + random() * .4);
			const spread = (random() - .5) * 2 * tongue.halfWidth * radius * .6;
			const lateral = (tongue.sway * (random() - .5) * 2 + tongue.curl) * reach;
			frame.particles.spawn({
				x: x + radius * tongue.lean + spread,
				y: mouthY,
				vx: (lateral - spread * .6) / life,
				vy: -reach / life,
				t0: frame.time,
				life,
				size0: tongue.halfWidth * radius * tongue.size,
				size1: tongue.halfWidth * radius * .18,
				r: tongue.color[0],
				g: tongue.color[1],
				b: tongue.color[2],
				a: .9,
				kind: PARTICLE_KIND.fire,
				drag: 0,
				seed: random()
			});
		}
	}
}
/** The octagonal deck, its docking arms (more as the settlement grows) and outer rings. */
function emitTownSquare(frame, x, y, radius, level) {
	const atlas = meshAtlas().entries;
	const deck = radius * DECK_SHARE;
	pushMesh(frame, atlas["town-deck"], x, y, deck, Math.PI / 8, {
		...DECK_LOOK,
		lift: .02
	});
	const arms = Math.min(12, 2 + level * 2);
	const modules = 1 + Math.min(2, Math.floor(Math.max(0, level) / 3));
	const width = radius * .4;
	const length = width * 2.5;
	const moduleScale = Math.hypot(length / 2, width / 2);
	for (let i = 0; i < arms; i++) {
		const angle = i * Math.PI * 2 / arms;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		for (let m = 0; m < modules; m++) {
			const along = deck - 4 + length * (m + .5);
			pushMesh(frame, atlas["dock-arm"], x + cos * along, y + sin * along, moduleScale, angle, {
				...DECK_LOOK,
				lift: .05
			});
		}
	}
	if (level >= 2) {
		const look = {
			color: DECK_RING,
			halfWidth: .9,
			glow: 3,
			alpha: .8,
			occlusion: 0
		};
		emitRing(frame, x, y, deck + radius * .55, look, 1, 0);
	}
}
/** Dark lots: a dashed ring with no flame until a Scout builds one. */
function emitFoundations(frame, center, reach) {
	const look = {
		color: RING_COLOR,
		halfWidth: .9,
		glow: 3,
		alpha: .45,
		occlusion: 0
	};
	for (const lot of CIVIC_LOTS) {
		if (worldFurnaces.isLit(lot.id)) continue;
		if (Math.hypot(lot.position.x - center.x, lot.position.y - center.y) > reach) continue;
		if (frame.isVisible(lot.position.x, lot.position.y, lot.radius)) emitRing(frame, lot.position.x, lot.position.y, lot.radius, look, 2, 0);
	}
}
function hearthRadiusAt(point) {
	if (point.x === TOWN_HEARTH.position.x && point.y === TOWN_HEARTH.position.y) return TOWN_HEARTH.radius;
	for (const lot of CIVIC_LOTS) if (lot.position.x === point.x && lot.position.y === point.y) return lot.radius;
	return 0;
}
/**
* Write the part of segment a→b outside both end hearths into `segmentStart`/`segmentEnd`.
* Returns false when nothing of it is left, so a pipe meets each rim and never crosses a hearth.
*/
function trimToRims(a, b, trimA, trimB) {
	const length = Math.hypot(b.x - a.x, b.y - a.y);
	if (length <= trimA + trimB) return false;
	const ux = (b.x - a.x) / length;
	const uy = (b.y - a.y) / length;
	segmentStart.x = a.x + ux * trimA;
	segmentStart.y = a.y + uy * trimA;
	segmentEnd.x = b.x - ux * trimB;
	segmentEnd.y = b.y - uy * trimB;
	return true;
}
function segmentNear(center, a, b, reach) {
	const abx = b.x - a.x;
	const aby = b.y - a.y;
	const lengthSquared = abx * abx + aby * aby;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((center.x - a.x) * abx + (center.y - a.y) * aby) / lengthSquared));
	const dx = center.x - (a.x + abx * t);
	const dy = center.y - (a.y + aby * t);
	return dx * dx + dy * dy <= reach * reach;
}
/** One lit conduit run: a glowing orange pipe with a hot core and embers riding it. */
function emitConduit(frame, points, nowMs, center, reach) {
	const last = points.length - 1;
	let travelled = 0;
	for (let i = 1; i <= last; i++) {
		const a = points[i - 1];
		const b = points[i];
		const span = Math.hypot(b.x - a.x, b.y - a.y);
		const startTravel = travelled;
		travelled += span;
		if (!segmentNear(center, a, b, reach)) continue;
		const trimA = i === 1 ? hearthRadiusAt(a) : 0;
		const trimB = i === last ? hearthRadiusAt(b) : 0;
		if (!trimToRims(a, b, trimA, trimB)) continue;
		pushLine(frame, "floor", segmentStart.x, segmentStart.y, segmentEnd.x, segmentEnd.y, conduitGlow);
		pushLine(frame, "floor", segmentStart.x, segmentStart.y, segmentEnd.x, segmentEnd.y, conduitCore);
		const phase = nowMs / 1e3 * EMBER_SPACING * EMBER_SPEED % EMBER_SPACING;
		const first = Math.ceil((startTravel + trimA - phase) / EMBER_SPACING);
		for (let k = first; k * EMBER_SPACING + phase <= travelled - trimB; k++) {
			const along = k * EMBER_SPACING + phase - startTravel;
			const t = span > 0 ? along / span : 0;
			ember.x = a.x + (b.x - a.x) * t;
			ember.y = a.y + (b.y - a.y) * t;
			if (!frame.isVisible(ember.x, ember.y, 4)) continue;
			emberLook.color = k % 2 === 0 ? EMBER_A : EMBER_B;
			pushLine(frame, "floor", ember.x, ember.y, ember.x, ember.y, emberLook);
		}
	}
}
/** Lit furnaces' pipelines back to Town Square, plus any delivery light racing along one. */
function emitConduits(frame, center, reach, nowMs) {
	for (const lot of CIVIC_LOTS) {
		if (!worldFurnaces.isLit(lot.id)) continue;
		const hop = pipeHopToParent(lot.id);
		if (hop.length >= 2) emitConduit(frame, hop, nowMs, center, reach);
	}
	frontierSegments.clear();
	for (const site of worldFurnaces.frontierHearths()) {
		const route = pipeToTownSquare(site.id);
		for (let i = 1; i < route.length; i++) {
			const a = route[i - 1];
			const b = route[i];
			if (!segmentNear(center, a, b, reach)) continue;
			const key = a.x < b.x || a.x === b.x && a.y < b.y ? `${a.x},${a.y}:${b.x},${b.y}` : `${b.x},${b.y}:${a.x},${a.y}`;
			if (frontierSegments.has(key)) continue;
			frontierSegments.add(key);
			const trimA = i === 1 ? site.radius : hearthRadiusAt(a);
			const trimB = hearthRadiusAt(b);
			if (!clipToReach(a, b, center, reach) || !trimToRims(segmentStart, segmentEnd, trimA, trimB)) continue;
			pushLine(frame, "floor", segmentStart.x, segmentStart.y, segmentEnd.x, segmentEnd.y, conduitGlow);
			pushLine(frame, "floor", segmentStart.x, segmentStart.y, segmentEnd.x, segmentEnd.y, conduitCore);
		}
	}
	for (const pulse of activeFurnacePipePulses(nowMs)) {
		const lit = furnacePipeFrame(pulse, nowMs);
		if (!lit) continue;
		pulseLook.alpha = lit.alpha;
		for (let i = 1; i < pulse.points.length; i++) {
			const a = pulse.points[i - 1];
			const b = pulse.points[i];
			if (segmentNear(center, a, b, reach) && trimToRims(a, b, hearthRadiusAt(a), hearthRadiusAt(b))) pushLine(frame, "floor", segmentStart.x, segmentStart.y, segmentEnd.x, segmentEnd.y, pulseLook);
		}
		if (frame.isVisible(lit.head.x, lit.head.y, 8) && !insideHearth(lit.head, pulse.points)) {
			pulseLook.halfWidth = 5;
			pushLine(frame, "floor", lit.head.x, lit.head.y, lit.head.x, lit.head.y, pulseLook);
			pulseLook.halfWidth = 1.6;
		}
	}
}
function insideHearth(point, run) {
	for (const stop of run) {
		const radius = hearthRadiusAt(stop);
		if (radius > 0 && Math.hypot(point.x - stop.x, point.y - stop.y) < radius) return true;
	}
	return false;
}
/** Clip an axis-aligned frontier segment to the square of half-size `reach` around `center`. */
function clipToReach(a, b, center, reach) {
	const clampX = (value) => Math.max(center.x - reach, Math.min(center.x + reach, value));
	const clampY = (value) => Math.max(center.y - reach, Math.min(center.y + reach, value));
	segmentStart.x = clampX(a.x);
	segmentStart.y = clampY(a.y);
	segmentEnd.x = clampX(b.x);
	segmentEnd.y = clampY(b.y);
	return segmentStart.x !== segmentEnd.x || segmentStart.y !== segmentEnd.y;
}

/** A shot-apart rock holds still and hot this long before it bursts, ms (a visual hit-stop). */
var HOLD_MS = 50;
/** One frame this long (ms) would freeze the rock far longer than the hit-stop, so it bursts at once. */
var HOLD_FRAME_MS = 30;
/**
* How long a break holds, counted from the first frame that draws it, when frames are `frameMs`
* apart; none under reduced motion. The scene draws the hold (`rockEffects.ts`) and the sound
* keeps it (`worldSounds.ts`): the crack and the thump land with the held rock, the blast and the
* debris with the burst.
*/
function rockBreakHoldMs(frameMs) {
	return !cameraMotionAllowed() || frameMs >= HOLD_FRAME_MS ? 0 : HOLD_MS;
}

/** A damped lateral kick in screen pixels; never changes asteroid physics. */
function latchShudderOffset(elapsedMs) {
	if (elapsedMs < 0 || elapsedMs >= 240) return 0;
	const decay = 1 - elapsedMs / 240;
	return Math.sin(elapsedMs * Math.PI / 30) * 4 * decay * decay;
}

var latchShudders = /* @__PURE__ */ new Map();
function recordAsteroidLatch(id, now = performance.now()) {
	latchShudders.set(id, now);
}
/** Sideways kick of a freshly latched rock's drawn pose; its simulated pose never moves. */
function asteroidLatchKick(id, now) {
	const startedAt = latchShudders.get(id);
	if (startedAt === void 0 || now - startedAt >= 240) return 0;
	return latchShudderOffset(now - startedAt);
}
/** Skip a pose that would throw during path construction and crash the frame. */
function canDrawAsteroid(roid) {
	const offsets = drawingOffsets(roid.offsets);
	return Number.isFinite(roid.position.x) && Number.isFinite(roid.position.y) && Number.isFinite(roid.r) && Number.isFinite(roid.angle) && Number.isFinite(offsets[0]);
}

var ROCK_WOBBLE = {
	/** The turn starts this far (radians) into its cycle, so the first frame already shows it. */
	turnLead: .9,
	/** Share of the punch the body is knocked back by. */
	knock: .9,
	/** A pulse is forgotten after this long. */
	lifeMs: 900,
	/** Wobble cycle and its decay: a sharp shove, then about three swings ringing out. */
	periodMs: 165,
	decayMs: 230,
	/** Peak turn, press and scale punch of a full-strength hit on a reference-size rock. */
	turn: .15,
	squash: .13,
	punch: .07,
	/** Smaller rocks rock harder: amplitude scales by reference / radius, clamped. */
	referenceRadius: 30,
	minScale: .75,
	maxScale: 1.6,
	/** Knocks lighter than a full laser chip: speed change (px per tick) for full strength. */
	impactFullSpeed: .9,
	impactMinStrength: .25,
	/** A knock lights the rock less than a laser chip. */
	impactFlash: .9,
	/** A contact this close to a rock's hit circle belongs to it. */
	contactSlack: 6
};
var PENDING_LIMIT = 48;
var RockPulses = class {
	pulses = /* @__PURE__ */ new Map();
	pendingImpacts = [];
	pulseCount = 0;
	lastFrameMs = 0;
	/**
	* A blow landed on `rock` at world point `at` with 0..1 `strength`; it starts
	* on the next frame drawn. Returns the rock-local unit direction of the blow.
	*/
	strike(rock, at, strength = 1, flash = 1, scorch = 1) {
		const dx = at.x - rock.position.x;
		const dy = at.y - rock.position.y;
		const length = Math.hypot(dx, dy);
		const cos = Math.cos(-rock.angle);
		const sin = Math.sin(-rock.angle);
		const ux = length > 1e-6 ? dx / length : 1;
		const uy = length > 1e-6 ? dy / length : 0;
		const previous = this.pulses.get(rock.id);
		const carried = previous ? previous.startedAt === null ? previous.flash : this.flashAt(previous, this.lastFrameMs) : 0;
		const pulse = {
			startedAt: null,
			hitX: cos * ux - sin * uy,
			hitY: sin * ux + cos * uy,
			pushX: -ux,
			pushY: -uy,
			spin: (this.pulseCount++ & 1) === 0 ? 1 : -1,
			strength: Math.min(1, Math.max(strength, carried)),
			flash: Math.min(1, Math.max(flash * strength, carried)),
			scorch
		};
		this.pulses.set(rock.id, pulse);
		return {
			x: pulse.hitX,
			y: pulse.hitY
		};
	}
	/** Physical contacts near this pilot: each knocks the rocks it touched once they are in view. */
	noteImpacts(impacts) {
		for (const impact of impacts) {
			if (this.pendingImpacts.length >= PENDING_LIMIT) return;
			if (!impact.kinds.includes("rock")) continue;
			this.pendingImpacts.push({
				x: impact.position.x,
				y: impact.position.y,
				strength: impact.smash ? 1 : Math.min(1, Math.max(ROCK_WOBBLE.impactMinStrength, impact.speed / ROCK_WOBBLE.impactFullSpeed))
			});
		}
	}
	/**
	* Once a frame: forget spent pulses and hand queued contacts to the rocks
	* they touched; `rocks` is the drawn set.
	*/
	beginFrame(rocks, nowMs) {
		this.lastFrameMs = nowMs;
		for (const impact of this.pendingImpacts) for (const rock of rocks) {
			const reach = rock.r + ROCK_WOBBLE.contactSlack;
			const dx = impact.x - rock.position.x;
			const dy = impact.y - rock.position.y;
			if (dx * dx + dy * dy <= reach * reach) this.strike(rock, impact, impact.strength, ROCK_WOBBLE.impactFlash, 0);
		}
		this.pendingImpacts.length = 0;
		for (const [id, pulse] of this.pulses) if (pulse.startedAt === null) pulse.startedAt = nowMs;
		else if (nowMs - pulse.startedAt >= ROCK_WOBBLE.lifeMs) this.pulses.delete(id);
	}
	/** Pose of `rock` at `nowMs`; `still` (reduced motion) keeps the flash and drops the wobble. */
	pose(rock, nowMs, still, out) {
		out.flash = 0;
		out.scorch = 0;
		out.turn = 0;
		out.squash = 0;
		out.punch = 0;
		out.hitX = 1;
		out.hitY = 0;
		out.knockX = 0;
		out.knockY = 0;
		const pulse = this.pulses.get(rock.id);
		if (!pulse || pulse.startedAt === null) return out;
		const age = nowMs - pulse.startedAt;
		if (age >= ROCK_WOBBLE.lifeMs || age < 0) return out;
		out.hitX = pulse.hitX;
		out.hitY = pulse.hitY;
		out.flash = this.flashAt(pulse, nowMs);
		out.scorch = pulse.scorch * Math.max(0, 1 - age / ROCK_LIGHT.scorchMs);
		if (still) return out;
		const scale = Math.min(ROCK_WOBBLE.maxScale, Math.max(ROCK_WOBBLE.minScale, ROCK_WOBBLE.referenceRadius / Math.max(rock.r, 1)));
		const envelope = Math.exp(-age / ROCK_WOBBLE.decayMs) * pulse.strength * scale;
		const phase = age / ROCK_WOBBLE.periodMs * Math.PI * 2;
		out.turn = ROCK_WOBBLE.turn * envelope * Math.sin(phase + ROCK_WOBBLE.turnLead) * pulse.spin;
		const press = .5 + .5 * Math.cos(phase);
		out.squash = Math.min(.17, ROCK_WOBBLE.squash * envelope * press);
		out.punch = Math.min(.075, ROCK_WOBBLE.punch * envelope * press);
		const knock = out.punch * ROCK_WOBBLE.knock;
		out.knockX = pulse.pushX * knock;
		out.knockY = pulse.pushY * knock;
		return out;
	}
	clear() {
		this.pulses.clear();
		this.pendingImpacts.length = 0;
	}
	flashAt(pulse, nowMs) {
		if (pulse.startedAt === null) return pulse.flash;
		const t = (nowMs - pulse.startedAt) / ROCK_LIGHT.flashMs;
		if (t >= 1 || t < 0) return 0;
		const fade = Math.max(0, t - ROCK_LIGHT.flashHold) / (1 - ROCK_LIGHT.flashHold);
		return pulse.flash * (1 - fade) * (1 - fade);
	}
};

/** Rocks float this high over the floor (in units of their radius), growing with size. */
var ROCK_LIFT = {
	min: .17,
	range: .12,
	fullRadius: 84
};
/** The row of the form a rock is drawn with: its cut, less the chunks damage has knocked out. */
function mineralRockForm(rock) {
	return rock.mirror ? rockForms.mirror(rock.seed, rock.mirror) : rockForms.rock(rock.seed, rockMineralId(rock.material), rockWearStage(rock.damage), rockFaultAngle(rock.seed, rock.struckX ?? 0, rock.struckY ?? 0));
}
/** Rocks from this radius on light the floor under them fully. */
var HALO_FULL_SIZE = 48;
var haloColor = [
	0,
	0,
	0
];
/** Add one rock in its mineral's look. */
function emitMineralRock(frame, rock) {
	const mineral = rockMineralId(rock.material);
	const surface = rockSurface(mineral);
	const breath = rock.nowMs / 1e3 * (Math.PI * 2 / ROCK_LIGHT.pulsePeriod) + rock.seed;
	const core = surface.core * (1 - surface.pulse + surface.pulse * (.5 + .5 * Math.sin(breath))) * (1 + rock.damage * .8);
	const pose = rock.pose;
	const flash = pose?.flash ?? 0;
	const breathing = surface.core > 0 ? core / surface.core : 1;
	const share = .4 + .6 * Math.min(1, rock.size / HALO_FULL_SIZE);
	const halo = surface.halo * breathing * share + flash * ROCK_LIGHT.flashHalo;
	if (halo > .01) {
		const grey = Math.min(surface.identity[0], surface.identity[1], surface.identity[2]) * .6;
		const hot = flash / Math.max(halo, 1e-6);
		for (let c = 0; c < 3; c++) {
			const own = surface.identity[c] - grey;
			haloColor[c] = own + (SHADING.flashColor[c] - own) * hot * .5;
		}
		pushLine(frame, "floor", rock.x, rock.y, rock.x, rock.y, {
			color: haloColor,
			halfWidth: 0,
			glow: rock.size * ROCK_LIGHT.haloReach,
			alpha: halo * (rock.alpha ?? 1),
			occlusion: 0
		});
	}
	const size = rock.size * (1 - (pose?.punch ?? 0));
	const form = mineralRockForm(rock);
	const scorch = pose?.scorch ?? 0;
	pushRock(frame, rock.x, rock.y, size, rock.angle, {
		form,
		mineral,
		seed: rock.seed,
		glow: core + (rock.surge ? .35 : 0),
		lift: ROCK_LIFT.min + ROCK_LIFT.range * Math.min(1, rock.size / ROCK_LIFT.fullRadius),
		damage: rock.damage,
		flash,
		scorch,
		contact: pose && (flash > 0 || scorch > 0) ? rockForms.reach(form, Math.atan2(pose.hitY, pose.hitX)) : 1,
		hitX: pose?.hitX ?? 1,
		hitY: pose?.hitY ?? 0,
		squash: pose?.squash ?? 0,
		heat: rock.heat ?? 0,
		struckX: rock.struckX ?? 0,
		struckY: rock.struckY ?? 0,
		alpha: rock.alpha ?? 1
	});
}

/**
* Shards of a broken rock and flakes off a failing one: small faceted bodies in
* the parent's mineral, lit like any rock, that leave it with its velocity and
* spin plus a radial kick, trail hot motes, tumble, bounce off the rocks round
* them, cool, and shrink away or crumble; none ever turns see-through. They are
* visual debris with no hit size and no part in the physics; the server's own
* fragments (a colossal rock's halves) stay rocks.
* Every shard's pose is a closed-form function of its age, so the pool never
* integrates and never allocates after it is built.
*/
/** How a break throws its shards and how they live. */
var ROCK_SHARD = {
	capacity: 480,
	/** A break throws `min + radius / perCount` shards, at most `max`. */
	min: 15,
	max: 30,
	perCount: 5,
	/**
	* Mixed sizes, as shares of the parent's radius: `chunks` big pieces, then a
	* `mediumShare` of the rest medium, the remainder small. Never below `floor` world units,
	* and a rock smaller than `burstsAs` throws pieces cut from one that large.
	*/
	chunks: 3,
	chunk: [.36, .5],
	mediumShare: .4,
	medium: [.13, .22],
	small: [.06, .12],
	floor: 3,
	burstsAs: 32,
	/** Radial kick, world units per second, before the parent's own motion is added; small pieces fly faster. */
	kickMin: 90,
	kickMax: 520,
	/** Extra tumble, radians per second, either way. */
	spinMin: 2.5,
	spinMax: 11,
	/** Velocity and tumble damping per second. */
	drag: 2.1,
	/** Seconds each kind of piece lives: big chunks tumble longest, splinters vanish first. */
	chunkLife: [.85, 1.25],
	mediumLife: [.8, 1.3],
	smallLife: [.5, 1],
	/** A shard is white-hot for this long after it is thrown, then cools. */
	hotSeconds: .32,
	/** Fraction of its life after which a shard shrinks away to nothing, cold; it never turns see-through. */
	shrinkFrom: .5,
	/** A shard that meets a neighbouring rock bounces off with this share of its speed. */
	bounce: .55,
	/** Speeds under this (world units per second) carry a shard into no bounce worth drawing. */
	bounceSpeed: 25,
	/** A big chunk crumbles into this many crumbs, this share of its size, and a puff of dust. */
	crumbs: 7,
	crumb: [.12, .42],
	/** Hot motes a chunk or middling shard leaves along its path, and the seconds they span. */
	trail: 9,
	trailSeconds: .34,
	trailLife: .3,
	/** Shards start this high over the floor (in their radius) and sink to `liftEnd`. */
	liftStart: .45,
	liftEnd: .1
};
/** Chips a laser knocks off the struck face: tiny, quick, short-lived. */
var ROCK_CHIP = {
	sizeMin: .05,
	sizeMax: .09,
	floor: 1.4,
	kickMin: 90,
	kickMax: 290,
	/** Radians either side of the face's normal. */
	spread: .7,
	lifeMin: .4,
	lifeMax: .75
};
/** How long the chunk a rock loses to damage tumbles. */
var ROCK_CHUNK = {
	lifeMin: .9,
	lifeMax: 1.3
};
/** Flakes chipped off a failing rock: small, slow, short-lived shards. */
var ROCK_FLAKE = {
	sizeMin: .06,
	sizeMax: .12,
	floor: 1.6,
	kickMin: 18,
	kickMax: 55,
	lifeMin: .5,
	lifeMax: .9
};
/** x, y, vx, vy | angle, turn, born, life | size, mineral, seed, variant | heat, damage, flown, rest, chunk */
var SHARD_FLOATS = 17;
/** The radius a rock of radius `size` bursts at: a small one-shot rock still pays off. */
function burstRadius(size) {
	return Math.max(size, ROCK_SHARD.burstsAs);
}
var RockShards = class {
	random;
	rows = new Float32Array(ROCK_SHARD.capacity * SHARD_FLOATS);
	head = 0;
	live = 0;
	constructor(random) {
		this.random = random;
	}
	/**
	* A rock broke at effects time `time`: throw 15-30 shards of mixed sizes from
	* all through its body, each `lead` seconds or less into its flight. Big
	* chunks fly slowest and live longest.
	*/
	shatter(rock, time, lead, obstacles, particles) {
		const count = Math.min(ROCK_SHARD.max, ROCK_SHARD.min + Math.floor(rock.size / ROCK_SHARD.perCount));
		const mediumUntil = ROCK_SHARD.chunks + Math.round((count - ROCK_SHARD.chunks) * ROCK_SHARD.mediumShare);
		const turn = this.random() * Math.PI * 2;
		for (let i = 0; i < count; i++) {
			const range = i < ROCK_SHARD.chunks ? ROCK_SHARD.chunk : i < mediumUntil ? ROCK_SHARD.medium : ROCK_SHARD.small;
			const share = range[0] + (range[1] - range[0]) * this.random();
			const size = Math.max(ROCK_SHARD.floor, burstRadius(rock.size) * share);
			const chunk = i < ROCK_SHARD.chunks;
			const direction = chunk ? turn + (i + .6 * this.random()) / ROCK_SHARD.chunks * Math.PI * 2 : this.random() * Math.PI * 2;
			const reach = rock.size * (chunk ? .45 : .75 * Math.sqrt(this.random()));
			const nimble = 1.25 - share * 1.6;
			const kick = (ROCK_SHARD.kickMin + (ROCK_SHARD.kickMax - ROCK_SHARD.kickMin) * this.random() ** 1.4) * nimble;
			const life = i < ROCK_SHARD.chunks ? ROCK_SHARD.chunkLife : i < mediumUntil ? ROCK_SHARD.mediumLife : ROCK_SHARD.smallLife;
			this.spawn(rock, time - lead * (.5 + .5 * this.random()), direction, reach, kick, size, true, {
				lifeMin: life[0],
				lifeMax: life[1]
			});
			const row = (this.head + ROCK_SHARD.capacity - 1) % ROCK_SHARD.capacity;
			this.rows[row * SHARD_FLOATS + 16] = chunk ? 1 : 0;
			this.deflect(row, obstacles);
			if (i < mediumUntil) this.trail(row, particles);
		}
	}
	/**
	* Where a shard's path first meets a neighbouring rock, end it there and carry
	* on in a second row, thrown back off that rock: both stay closed-form.
	*/
	deflect(index, obstacles) {
		const d = this.rows;
		const o = index * SHARD_FLOATS;
		const vx = d[o + 2];
		const vy = d[o + 3];
		const speed = Math.hypot(vx, vy);
		let path = speed / ROCK_SHARD.drag;
		let met = null;
		for (const rock of obstacles) {
			const dx = rock.x - d[o];
			const dy = rock.y - d[o + 1];
			const reach = rock.radius + d[o + 8] * .6;
			const along = (dx * vx + dy * vy) / speed;
			const aside = dx * dx + dy * dy - along * along;
			const enter = along - Math.sqrt(Math.max(0, reach * reach - aside));
			if (aside < reach * reach && enter > 0 && enter < path) {
				path = enter;
				met = rock;
			}
		}
		if (!met) return;
		const flown = -Math.log(1 - path * ROCK_SHARD.drag / speed) / ROCK_SHARD.drag;
		const arriving = speed * Math.exp(-ROCK_SHARD.drag * flown);
		if (flown >= d[o + 7] || arriving < ROCK_SHARD.bounceSpeed) return;
		const next = this.head;
		this.head = (this.head + 1) % ROCK_SHARD.capacity;
		const n = next * SHARD_FLOATS;
		d.copyWithin(n, o, o + SHARD_FLOATS);
		const x = d[o] + vx / speed * path;
		const y = d[o + 1] + vy / speed * path;
		const away = Math.hypot(x - met.x, y - met.y) || 1;
		const nx = (x - met.x) / away;
		const ny = (y - met.y) / away;
		const into = (vx * nx + vy * ny) / speed;
		const left = arriving * ROCK_SHARD.bounce;
		d[n] = x;
		d[n + 1] = y;
		d[n + 2] = (vx / speed - 2 * into * nx) * left;
		d[n + 3] = (vy / speed - 2 * into * ny) * left;
		d[n + 4] = particlePositionAt(d[o + 4], d[o + 5], ROCK_SHARD.drag, flown);
		d[n + 5] = -d[o + 5] * Math.exp(-ROCK_SHARD.drag * flown) * 1.4;
		d[n + 6] = d[o + 6] + flown;
		d[n + 7] = d[o + 7] - flown;
		d[n + 14] = flown;
		d[n + 15] = flown;
		d[o + 15] = d[o + 7] - flown;
		d[o + 7] = flown;
		d[o + 16] = 0;
		this.live += 1;
	}
	/** Hot motes hung along the first stretch of a shard's path, each lit as the shard passes it. */
	trail(index, particles) {
		const d = this.rows;
		const o = index * SHARD_FLOATS;
		const hot = rockSurface(d[o + 9]).veinColor;
		const size = d[o + 8];
		for (let i = 1; i <= ROCK_SHARD.trail; i++) {
			const age = i / ROCK_SHARD.trail * ROCK_SHARD.trailSeconds;
			if (age >= d[o + 7]) return;
			const cooled = 1 - age / (ROCK_SHARD.trailSeconds * 1.3);
			particles.spawn({
				x: particlePositionAt(d[o], d[o + 2], ROCK_SHARD.drag, age),
				y: particlePositionAt(d[o + 1], d[o + 3], ROCK_SHARD.drag, age),
				vx: 0,
				vy: 0,
				t0: d[o + 6] + age,
				life: ROCK_SHARD.trailLife,
				size0: Math.min(16, size * .95),
				size1: 1,
				r: hot[0],
				g: hot[1],
				b: hot[2],
				a: .75 * cooled,
				kind: PARTICLE_KIND.glow,
				drag: 0,
				seed: this.random()
			});
		}
	}
	/** A big chunk's last moment: it falls to crumbs in a puff of its own dust. */
	crumble(o, x, y, frame) {
		const d = this.rows;
		const mineral = d[o + 9];
		const size = d[o + 8];
		const tint = rockSurface(mineral).identity;
		const from = {
			x,
			y,
			vx: d[o + 2] * Math.exp(-ROCK_SHARD.drag * d[o + 7]),
			vy: d[o + 3] * Math.exp(-ROCK_SHARD.drag * d[o + 7]),
			spin: 0,
			angle: 0,
			size,
			mineral,
			seed: d[o + 10]
		};
		for (let i = 0; i < ROCK_SHARD.crumbs; i++) {
			const angle = this.random() * Math.PI * 2;
			const share = ROCK_SHARD.crumb[0] + (ROCK_SHARD.crumb[1] - ROCK_SHARD.crumb[0]) * this.random();
			this.spawn(from, frame.time, angle, size * (.1 + .6 * this.random()), 6 + 70 * this.random() ** 2, size * share, false, ROCK_FLAKE);
			const lit = .3 + .4 * this.random();
			frame.particles.spawn({
				x: x + Math.cos(angle) * size * .3,
				y: y + Math.sin(angle) * size * .3,
				vx: Math.cos(angle) * 16,
				vy: Math.sin(angle) * 16,
				t0: frame.time,
				life: .5 + .4 * this.random(),
				size0: size * .4,
				size1: size * 1.1,
				r: tint[0] * lit,
				g: tint[1] * lit,
				b: tint[2] * lit,
				a: .34,
				kind: PARTICLE_KIND.smoke,
				drag: 1.4,
				seed: this.random()
			});
		}
	}
	/** The chunk damage knocked out of a rock, tumbling off along `direction` (radians) from (x, y). */
	chunk(rock, direction, time, lead) {
		this.spawn(rock, time - lead * .5, direction, 0, 70, rock.size * .34, true, ROCK_CHUNK);
		for (let i = 0; i < 4; i++) {
			const aside = direction + (this.random() - .5) * 1.6;
			const size = Math.max(ROCK_CHIP.floor, rock.size * (.08 + .08 * this.random()));
			this.spawn(rock, time - lead * .5, aside, 0, 90 + 120 * this.random(), size, true, ROCK_CHIP);
		}
	}
	/** Chips a laser knocked off the face whose outward normal is (nx, ny), at the contact point `rock.x, rock.y`. */
	chip(rock, nx, ny, time, lead, count) {
		const facing = Math.atan2(ny, nx);
		for (let i = 0; i < count; i++) {
			const direction = facing + (this.random() - .5) * 2 * ROCK_CHIP.spread;
			const size = Math.max(ROCK_CHIP.floor, rock.size * (ROCK_CHIP.sizeMin + (ROCK_CHIP.sizeMax - ROCK_CHIP.sizeMin) * this.random()));
			const kick = ROCK_CHIP.kickMin + (ROCK_CHIP.kickMax - ROCK_CHIP.kickMin) * this.random();
			this.spawn(rock, time - lead * (.5 + .5 * this.random()), direction, 0, kick, size, true, ROCK_CHIP);
		}
	}
	/** A flake chipped off a failing rock's rim at effects time `time`. */
	flake(rock, time) {
		const direction = this.random() * Math.PI * 2;
		const size = Math.max(ROCK_FLAKE.floor, rock.size * (ROCK_FLAKE.sizeMin + (ROCK_FLAKE.sizeMax - ROCK_FLAKE.sizeMin) * this.random()));
		const kick = ROCK_FLAKE.kickMin + (ROCK_FLAKE.kickMax - ROCK_FLAKE.kickMin) * this.random();
		this.spawn(rock, time, direction, rock.size * .85, kick, size, false, ROCK_FLAKE);
	}
	/** Add every live shard to the frame at its pose for `frame.time`. */
	emit(frame) {
		if (this.live === 0) return;
		const time = frame.time;
		let live = 0;
		for (let i = 0; i < ROCK_SHARD.capacity; i++) {
			const o = i * SHARD_FLOATS;
			const d = this.rows;
			const life = d[o + 7];
			if (life <= 0) continue;
			const age = time - d[o + 6];
			if (age >= life) {
				if (d[o + 16] === 1) this.crumble(o, particlePositionAt(d[o], d[o + 2], ROCK_SHARD.drag, life), particlePositionAt(d[o + 1], d[o + 3], ROCK_SHARD.drag, life), frame);
				d[o + 7] = 0;
				continue;
			}
			live += 1;
			if (age < 0) continue;
			const flown = d[o + 14];
			const progress = Math.min(1, (age + flown) / (life + d[o + 15]));
			const x = particlePositionAt(d[o], d[o + 2], ROCK_SHARD.drag, age);
			const y = particlePositionAt(d[o + 1], d[o + 3], ROCK_SHARD.drag, age);
			const waning = Math.max(0, progress - ROCK_SHARD.shrinkFrom) / (1 - ROCK_SHARD.shrinkFrom);
			const size = d[o + 8] * (d[o + 16] === 1 ? 1 - .12 * waning : 1 - waning * waning);
			if (!frame.isVisible(x, y, size)) continue;
			const angle = particlePositionAt(d[o + 4], d[o + 5], ROCK_SHARD.drag, age);
			const mineral = d[o + 9];
			const hot = d[o + 12];
			const heat = hot > 0 ? Math.max(0, 1 - (age + flown) / ROCK_SHARD.hotSeconds) ** 2 * hot : 0;
			pushRock(frame, x, y, size, angle, {
				form: rockForms.shard(mineral, d[o + 11]),
				mineral,
				seed: d[o + 10],
				glow: rockSurface(mineral).core * .6 * (1 - progress),
				lift: ROCK_SHARD.liftStart + (ROCK_SHARD.liftEnd - ROCK_SHARD.liftStart) * progress,
				damage: d[o + 13] * (1 - progress),
				heat,
				alpha: 1
			});
		}
		this.live = live;
	}
	clear() {
		for (let i = 0; i < ROCK_SHARD.capacity; i++) this.rows[i * SHARD_FLOATS + 7] = 0;
		this.live = 0;
	}
	spawn(rock, time, direction, reach, kick, size, hot, lives) {
		const index = this.head;
		this.head = (this.head + 1) % ROCK_SHARD.capacity;
		const o = index * SHARD_FLOATS;
		const d = this.rows;
		const ux = Math.cos(direction);
		const uy = Math.sin(direction);
		d[o] = rock.x + ux * reach;
		d[o + 1] = rock.y + uy * reach;
		d[o + 2] = rock.vx - uy * rock.spin * reach + ux * kick;
		d[o + 3] = rock.vy + ux * rock.spin * reach + uy * kick;
		d[o + 4] = rock.angle + this.random() * Math.PI * 2;
		const tumble = ROCK_SHARD.spinMin + (ROCK_SHARD.spinMax - ROCK_SHARD.spinMin) * this.random();
		d[o + 5] = rock.spin + (this.random() < .5 ? -tumble : tumble);
		d[o + 6] = time;
		d[o + 7] = lives.lifeMin + (lives.lifeMax - lives.lifeMin) * this.random();
		d[o + 8] = size;
		d[o + 9] = rock.mineral;
		d[o + 10] = (rock.seed * 31 + index * 7 + 1) % 65521;
		d[o + 11] = Math.floor(8 * this.random());
		d[o + 12] = hot ? .55 : 0;
		d[o + 13] = hot ? .7 : .35;
		d[o + 14] = 0;
		d[o + 15] = 0;
		d[o + 16] = 0;
		this.live += 1;
	}
};

/**
* Everything a rock does on screen besides sitting lit in its mineral: the
* flash, wobble and chips of a laser hit, the flash, dust and sparks where two
* rocks knock together, the fissures that spread from the side it was first
* struck, the flakes and vapour of a failing rock, and the break: a short
* visual hit-stop, then a shatter into shards of its own mineral with a small
* white-hot core, sparks, lingering embers, a tinted dust cloud and a ring.
*
* Every event is drawn from the first frame after it arrives, at its peak, and
* bursts spawn already a little way into their flight (`firstFrameLead`), so
* one frame tells the whole story however long frames are: a slow frame never
* freezes a rock white or stacks a burst's sparks on one point.
*
* A bolt lands on the frame it is drawn touching a rock: the flash, spray and
* wobble start at once and the bolt is gone, and the server's own report of
* that hit, a round trip later, adds nothing. Every blow and break also throws
* a short light in the mineral's color over the rocks, hulls and floor round it.
*/
var SPARK = hexToRgb("#FDE68A");
var SMOKE = hexToRgb("#3B3F4F");
var WHITE_HOT = [
	1.7,
	1.65,
	1.55
];
var VAPOUR = [
	.62,
	.72,
	.8
];
/**
* A shot-apart rock holds still and hot for a moment (`rockBreakHoldMs`; the
* simulation never stops), then bursts. Fragments the server
* spawned from it stay hidden until it bursts and are born hot, cooling over
* `bornMs`. A rock created within `matchMs` of a break and touching it is one
* of its fragments.
*/
var ROCK_BREAK = {
	bornMs: 260,
	matchMs: 250,
	forgetMs: 600
};
/**
* A burst spawned on a frame is drawn up to this many seconds into its flight
* (each particle between half and all of it, never more than the frame that
* just passed), so the first frame already shows it opening.
*/
var FIRST_FRAME_LEAD = .12;
/** Damaged rocks shed flakes above `flakeFrom` damage, and smoke and embers above `vapourFrom`, per second at full damage. */
var ROCK_WEAR = {
	flakeFrom: .22,
	flakeRate: 9,
	vapourFrom: .5,
	vapourRate: 7,
	emberRate: 10
};
/** A struck pit keeps venting dust and embers until it cools: rates per second at its hottest. */
var PIT_VENT = {
	dustRate: 9,
	emberRate: 20
};
var MAX_PENDING = 32;
/** A server hit report within this long of a landed bolt is that bolt's. */
var LANDED_MS = 700;
/** Lights thrown by blows and breaks: reach past the rock's radius, brightness and life. */
var BLOW_LIGHT = {
	hit: {
		reach: 90,
		reachPerRadius: 1.8,
		intensity: 1.3,
		lifeMs: 170
	},
	knock: {
		reach: 110,
		reachPerRadius: 0,
		intensity: 1.2,
		lifeMs: 190
	},
	break: {
		reach: 190,
		reachPerRadius: 4,
		intensity: 2.3,
		lifeMs: 520
	}
};
/** Shards never fly farther than this from the rock they left, in world units. */
var SHARD_REACH = 280;
/** Camera push of a burst: from `least` CSS pixels up with the radius to `most`, weaker with distance. */
var BREAK_KICK = {
	least: 6,
	perRadius: .11,
	most: 16,
	farAway: 700
};
/** Where a rock is mirror-faced, the polygon bolts bounce off. */
function mirrorOf(roid) {
	return isMirrorRock(roid) ? roid.offsets : void 0;
}
function damageOf(roid) {
	return roid.maxHealth > 0 ? Math.min(1, Math.max(0, 1 - roid.health / roid.maxHealth)) : 0;
}
function hashId$1(id) {
	let hash = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
	return (hash >>> 0) % 65521;
}
/** A mineral's identity lifted `share` toward white. */
function lifted(identity, share) {
	return [
		identity[0] + (1 - identity[0]) * share,
		identity[1] + (1 - identity[1]) * share,
		identity[2] + (1 - identity[2]) * share
	];
}
/** A mineral's saturated glow: its identity with the grey pulled out. */
function saturated(identity) {
	const grey = Math.min(identity[0], identity[1], identity[2]) * .7;
	return [
		identity[0] - grey + .08,
		identity[1] - grey + .08,
		identity[2] - grey + .08
	];
}
function scaled(color, by) {
	return [
		color[0] * by,
		color[1] * by,
		color[2] * by
	];
}
/** Dust ground off a mineral: `share` of it in the mineral's color, warmed toward its own light. */
function dustOf({ identity, veinColor }, share) {
	const channel = (c) => SMOKE[c] * (1 - share) + (identity[c] * .6 + veinColor[c] * .4) * share;
	return [
		channel(0),
		channel(1),
		channel(2)
	];
}
var RockEffects = class {
	random;
	pulses = new RockPulses();
	shards;
	pose = {
		flash: 0,
		scorch: 0,
		turn: 0,
		squash: 0,
		punch: 0,
		hitX: 1,
		hitY: 0,
		knockX: 0,
		knockY: 0
	};
	breaking = [];
	/** Recent breaks, to tell a fragment the server spawned from a rock entering view. */
	recentBreaks = [];
	/** Rocks created in the last moments, and when each arrived. */
	born = /* @__PURE__ */ new Map();
	/** Where each rock was first struck (rock-local unit direction): its fissures open there. */
	struck = /* @__PURE__ */ new Map();
	chips = [];
	contacts = [];
	/** Bolts that landed in a rock. The server's word to drop one arrives later; none is drawn again. */
	landed = /* @__PURE__ */ new WeakSet();
	/** Where each bolt was at the last repaint, which may be many ticks back on a slow device. */
	drawnAt = /* @__PURE__ */ new WeakMap();
	/** Hits seen on screen the server has yet to report, and reports with no bolt seen, by rock. */
	awaited = /* @__PURE__ */ new Map();
	reported = /* @__PURE__ */ new Map();
	/** Damage stage each rock was last drawn at: a new one throws the chunk it lost. */
	stages = /* @__PURE__ */ new Map();
	lights = [];
	/**
	* How hard this frame's rock bursts push the camera, in CSS pixels, and which way
	* (the bigger and nearer the rock, the harder); read by the scene builder.
	*/
	burstKick = {
		amplitude: 0,
		x: 0,
		y: 0
	};
	/** Rocks a break's shards bounce off, gathered once per burst. */
	obstacles = [];
	/** Seconds the frame being built follows the last one, capped: how far a new burst may lead. */
	lead = 0;
	constructor(random) {
		this.random = random;
		this.shards = new RockShards(random);
	}
	/**
	* A rock was shot apart in front of the player: it holds, then shatters
	* into its mineral, the shards and bursts carrying on its `motion`.
	*/
	queueBreak(roid, motion, nowMs) {
		const record = {
			x: roid.position.x,
			y: roid.position.y,
			radius: roid.r,
			startedMs: nowMs,
			burstMs: null
		};
		if (this.recentBreaks.length >= MAX_PENDING) this.recentBreaks.shift();
		this.recentBreaks.push(record);
		const struck = this.struck.get(roid.id);
		this.struck.delete(roid.id);
		this.stages.delete(roid.id);
		this.awaited.delete(roid.id);
		this.reported.delete(roid.id);
		if (this.breaking.length >= MAX_PENDING) {
			record.burstMs = nowMs;
			return;
		}
		this.breaking.push({
			rock: {
				x: roid.position.x,
				y: roid.position.y,
				vx: motion.velocity.x * GAME.FPS,
				vy: motion.velocity.y * GAME.FPS,
				spin: motion.spin * GAME.FPS,
				angle: roid.angle,
				size: roid.r,
				mineral: rockMineralId(roid.material),
				seed: hashId$1(roid.id)
			},
			material: roid.material,
			mirror: mirrorOf(roid),
			damage: damageOf(roid),
			struckX: struck?.x ?? 0,
			struckY: struck?.y ?? 0,
			heldFrom: null,
			record
		});
	}
	/** A rock entered the belt; if it is a fragment of a fresh break, it is born from the burst. */
	noteCreated(roid, nowMs) {
		if (this.born.size < 256) this.born.set(roid.id, nowMs);
	}
	/**
	* The server's report that a bolt chipped a rock at world point `at`. A bolt
	* already seen landing there has told the story; otherwise it lands now.
	*/
	queueHit(roid, at, nowMs) {
		if (this.take(this.awaited, roid.id, nowMs)) return;
		this.note(this.reported, roid.id, nowMs);
		this.land(roid, at, null);
	}
	/** Whether `bolt` has landed in a rock, so it must not be drawn. */
	hides(bolt) {
		return this.landed.has(bolt);
	}
	/** Land every bolt that reached a rock's hit circle since the last frame. */
	landBolts(roids, bolts, nowMs) {
		for (const bolt of bolts) {
			if (bolt.explodeTime > 0 || this.landed.has(bolt)) continue;
			const { position: to, bounceCount } = bolt;
			const last = this.drawnAt.get(bolt);
			const from = last?.bounceCount === bounceCount ? last : bolt.prevPosition;
			this.drawnAt.set(bolt, {
				x: to.x,
				y: to.y,
				bounceCount
			});
			let nearest;
			let first = 2;
			for (const roid of roids) {
				if (isMirrorRock(roid) || !canDrawAsteroid(roid) || !isAsteroidLit(roid)) continue;
				const at = segmentCircleContact(from, to, roid.position, roid.r);
				if (at !== void 0 && at < first) {
					first = at;
					nearest = roid;
				}
			}
			if (nearest === void 0) continue;
			this.landed.add(bolt);
			if (this.take(this.reported, nearest.id, nowMs)) continue;
			this.note(this.awaited, nearest.id, nowMs);
			this.land(nearest, {
				x: from.x + (to.x - from.x) * first,
				y: from.y + (to.y - from.y) * first
			}, bolt.velocity);
		}
	}
	note(book, id, nowMs) {
		const times = book.get(id);
		if (times) times.push(nowMs);
		else if (book.size < 256) book.set(id, [nowMs]);
	}
	/** Cross one fresh entry for `id` off `book`; false when it holds none. */
	take(book, id, nowMs) {
		const times = book.get(id);
		if (!times) return false;
		while (times.length > 0 && nowMs - times[0] > LANDED_MS) times.shift();
		const found = times.shift() !== void 0;
		if (times.length === 0) book.delete(id);
		return found;
	}
	/** A bolt flying along `flight` struck `roid` at `at`: the face flashes, the rock wobbles, chips fly. */
	land(roid, at, flight) {
		const local = this.pulses.strike(roid, at);
		if (!this.struck.has(roid.id) && this.struck.size < 256) this.struck.set(roid.id, local);
		if (this.chips.length >= MAX_PENDING) return;
		const struck = this.struck.get(roid.id) ?? local;
		const seed = hashId$1(roid.id);
		const mirror = mirrorOf(roid);
		const form = mineralRockForm({
			seed,
			material: roid.material,
			damage: damageOf(roid),
			struckX: struck.x,
			struckY: struck.y,
			...mirror ? { mirror } : {}
		});
		const reach = roid.r * rockForms.reach(form, Math.atan2(local.y, local.x));
		const dx = at.x - roid.position.x;
		const dy = at.y - roid.position.y;
		const length = Math.hypot(dx, dy) || 1;
		const nx = dx / length;
		const ny = dy / length;
		let outX = nx;
		let outY = ny;
		const speed = flight ? Math.hypot(flight.x, flight.y) : 0;
		if (flight && speed > 0) {
			const into = (flight.x * nx + flight.y * ny) / speed;
			outX = flight.x / speed - 2 * into * nx + nx * .6;
			outY = flight.y / speed - 2 * into * ny + ny * .6;
			const out = Math.hypot(outX, outY) || 1;
			outX /= out;
			outY /= out;
		}
		const x = roid.position.x + nx * reach;
		const y = roid.position.y + ny * reach;
		this.chips.push({
			x,
			y,
			nx,
			ny,
			outX,
			outY,
			vx: roid.velocity.x * GAME.FPS,
			vy: roid.velocity.y * GAME.FPS,
			size: roid.r,
			seed,
			mineral: rockMineralId(roid.material),
			damage: damageOf(roid)
		});
		this.throwLight(x + nx * 8, y + ny * 8, roid.r, rockMineralId(roid.material), BLOW_LIGHT.hit, 1);
	}
	throwLight(x, y, radius, mineral, look, strength) {
		if (this.lights.length >= MAX_PENDING) this.lights.shift();
		this.lights.push({
			x,
			y,
			reach: look.reach + radius * look.reachPerRadius,
			intensity: look.intensity * strength,
			color: lifted(rockSurface(mineral).veinColor, .15),
			bornMs: null,
			lifeMs: look.lifeMs
		});
	}
	/** Every burning light on the bodies and the floor round it, fading out. Call after all steady lights. */
	shineLights(frame, nowMs) {
		let kept = 0;
		for (const light of this.lights) {
			light.bornMs ??= nowMs;
			const left = 1 - (nowMs - light.bornMs) / light.lifeMs;
			if (left <= 0) continue;
			this.lights[kept++] = light;
			const intensity = light.intensity * left * left;
			pushBurstLight(frame, light.x, light.y, light.reach, intensity, light.color);
			const reach = light.reach * 1.25;
			const floor = {
				color: light.color,
				reach,
				intensity: intensity * 1.3
			};
			pushFloorLight(frame, light.x, light.y, floor, true);
		}
		this.lights.length = kept;
	}
	/** Physical contacts near this pilot: touched rocks flash and wobble; rock on rock throws sparks and dust. */
	queueImpacts(impacts) {
		this.pulses.noteImpacts(impacts);
		for (const impact of impacts) {
			if (this.contacts.length >= MAX_PENDING) break;
			if (impact.kinds[0] !== "rock" || impact.kinds[1] !== "rock") continue;
			this.contacts.push({
				x: impact.position.x,
				y: impact.position.y,
				nx: impact.normal.x,
				ny: impact.normal.y,
				strength: Math.min(1.3, Math.max(.45, impact.speed / .8))
			});
		}
	}
	reset() {
		this.pulses.clear();
		this.chips.length = 0;
		this.contacts.length = 0;
		this.breaking.length = 0;
		this.recentBreaks.length = 0;
		this.born.clear();
		this.struck.clear();
		this.awaited.clear();
		this.reported.clear();
		this.stages.clear();
		this.lights.length = 0;
		this.shards.clear();
	}
	/** Draw every rock in view with its hit pose, wear and birth heat, then the breaks, shards and bursts. */
	draw(frame, roids, bolts, nowMs, dtMs) {
		this.burstKick.amplitude = 0;
		this.lead = Math.min(FIRST_FRAME_LEAD, Math.max(0, dtMs / 1e3));
		this.landBolts(roids, bolts, nowMs);
		rockForms.warmShard();
		const latchNow = performance.now();
		this.pulses.beginFrame(roids, nowMs);
		this.forget(nowMs);
		const pose = this.pose;
		const still = !cameraMotionAllowed();
		const seconds = dtMs / 1e3;
		for (const roid of roids) {
			if (!canDrawAsteroid(roid) || !isAsteroidLit(roid) || !frame.isVisible(roid.position.x, roid.position.y, roid.r)) continue;
			const heat = this.birthHeat(roid, nowMs);
			if (heat < 0) continue;
			const damage = damageOf(roid);
			this.pulses.pose(roid, nowMs, still, pose);
			const kick = asteroidLatchKick(roid.id, latchNow);
			const rockLight = FLOOR_LIGHT.rock;
			pushFloorLight(frame, roid.position.x, roid.position.y, {
				color: mineralLook(roid.material).identity,
				reach: rockLight.reach + roid.r * rockLight.reachPerRadius,
				intensity: rockLight.intensity,
				shadow: roid.r * rockLight.shadow
			});
			const seed = hashId$1(roid.id);
			const struck = this.struck.get(roid.id);
			const mirror = mirrorOf(roid);
			emitMineralRock(frame, {
				x: roid.position.x + kick + pose.knockX * roid.r,
				y: roid.position.y + kick * .35 + pose.knockY * roid.r,
				size: roid.r,
				angle: roid.angle + pose.turn,
				seed,
				material: roid.material,
				damage,
				surge: roid.surge === true,
				nowMs,
				pose,
				heat,
				...struck ? {
					struckX: struck.x,
					struckY: struck.y
				} : {},
				...mirror ? { mirror } : {}
			});
			if (!mirror) this.loseChunks(frame, roid, seed, damage, struck);
			if (pose.scorch > 0) this.vent(frame, roid, pose, seconds);
			if (damage > ROCK_WEAR.flakeFrom && seconds > 0) this.wear(frame, roid, seed, damage, seconds);
		}
		this.holdBreaks(frame, roids, nowMs, dtMs);
		this.shards.emit(frame);
		this.burstChips(frame);
		this.burstContacts(frame, roids);
	}
	/** Damage opened a new bite in the rock: the chunk that sat there tumbles away in dust and sparks. */
	loseChunks(frame, roid, seed, damage, struck) {
		const stage = rockWearStage(damage);
		const before = this.stages.get(roid.id);
		if (before === stage) return;
		if (this.stages.size >= 512) this.stages.clear();
		this.stages.set(roid.id, stage);
		if (before === void 0) return;
		const fault = rockFaultAngle(seed, struck?.x ?? 0, struck?.y ?? 0);
		for (let bite = before; bite < stage; bite++) {
			const angle = roid.angle + rockBiteAngle(seed, bite, fault);
			const nx = Math.cos(angle);
			const ny = Math.sin(angle);
			const x = roid.position.x + nx * roid.r * .78;
			const y = roid.position.y + ny * roid.r * .78;
			const rock = {
				...shattered(roid, seed),
				x,
				y
			};
			this.shards.chunk(rock, angle, frame.time, this.lead);
			this.dust(frame, rock, roid.r * .5, 5, .5);
			this.throwLight(x, y, roid.r, rock.mineral, BLOW_LIGHT.hit, 1.2);
		}
	}
	/** The pit a bolt burned goes on smoking and spitting embers off the rim until it cools. */
	vent(frame, roid, pose, seconds) {
		const toward = roid.angle + Math.atan2(pose.hitY, pose.hitX);
		const surface = rockSurface(rockMineralId(roid.material));
		const power = Math.min(1.8, Math.max(.8, Math.sqrt(roid.r / 28)));
		const puff = this.random() < PIT_VENT.dustRate * pose.scorch * seconds;
		const ember = this.random() < PIT_VENT.emberRate * pose.scorch * seconds;
		const angle = toward + (this.random() - .5) * .7;
		const ux = Math.cos(angle);
		const uy = Math.sin(angle);
		const x = roid.position.x + ux * roid.r * .88;
		const y = roid.position.y + uy * roid.r * .88;
		const vx = roid.velocity.x * GAME.FPS;
		const vy = roid.velocity.y * GAME.FPS;
		if (puff) {
			const speed = (22 + 26 * this.random()) * power;
			this.particle(frame, PARTICLE_KIND.dust, x, y, vx + ux * speed, vy + uy * speed, .8 + .5 * this.random(), 5 * power, (15 + 8 * this.random()) * power, dustOf(surface, .75), .6, 1.3, 0);
		}
		if (ember) {
			const speed = (40 + 90 * this.random()) * power;
			this.particle(frame, PARTICLE_KIND.glow, x, y, vx + ux * speed, vy + uy * speed, .5 + .6 * this.random(), 2.2 + this.random(), .6, lifted(saturated(surface.identity), .25), .95, 1.8, 0);
		}
	}
	/**
	* A failing rock sheds: flakes chip off its rim, and past `vapourFrom` it
	* smokes (ice steams pale) and embers drift off its glowing fissures.
	*/
	wear(frame, roid, seed, damage, seconds) {
		const rock = shattered(roid, seed);
		const flakeChance = (damage - ROCK_WEAR.flakeFrom) / (1 - ROCK_WEAR.flakeFrom) * ROCK_WEAR.flakeRate * seconds;
		if (this.random() < flakeChance) this.shards.flake(rock, frame.time);
		if (damage <= ROCK_WEAR.vapourFrom) return;
		const failing = (damage - ROCK_WEAR.vapourFrom) / (1 - ROCK_WEAR.vapourFrom);
		if (this.random() < failing * ROCK_WEAR.vapourRate * seconds) {
			const angle = this.random() * Math.PI * 2;
			const at = roid.r * (.3 + .5 * this.random());
			const icy = roid.material === "ice";
			this.particle(frame, PARTICLE_KIND.smoke, roid.position.x + Math.cos(angle) * at, roid.position.y + Math.sin(angle) * at, rock.vx + Math.cos(angle) * 14, rock.vy + Math.sin(angle) * 14 - 18, .9 + this.random() * .6, roid.r * .18, roid.r * .55, icy ? VAPOUR : dustOf(mineralLook(roid.material), .2), icy ? .32 : .42, 1.2, 0);
		}
		if (this.random() < failing * ROCK_WEAR.emberRate * seconds) {
			const angle = this.random() * Math.PI * 2;
			const at = roid.r * (.5 + .45 * this.random());
			this.particle(frame, PARTICLE_KIND.glow, roid.position.x + Math.cos(angle) * at, roid.position.y + Math.sin(angle) * at, rock.vx + Math.cos(angle) * 30, rock.vy + Math.sin(angle) * 30 - 10, .5 + this.random() * .5, 1.6 + this.random() * 1.4, .6, lifted(saturated(mineralLook(roid.material).identity), .3), .9, 1.8, 0);
		}
	}
	/** Born-hot heat of a rock this frame: 0 for an ordinary rock, -1 while a fragment waits in the burst. */
	birthHeat(roid, nowMs) {
		const createdMs = this.born.get(roid.id);
		if (createdMs === void 0) return 0;
		const parent = this.recentBreaks.find((rock) => Math.abs(rock.startedMs - createdMs) <= ROCK_BREAK.matchMs && Math.hypot(rock.x - roid.position.x, rock.y - roid.position.y) <= rock.radius + roid.r);
		if (parent === void 0) {
			this.born.delete(roid.id);
			return 0;
		}
		if (parent.burstMs === null) return -1;
		const age = nowMs - parent.burstMs;
		if (age >= ROCK_BREAK.bornMs) {
			this.born.delete(roid.id);
			return 0;
		}
		return .85 * (1 - Math.max(0, age) / ROCK_BREAK.bornMs) ** 2;
	}
	forget(nowMs) {
		for (const [id, createdMs] of this.born) if (nowMs - createdMs > ROCK_BREAK.forgetMs) this.born.delete(id);
		while (this.recentBreaks.length > 0 && (this.recentBreaks[0]?.burstMs ?? nowMs) < nowMs - ROCK_BREAK.forgetMs) this.recentBreaks.shift();
	}
	/**
	* Each shot-apart rock holds where it broke, still and hot, through the
	* hit-stop (when frames are short enough to show one); then it shatters.
	*/
	holdBreaks(frame, roids, nowMs, dtMs) {
		const hold = rockBreakHoldMs(dtMs);
		let kept = 0;
		for (const entry of this.breaking) {
			entry.heldFrom ??= nowMs;
			const age = nowMs - entry.heldFrom;
			const rock = entry.rock;
			if (age < hold) {
				this.breaking[kept++] = entry;
				if (frame.isVisible(rock.x, rock.y, rock.size)) emitMineralRock(frame, {
					x: rock.x,
					y: rock.y,
					size: rock.size * (1 - .03 * (age / hold)),
					angle: rock.angle,
					seed: rock.seed,
					material: entry.material,
					damage: Math.max(entry.damage, .95),
					surge: false,
					nowMs,
					heat: .2 + .25 * (age / hold),
					struckX: entry.struckX,
					struckY: entry.struckY,
					...entry.mirror ? { mirror: entry.mirror } : {}
				});
				continue;
			}
			entry.record.burstMs = nowMs;
			if (frame.isVisible(rock.x, rock.y, rock.size * 3)) this.shatter(frame, rock, roids);
		}
		this.breaking.length = kept;
	}
	/**
	* The burst: a white-hot core no wider than the rock for a frame or two,
	* a few big tumbling chunks and a spray of shards of its mineral, sparks, embers that linger, a tinted dust
	* cloud and a ring.
	*/
	shatter(frame, rock, roids) {
		const identity = rockSurface(rock.mineral).identity;
		const bright = lifted(rockSurface(rock.mineral).veinColor, .25);
		const glow = lifted(saturated(identity), .2);
		const r = burstRadius(rock.size);
		this.dust(frame, rock, r * 1.1, Math.min(24, 13 + Math.round(r / 8)), 1);
		this.gatherObstacles(rock, roids);
		this.shards.shatter(rock, frame.time, this.lead, this.obstacles, frame.particles);
		this.kickCamera(frame, rock, r);
		this.throwLight(rock.x, rock.y, r, rock.mineral, BLOW_LIGHT.break, 1);
		this.particle(frame, PARTICLE_KIND.flash, rock.x, rock.y, 0, 0, .09, r * .5, r * .2, WHITE_HOT, .7, 0, 0);
		this.particle(frame, PARTICLE_KIND.flash, rock.x, rock.y, 0, 0, .24, r * 1.5, r * 2.2, scaled(glow, 1.1), .28, 0, 0);
		const billows = Math.min(20, 9 + Math.round(r / 9));
		const fire = scaled(rockSurface(rock.mineral).veinColor, 1.35);
		const swirl = this.random() * Math.PI * 2;
		for (let i = 0; i < billows; i++) {
			const angle = swirl + (i + .6 * this.random()) * 2.4;
			const from = r * (.1 + .5 * this.random());
			const speed = r * (1.2 + 3.2 * this.random());
			const size = r * (.24 + .2 * this.random());
			this.particle(frame, PARTICLE_KIND.flash, rock.x + Math.cos(angle) * from, rock.y + Math.sin(angle) * from, rock.vx * .7 + Math.cos(angle) * speed, rock.vy * .7 + Math.sin(angle) * speed, .3 + .36 * this.random(), size * 1.4, size * 2.6, fire, .24, 3.4, this.spread());
		}
		const sparks = Math.min(300, 70 + Math.round(r * 2.9));
		for (let i = 0; i < sparks; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = (i % 3 === 0 ? 560 : 120) + 520 * this.random();
			const from = r * (.15 + .95 * Math.sqrt(this.random()));
			this.particle(frame, PARTICLE_KIND.spark, rock.x + Math.cos(angle) * from, rock.y + Math.sin(angle) * from, rock.vx + Math.cos(angle) * speed, rock.vy + Math.sin(angle) * speed, .28 + this.random() * .55, i < sparks / 4 ? 2.4 : 1.4, .5, i % 6 === 0 ? SPARK : bright, .42, 3.6, i % 2 === 0 ? this.spread() : -.07 * this.random());
		}
		const embers = Math.min(60, 22 + Math.round(r / 2.5));
		for (let i = 0; i < embers; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = 40 + this.random() * 230;
			this.particle(frame, PARTICLE_KIND.glow, rock.x + Math.cos(angle) * r * .4, rock.y + Math.sin(angle) * r * .4, rock.vx * .6 + Math.cos(angle) * speed, rock.vy * .6 + Math.sin(angle) * speed, .9 + this.random(), 1.8 + this.random() * 1.8, .7, glow, .95, 2.2, this.spread());
		}
		for (const [life, reach, color, alpha] of [[
			.3,
			4.2,
			lifted(bright, .5),
			.95
		], [
			.5,
			3,
			glow,
			.6
		]]) this.particle(frame, PARTICLE_KIND.ring, rock.x, rock.y, 0, 0, life, r * .5, r * reach, color, alpha, 0, this.lead * .5);
	}
	/** A shot pickup goes off: sparks and dust of its mineral fill the circle it shoves, and no more. */
	burstPickup(frame, at, radius, material) {
		if (!frame.isVisible(at.x, at.y, radius)) return;
		const mineral = rockMineralId(material);
		const surface = rockSurface(mineral);
		const { x, y } = at;
		this.throwLight(x, y, radius * .4, mineral, BLOW_LIGHT.knock, 1.2);
		this.dust(frame, {
			x,
			y,
			vx: 0,
			vy: 0,
			spin: 0,
			angle: 0,
			size: radius,
			mineral,
			seed: 0
		}, radius * .5, 8, .9);
		const drag = 5;
		const bright = lifted(surface.veinColor, .3);
		for (let i = 0; i < 44; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = radius * drag * (.5 + .5 * this.random());
			this.particle(frame, PARTICLE_KIND.spark, x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, .25 + .3 * this.random(), 2, .5, i % 4 === 0 ? SPARK : bright, .85, drag, this.spread());
		}
		const core = [
			frame,
			PARTICLE_KIND.flash,
			x,
			y,
			0,
			0
		];
		this.particle(...core, .09, radius * .3, radius * .12, WHITE_HOT, .8, 0, 0);
		this.particle(...core, .22, radius * .6, radius * .9, scaled(bright, 1.1), .45, 0, 0);
	}
	/** The rocks near enough for this break's shards to hit. */
	gatherObstacles(rock, roids) {
		this.obstacles.length = 0;
		for (const roid of roids) {
			const away = Math.hypot(roid.position.x - rock.x, roid.position.y - rock.y);
			if (away > rock.size + roid.r * .5 && away < rock.size + roid.r + SHARD_REACH) this.obstacles.push({
				x: roid.position.x,
				y: roid.position.y,
				radius: roid.r
			});
		}
	}
	kickCamera(frame, rock, r) {
		const dx = frame.view.centerX - rock.x;
		const dy = frame.view.centerY - rock.y;
		const away = Math.hypot(dx, dy);
		const near = 1 - .6 * Math.min(1, away / BREAK_KICK.farAway);
		const amplitude = Math.min(BREAK_KICK.most, BREAK_KICK.least + r * BREAK_KICK.perRadius) * near;
		if (amplitude > this.burstKick.amplitude) {
			this.burstKick.amplitude = amplitude;
			this.burstKick.x = away > 1 ? dx / away : 0;
			this.burstKick.y = away > 1 ? dy / away : 1;
		}
	}
	/** Dust in the rock's own tint, spreading, curling and settling; it outlives the shards. */
	dust(frame, rock, r, puffs, strength) {
		const tint = dustOf(rockSurface(rock.mineral), .85);
		const turn = this.random() * Math.PI * 2;
		for (let i = 0; i < puffs; i++) {
			const angle = turn + (i + .7 * this.random()) * 2.4;
			const from = r * (.3 + .7 * this.random());
			const slow = i % 3 !== 0;
			const speed = slow ? 8 + r * (.15 + .35 * this.random()) : 50 + r * (.6 + this.random());
			const size = r * (slow ? .6 + .55 * this.random() : .42);
			const lit = .75 + .45 * this.random();
			this.particle(frame, PARTICLE_KIND.dust, rock.x + Math.cos(angle) * from, rock.y + Math.sin(angle) * from, rock.vx * .5 + Math.cos(angle) * speed, rock.vy * .5 + Math.sin(angle) * speed, (slow ? 1.1 : .7) + this.random() * .9, size * .5, size, scaled(tint, lit), (slow ? .5 + .2 * this.random() : .42) * strength, 1.6, this.spread());
		}
	}
	/**
	* Each laser chip: a hot point with a snap of a ring, sparks and chips off the
	* struck face, and dust and embers that hang there until the next shot. A
	* bigger or more broken rock throws more of it, farther.
	*/
	burstChips(frame) {
		for (const chip of this.chips) {
			if (!frame.isVisible(chip.x, chip.y, 30)) continue;
			const surface = rockSurface(chip.mineral);
			const bright = lifted(surface.identity, .3);
			const glow = lifted(saturated(surface.identity), .2);
			const power = Math.min(2.1, Math.max(.8, Math.sqrt(chip.size / 28))) * (1 + .5 * chip.damage);
			const fan = (reach) => {
				const spread = (this.random() - .5) * reach;
				const cos = Math.cos(spread);
				const sin = Math.sin(spread);
				return [chip.outX * cos - chip.outY * sin, chip.outX * sin + chip.outY * cos];
			};
			const sparks = Math.round(18 * power);
			for (let i = 0; i < sparks; i++) {
				const [ux, uy] = fan(i % 3 === 0 ? 2.6 : 1);
				const speed = (130 + this.random() * 330) * power;
				this.particle(frame, PARTICLE_KIND.spark, chip.x, chip.y, chip.vx + ux * speed, chip.vy + uy * speed, .2 + this.random() * .3, 1.7 + .3 * power, .4, i % 4 === 0 ? SPARK : bright, 1, 5, this.spread());
			}
			const at = [
				frame,
				PARTICLE_KIND.flash,
				chip.x,
				chip.y,
				0,
				0
			];
			this.particle(...at, .07, 8 * power, 3, SPARK, 1.1, 0, 0);
			this.particle(...at, .16, 15 * power, 24 * power, glow, .55, 0, 0);
			this.particle(frame, PARTICLE_KIND.ring, chip.x, chip.y, 0, 0, .18, 4 * power, 24 * power, bright, .6, 0, this.lead * .4);
			const embers = Math.round(4 * power);
			for (let i = 0; i < embers; i++) {
				const [ux, uy] = fan(2.2);
				const speed = 20 + this.random() * 80;
				this.particle(frame, PARTICLE_KIND.glow, chip.x, chip.y, chip.vx + ux * speed, chip.vy + uy * speed, .6 + this.random() * .7, 2.2 + 1.2 * this.random(), .6, glow, .9, 2, this.spread());
			}
			const tint = dustOf(surface, .7);
			for (let i = 0; i < 7; i++) {
				const [ux, uy] = fan(1.8);
				const speed = (26 + this.random() * 60) * power;
				this.particle(frame, PARTICLE_KIND.dust, chip.x, chip.y, chip.vx + ux * speed, chip.vy + uy * speed, .7 + this.random() * .6, 5 * power, (15 + 10 * this.random()) * power, scaled(tint, .8 + .4 * this.random()), .75, 2, this.spread());
			}
			this.shards.chip({
				x: chip.x,
				y: chip.y,
				vx: chip.vx,
				vy: chip.vy,
				spin: 0,
				angle: 0,
				size: Math.min(chip.size, 44),
				mineral: chip.mineral,
				seed: chip.seed
			}, chip.outX, chip.outY, frame.time, this.lead, Math.round(2.2 * power));
		}
		this.chips.length = 0;
	}
	/** Where two rocks knocked together: a pop of light, sparks squeezed out sideways and a puff of dust. */
	burstContacts(frame, roids) {
		for (const contact of this.contacts) {
			if (!frame.isVisible(contact.x, contact.y, 30)) continue;
			const mineral = nearestMineral(roids, contact);
			const surface = rockSurface(mineral);
			const { strength } = contact;
			this.throwLight(contact.x, contact.y, 0, mineral, BLOW_LIGHT.knock, strength);
			const count = Math.round(14 + strength * 18);
			for (let i = 0; i < count; i++) {
				const side = i % 2 === 0 ? 1 : -1;
				const spread = (this.random() - .5) * .9;
				const tx = -contact.ny * side;
				const ty = contact.nx * side;
				const speed = (110 + this.random() * 290) * strength;
				this.particle(frame, PARTICLE_KIND.spark, contact.x, contact.y, (tx + contact.nx * spread) * speed, (ty + contact.ny * spread) * speed, .22 + this.random() * .3, 2, .4, i % 3 === 0 ? SPARK : lifted(surface.identity, .3), 1, 4.4, this.spread());
			}
			const at = [
				frame,
				PARTICLE_KIND.flash,
				contact.x,
				contact.y,
				0,
				0
			];
			this.particle(...at, .1, 9 + 12 * strength, 3, SPARK, strength, 0, 0);
			this.particle(...at, .2, 20 * strength, 34 * strength, saturated(surface.identity), .5, 0, 0);
			for (const side of [1, -1]) this.shards.chip({
				x: contact.x,
				y: contact.y,
				vx: 0,
				vy: 0,
				spin: 0,
				angle: 0,
				size: 34 * strength,
				mineral,
				seed: 7
			}, -contact.ny * side, contact.nx * side, frame.time, this.lead, 2 + Math.round(strength));
			const dust = dustOf(surface, .5);
			for (let i = 0; i < 8; i++) {
				const side = i % 2 === 0 ? 1 : -1;
				const speed = (16 + this.random() * 60) * strength;
				this.particle(frame, PARTICLE_KIND.dust, contact.x, contact.y, -contact.ny * side * speed, contact.nx * side * speed, .7 + this.random() * .6, 5 + 4 * strength, 14 + 14 * strength, scaled(dust, .8 + .4 * this.random()), .6, 1.4, this.spread());
			}
		}
		this.contacts.length = 0;
	}
	/** How far into its flight one particle of a new burst is drawn on its first frame. */
	spread() {
		return this.lead * (.5 + .5 * this.random());
	}
	particle(frame, kind, x, y, vx, vy, life, size0, size1, color, alpha, drag, lead) {
		frame.particles.spawn({
			x,
			y,
			vx,
			vy,
			t0: frame.time - Math.min(lead, life * .4),
			life,
			size0,
			size1,
			r: color[0],
			g: color[1],
			b: color[2],
			a: alpha,
			kind,
			drag,
			seed: this.random()
		});
	}
};
function shattered(roid, seed) {
	return {
		x: roid.position.x,
		y: roid.position.y,
		vx: roid.velocity.x * GAME.FPS,
		vy: roid.velocity.y * GAME.FPS,
		spin: roid.angularVelocity * GAME.FPS,
		angle: roid.angle,
		size: roid.r,
		mineral: rockMineralId(roid.material),
		seed
	};
}
/** The mineral of the rock nearest `at`: a knock's dust and sparks take its color. */
function nearestMineral(roids, at) {
	let best = Number.POSITIVE_INFINITY;
	let material;
	for (const roid of roids) {
		const gap = Math.hypot(roid.position.x - at.x, roid.position.y - at.y) - roid.r;
		if (gap < best) {
			best = gap;
			material = roid.material;
		}
	}
	return rockMineralId(material);
}

/**
* Crew hulls in the lit scene: each Scout and Hauler as its hero model, banked
* into the turn with its lighting following the roll, a crew-colored rim and
* underglow, engine bells that flare with thrust, a muzzle flare and recoil
* nudge when it fires, exhaust ribbons in the pilot's callsign colour, and the lit deploy
* assembly.
*
* Exhaust is a continuous ribbon per nozzle. Every frame the nozzle's drawn
* world position is sampled and given the exhaust velocity it leaves the bell
* with (straight back from the heading at that moment, plus a share of the
* ship's own drift); each sample then coasts and slows in closed form. The
* ribbon joins the samples, newest first, so it starts on the bell, bends
* where the hull turned and tapers as it fades over 200-500 ms.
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
	/** Turn rate (radians per second) that reaches the deepest roll: 45% of a full-rate turn. */
	fullTurnRate: SHIP.TURN_SPEED * Math.PI / 180 * .45,
	/** Time constant of the roll easing toward its target. */
	responseMs: 70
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
/** Exhaust ribbons. */
var ENGINE_TRAIL = {
	/** Sample life at idle-low and at full thrust, seconds. */
	minLife: .22,
	maxLife: .4,
	/** Sample life at full thrust while riding a contour at full bonus speed. */
	boostLife: .5,
	/** Exhaust speed off the bell at full thrust, world units per second per hull radius. */
	exhaustPerRadius: 4,
	/** Share of the ship's own drift the exhaust keeps, so the plume trails off behind it. */
	carry: .6,
	/** Air drag on a sample, per second: the plume slows and spreads into a tail. */
	drag: 2.6,
	/** Brightness of the ribbon at the bell at full thrust. */
	alpha: 1,
	/** How steeply a sample's light falls over its life: the plume is hot at the bell, a wisp at the tail. */
	fadePower: 2.1,
	/** Share of a sample's life over which its white-hot core cools to the crew colour. */
	coolShare: .2,
	/** Standing shock diamonds in the hot core: how many fit in it, and how deep they cut. */
	shocks: 2.5,
	shockDepth: .4,
	/**
	* The crew colour is deepened by this power so the additive plume stays
	* saturated: teal stays green-teal and sky blue stays blue, so a wingman's
	* exhaust alone tells the crews apart.
	*/
	tintPower: 2.1,
	/** Each new sample's width varies by up to this share, smoothed, so the plume flickers and churns. */
	flicker: .4,
	/** How fast (radians per second along the tail) and how far the cooling tail snakes, per half width. */
	wobbleRate: 23,
	wobble: .7,
	/** Passes that round off the path between samples, so a snapped heading bends the tail, never kinks it. */
	smoothing: 6,
	/** A hard turn shortens the tail by up to this share, so a pivot leaves a thin hook, not a ring. */
	turnShorten: .45,
	/** Engine level a spool-up must cross to throw an ignition puff from the bells. */
	ignitePuffAt: .35,
	/** Radius of the glow round each bell at full thrust, per hull radius. */
	haloPerRadius: .24,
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
/** Plume half width at each bell, per hull radius, in the order of `shipBells`. */
var NOZZLE_BORE = {
	scout: [
		.165,
		.12,
		.12
	],
	hauler: [.14, .14]
};
/** Height of the bells above the floor, in outline units, so a banked hull's plume stays on them. */
var BELL_HEIGHT = .12;
/**
* A shot's flare blooms this far ahead of the muzzle, in outline units, so the flash sits
* in open air over the nose (hero hulls draw over every effect) while its light still
* washes the hull.
*/
var FLARE_AHEAD = .07;
/** Firing: a 40-80 ms muzzle flare that lights the nose, and a short recoil nudge. */
var MUZZLE = {
	flareLife: .07,
	flarePerRadius: .2,
	/** The tongue of flame off each barrel at the shot, per hull radius: its length and half width. */
	tongueLength: .8,
	tongueWidth: .085,
	/** Rearward nudge of the drawn hull at the shot, per hull radius. */
	recoilPerRadius: .09,
	recoilMs: 60,
	/** Time constant of the nose light and rim boost after a shot. */
	lightMs: 70,
	/** A shot further than this many hull radii from its ship is not a fresh one. */
	freshRadii: 3
};
var MUZZLE_FLASH = [
	1,
	.95,
	.82
];
/** The engine light of a hull riding a contour at full bonus speed: the contour-speed violet. */
var CONTOUR_BOOST_LIGHT = hexToRgb("#B37BFF");
var CHANNELS = [
	0,
	1,
	2
];
/** Share of the contour-speed violet an engine at full bonus speed takes on. */
var BOOST_TINT_MAX = .55;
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
/** Engine level below which no exhaust leaves the bell. */
var IDLE_LEVEL = .03;
/** Floats per exhaust sample: x0, y0, vx, vy, t0, life, half width, alpha, starts-a-ribbon, weave phase. */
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
function wrapAngle$1(angle) {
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
		flicker: 1
	};
}
/**
* Width of a sample along its life: a flame as wide as the bell that necks down
* over the hot core, then a narrow tail that thins to nothing.
*/
function plumeShape(progress) {
	const flame = Math.max(0, 1 - progress / ENGINE_TRAIL.coolShare);
	return .42 * (1 - progress) ** .7 + .72 * flame ** 1.4;
}
/** Heat of the core along its life: white at the bell, with standing shock diamonds as it cools. */
function plumeHeat(progress) {
	const cooled = progress / ENGINE_TRAIL.coolShare;
	if (cooled >= 1) return 0;
	const shock = .5 - .5 * Math.cos(cooled * ENGINE_TRAIL.shocks * 2 * Math.PI);
	return (1 - cooled) * (1 - ENGINE_TRAIL.shockDepth * shock);
}
function emptyKnot$1() {
	return {
		x: 0,
		y: 0,
		nx: 0,
		ny: 0,
		halfWidth: 0,
		heat: 0,
		r: 0,
		g: 0,
		b: 0,
		alpha: 0
	};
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
	knotX = new Float64Array(ENGINE_TRAIL.maxSamples);
	knotY = new Float64Array(ENGINE_TRAIL.maxSamples);
	knotSample = new Int32Array(ENGINE_TRAIL.maxSamples);
	knotProgress = new Float64Array(ENGINE_TRAIL.maxSamples);
	knotA = emptyKnot$1();
	knotB = emptyKnot$1();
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
		const { ship, crew } = input;
		const isLocal = crew === "local";
		const pose = this.pose(input.id, ship);
		const dt = Math.max(0, Math.min(dtMs, 100));
		const step = wrapAngle$1(ship.angle - pose.angle);
		pose.angle = ship.angle;
		const turnRate = dt > 0 && Math.abs(step) < MAX_TURN_STEP ? step / (dt / 1e3) : 0;
		const bankGoal = Math.max(-1, Math.min(1, turnRate / SHIP_BANK.fullTurnRate)) * SHIP_BANK.maxRadians;
		pose.bank = easeToward(pose.bank, bankGoal, dt, SHIP_BANK.responseMs);
		const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
		const engineGoal = isLocal ? ship.thrusting ? 1 : 0 : Math.max(0, Math.min(1, (speed - SHIP.MAX_VELOCITY * .08) / CRUISE_SPEED));
		pose.engine = easeToward(pose.engine, engineGoal, dt, engineGoal > pose.engine ? ENGINE_TRAIL.riseMs : ENGINE_TRAIL.fallMs);
		const look = CREW_LOOK[crew];
		const livery = input.callsign ?? look.identity;
		const light = CREW_LIGHT[crew];
		const utility = ship.kitId === "hauler" ? haulerUtilityOf(ship) : null;
		const mesh = shipMesh(ship.kitId, utility, ship.loadout);
		const flash = ship.impactFlashFrames > 0 ? ship.impactFlashFrames / SHIP.IMPACT_FLASH_FRAMES : 0;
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
			if (Number.isFinite(ship.hullAssemblyStartedAt) && assembly < 2) this.assemblyFlare(frame, ship, livery);
		}
		const forwardX = Math.cos(ship.angle);
		const forwardY = -Math.sin(ship.angle);
		const fired = this.noteShots(pose, ship);
		pose.recoil = fired ? 1 : pose.recoil * Math.exp(-dt / MUZZLE.recoilMs);
		pose.muzzle = fired ? 1 : pose.muzzle * Math.exp(-dt / MUZZLE.lightMs);
		const nudge = pose.recoil * MUZZLE.recoilPerRadius * ship.r;
		const drawX = ship.position.x - forwardX * nudge;
		const drawY = ship.position.y - forwardY * nudge;
		const pool = this.pool;
		pool.color[0] = livery[0];
		pool.color[1] = livery[1];
		pool.color[2] = livery[2];
		pool.glow = ship.r * UNDERGLOW_PER_RADIUS;
		pool.alpha = light.underglow * (.75 + .25 * pose.engine) * ignition;
		if (pool.alpha > 0) pushLine(frame, "floor", drawX, drawY, drawX, drawY, pool);
		pushMesh(frame, mesh, drawX, drawY, ship.r, -ship.angle, {
			identity: livery,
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
			accent: input.callsign ?? look.identity,
			engine: (.18 + .82 * pose.engine) * ignition,
			muzzle: pose.muzzle * ignition,
			cargo: input.cargo ?? 0,
			cargoLamp: cargoLamp(input.cargo ?? 0, nowMs) * ignition
		});
		const scale = ship.r / bankedReach(mesh, pose.bank);
		if (ignition > 0) {
			this.muzzleTongues(frame, ship, mesh, pose, drawX, drawY, scale, livery);
			if (fired) this.muzzleFlare(frame, ship, mesh, pose.bank, drawX, drawY, scale);
		}
		this.exhaust(frame, ship, pose, mesh, livery, dt, ignition, drawX, drawY, scale);
	}
	pose(id, ship) {
		let pose = this.poses.get(id);
		if (!pose || pose.kitId !== ship.kitId) {
			const shots = /* @__PURE__ */ new WeakSet();
			for (const laser of ship.lasers) shots.add(laser);
			pose = {
				kitId: ship.kitId,
				angle: ship.angle,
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
				recoil: 0,
				muzzle: 0,
				trails: NOZZLE_BORE[ship.kitId].map(createTrail),
				shots,
				seen: true,
				assembled: false
			};
			this.poses.set(id, pose);
		}
		pose.seen = true;
		return pose;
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
		orientVertex(corner, Math.cos(bank), Math.sin(bank), Math.cos(-angle), Math.sin(-angle));
		corner[0] = x + corner[0] * scale;
		corner[1] = y + corner[1] * scale;
	}
	/** The tongue of flame off every barrel: the pilot's color round a white-hot core, shrinking back into the gun. */
	muzzleTongues(frame, ship, mesh, pose, x, y, scale, color) {
		const level = pose.muzzle * pose.muzzle;
		if (level < .03) return;
		const forwardX = Math.cos(ship.angle);
		const forwardY = -Math.sin(ship.angle);
		const length = MUZZLE.tongueLength * ship.r * (.35 + .65 * level);
		const width = MUZZLE.tongueWidth * ship.r * (.4 + .6 * level);
		const place = (out, along, halfWidth, heat) => {
			out.x = this.corner[0] + forwardX * along;
			out.y = this.corner[1] + forwardY * along;
			out.nx = -forwardY;
			out.ny = forwardX;
			out.halfWidth = halfWidth;
			out.heat = heat;
			out.r = color[0];
			out.g = color[1];
			out.b = color[2];
			out.alpha = Math.min(1, .3 + level);
		};
		const gun = shipGun(ship.kitId, ship.loadout);
		const f = gun.f + FLARE_AHEAD;
		for (const p of [gun.p, -gun.p]) {
			this.placeOnHull(mesh, ship.angle, pose.bank, x, y, scale, f, p, BELL_HEIGHT);
			place(this.knotA, 0, width * .5, 1);
			place(this.knotB, length * .28, width, .9);
			pushRibbonSegment(frame, this.knotA, this.knotB);
			place(this.knotA, length, 0, 0);
			pushRibbonSegment(frame, this.knotB, this.knotA);
		}
	}
	/** The instant of a shot: a flash at every gun and a forward spit of sparks. */
	muzzleFlare(frame, ship, mesh, bank, x, y, scale) {
		const forwardX = Math.cos(ship.angle);
		const forwardY = -Math.sin(ship.angle);
		const carryX = ship.velocity.x * GAME.FPS;
		const carryY = ship.velocity.y * GAME.FPS;
		const size = ship.r * MUZZLE.flarePerRadius;
		const gun = shipGun(ship.kitId, ship.loadout);
		const f = gun.f + FLARE_AHEAD;
		for (const p of [gun.p, -gun.p]) {
			this.placeOnHull(mesh, ship.angle, bank, x, y, scale, f, p, BELL_HEIGHT);
			const gx = this.corner[0];
			const gy = this.corner[1];
			frame.particles.spawn({
				x: gx,
				y: gy,
				vx: carryX,
				vy: carryY,
				t0: frame.time,
				life: MUZZLE.flareLife,
				size0: size,
				size1: size * .45,
				r: MUZZLE_FLASH[0],
				g: MUZZLE_FLASH[1],
				b: MUZZLE_FLASH[2],
				a: .7,
				kind: PARTICLE_KIND.flash,
				drag: 0,
				seed: this.random()
			});
			for (let i = 0; i < 2; i++) {
				const turn = (this.random() - .5) * .5;
				const speed = 240 + this.random() * 120;
				const cos = Math.cos(turn);
				const sin = Math.sin(turn);
				frame.particles.spawn({
					x: gx,
					y: gy,
					vx: carryX + (forwardX * cos - forwardY * sin) * speed,
					vy: carryY + (forwardX * sin + forwardY * cos) * speed,
					t0: frame.time,
					life: .06 + this.random() * .03,
					size0: 1.8,
					size1: .6,
					r: MUZZLE_FLASH[0],
					g: MUZZLE_FLASH[1],
					b: MUZZLE_FLASH[2],
					a: 1,
					kind: PARTICLE_KIND.spark,
					drag: 6,
					seed: this.random()
				});
			}
		}
	}
	/**
	* Every nozzle's bell glow and exhaust ribbon. A new sample leaves the drawn
	* bell each frame while the engine runs; the ribbon then joins the live
	* samples, so it stays on the bell, curls where the hull turned and thins out.
	*/
	exhaust(frame, ship, pose, mesh, identity, dtMs, ignition, x, y, scale) {
		const bells = shipBells(ship.kitId, ship.loadout);
		const bores = NOZZLE_BORE[ship.kitId];
		const level = pose.engine * ignition;
		const dt = dtMs / 1e3;
		const boost = contourSpeedStrength(ship) * level;
		const turning = Math.min(1, Math.abs(pose.bank) / SHIP_BANK.maxRadians);
		const plume = ENGINE_PLUME[ship.loadout.engine] ?? STOCK_PLUME;
		const life = (ENGINE_TRAIL.minLife + (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level + (ENGINE_TRAIL.boostLife - ENGINE_TRAIL.maxLife) * boost) * plume.life * (1 - ENGINE_TRAIL.turnShorten * turning * turning);
		const ignite = level >= ENGINE_TRAIL.ignitePuffAt && pose.lastLevel < ENGINE_TRAIL.ignitePuffAt;
		pose.lastLevel = level;
		const flame = this.flame;
		for (const c of CHANNELS) {
			const hue = identity[c] + (CONTOUR_BOOST_LIGHT[c] - identity[c]) * boost * BOOST_TINT_MAX;
			flame[c] = hue + (PLUME_WHITE[c] - hue) * plume.heat * level;
		}
		const tint = this.tint;
		for (const c of CHANNELS) tint[c] = flame[c] ** ENGINE_TRAIL.tintPower;
		const exhaust = ENGINE_TRAIL.exhaustPerRadius * ship.r * (.35 + .65 * level) * plume.speed;
		const running = level >= IDLE_LEVEL && dt > 0 && ignition > 0;
		const resumed = Number.isFinite(pose.lastX) && Number.isFinite(pose.lastTime);
		const fromX = resumed ? pose.lastX : x;
		const fromY = resumed ? pose.lastY : y;
		const turn = resumed ? wrapAngle$1(ship.angle - pose.lastAngle) : 0;
		const fromAngle = ship.angle - turn;
		const fromBank = resumed ? pose.lastBank : pose.bank;
		const span = resumed ? Math.max(0, frame.time - pose.lastTime) : 0;
		const velocityX = ship.velocity.x * GAME.FPS;
		const velocityY = ship.velocity.y * GAME.FPS;
		const chord = Math.hypot(x - fromX, y - fromY);
		const carry = ENGINE_TRAIL.carry;
		const fromCarryX = (resumed ? pose.lastVx : velocityX) * carry;
		const fromCarryY = (resumed ? pose.lastVy : velocityY) * carry;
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
				const halo = ship.r * ENGINE_TRAIL.haloPerRadius * (.45 + .55 * level) * plume.halo;
				frame.particles.spawn({
					x: bellX,
					y: bellY,
					vx: 0,
					vy: 0,
					t0: frame.time,
					life: Math.max(.03, dt * 1.5),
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
			if (ignite) this.ignitionPuff(frame, ship, bellX, bellY, flame);
			const halfWidth = (bores[n] ?? .12) * ship.r * plume.width * (.4 + .75 * level) * (1 + .25 * boost);
			const alpha = ENGINE_TRAIL.alpha * (.4 + .6 * level);
			const fresh = jumped || trail.idle;
			for (let i = fresh ? steps : 1; i <= steps; i++) {
				const u = i / steps;
				const angle = fromAngle + turn * u;
				const u2 = u * u;
				const u3 = u2 * u;
				const startWeight = 2 * u3 - 3 * u2 + 1;
				const endWeight = 3 * u2 - 2 * u3;
				const startTangent = u3 - 2 * u2 + u;
				const endTangent = u3 - u2;
				this.placeOnHull(mesh, angle, fromBank + (pose.bank - fromBank) * u, fromX * startWeight + x * endWeight + fromTx * startTangent + toTx * endTangent, fromY * startWeight + y * endWeight + fromTy * startTangent + toTy * endTangent, scale, nozzle.f, nozzle.p, BELL_HEIGHT);
				trail.flicker += (1 - ENGINE_TRAIL.flicker / 2 + ENGINE_TRAIL.flicker * this.random() - trail.flicker) * .45;
				this.pushSample(trail, this.corner[0], this.corner[1], fromCarryX + (velocityX * carry - fromCarryX) * u - Math.cos(angle) * exhaust, fromCarryY + (velocityY * carry - fromCarryY) * u + Math.sin(angle) * exhaust, frame.time - (1 - u) * span, life, halfWidth * trail.flicker, alpha * (.85 + .15 * trail.flicker), fresh && i === steps);
			}
			trail.idle = !running;
			this.ribbon(frame, trail, tint);
		}
	}
	pushSample(trail, x, y, vx, vy, t0, life, halfWidth, alpha, starts) {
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
		s[o + 9] = t0 * ENGINE_TRAIL.wobbleRate;
		trail.head = (trail.head + 1) % ENGINE_TRAIL.maxSamples;
		trail.count = Math.min(trail.count + 1, ENGINE_TRAIL.maxSamples);
	}
	/** Join one nozzle's live samples, newest first, into ribbon segments. */
	ribbon(frame, trail, tint) {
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
			if (speed > .001) {
				const progress = age / life;
				const weave = Math.sin(s[o + 9]) * ENGINE_TRAIL.wobble * s[o + 6] * progress * progress;
				px += -vy / speed * weave;
				py += vx / speed * weave;
			}
			const previous = knots - 1;
			if (!(previous >= 0 && Math.hypot(px - this.knotX[previous], py - this.knotY[previous]) < ENGINE_TRAIL.minKnotSpacing)) {
				this.knotX[knots] = px;
				this.knotY[knots] = py;
				this.knotSample[knots] = o;
				this.knotProgress[knots] = age / life;
				knots += 1;
			}
			if (s[o + 8] > 0) break;
		}
		trail.count = live;
		this.smoothKnots(knots);
		for (let k = 0; k + 1 < knots; k++) {
			this.knot(this.knotA, s, k, knots, tint);
			this.knot(this.knotB, s, k + 1, knots, tint);
			pushRibbonSegment(frame, this.knotA, this.knotB);
		}
	}
	/** Round the path off, holding both ends: the first stays on the bell. */
	smoothKnots(knots) {
		for (let pass = 0; pass < ENGINE_TRAIL.smoothing; pass++) for (const axis of [this.knotX, this.knotY]) {
			let before = axis[0];
			for (let k = 1; k + 1 < knots; k++) {
				const here = axis[k];
				axis[k] = (before + 2 * here + axis[k + 1]) / 4;
				before = here;
			}
		}
	}
	/** Fill `out` with knot `k`: its place, the path's left normal there, width, heat and colour. */
	knot(out, samples, k, knots, tint) {
		const o = this.knotSample[k];
		const progress = this.knotProgress[k];
		const before = Math.max(0, k - 1);
		const after = Math.min(knots - 1, k + 1);
		const tx = this.knotX[before] - this.knotX[after];
		const ty = this.knotY[before] - this.knotY[after];
		const length = Math.hypot(tx, ty) || 1;
		out.x = this.knotX[k];
		out.y = this.knotY[k];
		out.nx = -ty / length;
		out.ny = tx / length;
		out.halfWidth = samples[o + 6] * plumeShape(progress);
		out.heat = plumeHeat(progress);
		out.r = tint[0];
		out.g = tint[1];
		out.b = tint[2];
		out.alpha = samples[o + 7] * (1 - progress) ** ENGINE_TRAIL.fadePower;
	}
	/** A spool-up throws a hot puff and a few sparks out of the bell. */
	ignitionPuff(frame, ship, x, y, flame) {
		const backX = -Math.cos(ship.angle);
		const backY = Math.sin(ship.angle);
		const carryX = ship.velocity.x * GAME.FPS;
		const carryY = ship.velocity.y * GAME.FPS;
		const size = ship.r * .32;
		frame.particles.spawn({
			x,
			y,
			vx: carryX + backX * ship.r * 2,
			vy: carryY + backY * ship.r * 2,
			t0: frame.time,
			life: .16,
			size0: size,
			size1: size * 2.2,
			r: 1,
			g: .97,
			b: .92,
			a: .85,
			kind: PARTICLE_KIND.flash,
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

/**
* The mix graph every GeoRoids sound passes through.
*
*   world beds (loops) ─ beds ─ carve ────────────────────────┐
*   world effects ──────── sfx ─ bite ─────────────────────────┤
*   score stems ─ layers ─ music ─ breath ─ lows ─ side-chain ─ carve ┤
*   stingers ─────────────────────── accents ──────────────────┴─ muffle ─┐
*   the pilot's own hull hits ─ focus ─ bite ─────────────────────────────┤
*   interface clicks ───────── ui ────────────────────────────────────────┴─ master ─ weight ─ limiter ─ trim ─ true-peak clip ─ speakers
*
* On phones and tablets `weight` also feeds `limiter` through a bass
* harmonics path (see `SPEAKER_SPLIT_HZ`) and the effects' `bite` lifts
* their presence.
*
* The score owns a kick and a sub bass, so the low end has to be handed over
* on purpose: `holdBreath` closes a steep high-pass on the score as a payoff
* nears (a rock about to break, cargo about to strike or be swallowed) and
* snaps it open on the hit. The bed has no lows left when the impact's
* thump lands, and the bass returning under the debris is the drop.
*
* The score also rides under the one-shot effects all the time: an
* audio-rate side-chain keyed by `sfx` and `focus` cuts it by up to 6 dB
* while shots, chips and whooshes sound, so the moment-to-moment layer is
* always heard over the arrangement (see `SIDECHAIN_MAX_DB`).
*
* Big events side-chain every bed: `duckBeds` pulls the whole score and the
* continuous world loops (engines, tow strain, furnace roar) down 9-14 dB
* within about 10 ms of the hit and lets them back over about 400 ms, and
* cuts the score's lows (`lows`, a shelf under 280 Hz) about twice as deep,
* so an impact's sub drop and body own the low end for their moment instead
* of fighting the score's bass for it. The beds and the score also pass a
* fixed `carve`, a broad dip around 320 Hz, so their low-mid hum never sits
* where an impact's body speaks, and the whole mix gets its `weight`, a shelf
* under 90 Hz that puts back the sub-bass the references carry (their clips
* hold 5-8 dB more energy under 120 Hz than ours did, and 4-5 dB less between
* 120 and 500). Stingers ride their own `accents` bus, which no impact
* ducks: a stinger is the musical tail under a hit, and ducked with the score
* it bloomed only when the duck let go, a quarter second after the hit. They
* duck only `layers`, the way a fanfare sits over its own band. A hull hit
* closes the `muffle` low-pass over the world and the score for a moment while
* the hit itself, on `focus`, stays crisp; it closes at most once a second
* and never for longer than a breath, so a run of hits never buries the mix. The last stage is a soft clipper
* whose curve never exceeds -2.5 dBFS, oversampled so inter-sample peaks stay
* under it too: the limiter catches what it can, the clipper guarantees the
* ceiling, so the biggest smash can never clip the output. The decibel and a
* half under the usual -1 dBTP is for lossy re-encoding: a recording of the
* game in Opus overshoots a hard-held ceiling by 1.5 dB or more on a sharp hit,
* so effects keep their clicks at a millisecond or more of attack.
*
* There is no glue compressor: a Web Audio compressor adds automatic makeup
* gain, which lifted the quiet cruise bed by several dB and squeezed the
* distance between cruising and a smash. The limiter is a safety, not a
* level: the cue ladder (`cues.ts`) is staged so only a smash's first
* milliseconds reach it. When every break drove it 15 dB deep, it held each
* event's tail at the same ceiling for a second, so breaks, smashes,
* deliveries and hull hits all peaked alike and none of them decayed.
* `trim` takes back exactly the makeup gain it adds.
*/
/** Overall level into the limiter. */
var MASTER_GAIN = 5.6;
var SFX_GAIN = 1;
var UI_GAIN = .8;
/**
* The score is a bed, not the lead: at full intensity it sits about 14 dB
* under a smash's loudest moment, so every big event has room to rise out of
* it. The title theme, which plays alone, sets its own level on this bus.
*/
var MUSIC_GAIN = .42;
/** How gently the score steps back for a quiet room (time constant, s). */
var SETTLE_SECONDS = .35;
/** How fast a duck closes (time constant, s): the bed is down within 10 ms of the hit. */
var DUCK_ATTACK = .004;
/** How fast it opens again after its hold: about 95% back within 400 ms. */
var DUCK_RELEASE = .13;
/** The score's low shelf: below this the side-chain cuts deeper than the rest. */
var LOWS_SHELF_HZ = 280;
/** How much deeper the lows duck than the whole score, and the most they ever dip, dB. */
var LOWS_DEPTH = 2;
var LOWS_MAX_DB = 24;
/**
* The score's breath: a fourth-order high-pass that idles under the kick and
* climbs to `BREATH_HELD_HZ` as a payoff nears, taking the kick, the bass and
* the warmth out of the bed.
*/
var BREATH_OPEN_HZ = 20;
var BREATH_HELD_HZ = 240;
/** Time constants, s: the breath closing in, let go when a build comes to nothing, and snapping open on a hit. */
var BREATH_IN = .18;
var BREATH_OUT = .3;
var BREATH_SNAP = .012;
/** The fixed low-mid dip: centre, width (Q) and depth on the world's loops and on the score. */
var CARVE_HZ = 320;
var CARVE_Q = .7;
var BEDS_CARVE_DB = -8;
var SCORE_CARVE_DB = -4;
var SIDECHAIN_SENSE = 40;
var SIDECHAIN_SMOOTH_HZ = 3;
/** The sub-bass shelf on the whole mix. */
var WEIGHT_HZ = 90;
var WEIGHT_DB = 4;
/**
* Phone and tablet speakers roll off under about 150 Hz, so an impact's sub
* drop and the score's kick would vanish on them. On a coarse-pointer device
* the master's lows under `SPEAKER_SPLIT_HZ` also feed a saturator whose upper
* harmonics (`SPEAKER_HARMONICS_HZ`) are mixed back in at
* `SPEAKER_HARMONICS_GAIN`: the ear rebuilds the missing fundamental from
* them. The lows themselves stay in, for headphones and larger speakers.
*/
var SPEAKER_SPLIT_HZ = 90;
var SPEAKER_HARMONICS_HZ = [105, 380];
var SPEAKER_HARMONICS_GAIN = .4;
/** A handset speaker is loudest here, so the effects get a lift where a crack, a chip and a shot bite. */
var SPEAKER_BITE_HZ = 2500;
var SPEAKER_BITE_DB = 3;
/** The longest the world stays muffled after a hit, s, and the shortest gap between muffles. */
var MUFFLE_MAX_SECONDS = .4;
var MUFFLE_COOLDOWN_SECONDS = 1;
/** Time constant of the muffle opening again, s: about 95% open within half a second. */
var MUFFLE_RELEASE = .16;
/** Output ceiling of the final clipper, linear (-2.5 dBFS). */
var TRUE_PEAK_CEILING = 10 ** -.125;
/** Below this the clipper is a straight wire (-5.5 dBFS). */
var CLIP_KNEE = 10 ** -.275;
var MUFFLE_OPEN_HZ = 2e4;
/**
* The limiter sits above the clipper's knee and lets go fast. A crack's first
* milliseconds are left to the clipper, which has no memory: when a -4 dBFS
* limiter caught every crack, its 120 ms release held the body and sub under
* it, so each break swelled for a tenth of a second after its own hit instead
* of starting on it.
*/
var LIMITER_THRESHOLD_DB = -1.5;
var LIMITER_RELEASE_SECONDS = .05;
var LIMITER_RATIO = 20;
function duck(param, context, depthDb, holdSeconds, state, at = context.currentTime) {
	const start = Math.max(context.currentTime, at);
	const depth = start < state.until ? Math.max(state.depth, depthDb) : depthDb;
	state.depth = depth;
	state.until = Math.max(state.until, start + holdSeconds);
	const floor = 10 ** (-depth / 20);
	param.cancelScheduledValues(context.currentTime);
	param.setValueAtTime(param.value, context.currentTime);
	param.setTargetAtTime(floor, start, DUCK_ATTACK);
	param.setTargetAtTime(1, state.until, DUCK_RELEASE);
}
/** Cut the score's lows under a hit, on the same timing as the broadband duck. */
function duckLows(param, context, depthDb, holdSeconds, state, at = context.currentTime) {
	const now = context.currentTime;
	const start = Math.max(now, at);
	const depth = Math.min(LOWS_MAX_DB, depthDb * LOWS_DEPTH);
	const deepest = start < state.until ? Math.max(state.depth, depth) : depth;
	state.depth = deepest;
	state.until = Math.max(state.until, start + holdSeconds);
	param.cancelScheduledValues(now);
	param.setValueAtTime(param.value, now);
	param.setTargetAtTime(-deepest, start, DUCK_ATTACK);
	param.setTargetAtTime(0, state.until, DUCK_RELEASE);
}
/** Linear below the knee, then a smooth curve that only approaches the ceiling. */
function truePeakCurve(points = 4097) {
	const curve = new Float32Array(points);
	const room = TRUE_PEAK_CEILING - CLIP_KNEE;
	for (let index = 0; index < points; index++) {
		const x = index / (points - 1) * 2 - 1;
		const magnitude = Math.abs(x);
		const y = magnitude <= CLIP_KNEE ? magnitude : CLIP_KNEE + room * Math.tanh((magnitude - CLIP_KNEE) / room);
		curve[index] = Math.sign(x) * y;
	}
	return curve;
}
/** Full-wave rectifier: the key's level, whichever way it swings. */
function rectifierCurve(points = 2049) {
	const curve = new Float32Array(points);
	for (let index = 0; index < points; index++) curve[index] = Math.abs(index / (points - 1) * 2 - 1);
	return curve;
}
/** Smoothed key level to the gain the score loses: 0 at rest, approaching the full cut. */
function sidechainCurve(points = 2049) {
	const curve = new Float32Array(points);
	const most = 1 - 10 ** -.3;
	for (let index = 0; index < points; index++) {
		const x = index / (points - 1) * 2 - 1;
		curve[index] = x <= 0 ? 0 : -most * (1 - Math.exp(-2.5 * x));
	}
	return curve;
}
/**
* The audio-rate side-chain: `key` in, a gain offset on `target` out. The
* target's own gain stays 1 and the shaped key is added to it, so the score
* sits at full level whenever the effects are quiet.
*/
function sidechain(context, key, target) {
	const sense = context.createGain();
	sense.gain.value = SIDECHAIN_SENSE;
	const rectify = context.createWaveShaper();
	rectify.curve = rectifierCurve();
	const smooth = () => {
		const node = context.createBiquadFilter();
		node.type = "lowpass";
		node.frequency.value = SIDECHAIN_SMOOTH_HZ;
		node.Q.value = .5;
		return node;
	};
	const first = smooth();
	const second = smooth();
	const amount = context.createWaveShaper();
	amount.curve = sidechainCurve();
	for (const node of key) node.connect(sense);
	sense.connect(rectify);
	rectify.connect(first);
	first.connect(second);
	second.connect(amount);
	amount.connect(target.gain);
	return [
		sense,
		rectify,
		first,
		second,
		amount
	];
}
/** Asymmetric soft saturation: odd and even harmonics of whatever bass it is fed. */
function harmonicsCurve(points = 2049) {
	const curve = new Float32Array(points);
	for (let index = 0; index < points; index++) {
		const x = index / (points - 1) * 2 - 1;
		const driven = Math.tanh(4 * x);
		curve[index] = driven + .6 * driven * driven;
	}
	return curve;
}
/** True on phones and tablets, whose small speakers cannot move air at the impact sub's pitch. */
function hasSmallSpeakers() {
	return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}
/**
* The phone-speaker path: lows under `SPEAKER_SPLIT_HZ` in, their upper
* harmonics out. The edges are fourth-order, so the fundamental itself never
* doubles and a louder sub, driven further into the curve, adds more.
*/
function speakerHarmonics(context, from, to) {
	const biquad = (type, frequency) => {
		const node = context.createBiquadFilter();
		node.type = type;
		node.frequency.value = frequency;
		node.Q.value = .7;
		return node;
	};
	const shaper = context.createWaveShaper();
	shaper.curve = harmonicsCurve();
	shaper.oversample = "2x";
	const level = context.createGain();
	level.gain.value = SPEAKER_HARMONICS_GAIN;
	const chain = [
		biquad("lowpass", SPEAKER_SPLIT_HZ),
		biquad("lowpass", SPEAKER_SPLIT_HZ),
		shaper,
		biquad("highpass", SPEAKER_HARMONICS_HZ[0]),
		biquad("highpass", SPEAKER_HARMONICS_HZ[0]),
		biquad("lowpass", SPEAKER_HARMONICS_HZ[1]),
		level
	];
	let previous = from;
	for (const node of chain) {
		previous.connect(node);
		previous = node;
	}
	level.connect(to);
	return chain;
}
function carve(context, depthDb) {
	const filter = context.createBiquadFilter();
	filter.type = "peaking";
	filter.frequency.value = CARVE_HZ;
	filter.Q.value = CARVE_Q;
	filter.gain.value = depthDb;
	return filter;
}
function createMixer(context) {
	const master = context.createGain();
	master.gain.value = MASTER_GAIN;
	const limiter = context.createDynamicsCompressor();
	limiter.threshold.value = LIMITER_THRESHOLD_DB;
	limiter.knee.value = 0;
	limiter.ratio.value = LIMITER_RATIO;
	limiter.attack.value = .002;
	limiter.release.value = LIMITER_RELEASE_SECONDS;
	const trim = context.createGain();
	trim.gain.value = 10 ** -.042749999999999996;
	const clip = context.createWaveShaper();
	clip.curve = truePeakCurve();
	clip.oversample = "4x";
	const weight = context.createBiquadFilter();
	weight.type = "lowshelf";
	weight.frequency.value = WEIGHT_HZ;
	weight.gain.value = WEIGHT_DB;
	master.connect(weight);
	weight.connect(limiter);
	const speaker = hasSmallSpeakers() ? speakerHarmonics(context, weight, limiter) : [];
	limiter.connect(trim);
	trim.connect(clip);
	clip.connect(context.destination);
	const muffleFilter = context.createBiquadFilter();
	muffleFilter.type = "lowpass";
	muffleFilter.frequency.value = MUFFLE_OPEN_HZ;
	muffleFilter.Q.value = .7;
	muffleFilter.connect(master);
	const sfx = context.createGain();
	sfx.gain.value = SFX_GAIN;
	const focus = context.createGain();
	focus.gain.value = SFX_GAIN;
	const ui = context.createGain();
	ui.gain.value = UI_GAIN;
	const music = context.createGain();
	music.gain.value = MUSIC_GAIN;
	const musicDuck = context.createGain();
	const settled = context.createGain();
	const lows = context.createBiquadFilter();
	lows.type = "lowshelf";
	lows.frequency.value = LOWS_SHELF_HZ;
	lows.gain.value = 0;
	const layers = context.createGain();
	const accents = context.createGain();
	accents.gain.value = MUSIC_GAIN;
	accents.connect(muffleFilter);
	const beds = context.createGain();
	const bedsDuck = context.createGain();
	const bedsCarve = carve(context, BEDS_CARVE_DB);
	const bedsOpen = context.createGain();
	const musicCarve = carve(context, SCORE_CARVE_DB);
	const musicSide = context.createGain();
	beds.connect(bedsDuck);
	bedsDuck.connect(bedsCarve);
	bedsCarve.connect(bedsOpen);
	bedsOpen.connect(muffleFilter);
	const small = hasSmallSpeakers();
	const bite = context.createBiquadFilter();
	bite.type = "peaking";
	bite.frequency.value = SPEAKER_BITE_HZ;
	bite.Q.value = .8;
	bite.gain.value = small ? SPEAKER_BITE_DB : 0;
	sfx.connect(bite);
	bite.connect(muffleFilter);
	const focusBite = context.createBiquadFilter();
	focusBite.type = "peaking";
	focusBite.frequency.value = SPEAKER_BITE_HZ;
	focusBite.Q.value = .8;
	focusBite.gain.value = small ? SPEAKER_BITE_DB : 0;
	focus.connect(focusBite);
	focusBite.connect(master);
	ui.connect(master);
	layers.connect(music);
	const breath = [.54, 1.31].map((q) => {
		const stage = context.createBiquadFilter();
		stage.type = "highpass";
		stage.frequency.value = BREATH_OPEN_HZ;
		stage.Q.value = 20 * Math.log10(q);
		return stage;
	});
	let scoreTail = music;
	for (const stage of breath) {
		scoreTail.connect(stage);
		scoreTail = stage;
	}
	scoreTail.connect(lows);
	lows.connect(musicDuck);
	musicDuck.connect(settled);
	settled.connect(musicSide);
	musicSide.connect(musicCarve);
	musicCarve.connect(muffleFilter);
	const keyed = sidechain(context, [sfx, focus], musicSide);
	const musicState = {
		until: 0,
		depth: 0
	};
	const bedsState = {
		until: 0,
		depth: 0
	};
	const layerState = {
		until: 0,
		depth: 0
	};
	const lowsState = {
		until: 0,
		depth: 0
	};
	let lastMuffle = Number.NEGATIVE_INFINITY;
	let breathHeld = 0;
	const nodes = [
		master,
		weight,
		limiter,
		trim,
		clip,
		muffleFilter,
		sfx,
		focus,
		ui,
		music,
		musicDuck,
		settled,
		lows,
		layers,
		accents,
		beds,
		bedsDuck,
		bedsCarve,
		bedsOpen,
		musicCarve,
		musicSide,
		bite,
		focusBite,
		...breath,
		...keyed,
		...speaker
	];
	return {
		context,
		sfx,
		focus,
		ui,
		music,
		layers,
		accents,
		beds,
		settleScore: (depthDb) => {
			const now = context.currentTime;
			settled.gain.cancelScheduledValues(now);
			settled.gain.setTargetAtTime(10 ** (-depthDb / 20), now, SETTLE_SECONDS);
		},
		duckBeds: (depthDb, holdSeconds, at) => {
			duck(musicDuck.gain, context, depthDb, holdSeconds, musicState, at);
			duck(bedsDuck.gain, context, depthDb, holdSeconds, bedsState, at);
			duckLows(lows.gain, context, depthDb, holdSeconds, lowsState, at);
		},
		duckLayers: (depthDb, holdSeconds, at) => duck(layers.gain, context, depthDb, holdSeconds, layerState, at),
		holdBreath: (amount, hitIn) => {
			const held = Math.min(1, Math.max(0, amount));
			if (Math.abs(held - breathHeld) < .02) return;
			const cutoff = (share) => BREATH_OPEN_HZ * (BREATH_HELD_HZ / BREATH_OPEN_HZ) ** share;
			const release = hitIn === void 0 ? BREATH_OUT : BREATH_SNAP;
			for (const { frequency } of breath) {
				const now = context.currentTime;
				frequency.cancelScheduledValues(now);
				frequency.setValueAtTime(frequency.value, now);
				if (held > breathHeld) {
					frequency.setTargetAtTime(cutoff(held), now, BREATH_IN);
					continue;
				}
				frequency.setTargetAtTime(cutoff(breathHeld), now, BREATH_IN);
				frequency.setTargetAtTime(cutoff(held), now + (hitIn ?? 0), release);
			}
			breathHeld = held;
		},
		muffle: (cutoffHz, seconds) => {
			const now = context.currentTime;
			if (now - lastMuffle < MUFFLE_COOLDOWN_SECONDS) return;
			lastMuffle = now;
			const closed = Math.min(MUFFLE_MAX_SECONDS, seconds);
			const param = muffleFilter.frequency;
			param.cancelScheduledValues(now);
			param.setValueAtTime(param.value, now);
			param.setTargetAtTime(cutoffHz, now, .012);
			param.setTargetAtTime(MUFFLE_OPEN_HZ, now + closed, MUFFLE_RELEASE);
		},
		setEffectsOpen: (open) => {
			sfx.gain.value = open ? SFX_GAIN : 0;
			bedsOpen.gain.value = open ? 1 : 0;
			focus.gain.value = open ? SFX_GAIN : 0;
			ui.gain.value = open ? UI_GAIN : 0;
		},
		dispose: () => {
			for (const node of nodes) node.disconnect();
		}
	};
}

/**
* One AudioContext for the whole game: created inside a trusted gesture,
* resumed and suspended with the Sound and Music preferences and the tab's
* visibility, and rebuilt when the platform leaves its clock stalled.
*
* Effects and music register a session: `start` runs whenever the context is
* running and that half is enabled (it must be idempotent), `stop` silences
* every source, and `reset` forgets anything tied to a retired context.
*/
var context;
var mixer;
var unlockSource;
var resuming;
var suspending;
var needsPlaybackRestart = false;
var musicAvailable = false;
var listenersInstalled = false;
var clockTimer;
var clockSample;
var clockProgress = "not-observed";
var contextRestarts = 0;
var lastRestartReason = null;
var sfxSessions = /* @__PURE__ */ new Set();
var musicSessions = /* @__PURE__ */ new Set();
var sfxStopHooks = /* @__PURE__ */ new Set();
function sfxEnabled() {
	return soundIsOn() && !document.hidden;
}
function musicEnabled() {
	return musicAvailable && musicIsOn() && !document.hidden;
}
function sessionEnabled() {
	return sfxEnabled() || musicEnabled();
}
function contextState() {
	return context?.state ?? "";
}
function isInterrupted() {
	return contextState() === "interrupted";
}
function isAudioDeviceError(error) {
	return (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).includes("Failed to start the audio device");
}
function report(error) {
	logger.error("SOUND", "Audio initialization failed", error instanceof Error ? error : new Error(String(error)));
}
function reportDeferredDeviceStart(error) {
	needsPlaybackRestart = true;
	const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
	logger.warn("SOUND", "Audio device start deferred", {
		contextState: contextState(),
		message: text
	});
}
function handleContextControlError(error) {
	if (isAudioDeviceError(error) || isInterrupted()) {
		reportDeferredDeviceStart(error);
		return;
	}
	report(error);
}
function stopSfxSources() {
	for (const session of sfxSessions) session.stop();
	for (const stop of sfxStopHooks) stop();
}
function stopMusicSources() {
	for (const session of musicSessions) session.stop();
}
/** Silence the effect bus at once, so a muted mix never leaks a tail. */
function setSfxBusOpen(open) {
	mixer?.setEffectsOpen(open);
}
function stopSources$1() {
	unlockSource?.stop();
	unlockSource?.disconnect();
	unlockSource = void 0;
	stopSfxSources();
	stopMusicSources();
}
function restartPlayback() {
	initializeSfx();
	initializeMusic();
	needsPlaybackRestart = false;
	monitorClock();
}
function stopClockMonitor() {
	clearInterval(clockTimer);
	clockTimer = void 0;
	clockSample = void 0;
	clockProgress = "not-observed";
}
function monitorClock() {
	if (clockTimer !== void 0 || !contextIsLive() || !context) return;
	clockSample = {
		time: context.currentTime,
		observedAt: performance.now()
	};
	clockTimer = setInterval(() => {
		if (!contextIsLive() || !context || !clockSample) {
			stopClockMonitor();
			return;
		}
		const now = performance.now();
		if (context.currentTime > clockSample.time) {
			clockSample = {
				time: context.currentTime,
				observedAt: now
			};
			clockProgress = "advancing";
		} else if (now - clockSample.observedAt >= 2e3 && clockProgress !== "stalled") {
			clockProgress = "stalled";
			logger.warn("SOUND", "Audio clock stalled; next gesture will restart audio", {
				contextState: context.state,
				contextTime: context.currentTime
			});
		}
	}, 1e3);
}
function suspend() {
	if (!context || context.state === "closed" || context.state === "suspended" || isInterrupted() || suspending) return;
	const target = context;
	suspending = target.suspend().catch((error) => {
		if (context === target) handleContextControlError(error);
	}).finally(() => {
		if (context === target) {
			suspending = void 0;
			if (sessionEnabled()) resume();
		}
	});
}
function resume(fromGesture = false) {
	if (!context || !sessionEnabled() || context.state === "closed") return;
	if (resuming && !fromGesture) return;
	if (!fromGesture && isInterrupted()) {
		needsPlaybackRestart = true;
		return;
	}
	if (context.state === "running") {
		if (fromGesture || needsPlaybackRestart) restartPlayback();
		return;
	}
	const target = context;
	const attempt = target.resume().catch((error) => {
		if (context === target) handleContextControlError(error);
	}).finally(() => {
		if (context === target) {
			if (resuming === attempt) resuming = void 0;
			if (!sessionEnabled()) suspend();
			else if (context.state === "running") restartPlayback();
		}
	});
	resuming = attempt;
}
function resumeFromGesture(event) {
	if (clockProgress === "stalled" && event.isTrusted) {
		rebuildAudio();
		return;
	}
	resume(true);
}
function onContextStateChange() {
	if (context?.state !== "running") {
		stopClockMonitor();
		stopSources$1();
		needsPlaybackRestart = true;
		if (!sessionEnabled()) suspend();
		return;
	}
	if (!sessionEnabled()) {
		stopSources$1();
		suspend();
		return;
	}
	restartPlayback();
}
function onVisibilityChange() {
	stopClockMonitor();
	if (sessionEnabled()) {
		resume();
		initializeSfx();
		initializeMusic();
	} else {
		stopSources$1();
		suspend();
	}
}
function initializeSfx() {
	setSfxBusOpen(sfxEnabled());
	if (!mixer || !sfxEnabled() || context?.state !== "running") return;
	for (const session of sfxSessions) session.start(mixer);
}
function initializeMusic() {
	if (!mixer || !musicEnabled() || context?.state !== "running") return;
	for (const session of musicSessions) session.start(mixer);
}
function resetSessions() {
	for (const session of [...sfxSessions, ...musicSessions]) session.reset();
}
function contextIsLive() {
	return sessionEnabled() && context?.state === "running";
}
function rebuildAudio() {
	if (!sessionEnabled() || typeof AudioContext === "undefined") return;
	const previous = context;
	stopClockMonitor();
	stopSources$1();
	resetSessions();
	previous?.removeEventListener("statechange", onContextStateChange);
	mixer?.dispose();
	mixer = void 0;
	context = void 0;
	resuming = void 0;
	suspending = void 0;
	needsPlaybackRestart = false;
	if (previous && previous.state !== "closed") previous.close().catch((error) => {
		logger.error("SOUND", "Previous audio context failed to close", error instanceof Error ? error : new Error(String(error)));
	});
	contextRestarts++;
	lastRestartReason = "stalled-clock";
	activateAudio();
	logger.info("SOUND", "Audio context restart requested", {
		reason: lastRestartReason,
		contextRestarts
	});
}
/** The music module declares itself, so effect-only tests never open a music session. */
function registerMusicAvailability(available) {
	musicAvailable = available;
}
/**
* Called synchronously by the enabled Play/checkbox gesture, never by gameplay;
* the score also calls it once at page load in browsers whose new context may
* start without a gesture (it stays suspended until a gesture resumes it).
*/
function activateAudio() {
	if (!sessionEnabled()) return;
	if (!context) {
		if (typeof AudioContext === "undefined") return;
		try {
			context = new AudioContext();
			context.addEventListener("statechange", onContextStateChange);
			if (!listenersInstalled) {
				document.addEventListener("visibilitychange", onVisibilityChange);
				document.addEventListener("pointerdown", resumeFromGesture, true);
				document.addEventListener("touchend", resumeFromGesture, true);
				document.addEventListener("keydown", resumeFromGesture, true);
				listenersInstalled = true;
			}
			const unlock = context.createBufferSource();
			unlock.buffer = context.createBuffer(1, 1, context.sampleRate);
			unlock.connect(context.destination);
			unlockSource = unlock;
			unlock.onended = () => {
				unlock.disconnect();
				if (unlockSource === unlock) unlockSource = void 0;
			};
			unlock.start();
		} catch (error) {
			report(error);
			return;
		}
	}
	mixer ??= createMixer(context);
	resume(true);
	initializeSfx();
	initializeMusic();
}
function registerSfxSession(session) {
	sfxSessions.add(session);
	if (mixer && sfxEnabled() && context?.state === "running") session.start(mixer);
}
function registerMusicSession(session) {
	musicSessions.add(session);
	if (mixer && musicEnabled() && context?.state === "running") session.start(mixer);
}
function registerSoundStopHook(stop) {
	sfxStopHooks.add(stop);
}
/** The live mix while the context runs, for whichever half is enabled. */
function getRunningMixer() {
	return contextIsLive() && mixer ? mixer : null;
}

/**
* Nested in-game danger music.
*
* Pair every `pushMusicThreat()` with a later `clearMusicThreat()`. Counts
* nest so overlapping threats do not fight. Music off keeps the count but
* plays silence. Leaving the playfield zeros the count so the title bed
* cannot inherit a stale threat, and re-entering play restores the normal
* in-game bed until something pushes again.
*
* Missing or failed danger-bed decode falls back to a slightly more intense in-game bed.
*/
var threatCount = 0;
function isMusicThreatActive() {
	return threatCount > 0;
}
var voices = /* @__PURE__ */ new Map();
function silence() {
	for (const [oscillator, gain] of voices) {
		oscillator.stop();
		oscillator.disconnect();
		gain.disconnect();
	}
	voices.clear();
}
registerSoundStopHook(silence);
var sessionField = {
	spiders: [],
	nests: []
};
function getSpiderField() {
	return sessionField;
}

var SIDES = [-1, 1];
/** Feet are projected onto the very same line segments drawn as terrain. */
function spiderFootContacts(spider, levels, time, reach = 1, footCandidates = createContourQuery()) {
	const view = {
		...spider.position,
		width: 768,
		height: 768,
		scale: 1,
		pad: 0
	};
	const nearby = levels.map((_, ordinal) => footCandidates(levels, ordinal, view));
	const available = nearby.some((segments) => segments.length > 0) ? nearby : levels.map((level) => level.segments);
	if (!available.some((segments) => segments.length > 0)) return [];
	const cosine = Math.cos(spider.angle);
	const sine = Math.sin(spider.angle);
	const feet = [];
	for (const side of SIDES) for (let leg = 0; leg < 4; leg++) {
		const gait = Math.sin(time * 8 + leg * Math.PI + side) * 9;
		const localX = ((1.5 - leg) * 30 + gait) * reach;
		const localY = side * (48 + Math.abs(gait)) * reach;
		const desiredX = spider.position.x + localX * cosine - localY * sine;
		const desiredY = spider.position.y + localX * sine + localY * cosine;
		let bestX = 0;
		let bestY = 0;
		let bestDistance = 1e400;
		for (const segments of available) for (const segment of segments) {
			const { ax, ay, bx, by } = segment;
			const dx = bx - ax;
			const dy = by - ay;
			const lengthSquared = dx * dx + dy * dy;
			const fraction = lengthSquared > 0 ? Math.max(0, Math.min(1, ((desiredX - ax) * dx + (desiredY - ay) * dy) / lengthSquared)) : 0;
			const pointX = ax + dx * fraction;
			const pointY = ay + dy * fraction;
			const score = (pointX - desiredX) ** 2 + (pointY - desiredY) ** 2 + ((-(pointX - spider.position.x) * sine + (pointY - spider.position.y) * cosine) * side < 0 ? 16e3 : 0);
			if (score < bestDistance) {
				bestX = pointX;
				bestY = pointY;
				bestDistance = score;
			}
		}
		if (bestDistance < 1e400) feet.push({
			x: bestX,
			y: bestY
		});
	}
	return feet;
}

/**
* Nest guards in the scene: the lit body model at its hit radius, eight jointed
* legs whose toes slide along the drawn isolines, and the infested contours
* pulsing red inside each guard's influence disc. Every contour read goes
* through one retained query per guard, so a still guard repeats no index work.
*/
/** Render-only variation; size comes from the shared hit-radius scale. */
function spiderLook(id) {
	const hash = spiderHash(id);
	return {
		scale: spiderScale(id),
		legSpan: .85 + (hash >>> 19) % 36 / 100,
		marking: SPIDER_MARKINGS[(hash >>> 25) % SPIDER_MARKINGS.length] ?? "plain"
	};
}
var renderStates = /* @__PURE__ */ new Map();
var INFESTED = hexToRgb("#EC3A53");
var LEG_SHADOW = hexToRgb("#170D19");
var LEG_CALM = hexToRgb("#BD596A");
var LEG_HUNTING = hexToRgb("#FF6075");
var BODY_CALM = hexToRgb("#D04C66");
var infestedLook = {
	color: INFESTED,
	halfWidth: .7,
	glow: 3,
	alpha: .7,
	occlusion: 0
};
var legShadow = {
	color: LEG_SHADOW,
	halfWidth: 2.5,
	glow: 0,
	alpha: .9,
	occlusion: 1
};
var legInk = {
	color: LEG_CALM,
	halfWidth: .8,
	glow: 2,
	alpha: 1,
	occlusion: 1
};
var clipped = {
	ax: 0,
	ay: 0,
	bx: 0,
	by: 0
};
function stateFor(spider) {
	let state = renderStates.get(spider.id);
	if (!state) {
		state = {
			health: spider.health,
			flashUntil: 0,
			infestationCandidates: createContourQuery(),
			footCandidates: createContourQuery()
		};
		renderStates.set(spider.id, state);
	}
	return state;
}
/** Clip segment a→b to the disc around (cx, cy) into `clipped`; false when it misses. */
function clipToDisc(ax, ay, bx, by, cx, cy, radius) {
	const dx = bx - ax;
	const dy = by - ay;
	const fx = ax - cx;
	const fy = ay - cy;
	const a = dx * dx + dy * dy;
	const b = 2 * (fx * dx + fy * dy);
	const c = fx * fx + fy * fy - radius * radius;
	if (a === 0) return false;
	const discriminant = b * b - 4 * a * c;
	if (discriminant <= 0) return false;
	const root = Math.sqrt(discriminant);
	const t0 = Math.max(0, (-b - root) / (2 * a));
	const t1 = Math.min(1, (-b + root) / (2 * a));
	if (t1 <= t0) return false;
	clipped.ax = ax + dx * t0;
	clipped.ay = ay + dy * t0;
	clipped.bx = ax + dx * t1;
	clipped.by = ay + dy * t1;
	return true;
}
/** The isolines a nest guard has infested, clipped to its influence disc, pulse on the floor. */
function emitInfestedContours(frame, spider, time, levels, state) {
	const { x, y } = spider.position;
	const radius = SPIDER.INFLUENCE_RADIUS;
	infestedLook.alpha = .7 + .15 * Math.sin(time * 3);
	for (let ordinal = 0; ordinal < levels.length; ordinal++) {
		const segments = state.infestationCandidates(levels, ordinal, {
			x,
			y,
			width: radius * 2,
			height: radius * 2,
			scale: 1,
			pad: 0
		});
		for (const segment of segments) if (clipToDisc(segment.ax, segment.ay, segment.bx, segment.by, x, y, radius)) pushLine(frame, "floor", clipped.ax, clipped.ay, clipped.bx, clipped.by, infestedLook);
	}
}
/**
* A nest guard: its lit body model at its hit radius, and eight jointed legs whose
* toes slide along the very isolines drawn as terrain while the knees flex above.
*/
function emitSpider(frame, spider, time, levels, state) {
	const variant = spiderLook(spider.id);
	const radius = spiderHitRadius(spider.id);
	const shudder = Math.min(1, (spider.shudderFrames ?? 0) / 12);
	const x = spider.position.x + Math.sin(time * 95) * 4 * shudder;
	const y = spider.position.y + Math.cos(time * 77) * 3 * shudder;
	const angle = spider.angle + Math.sin(time * 85) * .13 * shudder;
	const cosine = Math.cos(angle);
	const sine = Math.sin(angle);
	const unit = variant.scale;
	const hunting = spider.phase === "hunting";
	const speed = hunting ? 24 : 12;
	const feet = spiderFootContacts(spider, levels, time, unit * variant.legSpan, state.footCandidates);
	legInk.color = hunting ? LEG_HUNTING : LEG_CALM;
	for (const side of [-1, 1]) for (let leg = 0; leg < 4; leg++) {
		const foot = feet[(side === -1 ? 0 : 4) + leg];
		if (!foot) continue;
		const gait = Math.sin(time * speed + leg * Math.PI + side) * 5;
		const rootX = (.35 - leg * .2) * radius;
		const rootY = side * .15 * radius;
		const dx = foot.x - x;
		const dy = foot.y - y;
		const footX = dx * cosine + dy * sine;
		const footY = -dx * sine + dy * cosine;
		const kneeX = (rootX + footX) / 2 + ((1.5 - leg) * 5 + gait) * unit;
		const kneeY = (rootY + footY) / 2 + side * (12 + Math.abs(gait)) * unit;
		const worldRootX = x + rootX * cosine - rootY * sine;
		const worldRootY = y + rootX * sine + rootY * cosine;
		const worldKneeX = x + kneeX * cosine - kneeY * sine;
		const worldKneeY = y + kneeX * sine + kneeY * cosine;
		for (const look of [legShadow, legInk]) {
			pushLine(frame, "floor", worldRootX, worldRootY, worldKneeX, worldKneeY, look);
			pushLine(frame, "floor", worldKneeX, worldKneeY, foot.x, foot.y, look);
		}
	}
	const flashUntil = spider.health < state.health ? time + .18 : state.flashUntil;
	state.health = spider.health;
	state.flashUntil = flashUntil;
	pushMesh(frame, meshAtlas().entries[`spider-${variant.marking}`], x, y, radius, angle, {
		identity: hunting ? LEG_HUNTING : BODY_CALM,
		gloss: .6,
		albedo: .42,
		flash: time < flashUntil ? 1 : shudder * .6,
		lift: .2
	});
}
/** Emit every nest guard near the view into the scene. */
function emitTerrainSpiders(frame) {
	const field = getSpiderField();
	const view = frame.view;
	const time = performance.now() / 1e3;
	const liveIds = new Set(field.spiders.map((spider) => spider.id));
	for (const id of renderStates.keys()) if (!liveIds.has(id)) renderStates.delete(id);
	const radius = Math.hypot(view.width, view.height) / (2 * view.zoom);
	const center = {
		x: view.centerX,
		y: view.centerY
	};
	const levels = getTerrainContours(center, radius + 32 / view.zoom);
	let visibleSpiders = 0;
	for (const spider of field.spiders) {
		if (spider.crawler) continue;
		if (Math.hypot(center.x - spider.position.x, center.y - spider.position.y) >= radius + SPIDER.INFLUENCE_RADIUS) continue;
		visibleSpiders++;
		const state = stateFor(spider);
		emitInfestedContours(frame, spider, time, levels, state);
		emitSpider(frame, spider, time, levels, state);
	}
	clientPerformance.recordVisibleSpiders(visibleSpiders);
}

/**
* Streamlines: while a pilot rides the contour current (a speed bonus from
* flying along the grain, or a Contour Lock), three light ribbons peel off
* each wing and trail behind it along the path flown: hot and narrow where
* they leave the hull, fullest a moment later, then tapering to nothing as
* they ease apart and fade over a little over half a second. A faster ship
* lays longer, brighter ribbons. They are world-fixed light on the floor:
* they bend with the curve the ship actually flew, and the young part of each
* wake is a floor light that briefly brightens the contours it passes.
* Samples live in one preallocated ring per pilot; nothing allocates per frame
* once a pilot has been seen.
*/
var STREAMLINE = {
	/** A sample fades from full to nothing over this many effects-clock seconds. */
	lifeSeconds: .56,
	/**
	* Wakes per side, inner to outer: lateral offset and aft offset in hull radii,
	* how fast the wake drifts outward (world units per second of age), peak
	* alpha and peak half width (hull radii).
	*/
	lanes: [
		{
			offset: .42,
			aft: .6,
			spread: 8,
			alpha: .95,
			halfWidth: .24
		},
		{
			offset: .95,
			aft: .35,
			spread: 17,
			alpha: .7,
			halfWidth: .17
		},
		{
			offset: 1.55,
			aft: .1,
			spread: 28,
			alpha: .48,
			halfWidth: .12
		}
	],
	/** A ribbon leaves the hull at this share of its width and reaches full width this old (s). */
	birthWidth: .3,
	fullAt: .07,
	/** The white-hot core shows on samples younger than this (s), at most this strong. */
	hotSeconds: .12,
	hot: .45,
	/**
	* Speed (world units per second) at which a ribbon is at full brightness and
	* width; slower ribbons dim and thin toward `slowShare`, faster ones grow to `fastShare`.
	*/
	fullSpeed: 520,
	slowShare: .45,
	fastShare: 1.25,
	/** Wake ages (seconds) whose points light the contours around them. */
	lightAges: [.08, .26],
	/** Below this ride strength a pilot leaves no wake. */
	minStrength: .06,
	/** A jump longer than this between frames (a respawn or a teleport) breaks the wake. */
	breakDistance: 180,
	/**
	* A new sample waits until the hull has moved this far (world units), and the
	* wake runs along that motion rather than the nose: a ship turning in place
	* leaves no wake, never a fan of spokes.
	*/
	minStep: 5,
	/**
	* Each sample's heading eases toward the motion by this share, so the ribbons'
	* sideways offsets turn with the path instead of snapping at a sharp turn.
	*/
	headingBlend: .45,
	/**
	* Where two neighbouring samples' headings differ by more than this (cosine),
	* or the step between them leaves the eased heading by as much (a hop to
	* another rail or a snap turn), the ribbons skip that joint: offset ribbons
	* across a hard corner would cut across the path as a comb of stubs.
	*/
	cornerCos: .85,
	/** Either side of such a cut, and where a wake begins, the ribbons taper to a point over this many samples. */
	capSamples: 4,
	/** The wake starts this far toward white from the pilot's color. */
	whiteMix: .3,
	/** Ring capacity per pilot: enough samples for one life at 240 Hz. */
	samples: 128
};
/** time, signed strength, x, y, forward x, forward y, speed, radius of the path's turn. */
var STRIDE = 8;
var Trail = class {
	data = new Float32Array(STREAMLINE.samples * STRIDE);
	head = 0;
	count = 0;
	radius = 1;
	color = [
		1,
		1,
		1
	];
	/** False while the pilot is not riding: the next sample starts a new wake. */
	joined = false;
	seen = 0;
	lastX = 0;
	lastY = 0;
	lastTime = 0;
	stepX = 1;
	stepY = 0;
	headingX = 1;
	headingY = 0;
	push(time, strength, x, y, angle) {
		const dx = x - this.lastX;
		const dy = y - this.lastY;
		const step = Math.hypot(dx, dy);
		if (this.count > 0 && step > STREAMLINE.breakDistance) {
			this.count = 0;
			this.joined = false;
		}
		if (this.joined && step < STREAMLINE.minStep) return;
		const speed = this.joined && time > this.lastTime ? step / (time - this.lastTime) : 0;
		let turnRadius = Number.POSITIVE_INFINITY;
		if (this.joined && step > 1e-6) {
			const cos = Math.min(1, Math.max(-1, (dx * this.stepX + dy * this.stepY) / step));
			const turned = Math.acos(cos);
			turnRadius = turned > 1e-4 ? step / turned : turnRadius;
			this.stepX = dx / step;
			this.stepY = dy / step;
		}
		this.lastX = x;
		this.lastY = y;
		this.lastTime = time;
		const o = this.head * STRIDE;
		const d = this.data;
		d[o] = time;
		d[o + 1] = this.joined ? strength : -strength;
		d[o + 2] = x;
		d[o + 3] = y;
		if (this.joined) {
			const blend = STREAMLINE.headingBlend;
			const hx = this.headingX + (dx / step - this.headingX) * blend;
			const hy = this.headingY + (dy / step - this.headingY) * blend;
			const length = Math.hypot(hx, hy);
			if (length > 1e-6) {
				this.headingX = hx / length;
				this.headingY = hy / length;
			} else {
				this.headingX = dx / step;
				this.headingY = dy / step;
			}
		} else {
			this.headingX = Math.cos(angle);
			this.headingY = -Math.sin(angle);
			this.stepX = this.headingX;
			this.stepY = this.headingY;
		}
		d[o + 4] = this.headingX;
		d[o + 5] = this.headingY;
		d[o + 6] = speed;
		d[o + 7] = Math.min(turnRadius, 1e6);
		this.head = (this.head + 1) % STREAMLINE.samples;
		this.count = Math.min(this.count + 1, STREAMLINE.samples);
		this.joined = true;
	}
};
function emptyKnot() {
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
		alpha: 0
	};
}
var knotA = emptyKnot();
var knotB = emptyKnot();
/**
* The knot of `lane` on `side` (+1 or -1) at the sample at `o`, once it is
* `age` seconds old: its position eases outward with age, its width and light
* follow the ribbon's life and the speed the sample was laid at, and narrow to
* nothing as `cap` falls to 0 at a cut in the wake.
*/
function laneKnot(trail, o, lane, side, age, cap, shiftX, shiftY, out) {
	const d = trail.data;
	const look = STREAMLINE;
	const forwardX = d[o + 4];
	const forwardY = d[o + 5];
	const radius = trail.radius;
	const lateral = side * (lane.offset * radius + lane.spread * age);
	out.x = d[o + 2] - forwardX * lane.aft * radius - forwardY * lateral + shiftX;
	out.y = d[o + 3] - forwardY * lane.aft * radius + forwardX * lateral + shiftY;
	out.nx = -forwardY;
	out.ny = forwardX;
	const life = Math.max(0, 1 - age / look.lifeSeconds);
	const strength = Math.abs(d[o + 1]);
	const pace = Math.min(look.fastShare, Math.max(look.slowShare, d[o + 6] / look.fullSpeed));
	const grow = Math.min(1, look.birthWidth + (1 - look.birthWidth) * age / look.fullAt);
	const taper = cap * (2 - cap);
	out.halfWidth = lane.halfWidth * radius * grow * life ** .7 * (.75 + .25 * pace) * taper;
	out.heat = Math.max(0, 1 - age / look.hotSeconds) * strength * look.hot;
	out.r = trail.color[0];
	out.g = trail.color[1];
	out.b = trail.color[2];
	const offset = Math.abs(lateral);
	const fold = Math.min(1, Math.max(0, (d[o + 7] - offset) / (2 * offset)));
	out.alpha = lane.alpha * life ** 1.6 * strength * pace * fold * fold * taper;
	return out;
}
var StreamlineTrails = class {
	trails = /* @__PURE__ */ new Map();
	generation = 0;
	/** Per joint of the wake being emitted (1 = it carries ribbon), newest first. */
	joints = new Uint8Array(STREAMLINE.samples);
	/** Per sample of the wake being emitted: 0 at a cut in the wake, 1 well clear of one. */
	caps = new Float32Array(STREAMLINE.samples);
	/** Record where pilot `id` is this frame; strength 0..1 is how hard it rides the current. */
	record(id, time, strength, x, y, angle, radius, color) {
		let trail = this.trails.get(id);
		if (strength < STREAMLINE.minStrength) {
			if (trail) {
				trail.joined = false;
				trail.seen = this.generation;
			}
			return;
		}
		if (!trail) {
			trail = new Trail();
			this.trails.set(id, trail);
		}
		trail.seen = this.generation;
		trail.radius = radius;
		const white = STREAMLINE.whiteMix;
		trail.color[0] = color[0] + (1 - color[0]) * white;
		trail.color[1] = color[1] + (1 - color[1]) * white;
		trail.color[2] = color[2] + (1 - color[2]) * white;
		trail.push(time, Math.min(1, strength), x, y, angle);
	}
	/**
	* Push every live wake segment as floor light, then forget pilots gone for a
	* whole life. The Wiki media scrolls its world under a fixed ship, so it
	* shifts the wakes by (`shiftX`, `shiftY`); the game passes none.
	*/
	emit(frame, shiftX = 0, shiftY = 0) {
		const time = frame.time;
		const life = STREAMLINE.lifeSeconds;
		const ring = STREAMLINE.samples;
		const joints = this.joints;
		const caps = this.caps;
		for (const [id, trail] of this.trails) {
			if (trail.count === 0) {
				if (trail.seen !== this.generation) this.trails.delete(id);
				continue;
			}
			const d = trail.data;
			const head = (trail.head - 1 + ring) % ring;
			let live = 1;
			for (let n = 1; n < trail.count; n++) {
				const a = (head - n + 1 + ring) % ring * STRIDE;
				const b = (head - n + ring) % ring * STRIDE;
				const newerAge = time - d[a];
				const age = time - d[b];
				if (age > life || age < 0) break;
				live += 1;
				for (const lit of STREAMLINE.lightAges) if (newerAge < lit && age >= lit) {
					const wake = FLOOR_LIGHT.wake;
					pushFloorLight(frame, d[b + 2] + shiftX, d[b + 3] + shiftY, {
						color: trail.color,
						reach: wake.reach,
						intensity: wake.intensity * (1 - lit / life) * Math.abs(d[b + 1])
					});
				}
				const turn = d[a + 4] * d[b + 4] + d[a + 5] * d[b + 5];
				const chordX = d[a + 2] - d[b + 2];
				const chordY = d[a + 3] - d[b + 3];
				const chord = Math.hypot(chordX, chordY);
				const along = chord > 1e-6 ? (chordX * d[a + 4] + chordY * d[a + 5]) / chord : 1;
				joints[n] = d[a + 1] > 0 && turn >= STREAMLINE.cornerCos && along >= STREAMLINE.cornerCos ? 1 : 0;
			}
			const reach = STREAMLINE.capSamples;
			let run = reach;
			for (let k = 0; k < live; k++) {
				run = k > 0 && joints[k] === 0 ? 0 : Math.min(reach, run + (k > 0 ? 1 : 0));
				caps[k] = run;
			}
			run = reach;
			for (let k = live - 1; k >= 0; k--) {
				run = k < live - 1 && joints[k + 1] === 0 ? 0 : Math.min(reach, run + (k < live - 1 ? 1 : 0));
				caps[k] = Math.min(caps[k], run) / reach;
			}
			for (let n = 1; n < live; n++) {
				if (joints[n] === 0) continue;
				const a = (head - n + 1 + ring) % ring * STRIDE;
				const b = (head - n + ring) % ring * STRIDE;
				const midX = (d[a + 2] + d[b + 2]) / 2 + shiftX;
				const midY = (d[a + 3] + d[b + 3]) / 2 + shiftY;
				if (!frame.isVisible(midX, midY, trail.radius * 3)) continue;
				const newerAge = time - d[a];
				const age = time - d[b];
				const capA = caps[n - 1];
				const capB = caps[n];
				for (const lane of STREAMLINE.lanes) for (let side = -1; side <= 1; side += 2) {
					laneKnot(trail, a, lane, side, newerAge, capA, shiftX, shiftY, knotA);
					laneKnot(trail, b, lane, side, age, capB, shiftX, shiftY, knotB);
					pushRibbonSegment(frame, knotA, knotB);
				}
			}
			trail.count = time - d[head * STRIDE] > life ? 0 : Math.min(trail.count, live);
		}
		this.generation += 1;
	}
	clear() {
		this.trails.clear();
	}
};

/**
* Fills one `SceneFrame` from live game state: the void floor (stars, contour
* lines, the world boundary), faceted rocks, crew hulls, Earth-observation
* hardware, loot, furnaces, spiders, shots and tow cables, plus closed-form
* particle bursts. Both backends paint exactly this list. Work stays local: only
* entities inside the padded view are emitted, and contour and star candidates
* come from the existing patch-local queries.
*/
var BOUNDARY_COLOR = hexToRgb("#FB923C");
var CABLE_LOOK = {
	color: hexToRgb(PALETTE.LOOT),
	halfWidth: .75,
	glow: 3,
	alpha: 1,
	occlusion: 1
};
/** A cable that just took hold flashes thick and bright this long, then eases back. */
var CABLE_PULSE_MS = 220;
var HOOK_LOOK = {
	color: hexToRgb(PALETTE.LASER_LOCAL),
	halfWidth: 3.5,
	glow: 5,
	alpha: 1,
	occlusion: 1
};
var TAP_BEADS = 5;
var LOOT_LOOK = {
	identity: hexToRgb(PALETTE.LOOT),
	gloss: .9,
	albedo: .85
};
var SALVAGE_LOOK = {
	identity: hexToRgb(PALETTE.LASER_LOCAL),
	gloss: 1,
	albedo: .8
};
var EO_GLOSS = .8;
var FIRE = hexToRgb("#FDBA74");
var DANGER = hexToRgb(PALETTE.DANGER);
/** Furnace flame particles per tongue per second. */
var FLAME_RATE = 34;
var LASER_TRAIL = 22;
/** The white-hot leading part of a tracer: its share of the tail's length. */
var TRACER_CORE = {
	share: .6,
	color: hexToRgb("#FFF7E6"),
	halfWidth: LASER.HIT_RADIUS * .24,
	glow: 2,
	alpha: 1,
	occlusion: 1
};
var BOUNDARY_SEGMENTS = 256;
var COURT_COLOR = hexToRgb(WIRE_PALETTE.REMOTE);
var COURT_FIELD = {
	color: COURT_COLOR,
	halfWidth: 7,
	glow: 0,
	alpha: .09,
	occlusion: 0
};
var COURT_BEAM = {
	color: COURT_COLOR,
	halfWidth: .75,
	glow: 4,
	alpha: .75,
	occlusion: 0
};
var COURT_EMITTER = {
	color: COURT_COLOR,
	halfWidth: 3,
	glow: 5,
	alpha: .8,
	occlusion: 0
};
var BLAST_RING = {
	color: DANGER,
	halfWidth: 1.2,
	glow: 6,
	alpha: .95,
	occlusion: 0
};
var BLAST_SEGMENTS = 40;
var COURT_DASH = 10;
/** Shards of at least this mass are dense metal and carry a core diamond. */
var DENSE_SHARD_MASS = .5;
/**
* A break's payoff is a splinter of its rock, cut and lit like the rock it came
* from, burning in its seams over a pool of its own light.
*/
var NUGGET = {
	damage: .55,
	heat: .22,
	halo: .75,
	haloReach: 2.6
};
function emitNugget(frame, mineral, drop, spin) {
	const { x, y } = drop.position;
	const look = mineralLook(mineral);
	const id = rockMineralId(mineral);
	const seed = hashId(drop.id);
	pushLine(frame, "floor", x, y, x, y, {
		color: look.veinColor,
		halfWidth: 0,
		glow: drop.radius * NUGGET.haloReach,
		alpha: NUGGET.halo,
		occlusion: 0
	});
	pushRock(frame, x, y, drop.radius, spin, {
		form: rockForms.shard(id, seed),
		mineral: id,
		seed,
		glow: .5 + look.core * .5,
		lift: .35,
		damage: NUGGET.damage,
		heat: NUGGET.heat
	});
}
/** Core light of loot that is not a rock's. */
var LOOT_GLOW = .6;
function lootMesh(drop) {
	const kind = drop.kind;
	if (kind === "shard") return Number.isFinite(drop.mass) && drop.mass >= DENSE_SHARD_MASS ? "loot-gem-dense" : "loot-gem";
	if (kind === "tap") return "loot-canister";
	if (kind === "silk") return "loot-silk";
	return "loot-crate";
}
/** A loot blast's danger ring, at effect height so it reads over every body. */
function emitDangerRing(frame, x, y, radius) {
	if (!frame.isVisible(x, y, radius + 8)) return;
	const step = Math.PI * 2 / BLAST_SEGMENTS;
	for (let i = 0; i < BLAST_SEGMENTS; i++) {
		const a = i * step;
		const b = a + step;
		pushLine(frame, "air", x + Math.cos(a) * radius, y + Math.sin(a) * radius, x + Math.cos(b) * radius, y + Math.sin(b) * radius, BLAST_RING);
	}
}
/**
* The rail (connected line) of `level` passing nearest `center`, so the lock
* lights the line the ship rides and not every line of that height; -1 (light
* them all) when the level is not in view or carries no rails.
*/
function nearestRail(frame, level, center) {
	const layer = frame.contours.find((candidate) => candidate.index === level);
	let nearest = Number.POSITIVE_INFINITY;
	let rail = -1;
	for (const segment of layer?.segments ?? []) {
		if (segment.rail === void 0) continue;
		const dx = segment.bx - segment.ax;
		const dy = segment.by - segment.ay;
		const length = dx * dx + dy * dy;
		const t = length > 0 ? Math.max(0, Math.min(1, ((center.x - segment.ax) * dx + (center.y - segment.ay) * dy) / length)) : 0;
		const distance = (center.x - segment.ax - t * dx) ** 2 + (center.y - segment.ay - t * dy) ** 2;
		if (distance < nearest) {
			nearest = distance;
			rail = segment.rail;
		}
	}
	return rail;
}
/** How much of their full reach the ship light pools get in this frame's view. */
function shipPoolShare(frame) {
	const view = frame.view;
	const shortSide = Math.min(view.width, view.height) / Math.max(view.zoom, 1e-6);
	return Math.min(1, Math.max(FLOOR_LIGHT.minPoolShare, shortSide / FLOOR_LIGHT.poolView));
}
function hashId(id) {
	let hash = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
	return (hash >>> 0) % 65521;
}
/** Live state the builder remembers between frames to notice new events. */
var SceneBuilder = class {
	lastHealth = /* @__PURE__ */ new Map();
	exploding = /* @__PURE__ */ new Set();
	seenExploding = /* @__PURE__ */ new Set();
	/** Shots whose impact burst already spawned: each hit bursts once, on the frame it lands. */
	burstShots = /* @__PURE__ */ new WeakSet();
	pendingBreaks = [];
	/** Rock hits, knocks, wear, breaks and shards. */
	bolts = [];
	rockEffects = new RockEffects(() => this.random());
	/** The loot blast already drawn bursting. */
	burstBlast = null;
	/** Breaks queued since the last build: the frame that draws them shakes the camera. */
	queuedBreaks = 0;
	flameCarry = 0;
	streamlines = new StreamlineTrails();
	/** Where the camera was last frame, for the star dust's speed streak. */
	lastCamera = {
		seen: false,
		x: 0,
		y: 0
	};
	/** The lock the floor last showed: a new lock pulses, a released one fades. */
	lockMemory = {
		locked: false,
		level: 0,
		engagedAt: Number.NEGATIVE_INFINITY,
		releasedAt: Number.NEGATIVE_INFINITY
	};
	shipScene = new ShipScene();
	randomSource = () => this.random();
	seed = 1;
	events = {
		localDamage: 0,
		rockBreaks: 0,
		burstKick: this.rockEffects.burstKick,
		explosions: 0,
		localExploded: false
	};
	/**
	* A rock left the belt in front of the player. Fed to a furnace, it bursts in
	* danger-red at once; shot apart, it is held white-hot through the break's
	* hold and then shatters into shards of its mineral. `motion` is the
	* break's own report of the rock's drift (px per tick) and spin (rad per
	* tick), which the shards, sparks and smoke carry on.
	*/
	queueRockBreak(roid, motion, furnace, nowMs) {
		this.queuedBreaks += 1;
		if (furnace) {
			if (this.pendingBreaks.length < 64) this.pendingBreaks.push({
				x: roid.position.x,
				y: roid.position.y,
				radius: roid.r,
				material: roid.material,
				furnace,
				vx: motion.velocity.x * GAME.FPS,
				vy: motion.velocity.y * GAME.FPS
			});
			return;
		}
		this.rockEffects.queueBreak(roid, motion, nowMs);
	}
	/** A rock entered the belt; if it is a fragment of a fresh break, it is born from the burst. */
	noteRockCreated(roid, nowMs) {
		this.rockEffects.noteCreated(roid, nowMs);
	}
	/**
	* A laser chipped a durable rock at world point `at`: the struck facet
	* flashes on the next frame, the rock wobbles, and sparks and chips fly off the face.
	*/
	queueRockHit(roid, at, nowMs) {
		this.rockEffects.queueHit(roid, at, nowMs);
	}
	/**
	* Physical contacts near this pilot: the rocks they touched flash a little
	* and wobble, and where two rocks knock together sparks and dust spray out.
	*/
	queueRockImpacts(impacts) {
		this.rockEffects.queueImpacts(impacts);
	}
	reset() {
		this.rockEffects.reset();
		this.queuedBreaks = 0;
		this.lastHealth.clear();
		this.exploding.clear();
		this.seenExploding.clear();
		this.pendingBreaks.length = 0;
		this.flameCarry = 0;
		this.streamlines.clear();
		this.lastCamera.seen = false;
		this.lockMemory.locked = false;
		this.lockMemory.engagedAt = Number.NEGATIVE_INFINITY;
		this.lockMemory.releasedAt = Number.NEGATIVE_INFINITY;
		this.shipScene.reset();
	}
	build(frame, inputs) {
		const events = this.events;
		events.localDamage = 0;
		events.rockBreaks = this.queuedBreaks;
		this.queuedBreaks = 0;
		events.explosions = 0;
		events.localExploded = false;
		const local = inputs.localPlayer.ship;
		this.floor(frame, local, inputs.contourFocus, inputs.dtMs);
		this.wakes(frame, inputs);
		this.bolts.length = 0;
		for (const player of inputs.players) this.bolts.push(...player.ship.lasers);
		this.rockEffects.draw(frame, inputs.roids, this.bolts, inputs.nowMs, inputs.dtMs);
		this.court(frame);
		this.flameCarry += inputs.dtMs / 1e3 * FLAME_RATE;
		const flames = Math.floor(this.flameCarry);
		this.flameCarry -= flames;
		emitFurnaces(frame, inputs.nowMs, flames, this.randomSource);
		emitTerrainSpiders(frame);
		this.loot(frame, inputs.loot, inputs.nowMs);
		this.pickups(frame, inputs.pickups);
		this.ships(frame, inputs);
		this.shots(frame, inputs.players);
		this.bursts(frame);
		this.rockEffects.shineLights(frame, inputs.nowMs);
		return events;
	}
	floor(frame, ship, focus, dtMs) {
		const center = ship.position;
		const camera = this.lastCamera;
		if (camera.seen) dustStreak(frame.view.centerX - camera.x, frame.view.centerY - camera.y, dtMs / 1e3, frame.dustStreak);
		else {
			frame.dustStreak[0] = 0;
			frame.dustStreak[1] = 0;
		}
		camera.seen = true;
		camera.x = frame.view.centerX;
		camera.y = frame.view.centerY;
		const view = frame.view;
		const viewport = {
			width: view.width / view.zoom,
			height: view.height / view.zoom
		};
		frame.contours = visibleContourLayers({
			x: view.centerX,
			y: view.centerY
		}, viewport, 1);
		const terrain = currentTerrainFloor();
		frame.floor = terrain ? floorReliefFor(terrain.heights) : null;
		this.lockFocus(frame, center, focus, ship.angle, ship.r);
		this.boundary(frame);
	}
	/**
	* Light the ridden level around the ship. A lock is at full strength on the
	* frame it lands and sends a pulse out along the rail (a hop to another level
	* pulses again); a capture in reach breathes softly; a released lock fades.
	*/
	lockFocus(frame, center, focus, angle, radius) {
		const look = CONTOUR_LOCK_LOOK;
		const memory = this.lockMemory;
		const time = frame.time;
		const out = frame.contourFocus;
		const level = focus === null ? null : Math.round(focus.height / TERRAIN.CONTOUR_INTERVAL);
		if (focus?.locked && level !== null) {
			if (!memory.locked || memory.level !== level) {
				memory.engagedAt = time;
				this.lockBurst(frame, center, angle, radius, true);
			}
			memory.locked = true;
			memory.level = level;
		} else if (memory.locked) {
			memory.locked = false;
			memory.releasedAt = time;
			this.lockBurst(frame, center, angle, radius, false);
		}
		const released = (time - memory.releasedAt) / look.releaseSeconds;
		const fading = !memory.locked && released >= 0 && released < 1 ? (1 - released) ** 2 : 0;
		let strength = 0;
		if (memory.locked) {
			strength = 1;
			out.level = memory.level;
		} else if (level !== null) {
			const breath = Math.sin(time * Math.PI * 2 * look.candidateHz);
			strength = look.candidate + look.candidateSwing * breath;
			if (level === memory.level) strength = Math.max(strength, fading);
			out.level = level;
		} else if (fading > 0) {
			strength = fading;
			out.level = memory.level;
		}
		const pulse = (time - memory.engagedAt) / look.pulseSeconds;
		if (pulse >= 0 && pulse < 1 && out.level === memory.level) {
			out.pulseRadius = look.pulseReach * (1 - (1 - pulse) ** 3);
			out.pulseStrength = look.pulseGain * (1 - pulse) ** 2;
		}
		if (strength <= 0 && out.pulseStrength <= 0) return;
		out.strength = strength;
		out.x = center.x;
		out.y = center.y;
		out.rail = nearestRail(frame, out.level, center);
		const crew = CREW_LOOK.local.identity;
		out.color[0] = crew[0];
		out.color[1] = crew[1];
		out.color[2] = crew[2];
	}
	/**
	* The lock's hit, under the hull: on engage a flash where the hull meets the
	* rail, a ring snapping out and sparks thrown both ways along the rail; on
	* release a softer ring that lets the light go. Effect particles sit under
	* every body, so the hull's silhouette stays on top.
	*/
	lockBurst(frame, center, angle, radius, engage) {
		const look = CONTOUR_LOCK_LOOK.burst;
		const crew = CREW_LOOK.local.identity;
		const { x, y } = center;
		if (!engage) {
			this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, look.releaseSeconds, radius * 1.4, radius * look.releaseRing, crew, .55, 0);
			return;
		}
		this.particle(frame, PARTICLE_KIND.flash, x, y, 0, 0, look.flashSeconds, radius * look.flashSize, radius, SPARK, .9, 0);
		this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, look.ringSeconds, radius * 1.1, radius * look.ring, crew, 1, 0);
		const forwardX = Math.cos(angle);
		const forwardY = -Math.sin(angle);
		for (let i = 0; i < look.sparks; i++) {
			const way = i % 2 === 0 ? 1 : -1;
			const sideways = (this.random() - .5) * .5;
			const speed = look.sparkSpeed * (.6 + this.random() * .6);
			this.particle(frame, PARTICLE_KIND.spark, x, y, (forwardX * way - forwardY * sideways) * speed, (forwardY * way + forwardX * sideways) * speed, .2 + this.random() * .16, 1.8, .4, i < 2 ? SPARK : crew, 1, 5);
		}
	}
	/** Every pilot riding the contour current trails streamline wakes in its crew color. */
	wakes(frame, inputs) {
		const localId = inputs.localPlayer.id;
		const time = frame.time;
		for (const player of inputs.players) {
			const ship = player.ship;
			const isLocal = player.id === localId;
			const riding = ship.exploding || !shouldDrawShipHull(ship) ? 0 : isLocal && ship.contourLock !== null ? 1 : contourSpeedStrength(ship);
			this.streamlines.record(player.id, time, riding, ship.position.x, ship.position.y, ship.angle, ship.r, (isLocal ? CREW_LOOK.local : CREW_LOOK.teammate).identity);
		}
		this.streamlines.emit(frame);
	}
	boundary(frame) {
		const { cx, cy, radius } = WORLD_BOUNDARY;
		const view = frame.view;
		const reach = Math.hypot(view.width, view.height) / (2 * view.zoom) + 20;
		const distance = Math.hypot(view.centerX - cx, view.centerY - cy);
		if (Math.abs(distance - radius) > reach) return;
		const look = {
			color: BOUNDARY_COLOR,
			halfWidth: 2.2,
			glow: 14,
			alpha: .9,
			occlusion: 1
		};
		const step = Math.PI * 2 / BOUNDARY_SEGMENTS;
		for (let i = 0; i < BOUNDARY_SEGMENTS; i++) {
			const a = i * step;
			const ax = cx + Math.cos(a) * radius;
			const ay = cy + Math.sin(a) * radius;
			const bx = cx + Math.cos(a + step) * radius;
			const by = cy + Math.sin(a + step) * radius;
			const mx = (ax + bx) / 2;
			const my = (ay + by) / 2;
			if (frame.isVisible(mx, my, radius * step)) pushLine(frame, "floor", ax, ay, bx, by, look);
		}
	}
	/** The ricochet court's reflector panels: a faint field, a dashed beam and hollow emitters. */
	court(frame) {
		const { center, radius } = RICOCHET_COURT;
		if (!frame.isVisible(center.x, center.y, radius + 40)) return;
		for (const { start, end } of COURT_REFLECTORS) {
			pushLine(frame, "floor", start.x, start.y, end.x, end.y, COURT_FIELD);
			const length = Math.hypot(end.x - start.x, end.y - start.y);
			const ux = length > 0 ? (end.x - start.x) / length : 0;
			const uy = length > 0 ? (end.y - start.y) / length : 0;
			for (let along = 0; along < length; along += 15) {
				const to = Math.min(length, along + COURT_DASH);
				pushLine(frame, "floor", start.x + ux * along, start.y + uy * along, start.x + ux * to, start.y + uy * to, COURT_BEAM);
			}
			pushLine(frame, "floor", start.x, start.y, start.x, start.y, COURT_EMITTER);
			pushLine(frame, "floor", end.x, end.y, end.x, end.y, COURT_EMITTER);
		}
	}
	loot(frame, loot, nowMs) {
		const atlas = meshAtlas().entries;
		const blast = LootField.getInstance().getBlast();
		if (blast && Number.isFinite(blast.radius) && blast.radius > 0) {
			emitDangerRing(frame, blast.position.x, blast.position.y, blast.radius);
			if (blast !== this.burstBlast) {
				this.burstBlast = blast;
				this.rockEffects.burstPickup(frame, blast.position, blast.radius, blast.mineral ?? "metal");
			}
		}
		let still;
		for (const drop of loot) {
			if (!Number.isFinite(drop.radius) || drop.radius <= 0) continue;
			if (!frame.isVisible(drop.position.x, drop.position.y, drop.radius + 8)) continue;
			const prominent = isProminentLoot(drop);
			let y = drop.position.y;
			let glow = LOOT_GLOW;
			if (prominent) {
				still ??= !cameraMotionAllowed();
				y += lootBob(drop, nowMs, still);
				glow = lootPulse(nowMs, still);
			}
			const spin = frame.time * (prominent ? .6 : 1.1) + hashId(drop.id) * .01;
			if (drop.mineral && !drop.salvage && !prominent) {
				emitNugget(frame, drop.mineral, drop, spin);
				continue;
			}
			pushMesh(frame, atlas[lootMesh(drop)], drop.position.x, y, drop.radius, spin, {
				...prominent || drop.salvage ? SALVAGE_LOOK : LOOT_LOOK,
				glow,
				lift: .35
			});
		}
	}
	pickups(frame, pickups) {
		const atlas = meshAtlas().entries;
		for (const pickup of pickups) {
			if (pickup.state !== "loose" && pickup.state !== "orbiting" || pickup.health <= 0) continue;
			if (!frame.isVisible(pickup.position.x, pickup.position.y, pickup.radius)) continue;
			pushMesh(frame, atlas[eoMeshId(pickup.typeId)], pickup.position.x, pickup.position.y, pickup.radius, -pickup.angle, {
				identity: hexToRgb(pickup.color || "#CBD5E1"),
				gloss: EO_GLOSS,
				albedo: .78,
				alpha: pickup.state === "orbiting" ? .9 : 1,
				lift: .45
			});
		}
	}
	ships(frame, inputs) {
		const localId = inputs.localPlayer.id;
		this.seenExploding.clear();
		this.shipScene.beginFrame();
		let still;
		const isStill = () => {
			still ??= !cameraMotionAllowed();
			return still;
		};
		for (const player of inputs.players) {
			const ship = player.ship;
			const isLocal = player.id === localId;
			const crew = isLocal ? "local" : player.botRole === "worker" ? "worker" : "teammate";
			const previous = this.lastHealth.get(player.id);
			this.lastHealth.set(player.id, ship.health);
			if (isLocal && previous !== void 0 && ship.health < previous) this.events.localDamage += previous - ship.health;
			if (ship.exploding) {
				this.seenExploding.add(player.id);
				if (!this.exploding.has(player.id)) {
					this.exploding.add(player.id);
					this.events.explosions += 1;
					this.events.localExploded ||= isLocal;
					this.explode(frame, ship, crew);
				}
				continue;
			}
			if (!shouldDrawShipHull(ship) || ship.blinkCount > 0 && !ship.blinkOn) continue;
			if (!frame.isVisible(ship.position.x, ship.position.y, ship.r * 3)) continue;
			const pool = isLocal ? FLOOR_LIGHT.localShip : FLOOR_LIGHT.crewShip;
			pushFloorLight(frame, ship.position.x, ship.position.y, {
				color: CREW_LOOK[crew].identity,
				reach: pool.reach * shipPoolShare(frame),
				intensity: pool.intensity,
				shadow: ship.r * pool.shadow
			});
			if (isLocal && inputs.launchingLocal) continue;
			this.shipScene.emitHull(frame, {
				id: player.id,
				ship,
				crew,
				callsign: crewCallsigns.rgbOf(player.id),
				cargo: player.cargo / cargoCapacity(ship.kitId)
			}, inputs.dtMs, inputs.nowMs, isStill);
		}
		this.shipScene.endFrame();
		for (const player of inputs.players) this.cable(frame, player.ship, inputs.nowMs);
		for (const id of this.exploding) if (!this.seenExploding.has(id)) this.exploding.delete(id);
	}
	/**
	* A latched Hauler's cream tow cable, amber hook tip and, for a resource tap,
	* beads riding the line home. A cable that just took hold flashes thick and
	* bright (`towEvent` attach). Drawn even while the hull explodes or blinks.
	*/
	cable(frame, ship, nowMs) {
		if (ship.kitId !== "hauler" || ship.harpoonTargetId === null) return;
		const latch = findHarpoonFieldBody(ship.harpoonTargetId)?.position ?? ship.harpoonLatchPos;
		if (!latch) return;
		ship.harpoonLatchPos = {
			x: latch.x,
			y: latch.y
		};
		const style = harpoonTetherStyle();
		const { x, y } = ship.position;
		const pulse = Math.max(0, 1 - (nowMs - ship.cablePulseAt) / CABLE_PULSE_MS);
		pushLine(frame, "air", x, y, latch.x, latch.y, {
			...CABLE_LOOK,
			halfWidth: style.lineWidth / 2 * (1 + pulse * 1.5),
			glow: CABLE_LOOK.glow * (1 + pulse * 3)
		});
		pushLine(frame, "air", latch.x, latch.y, latch.x, latch.y, {
			...HOOK_LOOK,
			halfWidth: style.tipRadius
		});
		if (isResourceTapUtility(ship)) {
			const cycle = nowMs / 1e3 % 1;
			for (let i = 0; i < TAP_BEADS; i++) {
				const u = (cycle + i / TAP_BEADS) % 1;
				const bead = i === 4 ? HOOK_LOOK : CABLE_LOOK;
				const bx = latch.x + (x - latch.x) * u;
				const by = latch.y + (y - latch.y) * u;
				pushLine(frame, "air", bx, by, bx, by, {
					...bead,
					halfWidth: 1.35
				});
			}
		}
	}
	shots(frame, players) {
		const look = {
			color: [
				0,
				0,
				0
			],
			halfWidth: LASER.HIT_RADIUS * .5,
			glow: 9,
			alpha: 1,
			occlusion: 1
		};
		for (const player of players) {
			const own = crewCallsigns.rgbOf(player.id) ?? CREW_LOOK.teammate.identity;
			for (const laser of player.ship.lasers) {
				const { x, y } = laser.position;
				if (!frame.isVisible(x, y, 42) || this.rockEffects.hides(laser)) continue;
				const rgb = laserDamagesShips(laser.bounceCount) ? DANGER : own;
				look.color[0] = rgb[0];
				look.color[1] = rgb[1];
				look.color[2] = rgb[2];
				if (laser.explodeTime > 0) {
					const t = 1 - laser.explodeTime / Math.ceil(LASER.EXPLODE_DURATION * GAME.FPS);
					if (!this.burstShots.has(laser)) {
						this.burstShots.add(laser);
						this.impact(frame, x, y, rgb);
					}
					look.alpha = 1 - t;
					pushLine(frame, "air", x, y, x, y, look);
					look.alpha = 1;
					continue;
				}
				const speed = Math.hypot(laser.velocity.x, laser.velocity.y) || 1;
				const tail = LASER_TRAIL * (laser.energy ?? 1);
				pushLine(frame, "air", x - laser.velocity.x / speed * tail, y - laser.velocity.y / speed * tail, x, y, look);
				const core = tail * TRACER_CORE.share;
				pushLine(frame, "air", x - laser.velocity.x / speed * core, y - laser.velocity.y / speed * core, x, y, TRACER_CORE);
			}
		}
	}
	bursts(frame) {
		for (const rock of this.pendingBreaks) {
			const count = Math.min(48, 14 + Math.round(rock.radius * .6));
			for (let i = 0; i < count; i++) {
				const angle = this.random() * Math.PI * 2;
				const speed = 40 + this.random() * 160;
				this.particle(frame, PARTICLE_KIND.spark, rock.x, rock.y, rock.vx + Math.cos(angle) * speed, rock.vy + Math.sin(angle) * speed, .45 + this.random() * .4, 2.2, .6, DANGER, 1, 3.2);
			}
			for (let i = 0; i < 14; i++) {
				const angle = this.random() * Math.PI * 2;
				const speed = 10 + this.random() * 40;
				this.particle(frame, PARTICLE_KIND.smoke, rock.x, rock.y, rock.vx + Math.cos(angle) * speed, rock.vy + Math.sin(angle) * speed - 30, .9 + this.random() * .5, rock.radius * .35, rock.radius * .9, SMOKE, .55, 1.4);
			}
		}
		this.pendingBreaks.length = 0;
	}
	explode(frame, ship, crew) {
		const { x, y } = ship.position;
		const identity = CREW_LOOK[crew].identity;
		for (let i = 0; i < 46; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = 60 + this.random() * 220;
			this.particle(frame, i % 3 === 0 ? PARTICLE_KIND.spark : PARTICLE_KIND.fire, x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, .5 + this.random() * .6, ship.r * .5, ship.r * .08, i % 3 === 0 ? identity : FIRE, 1, 2.8);
		}
		for (let i = 0; i < 10; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = 12 + this.random() * 30;
			this.particle(frame, PARTICLE_KIND.smoke, x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, 1.2 + this.random() * .6, ship.r * .6, ship.r * 1.6, SMOKE, .6, 1.2);
		}
		this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, .55, ship.r, ship.r * 4.2, identity, .9, 0);
		this.particle(frame, PARTICLE_KIND.flash, x, y, 0, 0, .2, ship.r * 2.6, ship.r * .6, SPARK, 1, 0);
	}
	impact(frame, x, y, color) {
		for (let i = 0; i < 6; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = 50 + this.random() * 90;
			this.particle(frame, PARTICLE_KIND.spark, x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, .22, 1.6, .4, color, 1, 4);
		}
		this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, .25, 3, VISUAL.LASER_EXPLODE_RADIUS * 1.6, color, .9, 0);
	}
	particle(frame, kind, x, y, vx, vy, life, size0, size1, color, alpha, drag) {
		frame.particles.spawn({
			x,
			y,
			vx,
			vy,
			t0: frame.time,
			life,
			size0,
			size1,
			r: color[0],
			g: color[1],
			b: color[2],
			a: alpha,
			kind,
			drag,
			seed: (this.seed & 65535) / 65536
		});
	}
	/** Deterministic xorshift so effect layouts never depend on Math.random. */
	random() {
		let s = this.seed;
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		this.seed = s >>> 0 || 1;
		return this.seed / 4294967296;
	}
};

/**
* The event-to-sound table: what each game event sounds like and how it mixes.
*
* Gameplay never names a file. It plays a cue (`playCue('rock-break', { at,
* material })`) and this table decides the asset, level, voice budget, pitch
* and level variation, flam guard and how hard the music ducks. A new event
* (a physics impact, a cable reaching tension) is one row here.
*/
/**
* The mix's loudness ladder, loudest first. Every event on it takes its
* level, how hard it side-chains the score, how far it carries and how it
* survives a full voice budget from its rung, so the order a player hears
* is written once: a towed rock's smash, then a delivery, a rock the pilot
* broke, the pilot's own hull taking damage, a tow line latching, a mining
* chip, a laser shot. A rock someone else broke plays its break a rung pair
* lower (`WING_BREAK_DB` in `worldSounds.ts`). One-shots are rendered to
* the same loudness and layered composites are balanced to their rung, so
* the peaks land in this order about 3 dB apart, with the smash's only just
* touching the master limiter: nothing on the ladder is held up by it, so
* each event is a spike that falls about 10 dB within 200 ms. Events off the
* ladder never sit above the latch.
*/
var LOUDNESS_LADDER = {
	smash: {
		gainDb: -11,
		duck: [14, .5],
		reach: 2.2,
		priority: 9
	},
	delivery: {
		gainDb: -12.5,
		duck: [10, .4],
		reach: 2,
		priority: 8
	},
	break: {
		gainDb: -11.5,
		duck: [10, .2],
		reach: 1.8,
		priority: 7
	},
	damage: {
		gainDb: -16,
		duck: [9, .25],
		reach: 1,
		priority: 6
	},
	attach: {
		gainDb: -16,
		reach: 1.2,
		priority: 4
	},
	chip: {
		gainDb: -17.5,
		reach: 1,
		priority: 3
	},
	shot: {
		gainDb: -16.5,
		reach: 1,
		priority: 2
	}
};
var rung = (name) => LOUDNESS_LADDER[name];
var mineral = (prefix) => (options) => `${prefix}-${options.material ?? "rubble"}`;
/** Ice and crystal burst like glass; metal and rubble crumple. */
var shatterOf = (options) => options.material === "ice" || options.material === "crystal" ? "shatter-glass" : "shatter-metal";
/** Break cues carry a rock's size as `intensity`: the square root of its share of a colossal rock. */
var BIG_BREAK_INTENSITY = Math.sqrt(80 / ROID.COLOSSAL_MIN_SIZE);
/**
* The layers every physical impact is built from: a crack transient, the
* struck body's pitched voice, a sub drop and a debris tail. A shot-apart
* rock also shatters (glass for ice and crystal, metal for gold and rubble),
* so the break's bright transient rides well above any chip that led to it.
*/
var ROCK_BREAK_LAYERS = [
	{
		asset: "impact-crack",
		gainDb: 7
	},
	{
		asset: mineral("body"),
		gainDb: 5,
		sizePitch: [3, -5]
	},
	{
		asset: "impact-sub",
		gainDb: 4.5,
		sizePitch: [2, -3],
		sizeGainDb: [-1, 1]
	},
	{
		asset: shatterOf,
		gainDb: 4,
		onBurst: true
	},
	{
		asset: mineral("debris"),
		gainDb: -4,
		onBurst: true,
		sizePitch: [3, -4],
		sizeGainDb: [-3, 1]
	},
	{
		asset: "boom",
		gainDb: -5,
		onBurst: true,
		minIntensity: BIG_BREAK_INTENSITY,
		sizeGainDb: [-6, 0]
	}
];
/**
* A towed rock swung into another: every break layer heavier, the blast, and
* boulders rolling away under it for two seconds, so the biggest event in the
* game is also the longest.
*/
var SMASH_LAYERS = [
	{
		asset: "impact-crack",
		gainDb: 5
	},
	{
		asset: mineral("body"),
		gainDb: 5,
		sizePitch: [-3, -7]
	},
	{
		asset: "impact-sub",
		gainDb: 7,
		sizePitch: [-1, -3]
	},
	{
		asset: "boom",
		gainDb: 2,
		onBurst: true
	},
	{
		asset: shatterOf,
		gainDb: 2,
		onBurst: true
	},
	{
		asset: mineral("debris"),
		gainDb: -7,
		onBurst: true,
		sizePitch: [-1, -5]
	},
	{
		asset: "smash-roll",
		gainDb: 3,
		onBurst: true
	}
];
/** The pilot's own hull: a crack, the plate denting, the sub and a little metal scattering. */
var HULL_LAYERS = [
	{
		asset: "impact-crack",
		gainDb: 3
	},
	{
		asset: "hull-plate",
		gainDb: 0,
		sizePitch: [1, -2]
	},
	{
		asset: "impact-sub",
		gainDb: 0,
		sizeGainDb: [-4, 0]
	},
	{
		asset: "debris-metal",
		gainDb: -12,
		delayMs: 10
	}
];
var SHIP_DEATH_LAYERS = [
	{
		asset: "impact-crack",
		gainDb: 5
	},
	{
		asset: "hull-plate",
		gainDb: 2,
		sizePitch: [-5, -5]
	},
	{
		asset: "impact-sub",
		gainDb: 0,
		sizePitch: [-3, -3]
	},
	{
		asset: "boom",
		gainDb: 0
	},
	{
		asset: "shatter-metal",
		gainDb: -6,
		delayMs: 10
	},
	{
		asset: "debris-metal",
		gainDb: -8,
		delayMs: 25
	}
];
/**
* A chip on a deposit: the mineral's tick, a crack that only starts once the
* deposit has worn a quarter of the way and grows with every chip after, and
* a trickle of grit a beat later. Each chip is therefore two starts, the hit
* and the grit settling, and a failing rock audibly cracks up toward its
* break.
*/
var CHIP_LAYERS = [
	{
		asset: mineral("hit"),
		gainDb: 0
	},
	{
		asset: "impact-crack",
		gainDb: -8,
		minWear: .25,
		wearGainDb: [-8, 3]
	},
	{
		asset: mineral("body"),
		gainDb: -6,
		minWear: .5,
		wearGainDb: [-10, 3],
		sizePitch: [-4, -4]
	},
	{
		asset: mineral("debris"),
		gainDb: -13,
		delayMs: 130,
		wearGainDb: [-4, 3]
	}
];
var kitLaser = (options) => options.kit === "hauler" ? "laser-hauler" : "laser-scout";
var base = {
	bus: "sfx",
	pitchJitter: .35,
	gainJitterDb: 1.2,
	minIntervalMs: 0,
	priority: 2
};
var CUES = {
	/** The local pilot's own laser: the loudest gun in the mix. */
	shot: {
		...base,
		...rung("shot"),
		asset: kitLaser,
		voices: 6,
		pitchJitter: 1,
		gainJitterDb: 1.5,
		minIntervalMs: 20
	},
	/**
	* Another pilot's laser: the same gun a layer back, so a wingman's
	* firing reads as company and the pilot's own trigger stays in front.
	*/
	"wing-shot": {
		...base,
		asset: kitLaser,
		gainDb: -21.5,
		voices: 4,
		pitchJitter: 1.5,
		gainJitterDb: 2,
		minIntervalMs: 35,
		priority: 1
	},
	"mining-hit": {
		...base,
		...rung("chip"),
		layers: CHIP_LAYERS,
		voices: 6,
		pitchJitter: 1.5,
		gainJitterDb: 2,
		rise: 5,
		minIntervalMs: 25
	},
	/** A wingman's chip on a deposit: the same mineral voice a layer back, still climbing with wear. */
	"wing-hit": {
		...base,
		asset: mineral("hit"),
		gainDb: -20,
		voices: 4,
		pitchJitter: 1.5,
		gainJitterDb: 2,
		rise: 5,
		minIntervalMs: 40,
		priority: 2
	},
	/** `intensity` is the rock's size: a bigger rock rings lower, rattles longer and, past a size, blasts. */
	"rock-break": {
		...base,
		...rung("break"),
		layers: ROCK_BREAK_LAYERS,
		voices: 4,
		pitchJitter: 1.6,
		gainJitterDb: 1.5
	},
	/** Both rocks of a smash break on one frame; the guard voices the pair as one blow. */
	"tow-smash": {
		...base,
		...rung("smash"),
		layers: SMASH_LAYERS,
		voices: 2,
		pitchJitter: 1.2,
		minIntervalMs: 150
	},
	"ship-death": {
		...base,
		...rung("damage"),
		layers: SHIP_DEATH_LAYERS,
		voices: 3,
		duck: [9, .8],
		reach: 2.2
	},
	"hull-damage": {
		...base,
		...rung("damage"),
		bus: "focus",
		layers: HULL_LAYERS,
		voices: 2,
		pitchJitter: 1.2,
		muffle: [1200, .25],
		minIntervalMs: 60
	},
	/** The hull crossing a warning line: a few soft pulses, a step higher at the last line. */
	"hull-alarm": {
		...base,
		bus: "focus",
		asset: "hull-alarm",
		gainDb: -24,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		rise: 2,
		minIntervalMs: 1500,
		priority: 7
	},
	respawn: {
		...base,
		asset: "respawn",
		gainDb: -16,
		voices: 2,
		pitchJitter: 0,
		priority: 6
	},
	"tow-launch": {
		...base,
		...rung("attach"),
		asset: "tow-launch",
		gainDb: -20,
		voices: 3
	},
	"tow-latch": {
		...base,
		...rung("attach"),
		asset: "tow-latch",
		voices: 3
	},
	"tow-release": {
		...base,
		...rung("attach"),
		asset: "tow-release",
		gainDb: -22,
		voices: 2
	},
	/** The tow line taking load: as it snaps taut and as pull builds while the cargo drags. */
	"tow-creak": {
		...base,
		...rung("attach"),
		asset: "tow-creak",
		gainDb: -24,
		rise: 7,
		voices: 2,
		pitchJitter: 1,
		gainJitterDb: 2,
		minIntervalMs: 220
	},
	/** A tow line parting as its cargo breaks: it rides on the break, a rung under it. */
	"tow-snap": {
		...base,
		...rung("attach"),
		asset: "tow-snap",
		gainDb: -17,
		voices: 2
	},
	/** The furnace taking cargo: a roaring flare on the frame the rock vanishes, the sub and a fireball under it. */
	"furnace-swallow": {
		...base,
		...rung("delivery"),
		layers: [
			{
				asset: "impact-crack",
				gainDb: 0
			},
			{
				asset: "furnace-swallow",
				gainDb: 0
			},
			{
				asset: "impact-sub",
				gainDb: -4
			},
			{
				asset: "boom",
				gainDb: -8
			}
		],
		voices: 2
	},
	/** Loose ore banked from the hold at the hearth: a scoop landing in the tray, well short of a delivery's fanfare. */
	"ore-drop": {
		...base,
		layers: [{
			asset: "debris-metal",
			gainDb: 0
		}, {
			asset: "loot-pickup",
			gainDb: -4,
			delayMs: 60
		}],
		gainDb: -20,
		voices: 1,
		pitchJitter: 1,
		minIntervalMs: 400,
		priority: 3
	},
	/**
	* The bright payoff of a delivery: a chord and a glitter of coins on the frame
	* the HUD's flying figure lands in the credits counter, about a second after
	* the swallow's hit has fallen away, so the hit and the reward are two beats.
	*/
	"furnace-reward": {
		...base,
		...rung("delivery"),
		gainDb: -17,
		layers: [{
			asset: "furnace-reward",
			gainDb: 0
		}, {
			asset: "reward-glitter",
			gainDb: -2,
			delayMs: 30
		}],
		voices: 2,
		pitchJitter: 0
	},
	"loot-pickup": {
		...base,
		asset: "loot-pickup",
		gainDb: -14,
		voices: 8,
		pitchJitter: 0,
		gainJitterDb: .6,
		priority: 3
	},
	"tap-eject": {
		...base,
		asset: "tap-eject",
		gainDb: -14,
		voices: 4,
		pitchJitter: 0,
		gainJitterDb: .6,
		priority: 3
	},
	"loot-break": {
		...base,
		asset: "loot-break",
		gainDb: -16,
		voices: 3,
		priority: 3
	},
	"satellite-collect": {
		...base,
		asset: "satellite-collect",
		gainDb: -13,
		voices: 3,
		pitchJitter: 0,
		priority: 5
	},
	"satellite-equip": {
		...base,
		asset: "satellite-equip",
		gainDb: -13,
		voices: 2,
		pitchJitter: 0,
		priority: 5
	},
	"satellite-break": {
		...base,
		asset: "satellite-break",
		gainDb: -14,
		voices: 2,
		priority: 5
	},
	"contour-lock": {
		...base,
		asset: "contour-lock",
		gainDb: -15,
		voices: 2,
		pitchJitter: 0,
		priority: 4
	},
	"contour-release": {
		...base,
		asset: "contour-release",
		gainDb: -18,
		voices: 2,
		pitchJitter: 0,
		priority: 3
	},
	"contour-flick": {
		...base,
		asset: "contour-flick",
		gainDb: -15,
		voices: 2,
		priority: 4
	},
	"contour-blocked": {
		...base,
		asset: "contour-blocked",
		gainDb: -17,
		voices: 2,
		pitchJitter: 0,
		priority: 3
	},
	/** The hull thrown into a new hard bank: air folding over it, panned toward the turn. */
	"bank-whoosh": {
		...base,
		asset: "bank-whoosh",
		gainDb: -20,
		voices: 1,
		pitchJitter: 4,
		gainJitterDb: 3,
		minIntervalMs: 2500,
		priority: 1
	},
	/** The engine catching as the brake lets go. */
	"thrust-burst": {
		...base,
		asset: "thrust-burst",
		gainDb: -18,
		voices: 2,
		pitchJitter: 1,
		gainJitterDb: 1.5,
		minIntervalMs: 500,
		priority: 1
	},
	/** A rock skimming past the hull at speed: air, panned toward the rock, a little louder the faster the pass. */
	"pass-by": {
		...base,
		asset: "pass-by",
		gainDb: -13,
		voices: 3,
		pitchJitter: 1.2,
		gainJitterDb: 2,
		minIntervalMs: 300,
		priority: 1
	},
	boost: {
		...base,
		asset: "boost",
		gainDb: -15,
		voices: 3,
		priority: 5
	},
	scan: {
		...base,
		asset: "scan",
		gainDb: -14,
		voices: 2,
		pitchJitter: 0,
		priority: 4
	},
	/** A telegraphed trap arming near the pilot; loud and directional so it reads as fair. */
	"trap-warning": {
		...base,
		asset: "trap-warning",
		gainDb: -11,
		voices: 2,
		pitchJitter: 0,
		minIntervalMs: 200,
		priority: 8
	},
	"connection-lost": {
		...base,
		asset: "warning",
		gainDb: -12,
		voices: 1,
		pitchJitter: 0,
		priority: 9
	},
	/** Pointer or focus arriving on a menu control. */
	"ui-hover": {
		...base,
		bus: "ui",
		asset: "ui-hover",
		gainDb: -13,
		voices: 2,
		pitchJitter: .6,
		gainJitterDb: 1,
		minIntervalMs: 45,
		priority: 1
	},
	"ui-tick": {
		...base,
		bus: "ui",
		asset: "ui-tick",
		gainDb: -13,
		voices: 2,
		pitchJitter: .2,
		minIntervalMs: 30,
		priority: 1
	},
	/** Ship picks: each hull answers in its own voice, a nimble chirp or a heavy servo and rev. */
	"select-scout": {
		...base,
		bus: "ui",
		asset: "select-scout",
		gainDb: -9,
		voices: 2,
		pitchJitter: 0,
		priority: 2
	},
	"select-hauler": {
		...base,
		bus: "ui",
		asset: "select-hauler",
		gainDb: -8,
		voices: 2,
		pitchJitter: 0,
		priority: 2
	},
	/** Enter Universe: spool, whoosh and the ignition hit that lands on the launch's flash. */
	"launch-ignition": {
		...base,
		bus: "focus",
		asset: "launch-ignition",
		gainDb: -4,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		priority: 9
	},
	/**
	* The HUD's credits counter taking a furnace's payout as its flying figure lands: a bright confirm over
	* a glitter of coins, on the interface bus so it cuts through a busy fight.
	*/
	"hud-credit": {
		...base,
		bus: "ui",
		layers: [{
			asset: "ui-confirm",
			gainDb: 0
		}, {
			asset: "reward-glitter",
			gainDb: -4,
			delayMs: 20
		}],
		gainDb: -3,
		voices: 2,
		pitchJitter: 0,
		gainJitterDb: 0,
		priority: 5
	},
	/** The counter rolling up to its new balance: quick ticks climbing in pitch (`semitones`). */
	"hud-count": {
		...base,
		bus: "ui",
		asset: "ui-tick",
		gainDb: -6,
		voices: 3,
		pitchJitter: 0,
		gainJitterDb: 0,
		minIntervalMs: 45,
		priority: 3
	},
	/** A mote of ore landing in the hold bar, or points earned in the field landing in the counter. */
	"hud-ore": {
		...base,
		bus: "ui",
		asset: "ui-tick",
		gainDb: -3,
		voices: 3,
		pitchJitter: .4,
		minIntervalMs: 50,
		priority: 3
	},
	/** Another rock broken before the last one went cold: the same bell, a step higher each time. */
	"hud-chain": {
		...base,
		bus: "ui",
		asset: "ui-confirm",
		gainDb: -5,
		voices: 2,
		pitchJitter: 0,
		gainJitterDb: 0,
		priority: 4
	},
	/** The build order filling because a crewmate delivered. */
	"hud-crew-credit": {
		...base,
		bus: "ui",
		layers: [{
			asset: "ui-confirm",
			gainDb: -4
		}, {
			asset: "reward-glitter",
			gainDb: -8,
			delayMs: 20
		}],
		gainDb: -4,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		minIntervalMs: 400,
		priority: 4
	},
	/** The hull alarm repeating while the hull stays critical, so the danger never goes quiet. */
	"hud-hull-critical": {
		...base,
		bus: "focus",
		asset: "hull-alarm",
		gainDb: -13,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		minIntervalMs: 1500,
		priority: 7
	},
	/** A partner went down and needs a rescue. */
	"hud-partner-down": {
		...base,
		bus: "ui",
		asset: "warning",
		gainDb: -10,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		minIntervalMs: 800,
		priority: 7
	},
	/** A hangar module slot chosen, from its list row or by clicking the part on the stage. */
	"hangar-select": {
		...base,
		bus: "ui",
		asset: "ui-confirm",
		gainDb: -10,
		voices: 2,
		pitchJitter: .1,
		gainJitterDb: 0,
		minIntervalMs: 60,
		priority: 2
	},
	/** The hangar opening the hull: modules fly out on a rush of air. */
	"hangar-explode": {
		...base,
		bus: "ui",
		asset: "hangar-whoosh",
		gainDb: -7,
		voices: 1,
		pitchJitter: .4,
		priority: 2,
		duck: [6, .45]
	},
	/** One mount letting go, staggered with the explode. */
	"hangar-unlatch": {
		...base,
		bus: "ui",
		asset: "hangar-unlatch",
		gainDb: -9,
		voices: 4,
		pitchJitter: .8,
		gainJitterDb: 1.5,
		minIntervalMs: 20,
		priority: 2,
		duck: [4, .15]
	},
	/** Reassembly: the servo pulls the modules home and the hull seats with a thunk. */
	"hangar-seat": {
		...base,
		bus: "ui",
		asset: "hangar-seat",
		gainDb: -5,
		voices: 1,
		pitchJitter: .3,
		priority: 4,
		duck: [8, .55]
	},
	/** A module swapped in on the mount. */
	"hangar-swap": {
		...base,
		bus: "ui",
		asset: "hangar-swap",
		gainDb: -6,
		voices: 1,
		pitchJitter: 0,
		priority: 5,
		duck: [7, .4]
	},
	/**
	* A hull or towed cargo striking a body: a knock whose weight follows
	* `intensity`. Breaks, smashes and hull damage arrive as their own events
	* and layer over it; only those move the score.
	*/
	impact: {
		...base,
		layers: [{
			asset: mineral("body"),
			gainDb: 0,
			sizePitch: [2, -3]
		}, {
			asset: "impact-crack",
			gainDb: -8,
			minIntensity: .5
		}],
		gainDb: -19,
		voices: 3,
		pitchJitter: 1.5,
		minIntervalMs: 90,
		priority: 3
	},
	/** Loose rocks clattering into each other near the pilot; it never moves the score. */
	"rock-knock": {
		...base,
		asset: mineral("body"),
		gainDb: -24,
		voices: 1,
		pitchJitter: 2,
		gainJitterDb: 2.5,
		minIntervalMs: 2500,
		priority: 1
	}
};

var active = false;
function isRouteMusicActive() {
	return active;
}

/** [level reached, seconds held at that level] when the pilot hears the cue nearby. */
var CUE_ENERGY = {
	/**
	* Holding the trigger keeps the pulse going and no more: the drums and the
	* lead answer outcomes (a break, a smash, a hit), so the score rises on what
	* happens rather than on firing.
	*/
	shot: [.36, 2],
	"wing-shot": [.3, 2],
	"mining-hit": [.4, 2],
	"wing-hit": [.3, 2],
	"tap-eject": [.45, 2],
	boost: [.5, 2],
	"rock-break": [.72, 2.5],
	"tow-launch": [.5, 2.5],
	"tow-latch": [.6, 3],
	"furnace-swallow": [.62, 3],
	"tow-snap": [.78, 2.5],
	"tow-smash": [1, 3.5],
	"trap-warning": [.85, 3],
	"hull-damage": [.95, 4],
	"ship-death": [1, 4]
};
/** Seconds a moment takes to fall from its level to nothing once its hold ends. */
var FALL_SECONDS = 2.5;
/**
* Pilots flying close by lift a cruise a little, but never into the pulse
* (which opens at 0.14): flying in company is still the open groove, and the
* crew's engines and shots are its movement.
*/
var NEARBY_PILOT_LEVEL = [
	0,
	.08,
	.12
];
/** Two things at once (towing while mining, fighting while hauling) push a little higher. */
var OVERLAP_BONUS = .1;
var moments = /* @__PURE__ */ new Map();
var towing = false;
var nearbyPilots = 0;
/** The launch is in flight: from Enter Universe until it sets the ship down in play. */
var launchFlying = false;
/** 0..1 how near a contact the pilot can see coming is: cargo about to strike or be swallowed, the hull about to ram, a bolt about to break a rock. */
var approach = 0;
/** The rock the pilot, or failing that a wingman close by, is wearing down: how worn its last chip left it, and until when that holds. */
var wear = {
	own: false,
	level: 0,
	heldUntil: 0
};
/** A moment this much above the current intensity re-reads the score at once. */
var JUMP = .15;
var onJump;
/**
* The score asks to hear about a sudden rise (a break, a hit) as it happens
* rather than at its next quarter-second look, so the band answers the event
* on the next eighth note instead of up to a beat and a tick later. It is told
* how many seconds from now the event is heard.
*/
function registerIntensityJumpListener(listener) {
	onJump = listener;
}
function momentLevel(moment, now) {
	if (now <= moment.heldUntil) return moment.level;
	return Math.max(0, moment.level * (1 - (now - moment.heldUntil) / 1e3 / FALL_SECONDS));
}
/** A short-lived burst of intensity: `level` held for `holdSeconds`, then falling away. */
function noteMoment(key, level, holdSeconds, heardIn, now) {
	const previous = moments.get(key);
	const current = previous ? momentLevel(previous, now) : 0;
	const jumped = level >= readMusicIntensity(now) + JUMP;
	moments.set(key, {
		level: Math.max(level, current),
		heldUntil: Math.max(now + holdSeconds * 1e3, previous?.heldUntil ?? 0)
	});
	if (jumped) onJump?.(heardIn);
}
/** Share of a deposit's health spent at which its break starts to build, and where the build is complete. */
var WEAR_BUILD = [.3, .8];
/** Seconds a worn rock keeps the build up after its last chip, and then takes to let it go. */
var WEAR_HOLD_SECONDS = 3;
var WEAR_FALL_SECONDS = 1;
/** A wingman's rock builds a little less, and never over the pilot's own. */
var WING_WEAR = .8;
/** Cues that resolve a build: the breath is let go on their frame. */
var PAYOFFS = /* @__PURE__ */ new Set([
	"rock-break",
	"tow-smash",
	"furnace-swallow",
	"hull-damage",
	"ship-death"
]);
/**
* A cue sounds at `volumeScale` near the pilot, `heardIn` seconds from now;
* `progress` is how worn a chipped rock is.
*/
function noteCueActivity(cue, volumeScale, progress = 0, heardIn = 0, now = performance.now()) {
	if (volumeScale >= .35) {
		const own = cue === "mining-hit";
		if (own || cue === "wing-hit" && (!wear.own || now > wear.heldUntil)) wear = {
			own,
			level: own ? progress : progress * WING_WEAR,
			heldUntil: now + WEAR_HOLD_SECONDS * 1e3
		};
		else if (PAYOFFS.has(cue)) {
			wear = {
				own: false,
				level: 0,
				heldUntil: 0
			};
			approach = 0;
			onJump?.(heardIn);
		}
	}
	const energy = CUE_ENERGY[cue];
	if (!energy || volumeScale < .35) return;
	const [level, hold] = energy;
	noteMoment(cue, level * Math.min(1, .4 + volumeScale * .6), hold, heardIn, now);
}
function readMusicIntensity(now = performance.now()) {
	const levels = [];
	for (const [key, moment] of moments) {
		const level = momentLevel(moment, now);
		if (level <= 0) moments.delete(key);
		else levels.push(level);
	}
	if (towing) levels.push(.5);
	if (isRouteMusicActive() || launchFlying) levels.push(.36);
	if (isMusicThreatActive()) levels.push(1);
	levels.push(NEARBY_PILOT_LEVEL[Math.min(2, nearbyPilots)] ?? 0);
	levels.sort((a, b) => b - a);
	const [top = 0, second = 0] = levels;
	return Math.min(1, top + (second > .3 ? OVERLAP_BONUS : 0));
}
/**
* 0..1 how near the pilot is to a payoff: the rock under the laser worn close
* to breaking, a bolt in flight that will break one, cargo about to strike a
* rock or enter a furnace, the hull about to ram. The score holds its breath as it climbs (its lows and its kit fall
* away), so the hit lands in open space and the band drops back in on it.
*/
function readBuildUp(now = performance.now()) {
	const since = (now - wear.heldUntil) / 1e3 / WEAR_FALL_SECONDS;
	const held = Math.min(1, Math.max(0, 1 - since));
	const [from, full] = WEAR_BUILD;
	const worn = Math.min(1, Math.max(0, (wear.level - from) / (full - from)));
	return Math.max(approach, worn * held);
}

/**
* Every shipped audio file, owned in one place.
*
* `scripts/sounds/generate.ts` renders exactly these assets (and fails when a
* recipe is missing), the runtime loads them from these URLs, and the static
* asset inventory follows this list. Loops are stored with a periodic pad on
* both sides of the loop so any decoder delay stays inside seamless audio.
*/
/** Seconds of wrapped loop audio stored before and after every loop. */
var LOOP_PAD_SECONDS = .3;
var SCORE_BARS = 16;
/**
* The score's harmony, one chord per two bars. Chord-aware stingers ship one
* variant per entry of `SCORE_CHORD_SET` (in that order), and the runtime
* picks the variant for the chord sounding when the stinger lands, so an
* accent always sits inside the harmony under it.
*/
var SCORE_CHORD_SET = [
	"Am",
	"F",
	"C",
	"G",
	"Dm"
];
var SCORE_PROGRESSION = [
	"Am",
	"F",
	"C",
	"G",
	"Am",
	"F",
	"Dm",
	"G"
];
/** Seconds of swell before the Enter Universe stinger lands on its downbeat. */
var LAUNCH_SWELL_SECONDS = .9;
var barSeconds = (bpm) => 240 / bpm;
var SCORE_BAR_SECONDS = barSeconds(120);
var SCORE_LOOP_SECONDS = SCORE_BAR_SECONDS * SCORE_BARS;
var TITLE_LOOP_SECONDS = barSeconds(100) * 32;
var SFX_ASSETS = {
	"laser-scout": {
		kind: "oneShot",
		variants: 4
	},
	"laser-hauler": {
		kind: "oneShot",
		variants: 4
	},
	"hit-ice": {
		kind: "oneShot",
		variants: 4
	},
	"hit-metal": {
		kind: "oneShot",
		variants: 4
	},
	"hit-rubble": {
		kind: "oneShot",
		variants: 4
	},
	"hit-crystal": {
		kind: "oneShot",
		variants: 4
	},
	"impact-crack": {
		kind: "oneShot",
		variants: 6
	},
	"impact-sub": {
		kind: "oneShot",
		variants: 4
	},
	"body-ice": {
		kind: "oneShot",
		variants: 4
	},
	"body-metal": {
		kind: "oneShot",
		variants: 4
	},
	"body-rubble": {
		kind: "oneShot",
		variants: 4
	},
	"body-crystal": {
		kind: "oneShot",
		variants: 4
	},
	"debris-ice": {
		kind: "oneShot",
		variants: 4
	},
	"debris-metal": {
		kind: "oneShot",
		variants: 4
	},
	"debris-rubble": {
		kind: "oneShot",
		variants: 4
	},
	"debris-crystal": {
		kind: "oneShot",
		variants: 4
	},
	"shatter-metal": {
		kind: "oneShot",
		variants: 3
	},
	"shatter-glass": {
		kind: "oneShot",
		variants: 3
	},
	boom: {
		kind: "oneShot",
		variants: 3
	},
	"smash-roll": {
		kind: "oneShot",
		variants: 3
	},
	"hull-plate": {
		kind: "oneShot",
		variants: 4
	},
	"hull-alarm": {
		kind: "oneShot",
		variants: 1
	},
	respawn: {
		kind: "oneShot",
		variants: 1
	},
	"tow-launch": {
		kind: "oneShot",
		variants: 2
	},
	"tow-latch": {
		kind: "oneShot",
		variants: 2
	},
	"tow-release": {
		kind: "oneShot",
		variants: 1
	},
	"tow-creak": {
		kind: "oneShot",
		variants: 4
	},
	"tow-snap": {
		kind: "oneShot",
		variants: 3
	},
	"furnace-swallow": {
		kind: "oneShot",
		variants: 2
	},
	"furnace-reward": {
		kind: "oneShot",
		variants: 1
	},
	"reward-glitter": {
		kind: "oneShot",
		variants: 2
	},
	"loot-pickup": {
		kind: "oneShot",
		variants: 1
	},
	"tap-eject": {
		kind: "oneShot",
		variants: 1
	},
	"loot-break": {
		kind: "oneShot",
		variants: 4
	},
	"satellite-collect": {
		kind: "oneShot",
		variants: 1
	},
	"satellite-equip": {
		kind: "oneShot",
		variants: 1
	},
	"satellite-break": {
		kind: "oneShot",
		variants: 1
	},
	"contour-lock": {
		kind: "oneShot",
		variants: 1
	},
	"contour-release": {
		kind: "oneShot",
		variants: 1
	},
	"contour-flick": {
		kind: "oneShot",
		variants: 1
	},
	"contour-blocked": {
		kind: "oneShot",
		variants: 1
	},
	"pass-by": {
		kind: "oneShot",
		variants: 4
	},
	"bank-whoosh": {
		kind: "oneShot",
		variants: 4
	},
	"thrust-burst": {
		kind: "oneShot",
		variants: 3
	},
	boost: {
		kind: "oneShot",
		variants: 2
	},
	scan: {
		kind: "oneShot",
		variants: 1
	},
	"ui-tick": {
		kind: "oneShot",
		variants: 2
	},
	"ui-hover": {
		kind: "oneShot",
		variants: 3
	},
	"ui-confirm": {
		kind: "oneShot",
		variants: 1
	},
	"select-scout": {
		kind: "oneShot",
		variants: 1
	},
	"select-hauler": {
		kind: "oneShot",
		variants: 1
	},
	"launch-ignition": {
		kind: "oneShot",
		variants: 1
	},
	warning: {
		kind: "oneShot",
		variants: 1
	},
	"trap-warning": {
		kind: "oneShot",
		variants: 1
	},
	"engine-scout": {
		kind: "loop",
		seconds: 2
	},
	"engine-hauler": {
		kind: "loop",
		seconds: 2
	},
	"tow-strain": {
		kind: "loop",
		seconds: 2
	},
	"tow-riser": {
		kind: "loop",
		seconds: 4
	},
	"furnace-roar": {
		kind: "loop",
		seconds: 2
	},
	"flight-air": {
		kind: "loop",
		seconds: 2
	},
	"contour-hum": {
		kind: "loop",
		seconds: 2
	},
	"hangar-whoosh": {
		kind: "oneShot",
		variants: 2
	},
	"hangar-unlatch": {
		kind: "oneShot",
		variants: 3
	},
	"hangar-seat": {
		kind: "oneShot",
		variants: 2
	},
	"hangar-swap": {
		kind: "oneShot",
		variants: 1
	},
	"hangar-hum": {
		kind: "loop",
		seconds: 4
	}
};
var MUSIC_ASSETS = {
	title: {
		kind: "loop",
		seconds: TITLE_LOOP_SECONDS
	},
	"score-cruise": {
		kind: "loop",
		seconds: SCORE_LOOP_SECONDS
	},
	"score-pulse": {
		kind: "loop",
		seconds: SCORE_LOOP_SECONDS
	},
	"score-drums": {
		kind: "loop",
		seconds: SCORE_LOOP_SECONDS
	},
	"score-lead": {
		kind: "loop",
		seconds: SCORE_LOOP_SECONDS
	},
	"stinger-launch": {
		kind: "stinger",
		variants: 1
	},
	"stinger-break": {
		kind: "stinger",
		variants: SCORE_CHORD_SET.length
	},
	"stinger-delivery": {
		kind: "stinger",
		variants: SCORE_CHORD_SET.length
	},
	"stinger-smash": {
		kind: "stinger",
		variants: SCORE_CHORD_SET.length
	},
	"stinger-milestone": {
		kind: "stinger",
		variants: 1
	},
	"stinger-death": {
		kind: "stinger",
		variants: 1
	},
	"stinger-discovery": {
		kind: "stinger",
		variants: SCORE_CHORD_SET.length
	},
	"stinger-build": {
		kind: "stinger",
		variants: 1
	}
};
var ALL_ASSETS = {
	...SFX_ASSETS,
	...MUSIC_ASSETS
};
function groupOf(id) {
	return id in MUSIC_ASSETS ? "music" : "sfx";
}
function assetSpec(id) {
	return ALL_ASSETS[id];
}
function variantCount(id) {
	const spec = ALL_ASSETS[id];
	return spec.kind === "loop" ? 1 : spec.variants;
}
/** Root-relative URL of one rendered variant (1-based). */
function assetUrl(id, variant) {
	return `/audio/${groupOf(id)}/${id}-${variant}.mp3`;
}

/**
* Fetches and decodes the rendered audio files for the running context.
*
* Decoders differ in how much of an MP3's encoder delay they keep, so a
* one-shot remembers where its first audible sample really starts and plays
* from there: a laser speaks on the frame it is fired on every browser. Loops
* need no such care: they are stored with wrapped padding on both sides.
*/
/** Anything quieter than this before the onset is decoder delay, not sound. */
var ONSET_THRESHOLD = .0015;
/** Never skip more than a few MP3 frames, whatever the decoder did. */
var MAX_ONSET_SKIP_SECONDS = .08;
var owner;
var pending = /* @__PURE__ */ new Map();
var ready = /* @__PURE__ */ new Map();
function onsetSeconds(buffer) {
	const limit = Math.min(buffer.length, Math.ceil(buffer.sampleRate * MAX_ONSET_SKIP_SECONDS));
	let first = limit;
	for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
		const data = buffer.getChannelData(channel);
		for (let index = 0; index < first; index++) if (Math.abs(data[index] ?? 0) > ONSET_THRESHOLD) {
			first = index;
			break;
		}
	}
	return first >= limit ? 0 : first / buffer.sampleRate;
}
async function decode(context, url) {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
	return context.decodeAudioData(await response.arrayBuffer());
}
async function load(context, id) {
	const spec = assetSpec(id);
	try {
		const buffers = await Promise.all(Array.from({ length: variantCount(id) }, (_, index) => decode(context, assetUrl(id, index + 1))));
		if (owner !== context) return null;
		const decoded = spec.kind === "loop" ? {
			buffers,
			starts: buffers.map(() => LOOP_PAD_SECONDS),
			loop: {
				start: LOOP_PAD_SECONDS,
				end: LOOP_PAD_SECONDS + spec.seconds
			}
		} : {
			buffers,
			starts: buffers.map(onsetSeconds)
		};
		ready.set(id, decoded);
		return decoded;
	} catch (error) {
		if (owner === context) logger.error("SOUND", "Failed to load sound", error instanceof Error ? error : new Error(String(error)), { asset: id });
		return null;
	}
}
/** Start (or join) loading an asset for this context. Failures are logged once and stay failed. */
function requestAsset(context, id) {
	if (owner !== context) {
		resetSampleBank();
		owner = context;
	}
	let request = pending.get(id);
	if (!request) {
		request = load(context, id);
		pending.set(id, request);
	}
	return request;
}
/** A decoded asset, only if it already belongs to this context. Never starts a load. */
function readyAsset(context, id) {
	return owner === context ? ready.get(id) : void 0;
}
/** Forget every buffer of a retired context; late decodes are discarded. */
function resetSampleBank() {
	owner = void 0;
	pending.clear();
	ready.clear();
}

/** Keep a little of the opposite speaker even at the screen edge. */
var MAX_PAN = .8;
var getListenerPosition = () => void 0;
var getViewportSize = () => void 0;
var worldAudioSuppressed = false;
/**
* Screen-space test matching canvasManager.worldToScreen (local ship at center).
*/
function isInViewport(worldPos, listener, viewport) {
	const offset = {
		x: worldPos.x - listener.x,
		y: worldPos.y - listener.y
	};
	const screenX = viewport.width / 2 + offset.x;
	const screenY = viewport.height / 2 + offset.y;
	return screenX >= 0 && screenX <= viewport.width && screenY >= 0 && screenY <= viewport.height;
}
function volumeScaleForDistance(distance, maxDistance) {
	if (!(maxDistance > 0) || !(distance > 0)) return 1;
	if (distance >= maxDistance) return 0;
	const t = 1 - distance / maxDistance;
	return t * t * (3 - 2 * t);
}
function maxAudibleDistance(viewport) {
	if (!viewport) return AUDIO.FALLBACK_MAX_DISTANCE;
	return Math.hypot(viewport.width / 2, viewport.height / 2);
}
/**
* Decide whether to play and at what volume.
* No position (or no listener) => local / full volume.
* Sources outside the viewport are silent, except a big event (`reach` past
* 1), which carries in from off screen, muffled, as far as it reaches.
*/
function planPositionalPlayback(sourcePosition, listener, viewport, reach = 1) {
	if (sourcePosition === void 0 || listener === void 0) return {
		shouldPlay: true,
		volumeScale: 1,
		pan: 0,
		distance: 0
	};
	const inViewport = viewport ? isInViewport(sourcePosition, listener, viewport) : true;
	if (viewport && !inViewport && reach <= 1) return {
		shouldPlay: false,
		volumeScale: 0,
		pan: 0,
		distance: 1
	};
	const maxDistance = maxAudibleDistance(viewport) * reach;
	const distance = getDistance(sourcePosition, listener);
	let volumeScale = volumeScaleForDistance(distance, maxDistance);
	if (inViewport) volumeScale = Math.max(volumeScale, AUDIO.MIN_IN_VIEWPORT_VOLUME);
	const offset = {
		x: sourcePosition.x - listener.x,
		y: sourcePosition.y - listener.y
	};
	const halfWidth = viewport ? viewport.width / 2 : maxAudibleDistance(viewport);
	return {
		shouldPlay: volumeScale > 0,
		volumeScale,
		offset,
		pan: Math.max(-1, Math.min(1, offset.x / halfWidth)) * MAX_PAN,
		distance: Math.min(1, distance / maxDistance)
	};
}
function planBoundPlayback(sourcePosition, reach = 1) {
	if (worldAudioSuppressed) return {
		shouldPlay: false,
		volumeScale: 0,
		pan: 0,
		distance: 1
	};
	return planPositionalPlayback(sourcePosition, getListenerPosition(), getViewportSize(), reach);
}

/**
* Plays cues through the mix: starts each of a cue's layers on the same
* frame, each with its own take (never the same one twice in a row) and its
* own pitch, bends them by the event's size, jitters the level, places world
* sounds by the local ship with pan, distance gain and distance muffle,
* enforces per-cue and global voice budgets by fading out the oldest voice,
* guards against flams and ducks the score under big moments.
*/
/** Total simultaneous one-shot voices; past this the least important oldest yields. */
var MAX_VOICES = 32;
var STEAL_FADE_SECONDS = .03;
var dbToGain = (db) => 10 ** (db / 20);
var clamp01 = (value) => Math.min(1, Math.max(0, value));
var lerp = (range, at) => range ? range[0] + (range[1] - range[0]) * at : 0;
function layersOf(spec) {
	return spec.layers ?? [{
		asset: spec.asset,
		gainDb: 0
	}];
}
function resolveAsset(layer, options) {
	return typeof layer.asset === "function" ? layer.asset(options) : layer.asset;
}
function busFor(mixer, spec) {
	return mixer[spec.bus];
}
/** A looping layer (engine, cable strain) whose level, pitch and tone follow the game. */
var LoopVoice = class {
	context;
	onStop;
	source;
	tone;
	level;
	panner;
	stopped = false;
	constructor(context, decoded, output, onStop) {
		this.context = context;
		this.onStop = onStop;
		this.source = context.createBufferSource();
		const buffer = decoded.buffers[0];
		if (!buffer || !decoded.loop) throw new Error("Loop voice needs a decoded loop asset");
		this.source.buffer = buffer;
		this.source.loop = true;
		this.source.loopStart = decoded.loop.start;
		this.source.loopEnd = decoded.loop.end;
		this.tone = context.createBiquadFilter();
		this.tone.type = "lowpass";
		this.tone.frequency.value = 2e3;
		this.level = context.createGain();
		this.level.gain.value = 0;
		this.panner = context.createStereoPanner();
		this.source.connect(this.tone);
		this.tone.connect(this.level);
		this.level.connect(this.panner);
		this.panner.connect(output);
		this.source.start(context.currentTime, decoded.loop.start);
	}
	get alive() {
		return !this.stopped;
	}
	/** Glide toward new targets; repeated identical calls schedule nothing new. */
	set(level, rate, cutoff, glideSeconds = .08, pan = 0) {
		if (this.stopped) return;
		const now = this.context.currentTime;
		this.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), now, glideSeconds);
		this.level.gain.setTargetAtTime(Math.max(0, level), now, glideSeconds);
		this.source.playbackRate.setTargetAtTime(Math.max(.25, rate), now, glideSeconds);
		this.tone.frequency.setTargetAtTime(Math.max(60, cutoff), now, glideSeconds);
	}
	stop(fadeSeconds = .12) {
		if (this.stopped) return;
		this.stopped = true;
		const now = this.context.currentTime;
		this.level.gain.cancelScheduledValues(now);
		this.level.gain.setTargetAtTime(0, now, fadeSeconds / 3);
		this.source.stop(now + fadeSeconds);
		this.source.onended = () => {
			for (const node of [
				this.source,
				this.tone,
				this.level,
				this.panner
			]) node.disconnect();
		};
		this.onStop(this);
	}
};
function stopSources(voice, when) {
	for (const source of voice.sources) try {
		source.stop(when);
	} catch (error) {
		logger.error("SOUND", "Sound voice failed to stop", error instanceof Error ? error : new Error("Non-Error thrown by stop()", { cause: error }));
	}
}
/** Longest a cue may be held back for its frame to reach the screen, and a layer for its burst, s. */
var MAX_DELAY_SECONDS = .5;
var MAX_BURST_SECONDS = .5;
var SoundEngine = class {
	voices = [];
	loops = /* @__PURE__ */ new Set();
	lastPlay = /* @__PURE__ */ new Map();
	/** The take each asset played last, so no layer repeats its previous take. */
	lastVariant = /* @__PURE__ */ new Map();
	scoreDepthDb = 0;
	/** Session start: begin decoding every effect so the first shot is ready. */
	preload(mixer) {
		mixer.settleScore(this.scoreDepthDb);
		for (const id of Object.keys(SFX_ASSETS)) requestAsset(mixer.context, id);
	}
	play(cue, options = {}) {
		const spec = CUES[cue];
		const plan = planBoundPlayback(options.at, spec.reach);
		if (!plan.shouldPlay) return false;
		noteCueActivity(cue, plan.volumeScale, options.progress, options.delaySeconds);
		const mixer = getRunningMixer();
		if (!soundIsOn() || !mixer) return false;
		const context = mixer.context;
		const size = clamp01(options.intensity ?? 1);
		const wear = clamp01(options.progress ?? 0);
		const layers = layersOf(spec).filter((layer) => layer.minIntensity === void 0 || size >= layer.minIntensity).filter((layer) => layer.minWear === void 0 || wear >= layer.minWear).map((layer) => {
			const id = resolveAsset(layer, options);
			return {
				layer,
				id,
				asset: readyAsset(context, id)
			};
		});
		const missing = layers.filter((entry) => !entry.asset);
		if (missing.length > 0) {
			for (const entry of missing) requestAsset(context, entry.id);
			return false;
		}
		const now = context.currentTime;
		const last = this.lastPlay.get(cue);
		if (last !== void 0 && (now - last) * 1e3 < spec.minIntervalMs) return false;
		if (!this.makeRoom(cue, spec)) return false;
		this.lastPlay.set(cue, now);
		const startAt = now + Math.min(MAX_DELAY_SECONDS, Math.max(0, options.delaySeconds ?? 0));
		const intensity = options.intensity === void 0 ? 1 : .55 + .45 * size;
		const jitter = (Math.random() * 2 - 1) * spec.gainJitterDb;
		const gain = context.createGain();
		gain.gain.value = dbToGain(spec.gainDb + (options.levelDb ?? 0) + jitter) * plan.volumeScale * intensity;
		const nodes = [gain];
		let tail = gain;
		if (plan.distance > .3) {
			const muffle = context.createBiquadFilter();
			muffle.type = "lowpass";
			muffle.frequency.value = 1200 + 16e3 * (1 - plan.distance) ** 2;
			tail.connect(muffle);
			tail = muffle;
			nodes.push(muffle);
		}
		if (plan.pan !== 0) {
			const panner = context.createStereoPanner();
			panner.pan.value = plan.pan;
			tail.connect(panner);
			tail = panner;
			nodes.push(panner);
		}
		tail.connect(busFor(mixer, spec));
		const voice = {
			cue,
			priority: spec.priority,
			startedAt: now,
			sources: [],
			playing: 0,
			gain,
			nodes
		};
		const rise = (spec.rise ?? 0) * wear;
		const burst = Math.min(MAX_BURST_SECONDS, Math.max(0, options.burstSeconds ?? 0));
		for (const { layer, id, asset } of layers) {
			if (!asset) continue;
			const variant = this.pickVariant(id, asset.buffers.length);
			const buffer = asset.buffers[variant];
			if (!buffer) continue;
			const source = context.createBufferSource();
			source.buffer = buffer;
			const semitones = options.semitones ?? (Math.random() * 2 - 1) * spec.pitchJitter + rise + lerp(layer.sizePitch, size);
			source.playbackRate.value = 2 ** (semitones / 12);
			const level = layer.gainDb + lerp(layer.sizeGainDb, size) + lerp(layer.wearGainDb, wear);
			if (level === 0) source.connect(gain);
			else {
				const layerGain = context.createGain();
				layerGain.gain.value = dbToGain(level);
				source.connect(layerGain);
				layerGain.connect(gain);
				nodes.push(layerGain);
			}
			nodes.push(source);
			voice.sources.push(source);
			voice.playing++;
			source.onended = () => {
				voice.playing--;
				if (voice.playing <= 0) this.release(voice);
			};
			source.start(startAt + (layer.delayMs ?? 0) / 1e3 + (layer.onBurst === true ? burst : 0), asset.starts[variant] ?? 0);
		}
		this.voices.push(voice);
		if (spec.duck && plan.volumeScale > .4) mixer.duckBeds(spec.duck[0] * plan.volumeScale, spec.duck[1], startAt);
		if (spec.muffle) mixer.muffle(spec.muffle[0], spec.muffle[1]);
		return true;
	}
	/** Hold the score `depthDb` under its usual level while a quiet room is open; 0 lets it back up. */
	settleScore(depthDb) {
		this.scoreDepthDb = depthDb;
		getRunningMixer()?.settleScore(depthDb);
	}
	/** A looping voice on the world's bed bus (ducked under big events), or null while effects are off or loading. */
	startLoop(assetId) {
		const mixer = getRunningMixer();
		if (!soundIsOn() || !mixer) return null;
		const asset = readyAsset(mixer.context, assetId);
		if (!asset) {
			requestAsset(mixer.context, assetId);
			return null;
		}
		const loop = new LoopVoice(mixer.context, asset, mixer.beds, (stopped) => this.loops.delete(stopped));
		this.loops.add(loop);
		return loop;
	}
	/** Stop every voice at once (mute, hidden tab, interrupted context). */
	stopAll() {
		for (const voice of [...this.voices]) {
			stopSources(voice);
			this.release(voice);
		}
		for (const loop of [...this.loops]) loop.stop(.01);
		this.lastPlay.clear();
		this.lastVariant.clear();
	}
	pickVariant(id, count) {
		const previous = this.lastVariant.get(id);
		let pick = 0;
		if (count > 1) {
			pick = Math.floor(Math.random() * (count - 1));
			pick = previous !== void 0 && pick >= previous ? pick + 1 : pick;
		}
		this.lastVariant.set(id, pick);
		return pick;
	}
	/** Per-cue budget first, then the global cap; false when nothing may yield. */
	makeRoom(cue, spec) {
		const same = this.voices.filter((voice) => voice.cue === cue);
		const [oldest] = same;
		if (same.length >= spec.voices && oldest !== void 0) this.steal(oldest);
		if (this.voices.length < MAX_VOICES) return true;
		let victim;
		for (const voice of this.voices) if (voice.priority <= spec.priority && (!victim || voice.priority < victim.priority)) victim = voice;
		if (!victim) return false;
		this.steal(victim);
		return true;
	}
	steal(voice) {
		const now = voice.gain.context.currentTime;
		voice.gain.gain.cancelScheduledValues(now);
		voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
		voice.gain.gain.linearRampToValueAtTime(0, now + STEAL_FADE_SECONDS);
		stopSources(voice, now + STEAL_FADE_SECONDS);
		this.forget(voice);
	}
	forget(voice) {
		const index = this.voices.indexOf(voice);
		if (index >= 0) this.voices.splice(index, 1);
	}
	release(voice) {
		this.forget(voice);
		for (const node of voice.nodes) node.disconnect();
	}
};
var soundEngine = new SoundEngine();
registerSfxSession({
	start: (mixer) => soundEngine.preload(mixer),
	stop: () => soundEngine.stopAll(),
	reset: () => {
		soundEngine.stopAll();
		resetSampleBank();
	}
});
/** The one way gameplay makes a sound. Returns whether a voice actually started. */
function playCue(cue, options) {
	try {
		return soundEngine.play(cue, options);
	} catch (error) {
		logger.error("SOUND", "Unexpected sound playback failure", error instanceof Error ? error : new Error(String(error)), { cue });
		return false;
	}
}

var PATTERNS = {
	asteroidIgnition: 20,
	preview: 24,
	shot: 12,
	hit: 32,
	boom: [
		40,
		40,
		80
	],
	ability: 28,
	pickup: 16
};
var MIN_GAP_MS = {
	asteroidIgnition: 80,
	preview: 0,
	shot: 40,
	hit: 50,
	boom: 180,
	ability: 80,
	pickup: 40
};
var lastPlayedAt = /* @__PURE__ */ new Map();
var failureReported = false;
/** Desktop Chrome exposes `vibrate` without a motor; require a touch device too. */
function hapticsApiAvailable() {
	return typeof navigator !== "undefined" && typeof navigator.vibrate === "function" && typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}
function hapticsPreferenceOn() {
	return getStoredItem(LOCAL_STORAGE_KEYS.hapticsOn) === "true";
}
function hapticsIsEnabled() {
	return hapticsApiAvailable() && hapticsPreferenceOn();
}
function vibrateNow(pattern) {
	if (!hapticsApiAvailable()) return;
	try {
		navigator.vibrate(pattern);
		failureReported = false;
	} catch (error) {
		if (!failureReported) {
			failureReported = true;
			logger.error("HAPTICS", "Vibration failed; continuing without this cue", boundedDiagnosticError(error, "Unknown browser failure"));
		}
	}
}
function playHaptic(kind) {
	if (!hapticsIsEnabled()) return;
	const now = performance.now();
	if (now - (lastPlayedAt.get(kind) ?? Number.NEGATIVE_INFINITY) < MIN_GAP_MS[kind]) return;
	lastPlayedAt.set(kind, now);
	vibrateNow(PATTERNS[kind]);
}
/** Crew and world FX share sound helpers; only the local ship should buzz. */
function playLocalHaptic(isLocal, kind) {
	if (isLocal) playHaptic(kind);
}

/** Snapshots kept per body: 270 ms at 30 Hz, enough to straddle the interpolation delay. */
var CAPACITY = 8;
function emptySampledPose() {
	return {
		x: 0,
		y: 0,
		vx: 0,
		vy: 0,
		angle: 0,
		spin: 0
	};
}
function wrapAngle(angle) {
	return Math.atan2(Math.sin(angle), Math.cos(angle));
}
/**
* The last few authoritative poses of one body, stamped with their server
* ticks, and the pose between them at any tick. Between two samples the path
* is a cubic Hermite through both positions with both velocities, so a curve
* stays a curve; past the newest it coasts on the last velocity for at most
* `coastTicks`, then holds.
*/
var MotionSamples = class {
	coastTicks;
	constructor(coastTicks) {
		this.coastTicks = coastTicks;
	}
	ticks = new Float64Array(CAPACITY);
	xs = new Float64Array(CAPACITY);
	ys = new Float64Array(CAPACITY);
	vxs = new Float64Array(CAPACITY);
	vys = new Float64Array(CAPACITY);
	angles = new Float64Array(CAPACITY);
	spins = new Float64Array(CAPACITY);
	/** Oldest first: index `i` lives at `(start + i) % CAPACITY`. */
	start = 0;
	count = 0;
	get size() {
		return this.count;
	}
	/** The tick of the newest sample, or undefined when empty. */
	newestTick() {
		return this.count === 0 ? void 0 : this.ticks[this.slot(this.count - 1)];
	}
	clear() {
		this.start = 0;
		this.count = 0;
	}
	/**
	* Add the pose a snapshot stamped `tick` reported. A tick no newer than the
	* newest replaces nothing and is ignored: snapshots only move forward.
	*/
	push(tick, pose) {
		const newest = this.newestTick();
		if (newest !== void 0 && tick <= newest) return false;
		if (this.count === CAPACITY) {
			this.start = (this.start + 1) % CAPACITY;
			this.count -= 1;
		}
		const slot = this.slot(this.count);
		this.ticks[slot] = tick;
		this.xs[slot] = pose.x;
		this.ys[slot] = pose.y;
		this.vxs[slot] = pose.vx;
		this.vys[slot] = pose.vy;
		this.angles[slot] = pose.angle;
		this.spins[slot] = pose.spin;
		this.count += 1;
		return true;
	}
	/** Write the newest sample into `out`. False when empty. */
	newest(out) {
		if (this.count === 0) return false;
		this.copy(this.slot(this.count - 1), out);
		return true;
	}
	/** Write the pose at fractional `tick` into `out`. False when empty. */
	evaluate(tick, out) {
		if (this.count === 0) return false;
		const first = this.slot(0);
		if (tick <= (this.ticks[first] ?? 0)) {
			this.copy(first, out);
			return true;
		}
		const last = this.slot(this.count - 1);
		const lastTick = this.ticks[last] ?? 0;
		if (tick >= lastTick) {
			this.copy(last, out);
			const ahead = Math.min(this.coastTicks, tick - lastTick);
			out.x += out.vx * ahead;
			out.y += out.vy * ahead;
			out.angle = wrapAngle(out.angle + out.spin * ahead);
			return true;
		}
		for (let index = this.count - 2; index >= 0; index--) {
			const a = this.slot(index);
			const fromTick = this.ticks[a] ?? 0;
			if (fromTick > tick) continue;
			const b = this.slot(index + 1);
			const span = (this.ticks[b] ?? 0) - fromTick;
			const u = (tick - fromTick) / span;
			const u2 = u * u;
			const u3 = u2 * u;
			const h00 = 2 * u3 - 3 * u2 + 1;
			const h10 = u3 - 2 * u2 + u;
			const h01 = -2 * u3 + 3 * u2;
			const h11 = u3 - u2;
			const x0 = this.xs[a] ?? 0;
			const y0 = this.ys[a] ?? 0;
			const x1 = this.xs[b] ?? 0;
			const y1 = this.ys[b] ?? 0;
			const vx0 = this.vxs[a] ?? 0;
			const vy0 = this.vys[a] ?? 0;
			const vx1 = this.vxs[b] ?? 0;
			const vy1 = this.vys[b] ?? 0;
			out.x = h00 * x0 + h10 * span * vx0 + h01 * x1 + h11 * span * vx1;
			out.y = h00 * y0 + h10 * span * vy0 + h01 * y1 + h11 * span * vy1;
			out.vx = vx0 + (vx1 - vx0) * u;
			out.vy = vy0 + (vy1 - vy0) * u;
			const angle0 = this.angles[a] ?? 0;
			out.angle = wrapAngle(angle0 + wrapAngle((this.angles[b] ?? 0) - angle0) * u);
			out.spin = (this.spins[a] ?? 0) + ((this.spins[b] ?? 0) - (this.spins[a] ?? 0)) * u;
			return true;
		}
		this.copy(first, out);
		return true;
	}
	slot(index) {
		return (this.start + index) % CAPACITY;
	}
	copy(slot, out) {
		out.x = this.xs[slot] ?? 0;
		out.y = this.ys[slot] ?? 0;
		out.vx = this.vxs[slot] ?? 0;
		out.vy = this.vys[slot] ?? 0;
		out.angle = this.angles[slot] ?? 0;
		out.spin = this.spins[slot] ?? 0;
	}
};

/**
* A discontinuity larger than this is a teleport (a respawn, a furnace ride's
* end) and is shown at once instead of eased.
*/
var BLEND_LIMIT_PX = 240;
/** Per-frame decay of a blend-back offset: about 130 ms to fade, never overshooting. */
var BLEND_RETENTION = Math.exp(-1 / 8);
var BLEND_DONE_PX = .01;
/**
* Where another pilot's ship is drawn. Each snapshot adds a tick-stamped
* sample; the ship is drawn at the clock's interpolation tick, about 100 ms
* behind the newest snapshot, between two real samples. When snapshots stall
* it coasts on its last velocity for at most 200 ms and then holds; when they
* resume, the jump between the coasted pose and the true one becomes an offset
* that fades in about 130 ms, so the ship never snaps. A new motion epoch (a
* respawn, a ride) or a pose further than `BLEND_LIMIT_PX` from where the
* last one was heading starts the timeline over at the new pose.
*/
var RemoteShipTimeline = class {
	samples = new MotionSamples(12);
	before = emptySampledPose();
	after = emptySampledPose();
	incoming = emptySampledPose();
	epoch;
	offsetX = 0;
	offsetY = 0;
	offsetAngle = 0;
	reset() {
		this.samples.clear();
		this.epoch = void 0;
		this.offsetX = 0;
		this.offsetY = 0;
		this.offsetAngle = 0;
	}
	/**
	* Add the pose a snapshot stamped `tick` reported. `renderTick` is where
	* the ship is being drawn, so the discontinuity the new sample causes there
	* can be eased away. True when this is the timeline's first pose, which the
	* caller shows at once.
	*/
	receive(tick, pose, epoch, renderTick) {
		if (epoch !== this.epoch || this.discontinuous(tick, pose)) {
			this.reset();
			this.epoch = epoch;
		}
		const incoming = this.incoming;
		incoming.x = pose.position.x;
		incoming.y = pose.position.y;
		incoming.vx = pose.velocity.x;
		incoming.vy = pose.velocity.y;
		incoming.angle = pose.angle;
		incoming.spin = 0;
		const drawnAt = renderTick ?? tick;
		const hadPose = this.samples.evaluate(drawnAt, this.before);
		if (!this.samples.push(tick, incoming) || !hadPose) return !hadPose;
		this.samples.evaluate(drawnAt, this.after);
		this.offsetX += this.before.x - this.after.x;
		this.offsetY += this.before.y - this.after.y;
		this.offsetAngle += Math.atan2(Math.sin(this.before.angle - this.after.angle), Math.cos(this.before.angle - this.after.angle));
		if (Math.hypot(this.offsetX, this.offsetY) > BLEND_LIMIT_PX) {
			this.offsetX = 0;
			this.offsetY = 0;
			this.offsetAngle = 0;
		}
		return false;
	}
	/** Whether `pose` at `tick` is further than a blend from where the newest sample was heading. */
	discontinuous(tick, pose) {
		const newest = this.samples.newestTick();
		if (newest === void 0 || !this.samples.newest(this.before)) return false;
		const ahead = Math.max(0, tick - newest);
		return Math.hypot(pose.position.x - (this.before.x + this.before.vx * ahead), pose.position.y - (this.before.y + this.before.vy * ahead)) > BLEND_LIMIT_PX;
	}
	/** Draw `hull` at `renderTick`, easing any blend-back offset. False when there is nothing to draw. */
	advance(hull, renderTick) {
		const pose = this.after;
		const tick = renderTick ?? this.samples.newestTick();
		if (tick === void 0 || !this.samples.evaluate(tick, pose)) return false;
		hull.position.x = pose.x + this.offsetX;
		hull.position.y = pose.y + this.offsetY;
		hull.velocity.x = pose.vx;
		hull.velocity.y = pose.vy;
		hull.angle = pose.angle + this.offsetAngle;
		this.offsetX *= BLEND_RETENTION;
		this.offsetY *= BLEND_RETENTION;
		this.offsetAngle *= BLEND_RETENTION;
		if (Math.abs(this.offsetX) + Math.abs(this.offsetY) < BLEND_DONE_PX) {
			this.offsetX = 0;
			this.offsetY = 0;
		}
		return true;
	}
};

var CONTOUR_BRIDGE = {
	maximum: 64,
	comboWindowMs: 2e3,
	hopLimit: 3,
	lifetimeFrames: GAME.FPS * 8,
	maximumLifetimeFrames: GAME.FPS * 20,
	catchRadius: 28,
	draftFrames: GAME.FPS * 2,
	draftMultiplier: 1.5,
	transitFrames: 12
};
function contourDraftMultiplier(frames) {
	return (frames ?? 0) > 0 ? CONTOUR_BRIDGE.draftMultiplier : 1;
}

/** Limits for the server-owned session and pose handoff protocol. */
var PLAYER_MOTION = {
	maxSessions: 128,
	reconnectGraceMs: 2e3,
	/** Poses of an earlier epoch are still on their way this long after a new one opens. */
	closedEpochMs: 2e3,
	/**
	* After the live socket is gone, restore the last ship only inside this
	* window. Longer gaps start a new flight with the saved score.
	*/
	returnToShipMs: 3e4,
	/** Lead credit covers 150ms transport jitter once, not once per packet. */
	poseLeadFrames: 9,
	poseTolerance: 2,
	/** External blast speed decays back to the normal flight cap each frame. */
	knockbackRetention: .96
};

/**
* Shared pickup rules and persisted ship mass and health. Hull draw size and collision
* radius stay at the kit base; mass does not scale the silhouette.
* Existing ship mass is bounded; collecting pickups does not change it.
*/
var GROWTH = {
	BASE_MASS: 1,
	SOFT_MAX_MASS: 8,
	/** Small nibble from a destroyed roid — uses the same collection path. */
	SHARD_MASS: .25,
	SHARD_SCORE: 5,
	LOOT_RADIUS: 12,
	/** Outline canister from a Resource Tap extract. ~2.3× normal loot. */
	TAP_LOOT_RADIUS: 28,
	/** Four canisters keep the full extract at 0.4 mass and 8 points. */
	TAP_LOOT_MASS: .1,
	TAP_LOOT_SCORE: 2,
	/** Let the ejection read before magnetism or pickup can consume it. */
	TAP_LOOT_EJECT_FRAMES: 18,
	TAP_LOOT_MAGNET_RANGE: 160,
	TAP_LOOT_MAGNET_ACCEL: .12 * GAME.MOTION_SCALE,
	/** Pull loot toward living ships from beyond hull overlap without inflating the hull. */
	LOOT_MAGNET_RANGE: 80,
	LOOT_DRAG: .92,
	LOOT_MAGNET_ACCEL: .08 * GAME.MOTION_SCALE,
	MAX_LOOT: 192,
	LOOT_TTL_FRAMES: 1200,
	/** Scout-base HP multiplier at SOFT_MAX_MASS. */
	MAX_HEALTH_SCALE: 2.2
};

var playView = false;
function isPlayViewOn() {
	return playView;
}

var STEMS = [
	"score-cruise",
	"score-pulse",
	"score-drums",
	"score-lead"
];
/** Intensity at which each stem starts to enter and is fully in. */
var STEM_GATES = {
	"score-cruise": [-1, 0],
	"score-pulse": [.14, .3],
	"score-drums": [.42, .55],
	"score-lead": [.62, .8]
};
/**
* The stems are written as one mix, so they all play at the same drive; each
* extra stem in takes a little off every other (`CROWD_TRIM`), so the full
* band lands about 3 dB over a cruise. Sections open and close with the
* action, and a payoff still stands over them because the score holds its
* breath first (`readBuildUp`).
*/
var SCORE_DRIVE = .56;
var CROWD_TRIM = .08;
/** How much of each stem a complete build takes away, on top of its lows: the kit and the lead go, the groove thins. */
var BUILD_CUT = {
	"score-cruise": .3,
	"score-pulse": .5,
	"score-drums": .9,
	"score-lead": .9
};
/**
* The title theme plays at about -14 LUFS, level with busy play and a little
* over a quiet cruise, and leaves headroom for Enter Universe's launch hit to be
* the loudest moment of the session's start.
*/
var TITLE_LEVEL = .55;
var BEAT_SECONDS = SCORE_BAR_SECONDS / 4;
var GRID_SECONDS = {
	none: 0,
	eighth: BEAT_SECONDS / 2,
	beat: BEAT_SECONDS,
	bar: SCORE_BAR_SECONDS
};
/**
* Score accents. Discovery, build-complete and the reserved slots wait for
* the exploring, outpost and world-event pieces: they are rendered, graded and
* quantized, ready for their owning events to call `playStinger`.
*/
var STINGERS = {
	launch: {
		asset: "stinger-launch",
		level: .8,
		grid: "none",
		duck: [0, 0],
		perChord: false,
		minGapSeconds: 2
	},
	break: {
		asset: "stinger-break",
		level: .25,
		grid: "none",
		duck: [4, .5],
		perChord: true,
		minGapSeconds: .9
	},
	/** A towed rock's smash: its own brass-and-toms family, a size above a break's. */
	smash: {
		asset: "stinger-smash",
		drop: true,
		level: .3,
		grid: "none",
		duck: [6, .9],
		perChord: true,
		minGapSeconds: .9
	},
	delivery: {
		asset: "stinger-delivery",
		drop: true,
		level: .7,
		grid: "none",
		duck: [8, 1.6],
		perChord: true,
		minGapSeconds: 1.5
	},
	milestone: {
		asset: "stinger-milestone",
		drop: true,
		level: 1.35,
		grid: "beat",
		duck: [10, 3],
		perChord: false,
		minGapSeconds: 3
	},
	death: {
		asset: "stinger-death",
		level: .7,
		delaySeconds: .7,
		grid: "none",
		duck: [12, 2.5],
		perChord: false,
		minGapSeconds: 2
	},
	discovery: {
		asset: "stinger-discovery",
		drop: true,
		level: 1.1,
		grid: "bar",
		duck: [6, 2.2],
		perChord: true,
		minGapSeconds: 3
	},
	"build-complete": {
		asset: "stinger-build",
		drop: true,
		level: 1.35,
		grid: "beat",
		duck: [9, 2.6],
		perChord: false,
		minGapSeconds: 3
	}
};
/** Everything flight needs, fetched while the title plays so Enter Universe never waits. */
var FLIGHT_MUSIC = [...STEMS, ...Object.values(STINGERS).map((spec) => spec.asset)];
var TITLE_FADE_SECONDS = 1.2;
/** A stem swells in over about a beat from its grid line rather than stepping in. */
var STEM_RISE_CONSTANT = .18;
var STEM_FALL_CONSTANT = .7;
var INTENSITY_TICK_MS = 250;
/** A rise in intensity at least this big between two looks is a surge. */
var SURGE = .25;
/** Never schedule onto a grid line closer than this: the audio thread needs the notice. */
var SCHEDULE_LEAD_SECONDS = .03;
/** Only world events heard at this volume or more earn a musical answer. */
var STINGER_VOLUME = .5;
/** Share of its level each stem keeps while a drop's accent speaks: the band all but stops. */
var DROP_FLOOR = .08;
/** The band comes back on the first downbeat at least this long after the accent lands, s. */
var DROP_MIN_SECONDS = .8;
/** How far over its full-intensity level the band slams back in (about +3 dB), settling over a bar or two. */
var DROP_LIFT = 1.4;
/** How long the slam holds before the intensity model takes the stems back, in bars. */
var DROP_HOLD_BARS = 2;
var title = null;
var stems = null;
/** Context time at which the score's loop position zero sounds. */
var scoreOrigin = 0;
var stemTargets = {
	"score-cruise": 1,
	"score-pulse": 0,
	"score-drums": 0,
	"score-lead": 0
};
var intensity = 0;
var tick;
var lastStinger = /* @__PURE__ */ new Map();
/** Context time the last launch stinger's downbeat lands: the score comes in on it, never before. */
var launchDownbeat = 0;
/**
* Enter Universe has launched and the join is not settled: the score is already scheduled on the
* launch's downbeat, so it lands on the ignition however long the server takes to answer.
*/
var launching = false;
/** Context time until which a drop owns the stems' faders; the intensity model waits. */
var dropUntil = 0;
/** Context time until which the band stays out under a delivery, waiting for its payout to land. */
var heldUntil = 0;
/** Assets this module is already waiting on, for the context that requested them. */
var awaiting = null;
/**
* Re-run `sync` once every listed asset has decoded. A wait is registered only
* once per asset and context, and a failed decode (already logged) never
* retries, so a slow or broken file cannot spin the main thread in a
* microtask loop.
*/
function whenDecoded(ids) {
	const mixer = getRunningMixer();
	if (!mixer) return;
	const { context } = mixer;
	if (awaiting?.context !== context) awaiting = {
		context,
		ids: /* @__PURE__ */ new Set()
	};
	const waits = awaiting;
	const missing = ids.filter((id) => !waits.ids.has(id));
	if (missing.length === 0) return;
	for (const id of missing) waits.ids.add(id);
	Promise.all(ids.map((id) => requestAsset(context, id))).then((decoded) => {
		for (const id of missing) waits.ids.delete(id);
		if (awaiting === waits && decoded.every((asset) => asset !== null)) sync();
	});
}
function startLoop(mixer, asset, output, when, level, fade) {
	const { context } = mixer;
	const buffer = asset.buffers[0];
	if (!buffer || !asset.loop) throw new Error("Music loop is missing its decoded loop window");
	const source = context.createBufferSource();
	source.buffer = buffer;
	source.loop = true;
	source.loopStart = asset.loop.start;
	source.loopEnd = asset.loop.end;
	const gain = context.createGain();
	gain.gain.setValueAtTime(0, when);
	gain.gain.setTargetAtTime(level, when, fade / 3);
	source.connect(gain);
	gain.connect(output);
	source.start(when, asset.loop.start);
	return {
		source,
		gain
	};
}
function fadeOutLoop(loop, mixer, seconds) {
	const now = mixer.context.currentTime;
	loop.gain.gain.cancelScheduledValues(now);
	loop.gain.gain.setValueAtTime(loop.gain.gain.value, now);
	loop.gain.gain.setTargetAtTime(0, now, seconds / 4);
	loop.source.stop(now + seconds);
	loop.source.onended = () => {
		loop.source.disconnect();
		loop.gain.disconnect();
	};
}
function stopLoopNow(loop) {
	loop.source.onended = null;
	try {
		loop.source.stop();
	} catch (error) {
		logger.error("SOUND", "Music loop failed to stop", error instanceof Error ? error : new Error(String(error)));
	}
	loop.source.disconnect();
	loop.gain.disconnect();
}
function stopTick() {
	dropUntil = 0;
	heldUntil = 0;
	getRunningMixer()?.holdBreath(0);
	if (tick !== void 0) {
		clearInterval(tick);
		tick = void 0;
	}
}
function stopImmediate() {
	stopTick();
	if (title) {
		stopLoopNow(title);
		title = null;
	}
	for (const loop of stems?.values() ?? []) stopLoopNow(loop);
	stems = null;
}
function fadeOutScore(mixer) {
	for (const loop of stems?.values() ?? []) fadeOutLoop(loop, mixer, TITLE_FADE_SECONDS);
	stems = null;
	stopTick();
}
function desired() {
	if (!musicIsOn() || document.hidden) return null;
	return isPlayViewOn() || launching ? "score" : "title";
}
var smoothstep = (x) => x * x * (3 - 2 * x);
function stemLevels(level, build = 0) {
	const eased = {};
	for (const id of STEMS) {
		const [from, to] = STEM_GATES[id];
		const x = smoothstep(Math.min(1, Math.max(0, (level - from) / (to - from))));
		eased[id] = x < .08 ? 0 : x;
	}
	const drive = SCORE_DRIVE / (1 + CROWD_TRIM * STEMS.reduce((sum, id) => sum + (id === "score-cruise" ? 0 : eased[id]), 0));
	const out = {};
	for (const id of STEMS) {
		const thinned = 1 - BUILD_CUT[id] * build;
		out[id] = Math.round(eased[id] * drive * thinned * 100) / 100;
	}
	return out;
}
/** The next line of `grid` at least the scheduling lead, or `delay` seconds, from now, on the score's clock. */
function nextGridTime(mixer, grid, delay = 0) {
	const now = mixer.context.currentTime + Math.max(SCHEDULE_LEAD_SECONDS, delay);
	const unit = GRID_SECONDS[grid];
	if (!stems || unit === 0) return now;
	return scoreOrigin + Math.ceil((now - scoreOrigin) / unit - 1e-6) * unit;
}
/** Index into `SCORE_CHORD_SET` of the chord the score plays at context time `at`. */
function chordVariantAt(at) {
	if (!stems) return 0;
	const position = ((at - scoreOrigin) % SCORE_LOOP_SECONDS + SCORE_LOOP_SECONDS) % SCORE_LOOP_SECONDS;
	const chord = SCORE_PROGRESSION[Math.floor(position / (SCORE_BAR_SECONDS * 2) + 1e-6) % SCORE_PROGRESSION.length] ?? "Am";
	return Math.max(0, SCORE_CHORD_SET.indexOf(chord));
}
/**
* Follow the intensity and the build-up. `hitIn` is set when a cue just
* resolved or lifted them: the seconds until that cue is heard.
*/
function applyIntensity(hitIn) {
	const mixer = getRunningMixer();
	if (!mixer || !stems) return;
	const previous = intensity;
	intensity = readMusicIntensity();
	const now = mixer.context.currentTime;
	const build = readBuildUp();
	mixer.holdBreath(build, hitIn);
	if (now < dropUntil) return;
	const next = stemLevels(intensity, build);
	const entry = nextGridTime(mixer, intensity - previous >= SURGE ? "eighth" : "beat", hitIn);
	for (const id of STEMS) {
		const loop = stems.get(id);
		const target = next[id];
		if (loop === void 0 || Math.abs(target - stemTargets[id]) < .01) continue;
		const rising = target > stemTargets[id];
		const param = loop.gain.gain;
		param.cancelScheduledValues(now);
		param.setValueAtTime(param.value, now);
		param.setTargetAtTime(target, rising ? entry : now, rising ? STEM_RISE_CONSTANT : STEM_FALL_CONSTANT);
		stemTargets[id] = target;
	}
}
function startScore(mixer) {
	const assets = STEMS.map((id) => readyAsset(mixer.context, id));
	for (const id of FLIGHT_MUSIC) requestAsset(mixer.context, id);
	if (assets.some((asset) => asset === void 0)) {
		whenDecoded(STEMS);
		return;
	}
	const when = Math.max(mixer.context.currentTime + .05, launchDownbeat);
	scoreOrigin = when;
	intensity = readMusicIntensity();
	stemTargets = stemLevels(intensity);
	stems = new Map(STEMS.map((id, index) => [id, startLoop(mixer, assets[index], mixer.layers, when, stemTargets[id], .9)]));
	tick = setInterval(() => applyIntensity(), INTENSITY_TICK_MS);
}
function startTitle(mixer) {
	const asset = readyAsset(mixer.context, "title");
	if (!asset) {
		whenDecoded(["title"]);
		return;
	}
	title = startLoop(mixer, asset, mixer.music, mixer.context.currentTime + .02, TITLE_LEVEL, .25);
	for (const id of FLIGHT_MUSIC) requestAsset(mixer.context, id);
}
function sync() {
	const want = desired();
	const mixer = getRunningMixer();
	if (want === null) {
		if (mixer) {
			if (title) {
				fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
				title = null;
			}
			fadeOutScore(mixer);
		} else stopImmediate();
		return;
	}
	if (!mixer) {
		activateAudio();
		return;
	}
	if (want === "score") {
		if (title) {
			fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
			title = null;
		}
		if (!stems) startScore(mixer);
		else applyIntensity();
		return;
	}
	fadeOutScore(mixer);
	if (!title) startTitle(mixer);
}
/**
* Every stem falls nearly silent from context time `hit`, or stays out if a
* delivery already holds it there, and on the first downbeat at or after
* `back` the whole band (drums and lead included) slams in about 3 dB hot, to
* settle to the intensity model's level over the next bars. Returns that downbeat.
*/
function dropBand(mixer, playing, hit, back) {
	const now = mixer.context.currentTime;
	const bars = Math.ceil((back - scoreOrigin) / SCORE_BAR_SECONDS - 1e-6);
	const downbeat = scoreOrigin + bars * SCORE_BAR_SECONDS;
	const full = stemLevels(1);
	for (const [id, loop] of playing) {
		const param = loop.gain.gain;
		const lifted = full[id] * DROP_LIFT;
		param.cancelScheduledValues(now);
		param.setValueAtTime(param.value, now);
		if (now >= heldUntil) param.setTargetAtTime(param.value * DROP_FLOOR, Math.max(now, hit), .03);
		param.setTargetAtTime(lifted, downbeat - .01, .006);
		stemTargets[id] = lifted;
	}
	dropUntil = downbeat + DROP_HOLD_BARS * SCORE_BAR_SECONDS;
	return downbeat;
}
/**
* A big outcome punctuates the score instead of only thickening it: the band
* stops on the accent's hit, so the stinger speaks alone, and comes back on the
* first downbeat at least `DROP_MIN_SECONDS` later.
*/
function dropAndReturn(mixer, accent) {
	if (stems) {
		dropBand(mixer, stems, accent, accent + DROP_MIN_SECONDS);
		heldUntil = 0;
	}
}
/** Near enough to the pilot for the score to answer it. */
function heardUpClose(at) {
	const plan = planBoundPlayback(at);
	return plan.shouldPlay && plan.volumeScale >= STINGER_VOLUME;
}
/**
* Play a score accent, on the music grid when the score is running. `at` places
* a world event: a break only earns its stinger near the pilot. Returns whether
* it was scheduled.
*/
function playStinger(kind, options = {}) {
	const mixer = getRunningMixer();
	const want = desired();
	if (!mixer || want === null || want === "title" && kind !== "launch") return false;
	if (kind === "launch" && want !== "title") return false;
	const spec = STINGERS[kind];
	if (options.at !== void 0 && !heardUpClose(options.at)) return false;
	const now = mixer.context.currentTime;
	const last = lastStinger.get(kind);
	if (last !== void 0 && now - last < spec.minGapSeconds) return false;
	const asset = readyAsset(mixer.context, spec.asset);
	if (!asset) {
		requestAsset(mixer.context, spec.asset);
		return false;
	}
	const when = nextGridTime(mixer, spec.grid) + (spec.delaySeconds ?? 0) + (options.delaySeconds ?? 0);
	const variant = spec.perChord ? chordVariantAt(when) : 0;
	const buffer = asset.buffers[variant];
	if (!buffer) return false;
	lastStinger.set(kind, now);
	const source = mixer.context.createBufferSource();
	source.buffer = buffer;
	const level = mixer.context.createGain();
	level.gain.value = spec.level;
	source.connect(level);
	level.connect(mixer.accents);
	source.onended = () => {
		source.disconnect();
		level.disconnect();
	};
	source.start(when, asset.starts[variant] ?? 0);
	if (spec.drop === true) dropAndReturn(mixer, when);
	else if (spec.duck[0] > 0) mixer.duckLayers(spec.duck[0], spec.duck[1], when);
	if (kind === "launch") launchDownbeat = when + LAUNCH_SWELL_SECONDS - (asset.starts[variant] ?? 0);
	if (kind === "launch" && title) {
		fadeOutLoop(title, mixer, LAUNCH_SWELL_SECONDS + .3);
		title = null;
	}
	if (kind === "launch") {
		launching = true;
		sync();
	}
	return true;
}
registerMusicAvailability(true);
registerMusicSession({
	start: () => sync(),
	stop: stopImmediate,
	reset: stopImmediate
});
registerIntensityJumpListener(applyIntensity);

/** A ship broke apart; the local pilot also hears the score fall away. */
function playShipDestroyed(at, local) {
	playCue("ship-death", local ? {} : { at });
	if (local) playStinger("death");
}

var captureCandidates = createContourQuery();
/** Capture only a visible nearby line, never an arbitrary implicit level in empty space. */
function findContourCapture(position, angle, captureRadius = CONTOUR_LOCK.captureRadius) {
	const viewport = canvasManager.getViewportSize();
	const scale = Math.max(canvasManager.getPlayfieldScale(), Number.EPSILON);
	const levels = getTerrainContours(position, Math.hypot(viewport.width / 2, viewport.height / 2) / scale + 32 / scale);
	let nearest = captureRadius ** 2;
	let height;
	const view = {
		...position,
		width: captureRadius * 2,
		height: captureRadius * 2,
		scale: 1,
		pad: 0
	};
	for (let ordinal = 0; ordinal < levels.length; ordinal++) {
		const level = levels[ordinal];
		if (!level) continue;
		for (const segment of captureCandidates(levels, ordinal, view)) {
			const dx = segment.bx - segment.ax;
			const dy = segment.by - segment.ay;
			const length = dx * dx + dy * dy;
			const t = length > 0 ? Math.max(0, Math.min(1, ((position.x - segment.ax) * dx + (position.y - segment.ay) * dy) / length)) : 0;
			const distance = (position.x - segment.ax - t * dx) ** 2 + (position.y - segment.ay - t * dy) ** 2;
			if (distance <= nearest) {
				nearest = distance;
				height = level.height;
			}
		}
	}
	if (height === void 0) return null;
	const gradient = sampleGradient(getTerrainField(), position.x, position.y);
	const direction = -gradient.y * Math.cos(angle) - gradient.x * Math.sin(angle) >= 0 ? 1 : -1;
	const state = {
		height,
		direction
	};
	return contourLockDistance(position, state) <= captureRadius ? state : null;
}
/** Reverse with a backward tangent flick; otherwise catch the first adjacent contour in reach. */
function findContourHop(position, previous, flick) {
	const magnitude = Math.hypot(flick.x, flick.y);
	if (!Number.isFinite(magnitude) || magnitude === 0) return null;
	const rx = flick.x / magnitude;
	const ry = flick.y / magnitude;
	const gradient = sampleGradient(getTerrainField(), position.x, position.y);
	const gradientLength = Math.hypot(gradient.x, gradient.y);
	if ((-gradient.y * rx + gradient.x * ry) / gradientLength * previous.direction < -Math.SQRT1_2) {
		const reverse = {
			...previous,
			direction: previous.direction === 1 ? -1 : 1
		};
		return canHopContour(position, previous, reverse) ? reverse : null;
	}
	const levels = getTerrainContours(position, CONTOUR_LOCK.hopRadius);
	const view = {
		...position,
		width: CONTOUR_LOCK.hopRadius * 2,
		height: CONTOUR_LOCK.hopRadius * 2,
		scale: 1,
		pad: 0
	};
	let nearest = CONTOUR_LOCK.hopRadius;
	let target = null;
	for (let ordinal = 0; ordinal < levels.length; ordinal++) {
		const level = levels[ordinal];
		if (!level) continue;
		if (level.height === previous.height) continue;
		const candidate = {
			height: level.height,
			direction: previous.direction
		};
		if (!canHopContour(position, previous, candidate)) continue;
		for (const segment of captureCandidates(levels, ordinal, view)) {
			const sx = segment.bx - segment.ax;
			const sy = segment.by - segment.ay;
			const cross = rx * sy - ry * sx;
			if (Math.abs(cross) < 1e-9) continue;
			const dx = segment.ax - position.x;
			const dy = segment.ay - position.y;
			const distance = (dx * sy - dy * sx) / cross;
			const fraction = (dx * ry - dy * rx) / cross;
			if (distance > 0 && distance <= nearest && fraction >= 0 && fraction <= 1) {
				const landing = sampleGradient(getTerrainField(), position.x + rx * distance, position.y + ry * distance);
				const projection = (-landing.y * rx + landing.x * ry) / Math.hypot(landing.x, landing.y);
				candidate.direction = Math.abs(projection) <= .15 ? previous.direction : projection > 0 ? 1 : -1;
				nearest = distance;
				target = { ...candidate };
			}
		}
	}
	return target;
}

/** Fixed, non-amplifying laser surfaces shared by prediction and authority. */
function findLaserSurfaceImpact(start, end) {
	const court = findCourtImpact(start, end);
	const wall = findWorldBoundaryImpact(start, end);
	return court && (!wall || court.distance <= wall.distance) ? court : wall;
}

var Laser = class {
	position;
	velocity;
	distTraveled;
	explodeTime;
	hasExploded;
	serverId;
	bounceCount = 0;
	energy = 1;
	prevPosition;
	constructor(position, velocity, distTraveled, explodeTime, hasExploded = false) {
		this.position = position;
		this.velocity = velocity;
		this.distTraveled = distTraveled;
		this.explodeTime = explodeTime;
		this.hasExploded = hasExploded;
		this.prevPosition = {
			x: position.x,
			y: position.y
		};
	}
	move() {
		if (this.explodeTime > 0) this.explodeTime--;
		else {
			this.prevPosition = {
				x: this.position.x,
				y: this.position.y
			};
			this.position = {
				x: this.position.x + this.velocity.x,
				y: this.position.y + this.velocity.y
			};
			const speed = getVelocityMagnitude(this.velocity);
			let remaining = speed;
			for (let work = 0; work <= ASTEROID_INTERACTIONS.maxBounces; work++) {
				const impact = findLaserSurfaceImpact(this.prevPosition, this.position);
				if (!impact) break;
				if (this.bounceCount >= ASTEROID_INTERACTIONS.maxBounces) {
					this.hasExploded = true;
					this.position = impact.point;
					break;
				}
				this.velocity = reflectVector(this.velocity, impact.normal);
				remaining = Math.max(0, remaining - impact.distance);
				this.prevPosition = {
					x: impact.point.x - impact.normal.x * 1e-5,
					y: impact.point.y - impact.normal.y * 1e-5
				};
				this.position = {
					x: this.prevPosition.x + this.velocity.x / speed * remaining,
					y: this.prevPosition.y + this.velocity.y / speed * remaining
				};
				this.bounceCount++;
			}
			this.distTraveled += getVelocityMagnitude(this.velocity);
		}
	}
	isExpired() {
		return this.distTraveled >= LASER.MAX_TRAVEL_DISTANCE;
	}
	shouldBeRemoved() {
		return this.isExpired() || this.hasExploded && this.explodeTime <= 0;
	}
};

/** Server-keyed bolts plus bounded local predictions awaiting their shot receipt. */
var AuthoritativeProjectileField = class AuthoritativeProjectileField {
	static instance;
	rows = [];
	pending = /* @__PURE__ */ new Map();
	static getInstance() {
		if (!AuthoritativeProjectileField.instance) AuthoritativeProjectileField.instance = new AuthoritativeProjectileField();
		return AuthoritativeProjectileField.instance;
	}
	sync(projectiles) {
		this.rows = projectiles.map((row) => ({
			...row,
			position: { ...row.position },
			prevPosition: { ...row.prevPosition },
			velocity: { ...row.velocity }
		}));
	}
	trackShot(ship, laser) {
		this.expirePendingShots();
		const requestId = crypto.randomUUID();
		this.pending.set(requestId, {
			ship,
			laser,
			expiresAt: performance.now() + LASER.PREDICTION_TIMEOUT_MS
		});
		return requestId;
	}
	acknowledgeShot(ack) {
		this.expirePendingShots();
		const pending = this.pending.get(ack.requestId);
		if (!pending) return;
		this.pending.delete(ack.requestId);
		if (ack.projectileId === null) this.removePrediction(pending);
		else pending.laser.serverId = ack.projectileId;
	}
	removePrediction({ ship, laser }) {
		const index = ship.lasers.indexOf(laser);
		if (index !== -1) ship.lasers.splice(index, 1);
	}
	expirePendingShots() {
		if (this.pending.size === 0) return;
		const now = performance.now();
		for (const [id, pending] of this.pending) if (now >= pending.expiresAt || !pending.ship.lasers.includes(pending.laser)) {
			this.removePrediction(pending);
			this.pending.delete(id);
		}
	}
	reconcileShip(ship, ownerId) {
		this.expirePendingShots();
		const previous = new Map(ship.lasers.filter((laser) => laser.serverId != null && laser.serverId !== "").map((laser) => [laser.serverId, laser]));
		ship.lasers = this.rows.filter((row) => row.ownerId === ownerId).map((row) => {
			const laser = previous.get(row.id) ?? new Laser({ ...row.position }, { ...row.velocity }, 0, 0);
			laser.serverId = row.id;
			laser.position = { ...row.position };
			laser.prevPosition = { ...row.prevPosition };
			laser.velocity = { ...row.velocity };
			laser.bounceCount = row.bounces;
			laser.energy = row.energy;
			laser.distTraveled = 0;
			laser.hasExploded = false;
			laser.explodeTime = 0;
			return laser;
		});
		for (const pending of this.pending.values()) if (pending.ship === ship) ship.lasers.push(pending.laser);
	}
	clear() {
		for (const pending of this.pending.values()) this.removePrediction(pending);
		this.pending.clear();
		this.rows = [];
	}
};

function createLaser(ship) {
	const angle = ship.angle;
	const laserStartPosition = calculateLaserStartPosition(ship.position, angle, ship.r);
	const shipVelocity = ship.velocity;
	return new Laser(laserStartPosition, addVectors({
		x: Math.cos(angle) * LASER.SPEED / GAME.FPS,
		y: -Math.sin(angle) * LASER.SPEED / GAME.FPS
	}, shipVelocity), 0, 0, false);
}

/** A ride this short is over before the Lock pad, redrawn ten times a second, has shown it. */
var RIDE_START_FRAMES = 6;
var Ship = class {
	id = crypto.randomUUID();
	position = {
		x: 0,
		y: 0
	};
	velocity = {
		x: 0,
		y: 0
	};
	/** Granted only by an authoritative motion rebase after an external impulse. */
	knockbackVelocityLimit = 0;
	r = hullRadiusForKit(DEFAULT_SHIP_KIT_ID);
	mass = GROWTH.BASE_MASS;
	angle = .5 * Math.PI;
	weaponChargeStartedAt = null;
	weaponChargeFrames = 0;
	navigationAssistFrames = 0;
	contourDraftFrames = 0;
	contourHopCount = 0;
	contourHopAt = -1e400;
	beginWeaponCharge() {
		if (this.weaponChargeStartedAt !== null || this.health <= 0 || this.exploding || this.furnaceTransit) return;
		if (this.combatNetwork?.sendCharge("start") === true) this.weaponChargeStartedAt = performance.now();
	}
	finishWeaponCharge(release) {
		const wasCharging = this.weaponChargeStartedAt !== null;
		this.weaponChargeStartedAt = null;
		this.weaponChargeFrames = 0;
		if (!wasCharging) return;
		this.combatNetwork?.sendCharge(release && this.health > 0 && !this.exploding ? "release" : "cancel");
	}
	/** Presentation clock only; authoritative flight remains active during assembly. */
	hullAssemblyStartedAt = Number.NEGATIVE_INFINITY;
	beginHullAssembly() {
		this.hullAssemblyStartedAt = performance.now();
	}
	blinkCount = 0;
	spawnProtectionTimer = 0;
	canShoot = true;
	/** The server moves this hull: a ride, or a lost connection. Its row places it. */
	serverOwnsMotion = false;
	playerMotion;
	exploding = false;
	lasers = [];
	explodeTime = 0;
	angularVelocity = 0;
	thrusting = false;
	contourLockState = null;
	get contourLock() {
		return this.contourLockState;
	}
	set contourLock(state) {
		const wasLocked = this.contourLockState !== null;
		this.contourLockState = state;
		if (this.isLocalPlayer && wasLocked !== (state !== null)) playCue(state ? "contour-lock" : "contour-release");
	}
	/** Local input revision prevents lagging snapshots from undoing a new toggle. */
	contourLockInputVersion = 0;
	get contourLocked() {
		return this.contourLock !== null;
	}
	health = SHIP.MAX_HEALTH;
	maxHealth = SHIP.MAX_HEALTH;
	impactFlashFrames = 0;
	blinkOn;
	lastShotTime = 0;
	shotCooldown = 250;
	color = PALETTE.LOCAL;
	frictionCoefficient = GAME.FRICTION;
	/** In-flight menus hold the ship without pausing combat or lifecycle timers. */
	movementLocked = false;
	/** Automatic cargo stop, released by steering; grants no damage immunity. */
	cargoHover = false;
	cargo = 0;
	downedUntil = null;
	rescue = null;
	isLocalPlayer = false;
	kitId = DEFAULT_SHIP_KIT_ID;
	/** Mounted modules, from this pilot's snapshot row (`shared/loadout.ts`). */
	loadout = STOCK_LOADOUT;
	abilityCooldownFrames = 0;
	abilityRechargeFrames = 0;
	abilityActiveFrames = 0;
	utilityFlight = null;
	harpoonTargetId = null;
	/**
	* The tools as the presses sent since the server's last answer leave them, which the next press
	* is played on; null once every press is answered (`ToolReconciliation`) or the tool is changed.
	*/
	unansweredTools = null;
	harpoonLatchPos;
	/** The tow cable on this hull's authoritative row, or a local offline latch. */
	towCable = null;
	/**
	* The local tow cable's pull on the hull, spent on the next `update`: flown
	* when the hull flies itself, dropped when it does not
	* (`RockMotion.takeHullPull`, `shared/physics/towSpring.ts`).
	*/
	towPull = {
		x: 0,
		y: 0
	};
	/** When this hull's cable last took hold (`performance.now()`): the line flashes taut. */
	cablePulseAt = Number.NEGATIVE_INFINITY;
	furnaceTransit = null;
	furnaceClockOffsetMs = 0;
	equipment = [];
	haulerUtility;
	scoutUtility;
	tapExtractFrames;
	tapExtractCompleted;
	combatNetwork;
	constructor(options) {
		this.combatNetwork = options?.combatNetwork;
		if (options?.isLocalPlayer === true) {
			applyShipSpawnProtection(this);
			logger.debug("SPAWN_PROTECTION", "Initial spawn protection set for local player", {
				shipId: this.id,
				blinkCount: this.blinkCount,
				spawnProtectionTimer: this.spawnProtectionTimer,
				position: this.position
			});
		}
		this.blinkOn = this.blinkCount % 2 === 0;
		if (options?.position) this.position = options.position;
		if (options?.isLocalPlayer !== void 0) this.isLocalPlayer = options.isLocalPlayer;
		if (options?.frictionCoefficient !== void 0) this.frictionCoefficient = options.frictionCoefficient;
		applyShipKitToShip(this, options?.kitId ?? "scout");
		if (options?.color != null && options?.color !== "") this.color = options.color;
	}
	setBlinkOn() {
		this.blinkOn = this.blinkCount % 2 === 0;
	}
	explode() {
		this.finishWeaponCharge(false);
		this.utilityFlight = null;
		if (this.exploding) return;
		this.explodeTime = SHIP.EXPLODE_DURATION_FRAMES;
		this.exploding = true;
		this.thrusting = false;
		this.releaseContourLock();
		this.angularVelocity = 0;
		playShipDestroyed(this.position, this.isLocalPlayer);
		playLocalHaptic(this.isLocalPlayer, "boom");
	}
	canShootAgain() {
		this.updateShootCooldown();
		if (this.canShoot && this.lasers.length < SHIP.MAX_LASERS) return true;
		this.canShoot = false;
		return false;
	}
	updateShootCooldown() {
		if (!this.canShoot && Date.now() - this.lastShotTime >= this.shotCooldown) this.canShoot = true;
	}
	shoot() {
		if (this.furnaceTransit || this.weaponChargeStartedAt !== null) return;
		if (this.canShootAgain()) this.fireLaser();
	}
	fireLaser() {
		if (this.furnaceTransit) return;
		const laser = this.generateLaser();
		this.lasers.push(laser);
		playCue("shot", {
			at: laser.position,
			kit: this.kitId
		});
		playLocalHaptic(this.isLocalPlayer, "shot");
		this.canShoot = false;
		this.lastShotTime = Date.now();
		this.sendShootEvent(laser);
	}
	releaseContourLock() {
		if (this.contourLock === null) return;
		this.contourLock = null;
		this.contourLockInputVersion++;
		const speed = SHIP.MAX_VELOCITY;
		if (this.knockbackVelocityLimit <= speed) {
			const target = terrainCruiseVelocity(this.position, this.angle, speed);
			this.capVelocity(Math.hypot(target.x, target.y));
		}
	}
	/**
	* What keeps this ship off a contour: it is destroyed, something else moves or holds it (a pipe
	* ride, a rescue, an unloading stop, a knock), no contour is in reach, or a rock would end the
	* ride as it starts. Null when Contour Lock would catch one and hold it. Play holding the ship
	* still is no reason: a parked pilot's Contour Lock lets the ship go first
	* (`togglePlayerContourLock`).
	*/
	contourLockObstacle() {
		if (this.exploding || this.health <= 0) return "destroyed";
		if (this.furnaceTransit || this.serverOwnsMotion || this.rescue || this.cargoHover || this.knockbackVelocityLimit > SHIP.MAX_VELOCITY) return "not-free";
		const capture = findContourCapture(this.position, this.angle, navigationCaptureRadius(this.navigationAssistFrames));
		if (capture === null) return "out-of-reach";
		return this.rockEndsRide(capture) ? "rock" : null;
	}
	/**
	* Whether a rock would end a ride on `rail` within its first `RIDE_START_FRAMES`: the ride is
	* flown ahead with the same rail step and the same rock contact it will really meet.
	*/
	rockEndsRide(rail) {
		const pose = {
			position: this.position,
			velocity: this.velocity
		};
		for (let frame = 1; frame <= RIDE_START_FRAMES; frame++) {
			const step = this.railStep(rail, pose);
			if (!step) return false;
			pose.velocity = step;
			pose.position = addPositionAndVelocity(pose.position, step);
			if (this.combatNetwork?.rockEndsRideAt(this, pose, frame) === true) return true;
		}
		return false;
	}
	toggleContourLock() {
		if (this.contourLocked) {
			this.releaseContourLock();
			return false;
		}
		if (this.movementLocked || this.contourLockObstacle() !== null) return false;
		const capture = findContourCapture(this.position, this.angle, navigationCaptureRadius(this.navigationAssistFrames));
		return capture ? this.acquireContour(capture) : false;
	}
	hopContour(flick, preserveDirection = false) {
		if (!this.contourLock || this.movementLocked) return false;
		const obstacle = this.contourLockObstacle();
		if (obstacle !== null && obstacle !== "rock") return false;
		const now = performance.now();
		const capture = findContourHop(this.position, this.contourLock, flick);
		if (capture && preserveDirection) capture.direction = this.contourLock.direction;
		if (capture?.height !== this.contourLock.height && this.contourHopCount >= CONTOUR_BRIDGE.hopLimit && now - this.contourHopAt < CONTOUR_BRIDGE.comboWindowMs) return false;
		const cruise = SHIP.MAX_VELOCITY;
		const acceleration = loadoutThrust(this) / GAME.FPS;
		if (!capture || !canReachContour(this.position, capture, cruise, Math.hypot(this.velocity.x, this.velocity.y), acceleration)) return false;
		const changedRail = capture.height !== this.contourLock.height;
		const accepted = this.acquireContour(capture);
		if (accepted && changedRail) {
			this.contourHopCount = now - this.contourHopAt < CONTOUR_BRIDGE.comboWindowMs ? this.contourHopCount + 1 : 1;
			this.contourHopAt = now;
		}
		return accepted;
	}
	acquireContour(capture) {
		const target = contourLockVelocity(this.position, capture, SHIP.MAX_VELOCITY);
		if (!target) return false;
		const targetSpeed = Math.hypot(target.x, target.y);
		const speed = Math.min(Math.hypot(this.velocity.x, this.velocity.y), targetSpeed);
		this.velocity = {
			x: target.x * speed / targetSpeed,
			y: target.y * speed / targetSpeed
		};
		this.angle = Math.atan2(-target.y, target.x);
		this.contourLock = capture;
		this.contourLockInputVersion++;
		this.angularVelocity = 0;
		return this.contourLocked;
	}
	/**
	* Plays a press with the rule the server will apply, on copies of this ship and the rocks around
	* it as the presses the server has yet to answer leave them: a press that recalls a line, lets
	* cargo go or finds no rock in reach starts no recharge here either.
	*/
	playPress(host, pilotId) {
		const boosts = new Map(this.unansweredTools?.boosts);
		const asteroids = syncHarpoonFieldFromPlay().map((body) => {
			const boost = boosts.get(body.id) ?? body.boost;
			return boost === void 0 ? { ...body } : {
				...body,
				boost
			};
		});
		const before = asteroids.map((body) => body.boost);
		host.id = pilotId;
		activateAbilityOnHost(host, {
			asteroids,
			furnaces: worldFurnaces
		});
		for (const [index, { id, boost }] of asteroids.entries()) if (boost && boost !== before[index]) boosts.set(id, boost);
		return {
			harpoonTargetId: host.harpoonTargetId,
			utilityFlight: host.utilityFlight ?? null,
			boosts
		};
	}
	/**
	* Sends a press, and shows at once the recharge it starts and the cargo it lets go. What it takes
	* hold of is the server's to say.
	*/
	sendPress(network, host) {
		const held = host.harpoonTargetId;
		const tools = this.playPress(host, network.pilotId);
		const letsGo = held !== null && tools.harpoonTargetId === null;
		if (!network.sendAbility(letsGo)) return false;
		this.unansweredTools = tools;
		if (letsGo) clearHaulerLatch(this);
		this.abilityCooldownFrames = host.abilityCooldownFrames;
		this.abilityRechargeFrames = host.abilityRechargeFrames;
		this.abilityActiveFrames = host.abilityActiveFrames;
		return true;
	}
	/** Returns request submission when connected, or activation in offline play. */
	activateAbility(world) {
		const building = this.kitId === "scout" && withinDarkFurnaceReach(this.position, (id) => worldFurnaces.isLit(id));
		const network = this.isLocalPlayer && this.combatNetwork?.isConnected === true ? this.combatNetwork : null;
		const host = network ? {
			...this,
			...this.unansweredTools
		} : this;
		if (this.furnaceTransit || this.exploding || this.health <= 0 || !building && !canActivateAbility(host)) return false;
		if (network) return building ? network.sendAbility(false) : this.sendPress(network, host);
		return (world ? activateAbilityOnHost(this, world) : predictAbilityOnHost(this, syncHarpoonFieldFromPlay())).activated;
	}
	moveLasers() {
		for (let i = this.lasers.length - 1; i >= 0; i--) {
			const laser = this.lasers[i];
			if (laser === void 0) continue;
			laser.move();
			if (laser.shouldBeRemoved()) this.lasers.splice(i, 1);
		}
	}
	generateLaser() {
		return createLaser(this);
	}
	sendShootEvent(laser) {
		const network = this.combatNetwork;
		if (network?.isConnected === true) network.sendShoot(laser);
	}
	takeDamage(amount) {
		this.releaseContourLock();
		if (this.exploding || this.movementLocked) return;
		this.health = calculateHealthAfterDamage(this.health, amount, this.maxHealth);
		if (this.health <= 0) {
			this.health = 0;
			this.explode();
		}
	}
	updateExplosion() {
		if (this.exploding && this.explodeTime > 0) this.explodeTime--;
	}
	updateInvincibility() {
		if (this.blinkCount > 0) {
			this.spawnProtectionTimer--;
			if (this.spawnProtectionTimer <= 0) {
				this.blinkCount--;
				this.spawnProtectionTimer = SHIP.INVINCIBILITY_BLINK_DURATION_FRAMES;
				this.setBlinkOn();
			}
		}
	}
	/**
	* 60 Hz explode / blink / regen. Shared by local and remote ships.
	* Movement is not applied here so remotes can tick death FX without predicting pose.
	*/
	updateLifecycle(lifecycleFrames = 1) {
		const steps = Math.max(0, Math.floor(lifecycleFrames));
		if (this.exploding) {
			this.utilityFlight = null;
			for (let i = 0; i < steps; i++) this.updateExplosion();
			return;
		}
		if (this.health <= 0) {
			this.utilityFlight = null;
			return;
		}
		for (let i = 0; i < steps; i++) {
			this.updateInvincibility();
			tickShipImpactFlash(this);
			tickAbilityHost(this);
			if (this.combatNetwork?.isConnected !== true) tickTowLine(this, getHarpoonField());
		}
	}
	/** Advance one 60 Hz simulation step, including movement and combat timers. */
	update() {
		const pullX = this.towPull.x;
		const pullY = this.towPull.y;
		this.towPull.x = 0;
		this.towPull.y = 0;
		if (this.downedUntil != null && this.downedUntil !== 0 && !Number.isNaN(this.downedUntil) || this.rescue) {
			this.velocity = {
				x: 0,
				y: 0
			};
			this.thrusting = false;
			this.releaseContourLock();
			return;
		}
		if (this.furnaceTransit) {
			this.releaseContourLock();
			const pose = furnaceTravelPose(this.furnaceTransit, Date.now() + this.furnaceClockOffsetMs);
			this.position = { ...pose.position };
			this.angle = pose.angle;
			this.velocity = {
				x: 0,
				y: 0
			};
			this.angularVelocity = 0;
			this.thrusting = false;
			this.updateShootCooldown();
			this.moveLasers();
			return;
		}
		if (this.isLocalPlayer) AuthoritativeProjectileField.getInstance().expirePendingShots();
		if (this.furnaceTransit || this.exploding || this.health <= 0 || this.movementLocked) this.releaseContourLock();
		this.updateLifecycle();
		if (this.exploding || this.health <= 0) return;
		if (!this.serverOwnsMotion) this.updateMovement(pullX, pullY);
		this.updateShootCooldown();
		this.moveLasers();
	}
	updateMovement(pullX, pullY) {
		if (this.cargoHover && !this.movementLocked) {
			this.releaseContourLock();
			this.velocity = {
				x: 0,
				y: 0
			};
			this.thrusting = false;
			return;
		}
		if (this.movementLocked) {
			this.velocity = {
				x: 0,
				y: 0
			};
			this.angularVelocity = 0;
			this.thrusting = false;
			this.knockbackVelocityLimit = 0;
			return;
		}
		this.navigationAssistFrames = Math.max(0, this.navigationAssistFrames - 1);
		this.contourDraftFrames = Math.max(0, this.contourDraftFrames - 1);
		this.angle += this.angularVelocity;
		const speed = SHIP.MAX_VELOCITY;
		if (this.knockbackVelocityLimit > speed) this.releaseContourLock();
		if (this.contourLock) {
			const target = this.railVelocity(this.contourLock, pullX, pullY);
			if (target) {
				this.velocity = target;
				if (target.x !== 0 || target.y !== 0) this.angle = Math.atan2(-target.y, target.x);
				this.position = addPositionAndVelocity(this.position, this.velocity);
				return;
			}
			this.releaseContourLock();
		}
		const velocityLimit = Math.max(terrainSpeedLimit(this.position, speed), this.knockbackVelocityLimit);
		if (this.thrusting && this.knockbackVelocityLimit <= speed) advanceCruiseVelocity(this, speed);
		else this.velocity = applyThrustOrFriction(this.velocity, this.angle, this.thrusting ? loadoutThrust(this) / GAME.FPS : 0, this.frictionCoefficient, velocityLimit);
		if (!this.thrusting && this.knockbackVelocityLimit <= speed) {
			const current = Math.hypot(this.velocity.x, this.velocity.y);
			const next = Math.max(0, current - loadoutThrust(this) / GAME.FPS);
			this.velocity = current > 0 ? {
				x: this.velocity.x * next / current,
				y: this.velocity.y * next / current
			} : {
				x: 0,
				y: 0
			};
		}
		this.velocity.x += pullX;
		this.velocity.y += pullY;
		this.capVelocity(velocityLimit);
		this.knockbackVelocityLimit *= PLAYER_MOTION.knockbackRetention;
		this.position = addPositionAndVelocity(this.position, this.velocity);
	}
	/**
	* This tick's flight along `rail`. A rail keeps the hull on its contour, so
	* a cable only slows it along the rail. The rail's guidance turns a slow hull
	* in more sharply than a fast one, so once the cable has decided how fast
	* the hull goes, the rail decides where, as the server checks it.
	*/
	railVelocity(rail, pullX, pullY) {
		const target = this.railStep(rail, this);
		if (!target) return null;
		const along = Math.hypot(target.x, target.y);
		const held = along > 0 ? (pullX * target.x + pullY * target.y) / along : 0;
		return held < 0 ? contourRailVelocity(this.position, rail, Math.max(0, along + held)) : target;
	}
	/** One tick along `rail` from `pose`, at the speed this ship's engine brings it to. */
	railStep(rail, pose) {
		return acceleratedContourVelocity(pose.position, rail, SHIP.MAX_VELOCITY * contourDraftMultiplier(this.contourDraftFrames), Math.hypot(pose.velocity.x, pose.velocity.y), loadoutThrust(this) / GAME.FPS);
	}
	capVelocity(maximum) {
		const currentSpeed = Math.hypot(this.velocity.x, this.velocity.y);
		if (currentSpeed > maximum) {
			const scale = maximum / currentSpeed;
			this.velocity.x *= scale;
			this.velocity.y *= scale;
		}
	}
};

function copyVec2(dest, src) {
	dest.x = src.x;
	dest.y = src.y;
}
var Player = class {
	botRole;
	id;
	name;
	type;
	ship;
	score = 0;
	/** Stored spider silk, shown in the HUD; it has no crafting use yet. */
	silk = 0;
	get cargo() {
		return this.ship.cargo;
	}
	set cargo(value) {
		this.ship.cargo = value;
	}
	bankedCargo = 0;
	purchases = [];
	get color() {
		return this.ship.color;
	}
	set color(value) {
		this.ship.color = value;
	}
	adoptServerPosition = false;
	observedAuthoritativePose = false;
	remoteTimeline = new RemoteShipTimeline();
	/** Ship position when death forced server-authoritative movement (respawn latch). */
	respawnLatchOrigin = null;
	soundedTowOutbound = false;
	soundedHarpoonTarget = null;
	serverSpawnProtectionTimer = 0;
	networkState;
	constructor(params) {
		this.id = params.id;
		this.name = params.name;
		this.type = params.type;
		this.ship = new Ship({
			...params.combatNetwork !== void 0 ? { combatNetwork: params.combatNetwork } : {},
			color: getPlayerColor(this.type),
			isLocalPlayer: this.type === "local",
			frictionCoefficient: .01,
			...params.kitId !== void 0 ? { kitId: params.kitId } : {}
		});
		this.networkState = {
			position: this.ship.position,
			velocity: this.ship.velocity,
			angle: this.ship.angle,
			thrusting: this.ship.thrusting,
			overlayHold: false
		};
	}
	updateFromServer(data, timing) {
		const remoteWasBlocked = this.remoteMotionBlocked();
		const wasDowned = this.ship.downedUntil !== null;
		if (data.downedUntil !== void 0) this.ship.downedUntil = data.downedUntil;
		if (data.rescue !== void 0) this.ship.rescue = data.rescue;
		if (wasDowned || this.ship.downedUntil != null && this.ship.downedUntil !== 0 && !Number.isNaN(this.ship.downedUntil)) this.ship.exploding = false;
		const wasInTransit = this.ship.furnaceTransit !== null;
		if (data.furnaceTransit !== void 0) {
			if (data.furnaceTransit) this.ship.releaseContourLock();
			this.ship.furnaceTransit = data.furnaceTransit;
		}
		if (data.kitId && data.kitId !== this.ship.kitId && this.type !== "local") applyShipKitToShip(this.ship, data.kitId);
		if (data.equipment !== void 0) {
			this.ship.equipment = [...data.equipment];
			if (!canEquipUtility(this.ship, this.ship.haulerUtility)) this.ship.haulerUtility = DEFAULT_HAULER_UTILITY;
			if (!canEquipUtility(this.ship, this.ship.scoutUtility)) this.ship.scoutUtility = DEFAULT_SCOUT_UTILITY;
		}
		if (!this.observedAuthoritativePose && data.position && data.health !== void 0) {
			this.observedAuthoritativePose = true;
			if (data.health > 0 && (data.spawnProtectionTimer ?? 0) > 0) this.ship.beginHullAssembly();
		}
		if (data.spawnProtectionTimer !== void 0) this.serverSpawnProtectionTimer = data.spawnProtectionTimer;
		const isLocal = this.type === "local";
		if (isLocal) {
			if (this.ship.health <= 0 || this.ship.exploding || isServerRespawnActive(data.respawnTimer)) {
				if (!this.adoptServerPosition) this.respawnLatchOrigin = data.position ? { ...data.position } : { ...this.ship.position };
				this.adoptServerPosition = true;
			}
		}
		const acceptServerTransform = !isLocal || this.adoptServerPosition || wasInTransit || this.ship.furnaceTransit !== null;
		if (data.position && acceptServerTransform && isLocal) copyVec2(this.ship.position, data.position);
		if (data.velocity && acceptServerTransform) copyVec2(this.ship.velocity, data.velocity);
		if (data.angle !== void 0 && acceptServerTransform && isLocal) this.ship.angle = data.angle;
		if (data.mass !== void 0) this.ship.mass = data.mass;
		applySharedShipExplodingFlag(this.ship, data.exploding);
		if (data.score !== void 0) this.score = data.score;
		if (data.weaponChargeFrames !== void 0) this.ship.weaponChargeFrames = data.weaponChargeFrames;
		if (data.navigationAssistFrames !== void 0) this.ship.navigationAssistFrames = data.navigationAssistFrames;
		if (data.contourDraftFrames !== void 0) this.ship.contourDraftFrames = data.contourDraftFrames;
		if (data.bankedCargo !== void 0) this.bankedCargo = data.bankedCargo;
		if (data.cargo !== void 0) this.cargo = data.cargo;
		if (data.silk !== void 0) this.silk = data.silk;
		if (data.purchases !== void 0) this.purchases = [...data.purchases];
		if (data.thrusting !== void 0 && this.type !== "local") this.ship.thrusting = data.thrusting;
		if (this.type !== "local") this.ship.contourLock = data.contourLock ? { ...data.contourLock } : null;
		if (data.color !== void 0) this.color = this.type === "local" && !purchasedHullColor(data.color) ? getPlayerColor("local") : data.color;
		if (data.health !== void 0) {
			const wasDead = this.ship.health <= 0;
			const wasExploding = this.ship.exploding;
			const oldHealth = this.ship.health;
			const serverHealth = data.health;
			if (!isLocal || wasDowned || !wasDead && !wasExploding || serverHealth <= 0 || serverHealth >= (data.maxHealth ?? this.ship.maxHealth) && data.exploding !== true && !isServerRespawnActive(data.respawnTimer)) this.ship.health = serverHealth;
			const newHealth = this.ship.health;
			if (oldHealth !== newHealth) logger.debug("HEALTH_UPDATE", "Health changed", {
				playerId: this.id,
				oldHealth,
				newHealth,
				wasDead,
				wasExploding,
				exploding: this.ship.exploding,
				type: this.type
			});
			if (this.ship.health <= 0 && oldHealth > 0 && (this.ship.downedUntil == null || this.ship.downedUntil === 0 || Number.isNaN(this.ship.downedUntil))) {
				logger.debug("HEALTH_UPDATE", "Health reached 0, triggering explosion", {
					playerId: this.id,
					oldHealth,
					newHealth: this.ship.health,
					type: this.type
				});
				this.ship.explode();
			}
			applySharedShipRespawnCue(this.ship, wasDead || wasExploding, data.spawnProtectionTimer);
			if ((wasDead || wasExploding) && this.ship.health > 0 && (data.health === void 0 || data.health > 0)) {
				this.ship.beginHullAssembly();
				playCue("respawn", { at: !isLocal && data.position ? data.position : this.ship.position });
				playLocalHaptic(this.type === "local", "pickup");
			}
		}
		if (data.maxHealth !== void 0) this.ship.maxHealth = data.maxHealth;
		if (this.type !== "local") {
			if (data.abilityCooldownFrames !== void 0) this.ship.abilityCooldownFrames = data.abilityCooldownFrames;
			if (data.abilityRechargeFrames !== void 0) this.ship.abilityRechargeFrames = data.abilityRechargeFrames;
			if (data.abilityActiveFrames !== void 0) this.ship.abilityActiveFrames = data.abilityActiveFrames;
			applySharedToolLine(this.ship, data);
		}
		if (data.haulerUtility !== void 0 && this.type !== "local") this.ship.haulerUtility = data.haulerUtility;
		if (data.scoutUtility !== void 0 && this.type !== "local") this.ship.scoutUtility = data.scoutUtility;
		if (isLocal && this.adoptServerPosition && this.ship.health > 0 && !this.ship.exploding && !isServerRespawnActive(data.respawnTimer) && data.position) {
			const origin = this.respawnLatchOrigin;
			const movedFromDeath = origin ? Math.hypot(data.position.x - origin.x, data.position.y - origin.y) > 75 : true;
			const adoptedRespawn = (data.spawnProtectionTimer ?? 0) > 0;
			if (movedFromDeath || adoptedRespawn) {
				this.adoptServerPosition = false;
				this.respawnLatchOrigin = null;
			}
		}
		const outgoingTow = this.ship.utilityFlight?.kind === "tow" && this.ship.utilityFlight.phase === "outbound";
		const target = this.ship.harpoonTargetId;
		if (outgoingTow && !this.soundedTowOutbound) playCue("tow-launch", { at: this.ship.position });
		if (target != null && target !== "" && target !== this.soundedHarpoonTarget) {
			playCue("tow-latch", { at: this.ship.harpoonLatchPos ?? this.ship.position });
			recordAsteroidLatch(target);
		} else if (this.soundedHarpoonTarget != null && this.soundedHarpoonTarget !== "" && (target == null || target === "") || this.soundedTowOutbound && !outgoingTow && (target == null || target === "")) playCue("tow-release", { at: this.ship.position });
		this.soundedTowOutbound = outgoingTow;
		this.soundedHarpoonTarget = target;
		if (!isLocal) {
			const blocked = this.remoteMotionBlocked() || isServerRespawnActive(data.respawnTimer);
			if (blocked || remoteWasBlocked) this.resetMotionPresentation();
			if (data.position && blocked) {
				copyVec2(this.ship.position, data.position);
				if (data.angle !== void 0) this.ship.angle = data.angle;
			} else if (data.position) {
				if (!timing) throw new Error(`Remote pose for ${this.id} arrived without its snapshot tick`);
				if (this.remoteTimeline.receive(timing.tick, {
					position: data.position,
					velocity: data.velocity ?? this.ship.velocity,
					angle: data.angle ?? this.ship.angle
				}, this.ship.playerMotion?.epoch, timing.renderTick)) {
					copyVec2(this.ship.position, data.position);
					this.ship.angle = data.angle ?? this.ship.angle;
				}
			} else if (data.angle !== void 0) this.ship.angle = data.angle;
		}
	}
	remoteMotionBlocked() {
		return this.ship.health <= 0 || this.ship.exploding || this.ship.furnaceTransit !== null || this.ship.rescue !== null || this.ship.downedUntil !== null && this.ship.downedUntil !== 0;
	}
	/** Draw a remote hull at `renderTick` on its snapshot timeline. */
	advanceRemoteMotion(renderTick) {
		if (this.type !== "remote") return;
		if (this.remoteMotionBlocked()) {
			this.resetMotionPresentation();
			return;
		}
		this.remoteTimeline.advance(this.ship, renderTick);
	}
	resetMotionPresentation() {
		this.remoteTimeline.reset();
	}
	/**
	* Drop leftover death/invuln/latch flags before a new server session.
	* Health/pose come from the next snapshot so a reconnect is not a corpse.
	*/
	resetCombatLifecycle() {
		this.resetMotionPresentation();
		this.adoptServerPosition = false;
		this.respawnLatchOrigin = null;
		this.serverSpawnProtectionTimer = 0;
		this.ship.exploding = false;
		this.ship.explodeTime = 0;
		this.ship.blinkCount = 0;
		this.ship.spawnProtectionTimer = 0;
		this.ship.velocity.x = 0;
		this.ship.velocity.y = 0;
	}
	getStateForNetwork() {
		this.networkState.position = this.ship.position;
		this.networkState.velocity = this.ship.velocity;
		this.networkState.angle = this.ship.angle;
		this.networkState.thrusting = this.ship.thrusting;
		this.networkState.overlayHold = this.ship.movementLocked;
		return this.networkState;
	}
};

var Roid = class {
	position;
	r;
	id;
	angle;
	angularVelocity;
	offsets = [];
	vertices;
	velocity;
	health;
	maxHealth;
	material;
	ore;
	supply;
	surveyedBy;
	miningContributors;
	/** Optional server-owned reflection metadata. */
	phenomenon;
	/** Server-owned surge marker: breaking this rock releases a ring. */
	surge;
	glowtoy;
	contourRider;
	boost;
	probe;
	/** Present on a transient break fragment: it settles, never takes a tow line, and expires. */
	fragment;
	/** Shared multi-pilot HP rock. Lasers chip; do not pending-lock. */
	jaggedness;
	constructor(row) {
		this.id = row.id;
		this.position = { ...row.position };
		this.velocity = { ...row.velocity };
		this.r = row.size;
		this.angle = row.rotation;
		this.angularVelocity = row.angularVelocity;
		this.health = row.health;
		this.maxHealth = row.maxHealth;
		this.vertices = row.vertices;
		this.offsets = [...row.offsets];
		this.jaggedness = row.jaggedness;
		this.applySnapshotMetadata(row);
	}
	/** Copy complete server metadata and clear fields absent from the latest snapshot. */
	applySnapshotMetadata(row) {
		this.probe = row.probe ? { ...row.probe } : null;
		this.boost = row.boost ? { ...row.boost } : null;
		if (row.material !== void 0) this.material = row.material;
		else delete this.material;
		if (row.ore !== void 0) this.ore = row.ore;
		else delete this.ore;
		if (row.supply) this.supply = { ...row.supply };
		else delete this.supply;
		this.contourRider = row.contourRider ? { ...row.contourRider } : row.contourRider;
		this.glowtoy = row.glowtoy ? { ...row.glowtoy } : row.glowtoy;
		if (row.surveyedBy) this.surveyedBy = [...row.surveyedBy];
		else delete this.surveyedBy;
		if (row.miningContributors) this.miningContributors = [...row.miningContributors];
		else delete this.miningContributors;
		if (row.phenomenon) this.phenomenon = { ...row.phenomenon };
		else delete this.phenomenon;
		if (row.surge === true) this.surge = true;
		else delete this.surge;
		if (row.fragment) this.fragment = { ...row.fragment };
		else delete this.fragment;
	}
};
// \0b
globalThis.builds ??= {};
globalThis.builds["rocks"] = {
	GlSceneRenderer,
	CanvasSceneRenderer,
	SceneFrame,
	SceneBuilder,
	Player,
	Roid,
	meshAtlas,
	setWorldMapAssets,
	pushBurstLight
};
