import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
// ../../../../../../home/user/wt-p16-hangar/src/constants/index.ts
const PALETTE = {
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
// ../../../../../../home/user/wt-p16-hangar/src/rendering/scene/shading.ts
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
const KEY_LIGHT = normalize3(-.55, -.62, .58);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;
/** Rim lights silhouette faces turned toward the lower right, away from the key. */
const RIM_DIRECTION = (() => {
	const length = Math.hypot(.62, .78);
	return [.62 / length, .78 / length];
})();
const HALF_VECTOR = normalize3(KEY_LIGHT[0], KEY_LIGHT[1], KEY_LIGHT[2] + 1);
const SHADING = {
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
(() => {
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
/** Highlight compression shared by the GL composite and the Canvas twin. */
function tonemapShoulder(value) {
	const knee = SHADING.shoulderKnee;
	return value < knee ? value : knee + (1 - knee) * (1 - Math.exp(-(value - knee) / (1 - knee)));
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
`${glslFloat(SHADING.facetJitterRange)}`;
`${glslVec3(KEY_LIGHT)}${glslVec3(HALF_VECTOR)}${glslFloat(RIM_DIRECTION[0])}${glslFloat(RIM_DIRECTION[1])}${glslFloat(SHADING.specularExponent)}${glslFloat(SHADING.specularExponentPerGloss)}${glslFloat(SHADING.specularBase)}${glslFloat(SHADING.specularPerGloss)}${glslFloat(SHADING.rimFloor)}${glslFloat(SHADING.rimSide)}${glslVec3(SHADING.ambientLow)}${glslVec3(SHADING.ambientHigh)}${glslFloat(SHADING.rimWhiteMix)}${glslFloat(SHADING.edgeOcclusion)}${glslFloat(SHADING.diffuse)}${glslVec3(SHADING.specularColor)}${glslFloat(SHADING.metalSpecularGain)}${glslVec3(SHADING.flashColor)}${glslFloat(SHADING.shoulderKnee)}`;
/**
* Navigation beacons strobe: a short flash, then a falling glow down to a pilot
* level. Port lamps flash first, starboard half a period later and centre-line
* lamps between, so a hull's lights walk across it. Time is the effects clock.
*/
const BEACON = {
	periodS: 1.15,
	flashS: .08,
	decayS: .22,
	floor: .16,
	/** Beacons farther than this from the long axis (model units) are port or starboard lamps. */
	sideY: .05
};
`${glslFloat(BEACON.sideY)}${glslFloat(-BEACON.sideY)}${glslFloat(BEACON.periodS)}${glslFloat(BEACON.periodS)}${glslFloat(BEACON.flashS)}${glslFloat(BEACON.flashS)}${glslFloat(BEACON.decayS)}${glslFloat(BEACON.floor)}${glslFloat(1 - BEACON.floor)}`;
/** Surface looks per mesh material id (see `MESH_MATERIAL`). */
const MATERIAL_LOOK = {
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
const CARGO_CRATE = {
	base: hexToRgb(PALETTE.LOOT),
	baseGain: .85,
	gloss: 1.2,
	/** Emissive share of the crate color at lamp 1. */
	glow: .32
};
`${glslFloat(SHADING.facetJitterFloor)}${glslVec3(MATERIAL_LOOK.panelTint)}${glslFloat(MATERIAL_LOOK.panelMix)}${glslFloat(MATERIAL_LOOK.panelGloss)}${glslVec3(MATERIAL_LOOK.glassBase)}${glslFloat(MATERIAL_LOOK.glassGloss)}${glslFloat(MATERIAL_LOOK.glassGlow)}${glslFloat(MATERIAL_LOOK.emissiveGain)}${glslFloat(MATERIAL_LOOK.emissiveLift)}${glslVec3(MATERIAL_LOOK.metalTint)}${glslFloat(MATERIAL_LOOK.metalMix)}${glslFloat(MATERIAL_LOOK.metalGloss)}${glslFloat(MATERIAL_LOOK.trimGain)}${glslFloat(MATERIAL_LOOK.trimGlowScale)}${glslFloat(MATERIAL_LOOK.paintPower)}${glslFloat(MATERIAL_LOOK.paintGloss)}${glslFloat(MATERIAL_LOOK.beaconWhite)}${glslFloat(MATERIAL_LOOK.beaconGain)}${glslFloat(MATERIAL_LOOK.trimGlowScale)}${glslVec3(MATERIAL_LOOK.cargoTint)}${glslFloat(MATERIAL_LOOK.cargoMix)}${glslFloat(MATERIAL_LOOK.cargoTone)}${glslFloat(MATERIAL_LOOK.cargoGloss)}${glslFloat(MATERIAL_LOOK.accentPower)}${glslFloat(MATERIAL_LOOK.accentGloss)}${glslVec3(MATERIAL_LOOK.ceramicTint)}${glslFloat(MATERIAL_LOOK.ceramicMix)}${glslFloat(MATERIAL_LOOK.ceramicGloss)}${glslVec3(MATERIAL_LOOK.emberColor)}${glslFloat(MATERIAL_LOOK.ceramicGloss)}${glslVec3(MATERIAL_LOOK.emberColor)}${glslFloat(MATERIAL_LOOK.emberGain)}${glslFloat(MATERIAL_LOOK.seamShade)}${glslVec3(MATERIAL_LOOK.liveryBase)}${glslFloat(MATERIAL_LOOK.paintGloss)}`;
`${glslFloat(MATERIAL_LOOK.accentPower)}${glslFloat(SHADING.facetJitterFloor)}`;
`${glslVec3(CARGO_CRATE.base)}${glslFloat(CARGO_CRATE.baseGain)}${glslVec3(CARGO_CRATE.base)}${glslFloat(CARGO_CRATE.glow)}${glslFloat(CARGO_CRATE.gloss)}`;
/** Crew hulls: teal for the local pilot, sky blue for teammates, green for AI Workers. */
const CREW_LOOK = {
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
// ../../../../../../home/user/wt-p16-hangar/shared/world.ts
/** World distances use the same units as ship flight and terrain coordinates. */
const WORLD = {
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
// ../../../../../../home/user/wt-p16-hangar/shared/constants/gameplay.ts
/**
* Gameplay rules shared by the browser client and the authoritative server.
* Presentation-only tuning (VISUAL, TOUCH, PALETTE, AUDIO, LOGGING) stays in src/constants.
*/
const GAME = {
	STARTING_SCORE: 0,
	FPS: 60,
	/** Spatial pace multiplier; simulation cadence and cooldowns stay fixed. */
	MOTION_SCALE: .5625,
	/** Extra multiplier applied only to player cruise, not world projectiles. */
	PLAYER_SPEED_SCALE: 1.25,
	FRICTION: .6
};
const EXPLODE_DURATION_FRAMES = 18;
const SHIP = {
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
300 * GAME.MOTION_SCALE;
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
const STOCK_LOADOUT = Object.freeze({
	hull: "frame-standard",
	engine: "engine-standard",
	laser: "laser-standard",
	towRig: "tow-standard",
	scanner: "scan-standard"
});
/** The mounts each kit carries: a Scout has no tow rig, a Hauler no scanner. */
const KIT_SLOTS = {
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
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/solid.ts
/**
* The hero models' solid modeller (art canon, "Menu stage"): bevelled boxes and
* plates, lofted shells, turned parts, pipes, trusses and bolts, placed in 3D
* and sharp-edged like every other object in the game: a turn sharper than 30° is a
* hard edge, a gentler one is one smooth surface. It is what the hangar
* needs beyond play's shallow relief: parts with a back, a bore and a socket.
*
* Model space: x forward (fore), y to port, z up, in hull radii.
*
* Vertex layout (8 floats): x, y, z, nx, ny, nz, material id plus facet tone,
* and the distance to the face's nearest hard edge. The renderers chip paint
* and catch light along those edges, so a plate reads as machined; an edge
* between nearly coplanar faces (a round tube's sides) counts as no edge.
* Faces are lit on whichever side is seen, so winding does not matter.
*/
/** Stored for a face with no hard edge near: far beyond any wear width. */
const NO_EDGE = 1;
/** Surface kinds; `heroLight.ts` owns how each one takes light. */
const HERO = {
	/** The crew's paint: semi-gloss, chipped along its edges. */
	paint: 0,
	/** Off-white ceramic armour. */
	ceramic: 1,
	/** Bare machined steel. */
	steel: 2,
	/** Rough gunmetal: frames, mechanisms, bays. */
	mech: 3,
	/** Dark canopy and lens glass. */
	glass: 4,
	/** White-hot engine throat. */
	hot: 5,
	/** Running light in the crew color. */
	light: 6,
	/** Matte black rubber, hoses and recesses. */
	rubber: 7,
	/** Heat-stained copper: coils, bells and coolant lines. */
	copper: 8,
	/** Amber enamel: warning marks and clamps. */
	amber: 9,
	/** Deep slate paint under the crew color. */
	slate: 10,
	/** Warm lamp. */
	lamp: 11,
	/** White stencil. */
	stencil: 12,
	/** Crinkled gold foil on tanks. */
	foil: 13,
	/** The turntable's top: glossy, with the measured grid lit into it. */
	deck: 14,
	/** Bell metal stained by heat: its facet tone says how far along the bell it is. */
	heat: 15,
	/** Glossy black composite, woven. */
	carbon: 16,
	/** The scorched wall inside a bell: its facet tone says how near the throat, and it glows there. */
	bore: 17,
	/** The crew's color on small hardware: smooth enamel, no hull plates. */
	enamel: 18,
	/** White enamel on small hardware. */
	bone: 19,
	/** A solar cell: deep blue glass. */
	cell: 20,
	/** Coated optics: a dark, sharp mirror. */
	lens: 21
};
/** Faces meeting flatter than this share a smooth surface: no edge between them. */
const CREASE = Math.cos(30 * Math.PI / 180);
/** Tubes and tori are round however few sides they have. */
const ROUND = Math.cos(62 * Math.PI / 180);
/** Sides that make a part of this radius look round from as near as the stage brings it. */
function roundness(radius) {
	return Math.min(48, Math.max(8, 2 * Math.round(2 + Math.sqrt(radius) * 56)));
}
function sub(a, b) {
	return [
		a[0] - b[0],
		a[1] - b[1],
		a[2] - b[2]
	];
}
function add(a, b, scale = 1) {
	return [
		a[0] + b[0] * scale,
		a[1] + b[1] * scale,
		a[2] + b[2] * scale
	];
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
/** Two directions square to `dir`, the first as near to `up` as it can be. */
function frameOf(dir, up = [
	0,
	0,
	1
]) {
	const side = unit(cross(Math.abs(dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2]) > .95 ? [
		1,
		0,
		0
	] : up, dir));
	return [unit(cross(dir, side)), side];
}
/** A deterministic 0..1 value for greebles and spacing. */
function pick(seed, index) {
	return facetHash(seed, index) / 4294967296;
}
var Solid = class {
	seed;
	vertices = [];
	matrix = [
		1,
		0,
		0,
		0,
		0,
		1,
		0,
		0,
		0,
		0,
		1,
		0
	];
	facets = 0;
	constructor(seed) {
		this.seed = seed;
	}
	/** Build `parts` in a placed, turned and scaled local frame. */
	within(placement, parts) {
		const before = this.matrix;
		const [rz, ry, rx] = (placement.turn ?? [
			0,
			0,
			0
		]).map((degrees) => degrees * Math.PI / 180);
		const [cz, sz] = [Math.cos(rz), Math.sin(rz)];
		const [cy, sy] = [Math.cos(ry), Math.sin(ry)];
		const [cx, sx] = [Math.cos(rx), Math.sin(rx)];
		const s = placement.scale ?? 1;
		const [ax, ay, az] = typeof s === "number" ? [
			s,
			s,
			s
		] : s;
		const at = placement.at ?? [
			0,
			0,
			0
		];
		const local = [
			cz * cy * ax,
			(cz * sy * sx - sz * cx) * ay,
			(cz * sy * cx + sz * sx) * az,
			at[0],
			sz * cy * ax,
			(sz * sy * sx + cz * cx) * ay,
			(sz * sy * cx - cz * sx) * az,
			at[1],
			-sy * ax,
			cy * sx * ay,
			cy * cx * az,
			at[2]
		];
		const next = [];
		for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
			let value = c === 3 ? before[r * 4 + 3] : 0;
			for (let k = 0; k < 3; k++) value += before[r * 4 + k] * local[k * 4 + c];
			next.push(value);
		}
		this.matrix = next;
		parts();
		this.matrix = before;
	}
	/** Whether the current frame is a mirror image: lettering must then run the other way. */
	get mirrored() {
		const m = (i) => this.matrix[i];
		return m(0) * (m(5) * m(10) - m(6) * m(9)) - m(1) * (m(4) * m(10) - m(6) * m(8)) + m(2) * (m(4) * m(9) - m(5) * m(8)) < 0;
	}
	/** Build once as given and once mirrored to the other side of the hull (y → −y). */
	pair(parts) {
		parts(1);
		this.within({ scale: [
			1,
			-1,
			1
		] }, () => parts(-1));
	}
	place(p) {
		const m = this.matrix;
		return [
			m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
			m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
			m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]
		];
	}
	/** Emit a primitive: shared points and the convex faces over them. */
	mesh(points, faces, crease = CREASE) {
		const placed = points.map((point) => this.place(point));
		const normals = [];
		const weights = [];
		const around = /* @__PURE__ */ new Map();
		const shared = /* @__PURE__ */ new Map();
		const key = (a, b) => Math.min(a, b) * points.length + Math.max(a, b);
		for (const [index, face] of faces.entries()) {
			let n = [
				0,
				0,
				0
			];
			for (let i = 0; i < face.at.length; i++) {
				const a = placed[face.at[i]];
				const b = placed[face.at[(i + 1) % face.at.length]];
				n = [
					n[0] + (a[1] - b[1]) * (a[2] + b[2]),
					n[1] + (a[2] - b[2]) * (a[0] + b[0]),
					n[2] + (a[0] - b[0]) * (a[1] + b[1])
				];
				const edge = key(face.at[i], face.at[(i + 1) % face.at.length]);
				const owners = shared.get(edge);
				if (owners) owners.push(index);
				else shared.set(edge, [index]);
			}
			normals.push(unit(n));
			weights.push(n);
			for (const at of face.at) {
				const owners = around.get(at);
				if (owners) owners.push(index);
				else around.set(at, [index]);
			}
		}
		const smoothAt = (index, at) => {
			const n = normals[index];
			let sum = [
				0,
				0,
				0
			];
			for (const other of around.get(at) ?? []) {
				const along = dot$1(n, normals[other]);
				if (Math.abs(along) > crease) sum = add(sum, weights[other], along > 0 ? 1 : -1);
			}
			return unit(sum);
		};
		for (const [index, face] of faces.entries()) {
			const n = normals[index];
			if (!(Math.hypot(n[0], n[1], n[2]) > .5)) continue;
			const roll = facetHash(this.seed, this.facets++) / 4294967296;
			const toneAt = (i) => face.material + (face.tones?.[i % face.at.length] ?? roll) * .98;
			const middleTone = face.at.reduce((sum, _, i) => sum + toneAt(i), 0) / face.at.length;
			const corners = face.at.map((at) => smoothAt(index, at));
			const middle = unit(corners.reduce((sum, corner) => add(sum, corner), [
				0,
				0,
				0
			]));
			let centre = [
				0,
				0,
				0
			];
			for (const at of face.at) centre = add(centre, placed[at], 1 / face.at.length);
			const sides = face.at.map((ia, i) => {
				const ib = face.at[(i + 1) % face.at.length];
				const a = placed[ia];
				const run = sub(placed[ib], a);
				const length = Math.hypot(run[0], run[1], run[2]);
				return {
					a,
					run,
					length,
					hard: length > 1e-7 && !(shared.get(key(ia, ib)) ?? []).some((other) => {
						const m = normals[other];
						return other !== index && Math.abs(dot$1(n, m)) > crease;
					})
				};
			});
			const inset = (p) => {
				let least = NO_EDGE;
				for (const { a, run, length, hard } of sides) if (hard) {
					const away = cross(run, sub(p, a));
					least = Math.min(least, Math.hypot(away[0], away[1], away[2]) / length);
				}
				return least;
			};
			const push = (p, normal, tone) => this.vertices.push(...p, ...normal, tone, inset(p));
			const spot = (i) => placed[face.at[i % face.at.length]];
			const facing = (i) => corners[i % face.at.length];
			const half = (i) => [
				add(spot(i), sub(spot(i + 1), spot(i)), .5),
				unit(add(facing(i), facing(i + 1))),
				(toneAt(i) + toneAt(i + 1)) / 2
			];
			const whole = (i) => [
				spot(i),
				facing(i),
				toneAt(i)
			];
			const quad = (...q) => {
				for (const k of [
					0,
					1,
					2,
					0,
					2,
					3
				]) push(...q[k]);
			};
			if (sides.length === 4 && sides.every((side) => side.length > 1e-7)) {
				const hard = sides.map((side) => side.hard);
				if (!hard.includes(true)) {
					quad(whole(0), whole(1), whole(2), whole(3));
					continue;
				}
				const first = hard[0] === true ? 0 : 1;
				if (hard[first] === hard[first + 2] && hard[1 - first] !== true && hard[3 - first] !== true) {
					quad(whole(first), whole(first + 1), half(first + 1), half(first + 3));
					quad(half(first + 3), half(first + 1), whole(first + 2), whole(first + 3));
					continue;
				}
			}
			for (const [i, side] of sides.entries()) {
				if (side.length < 1e-7) continue;
				const middlePoint = [
					centre,
					middle,
					middleTone
				];
				if (!side.hard && inset(spot(i)) < 1e-6 && inset(spot(i + 1)) < 1e-6) {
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
	/**
	* Skin rings of equal point count into a shell, closed round each ring and
	* capped at the ends unless told not to.
	*/
	skin(rings, material, options = {}) {
		if (options.round !== void 0) {
			const { round, ...rest } = options;
			this.skin(rings.map((corners) => roundedRing(corners, round)), typeof material === "function" ? (band, side) => material(band, Math.floor(side / ROUND_STEPS)) : material, rest);
			return;
		}
		const count = rings[0].length;
		const points = rings.flat();
		const faces = [];
		const sides = options.open === true ? count - 1 : count;
		for (let r = 0; r + 1 < rings.length; r++) for (let k = 0; k < sides; k++) {
			const next = (k + 1) % count;
			faces.push({
				at: [
					r * count + k,
					r * count + next,
					(r + 1) * count + next,
					(r + 1) * count + k
				],
				material: typeof material === "function" ? material(r, k) : material,
				...options.tone ? { tones: [
					options.tone(r),
					options.tone(r),
					options.tone(r + 1),
					options.tone(r + 1)
				] } : {}
			});
		}
		const caps = options.caps ?? [typeof material === "function" ? material(0, 0) : material, typeof material === "function" ? material(rings.length - 2, 0) : material];
		const ring = Array.from({ length: count }, (_, k) => k);
		if (caps[0] !== null) faces.push({
			at: ring,
			material: caps[0]
		});
		if (caps[1] !== null) faces.push({
			at: ring.map((k) => (rings.length - 1) * count + k),
			material: caps[1]
		});
		this.mesh(points, faces, options.crease);
	}
	/** A box with bevelled edges. `taper` scales its top face about the centre. */
	box(centre, size, material, options = {}) {
		const [hx, hy, hz] = [
			size[0] / 2,
			size[1] / 2,
			size[2] / 2
		];
		const bevel = Math.min(options.bevel ?? Math.min(hx, hy, hz) * .3, Math.min(hx, hy, hz) * .95);
		const [tx, ty] = options.taper ?? [1, 1];
		const [sx, sy] = options.shift ?? [0, 0];
		const ring = (z, inset) => {
			const t = (z + hz) / (2 * hz);
			const wx = (hx - inset) * (1 + (tx - 1) * t);
			const wy = (hy - inset) * (1 + (ty - 1) * t);
			const b = Math.min(bevel, wx * .9, wy * .9);
			const ox = centre[0] + sx * t;
			const oy = centre[1] + sy * t;
			const oz = centre[2] + z;
			return [
				[
					ox + wx - b,
					oy - wy,
					oz
				],
				[
					ox + wx,
					oy - wy + b,
					oz
				],
				[
					ox + wx,
					oy + wy - b,
					oz
				],
				[
					ox + wx - b,
					oy + wy,
					oz
				],
				[
					ox - wx + b,
					oy + wy,
					oz
				],
				[
					ox - wx,
					oy + wy - b,
					oz
				],
				[
					ox - wx,
					oy - wy + b,
					oz
				],
				[
					ox - wx + b,
					oy - wy,
					oz
				]
			];
		};
		this.skin([
			ring(-hz, bevel),
			ring(-hz + bevel, 0),
			ring(hz - bevel, 0),
			ring(hz, bevel)
		], material, { caps: [material, options.top ?? material] });
	}
	/**
	* A bevelled plate cut to a convex outline. `plane` says which axes the
	* outline runs along; the plate stands from `from` to `to` on the third.
	*/
	plate(outline, plane, from, to, material, options = {}) {
		const bevel = options.bevel ?? Math.abs(to - from) * .3;
		const at = (point, depth) => plane === "xy" ? [
			point[0],
			point[1],
			depth
		] : plane === "xz" ? [
			point[0],
			depth,
			point[1]
		] : [
			depth,
			point[0],
			point[1]
		];
		const inner = insetOutline(outline, bevel);
		const step = to > from ? bevel : -bevel;
		const rings = [
			inner.map((point) => at(point, from)),
			outline.map((point) => at(point, from + step)),
			outline.map((point) => at(point, to - step)),
			inner.map((point) => at(point, to))
		];
		this.skin(rings, options.edge ?? material, { caps: [material, material] });
	}
	/**
	* A part turned about the axis from `origin` along `dir`: `profile` lists
	* [distance along the axis, radius], and may fold back to bore a nozzle out.
	*/
	turned(origin, dir, profile, material, options = {}) {
		const axis = unit(dir);
		const [up, side] = frameOf(axis);
		const sides = options.sides ?? Math.max(16, roundness(Math.max(...profile.map(([, radius]) => radius))));
		const squash = options.squash ?? 1;
		const phase = options.phase ?? .5;
		const rings = profile.map(([along, radius]) => Array.from({ length: sides }, (_, k) => {
			const angle = (k + phase) / sides * Math.PI * 2;
			return add(add(add(origin, axis, along), up, Math.cos(angle) * radius * squash), side, Math.sin(angle) * radius);
		}));
		this.skin(rings, material, {
			...options.caps ? { caps: options.caps } : {},
			...options.tone ? { tone: options.tone } : {},
			...options.crease === void 0 ? {} : { crease: options.crease }
		});
	}
	/** A rod between two points, its ends chamfered. */
	rod(a, b, radius, material, sides = roundness(radius)) {
		const run = sub(b, a);
		const length = Math.hypot(run[0], run[1], run[2]);
		const c = Math.min(radius * .4, length * .2);
		this.turned(a, run, [
			[0, radius - c],
			[c, radius],
			[length - c, radius],
			[length, radius - c]
		], material, {
			sides,
			crease: ROUND
		});
	}
	/**
	* A curved plate standing `lift` off a round body: from `along[0]` to `along[1]` on the axis
	* from `origin` along `dir`, over the angles `sweep` (degrees), on radii `radius[0]` to
	* `radius[1]`. Its sides fall to the body, so neighbours meet in a real groove.
	*/
	shell(origin, dir, along, radius, sweep, lift, material) {
		const axis = unit(dir);
		const [up, side] = frameOf(axis);
		const steps = Math.max(2, Math.ceil(Math.abs(sweep[1] - sweep[0]) / 9));
		const points = [];
		for (let k = 0; k <= steps; k++) {
			const angle = (sweep[0] + (sweep[1] - sweep[0]) * k / steps) * Math.PI / 180;
			const out = add(scaleOf(up, Math.cos(angle)), side, Math.sin(angle));
			for (const [end, off] of [
				[0, -.002],
				[0, lift],
				[1, lift],
				[1, -.002]
			]) points.push(add(add(origin, axis, along[end]), out, radius[end] + off));
		}
		const faces = [{
			at: [
				0,
				1,
				2,
				3
			],
			material
		}, {
			at: [
				0,
				1,
				2,
				3
			].map((i) => steps * 4 + i),
			material
		}];
		for (let k = 0; k < steps; k++) for (let i = 0; i < 3; i++) {
			const a = k * 4 + i;
			faces.push({
				at: [
					a,
					a + 1,
					a + 5,
					a + 4
				],
				material
			});
		}
		this.mesh(points, faces);
	}
	/** A pipe or hose curving through `points`. */
	pipe(points, radius, material, sides = roundness(radius), steps = 7) {
		const path = [];
		for (let i = 0; i + 1 < points.length; i++) {
			const p0 = points[Math.max(0, i - 1)];
			const p1 = points[i];
			const p2 = points[i + 1];
			const p3 = points[Math.min(points.length - 1, i + 2)];
			for (let s = 0; s < steps; s++) path.push(catmullRom(p0, p1, p2, p3, s / steps));
		}
		path.push(points[points.length - 1]);
		let up = [
			0,
			0,
			1
		];
		const rings = path.map((point, index) => {
			const [u, v] = frameOf(unit(sub(path[Math.min(path.length - 1, index + 1)], path[Math.max(0, index - 1)])), up);
			up = u;
			return Array.from({ length: sides }, (_, k) => {
				const angle = k / sides * Math.PI * 2;
				return add(add(point, u, Math.cos(angle) * radius), v, Math.sin(angle) * radius);
			});
		});
		this.skin(rings, material, { crease: ROUND });
	}
	/** A torus: coils, collars and hatch rims. */
	ring(centre, dir, radius, thickness, material, options = {}) {
		const axis = unit(dir);
		const [up, side] = frameOf(axis);
		const segments = options.segments ?? roundness(radius + thickness);
		const sides = options.sides ?? Math.max(6, Math.round(roundness(thickness) * .7));
		const depth = options.depth ?? thickness;
		const points = [];
		const faces = [];
		for (let s = 0; s < segments; s++) {
			const angle = s / segments * Math.PI * 2;
			const radial = add(add([
				0,
				0,
				0
			], up, Math.cos(angle)), side, Math.sin(angle));
			for (let k = 0; k < sides; k++) {
				const turn = (k + .5) / sides * Math.PI * 2;
				points.push(add(add(centre, radial, radius + Math.cos(turn) * thickness), axis, Math.sin(turn) * depth));
				faces.push({
					at: [
						s * sides + k,
						s * sides + (k + 1) % sides,
						(s + 1) % segments * sides + (k + 1) % sides,
						(s + 1) % segments * sides + k
					],
					material
				});
			}
		}
		this.mesh(points, faces, ROUND);
	}
	/** Hex bolts in a circle round `dir`. */
	boltRing(centre, dir, radius, count, size, material = HERO.steel) {
		const axis = unit(dir);
		const [up, side] = frameOf(axis);
		for (let k = 0; k < count; k++) {
			const angle = (k + .5) / count * Math.PI * 2;
			const at = add(add(centre, up, Math.cos(angle) * radius), side, Math.sin(angle) * radius);
			this.turned(at, axis, [
				[0, size],
				[size * .7, size],
				[size, size * .7]
			], material, {
				sides: 6,
				caps: [null, material]
			});
		}
	}
	/** A row of hex bolts standing on a surface facing `normal`. */
	bolts(from, to, normal, count, size, material = HERO.steel) {
		for (let k = 0; k < count; k++) {
			const t = count === 1 ? .5 : k / (count - 1);
			const at = add(from, sub(to, from), t);
			this.turned(at, normal, [
				[0, size],
				[size * .7, size],
				[size, size * .7]
			], material, {
				sides: 6,
				caps: [null, material]
			});
		}
	}
	/** A lattice boom: three chords with rings of braces between them. */
	truss(a, b, width, bays, radius, material) {
		const [up, side] = frameOf(unit(sub(b, a)));
		const chord = (k, t) => {
			const angle = k / 3 * Math.PI * 2 + Math.PI / 6;
			return add(add(add(a, sub(b, a), t), up, Math.sin(angle) * width), side, Math.cos(angle) * width);
		};
		for (let k = 0; k < 3; k++) {
			this.rod(chord(k, 0), chord(k, 1), radius, material);
			for (let i = 0; i < bays; i++) {
				const [t0, t1] = [i / bays, (i + 1) / bays];
				this.rod(chord(k, t0), chord((k + 1) % 3, t1), radius * .62, material, 6);
				this.rod(chord(k, t1), chord((k + 1) % 3, t1), radius * .62, material, 6);
			}
		}
	}
	/**
	* A flat marking laid on a surface: `centre` on it, `along` the marking's
	* length and `normal` off the surface.
	*/
	mark(centre, along, normal, size, material, skew = 0) {
		const n = unit(normal);
		const u = unit(sub(along, scaleOf(n, dot$1(along, n))));
		const v = cross(n, u);
		const lift = add(centre, n, .0016);
		const [hx, hy] = [size[0] / 2, size[1] / 2];
		const corner = (x, y) => add(add(lift, u, x + y * skew), v, y);
		this.mesh([
			corner(-hx, -hy),
			corner(hx, -hy),
			corner(hx, hy),
			corner(-hx, hy)
		], [{
			at: [
				0,
				1,
				2,
				3
			],
			material
		}]);
	}
	/** Amber and black hazard chevrons along a band. */
	hazard(centre, along, normal, size, count) {
		const u = unit(along);
		const step = size[0] / count;
		this.mark(centre, along, normal, [size[0] + step * .4, size[1]], HERO.rubber);
		for (let k = 0; k < count; k++) {
			const at = add(add(centre, u, -size[0] / 2 + (k + .5) * step), unit(normal), .0012);
			this.mark(at, along, normal, [step * .48, size[1] * .96], HERO.amber, .6);
		}
	}
	/**
	* Louvres: a dark recess with `count` slats across it, on the surface facing
	* `normal`, `along` the row.
	*/
	vent(centre, along, normal, size, count, slat = HERO.steel) {
		const n = unit(normal);
		const u = unit(sub(along, scaleOf(n, dot$1(along, n))));
		const v = cross(n, u);
		this.mark(centre, along, normal, size, HERO.rubber);
		const step = size[0] / count;
		for (let k = 0; k < count; k++) {
			const base = add(centre, u, -size[0] / 2 + (k + .5) * step);
			const p = (dx, dy, dz) => add(add(add(base, u, dx), v, dy), n, dz);
			const h = size[1] / 2;
			const w = step * .36;
			this.skin([[
				p(-w, -h, 0),
				p(w * .2, -h, 0),
				p(w, -h, step * .55),
				p(w * .1, -h, step * .55)
			], [
				p(-w, h, 0),
				p(w * .2, h, 0),
				p(w, h, step * .55),
				p(w * .1, h, step * .55)
			]], slat);
		}
		const lip = Math.min(size[0], size[1]) * .08 + .002;
		for (const s of [-1, 1]) {
			this.bar(add(centre, v, s * (size[1] / 2 + lip / 2)), u, v, n, [
				size[0] + lip * 2,
				lip,
				step * .6 + .003
			], HERO.mech);
			this.bar(add(centre, u, s * (size[0] / 2 + lip / 2)), v, u, n, [
				size[1],
				lip,
				step * .6 + .003
			], HERO.mech);
		}
	}
	/** A square bar lying on a surface, in the frame (`u`, `v`, `n`). */
	bar(centre, u, v, n, size, material) {
		const p = (x, y, z) => add(add(add(centre, u, x * size[0]), v, y * size[1]), n, z * size[2]);
		this.skin([
			[
				p(-.5, -.5, 0),
				p(.5, -.5, 0),
				p(.5, .5, 0),
				p(-.5, .5, 0)
			],
			[
				p(-.5, -.5, .75),
				p(.5, -.5, .75),
				p(.5, .5, .75),
				p(-.5, .5, .75)
			],
			[
				p(-.47, -.36, 1),
				p(.47, -.36, 1),
				p(.47, .36, 1),
				p(-.47, .36, 1)
			]
		], material);
	}
	/** An access hatch: a raised plate with a dark seam, a handle and corner bolts. */
	hatch(centre, along, normal, size, material) {
		const n = unit(normal);
		const u = unit(sub(along, scaleOf(n, dot$1(along, n))));
		const v = cross(n, u);
		this.mark(centre, along, normal, [size[0] + .012, size[1] + .012], HERO.rubber);
		this.bar(centre, u, v, n, [
			size[0],
			size[1],
			.007
		], material);
		const top = add(centre, n, .007);
		for (const [x, y] of [
			[-.4, -.36],
			[.4, -.36],
			[.4, .36],
			[-.4, .36]
		]) this.bolts(add(add(top, u, x * size[0]), v, y * size[1]), add(add(top, u, x * size[0]), v, y * size[1]), n, 1, .0035);
		this.bar(top, u, v, n, [
			size[0] * .34,
			size[1] * .16,
			.005
		], HERO.amber);
	}
	/** Small machinery on a surface patch: boxes, canisters and conduit, seeded. */
	greeble(centre, along, normal, size, count, seed, height = .022) {
		const n = unit(normal);
		const u = unit(sub(along, scaleOf(n, dot$1(along, n))));
		const v = cross(n, u);
		const columns = Math.max(1, Math.round(Math.sqrt(count * size[0] / size[1])));
		const rows = Math.max(1, Math.ceil(count / columns));
		const [cw, ch] = [size[0] / columns, size[1] / rows];
		for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
			const k = i * rows + j;
			const roll = pick(seed, k * 5);
			const at = add(add(centre, u, -size[0] / 2 + (i + .5) * cw), v, -size[1] / 2 + (j + .5) * ch);
			const w = cw * (.55 + .4 * pick(seed, k * 5 + 1));
			const d = ch * (.5 + .42 * pick(seed, k * 5 + 2));
			const h = height * (.35 + .65 * pick(seed, k * 5 + 3));
			const material = [
				HERO.mech,
				HERO.steel,
				HERO.mech,
				HERO.slate,
				HERO.copper
			][Math.floor(pick(seed, k * 5 + 4) * 5)];
			if (roll < .56) {
				this.bar(at, u, v, n, [
					w,
					d,
					h
				], material);
				if (roll < .22) this.bar(add(at, n, h), u, v, n, [
					w * .5,
					d * .4,
					h * .4
				], HERO.steel);
			} else if (roll < .8) {
				const r = Math.min(d * .45, h * .8);
				this.rod(add(add(at, u, -w / 2), n, r), add(add(at, u, w / 2), n, r), r, material, 8);
			} else this.turned(at, n, [
				[0, d * .45],
				[h * .8, d * .45],
				[h, d * .3]
			], material, {
				sides: 8,
				caps: [null, HERO.steel]
			});
		}
	}
};
/** Points a rounded corner is cut into. */
const ROUND_STEPS = 4;
/**
* A ring with its corners rounded over `share` of the sides that meet there. Corner k's points come
* first and the flat of side k after them, so side k's material covers both.
*/
function roundedRing(ring, share) {
	return ring.flatMap((corner, k) => {
		const before = ring[(k + ring.length - 1) % ring.length];
		const after = ring[(k + 1) % ring.length];
		const from = add(corner, sub(before, corner), share);
		const to = add(corner, sub(after, corner), share);
		return Array.from({ length: ROUND_STEPS }, (_, i) => {
			const t = i / 3;
			return [
				0,
				1,
				2
			].map((c) => from[c] * (1 - t) ** 2 + 2 * corner[c] * t * (1 - t) + to[c] * t * t);
		});
	});
}
function dot$1(a, b) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function scaleOf(a, scale) {
	return [
		a[0] * scale,
		a[1] * scale,
		a[2] * scale
	];
}
function catmullRom(p0, p1, p2, p3, t) {
	const blend = (a, b, c, d) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
	return [
		blend(p0[0], p1[0], p2[0], p3[0]),
		blend(p0[1], p1[1], p2[1], p3[1]),
		blend(p0[2], p1[2], p2[2], p3[2])
	];
}
/** Move every side of a convex outline inward by `amount`. */
function insetOutline(outline, amount) {
	let area = 0;
	for (let i = 0; i < outline.length; i++) {
		const a = outline[i];
		const b = outline[(i + 1) % outline.length];
		area += a[0] * b[1] - b[0] * a[1];
	}
	const sign = area > 0 ? 1 : -1;
	return outline.map((point, i) => {
		const before = outline[(i + outline.length - 1) % outline.length];
		const after = outline[(i + 1) % outline.length];
		const normal = (a, b) => {
			const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
			const length = Math.hypot(dx, dy) || 1;
			return [-dy / length * sign, dx / length * sign];
		};
		const n0 = normal(before, point);
		const n1 = normal(point, after);
		const share = Math.max(.35, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
		return [point[0] + (n0[0] + n1[0]) / share * amount, point[1] + (n0[1] + n1[1]) / share * amount];
	});
}
/**
* A hull cross-section at `x`: a chamfered box round (`y`, `z0`..`z1`), wide
* `half` each side. `crown` narrows the top, `keel` the bottom, and the
* shoulder sits at `waist` of the height.
*/
function section(x, half, z0, z1, options = {}) {
	const y = options.y ?? 0;
	const crown = options.crown ?? .55;
	const keel = options.keel ?? .6;
	const waist = options.waist ?? .5;
	const ridge = options.ridge ?? 0;
	const h = z1 - z0;
	const lower = z0 + h * waist * .5;
	const upper = z0 + h * (waist + (1 - waist) * .42);
	return [
		[
			x,
			y - half * keel,
			z0
		],
		[
			x,
			y - half,
			lower
		],
		[
			x,
			y - half,
			upper
		],
		[
			x,
			y - half * crown,
			z1
		],
		[
			x,
			y,
			z1 + h * ridge
		],
		[
			x,
			y + half * crown,
			z1
		],
		[
			x,
			y + half,
			upper
		],
		[
			x,
			y + half,
			lower
		],
		[
			x,
			y + half * keel,
			z0
		]
	];
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/drone.ts
/**
* The bay's service drone: a ducted flyer with a camera eye and a folded
* manipulator, about a hand's breadth beside the ship. It is built round the
* origin facing +x and flown by the stage.
*/
const { steel: steel$5, mech: mech$5, carbon: carbon$2, bone: bone$1, amber: amber$5, copper: copper$5, lens: lens$1, light: light$5, rubber: rubber$5 } = HERO;
const FORE$4 = [
	1,
	0,
	0
];
const UP$4 = [
	0,
	0,
	1
];
/** Where its lamp hangs, and its flank lights. */
const DRONE_LAMP = [
	.05,
	0,
	-.045
];
const DRONE_LIGHTS = {
	port: [
		-.02,
		.135,
		.018
	],
	starboard: [
		-.02,
		-.135,
		.018
	]
};
function serviceDrone(s) {
	s.box([
		0,
		0,
		0
	], [
		.13,
		.085,
		.055
	], bone$1, { bevel: .016 });
	s.box([
		-.01,
		0,
		.032
	], [
		.08,
		.055,
		.016
	], amber$5, { bevel: .005 });
	s.vent([
		-.01,
		0,
		.0405
	], FORE$4, UP$4, [.05, .036], 5);
	s.turned([
		.058,
		0,
		0
	], FORE$4, [
		[0, .026],
		[.012, .028],
		[.022, .024],
		[.02, .018]
	], (band) => band < 2 ? steel$5 : rubber$5, { caps: [null, lens$1] });
	s.pair(() => {
		for (const x of [-.055, .045]) {
			s.rod([
				x * .6,
				.03,
				.01
			], [
				x,
				.1,
				.016
			], .007, steel$5);
			s.turned([
				x,
				.108,
				.002
			], UP$4, [
				[0, .04],
				[.004, .044],
				[.026, .044],
				[.03, .04],
				[.026, .036],
				[.004, .036]
			], (band) => band < 3 ? carbon$2 : steel$5);
			s.rod([
				x - .036,
				.108,
				.016
			], [
				x + .036,
				.108,
				.016
			], .003, steel$5);
			s.turned([
				x,
				.108,
				.008
			], UP$4, [
				[0, .009],
				[.018, .009],
				[.022, .004]
			], mech$5);
		}
		s.box([
			-.02,
			.135,
			.018
		], [
			.012,
			.008,
			.008
		], light$5, { bevel: .002 });
	});
	s.turned([
		.05,
		0,
		-.024
	], [
		.25,
		0,
		-1
	], [
		[0, .014],
		[.012, .018],
		[.02, .018],
		[.018, .013]
	], mech$5, { caps: [null, HERO.lamp] });
	s.pipe([
		[
			-.03,
			0,
			-.026
		],
		[
			-.055,
			0,
			-.06
		],
		[
			-.01,
			0,
			-.078
		],
		[
			.03,
			0,
			-.064
		]
	], .006, copper$5);
	s.box([
		.036,
		0,
		-.062
	], [
		.018,
		.02,
		.008
	], steel$5, { bevel: .002 });
	s.rod([
		-.05,
		.02,
		.03
	], [
		-.08,
		.026,
		.09
	], .002, steel$5);
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/stencil.ts
/**
* Lettering for hull numbers, part marks and the deck: squared strokes with cut
* corners, the same hand as the HUD's Chakra Petch, laid as flat paint.
*/
const RING = [
	[.9, 0],
	[2.1, 0],
	[3, .9],
	[3, 4.1],
	[2.1, 5],
	[.9, 5],
	[0, 4.1],
	[0, .9],
	[.9, 0]
];
const BOWL = [
	[0, 0],
	[2.2, 0],
	[3, .8],
	[3, 2.1],
	[2.2, 2.9],
	[0, 2.9]
];
const turned = (strokes) => strokes.map((stroke) => stroke.map(([x, y]) => [3 - x, 5 - y]));
const SIX = [[
	[2.8, 0],
	[.9, 0],
	[0, .9],
	[0, 4.1],
	[.9, 5],
	[2.1, 5],
	[3, 4.1],
	[3, 3.1],
	[2.2, 2.3],
	[0, 2.3]
]];
const GLYPHS = {
	"0": [RING],
	"1": [[
		[.5, 1],
		[1.6, 0],
		[1.6, 5]
	], [[.4, 5], [2.8, 5]]],
	"2": [[
		[0, .9],
		[.9, 0],
		[2.1, 0],
		[3, .9],
		[3, 1.9],
		[0, 4.2],
		[0, 5],
		[3, 5]
	]],
	"3": [[
		[0, 0],
		[2.2, 0],
		[3, .8],
		[3, 1.8],
		[2.3, 2.5],
		[.8, 2.5]
	], [
		[2.3, 2.5],
		[3, 3.2],
		[3, 4.2],
		[2.2, 5],
		[0, 5]
	]],
	"4": [[
		[2.3, 5],
		[2.3, 0],
		[1.6, 0],
		[0, 3],
		[0, 3.7],
		[3.2, 3.7]
	]],
	"5": [[
		[3, 0],
		[0, 0],
		[0, 2.2],
		[2.1, 2.2],
		[3, 3.1],
		[3, 4.1],
		[2.1, 5],
		[0, 5]
	]],
	"6": SIX,
	"7": [[
		[0, 0],
		[3, 0],
		[3, .9],
		[1.2, 5]
	]],
	"8": [RING, [[0, 2.5], [3, 2.5]]],
	"9": turned(SIX),
	A: [[
		[0, 5],
		[0, 1.3],
		[1.1, 0],
		[1.9, 0],
		[3, 1.3],
		[3, 5]
	], [[0, 3.2], [3, 3.2]]],
	B: [[
		[0, 0],
		[2.2, 0],
		[3, .8],
		[3, 1.8],
		[2.3, 2.5],
		[3, 3.2],
		[3, 4.2],
		[2.2, 5],
		[0, 5],
		[0, 0]
	], [[0, 2.5], [2.3, 2.5]]],
	C: [[
		[3, .9],
		[2.1, 0],
		[.9, 0],
		[0, .9],
		[0, 4.1],
		[.9, 5],
		[2.1, 5],
		[3, 4.1]
	]],
	D: [[
		[0, 0],
		[1.9, 0],
		[3, 1.1],
		[3, 3.9],
		[1.9, 5],
		[0, 5],
		[0, 0]
	]],
	E: [[
		[3, 0],
		[0, 0],
		[0, 5],
		[3, 5]
	], [[0, 2.5], [2.4, 2.5]]],
	F: [[
		[3, 0],
		[0, 0],
		[0, 5]
	], [[0, 2.5], [2.4, 2.5]]],
	G: [[
		[3, .9],
		[2.1, 0],
		[.9, 0],
		[0, .9],
		[0, 4.1],
		[.9, 5],
		[2.1, 5],
		[3, 4.1],
		[3, 2.8],
		[1.7, 2.8]
	]],
	H: [
		[[0, 0], [0, 5]],
		[[3, 0], [3, 5]],
		[[0, 2.5], [3, 2.5]]
	],
	I: [[[1.5, 0], [1.5, 5]]],
	L: [[
		[0, 0],
		[0, 5],
		[3, 5]
	]],
	N: [[
		[0, 5],
		[0, 0],
		[3, 5],
		[3, 0]
	]],
	O: [RING],
	P: [[[0, 5], [0, 0]], BOWL],
	R: [
		[[0, 5], [0, 0]],
		BOWL,
		[[1.5, 2.9], [3, 5]]
	],
	S: [[
		[3, .9],
		[2.1, 0],
		[.9, 0],
		[0, .9],
		[0, 1.7],
		[.8, 2.5],
		[2.2, 2.5],
		[3, 3.3],
		[3, 4.1],
		[2.1, 5],
		[.9, 5],
		[0, 4.1]
	]],
	T: [[[-.1, 0], [3.1, 0]], [[1.5, 0], [1.5, 5]]],
	U: [[
		[0, 0],
		[0, 4.1],
		[.9, 5],
		[2.1, 5],
		[3, 4.1],
		[3, 0]
	]],
	V: [[
		[0, 0],
		[1.5, 5],
		[3, 0]
	]],
	Y: [[
		[0, 0],
		[0, 1.3],
		[1.5, 2.8],
		[3, 1.3],
		[3, 0]
	], [[1.5, 2.8], [1.5, 5]]],
	"-": [[[.5, 2.6], [2.5, 2.6]]],
	" ": []
};
/** Stroke weight and the pitch from one letter to the next, in the box's units. */
const WEIGHT = .86;
const PITCH = 4.85;
const BOX = 5.86;
/** Paint stands this far off its surface, clear of the plate beneath. */
const LIFT = .0016;
/** How long `text` runs at `height`. */
function stencilLength(text, height) {
	return (text.length * PITCH - .9899999999999997) * height / BOX;
}
/** Both edges of a stroke at each of its points, mitred at the bends and squared at the ends. */
function strokeEdges(stroke) {
	const closed = stroke.length > 2 && Math.hypot(...difference(stroke[0], stroke.at(-1))) < 1e-6;
	const last = stroke.length - 1;
	return stroke.map((point, index) => {
		const before = index > 0 ? stroke[index - 1] : closed ? stroke[last - 1] : void 0;
		const after = index < last ? stroke[index + 1] : closed ? stroke[1] : void 0;
		const into = before ? direction(before, point) : direction(point, after);
		const out = after ? direction(point, after) : into;
		const sum = [into[0] + out[0], into[1] + out[1]];
		const length = Math.hypot(sum[0], sum[1]);
		const reach = Math.min(WEIGHT, WEIGHT / length);
		const across = [-sum[1] / length * reach, sum[0] / length * reach];
		return [[point[0] + across[0], point[1] + across[1]], [point[0] - across[0], point[1] - across[1]]];
	});
}
function difference(a = [0, 0], b = [0, 0]) {
	return [b[0] - a[0], b[1] - a[1]];
}
function direction(a, b) {
	const [x, y] = difference(a, b);
	const length = Math.hypot(x, y) || 1;
	return [x / length, y / length];
}
/**
* Stencil `text` on a surface facing `normal`, from its top corner `start`,
* reading along `along`, `height` tall. In a mirrored frame the line runs back
* from its far end, so both sides of a hull read correctly.
*/
function stencilText(s, text, start, along, normal, height, material = HERO.stencil) {
	const cell = height / BOX;
	const u = unit(along);
	const n = unit(normal);
	const down = unit(cross(u, n));
	const from = add(s.mirrored ? add(start, u, stencilLength(text, height)) : start, n, LIFT);
	const run = s.mirrored ? scaleOf(u, -1) : u;
	for (const [index, letter] of [...text].entries()) {
		const strokes = GLYPHS[letter];
		if (!strokes) throw new Error(`No stencil for "${letter}"`);
		for (const stroke of strokes) {
			const points = strokeEdges(stroke).flat().map(([x, y]) => add(add(from, run, (index * PITCH + x + WEIGHT / 2) * cell), down, (y + WEIGHT / 2) * cell));
			const faces = [];
			for (let k = 0; k + 3 < points.length; k += 2) faces.push({
				at: [
					k,
					k + 2,
					k + 3,
					k + 1
				],
				material
			});
			s.mesh(points, faces);
		}
	}
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/scoutHero.ts
/** Where each module meets the chassis. */
const SCOUT_MOUNT = {
	mainEngine: [
		-.665,
		0,
		.09
	],
	nacelle: [
		-.36,
		.36,
		.115
	],
	wing: [
		-.24,
		.205,
		.045
	],
	laser: [
		.07,
		.19,
		.165
	],
	scanner: [
		.66,
		0,
		.055
	]
};
const { paint: paint$3, ceramic: ceramic$3, steel: steel$4, mech: mech$4, glass: glass$2, light: light$4, rubber: rubber$4, copper: copper$4, amber: amber$4, slate: slate$3, lamp: lamp$3, carbon: carbon$1 } = HERO;
/** The fuselage's half width and crown height at `x`, nose to tail. */
const FUSELAGE = [
	[
		-.66,
		.132,
		.196
	],
	[
		-.46,
		.166,
		.236
	],
	[
		-.12,
		.176,
		.248
	],
	[
		.12,
		.162,
		.236
	],
	[
		.34,
		.132,
		.186
	],
	[
		.54,
		.094,
		.136
	],
	[
		.68,
		.062,
		.1
	]
];
function hullAt(x) {
	for (let i = 0; i + 1 < FUSELAGE.length; i++) {
		const a = FUSELAGE[i];
		const b = FUSELAGE[i + 1];
		if (x <= b[0]) {
			const t = (x - a[0]) / (b[0] - a[0]);
			return {
				half: a[1] + (b[1] - a[1]) * t,
				top: a[2] + (b[2] - a[2]) * t
			};
		}
	}
	return {
		half: .06,
		top: .1
	};
}
/** One armour shell over the chassis from `x0` to `x1`; neighbours leave a gap between them. */
function shell(s, x0, x1, material, crownBand) {
	const steps = Math.max(1, Math.round((x1 - x0) / .12));
	const rings = [];
	const push = (x, shrink) => {
		const { half, top } = hullAt(x);
		rings.push(section(x, half - shrink, .05 + shrink * .4, top - shrink, {
			crown: .42,
			keel: .94,
			waist: .3,
			ridge: .03
		}));
	};
	push(x0, .012);
	for (let i = 0; i <= steps; i++) push(x0 + .008 + (x1 - x0 - .016) * i / steps, 0);
	push(x1, .012);
	s.skin(rings, (_, side) => side === 3 || side === 4 ? crownBand : side === 8 ? mech$4 : material, {
		caps: [mech$4, mech$4],
		round: .2
	});
}
/** A point on the shoulder plane of the port shells, `up` it from the waist (0) to the crown (1), and the way it faces. */
function shoulderAt(x, up) {
	const { half, top } = hullAt(x);
	const [y0, z0] = [half, .05 + (top - .05) * .594];
	const [y1, z1] = [half * .42, top];
	return {
		at: [
			x,
			y0 + (y1 - y0) * up,
			z0 + (z1 - z0) * up
		],
		out: [
			0,
			z1 - z0,
			y0 - y1
		]
	};
}
/** Paint shop marks on the shells: what a ground crew reads, down to the smallest line. */
function decals(s) {
	const line = (text, x, up, height, material) => {
		const { at, out } = shoulderAt(x, up);
		stencilText(s, text, at, [
			-1,
			0,
			0
		], out, height, material);
	};
	line("GR-07", -.262, .5, .036);
	line("SURVEY CORPS", -.014, .24, .0085);
	line("RESCUE", .075, .9, .0085, amber$4);
	line("PULL TO OPEN", -.3, .9, .0062);
	line("LIFT HERE", -.43, .14, .0075, amber$4);
	for (const x of [
		-.236,
		-.225,
		-.214
	]) {
		const { at, out } = shoulderAt(x, .52);
		s.mark(at, [
			0,
			out[2],
			-out[1]
		], out, [.05, .0052], HERO.stencil);
	}
}
function cockpit(s) {
	const canopy = (x, half, z0, z1) => {
		const ring = [];
		for (let k = 0; k <= 8; k++) {
			const angle = Math.PI * (k / 8);
			ring.push([
				x,
				-Math.cos(angle) * half,
				z0 + Math.sin(angle) * (z1 - z0)
			]);
		}
		return ring;
	};
	const line = [
		[
			.09,
			.07,
			.216,
			.255
		],
		[
			.16,
			.092,
			.2,
			.292
		],
		[
			.26,
			.094,
			.178,
			.285
		],
		[
			.38,
			.08,
			.152,
			.236
		],
		[
			.49,
			.056,
			.13,
			.176
		],
		[
			.54,
			.03,
			.122,
			.142
		]
	];
	s.skin(line.map(([x, half, z0]) => section(x, half + .018, z0 - .02, z0 + .012, {
		crown: .9,
		keel: 1
	})), carbon$1);
	s.skin(line.map(([x, half, z0, z1]) => canopy(x, half, z0, z1)), glass$2);
	for (const [x, half, z0, z1] of [
		line[1],
		line[2],
		line[3],
		line[4]
	]) s.skin([
		canopy(x - .007, half + .002, z0 - .004, z1 + .002),
		canopy(x - .005, half + .007, z0 - .004, z1 + .007),
		canopy(x + .005, half + .007, z0 - .004, z1 + .007),
		canopy(x + .007, half + .002, z0 - .004, z1 + .002)
	], steel$4);
	s.pipe(line.map(([x, , , z1]) => [
		x,
		0,
		z1 + .003
	]), .006, steel$4);
	for (const y of [-1, 1]) s.pipe(line.slice(0, 5).map(([x, half, z0, z1]) => [
		x,
		y * half * .72,
		z0 + (z1 - z0) * .7
	]), .004, steel$4);
	s.box([
		.545,
		0,
		.13
	], [
		.05,
		.05,
		.016
	], light$4, { bevel: .004 });
}
function intake(s) {
	s.within({
		at: [
			-.08,
			.183,
			.142
		],
		turn: [
			-4,
			0,
			0
		]
	}, () => {
		s.box([
			0,
			.012,
			0
		], [
			.24,
			.07,
			.088
		], ceramic$3, {
			bevel: .016,
			taper: [.9, .66]
		});
		s.box([
			.124,
			.012,
			-.002
		], [
			.016,
			.066,
			.082
		], steel$4, {
			bevel: .006,
			taper: [1, .72]
		});
		s.box([
			.13,
			.012,
			-.003
		], [
			.01,
			.05,
			.064
		], rubber$4, {
			bevel: .003,
			taper: [1, .72]
		});
		for (const z of [
			-.02,
			0,
			.018
		]) s.box([
			.133,
			.012,
			z
		], [
			.012,
			.05,
			.004
		], steel$4, { bevel: .001 });
		s.hazard([
			.055,
			.044,
			.008
		], [
			1,
			0,
			0
		], [
			0,
			1,
			.16
		], [.08, .018], 5);
		s.vent([
			-.06,
			.045,
			.004
		], [
			1,
			0,
			0
		], [
			0,
			1,
			.16
		], [.08, .038], 6);
	});
}
/** One landing leg: a drag brace, an oleo and a pad on the deck at `floor`. */
function landingLeg(s, root, foot, floor, scale = 1) {
	const pad = [
		foot[0],
		foot[1],
		floor + .012 * scale
	];
	const knee = [
		root[0] + (foot[0] - root[0]) * .5,
		root[1] + (foot[1] - root[1]) * .5,
		root[2] + (pad[2] - root[2]) * .5
	];
	s.box(root, [
		.06 * scale,
		.05 * scale,
		.04 * scale
	], mech$4);
	s.rod(root, knee, .015 * scale, mech$4);
	s.rod(knee, pad, .009 * scale, steel$4);
	s.ring(knee, [
		pad[0] - knee[0],
		pad[1] - knee[1],
		pad[2] - knee[2]
	], .014 * scale, .004 * scale, amber$4);
	s.rod([
		root[0] + .07 * scale,
		root[1],
		root[2]
	], [
		knee[0],
		knee[1],
		knee[2] - .02 * scale
	], .006 * scale, steel$4);
	s.turned([
		foot[0],
		foot[1],
		floor + .001
	], [
		0,
		0,
		1
	], [
		[0, .036 * scale],
		[.007 * scale, .04 * scale],
		[.013 * scale, .032 * scale],
		[.024 * scale, .014 * scale]
	], mech$4);
}
function scoutCore(s) {
	s.skin([
		section(-.665, .112, -.03, .15, {
			crown: .8,
			keel: .8
		}),
		section(-.3, .13, -.045, .17, {
			crown: .8,
			keel: .8
		}),
		section(.2, .12, -.04, .15, {
			crown: .8,
			keel: .8
		}),
		section(.56, .07, -.01, .1, {
			crown: .8,
			keel: .8
		}),
		section(.67, .05, .01, .09, {
			crown: .8,
			keel: .8
		})
	], mech$4);
	s.skin([
		section(-.6, .08, -.075, 0, {
			crown: 1,
			keel: .7
		}),
		section(-.5, .118, -.095, .012, {
			crown: 1,
			keel: .7
		}),
		section(.18, .112, -.09, .012, {
			crown: 1,
			keel: .7
		}),
		section(.5, .062, -.045, .02, {
			crown: 1,
			keel: .7
		}),
		section(.62, .03, -.012, .03, {
			crown: 1,
			keel: .7
		})
	], carbon$1, { round: .2 });
	shell(s, -.655, -.505, slate$3, slate$3);
	shell(s, -.49, -.2, paint$3, paint$3);
	shell(s, -.186, .085, paint$3, ceramic$3);
	shell(s, .1, .36, paint$3, slate$3);
	shell(s, .374, .655, paint$3, ceramic$3);
	cockpit(s);
	s.pair(() => {
		s.greeble([
			-.36,
			.13,
			.024
		], [
			1,
			0,
			0
		], [
			0,
			1,
			0
		], [.4, .034], 13, 21, .03);
		s.greeble([
			.16,
			.122,
			.024
		], [
			1,
			0,
			0
		], [
			0,
			1,
			.1
		], [.3, .03], 10, 34, .026);
		s.pipe([
			[
				-.6,
				.138,
				.034
			],
			[
				-.42,
				.166,
				.028
			],
			[
				-.12,
				.17,
				.034
			],
			[
				.12,
				.158,
				.026
			],
			[
				.36,
				.122,
				.036
			],
			[
				.56,
				.08,
				.044
			]
		], .0085, copper$4);
		s.pipe([
			[
				-.52,
				.14,
				.008
			],
			[
				-.2,
				.16,
				.004
			],
			[
				.2,
				.146,
				.006
			],
			[
				.46,
				.096,
				.02
			]
		], .006, rubber$4);
		for (const x of [
			-.46,
			-.3,
			-.14,
			.02,
			.18,
			.34
		]) s.box([
			x,
			.158 - Math.max(0, x) * .12,
			.026
		], [
			.014,
			.03,
			.036
		], steel$4, { bevel: .003 });
		s.skin([
			section(-.47, .012, .052, .076, { y: .166 }),
			section(-.1, .018, .05, .08, { y: .178 }),
			section(.3, .014, .05, .074, { y: .14 }),
			section(.6, .006, .05, .064, { y: .082 })
		], ceramic$3);
		intake(s);
		s.pipe([
			[
				-.47,
				.118,
				.214
			],
			[
				-.34,
				.124,
				.224
			],
			[
				-.21,
				.126,
				.226
			]
		], .0052, light$4);
		s.box([
			.6,
			.074,
			.076
		], [
			.05,
			.018,
			.02
		], mech$4, { bevel: .004 });
		s.turned([
			.622,
			.076,
			.076
		], [
			1,
			.1,
			0
		], [[0, .009], [.008, .009]], lamp$3);
		s.box([
			-.24,
			.178,
			.045
		], [
			.4,
			.05,
			.06
		], mech$4, { bevel: .01 });
		for (const x of [
			-.38,
			-.24,
			-.1
		]) s.turned([
			x,
			.2,
			.045
		], [
			0,
			1,
			0
		], [
			[0, .028],
			[.012, .028],
			[.012, .018],
			[.002, .018]
		], (band) => band < 2 ? steel$4 : rubber$4, { caps: [steel$4, rubber$4] });
		s.bolts([
			-.42,
			.203,
			.064
		], [
			-.06,
			.203,
			.064
		], [
			0,
			1,
			0
		], 9, .006);
		s.bolts([
			-.42,
			.203,
			.026
		], [
			-.06,
			.203,
			.026
		], [
			0,
			1,
			0
		], 9, .006);
		s.truss([
			-.36,
			.15,
			.125
		], [
			-.36,
			.265,
			.128
		], .03, 2, .0075, steel$4);
		s.box([
			-.36,
			.272,
			.128
		], [
			.13,
			.014,
			.076
		], mech$4, { bevel: .005 });
		s.bolts([
			-.41,
			.28,
			.152
		], [
			-.31,
			.28,
			.152
		], [
			0,
			1,
			0
		], 4, .006);
		s.bolts([
			-.41,
			.28,
			.104
		], [
			-.31,
			.28,
			.104
		], [
			0,
			1,
			0
		], 4, .006);
		s.box([
			.13,
			.156,
			.166
		], [
			.12,
			.03,
			.05
		], mech$4, { bevel: .008 });
		s.bolts([
			.085,
			.172,
			.18
		], [
			.175,
			.17,
			.18
		], [
			0,
			1,
			0
		], 3, .006);
		s.hatch([
			-.345,
			.082,
			.2355
		], [
			1,
			0,
			0
		], [
			0,
			.17,
			1
		], [.12, .05], ceramic$3);
		s.vent([
			-.58,
			.075,
			.2135
		], [
			1,
			0,
			0
		], [
			-.17,
			.17,
			1
		], [.09, .055], 6);
		decals(s);
	});
	s.skin([
		section(-.63, .026, .19, .228, {
			crown: .7,
			keel: 1
		}),
		section(-.44, .034, .22, .268, {
			crown: .7,
			keel: 1
		}),
		section(-.2, .034, .235, .276, {
			crown: .7,
			keel: 1
		}),
		section(-.03, .022, .235, .262, {
			crown: .7,
			keel: 1
		})
	], slate$3);
	s.vent([
		-.4,
		0,
		.27
	], [
		1,
		0,
		0
	], [
		-.03,
		0,
		1
	], [.13, .036], 8);
	s.mark([
		-.22,
		0,
		.2775
	], [
		1,
		0,
		0
	], [
		0,
		0,
		1
	], [.1, .012], light$4);
	s.turned([
		-.11,
		0,
		.262
	], [
		0,
		0,
		1
	], [
		[0, .026],
		[.012, .026],
		[.024, .02],
		[.032, .008]
	], steel$4);
	s.rod([
		-.53,
		0,
		.24
	], [
		-.6,
		0,
		.375
	], .0042, steel$4);
	s.turned([
		-.6,
		0,
		.37
	], [
		-.45,
		0,
		1
	], [[0, .007], [.012, .007]], lamp$3, { sides: 6 });
	s.turned([
		-.53,
		0,
		.23
	], [
		0,
		0,
		1
	], [[0, .016], [.018, .013]], mech$4);
	s.mark([
		.6,
		0,
		.1165
	], [
		0,
		1,
		0
	], [
		.25,
		0,
		1
	], [.07, .024], amber$4);
	s.turned([
		-.655,
		0,
		.09
	], [
		-1,
		0,
		0
	], [
		[0, .118],
		[.012, .118],
		[.018, .11],
		[.018, .078],
		[.002, .07]
	], (band) => band < 3 ? steel$4 : rubber$4, {
		caps: [mech$4, rubber$4],
		squash: .86
	});
	s.boltRing([
		-.672,
		0,
		.09
	], [
		-1,
		0,
		0
	], .093, 12, .007, mech$4);
	for (const [y, z] of [
		[.075, .15],
		[-.075, .15],
		[.08, .03],
		[-.08, .03]
	]) s.turned([
		-.66,
		y,
		z
	], [
		-1,
		0,
		0
	], [[0, .013], [.02, .011]], copper$4);
	s.turned([
		.655,
		0,
		.052
	], [
		1,
		0,
		0
	], [
		[0, .052],
		[.01, .052],
		[.014, .046],
		[.014, .03],
		[.002, .026]
	], (band) => band < 3 ? steel$4 : rubber$4, {
		caps: [mech$4, rubber$4],
		squash: .84
	});
}
/** The Scout's three legs, down on the deck at `floor`. */
function scoutGear(s, floor) {
	landingLeg(s, [
		.42,
		0,
		-.045
	], [.46, 0], floor, .9);
	s.pair(() => landingLeg(s, [
		-.34,
		.1,
		-.07
	], [-.38, .2], floor));
}
/** Guide rods a module slides out on: hidden in its socket until the refit opens. */
function guideRods(s, at, axis, length, radius) {
	for (const point of at) {
		const inner = [
			point[0] - axis[0] * length,
			point[1] - axis[1] * length,
			point[2] - axis[2] * length
		];
		s.rod(inner, point, radius, steel$4);
		s.ring(inner, axis, radius * 1.25, radius * .4, copper$4);
	}
}
/** The port wing with `id` fitted. */
function scoutWing(s, id) {
	guideRods(s, [
		-.38,
		-.24,
		-.1
	].map((x) => [
		x,
		.215,
		.045
	]), [
		0,
		1,
		0
	], .09, .0125);
	if (id === "frame-gossamer") gossamerWing(s);
	else if (id === "frame-bastion") bastionWing(s);
	else surveyWing(s);
}
function wingShoe(s) {
	s.box([
		-.24,
		.222,
		.045
	], [
		.38,
		.028,
		.066
	], steel$4, { bevel: .008 });
	s.bolts([
		-.4,
		.23,
		.079
	], [
		-.08,
		.23,
		.079
	], [
		0,
		0,
		1
	], 8, .006, mech$4);
}
/** A two-tone delta: skin panels over a spar, a hinged flap, a lit leading edge and a tip pod. */
function surveyWing(s) {
	wingShoe(s);
	s.plate([
		[.03, .225],
		[-.33, .7],
		[-.47, .7],
		[-.4, .225]
	], "xy", .022, .062, slate$3, { bevel: .01 });
	s.rod([
		.045,
		.225,
		.042
	], [
		-.325,
		.71,
		.042
	], .014, steel$4);
	s.rod([
		.058,
		.232,
		.042
	], [
		-.318,
		.722,
		.042
	], .0062, light$4);
	s.plate([
		[-0, .245],
		[-.145, .435],
		[-.215, .435],
		[-.17, .245]
	], "xy", .06, .078, paint$3, { bevel: .005 });
	s.plate([
		[-.158, .45],
		[-.335, .685],
		[-.38, .685],
		[-.225, .45]
	], "xy", .06, .076, ceramic$3, { bevel: .005 });
	s.plate([
		[-.185, .245],
		[-.23, .435],
		[-.385, .435],
		[-.38, .245]
	], "xy", .06, .074, ceramic$3, { bevel: .005 });
	s.plate([
		[-.24, .45],
		[-.395, .685],
		[-.455, .685],
		[-.4, .45]
	], "xy", .06, .074, paint$3, { bevel: .005 });
	s.rod([
		-.412,
		.24,
		.045
	], [
		-.482,
		.68,
		.045
	], .011, mech$4);
	s.plate([
		[-.43, .25],
		[-.492, .655],
		[-.6, .655],
		[-.55, .25]
	], "xy", .03, .056, paint$3, { bevel: .008 });
	s.mark([
		-.55,
		.45,
		.0565
	], [
		-.13,
		1,
		0
	], [
		0,
		0,
		1
	], [.34, .016], amber$4);
	for (const y of [
		.31,
		.45,
		.59
	]) s.box([
		-.418 - (y - .24) * .16,
		y,
		.06
	], [
		.07,
		.016,
		.022
	], steel$4, { bevel: .004 });
	s.vent([
		-.29,
		.335,
		.075
	], [
		0,
		1,
		0
	], [
		0,
		0,
		1
	], [.1, .05], 7);
	s.hatch([
		-.325,
		.565,
		.0755
	], [
		.6,
		-.8,
		0
	], [
		0,
		0,
		1
	], [.075, .04], slate$3);
	stencilText(s, "07", [
		-.055,
		.318,
		.0785
	], [
		-.61,
		.79,
		0
	], [
		0,
		0,
		1
	], .055);
	s.bolts([
		-.03,
		.26,
		.078
	], [
		-.14,
		.41,
		.078
	], [
		0,
		0,
		1
	], 6, .0042);
	s.bolts([
		-.19,
		.47,
		.076
	], [
		-.32,
		.67,
		.076
	], [
		0,
		0,
		1
	], 6, .0042);
	for (const y of [
		.3,
		.42,
		.54,
		.64
	]) s.box([
		-.28 - (y - .3) * .36,
		y,
		.014
	], [
		.3 - (y - .3) * .36,
		.012,
		.02
	], mech$4, { bevel: .003 });
	tipPod(s, ceramic$3);
	s.plate([
		[-.4, .07],
		[-.62, .235],
		[-.68, .235],
		[-.62, .07]
	], "xz", .706, .724, paint$3, { bevel: .005 });
	s.rod([
		-.398,
		.715,
		.075
	], [
		-.618,
		.715,
		.236
	], .006, steel$4);
	s.mark([
		-.6,
		.7242,
		.19
	], [
		1,
		0,
		0
	], [
		0,
		1,
		0
	], [.07, .016], amber$4);
}
function tipPod(s, material) {
	s.turned([
		-.68,
		.715,
		.045
	], [
		1,
		0,
		0
	], [
		[0, .02],
		[.02, .03],
		[.1, .034],
		[.105, .029],
		[.12, .029],
		[.125, .036],
		[.27, .036],
		[.275, .03],
		[.29, .03],
		[.295, .034],
		[.36, .022],
		[.39, .01]
	], (band) => band === 2 || band === 3 || band === 7 || band === 8 ? steel$4 : band > 9 ? light$4 : material, { caps: [mech$4, light$4] });
}
/** Stacked slabs on a thick box, with a ram bar along the front and a skirt at the tip. */
function bastionWing(s) {
	wingShoe(s);
	s.plate([
		[.02, .225],
		[-.3, .66],
		[-.6, .66],
		[-.56, .225]
	], "xy", -.012, .075, mech$4, { bevel: .014 });
	s.rod([
		.075,
		.225,
		.034
	], [
		-.275,
		.695,
		.034
	], .03, steel$4);
	for (const t of [
		.12,
		.4,
		.68,
		.92
	]) {
		const x = .075 - .35 * t;
		const y = .225 + .47 * t;
		s.ring([
			x,
			y,
			.034
		], [
			-.35,
			.47,
			0
		], .031, .006, amber$4);
	}
	const slabs = [
		[
			[
				[-.02, .24],
				[-.135, .395],
				[-.29, .395],
				[-.265, .24]
			],
			ceramic$3,
			.135
		],
		[
			[
				[-.15, .41],
				[-.255, .55],
				[-.4, .55],
				[-.32, .41]
			],
			paint$3,
			.126
		],
		[
			[
				[-.268, .565],
				[-.325, .645],
				[-.47, .645],
				[-.42, .565]
			],
			ceramic$3,
			.118
		],
		[
			[
				[-.285, .24],
				[-.31, .395],
				[-.42, .395],
				[-.42, .24]
			],
			paint$3,
			.122
		],
		[
			[
				[-.335, .41],
				[-.415, .55],
				[-.54, .55],
				[-.5, .41]
			],
			ceramic$3,
			.114
		],
		[
			[
				[-.44, .24],
				[-.44, .395],
				[-.555, .395],
				[-.545, .24]
			],
			slate$3,
			.112
		]
	];
	for (const [outline, material, top] of slabs) {
		s.plate(outline, "xy", .07, top, material, { bevel: .014 });
		for (const [x, y] of outline) {
			const cx = outline.reduce((sum, p) => sum + p[0], 0) / 4;
			const cy = outline.reduce((sum, p) => sum + p[1], 0) / 4;
			const at = [
				x + (cx - x) * .3,
				y + (cy - y) * .3,
				top
			];
			s.bolts(at, at, [
				0,
				0,
				1
			], 1, .0095, mech$4);
		}
	}
	s.hazard([
		-.5,
		.318,
		.1125
	], [
		0,
		1,
		0
	], [
		0,
		0,
		1
	], [.13, .05], 5);
	stencilText(s, "07", [
		-.1,
		.27,
		.1355
	], [
		-.3,
		.95,
		0
	], [
		0,
		0,
		1
	], .07, rubber$4);
	s.plate([
		[-.27, 0],
		[-.33, .15],
		[-.6, .17],
		[-.66, 0],
		[-.6, -.06],
		[-.34, -.06]
	], "xz", .685, .735, ceramic$3, {
		bevel: .014,
		edge: steel$4
	});
	s.plate([
		[-.36, .02],
		[-.385, .115],
		[-.55, .13],
		[-.59, .02]
	], "xz", .735, .748, paint$3, { bevel: .005 });
	s.bolts([
		-.34,
		.735,
		.07
	], [
		-.34,
		.735,
		-.02
	], [
		0,
		1,
		0
	], 3, .008, mech$4);
	s.bolts([
		-.62,
		.735,
		.05
	], [
		-.62,
		.735,
		-.02
	], [
		0,
		1,
		0
	], 3, .008, mech$4);
	s.mark([
		-.47,
		.7485,
		.045
	], [
		1,
		0,
		0
	], [
		0,
		1,
		0
	], [.16, .014], light$4);
}
/** An open lattice: spars and ribs with gold film stretched between them. */
function gossamerWing(s) {
	wingShoe(s);
	const lead = (t) => [
		.03 - .39 * t,
		.23 + .47 * t,
		.045
	];
	const mid = (t) => [
		-.24 - .21 * t,
		.23 + .47 * t,
		.05
	];
	const tail = (t) => [
		-.42 - .17 * t,
		.23 + .47 * t,
		.045
	];
	s.truss(lead(0), lead(1), .016, 9, .0052, steel$4);
	s.rod(tail(0), tail(1), .008, ceramic$3);
	s.rod(mid(0), mid(1), .0095, ceramic$3);
	s.rod([
		.052,
		.236,
		.047
	], [
		-.342,
		.71,
		.047
	], .0055, light$4);
	const stations = [
		.06,
		.3,
		.54,
		.78,
		1
	];
	for (const [index, t] of stations.entries()) {
		s.rod(lead(t), tail(t), .0065, index % 2 === 0 ? steel$4 : ceramic$3);
		s.ring(mid(t), [
			0,
			1,
			0
		], .011, .004, amber$4);
		const next = stations[index + 1];
		if (next !== void 0) {
			const film = (a, b, c, d, material) => {
				const cx = (a[0] + b[0] + c[0] + d[0]) / 4;
				const cy = (a[1] + b[1] + c[1] + d[1]) / 4;
				s.plate([
					a,
					b,
					c,
					d
				].map((p) => [cx + (p[0] - cx) * .88, cy + (p[1] - cy) * .86]), "xy", .043, .049, material, { bevel: .0015 });
			};
			film(lead(t), lead(next), mid(next), mid(t), index % 2 === 0 ? HERO.foil : paint$3);
			film(mid(t), mid(next), tail(next), tail(t), index % 2 === 0 ? paint$3 : HERO.foil);
			s.rod(mid(t), lead(next), .0032, steel$4);
			s.rod(mid(next), tail(t), .0032, steel$4);
		}
	}
	s.rod([
		-.36,
		.71,
		.045
	], [
		-.66,
		.725,
		.33
	], .0062, steel$4);
	s.rod([
		-.58,
		.71,
		.045
	], [
		-.66,
		.725,
		.33
	], .005, steel$4);
	s.plate([
		[-.42, .075],
		[-.628, .272],
		[-.652, .272],
		[-.575, .075]
	], "xz", .712, .717, paint$3, { bevel: .0015 });
	s.turned([
		-.66,
		.714,
		.045
	], [
		1,
		0,
		0
	], [
		[0, .008],
		[.05, .014],
		[.25, .014],
		[.36, .004]
	], ceramic$3, { caps: [light$4, light$4] });
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/haulerHero.ts
const HAULER_SCALE = .84;
/** Where each module meets the chassis, in outline units. */
const HAULER_MOUNT = {
	engine: [
		-.63,
		.85,
		.13
	],
	sponson: [
		-.3,
		.88,
		.12
	],
	laser: [
		.16,
		.69,
		.285
	],
	towRig: [
		-.79,
		0,
		.17
	]
};
const { paint: paint$2, ceramic: ceramic$2, steel: steel$3, mech: mech$3, glass: glass$1, light: light$3, rubber: rubber$3, copper: copper$3, amber: amber$3, slate: slate$2, lamp: lamp$2, foil: foil$3, hot: hot$1 } = HERO;
const FORE$3 = [
	1,
	0,
	0
];
const PORT$1 = [
	0,
	1,
	0
];
const UP$3 = [
	0,
	0,
	1
];
/** Armour over a prong from `x0` to `x1`; the next one leaves a dark gap. */
function prongShell(s, x0, x1, material, crown) {
	const at = (x, shrink) => {
		const t = Math.max(0, (x - .5) / .4);
		return section(x, .155 - .05 * t * t - shrink, .03 + shrink * .5, .275 - .075 * t - shrink, {
			y: .69 - .045 * t,
			crown: .62,
			keel: .8,
			waist: .42,
			ridge: .02
		});
	};
	s.skin([
		at(x0, .014),
		at(x0 + .012, 0),
		at((x0 + x1) / 2, 0),
		at(x1 - .012, 0),
		at(x1, .014)
	], (_, side) => side === 3 || side === 4 ? crown : side === 8 ? mech$3 : material, { caps: [mech$3, mech$3] });
}
function prong(s) {
	s.box([
		.2,
		.69,
		.14
	], [
		1.26,
		.2,
		.17
	], mech$3, { bevel: .02 });
	s.box([
		.1,
		.69,
		.02
	], [
		1,
		.2,
		.07
	], slate$2, { bevel: .02 });
	prongShell(s, -.46, -.15, slate$2, slate$2);
	prongShell(s, -.13, .27, paint$2, ceramic$2);
	prongShell(s, .29, .52, paint$2, paint$2);
	prongShell(s, .54, .74, ceramic$2, ceramic$2);
	prongShell(s, .755, .86, amber$3, amber$3);
	s.box([
		.885,
		.642,
		.11
	], [
		.05,
		.2,
		.12
	], steel$3, { bevel: .018 });
	s.hazard([
		.8,
		.647,
		.2095
	], PORT$1, [
		.18,
		0,
		1
	], [.12, .05], 5);
	for (const y of [
		.59,
		.642,
		.694
	]) s.turned([
		.908,
		y,
		.118
	], FORE$3, [
		[0, .018],
		[.01, .018],
		[.012, .012]
	], mech$3, {
		sides: 10,
		caps: [mech$3, lamp$2]
	});
	s.box([
		.42,
		.527,
		.12
	], [
		.62,
		.02,
		.075
	], steel$3, { bevel: .006 });
	s.box([
		.42,
		.514,
		.122
	], [
		.56,
		.01,
		.014
	], light$3, { bevel: .003 });
	for (let k = 0; k < 7; k++) s.box([
		.16 + k * .087,
		.512,
		.12
	], [
		.02,
		.026,
		.1
	], mech$3, { bevel: .004 });
	s.pipe([
		[
			-.1,
			.846,
			.05
		],
		[
			.12,
			.852,
			.046
		],
		[
			.4,
			.85,
			.05
		],
		[
			.62,
			.818,
			.056
		]
	], .012, copper$3);
	s.pipe([
		[
			-.1,
			.84,
			.024
		],
		[
			.2,
			.844,
			.02
		],
		[
			.56,
			.822,
			.028
		]
	], .009, rubber$3);
	for (const x of [
		0,
		.18,
		.36,
		.54
	]) s.box([
		x,
		.84,
		.036
	], [
		.02,
		.036,
		.058
	], steel$3, { bevel: .004 });
	s.vent([
		.405,
		.846,
		.135
	], FORE$3, PORT$1, [.13, .05], 8);
	stencilText(s, "GR-24", [
		.22,
		.8465,
		.165
	], [
		-1,
		0,
		0
	], PORT$1, .05);
	s.box([
		.41,
		.755,
		.274
	], [
		.17,
		.014,
		.012
	], light$3, { bevel: .003 });
	s.hatch([
		.41,
		.68,
		.279
	], FORE$3, UP$3, [.12, .07], ceramic$2);
	s.hatch([
		-.3,
		.69,
		.281
	], FORE$3, UP$3, [.16, .09], paint$2);
	s.vent([
		.64,
		.675,
		.262
	], FORE$3, [
		.18,
		0,
		1
	], [.12, .09], 7);
	for (const x of [0, .31]) s.ring([
		x,
		.6,
		.272
	], FORE$3, .02, .0055, steel$3, { segments: 10 });
	s.box([
		.16,
		.69,
		.279
	], [
		.16,
		.13,
		.02
	], mech$3, { bevel: .006 });
	s.bolts([
		.1,
		.742,
		.289
	], [
		.22,
		.742,
		.289
	], UP$3, 4, .008);
	s.bolts([
		.1,
		.638,
		.289
	], [
		.22,
		.638,
		.289
	], UP$3, 4, .008);
}
/** Truss outrigger from the centre hull to the prong and sponson shoe. */
function outrigger(s) {
	for (const x of [-.18, -.42]) s.truss([
		x,
		.36,
		.13
	], [
		x,
		.56,
		.14
	], .045, 3, .011, steel$3);
	s.pipe([
		[
			-.3,
			.38,
			.2
		],
		[
			-.3,
			.47,
			.235
		],
		[
			-.3,
			.58,
			.2
		]
	], .017, rubber$3, 8);
	s.pipe([
		[
			-.35,
			.38,
			.2
		],
		[
			-.35,
			.47,
			.228
		],
		[
			-.35,
			.58,
			.2
		]
	], .012, copper$3, 8);
	s.box([
		-.3,
		.845,
		.12
	], [
		.44,
		.05,
		.13
	], mech$3, { bevel: .014 });
	for (const x of [-.42, -.18]) s.turned([
		x,
		.868,
		.12
	], PORT$1, [
		[0, .036],
		[.012, .036],
		[.012, .022],
		[.001, .022]
	], (band) => band < 2 ? steel$3 : rubber$3, {
		sides: 14,
		caps: [steel$3, rubber$3]
	});
	s.bolts([
		-.48,
		.87,
		.165
	], [
		-.12,
		.87,
		.165
	], PORT$1, 7, .008);
	s.bolts([
		-.48,
		.87,
		.075
	], [
		-.12,
		.87,
		.075
	], PORT$1, 7, .008);
	s.box([
		-.53,
		.8,
		.13
	], [
		.16,
		.2,
		.2
	], slate$2, { bevel: .03 });
	s.turned([
		-.605,
		.85,
		.13
	], [
		-1,
		0,
		0
	], [
		[0, .125],
		[.016, .125],
		[.022, .115],
		[.022, .085],
		[.002, .075]
	], (band) => band < 3 ? steel$3 : rubber$3, {
		sides: 20,
		caps: [mech$3, rubber$3]
	});
	s.boltRing([
		-.626,
		.85,
		.13
	], [
		-1,
		0,
		0
	], .1, 12, .008, mech$3);
	s.greeble([
		-.53,
		.79,
		.23
	], FORE$3, UP$3, [.12, .14], 6, 51, .03);
}
function bridge(s) {
	s.skin([
		section(-.27, .2, .18, .3, {
			crown: .7,
			keel: 1,
			ridge: 0
		}),
		section(-.24, .22, .18, .335, {
			crown: .7,
			keel: 1,
			ridge: 0
		}),
		section(-.1, .215, .18, .345, {
			crown: .7,
			keel: 1,
			ridge: 0
		}),
		section(-.075, .2, .18, .335, {
			crown: .7,
			keel: 1,
			ridge: 0
		})
	], (_, side) => side === 3 || side === 4 ? ceramic$2 : paint$2, { caps: [mech$3, mech$3] });
	s.skin([
		section(-.09, .19, .19, .33, {
			crown: .68,
			keel: 1,
			waist: .4,
			ridge: 0
		}),
		section(.03, .155, .17, .265, {
			crown: .66,
			keel: 1,
			waist: .4,
			ridge: 0
		}),
		section(.085, .115, .155, .185, {
			crown: .7,
			keel: 1,
			waist: .4,
			ridge: 0
		})
	], glass$1);
	const frame = (x, half, z0, z1, grow) => section(x, half + grow, z0 - grow, z1 + grow, {
		crown: .68,
		keel: 1,
		waist: .4,
		ridge: 0
	});
	for (const [x, half, z1] of [[
		-.082,
		.189,
		.3275
	], [
		.028,
		.156,
		.267
	]]) s.skin([
		frame(x - .01, half, .18, z1, .002),
		frame(x - .007, half, .18, z1, .008),
		frame(x + .007, half, .18, z1, .008),
		frame(x + .01, half, .18, z1, .002)
	], steel$3);
	for (const y of [
		-.62,
		-.21,
		.21,
		.62
	]) s.pipe([
		[
			-.082,
			y * .2,
			.331
		],
		[
			.028,
			y * .165,
			.27
		],
		[
			.086,
			y * .125,
			.188
		]
	], .006, steel$3, 6, 3);
	s.box([
		-.09,
		0,
		.352
	], [
		.03,
		.27,
		.022
	], mech$3, { bevel: .006 });
	for (const y of [
		-.1,
		-.035,
		.035,
		.1
	]) s.turned([
		-.074,
		y,
		.353
	], FORE$3, [[0, .013], [.008, .013]], lamp$2, { sides: 10 });
	s.hatch([
		-.18,
		0,
		.3415
	], PORT$1, UP$3, [.12, .07], amber$3);
	s.rod([
		-.24,
		.12,
		.31
	], [
		-.29,
		.13,
		.52
	], .005, steel$3, 6);
	s.turned([
		-.29,
		.13,
		.515
	], UP$3, [[0, .009], [.014, .007]], lamp$2, { sides: 6 });
	s.turned([
		-.215,
		-.12,
		.31
	], UP$3, [
		[0, .045],
		[.016, .05],
		[.032, .036],
		[.042, .01]
	], ceramic$2, { sides: 14 });
	s.pair(() => {
		s.vent([
			-.17,
			.2215,
			.255
		], FORE$3, PORT$1, [.09, .05], 6);
		s.box([
			-.02,
			.18,
			.165
		], [
			.16,
			.05,
			.04
		], slate$2, { bevel: .01 });
	});
}
/** The open deck behind the bridge: ribs, tie rails and three strapped containers. */
function cargoDeck(s) {
	s.box([
		-.5,
		0,
		.185
	], [
		.42,
		.56,
		.03
	], mech$3, { bevel: .006 });
	s.pair(() => {
		s.box([
			-.5,
			.29,
			.225
		], [
			.44,
			.03,
			.08
		], paint$2, { bevel: .008 });
		s.hazard([
			-.5,
			.29,
			.2655
		], FORE$3, UP$3, [.36, .022], 14);
		s.bolts([
			-.68,
			.3055,
			.24
		], [
			-.32,
			.3055,
			.24
		], PORT$1, 8, .0065);
	});
	for (const [k, y] of [
		-.182,
		0,
		.182
	].entries()) {
		const body = [
			slate$2,
			ceramic$2,
			slate$2
		][k];
		s.box([
			-.5,
			y,
			.262
		], [
			.36,
			.158,
			.125
		], body, { bevel: .012 });
		for (const x of [
			-.62,
			-.5,
			-.38
		]) s.box([
			x,
			y,
			.263
		], [
			.022,
			.164,
			.13
		], steel$3, { bevel: .004 });
		s.mark([
			-.56,
			y,
			.3255
		], FORE$3, UP$3, [.07, .07], k === 1 ? amber$3 : paint$2);
		s.box([
			-.44,
			y,
			.326
		], [
			.05,
			.03,
			.008
		], light$3, { bevel: .002 });
	}
}
function haulerCore(s) {
	s.skin([
		section(-.77, .26, -.02, .16, {
			crown: .94,
			keel: .8
		}),
		section(-.7, .33, -.05, .19, {
			crown: .94,
			keel: .8
		}),
		section(-.16, .34, -.05, .19, {
			crown: .94,
			keel: .8
		}),
		section(0, .24, -.03, .17, {
			crown: .94,
			keel: .8
		}),
		section(.08, .14, 0, .13, {
			crown: .94,
			keel: .8
		})
	], mech$3);
	s.skin([
		section(-.68, .2, -.105, -.02, {
			crown: 1,
			keel: .8
		}),
		section(-.6, .27, -.12, -.02, {
			crown: 1,
			keel: .8
		}),
		section(-.14, .26, -.12, -.02, {
			crown: 1,
			keel: .8
		}),
		section(.02, .14, -.07, -.01, {
			crown: 1,
			keel: .8
		})
	], slate$2);
	s.pair(() => {
		for (const [x0, x1, material] of [
			[
				-.72,
				-.53,
				paint$2
			],
			[
				-.515,
				-.31,
				ceramic$2
			],
			[
				-.295,
				-.12,
				paint$2
			]
		]) s.plate([
			[x0, 0],
			[x0 + .02, .17],
			[x1 - .02, .17],
			[x1, 0]
		], "xz", .325, .362, material, { bevel: .012 });
		s.plate([
			[-.1, .33],
			[.05, .175],
			[.08, .16],
			[-.02, .17],
			[-.1, .22]
		], "xy", .02, .165, paint$2, { bevel: .012 });
		s.vent([
			-.63,
			.3625,
			.085
		], FORE$3, PORT$1, [.11, .07], 7);
		s.hatch([
			-.21,
			.3625,
			.085
		], FORE$3, PORT$1, [.09, .07], slate$2);
		prong(s);
		outrigger(s);
		s.greeble([
			-.05,
			.4,
			.12
		], FORE$3, UP$3, [.2, .1], 8, 77, .04);
		s.box([
			-.04,
			.44,
			.1
		], [
			.22,
			.24,
			.06
		], mech$3, { bevel: .012 });
	});
	stencilText(s, "GR-24", [
		-.31,
		-.3625,
		.12
	], FORE$3, [
		0,
		-1,
		0
	], .045, rubber$3);
	cargoDeck(s);
	bridge(s);
	s.box([
		.11,
		0,
		.075
	], [
		.06,
		.32,
		.12
	], steel$3, { bevel: .012 });
	s.bolts([
		.14,
		-.13,
		.115
	], [
		.14,
		.13,
		.115
	], FORE$3, 6, .008, mech$3);
	s.bolts([
		.14,
		-.13,
		.035
	], [
		.14,
		.13,
		.035
	], FORE$3, 6, .008, mech$3);
	s.box([
		-.775,
		0,
		.16
	], [
		.03,
		.56,
		.17
	], slate$2, { bevel: .01 });
	s.pair(() => {
		for (const y of [.1, .2]) s.turned([
			-.785,
			y,
			.17
		], [
			-1,
			0,
			0
		], [
			[0, .026],
			[.009, .026],
			[.009, .016],
			[.001, .016]
		], (band) => band < 2 ? steel$3 : rubber$3, {
			sides: 12,
			caps: [steel$3, rubber$3]
		});
		s.turned([
			-.785,
			.25,
			.12
		], [
			-1,
			0,
			0
		], [[0, .015], [.012, .015]], lamp$2, { sides: 10 });
		s.rod([
			-.785,
			.25,
			.2
		], [
			-.8,
			.25,
			.2
		], .012, copper$3);
	});
}
/** The Hauler's four legs, down on the deck at `floor`. */
function haulerGear(s, floor) {
	s.pair(() => {
		landingLeg(s, [
			.44,
			.69,
			-.02
		], [.48, .72], floor, 1.35);
		landingLeg(s, [
			-.44,
			.6,
			0
		], [-.48, .66], floor, 1.35);
	});
}
/** The port sponson with `id` fitted, in outline units about its shoe. */
function haulerSponson(s, id) {
	s.box([
		0,
		.004,
		0
	], [
		.4,
		.024,
		.12
	], steel$3, { bevel: .008 });
	for (const x of [-.12, .12]) s.rod([
		x,
		-.05,
		0
	], [
		x,
		0,
		0
	], .017, copper$3);
	if (id === "frame-bastion") bastionSponson(s);
	else if (id === "frame-gossamer") gossamerSponson(s);
	else surveySponson(s);
}
/** A plated pod with an inspection walkway and a lit gutter. */
function surveySponson(s) {
	const ring = (x, half, z0, z1) => section(x, half, z0, z1, {
		y: .115,
		crown: .5,
		keel: .6,
		waist: .45,
		ridge: 0
	});
	s.skin([
		ring(-.3, .05, -.05, .05),
		ring(-.24, .088, -.09, .088),
		ring(-.085, .098, -.1, .1),
		ring(-.072, .09, -.09, .09)
	], (_, side) => side === 3 || side === 4 ? ceramic$2 : paint$2, { caps: [mech$3, mech$3] });
	s.skin([
		ring(-.06, .09, -.09, .09),
		ring(-.047, .1, -.1, .102),
		ring(.14, .094, -.094, .094),
		ring(.153, .084, -.084, .084)
	], (_, side) => side === 3 || side === 4 ? paint$2 : ceramic$2, { caps: [mech$3, mech$3] });
	s.skin([
		ring(.165, .084, -.084, .084),
		ring(.175, .09, -.09, .088),
		ring(.26, .066, -.066, .05),
		ring(.32, .025, -.03, 0)
	], paint$2, { caps: [mech$3, light$3] });
	s.vent([
		.045,
		.115,
		.099
	], FORE$3, UP$3, [.12, .07], 7);
	s.hatch([
		-.16,
		.115,
		.0985
	], FORE$3, UP$3, [.09, .06], slate$2);
	s.hazard([
		.05,
		.2125,
		-.01
	], FORE$3, PORT$1, [.13, .03], 7);
	s.pipe([
		[
			-.24,
			.21,
			.03
		],
		[
			-.1,
			.223,
			.034
		],
		[
			.16,
			.216,
			.03
		]
	], .007, light$3, 6);
	s.pipe([
		[
			-.24,
			.2,
			-.06
		],
		[
			0,
			.206,
			-.07
		],
		[
			.18,
			.196,
			-.06
		]
	], .011, copper$3);
	s.box([
		-.3,
		.115,
		0
	], [
		.03,
		.06,
		.06
	], steel$3, { bevel: .01 });
}
/** Stacked slabs, a full-height side skirt and a wedge ram on the bow. */
function bastionSponson(s) {
	s.box([
		-.02,
		.1,
		-.01
	], [
		.54,
		.19,
		.2
	], mech$3, { bevel: .03 });
	for (const [k, x] of [
		-.2,
		-.02,
		.16
	].entries()) {
		s.box([
			x,
			.095,
			.112 + k % 2 * .014
		], [
			.166,
			.21,
			.052
		], k % 2 === 0 ? ceramic$2 : paint$2, { bevel: .018 });
		for (const [dx, dy] of [
			[-.056, -.075],
			[.056, -.075],
			[.056, .075],
			[-.056, .075]
		]) {
			const at = [
				x + dx,
				.095 + dy,
				.138 + k % 2 * .014
			];
			s.bolts(at, at, UP$3, 1, .012, mech$3);
		}
	}
	s.plate([
		[-.32, -.02],
		[-.28, .13],
		[.2, .15],
		[.3, .05],
		[.26, -.11],
		[-.26, -.12]
	], "xz", .215, .26, ceramic$2, {
		bevel: .016,
		edge: steel$3
	});
	s.plate([
		[-.22, 0],
		[-.2, .09],
		[.14, .1],
		[.2, .04],
		[.17, -.06],
		[-.18, -.07]
	], "xz", .26, .276, paint$2, { bevel: .008 });
	s.bolts([
		-.25,
		.26,
		.09
	], [
		-.25,
		.26,
		-.08
	], PORT$1, 3, .012, mech$3);
	s.bolts([
		.235,
		.26,
		.08
	], [
		.235,
		.26,
		-.08
	], PORT$1, 3, .012, mech$3);
	s.mark([
		-.02,
		.2765,
		.02
	], FORE$3, PORT$1, [.26, .022], light$3);
	s.skin([
		section(.25, .13, -.11, .14, {
			y: .1,
			crown: .9,
			keel: .9
		}),
		section(.36, .11, -.08, .08, {
			y: .1,
			crown: .9,
			keel: .9
		}),
		section(.43, .09, -.05, -.01, {
			y: .1,
			crown: .95,
			keel: .95
		})
	], steel$3);
	s.hazard([
		.32,
		.1,
		.1115
	], PORT$1, [
		.55,
		0,
		1
	], [.17, .07], 5);
}
/** A bare space frame with foil blankets and a long fuel sphere cage. */
function gossamerSponson(s) {
	const nodes = [
		-.28,
		-.14,
		0,
		.14,
		.28
	];
	const chord = (x, k) => {
		const pinch = 1 - .75 * (Math.abs(x) / .28) ** 3;
		return [
			[
				x,
				.02 + .02 * (1 - pinch),
				.085 * pinch
			],
			[
				x,
				.21 * pinch + .05 * (1 - pinch),
				.055 * pinch
			],
			[
				x,
				.21 * pinch + .05 * (1 - pinch),
				-.06 * pinch
			],
			[
				x,
				.02 + .02 * (1 - pinch),
				-.085 * pinch
			]
		][k];
	};
	for (const [i, x] of nodes.entries()) for (let k = 0; k < 4; k++) {
		s.rod(chord(x, k), chord(x, (k + 1) % 4), .0075, i % 2 === 0 ? steel$3 : ceramic$2, 7);
		const next = nodes[i + 1];
		if (next !== void 0) {
			s.rod(chord(x, k), chord(next, k), .0095, ceramic$2, 8);
			s.rod(chord(x, k), chord(next, (k + 1) % 4), .0045, steel$3, 5);
		}
	}
	for (const [x, r, material] of [
		[
			-.15,
			.058,
			foil$3
		],
		[
			0,
			.066,
			foil$3
		],
		[
			.15,
			.058,
			foil$3
		]
	]) {
		s.turned([
			x - r,
			.115,
			0
		], FORE$3, [
			[0, r * .3],
			[r * .3, r * .75],
			[r * .7, r * .96],
			[r, r],
			[r * 1.3, r * .96],
			[r * 1.7, r * .75],
			[r * 2, r * .3]
		], material, { sides: 14 });
		s.ring([
			x,
			.115,
			0
		], FORE$3, r + .003, .005, amber$3, { segments: 16 });
	}
	s.rod([
		-.28,
		.05,
		0
	], [
		.28,
		.05,
		0
	], .009, copper$3);
	s.rod(chord(-.14, 1), chord(.14, 1), .012, light$3, 6);
	s.rod([
		.28,
		.05,
		0
	], [
		.42,
		.07,
		.03
	], .0055, steel$3, 6);
	s.turned([
		.415,
		.069,
		.029
	], [
		.95,
		.14,
		.2
	], [[0, .011], [.02, .005]], light$3, { sides: 8 });
}
/** The tool in the bay between the prongs, in outline units. */
function haulerTool(s, id) {
	s.box([
		.16,
		0,
		.075
	], [
		.036,
		.34,
		.15
	], steel$3, { bevel: .01 });
	s.bolts([
		.178,
		-.14,
		.13
	], [
		.178,
		.14,
		.13
	], FORE$3, 5, .008, mech$3);
	if (id === "boost_coupling") boostCoupling(s);
	else if (id === "tow_cable") towCable(s);
	else resourceTap(s);
}
/** Two foil-wrapped boost tanks yoked to a docking collar. */
function boostCoupling(s) {
	s.pair(() => {
		s.turned([
			.18,
			.115,
			.085
		], FORE$3, [
			[0, .05],
			[.03, .085],
			[.3, .085],
			[.34, .05]
		], foil$3, { sides: 18 });
		for (const x of [
			.24,
			.35,
			.46
		]) s.ring([
			x,
			.115,
			.085
		], FORE$3, .088, .008, mech$3, { segments: 18 });
		s.pipe([
			[
				.52,
				.115,
				.085
			],
			[
				.58,
				.1,
				.1
			],
			[
				.62,
				.06,
				.09
			]
		], .018, copper$3, 8);
		s.rod([
			.2,
			.2,
			.05
		], [
			.66,
			.115,
			.05
		], .013, steel$3);
	});
	s.box([
		.36,
		0,
		.17
	], [
		.3,
		.07,
		.05
	], paint$2, { bevel: .012 });
	s.vent([
		.36,
		0,
		.1955
	], FORE$3, UP$3, [.2, .05], 10);
	s.turned([
		.6,
		0,
		.085
	], FORE$3, [
		[0, .07],
		[.03, .1],
		[.09, .15],
		[.16, .18],
		[.175, .18],
		[.175, .16],
		[.1, .12],
		[.05, .06]
	], (band) => band < 3 ? paint$2 : band < 5 ? steel$3 : mech$3, {
		sides: 20,
		caps: [mech$3, hot$1]
	});
	for (let k = 0; k < 6; k++) {
		const angle = (k + .5) / 6 * Math.PI * 2;
		s.within({
			at: [
				.755,
				0,
				.085
			],
			turn: [
				0,
				0,
				angle * 180 / Math.PI
			]
		}, () => {
			s.box([
				0,
				0,
				.185
			], [
				.07,
				.036,
				.022
			], amber$3, { bevel: .005 });
			s.box([
				.045,
				0,
				.176
			], [
				.03,
				.026,
				.026
			], steel$3, { bevel: .004 });
		});
	}
}
/** A winch drum in a cage, a braced arm and a two-finger clamp. */
function towCable(s) {
	s.pair(() => {
		s.plate([
			[.18, 0],
			[.18, .15],
			[.26, .2],
			[.38, .2],
			[.44, .1],
			[.4, 0]
		], "xz", .17, .19, paint$2, {
			bevel: .006,
			edge: steel$3
		});
		s.bolts([
			.31,
			.19,
			.1
		], [
			.31,
			.19,
			.1
		], PORT$1, 1, .03);
		s.boltRing([
			.31,
			.19,
			.1
		], PORT$1, .05, 6, .008, amber$3);
	});
	s.turned([
		.31,
		-.165,
		.1
	], PORT$1, [
		[0, .085],
		[.015, .085],
		[.016, .05],
		...Array.from({ length: 11 }, (_, k) => [[.02 + k * .026, .05], [.033 + k * .026, .064]]).flat(),
		[.314, .05],
		[.315, .085],
		[.33, .085]
	], (band) => band < 3 || band > 23 ? steel$3 : copper$3, { sides: 18 });
	s.box([
		.32,
		0,
		.206
	], [
		.1,
		.36,
		.02
	], ceramic$2, { bevel: .006 });
	s.truss([
		.4,
		0,
		.08
	], [
		.66,
		0,
		.08
	], .034, 4, .0085, steel$3);
	s.turned([
		.65,
		0,
		.08
	], FORE$3, [
		[0, .05],
		[.03, .062],
		[.06, .05]
	], amber$3, { sides: 12 });
	s.pair(() => {
		s.plate([
			[.67, .025],
			[.72, .14],
			[.83, .18],
			[.94, .12],
			[.93, .085],
			[.84, .13],
			[.76, .1],
			[.72, .01]
		], "xy", .06, .1, steel$3, { bevel: .008 });
		s.rod([
			.655,
			.085,
			.08
		], [
			.78,
			.145,
			.08
		], .013, mech$3);
		s.box([
			.925,
			.1,
			.08
		], [
			.05,
			.03,
			.056
		], light$3, { bevel: .008 });
	});
}
/** A drill head: a geared motor, a stepped auger with carbide flights and a coolant jacket. */
function resourceTap(s) {
	s.box([
		.27,
		0,
		.09
	], [
		.19,
		.3,
		.17
	], ceramic$2, { bevel: .024 });
	s.vent([
		.27,
		0,
		.1755
	], PORT$1, UP$3, [.2, .11], 9);
	s.pair(() => {
		s.turned([
			.2,
			.185,
			.08
		], FORE$3, [
			[0, .03],
			[.02, .045],
			[.18, .045],
			[.2, .03]
		], paint$2, { sides: 14 });
		s.pipe([
			[
				.4,
				.185,
				.08
			],
			[
				.46,
				.17,
				.1
			],
			[
				.47,
				.1,
				.1
			]
		], .013, rubber$3, 8);
	});
	s.turned([
		.36,
		0,
		.09
	], FORE$3, [
		[0, .115],
		[.02, .125],
		[.06, .125],
		[.09, .1]
	], amber$3, { sides: 18 });
	s.boltRing([
		.45,
		0,
		.09
	], FORE$3, .085, 8, .01, mech$3);
	s.turned([
		.44,
		0,
		.09
	], FORE$3, [
		[0, .07],
		[.12, .066],
		[.3, .046],
		[.44, .026],
		[.52, .003]
	], steel$3, { sides: 14 });
	const flights = 34;
	for (let k = 0; k < flights; k++) {
		const t = k / flights;
		const reach = .125 * (1 - t) + .02;
		s.within({
			at: [
				.47 + t * .44,
				0,
				.09
			],
			turn: [
				0,
				0,
				k * 38
			]
		}, () => {
			s.box([
				0,
				0,
				reach * .62
			], [
				.018,
				reach * .62,
				reach * .7
			], k % 3 === 0 ? copper$3 : steel$3, { bevel: .004 });
		});
	}
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/modules.ts
const { paint: paint$1, ceramic: ceramic$1, steel: steel$2, mech: mech$2, glass, hot, light: light$2, rubber: rubber$2, copper: copper$2, amber: amber$2, slate: slate$1, foil: foil$2, heat: heat$1, bore } = HERO;
const AFT$1 = [
	-1,
	0,
	0
];
const FORE$2 = [
	1,
	0,
	0
];
const UP$2 = [
	0,
	0,
	1
];
/**
* A thrust bell: a contoured skin stained by heat from its neck to its lip, hoops round it, a
* rolled lip, and a scorched bore down to an injector plate with its ring of burning ports.
*/
function bell(s, x, throat, mouth, length, options = {}) {
	const sides = options.sides ?? 48;
	const wall = options.wall ?? .006;
	const steps = 14;
	const flare = (t) => throat + (mouth - throat) * t ** .62;
	const outer = Array.from({ length: 15 }, (_, k) => {
		const t = k / steps;
		return [t * length, flare(t)];
	});
	s.turned([
		x,
		0,
		0
	], AFT$1, outer, heat$1, {
		sides,
		caps: [mech$2, null],
		tone: (ring) => ring / steps
	});
	s.ring([
		x - length,
		0,
		0
	], AFT$1, mouth - wall * .5, wall * .75, steel$2, { segments: sides });
	const inner = [...outer].reverse().map(([a, r]) => [a, Math.max(.004, r - wall)]);
	s.turned([
		x,
		0,
		0
	], AFT$1, inner, bore, {
		sides,
		caps: [null, null],
		tone: (ring) => ring / steps
	});
	const plate = Math.max(.004, throat - wall);
	const face = [
		x - length * .05,
		0,
		0
	];
	s.turned(face, AFT$1, [[0, plate], [.002, plate * .94]], mech$2, { caps: [null, mech$2] });
	s.turned(face, AFT$1, [
		[0, plate * .34],
		[plate * .35, plate * .3],
		[plate * .62, plate * .12],
		[plate * .68, .0015]
	], steel$2);
	const ports = 10;
	for (let k = 0; k < ports; k++) {
		const angle = k / ports * Math.PI * 2;
		s.turned([
			face[0] - .0015,
			Math.cos(angle) * plate * .66,
			Math.sin(angle) * plate * .66
		], AFT$1, [[0, plate * .14], [plate * .05, plate * .14]], hot);
	}
	const ribs = options.ribs ?? 0;
	for (let k = 0; k < ribs; k++) {
		const t = .2 + k / Math.max(1, ribs) * .72;
		s.ring([
			x - t * length,
			0,
			0
		], AFT$1, flare(t) + .0012, .0034, steel$2, {
			segments: sides,
			sides: 8
		});
	}
	const tubes = 12;
	for (let k = 0; k < tubes; k++) {
		const angle = (k + .5) / tubes * Math.PI * 2;
		const at = (t) => [
			x - t * length,
			Math.cos(angle) * (flare(t) + 6e-4),
			Math.sin(angle) * (flare(t) + 6e-4)
		];
		s.pipe([
			at(.02),
			at(.12),
			at(.3),
			at(.52)
		], .0022, options.neck ?? copper$2, 6, 2);
	}
}
function mountRing(s, radius) {
	s.turned([
		0,
		0,
		0
	], AFT$1, [
		[0, radius],
		[.014, radius],
		[.02, radius * .92]
	], steel$2);
	s.boltRing([
		-.014,
		0,
		0
	], AFT$1, radius * .84, 10, radius * .07, mech$2);
	for (const [y, z] of [
		[.7, .6],
		[-.7, .6],
		[.72, -.58],
		[-.72, -.58]
	]) s.rod([
		.05,
		y * radius,
		z * radius
	], [
		0,
		y * radius,
		z * radius
	], radius * .08, copper$2);
}
/** Kestrel: one clean bell on a gimbal, with its turbopumps and feed lines wrapped round the neck. */
function kestrel(s) {
	mountRing(s, .108);
	s.turned([
		-.02,
		0,
		0
	], AFT$1, [
		[0, .07],
		[.03, .082],
		[.062, .082],
		[.08, .05]
	], slate$1);
	s.ring([
		-.056,
		0,
		0
	], AFT$1, .086, .009, amber$2);
	bell(s, -.095, .045, .116, .17, {
		ribs: 4,
		neck: ceramic$1
	});
	s.pair(() => {
		s.turned([
			-.03,
			.093,
			.028
		], AFT$1, [
			[0, .018],
			[.012, .027],
			[.062, .027],
			[.075, .016]
		], steel$2);
		s.ring([
			-.062,
			.093,
			.028
		], AFT$1, .0275, .0035, mech$2);
		s.pipe([
			[
				-.1,
				.093,
				.028
			],
			[
				-.14,
				.102,
				.03
			],
			[
				-.17,
				.086,
				.028
			]
		], .009, copper$2);
		s.pipe([
			[
				-.02,
				.06,
				-.07
			],
			[
				-.08,
				.075,
				-.078
			],
			[
				-.15,
				.062,
				-.06
			]
		], .007, rubber$2);
		s.rod([
			-.022,
			.05,
			.078
		], [
			-.17,
			.052,
			.082
		], .0065, steel$2);
	});
}
/** Torch: a long magnetic column of stacked coils, two foil tanks and a wide flared skirt. */
function torch(s) {
	mountRing(s, .108);
	s.turned([
		-.02,
		0,
		0
	], AFT$1, [
		[0, .085],
		[.02, .06],
		[.24, .06],
		[.26, .052]
	], mech$2);
	for (const [k, x] of [
		-.06,
		-.125,
		-.19
	].entries()) {
		const r = .092 + k * .012;
		s.ring([
			x,
			0,
			0
		], AFT$1, r, .014, copper$2, {
			sides: 8,
			depth: .017
		});
		s.ring([
			x,
			0,
			0
		], AFT$1, r - .012, .007, light$2, { depth: .021 });
		for (let j = 0; j < 4; j++) {
			const angle = (j + .5) / 4 * Math.PI * 2;
			const [c, d] = [Math.cos(angle), Math.sin(angle)];
			s.rod([
				x,
				c * .05,
				d * .05
			], [
				x,
				c * r,
				d * r
			], .008, steel$2);
		}
	}
	for (let j = 0; j < 4; j++) {
		const angle = j / 4 * Math.PI * 2;
		const [c, d] = [Math.cos(angle), Math.sin(angle)];
		s.rod([
			-.02,
			c * .095,
			d * .095
		], [
			-.285,
			c * .132,
			d * .132
		], .0075, steel$2);
	}
	bell(s, -.265, .056, .17, .15, {
		wall: .01,
		ribs: 2
	});
	s.pair(() => {
		s.turned([
			-.03,
			.142,
			-.012
		], AFT$1, [
			[0, .02],
			[.018, .04],
			[.16, .04],
			[.18, .02]
		], foil$2);
		for (const x of [-.07, -.16]) {
			s.ring([
				x,
				.142,
				-.012
			], AFT$1, .0415, .0045, mech$2);
			s.rod([
				x,
				.1,
				-.008
			], [
				x,
				.06,
				0
			], .009, steel$2);
		}
		s.pipe([
			[
				-.212,
				.142,
				-.012
			],
			[
				-.25,
				.13,
				0
			],
			[
				-.28,
				.07,
				.01
			]
		], .0085, copper$2);
	});
}
/** Vane: a squat drum in a cross of long steering paddles, each on its own actuator. */
function vane(s) {
	mountRing(s, .108);
	s.turned([
		-.02,
		0,
		0
	], AFT$1, [
		[0, .09],
		[.012, .104],
		[.085, .104],
		[.1, .09]
	], paint$1, {
		sides: 8,
		phase: 0
	});
	for (let k = 0; k < 8; k++) {
		const angle = (k + .5) / 8 * Math.PI * 2;
		s.within({
			at: [
				-.068,
				0,
				0
			],
			turn: [
				0,
				0,
				angle * 180 / Math.PI
			]
		}, () => {
			s.vent([
				0,
				0,
				.0965
			], FORE$2, UP$2, [.052, .05], 4);
		});
	}
	bell(s, -.115, .05, .082, .07);
	for (let k = 0; k < 4; k++) s.within({ turn: [
		0,
		0,
		45 + k * 90
	] }, () => {
		s.box([
			-.07,
			0,
			.12
		], [
			.05,
			.03,
			.04
		], mech$2, { bevel: .006 });
		s.rod([
			-.092,
			-.026,
			.138
		], [
			-.092,
			.026,
			.138
		], .014, steel$2);
		s.plate([
			[-.085, .126],
			[-.12, .2],
			[-.25, .236],
			[-.335, .2],
			[-.31, .12],
			[-.17, .108]
		], "xz", -.009, .009, ceramic$1, {
			bevel: .004,
			edge: steel$2
		});
		s.plate([
			[-.15, .142],
			[-.165, .192],
			[-.25, .214],
			[-.262, .142]
		], "xz", -.0115, .0115, paint$1, { bevel: .002 });
		s.rod([
			-.316,
			0,
			.128
		], [
			-.338,
			0,
			.196
		], .0105, light$2);
		s.rod([
			-.03,
			.02,
			.105
		], [
			-.15,
			.018,
			.134
		], .008, steel$2);
	});
}
/** One engine at its mount, thrust along -x. */
function engine(s, id) {
	if (id === "engine-torch") torch(s);
	else if (id === "engine-vane") vane(s);
	else kestrel(s);
}
/** The Scout's wing-root nacelle: a cowling matched to its drive, on a bolted saddle at y = 0. */
function nacelle(s, id) {
	s.box([
		0,
		-.062,
		.012
	], [
		.12,
		.03,
		.07
	], steel$2, { bevel: .006 });
	s.bolts([
		-.045,
		-.077,
		.036
	], [
		.045,
		-.077,
		.036
	], [
		0,
		-1,
		0
	], 4, .005, mech$2);
	if (id === "engine-torch") {
		s.turned([
			.2,
			0,
			0
		], AFT$1, [
			[0, .012],
			[.03, .042],
			[.25, .048],
			[.29, .034]
		], foil$2);
		for (const x of [
			.15,
			.06,
			-.03
		]) s.ring([
			x,
			0,
			0
		], AFT$1, .056, .0065, mech$2);
		for (let k = 0; k < 4; k++) {
			const angle = (k + .5) / 4 * Math.PI * 2;
			const [c, d] = [Math.cos(angle) * .058, Math.sin(angle) * .058];
			s.rod([
				.17,
				c * .8,
				d * .8
			], [
				-.1,
				c,
				d
			], .0055, steel$2);
		}
	} else if (id === "engine-vane") {
		s.skin([
			section(-.1, .05, -.05, .05, {
				crown: .7,
				keel: .7
			}),
			section(.05, .056, -.05, .05, {
				crown: .7,
				keel: .7
			}),
			section(.2, .05, -.024, .02, {
				crown: .8,
				keel: .8
			})
		], (_, side) => side === 3 || side === 4 ? ceramic$1 : paint$1, { caps: [mech$2, rubber$2] });
		s.vent([
			.02,
			0,
			.0525
		], FORE$2, UP$2, [.1, .05], 6);
	} else {
		s.turned([
			.19,
			0,
			0
		], AFT$1, [
			[.03, .03],
			[.004, .036],
			[0, .041],
			[.012, .05],
			[.08, .058],
			[.2, .058],
			[.28, .046]
		], (band) => band < 1 ? mech$2 : band < 3 ? steel$2 : band === 4 ? ceramic$1 : paint$1, { caps: [rubber$2, mech$2] });
		s.turned([
			.158,
			0,
			0
		], FORE$2, [
			[0, .018],
			[.02, .012],
			[.032, .003]
		], steel$2);
		s.ring([
			.06,
			0,
			0
		], AFT$1, .0585, .004, amber$2);
		s.hatch([
			.03,
			0,
			.0565
		], FORE$2, UP$2, [.07, .03], slate$1);
	}
	s.within({
		at: [
			-.1,
			0,
			0
		],
		scale: .52
	}, () => engine(s, id));
}
function gunSaddle(s) {
	s.box([
		0,
		0,
		.008
	], [
		.09,
		.05,
		.018
	], steel$2, { bevel: .004 });
	s.bolts([
		-.034,
		.018,
		.017
	], [
		.034,
		.018,
		.017
	], UP$2, 3, .0045, mech$2);
	s.bolts([
		-.034,
		-.018,
		.017
	], [
		.034,
		-.018,
		.017
	], UP$2, 3, .0045, mech$2);
	s.turned([
		0,
		0,
		.016
	], UP$2, [[0, .022], [.014, .022]], mech$2);
}
/** Cutter: a stubby shrouded barrel on a finned breech block. */
function cutter(s) {
	gunSaddle(s);
	s.box([
		-.02,
		0,
		.053
	], [
		.15,
		.056,
		.052
	], paint$1, { bevel: .01 });
	s.vent([
		-.045,
		0,
		.0795
	], FORE$2, UP$2, [.07, .036], 6);
	s.turned([
		.055,
		0,
		.053
	], FORE$2, [
		[0, .027],
		[.012, .027],
		[.02, .019],
		[.1, .019],
		[.106, .025],
		[.135, .025],
		[.14, .021],
		[.14, .013],
		[.12, .012]
	], (band) => band < 3 ? steel$2 : band < 5 ? mech$2 : band < 7 ? steel$2 : rubber$2, { caps: [mech$2, light$2] });
	for (const x of [
		.092,
		.108,
		.124,
		.14
	]) s.ring([
		x,
		0,
		.053
	], FORE$2, .0215, .003, steel$2);
	s.pipe([
		[
			-.09,
			.02,
			.05
		],
		[
			-.12,
			.018,
			.035
		],
		[
			-.1,
			.01,
			.012
		]
	], .007, copper$2);
	s.box([
		0,
		0,
		.0855
	], [
		.04,
		.012,
		.012
	], light$2, { bevel: .002 });
}
/** Lance: a rail longer than the cockpit, lensed at every station, with a capacitor bank behind it. */
function lance(s) {
	gunSaddle(s);
	s.turned([
		-.02,
		0,
		.056
	], AFT$1, [
		[0, .026],
		[.012, .038],
		[.13, .038],
		[.145, .026]
	], slate$1);
	for (const x of [
		-.05,
		-.085,
		-.12,
		-.15
	]) s.ring([
		x,
		0,
		.056
	], AFT$1, .039, .0042, copper$2);
	s.box([
		.03,
		0,
		.056
	], [
		.1,
		.05,
		.054
	], ceramic$1, { bevel: .01 });
	for (const z of [.074, .038]) s.box([
		.265,
		0,
		z
	], [
		.39,
		.017,
		.012
	], steel$2, { bevel: .003 });
	s.rod([
		.08,
		0,
		.056
	], [
		.44,
		0,
		.056
	], .0055, light$2);
	for (const [k, x] of [
		.13,
		.23,
		.33,
		.43
	].entries()) s.turned([
		x,
		0,
		.056
	], FORE$2, [
		[-.012, .03],
		[-.008, .035 - k * .002],
		[.008, .035 - k * .002],
		[.012, .03],
		[.012, .018],
		[-.012, .018]
	], (band) => band < 3 ? mech$2 : glass, {
		sides: 8,
		phase: 0,
		caps: [mech$2, mech$2]
	});
	s.turned([
		.445,
		0,
		.056
	], FORE$2, [
		[0, .018],
		[.024, .024],
		[.03, .02],
		[.03, .01],
		[.012, .008]
	], steel$2, { caps: [mech$2, light$2] });
	s.rod([
		.02,
		0,
		.018
	], [
		.2,
		0,
		.036
	], .0055, steel$2);
}
/** Stitcher: six barrels in a rotary cage, fed from a fat side drum. */
function stitcher(s) {
	gunSaddle(s);
	s.box([
		-.03,
		0,
		.056
	], [
		.1,
		.058,
		.058
	], ceramic$1, { bevel: .012 });
	s.turned([
		.02,
		0,
		.056
	], FORE$2, [
		[0, .034],
		[.02, .037],
		[.036, .037],
		[.04, .03]
	], mech$2);
	for (let k = 0; k < 6; k++) {
		const angle = k / 6 * Math.PI * 2;
		const [y, z] = [Math.cos(angle) * .0235, .056 + Math.sin(angle) * .0235];
		s.rod([
			.055,
			y,
			z
		], [
			.19,
			y,
			z
		], .0078, steel$2);
		s.turned([
			.188,
			y,
			z
		], FORE$2, [[0, .0095], [.018, .0095]], mech$2, {
			sides: 8,
			caps: [mech$2, light$2]
		});
	}
	for (const x of [.098, .158]) s.turned([
		x,
		0,
		.056
	], FORE$2, [
		[0, .03],
		[.004, .0355],
		[.012, .0355],
		[.016, .03]
	], amber$2);
	s.turned([
		-.03,
		.03,
		.072
	], [
		0,
		1,
		0
	], [
		[0, .04],
		[.008, .049],
		[.05, .049],
		[.058, .04]
	], paint$1);
	s.turned([
		-.03,
		.088,
		.072
	], [
		0,
		1,
		0
	], [[0, .022], [.007, .018]], steel$2);
	s.boltRing([
		-.03,
		.0875,
		.072
	], [
		0,
		1,
		0
	], .032, 6, .0042, mech$2);
	s.pipe([
		[
			-.03,
			.05,
			.118
		],
		[
			0,
			.03,
			.112
		],
		[
			.012,
			.012,
			.086
		]
	], .011, rubber$2, 8);
}
/** One laser on its saddle, firing along +x. */
function laser(s, id) {
	if (id === "laser-lance") lance(s);
	else if (id === "laser-stitcher") stitcher(s);
	else cutter(s);
}
/** A dish facing +x with its back structure. `depth` is how far the rim stands ahead of the hub. */
function dish$1(s, radius, depth, sides, front) {
	const curve = [
		.12,
		.36,
		.6,
		.82,
		1
	].map((r) => [r * r * depth, r * radius]);
	s.turned([
		0,
		0,
		0
	], FORE$2, [
		...curve,
		[depth + .004, radius * 1.02],
		[depth + .004, radius * .98],
		...[...curve].reverse().map(([x, r]) => [x + .006, Math.max(.004, r - .004)])
	], (band) => band < 4 ? mech$2 : band < 6 ? steel$2 : front, {
		sides,
		caps: [mech$2, front]
	});
	for (let k = 0; k < Math.min(8, sides); k++) {
		const angle = k / Math.min(8, sides) * Math.PI * 2;
		const [c, d] = [Math.cos(angle), Math.sin(angle)];
		s.pipe([
			[
				-.012,
				c * radius * .12,
				d * radius * .12
			],
			[
				depth * .3 - .006,
				c * radius * .62,
				d * radius * .62
			],
			[
				depth - .004,
				c * radius * .97,
				d * radius * .97
			]
		], radius * .026, steel$2, 5, 3);
	}
}
function scannerCollar(s) {
	s.turned([
		0,
		0,
		0
	], FORE$2, [
		[-.03, .024],
		[0, .024],
		[0, .048],
		[.014, .048],
		[.02, .04]
	], steel$2, { squash: .84 });
	s.boltRing([
		.014,
		0,
		0
	], FORE$2, .038, 6, .0045, mech$2);
}
/** Survey Array: one white dish on a gimbal yoke, its feed on a tripod. */
function surveyArray(s) {
	scannerCollar(s);
	s.box([
		.05,
		0,
		.012
	], [
		.07,
		.05,
		.036
	], paint$1, { bevel: .008 });
	s.turned([
		.07,
		0,
		.03
	], UP$2, [
		[0, .028],
		[.016, .028],
		[.022, .02]
	], mech$2);
	s.pair(() => s.plate([
		[.05, .04],
		[.09, .04],
		[.09, .105],
		[.072, .12],
		[.055, .105]
	], "xz", .024, .034, amber$2, { bevel: .003 }));
	s.rod([
		.074,
		-.04,
		.1
	], [
		.074,
		.04,
		.1
	], .01, steel$2);
	s.within({
		at: [
			.092,
			0,
			.102
		],
		turn: [
			0,
			-26,
			0
		]
	}, () => {
		dish$1(s, .108, .045, 28, HERO.bone);
		for (let k = 0; k < 3; k++) {
			const angle = k / 3 * Math.PI * 2 + Math.PI / 2;
			s.rod([
				.028,
				Math.cos(angle) * .076,
				Math.sin(angle) * .076
			], [
				.112,
				0,
				0
			], .0034, steel$2);
		}
		s.turned([
			.1,
			0,
			0
		], FORE$2, [
			[0, .012],
			[.02, .014],
			[.03, .006]
		], light$2);
	});
}
/** Deep Array: a wide gold hexagon of mirror segments at the end of a lattice boom. */
function deepArray(s) {
	scannerCollar(s);
	s.box([
		.045,
		0,
		0
	], [
		.06,
		.056,
		.05
	], slate$1, { bevel: .008 });
	s.truss([
		.07,
		0,
		0
	], [
		.15,
		0,
		.045
	], .02, 3, .005, steel$2);
	s.within({
		at: [
			.155,
			0,
			.055
		],
		turn: [
			0,
			-24,
			0
		]
	}, () => {
		const step = .074;
		const cells = [];
		for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) if (Math.abs(q + r) <= 2 && !(q === 0 && r === 0)) cells.push([(q + r / 2) * step, r * step * .866]);
		for (const [y, z] of cells) {
			const out = Math.hypot(y, z) / (step * 2);
			s.within({
				at: [
					out * out * .034,
					y,
					z
				],
				turn: [
					Math.atan2(y, .24) * -30,
					Math.atan2(z, .24) * 30,
					0
				]
			}, () => {
				const hex = Array.from({ length: 6 }, (_, k) => {
					const angle = (k + .5) / 6 * Math.PI * 2;
					return [Math.cos(angle) * step * .545, Math.sin(angle) * step * .545];
				});
				s.plate(hex, "yz", -.005, .005, foil$2, {
					bevel: .0025,
					edge: mech$2
				});
			});
		}
		for (let k = 0; k < 6; k++) {
			const angle = k / 6 * Math.PI * 2;
			s.rod([
				-.03,
				0,
				0
			], [
				.012,
				Math.cos(angle) * step * 1.7,
				Math.sin(angle) * step * 1.7
			], .0055, steel$2);
		}
		for (let k = 0; k < 3; k++) {
			const angle = k / 3 * Math.PI * 2 + Math.PI / 2;
			s.rod([
				.02,
				Math.cos(angle) * .13,
				Math.sin(angle) * .13
			], [
				.17,
				0,
				0
			], .0036, steel$2);
		}
		s.turned([
			.155,
			0,
			0
		], FORE$2, [
			[0, .012],
			[.02, .018],
			[.036, .008]
		], light$2);
		s.turned([
			-.04,
			0,
			0
		], FORE$2, [
			[0, .02],
			[.034, .03],
			[.05, .022]
		], mech$2);
	});
}
/** Quick Array: a flat spinning drum of emitters under a glass band, bristling with whips. */
function quickArray(s) {
	scannerCollar(s);
	s.box([
		.06,
		0,
		-.002
	], [
		.1,
		.06,
		.036
	], ceramic$1, {
		bevel: .008,
		taper: [.8, .8]
	});
	s.turned([
		.085,
		0,
		.016
	], UP$2, [
		[0, .06],
		[.008, .072],
		[.016, .072],
		[.018, .064],
		[.04, .064],
		[.042, .074],
		[.054, .07],
		[.066, .034],
		[.069, .008]
	], (band) => band < 3 ? steel$2 : band === 3 ? glass : band < 6 ? steel$2 : paint$1);
	for (let k = 0; k < 9; k++) {
		const angle = (k + .5) / 9 * Math.PI * 2;
		s.rod([
			.085 + Math.cos(angle) * .0655,
			Math.sin(angle) * .0655,
			.038
		], [
			.085 + Math.cos(angle) * .0655,
			Math.sin(angle) * .0655,
			.053
		], .007, k % 3 === 0 ? amber$2 : light$2);
	}
	s.pair(() => {
		s.rod([
			.12,
			.035,
			0
		], [
			.235,
			.12,
			.018
		], .0042, steel$2);
		s.turned([
			.23,
			.1165,
			.017
		], [
			.8,
			.6,
			.1
		], [[0, .008], [.016, .004]], light$2);
		s.rod([
			.06,
			.045,
			.02
		], [
			.03,
			.115,
			.15
		], .0036, steel$2);
		s.turned([
			.03,
			.115,
			.148
		], [
			-.2,
			.4,
			.8
		], [[0, .007], [.012, .004]], amber$2);
	});
}
/** One scanner on the Scout's nose collar, looking along +x. */
function scanner(s, id) {
	if (id === "scan-deep") deepArray(s);
	else if (id === "scan-quick") quickArray(s);
	else surveyArray(s);
}
/** A cable drum across the hull: flanges, spokes and `turns` of wound line. */
function drum(s, centre, half, core, flange, turns, line) {
	const [x, y, z] = centre;
	const wound = [];
	for (let k = 0; k < turns; k++) {
		const w = half * 2 / turns;
		wound.push([k * w, core], [k * w + w * .3, core + w * .42], [k * w + w * .7, core + w * .42]);
	}
	wound.push([half * 2, core]);
	s.turned([
		x,
		y - half,
		z
	], [
		0,
		1,
		0
	], wound, line);
	for (const side of [-1, 1]) {
		s.turned([
			x,
			y + side * half,
			z
		], [
			0,
			side,
			0
		], [
			[0, flange],
			[.012, flange],
			[.016, flange * .94]
		], steel$2);
		s.turned([
			x,
			y + side * (half + .014),
			z
		], [
			0,
			side,
			0
		], [[0, flange * .4], [.014, flange * .34]], mech$2);
		s.boltRing([
			x,
			y + side * (half + .015),
			z
		], [
			0,
			side,
			0
		], flange * .68, 8, flange * .075, amber$2);
	}
}
function towShoe(s, half) {
	s.box([
		-.012,
		0,
		0
	], [
		.03,
		half * 2,
		.1
	], steel$2, { bevel: .006 });
	s.bolts([
		-.02,
		-half * .86,
		.034
	], [
		-.02,
		half * .86,
		.034
	], AFT$1, 7, .0075, mech$2);
	s.bolts([
		-.02,
		-half * .86,
		-.034
	], [
		-.02,
		half * .86,
		-.034
	], AFT$1, 7, .0075, mech$2);
}
/** Standard Winch: one drum in an A-frame and a hook on a short jib. */
function standardWinch(s) {
	towShoe(s, .17);
	drum(s, [
		-.11,
		0,
		.055
	], .085, .044, .078, 9, copper$2);
	s.pair(() => {
		s.plate([
			[-.02, -.04],
			[-.02, .05],
			[-.095, .105],
			[-.125, .105],
			[-.155, .04],
			[-.1, -.04]
		], "xz", .118, .134, paint$1, { bevel: .005 });
		s.bolts([
			-.108,
			.134,
			.078
		], [
			-.108,
			.134,
			.078
		], [
			0,
			1,
			0
		], 1, .013);
		s.rod([
			-.12,
			.112,
			.09
		], [
			-.29,
			.03,
			.12
		], .011, steel$2);
	});
	s.box([
		-.295,
		0,
		.12
	], [
		.04,
		.08,
		.036
	], amber$2, { bevel: .006 });
	s.turned([
		-.3,
		-.022,
		.1
	], [
		0,
		1,
		0
	], [
		[0, .03],
		[.012, .024],
		[.032, .024],
		[.044, .03]
	], steel$2);
	s.rod([
		-.14,
		0,
		.115
	], [
		-.295,
		0,
		.132
	], .0055, copper$2);
	s.rod([
		-.328,
		0,
		.1
	], [
		-.328,
		0,
		.022
	], .0055, copper$2);
	hook(s, [
		-.328,
		0,
		.02
	], 1);
}
/** A crane hook hanging at `top`. */
function hook(s, top, scale) {
	s.within({
		at: top,
		scale
	}, () => {
		s.turned([
			0,
			0,
			0
		], [
			0,
			0,
			-1
		], [
			[0, .01],
			[.008, .016],
			[.03, .016],
			[.036, .01]
		], amber$2);
		s.pipe([
			[
				0,
				0,
				-.03
			],
			[
				0,
				0,
				-.056
			],
			[
				-.03,
				0,
				-.082
			],
			[
				-.056,
				0,
				-.056
			],
			[
				-.05,
				0,
				-.036
			]
		], .0095, steel$2, 8);
	});
}
/** Heavy Winch: twin drums geared together under a slab housing, with a three-jaw grab. */
function heavyWinch(s) {
	towShoe(s, .25);
	drum(s, [
		-.1,
		0,
		-.005
	], .17, .052, .088, 13, steel$2);
	drum(s, [
		-.215,
		0,
		.075
	], .17, .052, .088, 13, steel$2);
	s.pair(() => {
		s.plate([
			[-.02, -.085],
			[-.02, .09],
			[-.12, .165],
			[-.3, .165],
			[-.33, .06],
			[-.2, -.085]
		], "xz", .202, .234, ceramic$1, {
			bevel: .01,
			edge: steel$2
		});
		for (const [x, z] of [[-.1, -.005], [-.215, .075]]) {
			s.turned([
				x,
				.234,
				z
			], [
				0,
				1,
				0
			], [
				[0, .05],
				[.014, .05],
				[.02, .03]
			], mech$2);
			s.boltRing([
				x,
				.25,
				z
			], [
				0,
				1,
				0
			], .037, 7, .0055);
		}
		s.hazard([
			-.25,
			.2345,
			.135
		], FORE$2, [
			0,
			1,
			0
		], [.09, .024], 5);
		s.rod([
			-.28,
			.15,
			.17
		], [
			-.4,
			.075,
			.12
		], .018, mech$2);
		s.rod([
			-.37,
			.094,
			.132
		], [
			-.45,
			.044,
			.098
		], .011, steel$2);
	});
	s.box([
		-.17,
		0,
		.176
	], [
		.18,
		.4,
		.026
	], paint$1, { bevel: .008 });
	s.vent([
		-.17,
		0,
		.1895
	], [
		0,
		1,
		0
	], UP$2, [.2, .09], 9);
	s.turned([
		-.44,
		0,
		.115
	], [
		0,
		0,
		-1
	], [
		[0, .04],
		[.012, .06],
		[.045, .06],
		[.06, .036]
	], amber$2);
	for (let k = 0; k < 3; k++) s.within({
		at: [
			-.44,
			0,
			.07
		],
		turn: [
			k * 120 + 60,
			0,
			0
		]
	}, () => {
		s.pipe([
			[
				.045,
				0,
				0
			],
			[
				.098,
				0,
				-.035
			],
			[
				.096,
				0,
				-.1
			],
			[
				.04,
				0,
				-.142
			]
		], .0155, steel$2, 8);
		s.turned([
			.046,
			0,
			-.137
		], [
			-.8,
			0,
			-.55
		], [[0, .016], [.034, .003]], mech$2);
	});
}
/** Longline Reel: one tall spoked wheel on edge and a long fishing boom with a dart. */
function longlineReel(s) {
	towShoe(s, .12);
	s.pair(() => s.plate([
		[-.02, -.03],
		[-.02, .04],
		[-.1, .19],
		[-.135, .19],
		[-.11, -.03]
	], "xz", .045, .057, ceramic$1, { bevel: .004 }));
	const hub = [
		-.118,
		0,
		.17
	];
	s.ring(hub, [
		0,
		1,
		0
	], .158, .012, steel$2, {
		sides: 6,
		depth: .03
	});
	s.ring(hub, [
		0,
		1,
		0
	], .14, .02, copper$2, {
		sides: 8,
		depth: .022
	});
	for (let k = 0; k < 9; k++) {
		const angle = k / 9 * Math.PI * 2;
		s.rod([
			hub[0] + Math.cos(angle) * .02,
			0,
			hub[2] + Math.sin(angle) * .02
		], [
			hub[0] + Math.cos(angle) * .126,
			0,
			hub[2] + Math.sin(angle) * .126
		], .0062, amber$2, 6);
	}
	s.turned([
		hub[0],
		-.066,
		hub[2]
	], [
		0,
		1,
		0
	], [
		[0, .02],
		[.01, .03],
		[.122, .03],
		[.132, .02]
	], mech$2);
	s.truss([
		-.1,
		0,
		.02
	], [
		-.56,
		0,
		.21
	], .023, 8, .0056, steel$2);
	s.turned([
		-.565,
		-.014,
		.216
	], [
		0,
		1,
		0
	], [
		[0, .03],
		[.01, .022],
		[.018, .022],
		[.028, .03]
	], amber$2);
	s.rod([
		hub[0] - .04,
		0,
		hub[2] + .155
	], [
		-.57,
		0,
		.243
	], .0036, copper$2);
	s.rod([
		-.594,
		0,
		.214
	], [
		-.594,
		0,
		.115
	], .0036, copper$2);
	s.turned([
		-.594,
		0,
		.12
	], [
		0,
		0,
		-1
	], [
		[0, .007],
		[.012, .015],
		[.08, .015],
		[.086, .021],
		[.13, .002]
	], (band) => band < 2 ? paint$1 : steel$2);
	for (let k = 0; k < 3; k++) s.within({
		at: [
			-.594,
			0,
			.1
		],
		turn: [
			k * 120,
			0,
			0
		]
	}, () => {
		s.plate([
			[.012, .01],
			[.036, .026],
			[.036, .002],
			[.012, -.03]
		], "xz", -.002, .002, light$2, { bevel: 8e-4 });
	});
}
/** One tow rig on the Hauler's stern plate, paying out along -x. */
function towRig(s, id) {
	if (id === "tow-heavy") heavyWinch(s);
	else if (id === "tow-longline") longlineReel(s);
	else standardWinch(s);
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/items.ts
const { steel: steel$1, mech: mech$1, lens, light: light$1, rubber: rubber$1, copper: copper$1, amber: amber$1, carbon, lamp: lamp$1, foil: foil$1, stencil: stencil$1, enamel, bone, cell, heat } = HERO;
const FORE$1 = [
	1,
	0,
	0
];
const AFT = [
	-1,
	0,
	0
];
const PORT = [
	0,
	1,
	0
];
const STBD = [
	0,
	-1,
	0
];
const UP$1 = [
	0,
	0,
	1
];
const DOWN = [
	0,
	0,
	-1
];
/**
* A course of `count` curved plates round a body lying along x at height `z`, with a groove
* between neighbours and a bolt near each corner.
*/
function plating(s, z, x, radius, count, material, options = {}) {
	const { lift = .012, from = 0, gap = 3.2, bolt = .0065 } = options;
	const step = 360 / count;
	for (let k = 0; k < count; k++) {
		const sweep = [from + k * step + gap / 2, from + (k + 1) * step - gap / 2];
		s.shell([
			0,
			0,
			z
		], FORE$1, x, radius, sweep, lift, material(k));
		for (const edge of [sweep[0] + 5, sweep[1] - 5]) {
			const angle = edge * Math.PI / 180;
			const out = [
				0,
				-Math.sin(angle),
				Math.cos(angle)
			];
			for (const [end, inset] of [[0, .018], [1, -.018]]) {
				const at = [
					x[end] + inset,
					out[1] * (radius[end] + lift - .001),
					z + out[2] * (radius[end] + lift - .001)
				];
				s.bolts(at, at, out, 1, bolt, mech$1);
			}
		}
	}
}
/** Text on a surface, its middle at `centre`. */
function label(s, text, centre, along, normal, height, material = stencil$1) {
	const run = unit(along);
	const n = unit(normal);
	const up = [
		n[1] * run[2] - n[2] * run[1],
		n[2] * run[0] - n[0] * run[2],
		n[0] * run[1] - n[1] * run[0]
	];
	stencilText(s, text, add(add(centre, run, -stencilLength(text, height) / 2), up, height / 2), along, normal, height, material);
}
/** What a lump of ore is made of: the stone, and its cut and shining faces. */
const ORES = [
	{
		stone: mech$1,
		cut: foil$1
	},
	{
		stone: rubber$1,
		cut: light$1
	},
	{
		stone: mech$1,
		cut: copper$1
	},
	{
		stone: carbon,
		cut: steel$1
	}
];
/** A lump of ore: a broken stone of one mineral, its fresh faces shining. */
function nugget(s, at, size, seed) {
	const { stone, cut } = ORES[seed % ORES.length];
	const sides = 7;
	const rings = [];
	for (const [r, z] of [
		[.3, -.85],
		[.82, -.5],
		[1, -.05],
		[.84, .42],
		[.36, .86]
	]) rings.push(Array.from({ length: sides }, (_, k) => {
		const angle = (k + z * .5) / sides * Math.PI * 2 + seed;
		const jitter = .7 + .5 * pick(seed * 97, k * 7 + Math.round(z * 10) + 20);
		return [
			at[0] + Math.cos(angle) * r * size * jitter,
			at[1] + Math.sin(angle) * r * size * jitter,
			at[2] + z * size * (.78 + .34 * pick(seed * 31, k))
		];
	}));
	s.skin(rings, (band, side) => pick(seed * 13, band * sides + side) > .78 ? cut : stone);
	if (cut === light$1) for (let k = 0; k < 4; k++) {
		const angle = pick(seed, k) * Math.PI * 2;
		const dir = [
			Math.cos(angle) * .8,
			Math.sin(angle) * .8,
			.5 + pick(seed, k + 9)
		];
		const width = size * (.12 + .1 * pick(seed, k + 20));
		s.turned(add(at, unit(dir), size * .55), dir, [
			[0, width],
			[size * .45, width * .9],
			[size * .75, .001]
		], k % 2 === 0 ? lens : light$1, {
			sides: 5,
			crease: .99
		});
	}
}
/** Where the load lies, from the bottom of the pod up. */
const LOAD = [
	[
		-.4,
		-.12,
		.2,
		.17
	],
	[
		.38,
		.1,
		.2,
		.17
	],
	[
		.02,
		-.1,
		.19,
		.16
	],
	[
		-.2,
		.16,
		.21,
		.14
	],
	[
		.2,
		.2,
		.2,
		.12
	],
	[
		.44,
		-.18,
		.21,
		.13
	],
	[
		-.48,
		.17,
		.25,
		.12
	],
	[
		.2,
		-.2,
		.27,
		.13
	],
	[
		-.2,
		-.2,
		.3,
		.13
	],
	[
		-.38,
		.03,
		.42,
		.17
	],
	[
		.02,
		.1,
		.4,
		.17
	],
	[
		.36,
		-.03,
		.42,
		.16
	],
	[
		-.14,
		-.14,
		.47,
		.15
	],
	[
		.2,
		.16,
		.45,
		.13
	],
	[
		.16,
		-.1,
		.55,
		.13
	],
	[
		-.24,
		.1,
		.57,
		.12
	],
	[
		.02,
		0,
		.64,
		.13
	],
	[
		.34,
		.1,
		.57,
		.1
	]
];
/** How full a pod is drawn: 0 is bare gratings, the last is heaped. */
const POD_FILLS = [
	0,
	1,
	2,
	3,
	4,
	5,
	6
];
/** The ore hold: an open caged pod, `filled` of the way to heaped. */
function orePod(s, filled) {
	const [hx, hy] = [.66, .39];
	s.box([
		0,
		0,
		.055
	], [
		hx * 2,
		hy * 2,
		.05
	], mech$1, { bevel: .014 });
	for (let k = 0; k < 15; k++) s.box([
		-.56 + k * .08,
		0,
		.092
	], [
		.018,
		.68,
		.022
	], steel$1, { bevel: .004 });
	for (const y of [
		-.22,
		0,
		.22
	]) s.box([
		0,
		y,
		.09
	], [
		1.2,
		.022,
		.03
	], carbon, { bevel: .004 });
	s.pair(() => {
		s.box([
			0,
			.26,
			.012
		], [
			1.3,
			.09,
			.05
		], carbon, { bevel: .014 });
		for (const x of [
			-.5,
			0,
			.5
		]) s.box([
			x,
			.26,
			-.022
		], [
			.16,
			.12,
			.025
		], rubber$1, { bevel: .006 });
	});
	s.pair(() => {
		for (const x of [
			-.42,
			0,
			.42
		]) {
			s.box([
				x,
				hy,
				.24
			], [
				.36,
				.035,
				.28
			], enamel, { bevel: .016 });
			s.box([
				x,
				hy + .02,
				.24
			], [
				.27,
				.018,
				.19
			], x === 0 ? bone : carbon, { bevel: .009 });
			if (x !== 0) s.vent([
				x,
				hy + .0295,
				.24
			], FORE$1, PORT, [.2, .12], 8);
			s.bolts([
				x - .155,
				hy + .0175,
				.35
			], [
				x + .155,
				hy + .0175,
				.35
			], PORT, 4, .0085);
			s.bolts([
				x - .155,
				hy + .0175,
				.13
			], [
				x + .155,
				hy + .0175,
				.13
			], PORT, 4, .0085);
			s.box([
				x,
				hy - .022,
				.24
			], [
				.3,
				.014,
				.2
			], mech$1, { bevel: .005 });
		}
		label(s, "ORE", [
			0,
			hy + .0295,
			.25
		], AFT, PORT, .075);
		for (const x of [-.21, .21]) {
			s.box([
				x,
				hy + .006,
				.24
			], [
				.055,
				.075,
				.36
			], steel$1, { bevel: .013 });
			s.bolts([
				x,
				hy + .044,
				.12
			], [
				x,
				hy + .044,
				.36
			], PORT, 3, .011, mech$1);
		}
		s.box([
			0,
			hy,
			.402
		], [
			1.24,
			.06,
			.04
		], steel$1, { bevel: .012 });
		s.box([
			0,
			hy + .034,
			.402
		], [
			1.1,
			.012,
			.012
		], light$1, { bevel: .003 });
		s.pipe([
			[
				-.6,
				hy + .06,
				.07
			],
			[
				-.2,
				hy + .07,
				.06
			],
			[
				.2,
				hy + .07,
				.06
			],
			[
				.6,
				hy + .06,
				.07
			]
		], .014, copper$1);
		for (const x of [
			-.5,
			-.1,
			.3
		]) s.box([
			x,
			hy + .062,
			.065
		], [
			.03,
			.045,
			.04
		], mech$1, { bevel: .006 });
	});
	for (const end of [-1, 1]) {
		const out = [
			end,
			0,
			0
		];
		s.box([
			end * hx,
			0,
			.24
		], [
			.035,
			.6,
			.28
		], end === 1 ? bone : enamel, { bevel: .014 });
		s.box([
			end * hx,
			0,
			.402
		], [
			.06,
			.66,
			.04
		], steel$1, { bevel: .012 });
		s.bolts([
			end * (hx + .0175),
			-.26,
			.35
		], [
			end * (hx + .0175),
			.26,
			.35
		], out, 6, .009);
		s.bolts([
			end * (hx + .0175),
			-.26,
			.13
		], [
			end * (hx + .0175),
			.26,
			.13
		], out, 6, .009);
	}
	s.hazard([
		hx + .018,
		0,
		.29
	], PORT, FORE$1, [.44, .06], 9);
	s.box([
		hx + .03,
		0,
		.19
	], [
		.03,
		.2,
		.035
	], steel$1, { bevel: .008 });
	s.pipe([
		[
			hx + .02,
			-.12,
			.2
		],
		[
			hx + .075,
			-.1,
			.185
		],
		[
			hx + .075,
			.1,
			.185
		],
		[
			hx + .02,
			.12,
			.2
		]
	], .012, amber$1);
	s.turned([
		-hx - .017,
		.12,
		.24
	], AFT, [
		[0, .09],
		[.02, .095],
		[.04, .08],
		[.055, .05],
		[.09, .05],
		[.095, .036],
		[.04, .03]
	], (band) => band < 2 ? steel$1 : band < 5 ? copper$1 : rubber$1, { caps: [null, rubber$1] });
	s.hatch([
		-hx - .0175,
		-.13,
		.24
	], PORT, AFT, [.2, .13], carbon);
	for (const x of [-hx, hx]) for (const y of [-hy, hy]) {
		s.box([
			x,
			y,
			.23
		], [
			.12,
			.12,
			.44
		], amber$1, { bevel: .022 });
		s.box([
			x,
			y,
			.23
		], [
			.128,
			.128,
			.05
		], mech$1, { bevel: .01 });
		s.box([
			x,
			y,
			.455
		], [
			.1,
			.1,
			.03
		], steel$1, { bevel: .01 });
		s.ring([
			x,
			y,
			.5
		], PORT, .032, .009, steel$1);
		s.bolts([
			x + Math.sign(x) * .06,
			y,
			.12
		], [
			x + Math.sign(x) * .06,
			y,
			.36
		], [
			Math.sign(x),
			0,
			0
		], 2, .013, mech$1);
	}
	for (const x of [
		-.56,
		0,
		.56
	]) {
		s.pipe([
			[
				x,
				-hy,
				.4
			],
			[
				x,
				-hy + .02,
				.62
			],
			[
				x,
				-.24,
				.76
			],
			[
				x,
				0,
				.79
			],
			[
				x,
				.24,
				.76
			],
			[
				x,
				hy - .02,
				.62
			],
			[
				x,
				hy,
				.4
			]
		], .018, x === 0 ? steel$1 : carbon);
		s.pair(() => {
			s.turned([
				x,
				hy,
				.4
			], UP$1, [
				[.01, .036],
				[.04, .034],
				[.05, .022]
			], steel$1);
		});
	}
	s.rod([
		-.58,
		0,
		.79
	], [
		.58,
		0,
		.79
	], .017, steel$1);
	s.pair(() => {
		s.rod([
			-.56,
			.3,
			.71
		], [
			0,
			.3,
			.71
		], .011, steel$1);
		s.rod([
			0,
			.3,
			.71
		], [
			.56,
			.3,
			.71
		], .011, steel$1);
	});
	s.box([
		0,
		0,
		.82
	], [
		.17,
		.09,
		.045
	], mech$1, { bevel: .012 });
	s.box([
		0,
		0,
		.794
	], [
		.12,
		.05,
		.012
	], lamp$1, { bevel: .004 });
	const lumps = Math.ceil(LOAD.length * filled / (POD_FILLS.length - 1));
	for (const [k, [x, y, z, r]] of LOAD.slice(0, lumps).entries()) nugget(s, [
		x,
		y,
		z
	], r, k + 1);
}
/** Spider silk: glowing thread wound on a cradle-mounted spool, a loose end trailing off. */
function silkSpool(s) {
	const wound = [[0, .2]];
	const turns = 22;
	const pitch = .79 / turns;
	for (let k = 0; k < turns; k++) {
		const swell = .31 + .045 * Math.sin((k + .5) / turns * Math.PI);
		wound.push([k * pitch, swell], [(k + .25) * pitch, swell + .013], [(k + .75) * pitch, swell + .013]);
	}
	wound.push([.79, .2]);
	s.turned([
		0,
		-.395,
		.5
	], PORT, wound, (band) => band % 12 === 2 ? light$1 : bone);
	s.pair(() => {
		s.turned([
			0,
			.4,
			.5
		], PORT, [
			[0, .42],
			[.012, .455],
			[.05, .455],
			[.062, .42],
			[.05, .385]
		], steel$1);
		s.turned([
			0,
			.4,
			.5
		], PORT, [
			[0, .4],
			[.035, .4],
			[.04, .36],
			[.04, .17]
		], carbon);
		s.boltRing([
			0,
			.461,
			.5
		], PORT, .42, 18, .0105, mech$1);
		s.ring([
			0,
			.446,
			.5
		], PORT, .345, .012, amber$1);
		for (let k = 0; k < 6; k++) s.within({
			at: [
				0,
				.448,
				.5
			],
			turn: [
				0,
				k * 60,
				0
			]
		}, () => {
			s.box([
				0,
				0,
				.24
			], [
				.07,
				.03,
				.2
			], enamel, {
				bevel: .011,
				taper: [.72, 1]
			});
			s.bolts([
				0,
				.015,
				.3
			], [
				0,
				.015,
				.18
			], PORT, 2, .009);
		});
		s.turned([
			0,
			.43,
			.5
		], PORT, [
			[0, .15],
			[.03, .15],
			[.045, .12],
			[.05, .085],
			[.1, .08],
			[.11, .055],
			[.2, .05]
		], (band) => band < 2 ? steel$1 : band < 4 ? mech$1 : copper$1);
		s.boltRing([
			0,
			.475,
			.5
		], PORT, .125, 8, .012);
		for (const x of [-1, 1]) {
			s.within({
				at: [
					x * .25,
					.6,
					.25
				],
				turn: [
					0,
					x * -27,
					0
				]
			}, () => {
				s.box([
					0,
					0,
					0
				], [
					.075,
					.05,
					.58
				], enamel, { bevel: .013 });
				s.box([
					0,
					.026,
					0
				], [
					.036,
					.014,
					.44
				], carbon, { bevel: .004 });
			});
			s.box([
				x * .4,
				.6,
				0
			], [
				.17,
				.15,
				.045
			], mech$1, { bevel: .012 });
			s.bolts([
				x * .45,
				.6,
				.022
			], [
				x * .35,
				.6,
				.022
			], UP$1, 2, .014);
		}
		s.box([
			0,
			.6,
			.18
		], [
			.36,
			.036,
			.05
		], steel$1, { bevel: .01 });
		s.box([
			0,
			.6,
			.5
		], [
			.2,
			.09,
			.18
		], mech$1, { bevel: .024 });
		s.turned([
			0,
			.645,
			.5
		], PORT, [
			[0, .07],
			[.015, .066],
			[.02, .03]
		], amber$1);
		s.bolts([
			-.075,
			.645,
			.56
		], [
			.075,
			.645,
			.56
		], PORT, 2, .013);
		s.bolts([
			-.075,
			.645,
			.44
		], [
			.075,
			.645,
			.44
		], PORT, 2, .013);
	});
	for (const x of [-.36, .36]) s.rod([
		x,
		-.58,
		.035
	], [
		x,
		.58,
		.035
	], .024, steel$1);
	s.turned([
		-.18,
		-.2,
		.1
	], PORT, [
		[0, .05],
		[.02, .075],
		[.3, .075],
		[.32, .05]
	], (band) => band === 1 ? copper$1 : mech$1);
	s.box([
		.1,
		0,
		.055
	], [
		.26,
		.3,
		.07
	], carbon, { bevel: .014 });
	s.vent([
		.1,
		0,
		.091
	], FORE$1, UP$1, [.17, .2], 7);
	s.pipe([
		[
			.36,
			.3,
			.05
		],
		[
			.47,
			.26,
			.3
		],
		[
			.55,
			.14,
			.6
		]
	], .017, steel$1);
	s.box([
		.36,
		.3,
		.06
	], [
		.08,
		.08,
		.08
	], amber$1, { bevel: .014 });
	s.turned([
		.55,
		.06,
		.62
	], PORT, [
		[0, .062],
		[.012, .064],
		[.026, .04],
		[.054, .04],
		[.068, .064],
		[.08, .062]
	], copper$1);
	s.pipe([
		[
			.16,
			.08,
			.83
		],
		[
			.38,
			.09,
			.75
		],
		[
			.58,
			.1,
			.665
		],
		[
			.68,
			.05,
			.4
		],
		[
			.62,
			-.1,
			.1
		],
		[
			.76,
			-.28,
			.02
		],
		[
			.62,
			-.42,
			.012
		]
	], .0085, light$1, 8, 8);
}
/** The Survey Probe: a long-range sensor round in its launch cradle, nose uncapped. */
function surveyProbe(s) {
	const z = .46;
	s.turned([
		-.62,
		0,
		z
	], FORE$1, [
		[0, .12],
		[.04, .15],
		[.3, .158],
		[.98, .158],
		[1.02, .15]
	], mech$1, { caps: [mech$1, mech$1] });
	plating(s, z, [-.585, -.34], [.148, .158], 6, (k) => k % 3 === 0 ? carbon : bone, {
		lift: .014,
		from: 30
	});
	s.turned([
		-.33,
		0,
		z
	], FORE$1, [
		[0, .158],
		[.004, .172],
		[.034, .172],
		[.038, .158]
	], steel$1);
	plating(s, z, [-.28, .13], [.158, .158], 6, (k) => k === 2 ? bone : enamel, {
		lift: .017,
		from: 0
	});
	s.turned([
		.142,
		0,
		z
	], FORE$1, [
		[0, .158],
		[.004, .18],
		[.05, .18],
		[.054, .158]
	], amber$1);
	s.boltRing([
		.196,
		0,
		z
	], FORE$1, .169, 12, .0075, mech$1);
	plating(s, z, [.215, .36], [.158, .156], 8, (k) => k % 2 === 0 ? bone : carbon, {
		lift: .013,
		from: 22.5
	});
	for (let k = 0; k < 8; k++) if (k % 2 === 1) s.within({
		at: [
			0,
			0,
			z
		],
		turn: [
			0,
			0,
			k * 45 + 45
		]
	}, () => {
		s.turned([
			.288,
			0,
			.166
		], UP$1, [
			[0, .034],
			[.012, .034],
			[.016, .026],
			[.008, .024]
		], (band) => band < 3 ? steel$1 : lens, { caps: [null, lens] });
	});
	s.turned([
		.36,
		0,
		z
	], FORE$1, [
		[0, .17],
		[.012, .176],
		[.036, .172],
		[.046, .14],
		[.05, .11]
	], steel$1);
	s.turned([
		.4,
		0,
		z
	], FORE$1, [
		[0, .105],
		[.03, .112],
		[.075, .108],
		[.12, .09],
		[.15, .066],
		[.158, .05]
	], (band) => band === 1 ? copper$1 : carbon, { caps: [null, mech$1] });
	s.turned([
		.545,
		0,
		z
	], FORE$1, [
		[0, .052],
		[.02, .056],
		[.045, .056],
		[.05, .047],
		[.036, .043]
	], (band) => band < 3 ? steel$1 : rubber$1, { caps: [null, lens] });
	for (const [y, dz, r] of [
		[
			.062,
			.03,
			.021
		],
		[
			-.058,
			.036,
			.019
		],
		[
			0,
			-.066,
			.022
		]
	]) s.turned([
		.5,
		y,
		z + dz
	], FORE$1, [
		[0, r],
		[.035, r],
		[.038, r * .8],
		[.028, r * .74]
	], (band) => band < 2 ? amber$1 : rubber$1, { caps: [null, y === 0 ? light$1 : lens] });
	for (let k = 0; k < 6; k++) s.within({
		at: [
			.375,
			0,
			z
		],
		turn: [
			0,
			0,
			30 + k * 60
		]
	}, () => {
		s.pipe([
			[
				0,
				0,
				.162
			],
			[
				.1,
				0,
				.165
			],
			[
				.2,
				0,
				.13
			],
			[
				.275,
				0,
				.062
			]
		], .0078, steel$1);
		s.box([
			.012,
			0,
			.172
		], [
			.05,
			.034,
			.022
		], mech$1, { bevel: .005 });
	});
	s.ring([
		.645,
		0,
		z
	], FORE$1, .066, .01, steel$1);
	s.ring([
		.56,
		0,
		z
	], FORE$1, .137, .006, steel$1);
	for (let k = 0; k < 4; k++) s.within({
		at: [
			-.46,
			0,
			z
		],
		turn: [
			0,
			0,
			45 + k * 90
		]
	}, () => {
		s.box([
			-.01,
			0,
			.18
		], [
			.21,
			.056,
			.03
		], steel$1, { bevel: .008 });
		for (const x of [
			-.08,
			0,
			.08
		]) s.rod([
			x - .022,
			0,
			.202
		], [
			x + .022,
			0,
			.202
		], .015, copper$1);
		s.plate([
			[.1, .205],
			[-.02, .4],
			[-.19, .42],
			[-.12, .205]
		], "xz", -.0095, .0095, enamel, {
			bevel: .005,
			edge: steel$1
		});
		for (const side of [-1, 1]) {
			s.plate([
				[.055, .225],
				[-.032, .372],
				[-.09, .378],
				[-.05, .225]
			], "xz", side * .0085, side * .0135, carbon, { bevel: .0025 });
			s.bolts([
				-.085,
				side * .0095,
				.235
			], [
				-.145,
				side * .0095,
				.395
			], [
				0,
				side,
				0
			], 4, .0065);
		}
		s.rod([
			.1,
			0,
			.21
		], [
			-.02,
			0,
			.402
		], .0105, steel$1);
		s.rod([
			-.03,
			0,
			.408
		], [
			-.19,
			0,
			.427
		], .0115, k < 2 ? light$1 : amber$1);
	});
	s.ring([
		-.635,
		0,
		z
	], FORE$1, .118, .013, steel$1);
	s.turned([
		-.62,
		0,
		z
	], AFT, [
		[0, .05],
		[.03, .042],
		[.07, .056],
		[.12, .078],
		[.17, .095],
		[.176, .088],
		[.12, .068],
		[.05, .034]
	], (band) => band < 5 ? heat : HERO.bore, {
		caps: [mech$1, HERO.hot],
		tone: (ring) => ring < 5 ? ring / 4.4 : (ring - 5) / 2.2
	});
	for (let k = 0; k < 4; k++) s.within({
		at: [
			-.6,
			0,
			z
		],
		turn: [
			0,
			0,
			k * 90
		]
	}, () => {
		s.rod([
			.02,
			0,
			.1
		], [
			-.085,
			0,
			.07
		], .009, copper$1);
		s.turned([
			-.02,
			0,
			.128
		], AFT, [
			[0, .012],
			[.02, .014],
			[.045, .021],
			[.04, .012]
		], steel$1);
	});
	s.hatch([
		-.06,
		0,
		.6345000000000001
	], FORE$1, UP$1, [.2, .085], carbon);
	s.within({
		at: [
			0,
			0,
			z
		],
		turn: [
			0,
			0,
			58
		]
	}, () => {
		s.pipe([
			[
				-.5,
				0,
				.18
			],
			[
				-.36,
				0,
				.196
			],
			[
				-.1,
				0,
				.19
			],
			[
				.12,
				0,
				.196
			],
			[
				.24,
				0,
				.186
			],
			[
				.34,
				0,
				.17
			]
		], .0105, copper$1);
		for (const x of [-.24, -.02]) s.box([
			x,
			0,
			.187
		], [
			.026,
			.042,
			.03
		], mech$1, { bevel: .005 });
	});
	s.within({
		at: [
			0,
			0,
			z
		],
		turn: [
			0,
			0,
			-58
		]
	}, () => {
		label(s, "SP-01", [
			-.06,
			0,
			.1758
		], FORE$1, UP$1, .048);
		s.mark([
			-.24,
			0,
			.1758
		], [
			0,
			1,
			0
		], UP$1, [.09, .016], amber$1);
	});
	s.vent([
		-.07,
		-.1755,
		z
	], FORE$1, STBD, [.2, .06], 10);
	s.vent([
		-.07,
		.1755,
		z
	], FORE$1, PORT, [.2, .06], 10);
	s.rod([
		-.3,
		.05,
		.62
	], [
		-.42,
		.09,
		.9
	], .0048, steel$1);
	s.turned([
		-.42,
		.09,
		.895
	], [
		-.35,
		.12,
		.9
	], [
		[0, .008],
		[.012, .012],
		[.026, .006]
	], light$1);
	for (const x of [-.2, .27]) {
		s.ring([
			x,
			0,
			z
		], FORE$1, .192, .0165, carbon, { depth: .03 });
		s.ring([
			x,
			0,
			z
		], FORE$1, .192, .0185, steel$1, { depth: .012 });
		s.box([
			x,
			0,
			.673
		], [
			.07,
			.07,
			.034
		], amber$1, { bevel: .01 });
		s.bolts([
			x - .02,
			0,
			.6900000000000001
		], [
			x + .02,
			0,
			.6900000000000001
		], UP$1, 2, .009);
		s.pair(() => {
			s.box([
				x,
				.165,
				.34500000000000003
			], [
				.08,
				.07,
				.06
			], mech$1, { bevel: .012 });
			s.rod([
				x,
				.17,
				.34
			], [
				x,
				.27,
				.05
			], .019, steel$1);
			s.rod([
				x,
				.06,
				.27
			], [
				x,
				.245,
				.09
			], .011, steel$1);
			s.box([
				x,
				.272,
				.045
			], [
				.12,
				.09,
				.045
			], mech$1, { bevel: .012 });
			s.bolts([
				x - .038,
				.272,
				.067
			], [
				x + .038,
				.272,
				.067
			], UP$1, 2, .011);
		});
		s.rod([
			x,
			-.235,
			.11
		], [
			x,
			.235,
			.11
		], .012, steel$1);
	}
	s.pair(() => {
		s.box([
			.035,
			.272,
			.012
		], [
			.9,
			.055,
			.034
		], enamel, { bevel: .01 });
		s.hazard([
			.42,
			.272,
			.029
		], FORE$1, UP$1, [.1, .045], 4);
		s.hazard([
			-.35,
			.272,
			.029
		], FORE$1, UP$1, [.1, .045], 4);
		s.rod([
			-.2,
			.252,
			.09
		], [
			.27,
			.178,
			.33
		], .0085, steel$1);
	});
	s.box([
		-.02,
		-.15,
		.35500000000000004
	], [
		.09,
		.05,
		.05
	], amber$1, { bevel: .01 });
	s.pipe([
		[
			-.02,
			-.17,
			.34
		],
		[
			-.03,
			-.3,
			.22000000000000003
		],
		[
			0,
			-.4,
			.06
		],
		[
			.14,
			-.46,
			.022
		],
		[
			.24,
			-.38,
			.022
		],
		[
			.14,
			-.33,
			.026
		],
		[
			.06,
			-.41,
			.036
		],
		[
			.16,
			-.5,
			.03
		],
		[
			.4,
			-.5,
			.018
		]
	], .0145, rubber$1);
}
/**
* A solar wing along +y from `root`: hinged panels of blue cells in thin steel
* frames, on a yoke, with the harness run down the back of the hinge line.
*/
function solarWing(s, root, panels, width, length) {
	s.turned([
		0,
		root - .07,
		0
	], PORT, [
		[0, .034],
		[.02, .038],
		[.05, .038],
		[.056, .018]
	], steel$1);
	for (const side of [-1, 1]) s.rod([
		0,
		root - .02,
		0
	], [
		side * width * .34,
		root + .045,
		0
	], .0085, steel$1);
	for (let k = 0; k < panels; k++) {
		const y0 = root + .045 + k * (length + .026);
		const middle = y0 + length / 2;
		s.box([
			0,
			middle,
			0
		], [
			width,
			length,
			.016
		], carbon, { bevel: .004 });
		for (const side of [-1, 1]) {
			s.box([
				side * (width / 2 - .007),
				middle,
				.002
			], [
				.014,
				length,
				.024
			], steel$1, { bevel: .004 });
			s.box([
				0,
				middle + side * (length / 2 - .006),
				.002
			], [
				width,
				.012,
				.022
			], steel$1, { bevel: .0035 });
		}
		const columns = Math.max(3, Math.round((width - .03) / .075));
		const rows = Math.max(2, Math.round((length - .026) / .055));
		const [w, h] = [(width - .032) / columns, (length - .028) / rows];
		for (let i = 0; i < columns; i++) {
			for (let j = 0; j < rows; j++) {
				const x = -width / 2 + .016 + (i + .5) * w;
				const y = y0 + .014 + (j + .5) * h;
				s.mark([
					x,
					y,
					.0074
				], FORE$1, UP$1, [w - .006, h - .006], cell);
			}
			const x = -width / 2 + .016 + (i + .5) * w;
			s.mark([
				x,
				middle,
				.0086
			], PORT, UP$1, [length - .03, .0022], steel$1);
		}
		if (k + 1 < panels) for (const x of [-.32, .32]) s.rod([
			x * width - .022,
			y0 + length + .013,
			0
		], [
			x * width + .022,
			y0 + length + .013,
			0
		], .0125, copper$1);
	}
}
/** A blanketed bus: crumpled gold foil in a steel frame, with equipment on its faces. */
function bus(s, size) {
	const [hx, hy, hz] = [
		size[0] / 2,
		size[1] / 2,
		size[2] / 2
	];
	s.box([
		0,
		0,
		0
	], [
		size[0] - .012,
		size[1] - .012,
		size[2] - .012
	], foil$1, { bevel: .03 });
	for (const y of [-hy, hy]) {
		for (const z of [-hz, hz]) s.box([
			0,
			y,
			z
		], [
			size[0],
			.026,
			.026
		], bone, { bevel: .007 });
		for (const x of [-hx, hx]) s.box([
			x,
			y,
			0
		], [
			.026,
			.026,
			size[2]
		], bone, { bevel: .007 });
	}
	for (const x of [-hx, hx]) {
		for (const z of [-hz, hz]) s.box([
			x,
			0,
			z
		], [
			.026,
			size[1],
			.026
		], bone, { bevel: .007 });
		for (const y of [-hy, hy]) for (const z of [-hz, hz]) s.box([
			x,
			y,
			z
		], [
			.05,
			.05,
			.05
		], steel$1, { bevel: .01 });
	}
	s.box([
		hx * .38,
		0,
		hz + .012
	], [
		size[0] * .42,
		size[1] * .66,
		.026
	], bone, { bevel: .007 });
	s.vent([
		hx * .38,
		0,
		hz + .025
	], FORE$1, UP$1, [size[0] * .34, size[1] * .5], 10);
	s.greeble([
		-hx * .45,
		0,
		hz - .004
	], FORE$1, UP$1, [size[0] * .4, size[1] * .68], 9, 5, .06);
	s.pair(() => {
		s.box([
			0,
			hy + .006,
			0
		], [
			size[0] * .56,
			.018,
			size[2] * .56
		], carbon, { bevel: .006 });
		s.hatch([
			-size[0] * .13,
			hy + .0152,
			0
		], FORE$1, PORT, [size[0] * .22, size[2] * .34], enamel);
		s.vent([
			size[0] * .15,
			hy + .0152,
			0
		], FORE$1, PORT, [size[0] * .18, size[2] * .34], 6);
	});
	for (const [x, y] of [[-hx, -hy], [-hx, hy]]) for (const dir of [DOWN, AFT]) s.turned([
		x + dir[0] * .02,
		y,
		-hz + .02 + dir[2] * .03
	], dir, [
		[0, .011],
		[.015, .012],
		[.05, .027],
		[.044, .018]
	], copper$1);
	s.turned([
		hx - .05,
		-hy + .06,
		hz + .02
	], [
		.3,
		-.35,
		1
	], [
		[0, .032],
		[.05, .032],
		[.055, .045],
		[.09, .05],
		[.084, .036]
	], (band) => band < 2 ? steel$1 : carbon, { caps: [null, lens] });
}
/** A telescope barrel of plates, its sunshade open on dark optics. */
function telescope(s, x, radius, length, body) {
	s.turned([
		x,
		0,
		0
	], FORE$1, [
		[0, radius * .86],
		[.015, radius],
		[length * .7, radius],
		[length * .71, radius * 1.1],
		[length, radius * 1.12],
		[length + .004, radius * 1.06],
		[length * .96, radius * .94],
		[length * .5, radius * .86]
	], (band) => band < 2 ? mech$1 : band < 5 ? steel$1 : rubber$1, { caps: [mech$1, lens] });
	const shells = Math.max(6, Math.round(radius * 40));
	plating(s, 0, [x + length * .06, x + length * .66], [radius, radius], shells, (k) => k % 4 === 1 ? enamel : body, {
		lift: .009,
		bolt: .005
	});
	s.ring([
		x + length * .69,
		0,
		0
	], FORE$1, radius * 1.05, .009, amber$1);
	s.boltRing([
		x + length + .001,
		0,
		0
	], FORE$1, radius * 1.09, 16, .0055, mech$1);
}
/** A reflector on its feed legs, looking along `dir` from `at`. */
function dish(s, at, dir, radius, legs = 3) {
	const n = unit(dir);
	const deep = radius * .36;
	s.turned(at, n, [
		[-.03, radius * .16],
		[0, radius * .2],
		[deep * .24, radius * .55],
		[deep * .62, radius * .84],
		[deep, radius],
		[deep + .008, radius],
		[deep * .7, radius * .82],
		[deep * .32, radius * .53],
		[.012, radius * .1]
	], (band) => band < 4 ? carbon : band === 4 ? steel$1 : bone, { caps: [mech$1, copper$1] });
	s.ring(add(at, n, deep + .004), n, radius, .007, steel$1);
	const side = Math.abs(n[2]) > .9 ? FORE$1 : UP$1;
	const u = unit([
		n[1] * side[2] - n[2] * side[1],
		n[2] * side[0] - n[0] * side[2],
		n[0] * side[1] - n[1] * side[0]
	]);
	const v = [
		n[1] * u[2] - n[2] * u[1],
		n[2] * u[0] - n[0] * u[2],
		n[0] * u[1] - n[1] * u[0]
	];
	const focus = add(at, n, radius * .95);
	for (let k = 0; k < legs; k++) {
		const angle = (k + .25) / legs * Math.PI * 2;
		const rim = add(add(add(at, n, deep * .62), u, Math.cos(angle) * radius * .82), v, Math.sin(angle) * radius * .82);
		s.rod(rim, focus, .0058, steel$1);
	}
	s.turned(add(focus, n, -.03), n, [
		[0, .016],
		[.012, .026],
		[.04, .026],
		[.05, .014]
	], (band) => band === 1 ? light$1 : mech$1);
}
/** An instrument slung under the bus: a box with a baffled aperture looking down. */
function instrument(s, at, size, material, aperture) {
	const [x, y, z] = at;
	s.box([
		x,
		y,
		z - size[2] / 2
	], size, material, { bevel: .014 });
	s.box([
		x,
		y,
		z - .012
	], [
		size[0] + .02,
		size[1] + .02,
		.022
	], mech$1, { bevel: .005 });
	s.vent([
		x,
		y - size[1] / 2 - 5e-4,
		z - size[2] * .5
	], FORE$1, STBD, [size[0] * .6, size[2] * .42], 6);
	s.bolts([
		x - size[0] * .38,
		y + size[1] / 2,
		z - size[2] * .2
	], [
		x + size[0] * .38,
		y + size[1] / 2,
		z - size[2] * .2
	], PORT, 3, .008);
	s.turned([
		x,
		y,
		z - size[2]
	], DOWN, [
		[0, aperture],
		[.02, aperture * 1.05],
		[.055, aperture * 1.18],
		[.05, aperture],
		[.015, aperture * .86]
	], (band) => band < 3 ? steel$1 : rubber$1, { caps: [null, lens] });
}
/** Wings hinge toward the viewer, so their cells show. */
const WING_TILT = 34;
const SATELLITES = {
	/** One long wing to port, a scanner drum and a calibration door. */
	"eo-landsat-7"(s) {
		bus(s, [
			.66,
			.36,
			.36
		]);
		telescope(s, .34, .135, .3, bone);
		s.within({
			at: [
				.63,
				0,
				.17
			],
			turn: [
				0,
				-38,
				0
			]
		}, () => {
			s.box([
				.08,
				0,
				0
			], [
				.18,
				.26,
				.018
			], enamel, { bevel: .006 });
			s.rod([
				0,
				-.1,
				0
			], [
				0,
				.1,
				0
			], .012, copper$1);
		});
		s.box([
			.06,
			-.27,
			0
		], [
			.36,
			.17,
			.26
		], bone, { bevel: .022 });
		s.vent([
			.06,
			-.3555,
			.02
		], FORE$1, STBD, [.26, .14], 11);
		label(s, "L7", [
			.06,
			-.3555,
			-.09
		], FORE$1, STBD, .045, carbon);
		s.within({
			at: [
				-.14,
				0,
				0
			],
			turn: [
				0,
				WING_TILT,
				0
			]
		}, () => solarWing(s, .26, 4, .4, .23));
		dish(s, [
			-.27,
			-.05,
			-.27
		], [
			-.2,
			-.4,
			-1
		], .12);
		s.rod([
			-.24,
			-.04,
			-.17
		], [
			-.265,
			-.045,
			-.26
		], .012, steel$1);
	},
	/** A tall instrument stack with one wing on a boom. */
	"eo-terra"(s) {
		bus(s, [
			.92,
			.36,
			.3
		]);
		instrument(s, [
			-.27,
			0,
			-.15
		], [
			.22,
			.28,
			.16
		], foil$1, .062);
		instrument(s, [
			0,
			0,
			-.15
		], [
			.24,
			.3,
			.22
		], enamel, .082);
		instrument(s, [
			.28,
			0,
			-.15
		], [
			.22,
			.26,
			.14
		], bone, .056);
		telescope(s, .47, .1, .16, bone);
		s.within({
			at: [
				-.32,
				0,
				.04
			],
			turn: [
				0,
				WING_TILT,
				0
			]
		}, () => solarWing(s, .27, 5, .38, .19));
		s.truss([
			.28,
			-.05,
			.16
		], [
			.38,
			-.08,
			.4
		], .03, 3, .007, steel$1);
		dish(s, [
			.39,
			-.085,
			.42
		], [
			.8,
			-.35,
			.5
		], .155);
	},
	/** A big tilted microwave dish spinning over a squat bus. */
	"eo-aqua"(s) {
		bus(s, [
			.66,
			.4,
			.28
		]);
		s.turned([
			.2,
			0,
			.14
		], UP$1, [
			[0, .1],
			[.03, .105],
			[.05, .08],
			[.1, .07]
		], (band) => band < 2 ? steel$1 : copper$1);
		s.truss([
			.2,
			0,
			.22
		], [
			.3,
			0,
			.46
		], .05, 3, .0095, steel$1);
		dish(s, [
			.31,
			0,
			.5
		], [
			.86,
			-.12,
			.42
		], .31, 4);
		instrument(s, [
			-.1,
			0,
			-.14
		], [
			.36,
			.3,
			.13
		], enamel, .075);
		instrument(s, [
			.22,
			0,
			-.14
		], [
			.18,
			.24,
			.1
		], bone, .05);
		s.within({
			at: [
				-.2,
				0,
				0
			],
			turn: [
				0,
				WING_TILT,
				0
			]
		}, () => solarWing(s, .28, 4, .36, .21));
	},
	/** A box with one wing, a magnetometer boom and twin dishes: it never leaves its spot. */
	"eo-goes-16"(s) {
		bus(s, [
			.46,
			.44,
			.52
		]);
		s.within({
			at: [
				-.02,
				0,
				.05
			],
			turn: [
				0,
				WING_TILT,
				0
			]
		}, () => solarWing(s, .3, 4, .44, .22));
		s.truss([
			-.23,
			0,
			.12
		], [
			-.84,
			-.12,
			.34
		], .028, 11, .0052, steel$1);
		s.turned([
			-.84,
			-.12,
			.34
		], [
			-1,
			-.2,
			.36
		], [
			[0, .026],
			[.01, .032],
			[.05, .032],
			[.058, .018]
		], (band) => band === 1 ? enamel : steel$1, { caps: [null, light$1] });
		for (const [y, z, r] of [[
			-.1,
			.44,
			.17
		], [
			.15,
			.4,
			.11
		]]) {
			s.rod([
				.1,
				y,
				.26
			], [
				.16,
				y,
				z
			], .014, steel$1);
			dish(s, [
				.17,
				y,
				z
			], [
				1,
				-.12,
				.3
			], r);
		}
		telescope(s, .23, .115, .22, bone);
		instrument(s, [
			.08,
			-.1,
			-.26
		], [
			.2,
			.18,
			.1
		], enamel, .05);
		s.box([
			.06,
			-.265,
			-.06
		], [
			.28,
			.09,
			.26
		], bone, { bevel: .018 });
		s.vent([
			.06,
			-.3105,
			-.03
		], FORE$1, STBD, [.2, .13], 9);
		label(s, "G16", [
			.06,
			-.3105,
			-.14
		], FORE$1, STBD, .04, carbon);
	},
	/** The bus-sized one: a long slab antenna folded along its keel. */
	"eo-envisat"(s) {
		bus(s, [
			1.1,
			.32,
			.32
		]);
		s.within({
			at: [
				0,
				0,
				-.25
			],
			turn: [
				0,
				0,
				18
			]
		}, () => {
			for (let i = 0; i < 5; i++) {
				const x = -.46 + i * .23;
				s.box([
					x,
					0,
					0
				], [
					.216,
					.52,
					.036
				], bone, { bevel: .008 });
				for (let j = 0; j < 9; j++) s.box([
					x,
					-.22 + j * .055,
					-.019
				], [
					.18,
					.034,
					.01
				], copper$1, { bevel: .003 });
				s.box([
					x,
					-.262,
					0
				], [
					.18,
					.012,
					.02
				], enamel, { bevel: .004 });
			}
			s.pair(() => s.truss([
				-.5,
				.15,
				.045
			], [
				.5,
				.15,
				.045
			], .024, 12, .0055, steel$1));
		});
		s.within({
			at: [
				-.46,
				0,
				.05
			],
			turn: [
				0,
				WING_TILT,
				0
			]
		}, () => solarWing(s, .24, 5, .34, .2));
		for (const [x, m] of [[.42, enamel], [.18, bone]]) {
			s.box([
				x,
				-.02,
				.25
			], [
				.19,
				.22,
				.16
			], m, { bevel: .02 });
			s.turned([
				x + .095,
				-.02,
				.26
			], FORE$1, [
				[0, .055],
				[.03, .06],
				[.055, .066],
				[.05, .052]
			], (band) => band < 2 ? steel$1 : rubber$1, { caps: [null, lens] });
		}
		dish(s, [
			-.36,
			-.06,
			.3
		], [
			-.2,
			-.75,
			.7
		], .13);
		s.rod([
			-.36,
			-.02,
			.17
		], [
			-.36,
			-.05,
			.29
		], .013, steel$1);
		label(s, "ENV", [
			-.36,
			-.162,
			-.02
		], FORE$1, STBD, .06, carbon);
	},
	/** All telescope: a fat barrel with a short collar of wings. */
	"eo-worldview-3"(s) {
		telescope(s, -.22, .25, .82, bone);
		s.turned([
			-.24,
			0,
			0
		], AFT, [
			[0, .24],
			[.02, .29],
			[.25, .29],
			[.28, .22],
			[.3, .12]
		], (band) => band === 1 ? foil$1 : steel$1, {
			sides: 8,
			phase: 0,
			caps: [null, mech$1],
			crease: .9
		});
		for (let k = 0; k < 8; k++) {
			const angle = (k + .5) / 8 * Math.PI * 2;
			const [y, z] = [Math.cos(angle) * .268, Math.sin(angle) * .268];
			s.box([
				-.37,
				y,
				z
			], [
				.24,
				.02,
				.02
			], bone, { bevel: .005 });
		}
		for (let k = 0; k < 6; k++) s.within({
			at: [
				-.36,
				0,
				0
			],
			turn: [
				0,
				0,
				k * 60 + 30
			]
		}, () => {
			s.rod([
				0,
				0,
				.26
			], [
				0,
				0,
				.37
			], .016, steel$1);
			s.box([
				0,
				0,
				.35
			], [
				.09,
				.05,
				.04
			], copper$1, { bevel: .01 });
			s.plate([
				[-.15, .38],
				[.15, .38],
				[.19, .78],
				[-.19, .78]
			], "xz", -.009, .009, carbon, {
				bevel: .004,
				edge: steel$1
			});
			for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) {
				const share = (i + .5) / 5;
				const width = .29 + .075 * share;
				const x = -width / 2 + (j + .5) / 4 * width;
				for (const side of [PORT, STBD]) s.mark([
					x,
					side[1] * .0088,
					.39 + share * .38
				], FORE$1, side, [width / 4 - .007, .068], cell);
			}
		});
		s.hatch([
			.02,
			0,
			.2595
		], FORE$1, UP$1, [.18, .09], carbon);
		dish(s, [
			-.1,
			-.28,
			-.32
		], [
			.15,
			-.4,
			-1
		], .1);
		s.rod([
			-.1,
			-.2,
			-.2
		], [
			-.1,
			-.27,
			-.31
		], .012, steel$1);
		s.turned([
			.3,
			0,
			.268
		], UP$1, [
			[0, .026],
			[.016, .028],
			[.03, .02]
		], lamp$1);
	}
};
/** The Mineral Scan's emitter: the nose array on a bench mount, cabled to its test set. */
function mineralScan(s) {
	s.turned([
		0,
		0,
		0
	], UP$1, [
		[0, .4],
		[.02, .43],
		[.05, .43],
		[.065, .4],
		[.07, .34],
		[.105, .33],
		[.115, .3]
	], (band) => band < 2 ? mech$1 : band < 4 ? steel$1 : carbon, { caps: [null, carbon] });
	s.boltRing([
		0,
		0,
		.066
	], UP$1, .37, 18, .0125, mech$1);
	for (let k = 0; k < 36; k++) {
		const angle = k / 36 * Math.PI * 2;
		const out = [
			Math.cos(angle),
			Math.sin(angle),
			0
		];
		s.mark([
			out[0] * .315,
			out[1] * .315,
			.1115
		], out, UP$1, [k % 3 === 0 ? .03 : .016, .005], stencil$1);
	}
	s.turned([
		0,
		0,
		.11
	], UP$1, [
		[0, .17],
		[.03, .17],
		[.05, .13],
		[.11, .12],
		[.13, .15],
		[.15, .15]
	], (band) => band < 2 ? steel$1 : band === 3 ? copper$1 : mech$1);
	s.box([
		0,
		0,
		.29
	], [
		.18,
		.48,
		.07
	], enamel, { bevel: .022 });
	s.pair(() => {
		s.plate([
			[-.09, .27],
			[.09, .27],
			[.075, .56],
			[.045, .66],
			[-.045, .66],
			[-.075, .56]
		], "xz", .2, .245, enamel, {
			bevel: .011,
			edge: steel$1
		});
		s.plate([
			[-.052, .32],
			[.052, .32],
			[.04, .52],
			[-.04, .52]
		], "xz", .243, .252, carbon, { bevel: .003 });
		s.turned([
			0,
			.2,
			.595
		], PORT, [
			[-.04, .05],
			[.044, .05],
			[.05, .062],
			[.07, .062],
			[.078, .042]
		], (band) => band < 1 ? copper$1 : steel$1);
		s.boltRing([
			0,
			.271,
			.595
		], PORT, .046, 6, .0085, mech$1);
		s.bolts([
			-.06,
			.245,
			.29
		], [
			.06,
			.245,
			.29
		], PORT, 3, .012);
	});
	s.turned([
		.12,
		.225,
		.43
	], [
		0,
		0,
		-1
	], [
		[0, .03],
		[.01, .042],
		[.14, .042],
		[.15, .03]
	], (band) => band === 1 ? amber$1 : steel$1);
	s.turned([
		-.2,
		0,
		.595
	], FORE$1, [
		[0, .06],
		[.015, .1],
		[.09, .115],
		[.22, .115],
		[.24, .09]
	], (band) => band === 2 ? bone : band === 1 ? carbon : steel$1, { caps: [mech$1, mech$1] });
	s.vent([
		-.045,
		0,
		.7105
	], PORT, UP$1, [.1, .1], 6);
	s.boltRing([
		-.186,
		0,
		.595
	], AFT, .078, 8, .009);
	s.within({
		at: [
			-.02,
			0,
			.595
		],
		scale: 3.2
	}, () => scanner(s, "scan-standard"));
	s.box([
		-.36,
		-.3,
		.09
	], [
		.26,
		.2,
		.18
	], bone, { bevel: .02 });
	s.box([
		-.36,
		-.402,
		.1
	], [
		.2,
		.012,
		.12
	], carbon, { bevel: .004 });
	s.mark([
		-.395,
		-.409,
		.115
	], FORE$1, STBD, [.1, .06], light$1);
	for (const x of [-.31, -.285]) s.bolts([
		x,
		-.408,
		.13
	], [
		x,
		-.408,
		.09
	], STBD, 2, .009, amber$1);
	s.pipe([
		[
			-.36,
			-.24,
			.17
		],
		[
			-.4,
			-.12,
			.3
		],
		[
			-.42,
			-.02,
			.5
		],
		[
			-.33,
			0,
			.6
		],
		[
			-.2,
			0,
			.6
		]
	], .0165, rubber$1);
}
const ITEM_BUILDERS = {
	"ore-pod-0": (s) => orePod(s, 0),
	"ore-pod-1": (s) => orePod(s, 1),
	"ore-pod-2": (s) => orePod(s, 2),
	"ore-pod-3": (s) => orePod(s, 3),
	"ore-pod-4": (s) => orePod(s, 4),
	"ore-pod-5": (s) => orePod(s, 5),
	"ore-pod-6": (s) => orePod(s, 6),
	"silk-spool": silkSpool,
	"tool-mineral_scan": mineralScan,
	"tool-survey_probe": surveyProbe,
	...SATELLITES
};
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/occlusion.ts
/**
* Contact shadow between parts: how much of the space just off a surface is
* filled by something else. A part's faces are splatted into a coarse grid and
* blurred at two widths; a renderer looks the grid up a little way out along
* the surface normal, where a bare plate reads empty and a joint, a socket or
* the underside of a pod reads full. WebGL2 samples it as a 3D texture, the
* Canvas 2D twin through `occlusionAt`.
*/
const OCCLUSION = {
	/** How far off the surface each blur is read, in cells. */
	nearCells: 2.6,
	farCells: 5.6,
	nearBlur: 2,
	farBlur: 5,
	nearGain: 1.5,
	farGain: 2.1,
	/** The darkest a crevice gets. */
	floor: .16
};
/** Heights over the deck (model units) at which the model above it is felt, and how much. */
const GROUND = [
	[.03, 1.1],
	[.09, 1],
	[.17, .8],
	[.27, .6]
];
/** Cells along the longest side of a grid. */
const RESOLUTION = 88;
function blurAxis(source, target, size, axis, radius) {
	const [nx, ny] = size;
	const stride = axis === 0 ? 1 : axis === 1 ? nx : nx * ny;
	const length = size[axis];
	const [oa, ob] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
	const strideOf = (k) => k === 0 ? 1 : k === 1 ? nx : nx * ny;
	const scale = 1 / (2 * radius + 1);
	for (let a = 0; a < size[oa]; a++) for (let b = 0; b < size[ob]; b++) {
		const base = a * strideOf(oa) + b * strideOf(ob);
		let sum = 0;
		for (let i = 0; i <= radius && i < length; i++) sum += source[base + i * stride];
		for (let i = 0; i < length; i++) {
			target[base + i * stride] = sum * scale;
			if (i + radius + 1 < length) sum += source[base + (i + radius + 1) * stride];
			if (i - radius >= 0) sum -= source[base + (i - radius) * stride];
		}
	}
}
function blurred(source, size, radius) {
	let from = Float32Array.from(source);
	let to = new Float32Array(source.length);
	for (const axis of [
		0,
		1,
		2
	]) {
		blurAxis(from, to, size, axis, radius);
		[from, to] = [to, from];
	}
	return from;
}
/** Splat every part's faces into one grid. */
function occlusionGrid(parts) {
	const min = [
		1e400,
		1e400,
		1e400
	];
	const max = [
		-1e400,
		-1e400,
		-1e400
	];
	for (const v of parts) for (let i = 0; i < v.length; i += 8) for (let k = 0; k < 3; k++) {
		min[k] = Math.min(min[k], v[i + k]);
		max[k] = Math.max(max[k], v[i + k]);
	}
	const cell = Math.max(...[
		0,
		1,
		2
	].map((k) => max[k] - min[k]), .05) / RESOLUTION;
	const margin = OCCLUSION.farBlur + 3;
	const origin = min.map((value) => value - margin * cell);
	const size = [
		0,
		1,
		2
	].map((k) => Math.ceil((max[k] - min[k]) / cell) + margin * 2 + 1);
	const [nx, ny, nz] = size;
	const filled = new Float32Array(nx * ny * nz);
	const step = cell * .7;
	for (const v of parts) for (let i = 0; i < v.length; i += 24) {
		const [ax, ay, az] = [
			v[i],
			v[i + 1],
			v[i + 2]
		];
		const [ux, uy, uz] = [
			v[i + 8] - ax,
			v[i + 9] - ay,
			v[i + 10] - az
		];
		const [wx, wy, wz] = [
			v[i + 16] - ax,
			v[i + 17] - ay,
			v[i + 18] - az
		];
		const rows = Math.max(1, Math.ceil(Math.hypot(ux, uy, uz) / step));
		const columns = Math.max(1, Math.ceil(Math.hypot(wx, wy, wz) / step));
		for (let r = 0; r <= rows; r++) {
			const s = r / rows;
			const last = Math.ceil(columns * (1 - s));
			for (let c = 0; c <= last; c++) {
				const t = Math.min(1 - s, c / columns);
				const x = Math.round((ax + ux * s + wx * t - origin[0]) / cell);
				const y = Math.round((ay + uy * s + wy * t - origin[1]) / cell);
				const z = Math.round((az + uz * s + wz * t - origin[2]) / cell);
				filled[x + nx * (y + ny * z)] = 1;
			}
		}
	}
	const near = blurred(filled, size, OCCLUSION.nearBlur);
	const far = blurred(filled, size, OCCLUSION.farBlur);
	const data = new Uint8Array(filled.length * 2);
	for (let i = 0; i < filled.length; i++) {
		data[i * 2] = Math.min(255, Math.round(near[i] * 255));
		data[i * 2 + 1] = Math.min(255, Math.round(far[i] * 255 * 2));
	}
	return {
		origin,
		cell,
		size,
		data
	};
}
function sample(grid, x, y, z, channel) {
	const [nx, ny, nz] = grid.size;
	const gx = Math.min(nx - 1.001, Math.max(0, (x - grid.origin[0]) / grid.cell));
	const gy = Math.min(ny - 1.001, Math.max(0, (y - grid.origin[1]) / grid.cell));
	const gz = Math.min(nz - 1.001, Math.max(0, (z - grid.origin[2]) / grid.cell));
	const [ix, iy, iz] = [
		gx | 0,
		gy | 0,
		gz | 0
	];
	const [fx, fy, fz] = [
		gx - ix,
		gy - iy,
		gz - iz
	];
	const at = (a, b, c) => grid.data[(ix + a + nx * (iy + b + ny * (iz + c))) * 2 + channel];
	const lerp = (a, b, t) => a + (b - a) * t;
	return lerp(lerp(lerp(at(0, 0, 0), at(1, 0, 0), fx), lerp(at(0, 1, 0), at(1, 1, 0), fx), fy), lerp(lerp(at(0, 0, 1), at(1, 0, 1), fx), lerp(at(0, 1, 1), at(1, 1, 1), fx), fy), fz) / 255;
}
/** Open sky at a surface point, 1 in the clear to `OCCLUSION.floor` in a crevice. */
function occlusionAt(grid, x, y, z, nx, ny, nz) {
	const near = OCCLUSION.nearCells * grid.cell;
	const far = OCCLUSION.farCells * grid.cell;
	const filled = sample(grid, x + nx * near, y + ny * near, z + nz * near, 0) * OCCLUSION.nearGain + sample(grid, x + nx * far, y + ny * far, z + nz * far, 1) * .5 * OCCLUSION.farGain;
	return Math.max(OCCLUSION.floor, 1 - filled);
}
/**
* Open sky at a point of the deck under a standing model: its own grid read straight up from
* there, so the hull, its legs and its feet lay a soft shadow whatever the key does. `up` is
* the deck's vertical in the grid's space.
*/
function groundAt(grid, x, y, z, up) {
	let filled = 0;
	for (const [height, weight] of GROUND) filled += sample(grid, x + up[0] * height, y + up[1] * height, z + up[2] * height, 1) * .5 * weight;
	return Math.max(OCCLUSION.floor, 1 - filled);
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hangarModel.ts
/**
* The hangar's hero models (art canon, "Menu stage"), split at their mounts:
* the hull a pilot flies with the loadout they chose, each module a part of
* its own that can fly out along its mount axis, be lifted, and be swapped.
* The hardware itself is drawn in `hero/`; this module places it, measures it
* and keeps every finished part, so swapping back to a module is free.
*
* Model space: x forward (fore), y to port, z up; a hull reaches about radius
* 1. Vertices are `hero/solid.ts` floats.
*/
/** The deck the landing gear stands on. */
const STAGE_FLOOR_Z = -.3;
function measure(vertices) {
	const min = [
		1e400,
		1e400,
		1e400
	];
	const max = [
		-1e400,
		-1e400,
		-1e400
	];
	const hot = [
		0,
		0,
		0
	];
	let hotCount = 0;
	for (let i = 0; i < vertices.length; i += 8) {
		for (let k = 0; k < 3; k++) {
			min[k] = Math.min(min[k], vertices[i + k]);
			max[k] = Math.max(max[k], vertices[i + k]);
		}
		if (Math.floor(vertices[i + 6] + .001) === HERO.hot) {
			hotCount++;
			for (let k = 0; k < 3; k++) hot[k] = hot[k] + vertices[i + k];
		}
	}
	const middle = (k) => (min[k] + max[k]) / 2;
	const anchor = [
		middle(0),
		middle(1),
		middle(2)
	];
	let radius = 0;
	for (let i = 0; i < vertices.length; i += 8) radius = Math.max(radius, Math.hypot(vertices[i] - anchor[0], vertices[i + 1] - anchor[1], vertices[i + 2] - anchor[2]));
	const glows = [];
	if (hotCount > 0) {
		const at = [
			hot[0] / hotCount,
			hot[1] / hotCount,
			hot[2] / hotCount
		];
		let spread = 0;
		for (let i = 0; i < vertices.length; i += 8) if (Math.floor(vertices[i + 6] + .001) === HERO.hot) spread = Math.max(spread, Math.hypot(vertices[i] - at[0], vertices[i + 1] - at[1], vertices[i + 2] - at[2]));
		glows.push({
			at,
			radius: spread
		});
	}
	return {
		anchor,
		radius,
		corners: extremes(vertices),
		glows
	};
}
/** The farthest point each way, faces, edges and corners of a cube alike. */
function extremes(vertices) {
	const points = [];
	for (let k = 0; k < 27; k++) {
		const way = [
			k % 3 - 1,
			Math.floor(k / 3) % 3 - 1,
			Math.floor(k / 9) - 1
		];
		if (k === 13) continue;
		let best = -1e400;
		let at = 0;
		for (let i = 0; i < vertices.length; i += 8) {
			const reach = vertices[i] * way[0] + vertices[i + 1] * way[1] + vertices[i + 2] * way[2];
			if (reach > best) {
				best = reach;
				at = i;
			}
		}
		points.push([
			vertices[at],
			vertices[at + 1],
			vertices[at + 2]
		]);
	}
	return points;
}
const finished = /* @__PURE__ */ new Map();
/** Build a part once and keep it: a module looks the same every time it is fitted. */
function part(key, slot, side, moduleId, mount, seed, build) {
	const known = finished.get(key);
	if (known) return known;
	const solid = new Solid(seed);
	solid.within(side === -1 ? { scale: [
		1,
		-1,
		1
	] } : {}, () => build(solid));
	const vertices = Float32Array.from(solid.vertices);
	const mirror = (v) => side === -1 ? [
		v[0],
		-v[1],
		v[2]
	] : v;
	const made = {
		slot,
		side,
		moduleId,
		vertices,
		alone: occlusionGrid([vertices]),
		axis: unit(mirror(mount.axis)),
		travel: mount.travel,
		seam: mirror(mount.at),
		...measure(vertices)
	};
	finished.set(key, made);
	return made;
}
/** The loadout mount a part fills, or null for what a refit never moves. */
function mountOf(piece) {
	const slot = piece?.slot;
	return slot === void 0 || slot === "core" || slot === "gear" || slot === "tool" || slot === "drone" ? null : slot;
}
const FIXED = {
	at: [
		0,
		0,
		0
	],
	axis: [
		0,
		0,
		1
	],
	travel: 0
};
const PAIR = [1, -1];
function scoutParts(loadout) {
	const parts = [part("scout", "core", 0, null, FIXED, 3, scoutCore), part("scout:gear", "gear", 0, null, FIXED, 3, (s) => scoutGear(s, STAGE_FLOOR_Z))];
	const { wing, mainEngine, nacelle: pod, laser: gun, scanner: nose } = SCOUT_MOUNT;
	for (const side of PAIR) parts.push(part(`scout:${loadout.hull}:${side}`, "hull", side, loadout.hull, {
		at: wing,
		axis: [
			-.12,
			1,
			.1
		],
		travel: .4
	}, 11, (s) => scoutWing(s, loadout.hull)));
	parts.push(part(`scout:${loadout.engine}:0`, "engine", 0, loadout.engine, {
		at: mainEngine,
		axis: [
			-1,
			0,
			-.06
		],
		travel: .42
	}, 17, (s) => s.within({ at: mainEngine }, () => engine(s, loadout.engine))));
	for (const side of PAIR) parts.push(part(`scout:${loadout.engine}:${side}`, "engine", side, loadout.engine, {
		at: [
			pod[0],
			pod[1] - .077,
			pod[2]
		],
		axis: [
			.02,
			.62,
			.9
		],
		travel: .5
	}, 19, (s) => s.within({ at: pod }, () => nacelle(s, loadout.engine))));
	for (const side of PAIR) parts.push(part(`scout:${loadout.laser}:${side}`, "laser", side, loadout.laser, {
		at: gun,
		axis: [
			.62,
			.62,
			.62
		],
		travel: .4
	}, 23, (s) => s.within({ at: gun }, () => laser(s, loadout.laser))));
	parts.push(part(`scout:${loadout.scanner}`, "scanner", 0, loadout.scanner, {
		at: nose,
		axis: [
			1,
			0,
			.22
		],
		travel: .34
	}, 29, (s) => s.within({
		at: nose,
		scale: .9
	}, () => scanner(s, loadout.scanner))));
	return parts;
}
function haulerParts(loadout, utility) {
	const scale = HAULER_SCALE;
	const seat = (v) => [
		v[0] * scale,
		v[1] * scale,
		v[2] * scale
	];
	const { sponson, engine: stern, laser: gun, towRig: rig } = HAULER_MOUNT;
	const parts = [part("hauler", "core", 0, null, FIXED, 5, (s) => s.within({ scale }, () => haulerCore(s))), part("hauler:gear", "gear", 0, null, FIXED, 5, (s) => s.within({ scale }, () => haulerGear(s, STAGE_FLOOR_Z / scale)))];
	if (utility) parts.push(part(`hauler:${utility}`, "tool", 0, null, FIXED, 31, (s) => s.within({ scale }, () => haulerTool(s, utility))));
	for (const side of PAIR) parts.push(part(`hauler:${loadout.hull}:${side}`, "hull", side, loadout.hull, {
		at: seat(sponson),
		axis: [
			0,
			1,
			.22
		],
		travel: .34
	}, 11, (s) => s.within({
		at: seat(sponson),
		scale
	}, () => haulerSponson(s, loadout.hull))));
	for (const side of PAIR) parts.push(part(`hauler:${loadout.engine}:${side}`, "engine", side, loadout.engine, {
		at: seat(stern),
		axis: [
			-1,
			.12,
			.1
		],
		travel: .34
	}, 17, (s) => s.within({
		at: seat(stern),
		scale: scale * 1.16
	}, () => engine(s, loadout.engine))));
	for (const side of PAIR) parts.push(part(`hauler:${loadout.laser}:${side}`, "laser", side, loadout.laser, {
		at: seat(gun),
		axis: [
			.25,
			0,
			1
		],
		travel: .34
	}, 23, (s) => s.within({
		at: seat(gun),
		scale: scale * 1.45
	}, () => laser(s, loadout.laser))));
	parts.push(part(`hauler:${loadout.towRig}`, "towRig", 0, loadout.towRig, {
		at: seat(rig),
		axis: [
			-1,
			0,
			.45
		],
		travel: .36
	}, 37, (s) => s.within({
		at: seat(rig),
		scale: scale * 1.15
	}, () => towRig(s, loadout.towRig))));
	return parts;
}
/** The hero model for `kitId` with `loadout` mounted: the hull first, then each mount in slot order. */
function buildHangarModel(kitId, loadout, utility) {
	const slots = kitSlots(kitId);
	const parts = kitId === "scout" ? scoutParts(loadout) : haulerParts(loadout, utility);
	parts.sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot));
	return {
		parts,
		whole: occlusionGrid(parts.map((each) => each.vertices))
	};
}
/**
* One finished object on its own: centred over the deck, its farthest point
* `size` from the centre, standing on the deck or hovering `hover` above it.
*/
function display(key, size, hover, turn, build) {
	const draft = new Solid(7);
	draft.within({ turn: [
		turn,
		0,
		0
	] }, () => build(draft));
	const { anchor, radius, corners } = measure(Float32Array.from(draft.vertices));
	const low = Math.min(...corners.map((corner) => corner[2]));
	const scale = size / radius;
	const made = part(key, "core", 0, null, FIXED, 7, (s) => s.within({
		at: [
			-anchor[0] * scale,
			-anchor[1] * scale,
			STAGE_FLOOR_Z + hover - low * scale
		],
		scale
	}, () => s.within({ turn: [
		turn,
		0,
		0
	] }, () => build(s))));
	return {
		parts: [made],
		whole: made.alone
	};
}
/** The bay's drone, built round its own origin: the stage flies it. */
function buildDrone() {
	return part("drone", "drone", 0, null, FIXED, 53, serviceDrone);
}
/** One module alone, turned to its telling side: the compare cards' renders. */
function buildModuleModel(kitId, id, slot) {
	const build = {
		hull: (s) => kitId === "scout" ? scoutWing(s, id) : haulerSponson(s, id),
		engine: (s) => engine(s, id),
		laser: (s) => laser(s, id),
		towRig: (s) => towRig(s, id),
		scanner: (s) => scanner(s, id)
	};
	const turn = {
		hull: kitId === "scout" ? 155 : 170,
		engine: 58,
		laser: 0,
		towRig: -110,
		scanner: 0
	}[slot];
	return display(`card:${kitId}:${id}`, .9, 0, turn, build[slot]);
}
function isHeroItem(model) {
	return model in ITEM_BUILDERS;
}
/** One inventory item as a stage model. Satellites hover; everything else stands on the deck. */
function buildItemModel(model) {
	if (isHeroItem(model)) {
		const satellite = model.startsWith("eo-");
		return display(model, .8, satellite ? .3 : 0, satellite ? 4 : 0, ITEM_BUILDERS[model]);
	}
	const utility = model.slice(5);
	return display(model, .8, .02, 0, (s) => haulerTool(s, utility));
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/heroLight.ts
/**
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
/** Paint, light and glow take the crew color; `base` scales it for those. */
const FINISH = {
	[HERO.paint]: {
		base: [
			.6,
			.6,
			.62
		],
		metal: 0,
		rough: .44,
		coat: .8,
		chip: 1,
		plates: 1,
		glow: 0
	},
	[HERO.ceramic]: {
		base: [
			.7,
			.69,
			.65
		],
		metal: 0,
		rough: .56,
		coat: .25,
		chip: .8,
		plates: 1,
		glow: 0
	},
	[HERO.steel]: {
		base: [
			.56,
			.58,
			.61
		],
		metal: 1,
		rough: .34,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.mech]: {
		base: [
			.1,
			.108,
			.122
		],
		metal: .35,
		rough: .56,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.glass]: {
		base: [
			.015,
			.035,
			.055
		],
		metal: 0,
		rough: .03,
		coat: 1,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.hot]: {
		base: [
			0,
			0,
			0
		],
		metal: 0,
		rough: 1,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 1
	},
	[HERO.light]: {
		base: [
			0,
			0,
			0
		],
		metal: 0,
		rough: 1,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 1
	},
	[HERO.rubber]: {
		base: [
			.022,
			.024,
			.028
		],
		metal: 0,
		rough: .82,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.copper]: {
		base: [
			.72,
			.38,
			.22
		],
		metal: 1,
		rough: .3,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.amber]: {
		base: [
			.8,
			.42,
			.06
		],
		metal: 0,
		rough: .46,
		coat: .5,
		chip: .7,
		plates: 0,
		glow: 0
	},
	[HERO.slate]: {
		base: [
			.085,
			.105,
			.128
		],
		metal: 0,
		rough: .46,
		coat: .55,
		chip: .9,
		plates: 1,
		glow: 0
	},
	[HERO.lamp]: {
		base: [
			0,
			0,
			0
		],
		metal: 0,
		rough: 1,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 1
	},
	[HERO.stencil]: {
		base: [
			.8,
			.82,
			.82
		],
		metal: 0,
		rough: .62,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.foil]: {
		base: [
			.86,
			.58,
			.2
		],
		metal: .72,
		rough: .3,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.deck]: {
		base: [
			.015,
			.021,
			.029
		],
		metal: 0,
		rough: .62,
		coat: .05,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.heat]: {
		base: [
			.6,
			.6,
			.6
		],
		metal: 1,
		rough: .28,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.carbon]: {
		base: [
			.026,
			.028,
			.032
		],
		metal: 0,
		rough: .42,
		coat: .8,
		chip: .35,
		plates: 0,
		glow: 0
	},
	[HERO.bore]: {
		base: [
			.075,
			.07,
			.068
		],
		metal: .5,
		rough: .62,
		coat: 0,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.enamel]: {
		base: [
			.56,
			.56,
			.58
		],
		metal: 0,
		rough: .4,
		coat: .7,
		chip: .9,
		plates: 0,
		glow: 0
	},
	[HERO.bone]: {
		base: [
			.66,
			.65,
			.61
		],
		metal: 0,
		rough: .5,
		coat: .35,
		chip: .7,
		plates: 0,
		glow: 0
	},
	[HERO.cell]: {
		base: [
			.012,
			.028,
			.105
		],
		metal: .25,
		rough: .2,
		coat: .55,
		chip: 0,
		plates: 0,
		glow: 0
	},
	[HERO.lens]: {
		base: [
			.05,
			.03,
			.09
		],
		metal: .6,
		rough: .08,
		coat: 1,
		chip: 0,
		plates: 0,
		glow: 0
	}
};
/** Heat stains on a bell, from its cool throat flange (0) to the lip (1): bare, straw, bronze, violet, blue. */
const HEAT_STOPS = [
	[0, [
		.58,
		.59,
		.6
	]],
	[.24, [
		.66,
		.53,
		.33
	]],
	[.44, [
		.56,
		.33,
		.2
	]],
	[.62, [
		.34,
		.24,
		.42
	]],
	[.8, [
		.2,
		.33,
		.52
	]],
	[1, [
		.46,
		.49,
		.52
	]]
];
const HERO_LIGHT = {
	/** Crew paint deepens the identity color by this power. */
	paintPower: 1.7,
	chipColor: [
		.62,
		.65,
		.68
	],
	/** Chips reach this far in from an edge at most, in hull radii. */
	chipReach: .0095,
	/** Edges that meet the oncoming dust wear this many times further back. */
	leadingWear: 2.4,
	/** The flanks wear a deeper coat than the decks: its share of the paint, and its tint. */
	flankPaint: [
		.72,
		.64,
		.72
	],
	/** One plate in this many was replaced and never painted to match; how far it fades to grey. */
	patchShare: .2,
	patchFade: .55,
	patchColor: [
		.3,
		.34,
		.36
	],
	/** Sun and dust bleach the coat in broad patches: how far toward its own grey, and how much darker. */
	weather: .26,
	weatherDark: .26,
	/** Dirt gathers this far in from each seam, and this dark; each plate bows a little to the light. */
	seamDirt: .4,
	seamDirtReach: .011,
	bow: .1,
	/**
	* Access hatches: each plate splits into this many cells along and across, this share of them
	* holds a hatch `hatchInset` in from its cell, and some hatches are vents with slats.
	*/
	hatchCells: [3, 2],
	hatchShare: .36,
	hatchInset: .0075,
	hatchDepth: .5,
	hatchTone: .34,
	ventShare: .1,
	ventPitch: .0072,
	ventDepth: .62,
	/** Fine scratches along the hull, down to primer. */
	scratch: .3,
	/** Soot: where it starts, forward of the bells, where it is thickest, and how dark. */
	sootFrom: -.22,
	sootFull: -.72,
	soot: .55,
	/** Patches of dulled and rubbed finish break every reflection up. */
	roughen: .42,
	/** Every hard edge is rounded over this width, and its normal leans this far out at the corner. */
	bevel: .0052,
	bevelLean: .95,
	/** The thin line of worn light along it. */
	edgeWidth: .0026,
	edgeGain: .16,
	/** Plates bow outward, sit a little askew, and fall into the grooves between them. */
	pillow: .16,
	askew: .055,
	groove: .0042,
	grooveLean: .6,
	rivetLean: .55,
	/** Sheet metal is never quite flat: how far, and how often, a surface wanders. */
	warp: .07,
	warpScale: 9,
	/** Foil is crumpled over its blanket: how far it leans, and how fine the creases are. */
	crumple: .62,
	crumpleScale: 19,
	/** Width of one tow of carbon twill. */
	weave: .0065,
	/** Plates: length and height of the courses, seam half-width, rivet pitch and radius. */
	plateLength: .21,
	plateHeight: .105,
	seam: .0016,
	seamDepth: .55,
	/** The far lip of each seam catches the key. */
	seamLip: .12,
	plateTone: .16,
	rivetPitch: .021,
	rivetInset: .008,
	rivetRadius: .0021,
	/** Grime: how much it darkens, and how far soot reaches forward of the bells. */
	grime: .42,
	/** Fill from the whole bay, above and below. */
	sky: [
		.15,
		.2,
		.28
	],
	ground: [
		.035,
		.055,
		.07
	],
	/** Cool rim from behind the model, world axes. */
	rimDirection: unitRgb(.5, .76, .42),
	rimColor: hexToRgb("#7DD3FC"),
	rimDiffuse: .75,
	rimEdge: 2.2,
	rimSpecular: 2.4,
	/** Warm fill from the bay's lamps, low on the near right. */
	warmDirection: unitRgb(.78, -.6, .12),
	warmColor: [
		1,
		.52,
		.2
	],
	warmGain: .42,
	warmSpecular: .7,
	/** The share of the low-key fire's edge light that washes over whole faces. */
	warmWash: .3,
	/** The key: its color and strength on a surface turned full to it, and its highlight's. */
	keyColor: [
		1.66,
		1.46,
		1.2
	],
	keySpecular: 2.6,
	specularMost: 5,
	/**
	* The bay mirrored in metal and gloss: rows of overhead lamps, by how far behind the zenith each
	* hangs (y over z) and how bright it burns, a lit horizon, wall lamps and a dark floor.
	*/
	strip: [
		5.6,
		5.9,
		6.3
	],
	strips: [
		[-.95, .5],
		[.12, .8],
		[1.22, 1],
		[2.5, .85]
	],
	stripHalfWidth: .15,
	/** Each row is broken into lamps this far apart (x over z), lit for this share of it. */
	lampPitch: 1.35,
	lampShare: .74,
	horizon: [
		.34,
		.44,
		.52
	],
	ceiling: [
		.05,
		.07,
		.1
	],
	deck: [
		.04,
		.075,
		.09
	],
	hotColor: [
		1.5,
		1.95,
		2.05
	],
	/** What a hot throat paints on the wall of its bell: near it, then where the metal only glows. */
	boreNear: [
		.75,
		1.15,
		1.25
	],
	boreFar: [
		.62,
		.17,
		.045
	],
	lampColor: [
		2,
		1.35,
		.7
	],
	lightGain: 1.75,
	/** A module under the pointer. */
	highlightFill: .012,
	highlightEdge: .15,
	/** A module held up for comparison: how much of its own surface goes, its glow and its lit edges. */
	ghostClear: .62,
	ghostFill: .05,
	ghostLine: .9,
	/** Seat flash: a hot collar at the mount, not the whole part. */
	flashColor: [
		2.4,
		1.9,
		1.2
	],
	flashReach: .13,
	/** How dark the key's shadow falls. */
	shadow: .86,
	/** The bay is lit under the turntable's key, and fades into the dark with distance from it. */
	bayLevel: .4,
	fogColor: hexToRgb("#0A1424"),
	fogNear: 1.2,
	fogFar: 6.4,
	fogMost: .86,
	/** Behind the glass: the console's top, its cell size, how far a sight line is followed, its lights. */
	consoleTop: .168,
	consoleCell: .0105,
	cabinDepth: .3,
	cabin: [
		.012,
		.03,
		.036
	],
	consoleCool: [
		.35,
		1.5,
		1.45
	],
	consoleWarm: [
		1.7,
		.85,
		.25
	],
	helmet: [
		.5,
		.47,
		.42
	],
	visor: [
		.03,
		.11,
		.12
	],
	/** The pad's ring of lamps: how far from the middle, and the distance its light halves over. */
	ringRadius: 1.12,
	ringReach: .34,
	ringWidth: .026,
	/** The deck's grid: line half-widths in model units, minor and every fourth. */
	gridMinor: .0022,
	gridMajor: .0042,
	gridColor: [
		.2,
		.33,
		.42
	],
	/** The lines sink toward the middle, so the machine standing there owns the light: the share left, and where they are whole. */
	gridSunk: .34,
	gridWhole: 1.02,
	foreColor: hexToRgb("#5EEAD4"),
	portColor: hexToRgb("#C4B5FD"),
	ringColor: hexToRgb("#CCFBF1")
};
function unitRgb(x, y, z) {
	const length = Math.hypot(x, y, z);
	return [
		x / length,
		y / length,
		z / length
	];
}
const C = [
	0,
	1,
	2
];
function smooth(a, b, x) {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
}
function hash3(x, y, z) {
	let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 0x7fffffff) | 0;
	h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
	return ((h ^ h >>> 16) >>> 0) / 4294967296;
}
function valueNoise(x, y, z) {
	const ix = Math.floor(x);
	const iy = Math.floor(y);
	const iz = Math.floor(z);
	const fx = x - ix;
	const fy = y - iy;
	const fz = z - iz;
	const ux = fx * fx * (3 - 2 * fx);
	const uy = fy * fy * (3 - 2 * fy);
	const uz = fz * fz * (3 - 2 * fz);
	const a = hash3(ix, iy, iz) * (1 - ux) + hash3(ix + 1, iy, iz) * ux;
	const b = hash3(ix, iy + 1, iz) * (1 - ux) + hash3(ix + 1, iy + 1, iz) * ux;
	const c = hash3(ix, iy, iz + 1) * (1 - ux) + hash3(ix + 1, iy, iz + 1) * ux;
	const d = hash3(ix, iy + 1, iz + 1) * (1 - ux) + hash3(ix + 1, iy + 1, iz + 1) * ux;
	return (a * (1 - uy) + b * uy) * (1 - uz) + (c * (1 - uy) + d * uy) * uz;
}
const base = [
	0,
	0,
	0
];
const inner = [
	0,
	0,
	0
];
const NONE = [
	0,
	0,
	0
];
const relief = [
	0,
	0,
	1
];
const world = [
	0,
	0,
	1
];
const smoothWorld = [
	0,
	0,
	1
];
const shade = [
	0,
	0,
	1
];
const eye = [
	0,
	0,
	1
];
const mirror = [
	0,
	0,
	0
];
const clear = [
	0,
	0,
	0
];
/** How sharp the clear coat mirrors the bay, and how much of the relief under it the coat levels out. */
const COAT_ROUGH = .09;
const COAT_BLEND = .55;
function rotate(m, v, out) {
	for (const i of C) out[i] = m[i] * v[0] + m[3 + i] * v[1] + m[6 + i] * v[2];
}
function normalize(v) {
	const length = Math.hypot(v[0], v[1], v[2]) || 1;
	for (const i of C) v[i] /= length;
}
/** The highlight of a light toward `l` on a surface turned to `n`, seen from `v`, spread by `rough`. */
function gleam(n, v, l, rough) {
	const lightward = Math.max(n[0] * l[0] + n[1] * l[1] + n[2] * l[2], 0);
	const [hx, hy, hz] = [
		v[0] + l[0],
		v[1] + l[1],
		v[2] + l[2]
	];
	const half = Math.max((n[0] * hx + n[1] * hy + n[2] * hz) / Math.max(1e-4, Math.hypot(hx, hy, hz)), 0);
	const a2 = Math.max(.012, rough * rough) ** 2;
	const d = half * half * (a2 - 1) + 1;
	const toEye = Math.max(n[0] * v[0] + n[1] * v[1] + n[2] * v[2], .05);
	const k = (rough + 1) ** 2 / 8;
	const seen = 1 / ((lightward * (1 - k) + k) * (toEye * (1 - k) + k));
	return Math.min(HERO_LIGHT.specularMost, a2 / (Math.PI * d * d) * seen * .25 * lightward);
}
/** The heat stain `along` a bell. */
function heatStain(along, out) {
	for (const c of C) {
		let value = HEAT_STOPS[0][1][c];
		for (let i = 1; i < HEAT_STOPS.length; i++) {
			const [from] = HEAT_STOPS[i - 1];
			const [to, color] = HEAT_STOPS[i];
			value += (color[c] - value) * smooth(from, to, along);
		}
		out[c] = value;
	}
}
/** The bay as a mirror sees it along (x, y, z), blurred by `rough`. */
function bay$1(x, y, z, rough, out) {
	const L = HERO_LIGHT;
	const horizon = Math.exp(-((z * (4.2 - 2.6 * rough)) ** 2));
	let lamps = 0;
	if (z > .05) {
		const q = y / z;
		const soft = .04 + rough * .8;
		for (const [offset, level] of L.strips) lamps += level * (1 - smooth(L.stripHalfWidth - soft * .5, L.stripHalfWidth + soft, Math.abs(q - offset)));
		const along = x / z / L.lampPitch;
		const gap = Math.abs(along - Math.floor(along) - .5);
		lamps *= 1 - smooth(L.lampShare * .5 - soft * .2, L.lampShare * .5 + soft, gap);
		lamps *= (1 - smooth(3, 5, Math.abs(x / z))) * smooth(.05, .22, z) * (1 - .8 * rough);
	}
	for (const c of C) out[c] = (z > 0 ? L.ceiling[c] + (L.horizon[c] - L.ceiling[c]) * horizon : L.deck[c] + (L.horizon[c] * .55 - L.deck[c]) * horizon) + L.strip[c] * lamps;
}
/** Fade a bay color toward the dark, `distance` from the turntable's axis. */
function bayFog(color, distance) {
	const L = HERO_LIGHT;
	const fog = smooth(L.fogNear, L.fogFar, distance) * L.fogMost;
	for (const c of C) {
		const dim = color[c] * L.bayLevel;
		color[c] = dim + (L.fogColor[c] - dim) * fog;
	}
	return color;
}
/** Pilots' helmets in model space, middle and radius: the Scout's, then the Hauler's crew of two. */
const HELMETS = [
	[
		.2,
		0,
		.216,
		.037
	],
	[
		-.025,
		.072,
		.236,
		.04
	],
	[
		-.025,
		-.072,
		.236,
		.04
	]
];
/**
* What shows through a pane at `p`, looking along -`sight`, both in model space: the lit
* instruments on the console and the pilot's helmet over them.
*/
function cabin(p, sight, out) {
	const L = HERO_LIGHT;
	const wash = Math.exp(-Math.max(0, p[2] - L.consoleTop) / .035);
	for (const c of C) out[c] = L.cabin[c] + L.consoleCool[c] * .05 * wash;
	let nearest = L.cabinDepth;
	const down = (p[2] - L.consoleTop) / Math.max(.001, sight[2]);
	if (down > 0 && down < nearest) {
		nearest = down;
		const u = (p[0] - sight[0] * down) / L.consoleCell;
		const v = (p[1] - sight[1] * down) / L.consoleCell;
		const [i, j] = [Math.floor(u), Math.floor(v)];
		const lamp = hash3(i, j, 41);
		const cell = (1 - smooth(.24, .42, Math.abs(u - i - .5))) * (1 - smooth(.16, .32, Math.abs(v - j - .5)));
		if (lamp > .91) {
			const color = lamp > .97 ? L.consoleWarm : L.consoleCool;
			for (const c of C) out[c] += color[c] * cell * (lamp - .4) * 2.4;
		}
	}
	for (const [x, y, z, radius] of HELMETS) {
		const [dx, dy, dz] = [
			p[0] - x,
			p[1] - y,
			p[2] - z
		];
		const toward = dx * sight[0] + dy * sight[1] + dz * sight[2];
		const inside = toward * toward - (dx * dx + dy * dy + dz * dz - radius * radius);
		const reach = toward - Math.sqrt(Math.max(0, inside));
		if (inside > 0 && reach > 0 && reach < nearest) {
			nearest = reach;
			const nx = (dx - sight[0] * reach) / radius;
			const nz = (dz - sight[2] * reach) / radius;
			const visor = smooth(.42, .5, nx) * (1 - smooth(.42, .5, Math.abs(nz - .05)));
			const stripe = 1 - smooth(.12, .17, Math.abs((dy - sight[1] * reach) / radius));
			const top = .2 + .9 * Math.max(0, nz);
			for (const c of C) {
				const shell = (stripe > .5 ? L.consoleWarm[c] * .45 : L.helmet[c]) * top;
				const under = L.consoleCool[c] * .2 * Math.max(0, .2 - nz);
				out[c] = shell + under + (L.visor[c] + L.consoleCool[c] * .18 * Math.max(0, .4 - nz) - shell - under) * visor;
			}
		}
	}
	return out;
}
/** The deck's painted light: grid, axes and the snap's shockwave at (x, y) on the turntable. */
function deckLines(x, y, pixel, deck, c) {
	const L = HERO_LIGHT;
	const line = (d, half) => 1 - smooth(half, half + pixel * 1.4, d);
	const near = (v, step) => Math.abs(v - Math.round(v / step) * step);
	const minor = Math.max(line(near(x, deck.spacing), L.gridMinor), line(near(y, deck.spacing), L.gridMinor));
	const major = Math.max(line(near(x, deck.spacing * 4), L.gridMajor), line(near(y, deck.spacing * 4), L.gridMajor));
	const fore = x > 0 ? line(Math.abs(y), L.gridMajor * 1.3) : 0;
	const port = y > 0 ? line(Math.abs(x), L.gridMajor * 1.3) : 0;
	const sunk = L.gridSunk + (1 - L.gridSunk) * smooth(.3, L.gridWhole, Math.hypot(x, y));
	const wave = Math.exp(-(((Math.hypot(x, y) - deck.ringRadius) / L.ringWidth) ** 2)) * deck.ringStrength;
	return L.gridColor[c] * (minor * .3 + major * .5) * sunk + L.foreColor[c] * fore * .6 * sunk + L.portColor[c] * port * .5 * sunk + L.ringColor[c] * wave;
}
/** The hangar: one strong key over the turntable, nothing from below. */
const OPEN_MOOD = {
	key: 1.42,
	fill: 1,
	rim: 1,
	warm: 1,
	warmFrom: HERO_LIGHT.warmDirection,
	warmRim: 0,
	contact: 1,
	mirror: 1,
	under: [
		0,
		0,
		0
	],
	haze: [
		0,
		0,
		0
	],
	hazeShare: 0
};
/** The lit, tone-mapped color of one point on a hero model. */
function shadeHero(s, deck, mood, out) {
	const L = HERO_LIGHT;
	const finish = FINISH[s.material];
	const lit = Math.min(1, s.highlight);
	const ghost = Math.max(0, s.highlight - 1);
	if (finish.glow > 0) {
		rotate(s.turn, s.n, world);
		rotate(s.toShade, world, shade);
		const flat = Math.max(.45, shade[2]);
		for (const c of C) out[c] = haze(tonemapShoulder((s.material === HERO.hot ? L.hotColor[c] * s.glow : s.material === HERO.lamp ? L.lampColor[c] : s.identity[c] * L.lightGain) * flat), mood, c);
		return out;
	}
	const { p, n } = s;
	let coat = finish.coat;
	let metal = finish.metal;
	let rough = finish.rough;
	const tone = .94 + s.tone * .12;
	for (const c of C) {
		base[c] = (s.material === HERO.paint || s.material === HERO.enamel ? s.identity[c] ** L.paintPower * finish.base[c] : finish.base[c]) * tone;
		relief[c] = n[c];
	}
	if (s.material === HERO.heat) heatStain(s.tone + (valueNoise(p[0] * 23, p[1] * 23, p[2] * 23) - .5) * .16, base);
	const lean = (axis, amount) => {
		const off = n[axis];
		for (const c of C) relief[c] += ((c === axis ? 1 : 0) - n[c] * off) * amount;
	};
	let shadeDown = 1;
	if (finish.plates > 0) {
		const ax = Math.abs(n[0]);
		const ay = Math.abs(n[1]);
		const az = Math.abs(n[2]);
		const level = Math.max(ax, ay) <= az;
		const u = level || ay >= ax ? p[0] : p[1];
		const v = level ? p[1] : p[2];
		const row = Math.floor(v / L.plateHeight + .5);
		const offset = hash3(row, 7, 3);
		const along = u / L.plateLength + offset;
		const column = Math.floor(along);
		const du = Math.min(along - column, 1 - along + column) * L.plateLength;
		const dv = (.5 - Math.abs(v / L.plateHeight - row)) * L.plateHeight;
		const seam = 1 - smooth(L.seam, L.seam + s.pixel * 1.2, Math.min(du, dv));
		const visible = 1 - smooth(.004, .009, s.pixel);
		const plate = hash3(row, column, 11) - .5;
		shadeDown *= 1 + plate * L.plateTone * finish.plates;
		shadeDown *= 1 - seam * L.seamDepth * finish.plates * visible;
		const lip = Math.exp(-(((dv - L.seam * 2.6) / (L.seam + s.pixel)) ** 2)) * (v > row * L.plateHeight ? 1 : 0);
		shadeDown *= 1 + lip * L.seamLip * finish.plates * visible * (1 - seam);
		shadeDown *= 1 - L.seamDirt * finish.plates * Math.exp(-Math.min(du, dv) / L.seamDirtReach);
		shadeDown *= 1 + L.bow * finish.plates * (v / L.plateHeight - row) * (level ? .6 : 1);
		const across = v / L.plateHeight - row;
		const down = along - column - .5;
		const rollU = Math.exp(-((.5 - Math.abs(down)) * L.plateLength / L.groove)) * L.grooveLean;
		const rollV = Math.exp(-(dv / L.groove)) * L.grooveLean;
		const ru = (u / L.rivetPitch - Math.floor(u / L.rivetPitch) - .5) * L.rivetPitch;
		const rv = dv - L.rivetInset;
		const rivet = Math.hypot(ru, rv);
		const dome = (1 - smooth(L.rivetRadius, L.rivetRadius + s.pixel, rivet)) * (1 - smooth(.0016, .004, s.pixel)) * (L.rivetLean / L.rivetRadius);
		const outward = across > 0 ? 1 : -1;
		lean(level || ay >= ax ? 0 : 1, finish.plates * (down * 2 * L.pillow * .5 + (hash3(row, column, 71) - .5) * L.askew * 2 + (down > 0 ? rollU : -rollU) * visible + ru * dome));
		lean(level ? 1 : 2, finish.plates * (across * 2 * L.pillow + (hash3(row, column, 73) - .5) * L.askew * 2 + outward * rollV * visible - outward * rv * dome));
		const [cu, cv] = L.hatchCells;
		const hu = (along - column) * cu;
		const hv = (v / L.plateHeight - row + .5) * cv;
		const [iu, iv] = [Math.floor(hu), Math.floor(hv)];
		const pick = hash3(row * cv + iv, column * cu + iu, 53);
		const rim = Math.min((.5 - Math.abs(hu - iu - .5)) * (L.plateLength / cu), (.5 - Math.abs(hv - iv - .5)) * (L.plateHeight / cv)) - L.hatchInset;
		const cut = pick < L.hatchShare ? finish.plates * visible * smooth(L.hatchInset, .018, s.edge) : 0;
		const within = smooth(-s.pixel, s.pixel, rim);
		const groove = 1 - smooth(L.seam * .8, L.seam * .8 + s.pixel * 1.2, Math.abs(rim));
		const slat = Math.abs(v / L.ventPitch - Math.floor(v / L.ventPitch) - .5) * 2;
		const vent = pick < L.ventShare ? within * smooth(.3, .7, slat) * L.ventDepth : 0;
		shadeDown *= 1 + (pick / L.hatchShare - .6) * L.hatchTone * within * cut;
		shadeDown *= 1 - Math.max(groove * L.hatchDepth, vent) * cut;
		if (s.material === HERO.paint) {
			const bleached = smooth(.35, .75, valueNoise(p[0] * 3.1 + 17, p[1] * 5.3, p[2] * 5.3));
			const own = base[0] * .3 + base[1] * .5 + base[2] * .2;
			for (const c of C) {
				base[c] += (own - base[c]) * bleached * L.weather;
				base[c] *= 1 - L.weatherDark * bleached;
			}
			const flank = 1 - smooth(.35, .7, n[2]);
			const patched = hash3(column, row, 29) < L.patchShare ? L.patchFade : 0;
			const grey = (base[0] + base[1] + base[2]) / 3;
			for (const c of C) {
				base[c] *= 1 + (L.flankPaint[c] - 1) * flank;
				base[c] += (L.patchColor[c] * (.55 + grey) - base[c]) * patched * (1 - .6 * flank);
			}
		}
		const head = 1 - smooth(L.rivetRadius - s.pixel * .5, L.rivetRadius + s.pixel, rivet);
		shadeDown *= 1 - head * .16 * (1 - smooth(.0022, .0045, s.pixel));
	}
	const dirt = valueNoise(p[0] * 5 + 9, p[1] * 17, p[2] * 17) * .65 + valueNoise(p[0] * 31, p[1] * 31, p[2] * 31 + 5) * .35;
	shadeDown *= 1 - L.grime * smooth(.42, .8, dirt);
	if (s.material === HERO.carbon) {
		const [i, j] = [Math.floor(p[0] / L.weave), Math.floor((p[1] + p[2]) / L.weave)];
		const over = ((i + j) % 4 + 4) % 4 < 2 ? 1 : -1;
		const near = 1 - smooth(.0015, .004, s.pixel);
		lean(0, over * .16 * near);
		shadeDown *= 1 + over * .28 * near;
	}
	if (s.material !== HERO.glass) {
		const wander = L.warp * (s.material === HERO.deck ? .1 : finish.metal > .9 ? .6 : 1);
		lean(1, (valueNoise(p[0] * L.warpScale, p[1] * L.warpScale + 50, p[2] * L.warpScale) - .5) * wander * 2);
		lean(2, (valueNoise(p[0] * L.warpScale + 90, p[1] * L.warpScale, p[2] * L.warpScale) - .5) * wander * 2);
	}
	if (s.material === HERO.foil) for (const axis of C) {
		const at = L.crumpleScale;
		const fold = valueNoise(p[0] * at + axis * 31, p[1] * at, p[2] * at + axis * 17) - .5;
		lean(axis, (Math.abs(fold) * 4 - .5) * L.crumple);
	}
	const roundOver = L.bevel + s.pixel * .7;
	const swing = s.edge < roundOver ? (1 - s.edge / roundOver) ** 1.5 * L.bevelLean : 0;
	for (const c of C) relief[c] -= s.inward[c] * swing;
	normalize(relief);
	const worn = finish.plates > 0 ? 1 : .5;
	rough = Math.min(1, Math.max(.02, rough + (dirt - .42) * L.roughen * (s.material === HERO.glass ? .1 : 1)));
	if (finish.plates > 0) {
		const scratch = smooth(.8, .9, valueNoise(p[0] * 7 + 31, p[1] * 150, p[2] * 150));
		for (const c of C) base[c] += (L.chipColor[c] * .7 - base[c]) * scratch * L.scratch * (1 - smooth(.004, .009, s.pixel));
	}
	const soot = smooth(L.sootFrom, L.sootFull, p[0]) * smooth(.2, .62, dirt + .12) * worn;
	shadeDown *= 1 - L.soot * soot;
	coat *= 1 - .85 * soot;
	rough += (.8 - rough) * soot * .5;
	const reachMost = L.chipReach * (1 + (L.leadingWear - 1) * smooth(.15, .6, n[0]));
	if (finish.chip > 0 && s.edge < reachMost * 1.4) {
		const ragged = valueNoise(p[0] * 46 + 3, p[1] * 46, p[2] * 46);
		const reach = reachMost * finish.chip * ragged * ragged * 1.5;
		const chip = 1 - smooth(reach - s.pixel * .6, reach + s.pixel * .6, s.edge);
		for (const c of C) base[c] += (L.chipColor[c] - base[c]) * chip * .7;
		metal += (.6 - metal) * chip;
		rough += (.3 - rough) * chip;
		coat *= 1 - chip;
	}
	for (const c of C) base[c] *= shadeDown;
	const line = 1 - smooth(L.edgeWidth * .4, L.edgeWidth + s.pixel, s.edge);
	rotate(s.turn, relief, world);
	rotate(s.turn, n, smoothWorld);
	rotate(s.toShade, world, shade);
	rotate(s.toShade, s.view, eye);
	const keyLight = 1 - (1 - s.key) * L.shadow;
	const open = s.open ** mood.contact;
	const up = world[2] * .5 + .5;
	const facing = Math.max(dot(world, s.view), 0);
	const away = 1 - facing;
	const rimward = Math.max(dot(world, L.rimDirection), 0);
	const warmDot = dot(world, mood.warmFrom);
	const warmward = Math.max(warmDot, 0);
	const warmEdge = smooth(-.3, .4, warmDot) * (away ** 2.5 + line * .8) + warmward * L.warmWash;
	const warmNear = .3 + .7 * smooth(-.6, .9, dot(s.at, mood.warmFrom));
	const ring = padRing(s.at, world);
	const lambert = Math.max(dot(shade, KEY_LIGHT), 0);
	const keyed = keyLight * (.5 + .5 * open) * mood.key;
	const keyGleam = gleam(shade, eye, KEY_LIGHT, rough) * L.keySpecular * keyed;
	const rimGleam = gleam(world, s.view, L.rimDirection, rough) * L.rimSpecular * open * mood.rim;
	const warmGleam = gleam(world, s.view, mood.warmFrom, rough) * L.warmSpecular * open * (mood.warm + mood.warmRim * warmNear);
	const coatFacing = Math.max(dot(smoothWorld, s.view), 0);
	const coatShare = coat * (.045 + .7 * (1 - coatFacing) ** 5);
	const coatGleam = coat * .05 * gleam(shade, eye, KEY_LIGHT, .2) * L.keySpecular * keyed;
	const mirrored = open * (.3 + .7 * keyLight) * mood.mirror;
	bay$1(2 * facing * world[0] - s.view[0], 2 * facing * world[1] - s.view[1], 2 * facing * world[2] - s.view[2], rough, mirror);
	const half = COAT_BLEND;
	const [cx, cy, cz] = [
		world[0] * .44999999999999996 + smoothWorld[0] * half,
		world[1] * .44999999999999996 + smoothWorld[1] * half,
		world[2] * .44999999999999996 + smoothWorld[2] * half
	];
	const toward = 2 * Math.max(cx * s.view[0] + cy * s.view[1] + cz * s.view[2], 0);
	bay$1(toward * cx - s.view[0], toward * cy - s.view[1], toward * cz - s.view[2], COAT_ROUGH, clear);
	const seen = s.material === HERO.glass ? cabin(p, s.sight, inner) : NONE;
	const matte = 1 - metal;
	for (const c of C) {
		const ambient = SHADING.ambientLow[c] + (SHADING.ambientHigh[c] - SHADING.ambientLow[c]) * Math.max(shade[2], 0);
		const reflect = .04 + (base[c] - .04) * metal;
		const fresnel = reflect + (1 - reflect) * away ** 5 * (1 - rough) * .8;
		out[c] = (base[c] * lambert * L.keyColor[c] * keyed + base[c] * (L.ground[c] + (L.sky[c] - L.ground[c]) * up + ambient) * open * mood.fill + base[c] * L.rimColor[c] * rimward * L.rimDiffuse * open * mood.rim + base[c] * L.warmColor[c] * warmward * L.warmGain * open * mood.warm) * (.16 + .84 * matte) * (1 - coatShare) + (keyGleam * L.keyColor[c] + rimGleam * L.rimColor[c] + warmGleam * L.warmColor[c]) * fresnel + coatGleam * L.keyColor[c] + mirror[c] * fresnel * mirrored + clear[c] * coatShare * mirrored + L.rimColor[c] * rimward * away ** 3 * L.rimEdge * open * mood.rim * (1 - .5 * rough) + (base[c] * .6 + .14) * L.warmColor[c] * warmEdge * warmNear * open * mood.warmRim + (base[c] + .03) * mood.under[c] * ring * (.35 + .65 * open) + (base[c] * .6 + .08) * line * L.edgeGain * open * (.4 + .6 * keyLight) * mood.key + s.identity[c] * lit * (L.highlightFill + L.highlightEdge * (away ** 2 + line * .5)) + L.flashColor[c] * s.flash + seen[c] * (1 - fresnel);
		if (s.material === HERO.bore) out[c] += (L.boreNear[c] * s.tone ** 5 + L.boreFar[c] * s.tone ** 2) * s.glow;
		if (s.material === HERO.deck) out[c] += deckLines(p[0], p[1], s.pixel, deck, c) * open * (.45 + .55 * s.key);
		if (ghost > 0) {
			const outline = L.ghostFill + away ** 2 + line * L.ghostLine;
			out[c] += (s.identity[c] * outline - out[c] * L.ghostClear) * ghost;
		}
		out[c] = haze(tonemapShoulder(out[c]), mood, c);
	}
	return out;
}
function dot(a, b) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
/** How much of the pad's ring of lamps a point turned along `n` catches. */
function padRing(at, n) {
	const L = HERO_LIGHT;
	const out = Math.max(1e-4, Math.hypot(at[0], at[1]));
	const over = Math.max(.02, at[2] - STAGE_FLOOR_Z);
	const across = L.ringRadius - out;
	const near = Math.hypot(across, over);
	const facing = (n[0] * at[0] + n[1] * at[1]) / out * (across / near) - n[2] * (over / near);
	const below = Math.max(.25 - n[2] * .75, 0) / (1 + (over / .3) ** 2);
	return Math.max(facing + .15, 0) / (1 + (near / L.ringReach) ** 2) + below * .55 * fade(out);
}
/** The lit deck ends at its ring. */
function fade(out) {
	return 1 - smooth(HERO_LIGHT.ringRadius, HERO_LIGHT.ringRadius * 1.6, out);
}
function haze(value, mood, c) {
	return value + (mood.haze[c] - value) * mood.hazeShare;
}
const g = glslFloat;
const table = (key) => Object.values(HERO).map((id) => FINISH[id][key]).map((value) => typeof value === "number" ? g(value) : glslVec3(value)).join(", ");
const count = Object.keys(HERO).length;
const L = HERO_LIGHT;
`${count}${count}${table("base")}${count}${count}${table("coat")}${count}${count}${table("metal")}${count}${count}${table("rough")}${count}${count}${table("chip")}${count}${count}${table("plates")}${count}${count}${table("glow")}${glslVec3(L.ceiling)}${glslVec3(L.horizon)}${glslVec3(L.deck)}${glslVec3(L.horizon)}${g(L.stripHalfWidth)}${g(L.stripHalfWidth)}${L.strips.map(([offset, level]) => `    lamps += ${g(level)} * (1.0 - smoothstep(from, to, abs(q - ${g(offset)})));`).join("\n")}${g(L.lampPitch)}${g(L.lampShare * .5)}${g(L.lampShare * .5)}${glslVec3(L.strip)}${g(L.specularMost)}${glslVec3(HEAT_STOPS[0][1])}${HEAT_STOPS.slice(1).map(([to, color], i) => `  value = mix(value, ${glslVec3(color)}, smoothstep(${g(HEAT_STOPS[i][0])}, ${g(to)}, along));`).join("\n")}${g(STAGE_FLOOR_Z)}${g(L.ringRadius)}${g(L.ringReach)}${g(L.ringRadius)}${g(L.ringRadius * 1.6)}${HELMETS.length}${HELMETS.length}${HELMETS.map((at) => `vec4(${at.map(g).join(", ")})`).join(", ")}${g(L.consoleTop)}${glslVec3(L.cabin)}${glslVec3(L.consoleCool)}${g(L.cabinDepth)}${g(L.consoleTop)}${g(L.consoleCell)}${glslVec3(L.consoleWarm)}${glslVec3(L.consoleCool)}${HELMETS.length}${glslVec3(L.consoleWarm)}${glslVec3(L.helmet)}${glslVec3(L.consoleCool)}${glslVec3(L.visor)}${glslVec3(L.consoleCool)}${g(L.fogNear)}${g(L.fogFar)}${g(L.fogMost)}${g(L.bayLevel)}${glslVec3(L.fogColor)}${g(L.gridMinor)}${g(L.gridMinor)}${g(L.gridMajor)}${g(L.gridMajor)}${g(L.gridMajor * 1.3)}${g(L.gridMajor * 1.3)}${g(L.ringWidth)}${g(L.gridSunk)}${g(L.gridWhole)}${glslVec3(L.gridColor)}${glslVec3(L.foreColor)}${glslVec3(L.portColor)}${glslVec3(L.ringColor)}${HERO.hot}${glslVec3(L.hotColor)}${HERO.lamp}${glslVec3(L.lampColor)}${g(L.lightGain)}${HERO.paint}${HERO.enamel}${g(L.paintPower)}${HERO.heat}${g(L.plateHeight)}${g(L.plateLength)}${g(L.plateLength)}${g(L.plateHeight)}${g(L.plateHeight)}${g(L.seam)}${g(L.seam)}${g(L.plateTone)}${g(L.seamDepth)}${g(L.seam * 2.6)}${g(L.seam)}${g(L.plateHeight)}${g(L.seamLip)}${g(L.seamDirt)}${g(L.seamDirtReach)}${g(L.bow)}${g(L.plateHeight)}${g(L.plateHeight)}${g(L.plateLength)}${g(L.groove)}${g(L.grooveLean)}${g(L.rivetPitch)}${g(L.rivetPitch)}${g(L.rivetInset)}${g(L.rivetRadius)}${g(L.rivetRadius)}${g(L.rivetLean / L.rivetRadius)}${g(L.pillow)}${g(L.askew * 2)}${L.hatchCells.map(g).join(", ")}${g(L.plateHeight)}${g(L.plateLength)}${g(L.plateHeight)}${g(L.hatchInset)}${g(L.hatchShare)}${g(L.hatchInset)}${g(L.seam * .8)}${g(L.seam * .8)}${g(L.ventPitch)}${g(L.ventShare)}${g(L.ventDepth)}${g(L.hatchShare)}${g(L.hatchTone)}${g(L.hatchDepth)}${HERO.paint}${g(L.weather)}${g(L.weatherDark)}${g(L.patchShare)}${g(L.patchFade)}${glslVec3(L.flankPaint)}${glslVec3(L.patchColor)}${g(L.rivetRadius)}${g(L.rivetRadius)}${g(L.grime)}${HERO.glass}${g(L.roughen * .1)}${g(L.roughen)}${glslVec3(L.chipColor)}${g(L.scratch)}${HERO.carbon}${g(L.weave)}${HERO.glass}${g(L.warp * 2)}${HERO.deck}${g(L.warpScale)}${g(L.warpScale)}${HERO.foil}${g(L.crumpleScale)}${g(L.crumpleScale)}${g(L.crumpleScale)}${g(L.crumple)}${g(L.bevel)}${g(L.bevelLean)}${g(L.sootFull)}${g(L.sootFrom)}${g(L.soot)}${g(L.chipReach)}${g(L.leadingWear)}${glslVec3(L.chipColor)}${g(L.edgeWidth * .4)}${g(L.edgeWidth)}${g(L.shadow)}${glslVec3(L.rimDirection)}${g(L.warmWash)}${g(L.keySpecular)}${glslVec3(L.rimDirection)}${g(L.rimSpecular)}${g(L.warmSpecular)}${g(L.keySpecular)}${g(COAT_BLEND)}${g(COAT_ROUGH)}${glslVec3(SHADING.ambientLow)}${glslVec3(SHADING.ambientHigh)}${glslVec3(L.keyColor)}${glslVec3(L.ground)}${glslVec3(L.sky)}${glslVec3(L.rimColor)}${g(L.rimDiffuse)}${glslVec3(L.warmColor)}${g(L.warmGain)}${HERO.deck}${HERO.bore}${glslVec3(L.boreNear)}${glslVec3(L.boreFar)}${glslVec3(L.keyColor)}${glslVec3(L.rimColor)}${glslVec3(L.warmColor)}${glslVec3(L.keyColor)}${glslVec3(L.rimColor)}${g(L.rimEdge)}${glslVec3(L.warmColor)}${g(L.edgeGain)}${g(L.highlightFill)}${g(L.highlightEdge)}${glslVec3(L.flashColor)}${HERO.glass}${g(L.ghostFill)}${g(L.ghostLine)}${g(1 - L.ghostClear)}`;
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/stageSet.ts
const { paint, ceramic, steel, mech, light, rubber, copper, amber, slate, lamp, foil, stencil } = HERO;
const FORE = [
	1,
	0,
	0
];
const UP = [
	0,
	0,
	1
];
/** The deck's radius and the pedestal's height, in model units. */
const PEDESTAL = {
	radius: 1.24,
	height: .24
};
/** Where the bay's lamps hang: the stage gives each a soft halo. */
const BAY_LAMPS = [
	{
		at: [
			-2.55,
			2.5,
			1.02
		],
		warm: true,
		radius: .42
	},
	{
		at: [
			2.55,
			2.5,
			1.02
		],
		warm: true,
		radius: .42
	},
	{
		at: [
			-1.05,
			4.05,
			.98
		],
		warm: false,
		radius: .5
	},
	{
		at: [
			1.05,
			4.05,
			.98
		],
		warm: false,
		radius: .5
	},
	{
		at: [
			-1.86,
			.55,
			.62
		],
		warm: true,
		radius: .2
	},
	{
		at: [
			1.86,
			.55,
			.62
		],
		warm: true,
		radius: .2
	}
];
/** The turntable, its deck at `deck`; `spacing` model units on the grid are `metres` metres. */
function turntable(deck, spacing, metres) {
	const s = new Solid(41);
	const { radius: r, height: h } = PEDESTAL;
	s.turned([
		0,
		0,
		deck - h
	], UP, [
		[0, r + .06],
		[.03, r + .09],
		[.07, r + .09],
		[.085, r + .03],
		[.15, r + .03],
		[.165, r + .075],
		[h - .02, r + .075],
		[h, r + .05],
		[h, r]
	], (band) => band === 6 ? steel : band === 3 ? slate : mech, {
		sides: 96,
		caps: [null, HERO.deck]
	});
	for (let k = 0; k < 24; k++) {
		const angle = (k + .5) / 24 * 360;
		s.within({ turn: [
			angle,
			0,
			0
		] }, () => {
			s.box([
				r + .034,
				0,
				deck - h + .118
			], [
				.02,
				.17,
				.034
			], k % 2 === 0 ? lamp : mech, { bevel: .006 });
			s.bolts([
				r + .026,
				.09,
				deck
			], [
				r + .026,
				.09,
				deck
			], UP, 1, .009, mech);
		});
	}
	const mark = .0015;
	const nameEnd = r - .43;
	const names = new Solid(47);
	const name = (text, turn, material) => {
		names.within({ turn: [
			turn,
			0,
			0
		] }, () => {
			const height = .068;
			stencilText(names, text, [
				nameEnd - height,
				-.035 - stencilLength(text, height),
				deck + mark
			], [
				0,
				1,
				0
			], [
				0,
				0,
				1
			], height, material);
		});
		s.within({ turn: [
			turn,
			0,
			0
		] }, () => {
			s.mesh([
				[
					r - .13,
					.04,
					deck + mark
				],
				[
					r - .13,
					-.04,
					deck + mark
				],
				[
					r - .05,
					0,
					deck + mark
				]
			], [{
				at: [
					0,
					1,
					2
				],
				material
			}]);
		});
	};
	name("FORE", 0, light);
	name("PORT", 90, stencil);
	name("AFT", 180, stencil);
	name("STBD", 270, stencil);
	for (let k = 1; k * spacing < r - .2; k++) if (k * spacing > .45) stencilText(s, `${k * metres}`, [
		k * spacing + .012,
		.03,
		deck + mark
	], [
		0,
		1,
		0
	], UP, .045, stencil);
	return {
		pedestal: Float32Array.from(s.vertices),
		names: Float32Array.from(names.vertices)
	};
}
const turntables = /* @__PURE__ */ new Map();
/** The turntable for a subject, built once per grid scale. */
function stageTurntable(key, deck, grid) {
	let made = turntables.get(key);
	if (!made) {
		made = turntable(deck, grid.spacing, grid.metres);
		turntables.set(key, made);
	}
	return made;
}
function floor(s, z) {
	s.mark([
		0,
		.4,
		z - .02
	], FORE, UP, [13, 11], rubber);
	const [w, d] = [.78, .62];
	for (let i = -8; i <= 8; i++) for (let j = -7; j <= 8; j++) {
		const x = i * w + (j % 2 === 0 ? 0 : w / 2);
		const y = j * d;
		if (Math.hypot(x, y) < PEDESTAL.radius - .35 || Math.abs(x) > 6) continue;
		const roll = pick(61, (i + 20) * 40 + j + 20);
		s.box([
			x,
			y,
			z - .012
		], [
			w - .02,
			d - .02,
			.024
		], mech, { bevel: .006 });
		if (roll < .16) s.vent([
			x,
			y,
			z
		], FORE, UP, [w * .62, d * .4], 9);
	}
	for (let k = 0; k < 40; k++) {
		const angle = k / 40 * Math.PI * 2;
		const r = PEDESTAL.radius + .42;
		s.mark([
			Math.cos(angle) * r,
			Math.sin(angle) * r,
			z + .001
		], [
			-Math.sin(angle),
			Math.cos(angle),
			0
		], UP, [.15, .04], amber);
	}
	for (const x of [-.95, .95]) for (let k = 0; k < 6; k++) s.mark([
		x,
		1.9 + k * .4,
		z + .001
	], [
		0,
		1,
		0
	], UP, [.26, .05], ceramic);
}
function backWall(s, z) {
	const y = 4.5;
	s.box([
		0,
		4.7,
		z + 1.2
	], [
		13,
		.3,
		2.4
	], slate, { bevel: .02 });
	for (const side of [-1, 1]) {
		s.box([
			side * .62,
			y,
			z + .62
		], [
			1.2,
			.14,
			1.24
		], mech, { bevel: .03 });
		for (const level of [
			.22,
			.62,
			1.02
		]) s.box([
			side * .62,
			4.42,
			z + level
		], [
			1,
			.05,
			.26
		], slate, { bevel: .02 });
		s.box([
			side * 1.36,
			4.44,
			z + .72
		], [
			.22,
			.3,
			1.5
		], steel, { bevel: .03 });
		s.within({
			at: [
				side * 1.36,
				4.288,
				z + .7
			],
			turn: [
				0,
				90,
				0
			]
		}, () => {
			s.hazard([
				0,
				0,
				0
			], FORE, [
				0,
				-1,
				0
			], [1.2, .12], 14);
		});
		s.box([
			side * 1.05,
			4.08,
			.98
		], [
			.5,
			.07,
			.05
		], light, { bevel: .01 });
		s.box([
			side * 1.05,
			4.13,
			.98
		], [
			.58,
			.05,
			.11
		], mech, { bevel: .01 });
	}
	s.box([
		0,
		4.41,
		z + .62
	], [
		.025,
		.05,
		1.2
	], lamp, { bevel: .006 });
	s.box([
		0,
		4.44,
		z + 1.5
	], [
		3,
		.34,
		.2
	], steel, { bevel: .03 });
	s.box([
		0,
		4.26,
		z + 1.5
	], [
		.86,
		.04,
		.15
	], mech, { bevel: .012 });
	const name = .09;
	stencilText(s, "BAY 07", [
		-stencilLength("BAY 07", name) / 2,
		4.239,
		z + 1.5 - name / 2
	], FORE, [
		0,
		-1,
		0
	], name, stencil);
	for (const side of [-1, 1]) {
		for (let k = 0; k < 4; k++) {
			const x = side * (2 + k * 1.05);
			s.box([
				x,
				4.42,
				z + 1.1
			], [
				.16,
				.34,
				2.2
			], mech, { bevel: .03 });
			s.box([
				x + side * .5,
				4.53,
				z + .5
			], [
				.72,
				.1,
				.7
			], k % 2 === 0 ? ceramic : paint, { bevel: .03 });
			s.vent([
				x + side * .5,
				4.479,
				z + .5
			], FORE, [
				0,
				-1,
				0
			], [.46, .3], 9);
			s.box([
				x + side * .5,
				4.48,
				z + 1.05
			], [
				.62,
				.05,
				.04
			], lamp, { bevel: .008 });
		}
		s.pipe([
			[
				side * 1.6,
				4.32,
				z + 1.24
			],
			[
				side * 3,
				4.32,
				z + 1.24
			],
			[
				side * 6,
				4.32,
				z + 1.24
			]
		], .05, copper, 8, 3);
		s.pipe([
			[
				side * 1.6,
				4.32,
				z + 1.38
			],
			[
				side * 3,
				4.32,
				z + 1.38
			],
			[
				side * 6,
				4.32,
				z + 1.38
			]
		], .035, foil, 8, 3);
	}
}
/** A jointed service arm on a column, its work lamp turned to the turntable. */
function serviceArm(s, z) {
	s.box([
		2.35,
		.72,
		z + .06
	], [
		.42,
		.42,
		.12
	], mech, { bevel: .03 });
	s.hazard([
		2.35,
		.505,
		z + .07
	], FORE, [
		0,
		-1,
		0
	], [.38, .07], 7);
	s.turned([
		2.35,
		.72,
		z + .12
	], UP, [
		[0, .13],
		[.05, .15],
		[.22, .15],
		[.28, .1]
	], amber, { sides: 14 });
	const shoulder = [
		2.35,
		.72,
		z + .42
	];
	const elbow = [
		2.5,
		.68,
		z + 1.12
	];
	const wrist = [
		1.92,
		.57,
		z + 1.2
	];
	for (const joint of [
		shoulder,
		elbow,
		wrist
	]) s.turned([
		joint[0],
		joint[1] - .09,
		joint[2]
	], [
		0,
		1,
		0
	], [
		[0, .07],
		[.02, .09],
		[.16, .09],
		[.18, .07]
	], steel, { sides: 14 });
	s.truss(shoulder, elbow, .05, 5, .014, paint);
	s.truss(elbow, wrist, .042, 4, .012, paint);
	s.pipe([
		[
			2.42,
			.8,
			z + .3
		],
		[
			2.66,
			.8,
			z + .76
		],
		[
			2.5,
			.78,
			z + 1.2
		],
		[
			2.1,
			.68,
			z + 1.28
		]
	], .018, rubber, 7);
	s.turned(wrist, [
		-.35,
		-.12,
		-.7
	], [
		[.02, .05],
		[.08, .05],
		[.12, .08],
		[.17, .09],
		[.17, .075]
	], (band) => band < 3 ? steel : mech, {
		sides: 12,
		caps: [mech, lamp]
	});
}
function stores(s, z) {
	for (const [k, y] of [1.75, 2.15].entries()) {
		s.turned([
			-2.95,
			y,
			z + .3
		], FORE, [
			[0, .1],
			[.05, .17],
			[.65, .17],
			[.7, .1]
		], k === 0 ? HERO.enamel : HERO.bone, { sides: 18 });
		for (const x of [-2.8, -2.4]) {
			s.ring([
				x,
				y,
				z + .3
			], FORE, .175, .012, mech, { segments: 18 });
			s.box([
				x,
				y,
				z + .07
			], [
				.06,
				.34,
				.14
			], steel, { bevel: .012 });
		}
	}
	s.pipe([
		[
			-2.25,
			1.75,
			z + .3
		],
		[
			-1.95,
			1.6,
			z + .1
		],
		[
			-1.75,
			1.2,
			z + .03
		],
		[
			-1.45,
			.8,
			z + .03
		]
	], .03, rubber, 8);
	for (const [x, y, size, material, level] of [
		[
			2.6,
			1.95,
			.44,
			paint,
			0
		],
		[
			3.1,
			2.05,
			.4,
			slate,
			0
		],
		[
			2.7,
			1.98,
			.34,
			amber,
			.44
		],
		[
			3,
			2.6,
			.5,
			ceramic,
			0
		]
	]) {
		s.box([
			x,
			y,
			z + level + size / 2
		], [
			size,
			size,
			size
		], material, { bevel: .03 });
		for (const offset of [-.3, .3]) s.box([
			x + size * offset,
			y,
			z + level + size / 2
		], [
			.04,
			size + .02,
			size + .02
		], mech, { bevel: .008 });
	}
	for (const side of [-1, 1]) {
		s.box([
			side * 2.55,
			2.7,
			z + .05
		], [
			.4,
			.4,
			.1
		], mech, { bevel: .02 });
		s.truss([
			side * 2.55,
			2.7,
			z + .1
		], [
			side * 2.55,
			2.7,
			z + 1.6
		], .09, 8, .02, steel);
		s.box([
			side * 2.55,
			2.56,
			1.02
		], [
			.36,
			.1,
			.16
		], mech, { bevel: .02 });
		s.box([
			side * 2.55,
			2.505,
			1.02
		], [
			.3,
			.02,
			.1
		], lamp, { bevel: .006 });
	}
}
/** Floor vents that let off steam, and the bench where something is always being welded. */
const STEAM_VENTS = [[
	-1.42,
	1.5,
	0
], [
	1.5,
	1.72,
	0
]];
const WELD = [
	2.02,
	2.3,
	.02
];
let bay = null;
/** The bay with its floor under a pedestal whose deck is at `deck`. */
function stageBay(deck) {
	if (!bay) {
		const s = new Solid(43);
		const z = deck - PEDESTAL.height;
		floor(s, z);
		backWall(s, z);
		serviceArm(s, z);
		s.within({ scale: [
			-1,
			1,
			1
		] }, () => serviceArm(s, z));
		stores(s, z);
		bay = Float32Array.from(s.vertices);
	}
	return bay;
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hangarStage.ts
/**
* How far to the left of the camera's own line (it looks along +y) a selected module's
* mount points, against 1 toward it. A wing lies across the view so its plating
* shows, and an engine shows its flank: down its bell there is only the dark.
*/
const SELECT_ACROSS = {
	hull: -1.25,
	engine: -2.1,
	laser: -.45,
	towRig: -.45,
	scanner: -.45
};
const HANGAR_MOTION = {
	/** Each part's flight out. Mounts unlatch one after another, port before starboard. */
	explodeMs: 430,
	slotStaggerMs: 55,
	sideStaggerMs: 18,
	/** easeOutBack overshoot: the parts swing past their station and settle back. */
	overshoot: 2.4,
	/** Every part home, accelerating into its seat. */
	assembleMs: 270,
	assembleStaggerMs: 45,
	/** After seating, a part recoils into the hull by this share of its travel and springs back. */
	settle: .05,
	settleMs: 120,
	seatFlashMs: 170,
	sparkMs: 430,
	ringMs: 620,
	shakeMs: 260,
	shakePx: 3.5,
	seatShakePx: 1.2,
	/** A hovered module rises this many CSS pixels. */
	hoverLiftPx: 16,
	hoverEaseMs: 110,
	/** A swap: the old part leaves this far past its station, then the new one flies in from there. */
	swapReach: 1.15,
	swapOutMs: 230,
	swapInDelayMs: 150,
	swapInMs: 420,
	fovDegrees: 36,
	minElevation: 20 * Math.PI / 180,
	maxElevation: 70 * Math.PI / 180,
	/** Idle turntable drift, radians per second: from the opening view the nose sweeps past the player. */
	driftPerSecond: -.13,
	/** With the modules out the turntable only sways about its view, this share of the drift. */
	sway: .4,
	swayMs: 2600,
	/** Loose modules ride their fields: how far they bob, and how fast. */
	bob: .006,
	bobMs: 900,
	/** A module held up for comparison takes the fitted one's place in this long. */
	ghostMs: 130,
	/** How far a held-up module gives way to its outline. */
	ghostShare: .75,
	/** The work lamp swings this far either side of its mount, radians, on this period. */
	lampSwing: 1.1,
	lampMs: 2100,
	/** How hard the swinging lamp catches the hull's edges. */
	lampRim: .4,
	/** Drift resumes this long after the player last turned the model. */
	driftResumeMs: 3e3,
	/** Share of the camera's distance its framing may be out by before it moves again. */
	frameSlack: .035,
	/** Share of the clear rect the framed ship may fill. */
	fill: .93,
	/** The camera eases its framing on this time constant. */
	frameEaseMs: 220,
	/** The turntable brings a chosen module round on this one. */
	turnEaseMs: 160,
	/** A selected module fills this share of the clear rect; the hull stands round it. */
	selectFill: .86,
	/** The three-quarter view every subject arrives at. */
	homeYaw: -.6,
	/** The view the refit opens to: every mount clear of its neighbours. */
	openHullYaw: -1.06,
	/** The opening shot: how far back the camera starts, and how far the turntable turns. */
	openDistance: 1.55,
	openYaw: .75,
	openEaseMs: 380,
	/** Engine throat heat with the modules off their mounts, as a share of idle, and its ease. */
	coldThroat: .16,
	throatEaseMs: 180,
	/** Ignition after the last seat: its delay, rise and decay, and its peak over idle. */
	igniteDelayMs: 90,
	igniteRiseMs: 90,
	igniteDecayMs: 420,
	ignitePeak: 1.5,
	/** The flare's reach aft at its peak, in throat radii. */
	flareReach: 10
};
/** How long before the last seat the servo's sound starts, so its thunk lands on it. */
const SERVO_LEAD_MS = 290;
function easeOutBack(t, overshoot) {
	const u = t - 1;
	return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
}
function easeInCubic(t) {
	return t * t * t;
}
function easeOutCubic(t) {
	const u = 1 - t;
	return 1 - u * u * u;
}
function clamp01(t) {
	return Math.min(1, Math.max(0, t));
}
const SPARKS_PER_SEAT = 9;
const FLARE_PUFFS = 8;
const MAX_GLOWS = 256;
const SPARK_COLOR = [
	1,
	.74,
	.42
];
const IGNITION_COLOR = [
	.86,
	1,
	.98
];
const SEAT_COLOR = [
	1,
	.86,
	.6
];
const WARM_LAMP = [
	1,
	.62,
	.28
];
const COOL_LAMP = [
	.45,
	.85,
	1
];
function hash01(a, b) {
	return facetHash(a, b) / 4294967296;
}
/** Cool vapour, and a welding arc. */
const STEAM_COLOR = [
	.55,
	.68,
	.8
];
const ARC_COLOR = [
	.62,
	.8,
	1
];
const STEAM_PUFFS = 7;
const WELD_SPARKS = 10;
/** The welder works in bursts: this often, for this share of the time. */
const WELD_MS = 5200;
const WELD_SHARE = .34;
/** Settled on the stage: no run, no swap, no light. */
function resting(out) {
	return {
		hover: 0,
		run: {
			from: out,
			to: out,
			start: -1e400,
			duration: 1
		},
		seatAt: -1e400,
		swap: 0,
		swapAt: -1e400,
		over: null,
		yielded: 0
	};
}
var HangarStage = class {
	reducedMotion;
	/**
	* The mounted model, then any part still flying off after a swap, then the
	* parts held up for comparison, then the bay's drone. A new array whenever it
	* changes.
	*/
	parts = [];
	states = [];
	explodedState = false;
	finalSeatAt = -1e400;
	/** Moments to voice, by stage time; `lead` is how much sooner, in real ms, a sound must start. */
	pending = [];
	yaw = HANGAR_MOTION.homeYaw;
	elevation = 32 * Math.PI / 180;
	lastTurnAt = -1e400;
	lastFrameAt = null;
	hovered = null;
	/** A module lit from outside the stage (the pointer on its row in the slot list). */
	hoverSlot = null;
	selected = null;
	yawGoal = null;
	/** How far back the next frame starts the camera, as a multiple of its framing; null leaves it. */
	pullBack = null;
	/** The opening shot is running, on its own slower ease. */
	opening = false;
	vp = /* @__PURE__ */ new Float32Array(16);
	poses = [];
	glowPool = [];
	glowCount = 0;
	/** The part of the canvas the panels leave clear, in CSS pixels; null is all of it. */
	focus = null;
	camera = {
		x: 0,
		y: 0,
		z: 0,
		distance: 0
	};
	/** Where the camera is going, and what that framing was worked out for. */
	goal = null;
	movingUntil = -1e400;
	identity = [
		.37,
		.92,
		.83
	];
	/** Engine throat heat at idle. */
	glow = .8;
	/** Share of the idle heat the throats hold now. */
	lit = 1;
	constructor(reducedMotion) {
		this.reducedMotion = reducedMotion;
		for (let i = 0; i < MAX_GLOWS; i++) this.glowPool.push({
			a: [
				0,
				0,
				0
			],
			b: [
				0,
				0,
				0
			],
			radius: 0,
			color: [
				0,
				0,
				0
			],
			intensity: 0
		});
	}
	/**
	* Mount a new model. A part whose module changed is swapped: the old one
	* flies off, the new one flies in, and every other part keeps its place.
	* Returns whether anything swapped.
	*/
	setModel(model, now) {
		const reduced = this.reducedMotion();
		const before = /* @__PURE__ */ new Map();
		for (const [index, part] of this.parts.entries()) {
			const state = this.states[index];
			if (state.swap !== -1 && state.over === null && part.slot !== "drone") before.set(`${part.slot}:${part.side}`, {
				part,
				state
			});
		}
		const station = this.explodedState ? 1 : 0;
		const leaving = [];
		let swappedAny = false;
		const states = model.parts.map((part) => {
			const old = before.get(`${part.slot}:${part.side}`);
			if (old && (old.part === part || part.travel === 0)) return old.state;
			const state = resting(part.travel > 0 ? station : 0);
			if (old) {
				swappedAny = true;
				state.hover = old.state.hover;
				if (!reduced) {
					state.swap = 1;
					state.swapAt = now + HANGAR_MOTION.swapInDelayMs;
					leaving.push({
						part: old.part,
						state: {
							...old.state,
							swap: -1,
							swapAt: now,
							yielded: 0
						}
					});
					const slot = mountOf(part);
					const at = state.swapAt + HANGAR_MOTION.swapInMs * .55;
					if (!this.pending.some((next) => next.event.kind === "dock" && next.event.slot === slot)) this.pending.push({
						at,
						event: {
							kind: "dock",
							slot
						}
					});
				}
			}
			return state;
		});
		if (swappedAny && !reduced) this.movingUntil = now + HANGAR_MOTION.swapInDelayMs + HANGAR_MOTION.swapInMs;
		this.pending.sort((a, b) => a.at - b.at);
		this.mount([
			...model.parts.map((part, index) => ({
				part,
				state: states[index]
			})),
			...leaving,
			{
				part: buildDrone(),
				state: resting(0)
			}
		]);
		return swappedAny;
	}
	/** Put these parts on the stage, each with where it has got to. */
	mount(cast) {
		this.parts = cast.map((each) => each.part);
		this.states = cast.map((each) => each.state);
		this.poses = cast.map(() => ({
			model: /* @__PURE__ */ new Float32Array(16),
			highlight: 0,
			flash: 0,
			out: 0
		}));
		this.hovered = null;
	}
	/**
	* Hold a candidate module up on its mount: `model` is the ship as it would
	* be with it fitted, or null to put the fitted hardware back. The camera
	* keeps its framing.
	*/
	compare(model) {
		const cast = this.parts.map((part, index) => ({
			part,
			state: this.states[index]
		})).filter(({ state }) => state.over === null);
		const ghosts = [];
		for (const part of model?.parts ?? []) {
			if (part.travel === 0 || cast.some((each) => each.part === part)) continue;
			const same = cast.filter((each) => each.part.slot === part.slot && each.state.swap !== -1 && each.part.travel > 0);
			const fitted = same.find((each) => each.part.side === part.side) ?? same[0];
			if (fitted) ghosts.push({
				part,
				state: {
					...resting(0),
					over: fitted.state
				}
			});
		}
		if (ghosts.length > 0 || cast.length < this.parts.length) this.mount([...cast, ...ghosts]);
	}
	/** The module held up for comparison in `slot`, if any. */
	comparing(slot) {
		return this.parts.find((part, index) => part.slot === slot && this.states[index].over !== null) ?? null;
	}
	/** Clear the stage: the next model appears seated, with nothing in flight. */
	clear() {
		this.parts = [];
		this.states = [];
		this.poses = [];
		this.pending.length = 0;
		this.explodedState = false;
		this.finalSeatAt = -1e400;
		this.selected = null;
		this.hovered = null;
		this.camera.distance = 0;
		this.goal = null;
		this.lit = 1;
	}
	/**
	* A new subject's entrance: the camera starts back and pushes in while the
	* turntable brings it round to its three-quarter view. `share` is how much of
	* the hangar's full opening shot it gets.
	*/
	arrive(share) {
		this.yaw = HANGAR_MOTION.homeYaw;
		this.yawGoal = null;
		if (this.reducedMotion()) return;
		this.pullBack = 1 + (HANGAR_MOTION.openDistance - 1) * share;
		this.opening = true;
		this.yawGoal = this.yaw;
		this.yaw -= HANGAR_MOTION.openYaw * share;
	}
	/** How far the last seat's ignition has flared, 0..1. */
	ignition(now) {
		const t = now - this.finalSeatAt - HANGAR_MOTION.igniteDelayMs;
		if (this.explodedState || t <= 0 || this.reducedMotion()) return 0;
		return t < HANGAR_MOTION.igniteRiseMs ? t / HANGAR_MOTION.igniteRiseMs : Math.exp((HANGAR_MOTION.igniteRiseMs - t) / HANGAR_MOTION.igniteDecayMs);
	}
	/** Whether the ship is opening, closing, swapping or being brought round to a module. */
	moving(now) {
		return this.yawGoal !== null || now < this.movingUntil;
	}
	/** Whether every part, the camera and the last seat's effects have come to rest. */
	atRest(now) {
		return this.goal !== null && !this.moving(now) && Math.abs(this.camera.distance / this.goal.distance - 1) < .005 && now >= this.finalSeatAt + HANGAR_MOTION.ringMs;
	}
	/** Drop the parts a swap has finished with. */
	retire(now) {
		const keep = this.states.map((state) => state.swap !== -1 || now - state.swapAt < HANGAR_MOTION.swapOutMs);
		if (keep.every(Boolean)) return;
		this.parts = this.parts.filter((_, index) => keep[index] === true);
		this.states = this.states.filter((_, index) => keep[index] === true);
		this.poses = this.poses.filter((_, index) => keep[index] === true);
		this.hovered = null;
	}
	get exploded() {
		return this.explodedState;
	}
	get selectedSlot() {
		return this.selected;
	}
	/** Select a module's slot; the camera frames it and the turntable brings it round. */
	select(slot) {
		if (slot === this.selected) return;
		this.selected = slot;
		const lead = this.leadPart();
		if (slot === null || lead === null) {
			this.yawGoal = null;
			return;
		}
		const [x, y] = slot === "engine" ? [-1, 0] : [lead.anchor[0] + lead.axis[0] * lead.travel, lead.anchor[1] + lead.axis[1] * lead.travel];
		const target = Math.atan2(-1, SELECT_ACROSS[slot]) - Math.atan2(y, x || 1e-6);
		this.turnTo(target);
	}
	/** The part the camera frames for the selected slot: the centreline one, or the port one of a pair. */
	leadPart() {
		if (this.selected === null) return null;
		const parts = this.parts.filter((part, index) => mountOf(part) === this.selected && this.stands(this.states[index]));
		return parts.find((part) => part.side === 0) ?? parts.find((part) => part.side === 1) ?? null;
	}
	/** Whether a part is fitted: neither leaving after a swap nor only held up for comparison. */
	stands(state) {
		return state.swap !== -1 && state.over === null;
	}
	/** Turn to `yaw` the short way round. */
	turnTo(yaw) {
		const delta = yaw - this.yaw;
		this.yawGoal = this.yaw + Math.atan2(Math.sin(delta), Math.cos(delta));
	}
	/** Start or reverse the explode; returns whether anything changed. */
	setExploded(exploded, now) {
		if (exploded === this.explodedState) return false;
		this.explodedState = exploded;
		this.pending.length = 0;
		const reduced = this.reducedMotion();
		const ranks = this.staggerRanks();
		let lastEnd = now;
		if (exploded) {
			this.pending.push({
				at: now,
				event: { kind: "open" }
			});
			if (this.selected === null) this.turnTo(HANGAR_MOTION.openHullYaw);
		}
		for (const [index, part] of this.parts.entries()) {
			const state = this.states[index];
			if (part.travel === 0 || !this.stands(state)) continue;
			const current = this.progress(state, now);
			const rank = ranks[index] ?? {
				slot: 0,
				side: 0,
				first: true
			};
			const delay = exploded ? rank.slot * HANGAR_MOTION.slotStaggerMs + rank.side * HANGAR_MOTION.sideStaggerMs : rank.slot * HANGAR_MOTION.assembleStaggerMs;
			const duration = exploded ? HANGAR_MOTION.explodeMs : HANGAR_MOTION.assembleMs;
			state.run = {
				from: reduced ? exploded ? 1 : 0 : current,
				to: exploded ? 1 : 0,
				start: reduced ? -1e400 : now + delay,
				duration: duration * Math.max(.35, exploded ? 1 - current : current)
			};
			const slot = mountOf(part);
			this.movingUntil = Math.max(this.movingUntil, now + delay + state.run.duration);
			if (exploded) {
				if (rank.side === 0 || rank.first) this.pending.push({
					at: now + delay,
					event: {
						kind: "unlatch",
						slot,
						order: rank.slot
					}
				});
			} else {
				const end = now + delay + state.run.duration;
				state.seatAt = reduced ? now : end;
				lastEnd = Math.max(lastEnd, state.seatAt);
			}
		}
		if (!exploded) {
			this.finalSeatAt = lastEnd;
			this.pending.push({
				at: lastEnd,
				lead: SERVO_LEAD_MS,
				event: { kind: "servo" }
			});
			if (!reduced) this.pending.push({
				at: lastEnd + HANGAR_MOTION.igniteDelayMs,
				event: { kind: "ignite" }
			});
			const slots = /* @__PURE__ */ new Map();
			for (const [index, part] of this.parts.entries()) if (part.travel > 0) {
				const at = this.states[index].seatAt;
				slots.set(mountOf(part), Math.max(slots.get(mountOf(part)) ?? -1e400, at));
			}
			for (const [slot, at] of slots) this.pending.push({
				at,
				event: {
					kind: "seat",
					slot,
					last: at >= lastEnd
				}
			});
		}
		this.pending.sort((a, b) => a.at - b.at);
		return true;
	}
	/**
	* Events whose moment has come. `rate` is how fast the stage's clock runs
	* against real time (1 unless a slow machine holds it back): sounds play in
	* real time, so one that leads its picture starts later on a slower clock.
	*/
	drain(now, rate) {
		const due = [];
		this.pending = this.pending.filter(({ at, lead = 0, event }) => {
			if (at - lead * rate > now) return true;
			due.push(event);
			return false;
		});
		return due;
	}
	/** Stagger rank per part: mounts in slot order; port, then centreline, then starboard. */
	staggerRanks() {
		const slotOrder = [];
		for (const part of this.parts) {
			const slot = mountOf(part);
			if (part.travel > 0 && !slotOrder.includes(slot)) slotOrder.push(slot);
		}
		const seen = /* @__PURE__ */ new Set();
		return this.parts.map((part) => {
			const slot = mountOf(part);
			const first = !seen.has(slot);
			seen.add(slot);
			return {
				slot: Math.max(0, slotOrder.indexOf(slot)),
				side: part.side === 1 ? 0 : part.side === 0 ? 1 : 2,
				first
			};
		});
	}
	/** How far out a part is: overshooting on the way out, recoiling once it seats. */
	progress(state, now) {
		const run = state.run;
		if (run.from === run.to) return run.to;
		if (now < run.start) return run.from;
		const t = clamp01((now - run.start) / run.duration);
		if (run.to > run.from) return run.from + (run.to - run.from) * easeOutBack(t, HANGAR_MOTION.overshoot);
		if (t < 1) return run.from * (1 - easeInCubic(t));
		const u = (now - run.start - run.duration) / HANGAR_MOTION.settleMs;
		return u < 1 ? -HANGAR_MOTION.settle * Math.sin(Math.PI * u) : 0;
	}
	/**
	* The camera's aim and distance: the closest it can stand with every part
	* inside the clear rect where the parts are going, or, for a selected
	* module, with that module filling most of it.
	*/
	framing(tanX, tanY) {
		const lead = this.explodedState ? this.leadPart() : null;
		const [cy, sy] = [Math.cos(this.yaw), Math.sin(this.yaw)];
		const fill = lead === null ? HANGAR_MOTION.fill : HANGAR_MOTION.selectFill;
		const [ce, se] = [Math.cos(this.elevation), Math.sin(this.elevation)];
		const [kx, ky] = [tanX * fill, tanY * fill];
		const need = [
			-1e400,
			-1e400,
			-1e400,
			-1e400
		];
		for (const [index, part] of this.parts.entries()) {
			const state = this.states[index];
			if (!this.stands(state) || part.slot === "drone" || lead !== null && part !== lead) continue;
			const travel = this.explodedState ? part.travel : 0;
			for (const corner of part.corners) {
				const x = corner[0] + part.axis[0] * travel;
				const y = corner[1] + part.axis[1] * travel;
				const z = corner[2] + part.axis[2] * travel;
				const across = cy * x - sy * y;
				const away = sy * x + cy * y;
				const toward = z * se - away * ce;
				const rise = away * se + z * ce;
				need[0] = Math.max(need[0], toward + across / kx);
				need[1] = Math.max(need[1], toward - across / kx);
				need[2] = Math.max(need[2], toward + rise / ky);
				need[3] = Math.max(need[3], toward - rise / ky);
			}
		}
		if (!Number.isFinite(need[0])) return {
			at: [
				0,
				0,
				0
			],
			distance: 4
		};
		const across = kx * (need[0] - need[1]) / 2;
		const rise = ky * (need[2] - need[3]) / 2;
		return {
			at: [
				across,
				rise * se,
				rise * ce
			],
			distance: Math.max(lead === null ? 1 : .8, (need[0] + need[1]) / 2, (need[2] + need[3]) / 2)
		};
	}
	/**
	* The framing the camera eases to. While only the turntable moves it holds
	* the last one until the model would drift noticeably off centre or out of
	* its margin, so the bay behind stands still and is not drawn again.
	*/
	cameraGoal(focus, tanHalf, height) {
		const next = this.framing(tanHalf * focus.width / Math.max(1, height), tanHalf * focus.height / Math.max(1, height));
		const of = [
			this.explodedState,
			this.selected,
			this.elevation,
			focus.x,
			focus.y,
			focus.width,
			focus.height,
			height
		].join();
		const slack = HANGAR_MOTION.frameSlack * next.distance;
		const held = this.goal;
		if (held?.of !== of || Math.abs(held.distance - next.distance) > slack || Math.hypot(...next.at.map((value, axis) => value - held.at[axis])) > slack) {
			this.goal = {
				...next,
				of
			};
			return next;
		}
		return held;
	}
	turn(dx, dy, now) {
		this.yaw += dx * .009;
		this.yawGoal = null;
		this.elevation = Math.min(HANGAR_MOTION.maxElevation, Math.max(HANGAR_MOTION.minElevation, this.elevation + dy * .006));
		this.lastTurnAt = now;
	}
	nextGlow() {
		if (this.glowCount >= MAX_GLOWS) return null;
		return this.glowPool[this.glowCount++];
	}
	addGlow(a, b, radius, color, intensity) {
		const glow = intensity > .003 ? this.nextGlow() : null;
		if (!glow) return;
		glow.a[0] = a[0];
		glow.a[1] = a[1];
		glow.a[2] = a[2];
		glow.b[0] = b[0];
		glow.b[1] = b[1];
		glow.b[2] = b[2];
		glow.radius = radius;
		glow.color[0] = color[0];
		glow.color[1] = color[1];
		glow.color[2] = color[2];
		glow.intensity = intensity;
	}
	/** Advance drift and easing, then pose every part and light the stage for this frame. */
	frame(now, width, height) {
		const dt = this.lastFrameAt === null ? 0 : Math.min(100, now - this.lastFrameAt);
		this.lastFrameAt = now;
		this.retire(now);
		const reduced = this.reducedMotion();
		if (this.yawGoal !== null) {
			const ease = reduced ? 1 : 1 - Math.exp(-dt / (this.opening ? HANGAR_MOTION.openEaseMs : HANGAR_MOTION.turnEaseMs));
			this.yaw += (this.yawGoal - this.yaw) * ease;
			if (Math.abs(this.yawGoal - this.yaw) < .001) this.yawGoal = null;
			this.lastTurnAt = now;
		} else if (!reduced && now - this.lastTurnAt > HANGAR_MOTION.driftResumeMs && this.hovered === null && this.hoverSlot === null && this.selected === null) {
			const sway = this.explodedState ? HANGAR_MOTION.sway * Math.cos((now - this.lastTurnAt) / HANGAR_MOTION.swayMs) : 1;
			this.yaw += HANGAR_MOTION.driftPerSecond * sway * dt / 1e3;
		}
		const cy = Math.cos(this.yaw);
		const sy = Math.sin(this.yaw);
		const toWorld = (model, p, out) => {
			out[0] = model[0] * p[0] + model[4] * p[1] + model[8] * p[2] + model[12];
			out[1] = model[1] * p[0] + model[5] * p[1] + model[9] * p[2] + model[13];
			out[2] = model[2] * p[0] + model[6] * p[1] + model[10] * p[2] + model[14];
			return out;
		};
		const focus = this.focus ?? {
			x: 0,
			y: 0,
			width,
			height
		};
		const tanHalf = Math.tan(HANGAR_MOTION.fovDegrees * Math.PI / 180 / 2);
		const goal = this.cameraGoal(focus, tanHalf, height);
		if (this.pullBack !== null) {
			const [x, y, z] = goal.at;
			this.camera = {
				x,
				y,
				z,
				distance: goal.distance * this.pullBack
			};
			this.pullBack = null;
		}
		this.opening &&= this.yawGoal !== null;
		const frameEase = this.opening ? HANGAR_MOTION.openEaseMs : HANGAR_MOTION.frameEaseMs;
		const ease = this.camera.distance === 0 || reduced ? 1 : 1 - Math.exp(-dt / frameEase);
		this.camera.x += (goal.at[0] - this.camera.x) * ease;
		this.camera.y += (goal.at[1] - this.camera.y) * ease;
		this.camera.z += (goal.at[2] - this.camera.z) * ease;
		this.camera.distance += (goal.distance - this.camera.distance) * ease;
		const shift = [(focus.x + focus.width / 2) / Math.max(1, width) * 2 - 1, 1 - (focus.y + focus.height / 2) / Math.max(1, height) * 2];
		const axes = viewProjection(this.elevation, this.camera, width, height, shift, this.vp);
		const focalPx = height / (2 * tanHalf);
		const unitsPerPx = this.camera.distance / focalPx;
		let shakeAmount = 0;
		if (!reduced && !this.explodedState) {
			const sinceFinal = now - this.finalSeatAt;
			if (sinceFinal >= 0 && sinceFinal < HANGAR_MOTION.shakeMs) {
				const k = 1 - sinceFinal / HANGAR_MOTION.shakeMs;
				shakeAmount = HANGAR_MOTION.shakePx * k * k;
			}
		}
		const flare = this.ignition(now);
		const throat = this.explodedState || now < this.finalSeatAt + HANGAR_MOTION.igniteDelayMs ? HANGAR_MOTION.coldThroat : 1;
		this.lit = reduced ? throat : throat + (this.lit - throat) * Math.exp(-dt / HANGAR_MOTION.throatEaseMs);
		const idle = this.glow * this.lit;
		this.glowCount = 0;
		const scratch = [
			0,
			0,
			0
		];
		const scratchB = [
			0,
			0,
			0
		];
		const held = new Set(this.states.map((state) => state.over));
		for (const [index, part] of this.parts.entries()) {
			const state = this.states[index];
			if (part.slot === "drone") {
				this.flyDrone(now, reduced, this.poses[index], toWorld);
				continue;
			}
			const slot = mountOf(part);
			const fade = reduced ? 1 : dt / HANGAR_MOTION.ghostMs;
			if (state.over === null) state.yielded = clamp01(state.yielded + (held.has(state) ? fade : -fade));
			const lit = part.travel > 0 && this.stands(state) && (this.hovered !== null && mountOf(this.parts[this.hovered]) === slot || this.hoverSlot !== null && this.hoverSlot === slot || this.selected !== null && this.selected === slot);
			const step = reduced ? 1 : dt / HANGAR_MOTION.hoverEaseMs;
			state.hover += Math.max(-step, Math.min(step, (lit ? 1 : 0) - state.hover));
			const out = part.travel > 0 ? this.progress(state.over ?? state, now) : 0;
			const sinceSeat = now - state.seatAt;
			if (!reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.shakeMs * .5 && !this.explodedState) shakeAmount = Math.max(shakeAmount, HANGAR_MOTION.seatShakePx * (1 - sinceSeat / (HANGAR_MOTION.shakeMs * .5)));
			const bob = reduced ? 0 : HANGAR_MOTION.bob * clamp01(out) * Math.sin(now / HANGAR_MOTION.bobMs + index * 1.9);
			const lift = HANGAR_MOTION.hoverLiftPx * unitsPerPx * easeOutCubic((state.over ?? state).hover) + bob;
			let away = 0;
			if (state.swap === -1) away = HANGAR_MOTION.swapReach * easeInCubic(clamp01((now - state.swapAt) / HANGAR_MOTION.swapOutMs));
			else if (state.swap === 1) {
				const t = (now - state.swapAt) / HANGAR_MOTION.swapInMs;
				away = HANGAR_MOTION.swapReach * (1 - easeOutBack(clamp01(t), 1.3));
				if (t >= 1) state.swap = 0;
			}
			const shown = state.over === null ? 1 - state.yielded : state.over.yielded;
			const scale = (1 - .75 * clamp01(away / HANGAR_MOTION.swapReach * 1.6 - .6)) * easeOutCubic(shown);
			const offset = part.travel * out + away;
			const ox = part.axis[0] * offset;
			const oy = part.axis[1] * offset;
			const oz = part.axis[2] * offset + lift;
			const pose = this.poses[index];
			const model = pose.model;
			const ax = part.anchor[0];
			const ay = part.anchor[1];
			const az = part.anchor[2];
			const tx = ox + ax - scale * ax;
			const ty = oy + ay - scale * ay;
			const tz = oz + az - scale * az;
			model.fill(0);
			model[0] = cy * scale;
			model[1] = sy * scale;
			model[4] = -sy * scale;
			model[5] = cy * scale;
			model[10] = scale;
			model[12] = cy * tx - sy * ty;
			model[13] = sy * tx + cy * ty;
			model[14] = tz;
			model[15] = 1;
			const seatFlash = !reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.seatFlashMs ? (1 - sinceSeat / HANGAR_MOTION.seatFlashMs) ** 2 : 0;
			pose.highlight = state.over === null ? state.hover : 1 + HANGAR_MOTION.ghostShare;
			pose.flash = seatFlash;
			pose.out = Math.max(0, out);
			for (const glow of part.glows) {
				toWorld(model, glow.at, scratch);
				const heat = idle * (1 + .5 * state.hover) + flare;
				this.addGlow(scratch, scratch, glow.radius * 1.5, this.identity, .38 * heat);
				if (flare > .01 && slot === "engine") {
					const reach = glow.radius * HANGAR_MOTION.flareReach * (.4 + .6 * flare);
					for (let k = 0; k < FLARE_PUFFS; k++) {
						const u = (k + .5) / FLARE_PUFFS;
						toWorld(model, [
							glow.at[0] - reach * u,
							glow.at[1],
							glow.at[2]
						], scratchB);
						const strength = flare * (1 - u) ** 1.4;
						this.addGlow(scratchB, scratchB, glow.radius * (2.4 - 1.3 * u), this.identity, .5 * strength);
						this.addGlow(scratchB, scratchB, glow.radius * (1.1 - .7 * u), IGNITION_COLOR, .55 * strength * (1 - u));
					}
				}
			}
			if (part.travel === 0) continue;
			const tether = state.swap === 0 && state.over === null ? clamp01(out) * (.55 + .45 * state.hover) : 0;
			if (tether > .01) {
				scratchB[0] = cy * part.seam[0] - sy * part.seam[1];
				scratchB[1] = sy * part.seam[0] + cy * part.seam[1];
				scratchB[2] = part.seam[2];
				toWorld(model, part.seam, scratch);
				this.addGlow(scratchB, scratch, .007, this.identity, .45 * tether);
				this.addGlow(scratchB, scratchB, .028, this.identity, .5 * tether);
				this.addGlow(scratch, scratch, .022, this.identity, .45 * tether);
			}
			if (!reduced && sinceSeat >= 0 && sinceSeat < HANGAR_MOTION.sparkMs) {
				toWorld(model, part.seam, scratch);
				if (seatFlash > 0) this.addGlow(scratch, scratch, .085, SEAT_COLOR, .9 * seatFlash);
				const count = SPARKS_PER_SEAT + (state.seatAt >= this.finalSeatAt ? 5 : 0);
				for (let k = 0; k < count; k++) {
					const u = sinceSeat / (HANGAR_MOTION.sparkMs * (.6 + .4 * hash01(index * 31 + k, 7)));
					if (u >= 1) continue;
					const angle = hash01(index * 31 + k, 11) * Math.PI * 2;
					const speed = .0012 + .0016 * hash01(index * 31 + k, 13);
					const rise = 8e-4 + .0014 * hash01(index * 31 + k, 17);
					const position = (t, at) => {
						at[0] = scratch[0] + Math.cos(angle) * speed * t;
						at[1] = scratch[1] + Math.sin(angle) * speed * t;
						at[2] = Math.max(STAGE_FLOOR_Z, scratch[2] + rise * t - 32e-7 * t * t);
						return at;
					};
					const head = position(sinceSeat, [
						0,
						0,
						0
					]);
					const tail = position(Math.max(0, sinceSeat - 40), [
						0,
						0,
						0
					]);
					this.addGlow(tail, head, .0055, SPARK_COLOR, 1.5 * (1 - u));
				}
			}
		}
		for (const each of BAY_LAMPS) {
			scratch[0] = each.at[0];
			scratch[1] = each.at[1];
			scratch[2] = each.at[2];
			this.addGlow(scratch, scratch, each.radius, each.warm ? WARM_LAMP : COOL_LAMP, .2);
		}
		if (!reduced) this.workBay(now);
		const sinceFinal = now - this.finalSeatAt;
		const ringT = !this.explodedState && !reduced ? sinceFinal / HANGAR_MOTION.ringMs : 2;
		const view = {
			viewProjection: this.vp,
			toShade: shadingAxes(axes),
			width,
			height,
			yaw: this.yaw,
			shakeX: shakeAmount * Math.sin(now * .09),
			shakeY: shakeAmount * Math.cos(now * .113),
			focalPx,
			eye: axes.eye,
			right: axes.right,
			up: axes.up,
			back: [
				-axes.forward[0],
				-axes.forward[1],
				-axes.forward[2]
			]
		};
		return {
			view,
			poses: this.poses,
			glows: this.glowPool,
			glowCount: this.glowCount,
			key: this.keyView(view),
			named: !this.explodedState && now >= this.finalSeatAt,
			mood: this.workLamp(reduced ? 0 : now),
			heat: idle + this.glow * HANGAR_MOTION.ignitePeak * flare,
			ring: {
				radius: .35 + 1.9 * easeOutCubic(clamp01(ringT)),
				strength: ringT >= 0 && ringT < 1 ? (1 - ringT) ** 2 : 0
			}
		};
	}
	/** Steam off the floor vents and a welder at the bench: the bay is at work. */
	workBay(now) {
		const floor = STAGE_FLOOR_Z - PEDESTAL.height;
		const at = [
			0,
			0,
			0
		];
		const to = [
			0,
			0,
			0
		];
		for (const [vent, [x, y]] of STEAM_VENTS.entries()) {
			const breath = .35 + .65 * Math.max(0, Math.sin(now / 2300 + vent * 2.4));
			for (let k = 0; k < STEAM_PUFFS; k++) {
				const u = (now / 3400 + k / STEAM_PUFFS + vent * .37) % 1;
				at[0] = x + Math.sin(now / 1700 + k * 2.1 + vent) * .12 * u + (hash01(k, vent + 71) - .5) * .16;
				at[1] = y + .1 * u;
				at[2] = floor + 1.15 * u;
				const thick = Math.min(1, u * 5) * (1 - u) ** 1.5;
				this.addGlow(at, at, .07 + .24 * u, STEAM_COLOR, .11 * breath * thick);
			}
		}
		if (now % WELD_MS / WELD_MS > WELD_SHARE) return;
		const arc = .45 + .55 * hash01(Math.floor(now / 45), 3);
		this.addGlow(WELD, WELD, .05, IGNITION_COLOR, 1.2 * arc);
		this.addGlow(WELD, WELD, .42, ARC_COLOR, .42 * arc);
		for (let k = 0; k < WELD_SPARKS; k++) {
			const life = 420 + 260 * hash01(k, 5);
			const born = Math.floor(now / life + hash01(k, 9));
			const t = (now / life + hash01(k, 9) - born) * life;
			const angle = hash01(born, k + 13) * Math.PI * 2;
			const speed = 4e-4 + .0011 * hash01(born, k + 29);
			const rise = 4e-4 + .0012 * hash01(born, k + 41);
			for (const [point, moment] of [[at, Math.max(0, t - 45)], [to, t]]) {
				point[0] = WELD[0] + Math.cos(angle) * speed * moment;
				point[1] = WELD[1] + Math.sin(angle) * speed * moment;
				point[2] = Math.max(floor, WELD[2] + rise * moment - 28e-7 * moment * moment);
			}
			this.addGlow(at, to, .007, SPARK_COLOR, 1.4 * (1 - t / life));
		}
	}
	/** The bay's warm lamp, swinging: its light and its edge travel over the hull. */
	workLamp(now) {
		const swing = HANGAR_MOTION.lampSwing * Math.sin(now / HANGAR_MOTION.lampMs);
		const [c, s] = [Math.cos(swing), Math.sin(swing)];
		const [x, y, z] = HERO_LIGHT.warmDirection;
		return {
			...OPEN_MOOD,
			warmFrom: [
				c * x - s * y,
				s * x + c * y,
				z
			],
			warmRim: HANGAR_MOTION.lampRim
		};
	}
	/** The service drone's round behind the ship, its lamp on the deck and its flank lights blinking. */
	flyDrone(now, reduced, pose, toWorld) {
		const t = reduced ? 0 : now / 1e3;
		const x = 1.15 * Math.sin(t * .31 + .7);
		const y = 1.55 + .3 * Math.cos(t * .23);
		const z = .42 + .07 * Math.sin(t * .9);
		const yaw = Math.atan2(-y, -x);
		const size = 1.35;
		const [c, s] = [Math.cos(yaw) * size, Math.sin(yaw) * size];
		pose.model.set([
			c,
			s,
			0,
			0,
			-s,
			c,
			0,
			0,
			0,
			0,
			size,
			0,
			x,
			y,
			z,
			1
		]);
		pose.out = 1;
		const at = toWorld(pose.model, DRONE_LAMP, [
			0,
			0,
			0
		]);
		const spot = [
			x * .72,
			y * .72,
			-.27999999999999997
		];
		this.addGlow(at, at, .05, IGNITION_COLOR, .8);
		this.addGlow(at, spot, .05, COOL_LAMP, .05);
		const blink = Math.max(0, Math.sin(t * 4.2)) ** 6;
		for (const [side, color] of [["port", WARM_LAMP], ["starboard", this.identity]]) {
			const light = toWorld(pose.model, [...DRONE_LIGHTS[side]], [
				0,
				0,
				0
			]);
			this.addGlow(light, light, .035, color, .35 + .9 * blink);
		}
	}
	/** The key light's box: play's upper-left key, which hangs with the camera, over every part. */
	keyView(view) {
		const world = (x, y, z) => [
			view.right[0] * x - view.up[0] * y + view.back[0] * z,
			view.right[1] * x - view.up[1] * y + view.back[1] * z,
			view.right[2] * x - view.up[2] * y + view.back[2] * z
		];
		const toward = world(KEY_LIGHT[0], KEY_LIGHT[1], KEY_LIGHT[2]);
		const length = Math.hypot(toward[0], toward[1]);
		const right = [
			-toward[1] / length,
			toward[0] / length,
			0
		];
		const up = [
			toward[1] * right[2] - toward[2] * right[1],
			toward[2] * right[0] - toward[0] * right[2],
			toward[0] * right[1] - toward[1] * right[0]
		];
		let reach = .5;
		for (const [index, part] of this.parts.entries()) {
			if (part.slot === "drone") continue;
			const out = part.travel * Math.max(0, this.poses[index].out);
			for (const corner of part.corners) reach = Math.max(reach, Math.hypot(...[
				0,
				1,
				2
			].map((k) => corner[k] + part.axis[k] * out)));
		}
		return {
			toward,
			right,
			up,
			centre: [
				0,
				0,
				0
			],
			reach: reach * 1.06
		};
	}
};
/** Column-major perspective * lookAt for the stage camera, aimed at `target`. */
function viewProjection(elevation, target, width, height, shift, out) {
	const distance = target.distance;
	const eye = [
		target.x,
		target.y - distance * Math.cos(elevation),
		target.z + distance * Math.sin(elevation)
	];
	const forward = [
		0,
		Math.cos(elevation),
		-Math.sin(elevation)
	];
	const right = [
		1,
		0,
		0
	];
	const up = [
		right[1] * forward[2] - right[2] * forward[1],
		right[2] * forward[0] - right[0] * forward[2],
		right[0] * forward[1] - right[1] * forward[0]
	];
	const f = 1 / Math.tan(HANGAR_MOTION.fovDegrees * Math.PI / 180 / 2);
	const aspect = width / Math.max(1, height);
	const near = .2;
	const view = [
		[
			right[0],
			right[1],
			right[2],
			-(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2])
		],
		[
			up[0],
			up[1],
			up[2],
			-(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2])
		],
		[
			-forward[0],
			-forward[1],
			-forward[2],
			forward[0] * eye[0] + forward[1] * eye[1] + forward[2] * eye[2]
		]
	];
	const p00 = f / aspect;
	const p11 = f;
	const p22 = 60.2 / -59.8;
	const p23 = 120 * near / -59.8;
	for (let column = 0; column < 4; column++) {
		out[column * 4 + 0] = p00 * view[0][column];
		out[column * 4 + 1] = p11 * view[1][column];
		out[column * 4 + 2] = p22 * view[2][column] + (column === 3 ? p23 : 0);
		out[column * 4 + 3] = -view[2][column];
		out[column * 4 + 0] = out[column * 4 + 0] + shift[0] * out[column * 4 + 3];
		out[column * 4 + 1] = out[column * 4 + 1] + shift[1] * out[column * 4 + 3];
	}
	return {
		right,
		up,
		forward,
		eye
	};
}
function projectWorldPoint(view, wx, wy, wz, out) {
	const m = view.viewProjection;
	const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
	const cyy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
	const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
	if (cw <= .01) return false;
	out.x = (cx / cw * .5 + .5) * view.width + view.shakeX;
	out.y = (.5 - cyy / cw * .5) * view.height + view.shakeY;
	out.depth = cw;
	return true;
}
/** World to shading axes: x screen right, y screen down, z toward the viewer. */
function shadingAxes({ right, up, forward }) {
	return Float32Array.of(right[0], -up[0], -forward[0], right[1], -up[1], -forward[1], right[2], -up[2], -forward[2]);
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hero/heroRaster.ts
const SHADOW_SIZE = 384;
const SHADOW_BIAS = .012;
function at(m, i) {
	return m[i];
}
/** Visit every covered pixel of a screen triangle with its barycentric weights. */
function scan(width, height, ax, ay, bx, by, cx, cy, visit) {
	const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
	if (Math.abs(area) < 1e-9) return;
	const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - .5));
	const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - .5));
	const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - .5));
	const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - .5));
	const inverse = 1 / area;
	for (let y = y0; y <= y1; y++) {
		const py = y + .5 - ay;
		for (let x = x0; x <= x1; x++) {
			const px = x + .5 - ax;
			const wb = (px * (cy - ay) - (cx - ax) * py) * inverse;
			const wc = ((bx - ax) * py - px * (by - ay)) * inverse;
			if (wb >= 0 && wc >= 0 && wb + wc <= 1) visit(y * width + x, wb, wc);
		}
	}
}
/** The unit way in from a facet triangle's hard edge: how the distance to it grows; zero for a smooth one. */
function inwardOf(v, o, out) {
	const [ea, eb, ec] = [
		at(v, o + 7),
		at(v, o + 15),
		at(v, o + 23)
	];
	out.fill(0);
	if (Math.abs(eb - ea) + Math.abs(ec - ea) < 1e-6) return;
	const b = [];
	const c = [];
	let [bb, bc, cc] = [
		0,
		0,
		0
	];
	for (let k = 0; k < 3; k++) {
		const x = at(v, o + 8 + k) - at(v, o + k);
		const y = at(v, o + 16 + k) - at(v, o + k);
		b.push(x);
		c.push(y);
		bb += x * x;
		bc += x * y;
		cc += y * y;
	}
	const area = bb * cc - bc * bc;
	if (area < 1e-16) return;
	const alongB = ((eb - ea) * cc - (ec - ea) * bc) / area;
	const alongC = ((ec - ea) * bb - (eb - ea) * bc) / area;
	for (const k of [
		0,
		1,
		2
	]) out[k] = b[k] * alongB + c[k] * alongC;
	const length = Math.hypot(out[0], out[1], out[2]) || 1;
	for (const k of [
		0,
		1,
		2
	]) out[k] /= length;
}
var HeroRaster = class {
	depth = /* @__PURE__ */ new Float32Array(0);
	facet = /* @__PURE__ */ new Int32Array(0);
	weights = /* @__PURE__ */ new Float32Array(0);
	shadow = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);
	/** Draw the parts into `pixels` (RGBA, straight alpha), `width` by `height`. */
	draw(scene, pixels, width, height) {
		const count = width * height;
		if (this.depth.length !== count) {
			this.depth = new Float32Array(count);
			this.facet = new Int32Array(count);
			this.weights = new Float32Array(count * 2);
		}
		this.depth.fill(1e400);
		this.facet.fill(-1);
		if (!scene.fog) this.castShadow(scene);
		const { view } = scene;
		const starts = [];
		let triangles = 0;
		for (const [index, part] of scene.parts.entries()) {
			starts.push(triangles);
			triangles += part.vertices.length / 24;
			this.rasterizePart(part, scene.poses[index].model, view, width, height, starts[index]);
		}
		this.shade(scene, starts, pixels, width, height);
	}
	castShadow(scene) {
		this.shadow.fill(-1e400);
		const { key } = scene;
		const screen = /* @__PURE__ */ new Float32Array(9);
		for (const [index, part] of scene.parts.slice(0, scene.casters).entries()) {
			const m = scene.poses[index].model;
			const v = part.vertices;
			for (let i = 0; i < v.length; i += 24) {
				for (let k = 0; k < 3; k++) {
					const o = i + k * 8;
					toKey(key, m, at(v, o), at(v, o + 1), at(v, o + 2), screen, k * 3);
				}
				const [za, zb, zc] = [
					at(screen, 2),
					at(screen, 5),
					at(screen, 8)
				];
				scan(SHADOW_SIZE, SHADOW_SIZE, at(screen, 0), at(screen, 1), at(screen, 3), at(screen, 4), at(screen, 6), at(screen, 7), (cell, wb, wc) => {
					const z = za + (zb - za) * wb + (zc - za) * wc;
					if (z > this.shadow[cell]) this.shadow[cell] = z;
				});
			}
		}
	}
	rasterizePart(part, model, view, width, height, first) {
		const vp = view.viewProjection;
		const m = /* @__PURE__ */ new Float32Array(16);
		for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) m[c * 4 + r] = at(vp, r) * at(model, c * 4) + at(vp, 4 + r) * at(model, c * 4 + 1) + at(vp, 8 + r) * at(model, c * 4 + 2) + at(vp, 12 + r) * at(model, c * 4 + 3);
		const v = part.vertices;
		const p = /* @__PURE__ */ new Float32Array(9);
		for (let i = 0, triangle = first; i < v.length; i += 24, triangle++) {
			let behind = false;
			for (let k = 0; k < 3; k++) {
				const o = i + k * 8;
				const [x, y, z] = [
					at(v, o),
					at(v, o + 1),
					at(v, o + 2)
				];
				const w = at(m, 3) * x + at(m, 7) * y + at(m, 11) * z + at(m, 15);
				behind ||= w <= .05;
				p[k * 3] = ((at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12)) / w * .5 + .5) * width;
				p[k * 3 + 1] = (.5 - (at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13)) / w * .5) * height;
				p[k * 3 + 2] = 1 / w;
			}
			if (behind) continue;
			const [ia, ib, ic] = [
				at(p, 2),
				at(p, 5),
				at(p, 8)
			];
			scan(width, height, at(p, 0), at(p, 1), at(p, 3), at(p, 4), at(p, 6), at(p, 7), (cell, wb, wc) => {
				const inverse = ia + (ib - ia) * wb + (ic - ia) * wc;
				const depth = 1 / inverse;
				if (depth < this.depth[cell]) {
					this.depth[cell] = depth;
					this.facet[cell] = triangle;
					this.weights[cell * 2] = wb * ib / inverse;
					this.weights[cell * 2 + 1] = wc * ic / inverse;
				}
			});
		}
	}
	shade(scene, starts, pixels, width, height) {
		const { view } = scene;
		const world = [
			0,
			0,
			1
		];
		const perPixel = view.height / height / view.focalPx;
		const out = [
			0,
			0,
			0
		];
		const spot = /* @__PURE__ */ new Float32Array(3);
		const surface = {
			material: 0,
			tone: 0,
			edge: 0,
			p: [
				0,
				0,
				0
			],
			n: [
				0,
				0,
				1
			],
			inward: [
				0,
				0,
				0
			],
			turn: /* @__PURE__ */ new Float32Array(9),
			toShade: view.toShade,
			at: [
				0,
				0,
				0
			],
			sight: [
				0,
				0,
				1
			],
			view: [
				0,
				0,
				1
			],
			pixel: perPixel,
			key: 1,
			open: 1,
			identity: scene.identity,
			glow: 0,
			highlight: 0,
			flash: 0
		};
		for (let cell = 0; cell < width * height; cell++) {
			const triangle = this.facet[cell];
			if (triangle < 0) {
				pixels[cell * 4 + 3] = 0;
				continue;
			}
			let index = starts.length - 1;
			while (starts[index] > triangle) index--;
			const part = scene.parts[index];
			const pose = scene.poses[index];
			const v = part.vertices;
			const o = (triangle - starts[index]) * 8 * 3;
			const wb = this.weights[cell * 2];
			const wc = this.weights[cell * 2 + 1];
			const wa = 1 - wb - wc;
			const mix = (k) => at(v, o + k) * wa + at(v, o + 8 + k) * wb + at(v, o + 16 + k) * wc;
			const { p, n } = surface;
			p[0] = mix(0);
			p[1] = mix(1);
			p[2] = mix(2);
			surface.edge = mix(7);
			const code = mix(6);
			surface.material = Math.floor(code + .001);
			surface.tone = code - surface.material;
			const m = pose.model;
			const wx = at(m, 0) * p[0] + at(m, 4) * p[1] + at(m, 8) * p[2] + at(m, 12);
			const wy = at(m, 1) * p[0] + at(m, 5) * p[1] + at(m, 9) * p[2] + at(m, 13);
			const wz = at(m, 2) * p[0] + at(m, 6) * p[1] + at(m, 10) * p[2] + at(m, 14);
			surface.at[0] = wx;
			surface.at[1] = wy;
			surface.at[2] = wz;
			const vx = view.eye[0] - wx;
			const vy = view.eye[1] - wy;
			const vz = view.eye[2] - wz;
			const reach = Math.hypot(vx, vy, vz);
			surface.view[0] = vx / reach;
			surface.view[1] = vy / reach;
			surface.view[2] = vz / reach;
			let nx = mix(3);
			let ny = mix(4);
			let nz = mix(5);
			const long = Math.hypot(nx, ny, nz) || 1;
			nx /= long;
			ny /= long;
			nz /= long;
			inwardOf(v, o, surface.inward);
			const size = Math.hypot(at(m, 0), at(m, 1), at(m, 2));
			for (let i = 0; i < 9; i++) surface.turn[i] = at(m, Math.floor(i / 3) * 4 + i % 3) / size;
			for (const r of [
				0,
				1,
				2
			]) world[r] = (at(m, r) * nx + at(m, 4 + r) * ny + at(m, 8 + r) * nz) / size;
			for (const c of [
				0,
				1,
				2
			]) surface.sight[c] = (at(m, c * 4) * surface.view[0] + at(m, c * 4 + 1) * surface.view[1] + at(m, c * 4 + 2) * surface.view[2]) / size;
			if (world[0] * surface.view[0] + world[1] * surface.view[1] + world[2] * surface.view[2] < 0) {
				nx = -nx;
				ny = -ny;
				nz = -nz;
				for (const r of [
					0,
					1,
					2
				]) world[r] = -world[r];
			}
			n[0] = nx;
			n[1] = ny;
			n[2] = nz;
			surface.pixel = this.depth[cell] * perPixel;
			toKey(scene.key, m, p[0] + nx * SHADOW_BIAS, p[1] + ny * SHADOW_BIAS, p[2] + nz * SHADOW_BIAS, spot, 0);
			surface.key = scene.fog ? 1 : this.lit(at(spot, 0) - .5, at(spot, 1) - .5, at(spot, 2));
			const seated = scene.whole ? 1 - Math.min(1, Math.max(0, pose.out)) : 0;
			let open = 0;
			if (scene.whole && seated > 0) open += seated * occlusionAt(scene.whole, p[0], p[1], p[2], nx, ny, nz);
			if (seated < 1) open += (1 - seated) * (part.alone ? occlusionAt(part.alone, p[0], p[1], p[2], nx, ny, nz) : 1);
			const { standing } = scene;
			const onDeck = standing !== void 0 && index >= standing.from;
			if (onDeck && world[2] > .5) {
				const g = standing.toModel;
				const tall = Math.hypot(at(g, 8), at(g, 9), at(g, 10));
				open *= groundAt(standing.grid, at(g, 0) * wx + at(g, 4) * wy + at(g, 8) * wz + at(g, 12), at(g, 1) * wx + at(g, 5) * wy + at(g, 9) * wz + at(g, 13), at(g, 2) * wx + at(g, 6) * wy + at(g, 10) * wz + at(g, 14), [
					at(g, 8) / tall,
					at(g, 9) / tall,
					at(g, 10) / tall
				]);
			}
			surface.open = open;
			surface.glow = scene.glow * (1 + .4 * pose.highlight);
			surface.highlight = pose.highlight;
			surface.flash = pose.flash > 0 ? pose.flash * Math.exp(-((Math.hypot(p[0] - part.seam[0], p[1] - part.seam[1], p[2] - part.seam[2]) / HERO_LIGHT.flashReach) ** 2)) : 0;
			shadeHero(surface, scene.deck, onDeck ? standing.mood : scene.mood, out);
			if (scene.fog) bayFog(out, Math.hypot(wx, wy));
			pixels[cell * 4] = out[0] * 255;
			pixels[cell * 4 + 1] = out[1] * 255;
			pixels[cell * 4 + 2] = out[2] * 255;
			pixels[cell * 4 + 3] = 255;
		}
	}
	/** The nearest surface's view depth at a pixel of the last draw, or Infinity where it is empty. */
	depthAt(x, y, width) {
		return this.depth[Math.floor(y) * width + Math.floor(x)] ?? 1e400;
	}
	/** Share of the key reaching a point: a two by two tent over the shadow map. */
	lit(x, y, z) {
		const ix = Math.floor(x);
		const iy = Math.floor(y);
		if (ix < 0 || iy < 0 || ix >= 383 || iy >= 383) return 1;
		const fx = x - ix;
		const fy = y - iy;
		const open = (dx, dy) => this.shadow[(iy + dy) * SHADOW_SIZE + ix + dx] > z + .004 ? 0 : 1;
		return (open(0, 0) * (1 - fx) + open(1, 0) * fx) * (1 - fy) + (open(0, 1) * (1 - fx) + open(1, 1) * fx) * fy;
	}
};
/** A posed model point in the shadow map: cell x, cell y and height toward the light. */
function toKey(key, m, x, y, z, out, offset) {
	const wx = at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12) - key.centre[0];
	const wy = at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13) - key.centre[1];
	const wz = at(m, 2) * x + at(m, 6) * y + at(m, 10) * z + at(m, 14) - key.centre[2];
	out[offset] = ((wx * key.right[0] + wy * key.right[1] + wz * key.right[2]) / key.reach * .5 + .5) * SHADOW_SIZE;
	out[offset + 1] = ((wx * key.up[0] + wy * key.up[1] + wz * key.up[2]) / key.reach * .5 + .5) * SHADOW_SIZE;
	out[offset + 2] = wx * key.toward[0] + wy * key.toward[1] + wz * key.toward[2];
}
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/canvasHangarRenderer.ts
/** Pixels lit per frame, and the time one may take before the budget shrinks. */
const BUDGET = {
	least: 6e4,
	most: 42e4,
	start: 16e4,
	frameMs: 110
};
const ORIGIN = [
	0,
	0,
	0
];
const STILL = {
	model: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
	highlight: 0,
	flash: 0,
	out: 1
};
function rgba(color, alpha) {
	return `rgba(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)},${Math.max(0, Math.min(1, alpha))})`;
}
/** An offscreen picture the rasterizer fills. */
var Plate = class {
	ctx;
	image = null;
	constructor() {
		const ctx = document.createElement("canvas").getContext("2d");
		if (!ctx) throw new Error("The hangar twin needs a 2D canvas");
		this.ctx = ctx;
	}
	pixels(width, height) {
		if (this.image?.width !== width || this.image.height !== height) {
			this.ctx.canvas.width = width;
			this.ctx.canvas.height = height;
			this.image = this.ctx.createImageData(width, height);
		}
		return this.image.data;
	}
	finish() {
		if (this.image) this.ctx.putImageData(this.image, 0, 0);
		return this.ctx.canvas;
	}
};
var CanvasHangarRenderer = class {
	ctx;
	look;
	raster = new HeroRaster();
	plate = new Plate();
	bayPlate = new Plate();
	bayFor = "";
	set = null;
	pedestalGrid = null;
	parts = [];
	whole = null;
	budget = BUDGET.start;
	a = {
		x: 0,
		y: 0,
		depth: 0
	};
	b = {
		x: 0,
		y: 0,
		depth: 0
	};
	constructor(ctx, look) {
		this.ctx = ctx;
		this.look = look;
	}
	setLook(look) {
		this.look = look;
	}
	setStage(set) {
		if (this.set?.pedestal !== set.pedestal) this.pedestalGrid = occlusionGrid([set.pedestal]);
		this.set = set;
		this.bayFor = "";
	}
	setParts(parts, whole) {
		this.parts = parts;
		this.whole = whole;
	}
	draw(frame, dpr, spacing) {
		const { view } = frame;
		const canvas = this.ctx.canvas;
		const width = Math.max(1, Math.round(view.width * dpr));
		const height = Math.max(1, Math.round(view.height * dpr));
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		const scale = Math.min(1, Math.sqrt(this.budget / (width * height)));
		const started = performance.now();
		this.paint(frame, spacing, Math.ceil(width * scale), Math.ceil(height * scale));
		const took = performance.now() - started;
		this.budget = Math.max(BUDGET.least, Math.min(BUDGET.most, this.budget * Math.max(.7, Math.min(1.08, BUDGET.frameMs / took))));
	}
	/** Draw once at `quality` lit pixels per canvas pixel each way: the compare cards. */
	still(frame, dpr, quality) {
		const { view } = frame;
		const canvas = this.ctx.canvas;
		canvas.width = Math.round(view.width * dpr);
		canvas.height = Math.round(view.height * dpr);
		this.paint(frame, 1, canvas.width * quality, canvas.height * quality);
	}
	paint(frame, spacing, width, height) {
		const { view } = frame;
		const ctx = this.ctx;
		const [cy, sy] = [Math.cos(view.yaw), Math.sin(view.yaw)];
		const deck = {
			spacing,
			ringRadius: frame.ring.radius,
			ringStrength: frame.ring.strength
		};
		const shared = {
			key: frame.key,
			identity: this.look.identity,
			glow: frame.heat,
			deck,
			mood: frame.mood
		};
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
		ctx.imageSmoothingQuality = "high";
		const dpr = ctx.canvas.width / view.width;
		const blit = (picture) => ctx.drawImage(picture, view.shakeX * dpr, view.shakeY * dpr, ctx.canvas.width, ctx.canvas.height);
		const parts = [...this.parts];
		const poses = frame.poses.slice(0, parts.length);
		const casters = parts.length;
		if (this.set) {
			const camera = `${width}x${height}:${Array.from(view.viewProjection, (v) => v.toFixed(2)).join()}`;
			if (this.bayFor !== camera) {
				this.bayFor = camera;
				const pixels = this.bayPlate.pixels(width, height);
				this.raster.draw({
					...shared,
					parts: [{
						vertices: this.set.bay,
						seam: ORIGIN,
						alone: null
					}],
					poses: [STILL],
					casters: 0,
					whole: null,
					view,
					mood: OPEN_MOOD,
					fog: true
				}, pixels, width, height);
				for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] === 0) {
					for (const c of [
						0,
						1,
						2
					]) pixels[i + c] = HERO_LIGHT.fogColor[c] * 255;
					pixels[i + 3] = 255;
				}
			}
			blit(this.bayPlate.finish());
			const model = Float32Array.of(cy, sy, 0, 0, -sy, cy, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
			for (const vertices of frame.named ? [this.set.pedestal, this.set.names] : [this.set.pedestal]) {
				parts.push({
					vertices,
					seam: ORIGIN,
					alone: this.pedestalGrid
				});
				poses.push({
					...STILL,
					model
				});
			}
		}
		this.raster.draw({
			...shared,
			parts,
			poses,
			casters,
			whole: this.whole,
			view,
			fog: false
		}, this.plate.pixels(width, height), width, height);
		blit(this.plate.finish());
		ctx.setTransform(dpr, 0, 0, dpr, view.shakeX * dpr, view.shakeY * dpr);
		this.drawGlows(frame, width);
	}
	drawGlows(frame, rasterWidth) {
		const ctx = this.ctx;
		const { view } = frame;
		const perCss = rasterWidth / view.width;
		ctx.save();
		ctx.globalCompositeOperation = "lighter";
		ctx.lineCap = "round";
		for (let i = 0; i < frame.glowCount; i++) {
			const glow = frame.glows[i];
			if (!projectWorldPoint(view, glow.a[0], glow.a[1], glow.a[2], this.a) || !projectWorldPoint(view, glow.b[0], glow.b[1], glow.b[2], this.b)) continue;
			const { x, y, depth } = this.b;
			if (this.raster.depthAt(x * perCss, y * perCss, rasterWidth) < depth - .03) continue;
			const radius = Math.max(1, glow.radius * view.focalPx / ((this.a.depth + depth) / 2));
			if (Math.hypot(x - this.a.x, y - this.a.y) < radius * .5) {
				const reach = radius * 1.6;
				const gradient = ctx.createRadialGradient(x, y, 0, x, y, reach);
				gradient.addColorStop(0, rgba(glow.color, glow.intensity));
				gradient.addColorStop(.45, rgba(glow.color, glow.intensity * .35));
				gradient.addColorStop(1, rgba(glow.color, 0));
				ctx.fillStyle = gradient;
				ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
				continue;
			}
			ctx.beginPath();
			ctx.moveTo(this.a.x, this.a.y);
			ctx.lineTo(x, y);
			ctx.strokeStyle = rgba(glow.color, glow.intensity * .3);
			ctx.lineWidth = radius * 2.4;
			ctx.stroke();
			ctx.strokeStyle = rgba(glow.color, glow.intensity);
			ctx.lineWidth = Math.max(1, radius * .9);
			ctx.stroke();
		}
		ctx.restore();
	}
};
// ../../../../../../home/user/wt-p16-hangar/shared/shipKits.ts
const SHIP_KIT_IDS = ["scout", "hauler"];
const DEFAULT_SHIP_KIT_ID = "scout";
/**
* Hauler hull length in world units (hit radius 48): about 1.25 times the Scout's `SHIP.SIZE`,
* so the barge reads larger without dwarfing the Scout.
*/
const HAULER_SIZE = 96;
2 * GAME.FPS, 20 * GAME.FPS;
const KITS = {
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
// ../../../../../../home/user/wt-p16-hangar/src/rendering/hangar/hangarFloor.ts
/**
* What the hangar's two renderers and its thumbnails share: the hero model's
* crew color and engine heat, and the scale of the deck's measured grid.
*/
/** The pilot's own hull: crew teal paint, engines at a warm idle glow. */
const HANGAR_LOOK = {
	identity: CREW_LOOK.local.identity,
	glow: .8
};
/**
* Grid spacing in model units for a kit: one cell is 5 m on a Scout and 10 m
* on a Hauler, where one world unit is one metre and a hull's hit radius is
* the model's outline radius.
*/
function gridMetres(kitId) {
	return kitId === "hauler" ? {
		metres: 10,
		spacing: 10 / hullRadiusForKit(kitId) * HAULER_SCALE
	} : {
		metres: 5,
		spacing: 5 / hullRadiusForKit(kitId)
	};
}
// render.ts
const { createCanvas } = createRequire("/home/user/wt-p16-hangar/package.json")("canvas");
globalThis.document = { createElement: () => createCanvas(4, 4) };
const o = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=")));
const [w, h] = (o.size ?? "1440x900").split("x").map(Number);
const ss = Number(o.ss ?? 1);
const kit = o.kit ?? "scout";
const loadout = { ...STOCK_LOADOUT };
for (const k of [
	"hull",
	"engine",
	"laser",
	"scanner",
	"towRig"
]) if (o[k]) loadout[k] = o[k];
const stage = new HangarStage(() => false);
const item = o.item;
const card = o.card;
const model = item ? buildItemModel(item) : card ? buildModuleModel(kit, card, o.slot) : buildHangarModel(kit, loadout, o.tool ?? null);
const canvas = createCanvas(w * ss, h * ss);
const r = new CanvasHangarRenderer(canvas.getContext("2d"), { ...HANGAR_LOOK });
r.budget = 1e9;
r.draw = function(frame, spacing) {
	this.paint(frame, spacing, w * ss, h * ss);
};
const grid = item || card ? {
	metres: 1,
	spacing: 1 / 3
} : gridMetres(kit);
r.setStage({
	...stageTurntable(item || card ? "item" : kit, STAGE_FLOOR_Z, grid),
	bay: stageBay(STAGE_FLOOR_Z)
});
stage.setModel(model, 0);
if (o.focus) {
	const [x, y, fw, fh] = o.focus.split(",").map(Number);
	stage.focus = {
		x,
		y,
		width: fw,
		height: fh
	};
}
if (o.elev) stage.elevation = Number(o.elev) * Math.PI / 180;
stage.frame(0, w, h);
let now = 10;
if (o.mode === "open" || o.select) stage.setExploded(true, now);
if (o.select) stage.select(o.select);
if (o.ghost) {
	const [k, v] = o.ghost.split(":");
	stage.compare(buildHangarModel(kit, {
		...loadout,
		[k]: v
	}, null));
}
if (o.t) now += Number(o.t);
else for (let i = 0; i < 40; i++) {
	now += 90;
	stage.frame(now, w, h);
}
if (o.yaw) {
	stage.yaw = Number(o.yaw);
	stage.yawGoal = null;
	stage.lastTurnAt = now;
	for (let i = 0; i < 30; i++) stage.frame(now += 60, w, h);
}
const frame = stage.frame(now + 1, w, h);
r.setParts(stage.parts, model.whole);
const t = Date.now();
r.draw(frame, grid.spacing);
console.log(o.out, Date.now() - t, "ms; triangles", stage.parts.reduce((s, p) => s + p.vertices.length / 24, 0));
writeFileSync(o.out, canvas.toBuffer("image/png"));
export {};
