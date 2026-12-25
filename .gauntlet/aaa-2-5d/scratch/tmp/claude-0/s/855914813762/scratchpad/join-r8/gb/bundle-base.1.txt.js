|| this.soundedTowOutbound && !outgoingTow && (target == null || target === "")) playCue("tow-release", { at: this.ship.position });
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
globalThis.builds["base"] = {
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
