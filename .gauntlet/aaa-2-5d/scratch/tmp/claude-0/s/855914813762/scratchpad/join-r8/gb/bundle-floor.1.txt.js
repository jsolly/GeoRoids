r GROWTH = {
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

var captureCandidates = createContourQuery();
/**
* Capture only a visible nearby line, never an arbitrary implicit level in empty space. Where the
* nose does not say which way to ride it, a way that `ends` at once gives way to one that does not.
* `patchAt` is where the ship is when `position` is only where it will be: the drawn terrain is
* looked up there, so asking ahead never loads a patch.
*/
function findContourCapture(position, angle, captureRadius = CONTOUR_LOCK.captureRadius, ends = () => false, patchAt = position) {
	const viewport = canvasManager.getViewportSize();
	const scale = Math.max(canvasManager.getPlayfieldScale(), Number.EPSILON);
	const levels = getTerrainContours(patchAt, Math.hypot(viewport.width / 2, viewport.height / 2) / scale + 32 / scale);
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
			if (!isRideable(level, segment)) continue;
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
	const state = railAhead(position, angle, height, ends);
	return contourLockDistance(position, state) <= captureRadius ? state : null;
}
/** A nose within this cosine of square to the line does not say which way along it to ride. */
var SQUARE_ON = .6;
/** Steps, and world units each, a ride is flown ahead to see which way it leads. */
var LOOK_AHEAD = {
	steps: 10,
	stride: 12
};
/** The way along the contour that keeps the pilot's heading: by the line here, or by where it leads. */
function railAhead(position, angle, height, ends) {
	const gradient = sampleGradient(getTerrainField(), position.x, position.y);
	const noseX = Math.cos(angle);
	const noseY = -Math.sin(angle);
	const along = (-gradient.y * noseX + gradient.x * noseY) / (Math.hypot(gradient.x, gradient.y) || 1);
	if (Math.abs(along) > SQUARE_ON) return {
		height,
		direction: along >= 0 ? 1 : -1
	};
	const carried = (direction) => {
		let at = position;
		for (let step = 0; step < LOOK_AHEAD.steps; step++) {
			const flown = contourRailVelocity(at, {
				height,
				direction
			}, LOOK_AHEAD.stride);
			if (!flown) break;
			at = {
				x: at.x + flown.x,
				y: at.y + flown.y
			};
		}
		return (at.x - position.x) * noseX + (at.y - position.y) * noseY;
	};
	const onward = carried(1) >= carried(-1) ? 1 : -1;
	const ahead = {
		height,
		direction: onward
	};
	const back = {
		height,
		direction: onward === 1 ? -1 : 1
	};
	return ends(ahead) && !ends(back) ? back : ahead;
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
			if (!isRideable(level, segment)) continue;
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
/**
* The nose of a riding hull points to where the ride will have carried it `ahead` frames on, turning
* the short way by `turn` of what is left each frame. A fresh catch aims at one point `join` frames
* down the line until it is that near, so a hull drawn in round a bend turns once, straight to the
* way it is about to go, and not first along the line it happens to touch.
*/
var RIDE_HEADING = {
	ahead: 7,
	join: 30,
	turn: .24
};
var wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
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
		if (wasLocked && state === null) this.contourLockBroke = !this.lettingGo;
		if (this.isLocalPlayer && wasLocked !== (state !== null)) playCue(state ? "contour-lock" : this.contourLockBroke ? "contour-break" : "contour-release");
	}
	/**
	* Whether the last Contour Lock was lost (the rail ran out, or a blow or the server took the
	* hull off it) rather than let go by the pilot.
	*/
	contourLockBroke = false;
	lettingGo = false;
	/** When Contour Lock last had nothing to catch (`performance.now()`): the scene shows it. */
	lockRefusedAt = Number.NEGATIVE_INFINITY;
	/** Local input revision prevents lagging snapshots from undoing a new toggle. */
	contourLockInputVersion = 0;
	/** A Contour Lock press holding for the line ahead: frames left, and what to do once it catches. */
	heldPress = null;
	/** Frames flown since the line held now was caught. */
	contourRideFrames = 0;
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
	/** Leave the rail: by the pilot's choice, or `lost` when it ran out or something threw the hull off. */
	releaseContourLock(lost = false) {
		if (this.contourLock === null) return;
		this.lettingGo = !lost;
		this.contourLock = null;
		this.lettingGo = false;
		this.contourLockInputVersion++;
	}
	/**
	* What keeps this ship off a contour: it is destroyed, something else moves or holds it (a pipe
	* ride, a rescue, an unloading stop, a knock), no contour is in reach or about to be, or a rock
	* would end the ride as it starts. Null when a press would catch one and hold it. Play holding the
	* ship still is no reason: a parked pilot's Contour Lock lets the ship go first
	* (`togglePlayerContourLock`).
	*/
	contourLockObstacle() {
		if (this.exploding || this.health <= 0) return "destroyed";
		if (this.furnaceTransit || this.serverOwnsMotion || this.rescue || this.cargoHover || this.knockbackVelocityLimit > SHIP.MAX_VELOCITY) return "not-free";
		const capture = this.contourInReach();
		if (capture === null) return this.contourAhead() === null ? "out-of-reach" : null;
		return this.rockEndsRide(capture) ? "rock" : null;
	}
	/** The line a press of Contour Lock would catch now, or while it holds; null when none. */
	contourToCatch() {
		return this.contourInReach() ?? this.contourAhead();
	}
	/** The line this ship will be in reach of by the end of a held press, flying on as it does now. */
	contourAhead() {
		const flown = CONTOUR_LOCK.pressHoldFrames;
		const { x, y } = this.velocity;
		if (Math.hypot(x, y) * flown < 1) return null;
		return findContourCapture({
			x: this.position.x + x * flown,
			y: this.position.y + y * flown
		}, this.angle, navigationCaptureRadius(this.navigationAssistFrames - flown), void 0, this.position);
	}
	/** The line Contour Lock would catch, and the way it would ride it. */
	contourInReach() {
		return findContourCapture(this.position, this.angle, navigationCaptureRadius(this.navigationAssistFrames), (rail) => this.rockEndsRide(rail));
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
	/** Contour Lock was pressed and could not hold: said at the ship, in sight and sound. */
	refuseContourLock() {
		this.lockRefusedAt = performance.now();
		playCue("contour-blocked");
	}
	/**
	* Contour Lock was pressed with its line still ahead: hold the press until the ship gets there,
	* then lock on and report `caught`, or refuse it if the line never comes in reach.
	*/
	holdContourPress(caught) {
		this.heldPress = {
			frames: CONTOUR_LOCK.pressHoldFrames,
			caught
		};
	}
	stepHeldPress() {
		const press = this.heldPress;
		if (press === null) return;
		if (this.exploding || this.health <= 0 || this.contourLocked) this.heldPress = null;
		else if (this.toggleContourLock()) {
			this.heldPress = null;
			press.caught();
		} else {
			const obstacle = this.contourLockObstacle();
			press.frames -= 1;
			if (press.frames <= 0 || obstacle !== null && obstacle !== "out-of-reach") {
				this.heldPress = null;
				this.refuseContourLock();
			}
		}
	}
	toggleContourLock() {
		if (this.contourLocked) {
			this.releaseContourLock();
			return false;
		}
		if (this.movementLocked || this.contourLockObstacle() !== null) return false;
		const capture = this.contourInReach();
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
		if (!contourLockVelocity(this.position, capture, SHIP.MAX_VELOCITY)) return false;
		this.contourLock = capture;
		this.contourLockInputVersion++;
		this.contourRideFrames = 0;
		this.turnAlongRail(capture);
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
		this.stepHeldPress();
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
		if (this.knockbackVelocityLimit > speed) this.releaseContourLock(true);
		if (this.contourLock) {
			const target = this.railVelocity(this.contourLock, pullX, pullY);
			if (target) {
				this.velocity = target;
				this.position = addPositionAndVelocity(this.position, this.velocity);
				this.turnAlongRail(this.contourLock);
				return;
			}
			this.releaseContourLock(true);
		}
		const velocityLimit = Math.max(terrainSpeedLimit(this.position, speed), this.knockbackVelocityLimit);
		if (this.thrusting && this.knockbackVelocityLimit <= speed) advanceCruiseVelocity(this, speed);
		else this.velocity = applyThrustOrFriction(this.velocity, this.angle, this.thrusting ? loadoutThrust(this) / GAME.FPS : 0, this.frictionCoefficient, this.thrusting ? Math.min(velocityLimit, this.fastestUnderThrust(speed)) : velocityLimit);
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
	* The fastest a thrown hull's engines leave it: the top speed they reach on
	* this heading, or the speed the blow left it with while that is faster. A
	* hull leaning on a rock takes a blow from it every step, and engines that
	* pushed on past their own top speed after each would drive the rock with
	* them, ever faster.
	*/
	fastestUnderThrust(cruise) {
		const target = terrainCruiseVelocity(this.position, this.angle, cruise);
		return Math.max(Math.hypot(target.x, target.y), Math.hypot(this.velocity.x, this.velocity.y));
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
	/** Turns the nose one frame closer to the way the ride goes next (`RIDE_HEADING`). */
	turnAlongRail(rail) {
		const pose = {
			position: this.position,
			velocity: this.velocity
		};
		const frames = Math.max(RIDE_HEADING.ahead, RIDE_HEADING.join - this.contourRideFrames++);
		for (let frame = 0; frame < frames; frame++) {
			const step = this.railStep(rail, pose);
			if (!step) break;
			pose.velocity = step;
			pose.position = addPositionAndVelocity(pose.position, step);
		}
		const dx = pose.position.x - this.position.x;
		const dy = pose.position.y - this.position.y;
		if (Math.hypot(dx, dy) > 1) {
			const left = wrapAngle(Math.atan2(-dy, dx) - this.angle);
			this.angle = wrapAngle(this.angle + left * RIDE_HEADING.turn);
		}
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
				playShipRespawned(!isLocal && data.position ? data.position : this.ship.position, isLocal);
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
var hulls = null;
globalThis.builds ??= {};
globalThis.builds["floor"] = {
	hulls,
	we: worldExploration_exports,
	ExplorationMap,
	rail: contourLock_exports,
	TERRAIN,
	SHIP,
	RockShards,
	ParticleRing,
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
