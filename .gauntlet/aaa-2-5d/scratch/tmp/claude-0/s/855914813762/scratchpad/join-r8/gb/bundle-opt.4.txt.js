t;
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
function indexFor(levels, ordinal) {
	let indices = cache$1.get(levels);
	if (!indices) {
		indices = [];
		cache$1.set(levels, indices);
	}
	const level = levels[ordinal];
	if (level) indices[ordinal] ??= buildIndex(level.segments);
	return indices[ordinal];
}
/** Build one level's viewport candidate grid off the crossing frame. */
function warmContourSpatialIndex(levels, ordinal) {
	indexFor(levels, ordinal);
}
function cellOf(coordinate) {
	return Math.floor(coordinate / CELL_SIZE);
}
function buildIndex(segments) {
	const boxes = new Int32Array(segments.length * 4);
	let left = 1e400;
	let right = -1e400;
	let top = 1e400;
	let bottom = -1e400;
	for (let ordinal = 0; ordinal < segments.length; ordinal++) {
		const ax = segments.coordinate(ordinal, 0);
		const ay = segments.coordinate(ordinal, 1);
		const bx = segments.coordinate(ordinal, 2);
		const by = segments.coordinate(ordinal, 3);
		const minX = cellOf(Math.min(ax, bx));
		const maxX = cellOf(Math.max(ax, bx));
		const minY = cellOf(Math.min(ay, by));
		const maxY = cellOf(Math.max(ay, by));
		boxes[ordinal * 4] = minX;
		boxes[ordinal * 4 + 1] = maxX;
		boxes[ordinal * 4 + 2] = minY;
		boxes[ordinal * 4 + 3] = maxY;
		left = Math.min(left, minX);
		right = Math.max(right, maxX);
		top = Math.min(top, minY);
		bottom = Math.max(bottom, maxY);
	}
	const columns = segments.length > 0 ? right - left + 1 : 0;
	const rows = segments.length > 0 ? bottom - top + 1 : 0;
	const starts = new Int32Array(columns * rows + 1);
	const eachCell = (visit) => {
		for (let ordinal = 0; ordinal < segments.length; ordinal++) {
			const minX = boxes[ordinal * 4];
			const maxX = boxes[ordinal * 4 + 1];
			const minY = boxes[ordinal * 4 + 2];
			const maxY = boxes[ordinal * 4 + 3];
			for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) visit((y - top) * columns + x - left, ordinal);
		}
	};
	eachCell((cell) => {
		starts[cell + 1] = starts[cell + 1] + 1;
	});
	for (let cell = 0; cell < columns * rows; cell++) starts[cell + 1] = starts[cell + 1] + starts[cell];
	const ordinals = new Int32Array(starts[columns * rows]);
	const filled = starts.slice();
	eachCell((cell, ordinal) => {
		const at = filled[cell];
		ordinals[at] = ordinal;
		filled[cell] = at + 1;
	});
	return {
		starts,
		ordinals,
		columns,
		minX: left,
		maxX: right,
		minY: top,
		maxY: bottom
	};
}
/** Marks the segments one query has found, by the query's number; grows to the largest level. */
var foundBy = /* @__PURE__ */ new Int32Array(1024);
var queryNumber = 0;
/** The segments in the cells from (`minX`, `minY`) to (`maxX`, `maxY`), each once, in source order. */
function segmentsIn(segments, index, minX, maxX, minY, maxY) {
	if (minX > maxX) return [];
	if (foundBy.length < segments.length) foundBy = new Int32Array(segments.length * 2);
	queryNumber += 1;
	let first = segments.length;
	let last = -1;
	for (let y = minY; y <= maxY; y++) {
		const row = (y - index.minY) * index.columns - index.minX;
		const from = index.starts[row + minX];
		const to = index.starts[row + maxX + 1];
		for (let at = from; at < to; at++) {
			const ordinal = index.ordinals[at];
			foundBy[ordinal] = queryNumber;
			first = Math.min(first, ordinal);
			last = Math.max(last, ordinal);
		}
	}
	const found = [];
	for (let ordinal = first; ordinal <= last; ordinal++) if (foundBy[ordinal] === queryNumber) found.push(segments.at(ordinal));
	return found;
}
/**
* The point of any level's lines nearest (`x`, `y`), or null when there are none. `penalty` is
* added to the square of a point's distance, so a caller can prefer some points to others.
* Searches outward cell by cell and stops where nothing farther can be nearer.
*/
function nearestContourPoint(levels, x, y, penalty) {
	const column = cellOf(x);
	const row = cellOf(y);
	let rings = -1;
	for (let ordinal = 0; ordinal < levels.length; ordinal++) {
		const index = indexFor(levels, ordinal);
		if (index && index.columns > 0) {
			const across = Math.max(column - index.minX, index.maxX - column);
			rings = Math.max(rings, across, row - index.minY, index.maxY - row);
		}
	}
	let nearest = 1e400;
	const found = {
		x: 0,
		y: 0
	};
	for (let ring = 0; ring <= rings; ring++) {
		for (let ordinal = 0; ordinal < levels.length; ordinal++) {
			const { segments } = levels[ordinal];
			const { starts, ordinals, columns, minX, maxX, minY, maxY } = indexFor(levels, ordinal);
			for (let cy = Math.max(minY, row - ring); cy <= Math.min(maxY, row + ring); cy++) {
				const whole = Math.abs(cy - row) === ring;
				for (let cx = column - ring; cx <= column + ring; cx += whole ? 1 : ring * 2) {
					if (cx < minX || cx > maxX) continue;
					const cell = (cy - minY) * columns + cx - minX;
					const to = starts[cell + 1];
					for (let at = starts[cell]; at < to; at++) {
						const segment = ordinals[at];
						const ax = segments.coordinate(segment, 0);
						const ay = segments.coordinate(segment, 1);
						const dx = segments.coordinate(segment, 2) - ax;
						const dy = segments.coordinate(segment, 3) - ay;
						const square = dx * dx + dy * dy;
						const along = square > 0 ? ((x - ax) * dx + (y - ay) * dy) / square : 0;
						const share = Math.max(0, Math.min(1, along));
						const px = ax + dx * share;
						const py = ay + dy * share;
						const distance = (px - x) ** 2 + (py - y) ** 2;
						if (distance < nearest) {
							const score = distance + penalty(px, py);
							if (score < nearest) {
								nearest = score;
								found.x = px;
								found.y = py;
							}
						}
					}
				}
			}
		}
		const searched = Math.min(x - (column - ring) * CELL_SIZE, (column + ring + 1) * CELL_SIZE - x, y - (row - ring) * CELL_SIZE, (row + ring + 1) * CELL_SIZE - y);
		if (nearest <= searched * searched) break;
	}
	return nearest < 1e400 ? found : null;
}
/** Each consumer retains one rectangle per level without competing with other queries. */
function createContourQuery() {
	const queries = /* @__PURE__ */ new WeakMap();
	return (levels, levelOrdinal, view) => contourCandidates(queries, levels, levelOrdinal, view);
}
/** Conservative viewport candidates in source order; Canvas clips the cached path. */
function contourCandidates(queries, levels, levelOrdinal, view) {
	const level = levels[levelOrdinal];
	const index = indexFor(levels, levelOrdinal);
	if (!level || !index) return [];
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
	const candidates = segmentsIn(level.segments, index, minX, maxX, minY, maxY);
	results[levelOrdinal] = {
		minX,
		maxX,
		minY,
		maxY,
		candidates
	};
	return candidates;
}

/** ax, ay, bx, by, rail, along. */
var ROW = 6;
/**
* A level's segments as rows of one packed array: a patch holds about 50,000, too many to be
* objects. Readers walk them like an array of `ContourSegment`; each one read is a new object, so
* a reader that keeps some keeps those alone.
*/
var ContourSegments = class ContourSegments {
	count = 0;
	rows = /* @__PURE__ */ new Float64Array(192);
	get length() {
		return this.count;
	}
	add(ax, ay, bx, by, rail = -1, along = 0) {
		const at = this.count * ROW;
		if (at === this.rows.length) this.grow();
		const { rows } = this;
		rows[at] = ax;
		rows[at + 1] = ay;
		rows[at + 2] = bx;
		rows[at + 3] = by;
		rows[at + 4] = rail;
		rows[at + 5] = along;
		this.count += 1;
	}
	grow() {
		const larger = new Float64Array(this.rows.length * 2);
		larger.set(this.rows);
		this.rows = larger;
	}
	/** The same segments, holding no more room than they need. */
	copy() {
		const copy = new ContourSegments();
		copy.rows = this.rows.slice(0, this.count * ROW);
		copy.count = this.count;
		return copy;
	}
	/** Drop every segment from `length` on. */
	truncate(length) {
		this.count = length;
	}
	/** The coordinate at `end` (0: ax, 1: ay, 2: bx, 3: by) of segment `ordinal`. */
	coordinate(ordinal, end) {
		return this.rows[ordinal * ROW + end];
	}
	at(ordinal) {
		const { rows } = this;
		const at = ordinal * ROW;
		return {
			ax: rows[at],
			ay: rows[at + 1],
			bx: rows[at + 2],
			by: rows[at + 3],
			rail: rows[at + 4],
			along: rows[at + 5]
		};
	}
	*[Symbol.iterator]() {
		for (let ordinal = 0; ordinal < this.count; ordinal++) yield this.at(ordinal);
	}
};

/**
* Marching squares on a regular grid of the original terrain shape. Same seed → same lines
* on every client and the server.
*/
function extractIsoContours(field, gridSize = TERRAIN.GRID_SIZE, interval = TERRAIN.CONTOUR_INTERVAL, bounds = field) {
	return marchHeightGrid(field, createHeightGrid(field, gridSize, bounds), gridSize, interval, bounds);
}
/** A cell's sides, as the segments below name them. */
var BOTTOM = 0;
var RIGHT = 1;
var TOP = 2;
var LEFT = 3;
/** The sides each segment of a cell runs between, by which corners stand on or above the level. */
var CELL_SEGMENTS = [
	[],
	[LEFT, BOTTOM],
	[BOTTOM, RIGHT],
	[LEFT, RIGHT],
	[RIGHT, TOP],
	[
		LEFT,
		TOP,
		BOTTOM,
		RIGHT
	],
	[BOTTOM, TOP],
	[LEFT, TOP],
	[LEFT, TOP],
	[BOTTOM, TOP],
	[
		LEFT,
		BOTTOM,
		TOP,
		RIGHT
	],
	[RIGHT, TOP],
	[LEFT, RIGHT],
	[BOTTOM, RIGHT],
	[LEFT, BOTTOM],
	[]
];
/** The number of the highest level at or under each of `heights`. */
function topLevels(heights, interval, phase) {
	const levels = new Int32Array(heights.length);
	for (let k = 0; k < heights.length; k++) {
		const height = heights[k];
		let level = Math.floor(height / interval - phase);
		if ((level + 1 + phase) * interval <= height) level += 1;
		else if ((level + phase) * interval > height) level -= 1;
		levels[k] = level;
	}
	return levels;
}
/** Where the level crosses each side of the cell being marched. */
var sideX = /* @__PURE__ */ new Float64Array(4);
var sideY = /* @__PURE__ */ new Float64Array(4);
/**
* Marching squares over a height grid already sampled for `bounds` at `gridSize` cells.
* Levels sit at `(index + phase) × interval`: phase 0 gives the lockable contours and
* 0.5 the hairlines drawn halfway between them. Only cells a level crosses are marched, and
* only for the levels that do, so the cost follows the grid and the lines, not grid × levels.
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
		segments: new ContourSegments(),
		rails: []
	});
	if (levels.length === 0) return levels;
	const topLevel = topLevels(heights, interval, phase);
	for (let j = 0; j < n; j++) {
		const y0 = originY + j * cell;
		const y1 = y0 + cell;
		for (let i = 0; i < n; i++) {
			const corner = j * dim + i;
			const l00 = topLevel[corner];
			const l10 = topLevel[corner + 1];
			const l11 = topLevel[corner + dim + 1];
			const l01 = topLevel[corner + dim];
			if (l00 === l10 && l00 === l11 && l00 === l01) continue;
			const h00 = heights[corner];
			const h10 = heights[corner + 1];
			const h11 = heights[corner + dim + 1];
			const h01 = heights[corner + dim];
			const x0 = originX + i * cell;
			const x1 = x0 + cell;
			const to = Math.max(l00, l10, l11, l01);
			for (let li = Math.min(l00, l10, l11, l01) + 1; li <= to; li++) {
				const { height, segments } = levels[li - first];
				const code = (l00 >= li ? 1 : 0) | (l10 >= li ? 2 : 0) | (l11 >= li ? 4 : 0) | (l01 >= li ? 8 : 0);
				const parted = code ^ (code >> 1 | (code & 1) << 3);
				if (parted & 1) {
					sideX[BOTTOM] = x0 + (x1 - x0) * ((height - h00) / (h10 - h00));
					sideY[BOTTOM] = y0;
				}
				if (parted & 2) {
					sideX[RIGHT] = x1;
					sideY[RIGHT] = y0 + (y1 - y0) * ((height - h10) / (h11 - h10));
				}
				if (parted & 4) {
					sideX[TOP] = x0 + (x1 - x0) * ((height - h01) / (h11 - h01));
					sideY[TOP] = y1;
				}
				if (parted & 8) {
					sideX[LEFT] = x0;
					sideY[LEFT] = y0 + (y1 - y0) * ((height - h00) / (h01 - h00));
				}
				const sides = CELL_SEGMENTS[code];
				for (let k = 0; k < sides.length; k += 2) {
					const a = sides[k];
					const b = sides[k + 1];
					const ax = sideX[a];
					const ay = sideY[a];
					const bx = sideX[b];
					const by = sideY[b];
					const mx = (ax + bx) * .5 - field.cx;
					const my = (ay + by) * .5 - field.cy;
					if (mx * mx + my * my <= field.radius * field.radius) segments.add(ax, ay, bx, by);
				}
			}
		}
	}
	return levels;
}
/** Neighbouring cells compute a shared edge point to within float noise: points match by 1/64 unit. */
function quantized(value) {
	return Math.round(value * 64);
}
/**
* Chain one level's unordered marching-squares segments into polylines. Segment ends
* (`2 × segment + 0` for a, `+ 1` for b) sharing a point are linked in a list per point, found
* through a hash table of the points.
*/
function chainSegments(segments) {
	const count = segments.length;
	const tableSize = 2 ** Math.ceil(Math.log2(count * 2 + 1));
	const pointX = new Int32Array(tableSize);
	const pointY = new Int32Array(tableSize);
	const firstAt = new Int32Array(tableSize).fill(-1);
	const pointOf = new Int32Array(count * 2);
	const nextEnd = new Int32Array(count * 2);
	for (let end = 0; end < count * 2; end++) {
		const x = quantized(segments.coordinate(end >> 1, (end & 1) * 2));
		const y = quantized(segments.coordinate(end >> 1, (end & 1) * 2 + 1));
		let point = Math.imul(Math.imul(x, 0x9e3779b1) ^ y, 0x85ebca6b) >>> 0;
		point = (point ^ point >>> 15) & tableSize - 1;
		while (firstAt[point] !== -1 && (pointX[point] !== x || pointY[point] !== y)) point = point + 1 & tableSize - 1;
		pointX[point] = x;
		pointY[point] = y;
		pointOf[end] = point;
		nextEnd[end] = firstAt[point];
		firstAt[point] = end;
	}
	const used = new Uint8Array(count);
	const points = new Float64Array(count * 4);
	let length = 0;
	const addEnd = (end) => {
		points[length * 2] = segments.coordinate(end >> 1, (end & 1) * 2);
		points[length * 2 + 1] = segments.coordinate(end >> 1, (end & 1) * 2 + 1);
		length += 1;
	};
	const walk = (end) => {
		let at = end;
		for (;;) {
			let other = firstAt[pointOf[at]];
			while (other >= 0 && used[other >> 1]) other = nextEnd[other];
			if (other < 0) return;
			used[other >> 1] = 1;
			at = other ^ 1;
			addEnd(at);
		}
	};
	const starts = [0];
	for (let index = 0; index < count; index++) {
		if (used[index]) continue;
		used[index] = 1;
		const start = length;
		walk(index * 2);
		for (let a = start, b = length - 1; a < b; a++, b--) for (let k = 0; k < 2; k++) {
			const near = points[a * 2 + k];
			points[a * 2 + k] = points[b * 2 + k];
			points[b * 2 + k] = near;
		}
		addEnd(index * 2);
		addEnd(index * 2 + 1);
		walk(index * 2 + 1);
		starts.push(length);
	}
	return {
		points,
		starts
	};
}
/**
* How a marched line becomes a drawn curve. Knots sit on the true level at least
* `knotSpacing` world units apart; the curve between two of them leaves and enters along the
* surface's own tangents, cut so that no joint turns more than `jointTurn` radians and no
* piece leaves the curve by more than `bulge` world units (a quarter pixel on a 3x phone).
*/
var TRACE = {
	knotSpacing: 20,
	jointTurn: .09,
	bulge: .08,
	/**
	* A span turning more than `splitTurn`, or whose middle strays more than `stray` world units
	* from the level, is split there, at most `splits` times over. The middle may move `reach`
	* of the span's chord to arrive; farther is another branch of the level.
	*/
	splitTurn: .35,
	stray: .3,
	reach: .5,
	splits: 4,
	/** A shorter span that turns more than `pinchTurn` is a level pinching at a saddle. */
	shortestSpan: 3,
	pinchTurn: 1.6,
	/** The most Newton steps onto the level, and the height error at which a point has arrived. */
	settleSteps: 6,
	settled: 1e-6,
	/** Below this slope the surface has no usable tangent and the line's own chord stands in. */
	flatSlope: 1e-5,
	/**
	* A closed loop shorter than this rings a knoll narrower than a hull: a speck, left out.
	*/
	shortestLoop: 40
};
/** A closed loop shorter than this, about two seconds round, would only spin a locked ship. */
var SHORTEST_RIDE = 480;
/** Whether Contour Lock may catch `segment` of `level`: a knoll's small ring is drawn, never ridden. */
function isRideable(level, segment) {
	const rail = level.rails[segment.rail];
	return rail === void 0 || !rail.closed || rail.length >= SHORTEST_RIDE;
}
/**
* `Math.hypot` of two numbers. That is a call that returns its answer as an object: over the
* lengths of one patch, a fifth of the whole cost.
*/
function lengthOf(dx, dy) {
	const across = Math.abs(dx);
	const down = Math.abs(dy);
	const longer = Math.max(across, down);
	const share = Math.min(across, down) / (longer || 1);
	return longer * Math.sqrt(1 + share * share);
}
function angleBetween(ax, ay, bx, by) {
	return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}
/** One knot's row: x, y, then the unit tangent along the line, then the slope of the ground there. */
var KNOT = 6;
/**
* Turns marched cell segments into the smooth lines they sample: chain them, settle the points
* onto the true level and curve between them along the surface's own tangents. The result
* follows the very line a locked ship flies and the very edge the relief shades, with no corner
* to see at any zoom. It works in numbers side by side: an object for every point of a patch
* would be megabytes to collect.
*/
var RailTracer = class {
	/** The knots of the line being traced; past them, the middle knot of a split at each depth. */
	knots = /* @__PURE__ */ new Float64Array(768);
	knotCount = 0;
	point = {
		x: 0,
		y: 0,
		height: 0,
		slopeX: 0,
		slopeY: 0
	};
	along = 0;
	traced = new ContourSegments();
	ground;
	height = 0;
	constructor(ground) {
		this.ground = ground;
	}
	/** Trace `level` in place. Yields after each line. */
	*trace(level) {
		const { traced } = this;
		this.height = level.height;
		traced.truncate(0);
		const rails = [];
		const { points, starts } = chainSegments(level.segments);
		for (let line = 0; line + 1 < starts.length; line++) {
			const from = starts[line];
			const to = starts[line + 1];
			const meets = (axis) => quantized(points[from * 2 + axis]) === quantized(points[(to - 1) * 2 + axis]);
			const closed = to - from > 3 && meets(0) && meets(1);
			this.placeKnots(points, from, closed ? to - 1 : to, closed);
			const start = traced.length;
			const rail = rails.length;
			this.along = 0;
			for (let k = 1; k < this.knotCount; k++) this.curveSpan(k - 1, k, rail, 0);
			if (closed && this.knotCount > 2) this.curveSpan(this.knotCount - 1, 0, rail, 0);
			if (closed && this.along < TRACE.shortestLoop) traced.truncate(start);
			else if (traced.length > start) rails.push({
				length: this.along,
				closed
			});
			yield;
		}
		level.segments = traced.copy();
		level.rails = rails;
	}
	/** Write `point` into row `knot`. */
	keep(knot) {
		const { knots, point } = this;
		const at = knot * KNOT;
		knots[at] = point.x;
		knots[at + 1] = point.y;
		knots[at + 4] = point.slopeX;
		knots[at + 5] = point.slopeY;
	}
	/** How far `point` lies from row `knot`. */
	distanceTo(knot) {
		const at = knot * KNOT;
		return lengthOf(this.point.x - this.knots[at], this.point.y - this.knots[at + 1]);
	}
	/**
	* The knots of the line through `points` `from` to `to`, on the level and evenly enough spaced
	* to curve between.
	*/
	placeKnots(points, from, to, closed) {
		const room = (to - from + TRACE.splits) * KNOT;
		if (this.knots.length < room) this.knots = new Float64Array(room * 2);
		let count = 0;
		for (let k = from; k < to; k++) {
			this.crossEdge(points[k * 2], points[k * 2 + 1]);
			if (count > 0 && this.distanceTo(count - 1) < TRACE.knotSpacing) {
				if (closed || k < to - 1 || count < 2) continue;
				count -= 1;
			}
			this.keep(count);
			count += 1;
		}
		const { knots } = this;
		const gap = (a, b, axis) => knots[b * KNOT + axis] - knots[a * KNOT + axis];
		if (closed && count > 3 && lengthOf(gap(0, count - 1, 0), gap(0, count - 1, 1)) < TRACE.knotSpacing) count -= 1;
		this.knotCount = count;
		for (let k = 0; k < count; k++) {
			const before = closed ? (k + count - 1) % count : Math.max(0, k - 1);
			const after = closed ? (k + 1) % count : Math.min(count - 1, k + 1);
			const cx = gap(before, after, 0);
			const cy = gap(before, after, 1);
			const chord = lengthOf(cx, cy) || 1;
			this.aim(k, cx / chord, cy / chord);
		}
	}
	/**
	* Slide the marched point (`x`, `y`) along its lattice edge to where the surface truly
	* crosses the level, into `point`. The edge brackets the crossing, so the point can neither
	* leave its edge nor swap places with a neighbour.
	*/
	crossEdge(x, y) {
		const { ground, point, height } = this;
		const { originX, originY, cell, gridSize, heights } = ground;
		const u = (x - originX) / cell;
		const v = (y - originY) / cell;
		const alongX = Math.abs(v - Math.round(v)) < Math.abs(u - Math.round(u));
		const base = Math.floor(alongX ? u : v);
		const line = Math.round(alongX ? v : u);
		const fixed = (alongX ? originY : originX) + line * cell;
		const from = (alongX ? originX : originY) + base * cell;
		const startsLow = heights[alongX ? line * (gridSize + 1) + base : base * (gridSize + 1) + line] < height;
		let low = 0;
		let high = 1;
		let t = (alongX ? u : v) - base;
		for (let step = 0;; step++) {
			const slid = from + t * cell;
			point.x = alongX ? slid : fixed;
			point.y = alongX ? fixed : slid;
			sampleBlock(ground.field, ground.controls, point);
			const error = point.height - height;
			if (step === TRACE.settleSteps || Math.abs(error) < TRACE.settled) return;
			if (error < 0 === startsLow) low = t;
			else high = t;
			const slope = (alongX ? point.slopeX : point.slopeY) * cell;
			const next = Math.abs(slope) > 1e-9 ? t - error / slope : (low + high) / 2;
			t = next > low && next < high ? next : (low + high) / 2;
		}
	}
	/**
	* Walk `point` down the slope onto the level; false when that would carry it farther than
	* `reach`, as it does across a saddle.
	*/
	settle(reach) {
		const { ground, point, height } = this;
		const { x, y } = point;
		for (let step = 0;; step++) {
			sampleBlock(ground.field, ground.controls, point);
			if (step === TRACE.settleSteps) break;
			const { slopeX, slopeY } = point;
			const steep = slopeX * slopeX + slopeY * slopeY;
			if (steep < TRACE.flatSlope * TRACE.flatSlope) return false;
			if (Math.abs(height - point.height) < TRACE.settled) break;
			const share = (height - point.height) / steep;
			point.x += slopeX * share;
			point.y += slopeY * share;
		}
		return lengthOf(point.x - x, point.y - y) <= reach;
	}
	/** Aim row `knot` along the level through it, the way (`dx`, `dy`) runs. */
	aim(knot, dx, dy) {
		const { knots } = this;
		const at = knot * KNOT;
		const slopeX = knots[at + 4];
		const slopeY = knots[at + 5];
		const steep = lengthOf(slopeX, slopeY);
		const way = Math.sign(slopeX * dy - slopeY * dx) || 1;
		knots[at + 2] = steep < TRACE.flatSlope ? dx : -slopeY * way / steep;
		knots[at + 3] = steep < TRACE.flatSlope ? dy : slopeX * way / steep;
	}
	/**
	* Add the curve from row `a` to row `b`. A bend tighter than the knots around it can describe
	* gets a knot of its own first.
	*/
	curveSpan(a, b, rail, depth) {
		const { knots, point, traced } = this;
		const ax = knots[a * KNOT];
		const ay = knots[a * KNOT + 1];
		const atx = knots[a * KNOT + 2];
		const aty = knots[a * KNOT + 3];
		const bx = knots[b * KNOT];
		const by = knots[b * KNOT + 1];
		const btx = knots[b * KNOT + 2];
		const bty = knots[b * KNOT + 3];
		const dx = bx - ax;
		const dy = by - ay;
		const chord = lengthOf(dx, dy);
		if (chord < 1e-6) return;
		const turn = angleBetween(atx, aty, dx, dy) + angleBetween(dx, dy, btx, bty);
		const pull = 2 * chord / (1 + Math.cos(Math.min(turn, Math.PI) / 2));
		const stub = chord < TRACE.shortestSpan && turn > TRACE.pinchTurn;
		const cuts = stub ? 1 : Math.max(1, Math.ceil(turn / TRACE.jointTurn), Math.ceil(Math.sqrt(chord * turn / 8 / TRACE.bulge)));
		let px = ax;
		let py = ay;
		for (let cut = depth < TRACE.splits && !stub ? 0 : 1; cut <= cuts; cut++) {
			let x = bx;
			let y = by;
			if (cut < cuts) {
				const t = cut === 0 ? .5 : cut / cuts;
				const t2 = t * t;
				const t3 = t2 * t;
				const h0 = 2 * t3 - 3 * t2 + 1;
				const h1 = (t3 - 2 * t2 + t) * pull;
				const h2 = 3 * t2 - 2 * t3;
				const h3 = (t3 - t2) * pull;
				x = h0 * ax + h1 * atx + h2 * bx + h3 * btx;
				y = h0 * ay + h1 * aty + h2 * by + h3 * bty;
			}
			if (cut === 0) {
				point.x = x;
				point.y = y;
				if (this.settle(chord * TRACE.reach) && (turn > TRACE.splitTurn || lengthOf(point.x - x, point.y - y) > TRACE.stray)) {
					const middle = this.knotCount + depth;
					this.keep(middle);
					this.aim(middle, dx / chord, dy / chord);
					this.curveSpan(a, middle, rail, depth + 1);
					this.curveSpan(middle, b, rail, depth + 1);
					return;
				}
				continue;
			}
			traced.add(px, py, x, y, rail, this.along);
			this.along += lengthOf(x - px, y - py);
			px = x;
			py = y;
		}
	}
};
/** Turn the marched `levels` into rails, in place. Yields after each line of a level. */
function* traceContourRails(ground, levels) {
	const tracer = new RailTracer(ground);
	for (const level of levels) yield* tracer.trace(level);
}

var cache = null;
var contourPatches = /* @__PURE__ */ new Map();
var contourPatchAccess = 0;
var prefetchTimer;
var prefetchSuspended = false;
/** The neighbour a prefetch is part-way through building. */
var pendingPatch = null;
var CONTOUR_REGION_STEP = 1024;
var CONTOUR_REGION_RADIUS = 1536;
/** Cells per side of a 4096-unit patch: three to each cell of the terrain surface. */
var CONTOUR_REGION_GRID_SIZE = 192;
var EAGER_CONTOUR_RADIUS = 8e3;
var MAX_CONTOUR_PATCHES = 9;
/** A prefetch builds a patch in slices this long, one a frame, so no frame waits for all of it. */
var PREFETCH_SLICE_MS = 3;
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
	pendingPatch = null;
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
/**
* March one region's levels and hairlines from one height grid, trace them into rails and keep
* the heights. Yields every fraction of a millisecond or so, so a prefetch can spread the work.
*/
function* patchSteps(field, region) {
	const controls = controlBlock(field, region);
	yield;
	const { gridSize } = region;
	const grid = createHeightGrid(field, gridSize, region);
	yield;
	const interval = TERRAIN.CONTOUR_INTERVAL;
	const levels = marchHeightGrid(field, grid, gridSize, interval, region);
	yield;
	const hairlines = marchHeightGrid(field, grid, gridSize, interval, region, .5);
	yield;
	const ground = {
		field,
		controls,
		originX: region.cx - region.radius,
		originY: region.cy - region.radius,
		cell: 2 * region.radius / gridSize,
		gridSize,
		heights: grid.heights
	};
	for (const set of [levels, hairlines]) {
		yield* traceContourRails(ground, set);
		for (const ordinal of set.keys()) {
			warmContourSpatialIndex(set, ordinal);
			yield;
		}
	}
	const cell = TERRAIN.SURFACE_CELL;
	const heights = {
		heights: Float32Array.from(controls.heights),
		dim: controls.dim,
		originX: field.cx + controls.column * cell,
		originY: field.cy + controls.row * cell,
		cell
	};
	floorReliefFor(heights);
	return {
		levels,
		floor: {
			heights,
			hairlines
		},
		usedAt: 0
	};
}
function finishPatch(steps) {
	let step = steps.next();
	while (!step.done) step = steps.next();
	return step.value;
}
function keepContourPatch(key, patch) {
	touchContourPatch(patch);
	contourPatches.set(key, patch);
	evictUnusedContourPatches();
	return patch;
}
function loadContourPatch(field, region) {
	const key = regionKey(region);
	const existing = contourPatches.get(key);
	if (existing) return touchContourPatch(existing);
	if (pendingPatch?.key === key) {
		const { steps } = pendingPatch;
		pendingPatch = null;
		return keepContourPatch(key, finishPatch(steps));
	}
	return keepContourPatch(key, finishPatch(patchSteps(field, region)));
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
		if (pendingPatch === null) {
			const missing = neighborRegions(region, center).find((candidate) => !contourPatches.has(regionKey(candidate)));
			if (missing === void 0) return;
			pendingPatch = {
				key: regionKey(missing),
				steps: patchSteps(field, missing)
			};
		}
		buildSlice(pendingPatch);
	}, 0);
}
/** Work on `pending` for one slice, and keep the patch once it is whole. */
function buildSlice(pending) {
	const end = performance.now() + PREFETCH_SLICE_MS;
	let step = pending.steps.next();
	while (!step.done && performance.now() < end) step = pending.steps.next();
	if (step.done) {
		pendingPatch = null;
		keepContourPatch(pending.key, step.value);
	}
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
			const marched = finishPatch(patchSteps(field, region));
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
* The local ship always stays inside the central 30% of the screen: the framing offset is clamped
* to 12.5% of the viewport on each axis, which leaves its long hull room to swing. A wide Scan view also never reaches
* past `VIEW_REACH`, where the server's rocks end: the speed zoom and the framing give way.
*
* One view leaves that box: a pilot who has just arrived at Town Square and not flown off yet sees
* the whole of it beside their ship (`arriveBeside`), on any screen that can hold both.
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
	centralBox: .125,
	/** Room kept round the ship, and past the far edge of the place it arrives beside, in world units. */
	besideRoom: 64,
	besideEdge: 30,
	/** Farther than this from the place, in world units, an arrival has nothing to be shown beside. */
	besideReach: 300,
	/** Speed that ends the arrival's view, as a share of cruise, and how gently it ends. */
	besideSpeed: .04,
	besideMs: 420,
	shakeFrequencyHz: 26,
	maxShakes: 8
};
/** How far the view center may sit from the ship along an axis the view spans `span` units of. */
function framingLimit(span) {
	return Math.max(0, Math.min(span * CAMERA_TUNING.centralBox, VIEW_REACH - span / 2));
}
/**
* How far the view's center moves from the ship, along one axis, to hold both it and a landmark
* `away` from it in a view `span` long: as little as will do, or to the middle of the two.
*/
function besideOffset(away, radius, span) {
	const room = CAMERA_TUNING.besideRoom;
	const reach = radius + CAMERA_TUNING.besideEdge;
	const [low, high] = [Math.min(-room, away - reach), Math.max(room, away + reach)];
	const half = span / 2;
	if (high - low > span) return Math.max(room - half, Math.min(half - room, (low + high) / 2));
	return Math.max(high - half, Math.min(low + half, 0));
}
var PresentationCamera = class {
	followX = 0;
	followY = 0;
	followVx = 0;
	followVy = 0;
	leadX = 0;
	leadY = 0;
	speedZoom = 1;
	landmark = null;
	/** How much of the arrival's view is left: it eases out once the pilot flies. */
	besideShare = 0;
	leaving = false;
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
	/** The pilot arrives beside `landmark`: show both until they fly off. */
	arriveBeside(landmark) {
		this.landmark = landmark;
		this.besideShare = 1;
		this.leaving = false;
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
		const landmark = this.landmark;
		if (landmark) {
			const [awayX, awayY] = [landmark.x - target.x, landmark.y - target.y];
			this.leaving ||= speedShare > CAMERA_TUNING.besideSpeed || Math.hypot(awayX, awayY) > CAMERA_TUNING.besideReach;
			if (this.leaving) this.besideShare *= Math.exp(-dt / CAMERA_TUNING.besideMs);
			frameX += besideOffset(awayX, landmark.radius, width / zoom) * this.besideShare;
			frameY += besideOffset(awayY, landmark.radius, height / zoom) * this.besideShare;
			if (this.besideShare < .002) this.landmark = null;
		}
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
		this.landmark = null;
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
/**
* Panels are always solid, so the layout leaves the eight ways to the ship open instead: each panel
* keeps to a corner, outside the lanes a body flies in along. The roster grows a row per pilot up to its cap.
*/
var DESKTOP = {
	pilotWidth: 202,
	pilotHeight: 126,
	objectiveHeight: 46,
	rosterWidth: 202,
	rosterRow: 41,
	rosterRows: 6,
	radar: 184,
	/** The radar's scale tab hangs this far under its rim. */
	radarPlate: 10,
	gap: 8,
	eventHeight: 32,
	/** The action keys, two by two in the bottom left corner (`ActionControls.svelte`), in pixels. */
	dock: {
		width: 196,
		height: 124
	},
	/** The same on a screen with room for larger ones. */
	largeDock: {
		width: 224,
		height: 140,
		fromWidth: 1360,
		fromHeight: 860
	},
	promptHalfWidth: 150
};
/**
* Phone panel sizes, sized for a 390-point-wide portrait screen: a band across the top at most an
* eighth of the screen tall, the pilot on the left and the partners over the goal on the right, with
* a lane left open between them, and the pads and the radar in the bottom corners beside the same
* lane.
*/
var PHONE = {
	/** Half the lane kept open under the ship, between the pads and the radar: a meteor's width. */
	halfLane: 35,
	/**
	* The same over the ship, between the two top columns, with room for a meteor that will strike
	* off centre. The columns give up width for it, but never below `columnSnug`.
	*/
	halfTopLane: 47,
	columnSnug: 132,
	columnMax: 172,
	pilotHeight: 88,
	objectiveHeight: 23,
	rosterRow: 30,
	rosterRows: 2,
	radar: 112,
	radarShort: 104,
	gap: 5,
	/** The radar's range plate hangs this far under its rim. */
	radarPlate: 8,
	/** The pads, two by two (the sizes in `ActionControls.svelte`). */
	pads: {
		left: 16,
		bottom: 20,
		row: 60,
		gap: 8,
		minWidth: 48,
		maxWidth: 76
	},
	shortPads: {
		bottom: 12,
		row: 52,
		promptLeft: 200
	}
};
/** The mineral key: one row a mineral, standing left of the radar, or over an upright phone's. */
var MINERAL_KEY = {
	width: 92,
	height: 74,
	gap: 18
};
/** The page's context prompt ("Enter"): one touch target tall, over the bottom controls. */
var PROMPT_HEIGHT = 44;
var PROMPT_GAP = 10;
/** The tip's top edge stands this far over the radar, or over the prompt between them. */
var TIP_LIFT = 56;
/** The phone's prompt clears the radar's bezel and its north tab. */
var PHONE_PROMPT_GAP = 24;
/**
* The rescue panel (`.rescue-panel` in `CrewControls.svelte`), in CSS pixels: centred with its foot
* over the bottom controls, or on a short screen between the pads and the radar.
*/
var RESCUE_PANEL = {
	width: 340,
	height: 124,
	desktopFoot: 16,
	phoneFoot: 142
};
var SHORT_RESCUE_PANEL = {
	width: 320,
	height: 108,
	drop: 40,
	shift: 70,
	sides: 404
};
function rescueRect(viewport, safeBottom, scale) {
	if (viewport.height <= 500) {
		const { drop, height, shift, sides } = SHORT_RESCUE_PANEL;
		const width = Math.min(SHORT_RESCUE_PANEL.width, viewport.width - sides);
		return {
			x: (viewport.width / 2 + shift - width / 2) / scale,
			y: (viewport.height / 2 + drop) / scale,
			width: width / scale,
			height: height / scale
		};
	}
	const width = Math.min(RESCUE_PANEL.width, viewport.width - 24);
	const foot = viewport.width <= 600 ? Math.max(20, safeBottom) + RESCUE_PANEL.phoneFoot : Math.max(16, safeBottom) + RESCUE_PANEL.desktopFoot;
	return {
		x: (viewport.width - width) / 2 / scale,
		y: (viewport.height - foot - RESCUE_PANEL.height) / scale,
		width: width / scale,
		height: RESCUE_PANEL.height / scale
	};
}
/** Notices start this far under the phone's top band. */
var PHONE_NOTICE_GAP = 10;
/** The page's connection notice hangs this far under where the HUD's own notices stand. */
var NOTICE_DROP = 38;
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
			rowHeight: DESKTOP.rosterRow,
			maxRows: DESKTOP.rosterRows
		};
		const leftColumnBottom = objective.y + objective.height;
		const rosterBottom = roster.y + roster.rowHeight * roster.maxRows;
		const size = Math.min(DESKTOP.radar, Math.round(units.height * .3));
		const miniMap = {
			x: units.width - edge - size,
			y: units.height - edge - DESKTOP.radarPlate - size,
			size
		};
		const event = {
			x: miniMap.x,
			y: miniMap.y - 20 - DESKTOP.gap - DESKTOP.eventHeight,
			width: size
		};
		const { largeDock } = DESKTOP;
		const keys = viewport.width >= largeDock.fromWidth && viewport.height >= largeDock.fromHeight ? largeDock : DESKTOP.dock;
		const dock = {
			width: keys.width / scale,
			height: keys.height / scale
		};
		const controls = {
			x: 0,
			y: units.height - 16 / scale - dock.height,
			width: 16 / scale + dock.width,
			height: 16 / scale + dock.height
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
			notice: {
				centerX: units.width / 2,
				y: edge + NOTICE_DROP
			},
			tipY: event.y - TIP_LIFT,
			notificationY: edge,
			miniMap,
			mineralKey: besideRadar(miniMap),
			controls,
			lowerCover: [controls, radarCover(miniMap)],
			prompt: {
				x: units.width / 2 - DESKTOP.promptHalfWidth,
				y: units.height - 16 / scale - PROMPT_HEIGHT,
				width: DESKTOP.promptHalfWidth * 2,
				height: PROMPT_HEIGHT
			},
			rescue: rescueRect(viewport, safe.bottom, scale),
			topClusterBottom: Math.max(leftColumnBottom, rosterBottom)
		};
	}
	const padLeft = Math.max(12, safe.left + 8);
	const padRight = Math.max(12, safe.right + 8);
	const padTop = Math.max(12, safe.top + 8);
	const padBottom = Math.max(12, safe.bottom + 8);
	const compactHeight = viewport.height < 500;
	const half = Math.round(viewport.width / 2) - Math.max(padLeft, padRight);
	const column = Math.min(PHONE.columnMax, Math.max(half - PHONE.halfTopLane, Math.min(PHONE.columnSnug, half - PHONE.halfLane)));
	const pilot = {
		x: padLeft,
		y: padTop,
		width: column,
		height: PHONE.pilotHeight
	};
	const roster = {
		x: viewport.width - padRight - column,
		y: padTop,
		width: column,
		rowHeight: PHONE.rosterRow,
		maxRows: PHONE.rosterRows
	};
	const objective = {
		x: roster.x,
		y: roster.y + roster.rowHeight * roster.maxRows + 4 + PHONE.gap,
		width: column,
		height: PHONE.objectiveHeight
	};
	const topClusterBottom = Math.max(pilot.y + pilot.height, objective.y + objective.height);
	const miniMapSize = compactHeight ? PHONE.radarShort : PHONE.radar;
	const miniMap = {
		x: viewport.width - padRight - miniMapSize,
		y: viewport.height - Math.max(padBottom, 20) - PHONE.radarPlate - miniMapSize,
		size: miniMapSize
	};
	const short = compactHeight ? PHONE.shortPads : PHONE.pads;
	const padsBottom = viewport.height - Math.max(short.bottom, safe.bottom);
	const padsTop = padsBottom - short.row * 2 - PHONE.pads.gap;
	const padWidth = Math.max(PHONE.pads.minWidth, Math.min(PHONE.pads.maxWidth, (viewport.width / 2 - PHONE.halfLane - PHONE.pads.left - PHONE.pads.gap) / 2));
	const pads = {
		x: 0,
		y: padsTop,
		width: PHONE.pads.left + padWidth * 2 + PHONE.pads.gap,
		height: viewport.height - padsTop
	};
	const mineralKey = compactHeight ? besideRadar(miniMap) : {
		x: miniMap.x + miniMapSize - MINERAL_KEY.width,
		y: miniMap.y - 20 - PHONE.gap - MINERAL_KEY.height,
		width: MINERAL_KEY.width,
		height: MINERAL_KEY.height
	};
	const prompt = compactHeight ? {
		x: PHONE.shortPads.promptLeft,
		y: padsBottom - short.row,
		width: miniMap.x - PHONE_PROMPT_GAP - PHONE.shortPads.promptLeft,
		height: short.row
	} : {
		x: 12,
		y: miniMap.y - PHONE_PROMPT_GAP - PROMPT_HEIGHT,
		width: viewport.width - 24,
		height: PROMPT_HEIGHT
	};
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
			x: roster.x,
			y: objective.y,
			width: column
		},
		notice: {
			centerX: viewport.width / 2,
			y: topClusterBottom + PHONE_NOTICE_GAP + NOTICE_DROP
		},
		tipY: (compactHeight ? miniMap.y : prompt.y + PROMPT_GAP) - TIP_LIFT,
		notificationY: topClusterBottom + PHONE_NOTICE_GAP,
		miniMap,
		mineralKey,
		controls: pads,
		lowerCover: [pads, radarCover(miniMap)],
		prompt,
		rescue: rescueRect(viewport, safe.bottom, 1),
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
		for (const meteor of fallingMeteors()) {
			const at = this.at(meteor.position), r = Math.max(5, meteor.r * this.view.worldScale);
			if (!this.visible(at, r)) continue;
			this.counts.visibleMeteors++;
			const ahead = this.at({
				x: meteor.position.x + meteor.velocity.x * GAME.FPS,
				y: meteor.position.y + meteor.velocity.y * GAME.FPS
			});
			this.line(at, ahead, PALETTE.DANGER);
			this.circle(at, r, PALETTE.DANGER, 3);
		}
	}
	resources() {
		const { scene, view } = this;
		if (scene.lootBlast !== null) this.circle(this.at(scene.lootBlast.position), scene.lootBlast.radius * view.worldScale * (.4 + .6 * scene.lootBlast.age), PALETTE.LOOT, 2);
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
		floorLines: 16384,
		lines: 2048,
		ribbonSegments: 8192,
		surges: 4096,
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
		hulls: 0,
		rocks: 0,
		lines: 0,
		ribbons: 0,
		surges: 0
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
		requestStockShips();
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
		if (frame.droppedMeshes + frame.droppedHulls + frame.droppedRocks + frame.droppedLines + frame.droppedRibbons + frame.droppedSurges === 0) return;
		this.dropped.meshes += frame.droppedMeshes;
		this.dropped.hulls += frame.droppedHulls;
		this.dropped.rocks += frame.droppedRocks;
		this.dropped.lines += frame.droppedLines;
		this.dropped.ribbons += frame.droppedRibbons;
		this.dropped.surges += frame.droppedSurges;
		if (this.droppedReported) return;
		this.droppedReported = true;
		logger.error("RENDER", "Scene frame full; entities were left out of the drawn world", void 0, {
			droppedMeshes: frame.droppedMeshes,
			droppedHulls: frame.droppedHulls,
			droppedRocks: frame.droppedRocks,
			droppedLines: frame.droppedLines,
			droppedRibbons: frame.droppedRibbons,
			droppedSurges: frame.droppedSurges,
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
			noticeX: hud.notice.centerX * scale,
			noticeY: hud.notice.y * scale,
			tipY: hud.tipY * scale,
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
	/**
	* Ease the camera toward `target` in log space. Flight is 1 or closer (`flightZoom`); below 1
	* the view is scanning. The first frame starts there.
	*/
	easeZoomToward(target, now) {
		const dtSeconds = this.zoomUpdatedAt === null ? 0 : Math.max(0, (now - this.zoomUpdatedAt) / 1e3);
		const seconds = target < this.zoom ? CAMERA_ZOOM_OUT_SECONDS : CAMERA_ZOOM_IN_SECONDS;
		const blend = this.zoomUpdatedAt === null ? 1 : 1 - Math.exp(-Math.min(dtSeconds, 1) / seconds);
		this.zoomUpdatedAt = now;
		const next = Math.exp(Math.log(this.zoom) + (Math.log(target) - Math.log(this.zoom)) * blend);
		const snapTolerance = this.scanDetail.mode === "simple" && target >= 1 ? .02 : .002;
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

/**
* The mix graph every GeoRoids sound passes through.
*
*   world beds (loops) ─ beds ─ carve ────────────────────────┐
*   world effects ──────── sfx ────────────────────────────────┤
*   air past the hull ──── air ──────────────────────────────── width ─┤
*   score ─ layers ─ music ─ breath ─ lows ─ settled ─ side-chain ─ carve ─ width ┤
*   stingers ─────────────────────── accents ──────────────────── width ┴─ muffle ─┐
*   the pilot's own hull hits ─ focus ────────────────────────────────────┤
*   interface clicks ───────── ui ────────────────────────────────────────┴─ master ─ weight ─ limiter ─ trim ─ true-peak clip ─ speakers
*
* On phones and tablets `weight` also feeds `limiter` through a bass
* harmonics path (see `SPEAKER_SPLIT_HZ`) and `handsetVoice` lifts the
* effects' presence and chest.
*
* The score owns a kick and a sub bass, so the low end has to be handed over
* on purpose: `holdBreath` closes a steep high-pass on the score as a payoff
* nears (a rock about to break, cargo about to strike or be swallowed) and
* snaps it open on the hit. The bed has no lows left when the impact's
* thump lands, and the bass returning under the debris is the drop.
*
* The score also rides under the one-shot effects all the time: an
* audio-rate side-chain keyed by `sfx` and `focus` cuts it by up to 8 dB
* while shots and chips sound, so the moment-to-moment layer is
* always heard over the arrangement (see `SIDECHAIN_MAX_DB`), and its lows
* by more, so the kick never beats the pilot's own hits. The whooshes of flying
* go out on `air`, which plays like `sfx` but keys nothing: a pilot passes a
* rock every second or two, and the groove has to run through that.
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
* whose curve never exceeds -1.8 dBFS, oversampled so inter-sample peaks stay
* under it too: the limiter catches what it can, the clipper guarantees the
* ceiling, so the biggest smash can never clip the output. The
* margin under the usual -1 dBTP is for a sharp crack's overshoot, in the
* oversampler's own filter and again in the lossy recording of a stream,
* so effects keep their clicks at a millisecond or more of attack.
*
* There is no glue compressor: a Web Audio compressor adds automatic makeup
* gain, which lifted the quiet bed of open space by several dB and squeezed the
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
var SETTLE_HZ = 900;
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
/** The most the same key takes off the score's lows on top, dB: the kick gives way to the pilot's hits. */
var SIDECHAIN_LOWS_DB = 9;
var SIDECHAIN_SENSE = 40;
var SIDECHAIN_SMOOTH_HZ = 3;
/** The sub-bass shelf on the whole mix. */
var WEIGHT_HZ = 90;
var WEIGHT_DB = 4;
/**
* Stereo width: whatever differs between the two channels of the score, its accents and the air of flying
* is raised by this share over `WIDTH_HZ`, so the pads and the rooms spread round the pilot. The world's effects
* never pass it: a hit belongs where it lands, and its attack and its sub in the middle of
* their own place. Their tails carry the width they were rendered with.
*/
var WIDTH_HZ = 220;
var WIDTH = .9;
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
/** And one in the low mids it can still move, so a hit, a dented hull and a smash keep a body there. */
var SPEAKER_CHEST_HZ = 260;
var SPEAKER_CHEST_DB = 3.5;
/** The longest the world stays muffled after a hit, s, and the shortest gap between muffles. */
var MUFFLE_MAX_SECONDS = .4;
var MUFFLE_COOLDOWN_SECONDS = 1;
/** Time constant of the muffle opening again, s: about 95% open within half a second. */
var MUFFLE_RELEASE = .16;
/** Output ceiling of the final clipper, linear (-1.8 dBFS). */
var TRUE_PEAK_CEILING = 10 ** -.09;
/** Below this the clipper is a straight wire (-4.5 dBFS). */
var CLIP_KNEE = 10 ** -.225;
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
/** The world's sounds come back once the landing's hit has been heard: seconds after it, and the swell. */
var WORLD_RETURN = {
	after: .55,
	over: .35
};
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
	const most = 1 - 10 ** -.4;
	for (let index = 0; index < points; index++) {
		const x = index / (points - 1) * 2 - 1;
		curve[index] = x <= 0 ? 0 : -most * (1 - Math.exp(-2.5 * x));
	}
	return curve;
}
/**
* The audio-rate side-chain: `key` in, a gain offset on `target` out. The
* target's own gain stays 1 and the shaped key is added to it (and, in
* decibels, to the `lows` shelf), so the score
* sits at full level whenever the effects are quiet.
*/
function sidechain(context, key, target, lows) {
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
	const shelf = context.createGain();
	shelf.gain.value = SIDECHAIN_LOWS_DB / (1 - 10 ** -.4);
	amount.connect(shelf);
	shelf.connect(lows.gain);
	return [
		sense,
		rectify,
		first,
		second,
		amount,
		shelf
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
/** What a handset adds to the effects: `from` arrives at `to` with its bite and its chest lifted. */
function handsetVoice(context, from, to) {
	const lifts = [[SPEAKER_BITE_HZ, SPEAKER_BITE_DB], [SPEAKER_CHEST_HZ, SPEAKER_CHEST_DB]].map(([frequency = 0, gain = 0]) => {
		const node = context.createBiquadFilter();
		node.type = "peaking";
		node.frequency.value = frequency;
		node.Q.value = .8;
		node.gain.value = gain;
		return node;
	});
	let previous = from;
	for (const node of lifts) {
		previous.connect(node);
		previous = node;
	}
	previous.connect(to);
	return lifts;
}
/** The width stage (see `WIDTH`): `from` arrives at `to` with its side signal lifted above `WIDTH_HZ`. */
function widen(context, from, to) {
	const split = context.createChannelSplitter(2);
	const right = context.createGain();
	right.gain.value = -1;
	const side = context.createBiquadFilter();
	side.type = "highpass";
	side.frequency.value = WIDTH_HZ;
	side.channelCount = 1;
	side.channelCountMode = "explicit";
	const left = context.createGain();
	left.gain.value = WIDTH / 2;
	const opposite = context.createGain();
	opposite.gain.value = -.45;
	const merge = context.createChannelMerger(2);
	from.connect(to);
	from.connect(split);
	split.connect(side, 0);
	split.connect(right, 1);
	right.connect(side);
	side.connect(left);
	side.connect(opposite);
	left.connect(merge, 0, 0);
	opposite.connect(merge, 0, 1);
	merge.connect(to);
	return [
		split,
		right,
		side,
		left,
		opposite,
		merge
	];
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
	const spread = context.createGain();
	const width = widen(context, spread, muffleFilter);
	const sfx = context.createGain();
	sfx.gain.value = SFX_GAIN;
	const air = context.createGain();
	air.gain.value = SFX_GAIN;
	const focus = context.createGain();
	focus.gain.value = SFX_GAIN;
	const ui = context.createGain();
	ui.gain.value = UI_GAIN;
	const music = context.createGain();
	music.gain.value = MUSIC_GAIN;
	const musicDuck = context.createGain();
	const settled = context.createGain();
	const settledTone = context.createBiquadFilter();
	settledTone.type = "lowpass";
	settledTone.frequency.value = MUFFLE_OPEN_HZ;
	const lows = context.createBiquadFilter();
	lows.type = "lowshelf";
	lows.frequency.value = LOWS_SHELF_HZ;
	lows.gain.value = 0;
	const layers = context.createGain();
	const accents = context.createGain();
	accents.gain.value = MUSIC_GAIN;
	accents.connect(spread);
	const beds = context.createGain();
	const bedsDuck = context.createGain();
	const bedsCarve = carve(context, BEDS_CARVE_DB);
	const bedsOpen = context.createGain();
	const heldSfx = context.createGain();
	const heldAir = context.createGain();
	const heldBeds = context.createGain();
	const musicCarve = carve(context, SCORE_CARVE_DB);
	const musicSide = context.createGain();
	beds.connect(bedsDuck);
	bedsDuck.connect(bedsCarve);
	bedsCarve.connect(bedsOpen);
	bedsOpen.connect(heldBeds);
	heldBeds.connect(muffleFilter);
	const small = hasSmallSpeakers();
	const voiced = small ? [
		...handsetVoice(context, heldSfx, muffleFilter),
		...handsetVoice(context, heldAir, spread),
		...handsetVoice(context, focus, master)
	] : [];
	sfx.connect(heldSfx);
	air.connect(heldAir);
	if (!small) {
		heldSfx.connect(muffleFilter);
		heldAir.connect(spread);
		focus.connect(master);
	}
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
	settled.connect(settledTone);
	settledTone.connect(musicSide);
	musicSide.connect(musicCarve);
	musicCarve.connect(spread);
	const keyed = sidechain(context, [heldSfx, focus], musicSide, lows);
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
		air,
		focus,
		ui,
		music,
		musicDuck,
		settled,
		settledTone,
		lows,
		layers,
		accents,
		beds,
		bedsDuck,
		bedsCarve,
		bedsOpen,
		heldSfx,
		heldAir,
		heldBeds,
		musicCarve,
		musicSide,
		...voiced,
		...breath,
		...keyed,
		...width,
		...speaker
	];
	return {
		context,
		sfx,
		air,
		focus,
		ui,
		music,
		layers,
		accents,
		beds,
		settleScore: (standsBack) => {
			const now = context.currentTime;
			for (const [param, target] of [[settled.gain, standsBack ? 10 ** -.45 : 1], [settledTone.frequency, standsBack ? SETTLE_HZ : MUFFLE_OPEN_HZ]]) {
				param.cancelScheduledValues(now);
				param.setTargetAtTime(target, now, SETTLE_SECONDS);
			}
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
		holdWorld: (held) => {
			const now = context.currentTime;
			for (const { gain } of [
				heldSfx,
				heldAir,
				heldBeds
			]) {
				gain.cancelScheduledValues(now);
				gain.setValueAtTime(gain.value, now);
				gain.setTargetAtTime(held ? 0 : 1, held ? now : now + WORLD_RETURN.after, held ? .03 : WORLD_RETURN.over);
			}
		},
		setEffectsOpen: (open) => {
			sfx.gain.value = open ? SFX_GAIN : 0;
			air.gain.value = open ? SFX_GAIN : 0;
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
/** The browser has let the game play once: until then it holds every sound for the first touch. */
var unlocked = false;
var unlockListeners = /* @__PURE__ */ new Set();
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
	if (context?.state === "running" && !unlocked) {
		unlocked = true;
		for (const listener of unlockListeners) listener();
	}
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
* Nested in-game danger: while any holder is active the score plays its danger section.
*
* Pair every `pushMusicThreat()` with a later `clearMusicThreat()`. Counts
* nest so overlapping threats do not fight. Music off keeps the count but
* plays silence. Leaving the playfield zeros the count so the title bed
* cannot inherit a stale threat, and re-entering play starts from open space
* until something pushes again.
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

/** A body counts as a blow's source within this much of touching the hull. */
var SOURCE_REACH = 90;
/** A meteor that burst this recently is what the hull just lost its health to, in ms. */
var LANDING_MS = 250;
/**
* Canvas bearing (0 = east, y down) from a ship that just lost health toward what hit it: a meteor
* that burst this instant, else the nearest body touching (or nearly touching) the hull; NaN if
* neither is there.
*/
function blowBearing(ship, shipR, sources, now) {
	const landing = lastMeteorLanding();
	if (now - landing.at < LANDING_MS) return Math.atan2(landing.y - ship.y, landing.x - ship.x);
	let best = Number.POSITIVE_INFINITY;
	let bearing = NaN;
	for (const set of sources) for (const body of set.bodies) {
		const dx = body.position.x - ship.x;
		const dy = body.position.y - ship.y;
		const gap = Math.hypot(dx, dy) - shipR - (body.r ?? set.radius);
		if (gap < SOURCE_REACH && gap < best) {
			best = gap;
			bearing = Math.atan2(dy, dx);
		}
	}
	return bearing;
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
		rails: level.rails,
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
* comes back under the same name gets theirs back. Each color goes with a wing marking of its own,
* so two pilots tell apart by shape as well. One color carries a pilot through their hull's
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
	/** The pilot's wing marking (`PILOT_MARKS`), or -1 for a hull that is not crew. */
	markOf(id) {
		const slot = this.slots.get(id);
		if (slot !== void 0) return 1 + slot % (PILOT_MARKS.count - 1);
		return this.hex.has(id) ? 0 : -1;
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
/** Each kit's bolt: its length, and half width in hit radii. The core that strikes is the same. */
var BOLT = {
	scout: {
		length: 70,
		halfWidth: LASER.HIT_RADIUS * 1.6
	},
	hauler: {
		length: 92,
		halfWidth: LASER.HIT_RADIUS * 2.3
	}
};
var BOLT_HEAT = .95;
/** A lance's color deepens by this power, so its additive light stays the pilot's hue. */
var LANCE_TINT = 1.8;
/** Segments a lance is built of, and the share of its length that rounds off its head. */
var LANCE = {
	segments: 9,
	nose: .16
};
/** A bolt lights the hulls and rocks it passes, in the pilot's colour: how far, world units, and how brightly. */
var LIGHT = {
	reach: 95,
	intensity: .6
};
/** The solid heart of a bolt, which also hides what it passes over. */
var CORE = {
	color: hexToRgb("#FFFBEF"),
	halfWidth: LASER.HIT_RADIUS * .34,
	glow: 3,
	alpha: 1,
	occlusion: 1
};
var streak = {
	color: [
		0,
		0,
		0
	],
	halfWidth: 0,
	glow: 34,
	alpha: .45,
	occlusion: 0
};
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
/** Draw one of `kit`'s bolts with its head at (x, y), flying along the unit direction (dx, dy). */
function pushBolt(frame, kit, x, y, dx, dy, energy, color) {
	const length = BOLT[kit].length * energy;
	streak.color[0] = color[0];
	streak.color[1] = color[1];
	streak.color[2] = color[2];
	pushLine(frame, "floor", x - dx * length * .6, y - dy * length * .6, x, y, streak);
	pushLance(frame, x, y, dx, dy, length, BOLT[kit].halfWidth, BOLT_HEAT, 1, color);
	pushBurstLight(frame, x, y, LIGHT.reach, LIGHT.intensity * energy, color);
	const back = length * .3;
	const front = length * .05;
	pushLine(frame, "air", x - dx * back, y - dy * back, x - dx * front, y - dy * front, CORE);
}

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

/** The glow is up this soon after the first of a payout lands in the furnace. */
var RISE_MS = 140;
var SETTLE_MS = 700;
var FADE_MS = 900;
/** Two readings of one place, in world units. */
var SAME_PLACE = 40;
/**
* The furnace payout the HUD is telling now: where it was paid and how rich it is. The HUD writes
* it, and never lights the world itself; the hearth that paid reads it and flares, so the floor and
* the hulls round it wear the haul's light for as long as the figure stands.
*/
var PayoutMoment = class {
	position = {
		x: 0,
		y: 0
	};
	richness = 0;
	bornAt = Number.NEGATIVE_INFINITY;
	endedAt = Number.NEGATIVE_INFINITY;
	/** A furnace at `position` is paying the local pilot; `richness` is 0..1. Called every frame of it. */
	tell(position, richness, bornAt, now) {
		this.position.x = position.x;
		this.position.y = position.y;
		this.richness = richness;
		this.bornAt = bornAt;
		this.endedAt = now;
	}
	/** 0..1 how brightly the furnace at `position` answers the payout. */
	glowAt(position, now) {
		const over = 1 - Math.max(0, now - this.endedAt) / FADE_MS;
		const age = now - this.bornAt;
		if (over <= 0 || age < 0 || Math.hypot(position.x - this.position.x, position.y - this.position.y) > SAME_PLACE) return 0;
		const settled = Math.min(1, Math.max(0, age - RISE_MS) / SETTLE_MS);
		return this.richness * Math.min(1, age / RISE_MS) * (1 - .44999999999999996 * settled) * over;
	}
	reset() {
		this.bornAt = Number.NEGATIVE_INFINITY;
		this.endedAt = Number.NEGATIVE_INFINITY;
	}
};
var payoutMoment = new PayoutMoment();

/**
* Furnaces, Town Square and their orange conduits as scene rows: lit hearth
* models, the docking deck and arms, intake rings on the floor, a golden
* fire roaring off each grate, and the pipelines (with their running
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
	albedo: .55,
	depthBias: -30
};
/** The light a hearth throws across the floor: far redder than its flames, to be amber on teal ground. */
var HEARTH_LIGHT = hexToRgb("#FF420A");
/**
* The contact shadow under a hearth, and under Town Square's deck, in radii of each. The town's fire
* lights the terraces out past its deck: it reaches `reach` and burns `spill` times as far and bright.
*/
var FOOTING = {
	hearth: 1.8,
	deck: 1.5,
	reach: 1.2,
	spill: 2.4,
	key: 1.05
};
/** The fire's light on hulls and rocks that come near: its near side in amber, from this far. */
var HEARTH_KEY = {
	color: hexToRgb("#FF8A2A"),
	reach: 240,
	reachPerRadius: 1.5,
	intensity: 1.15
};
/** Hulls fly over the settlement: its deck and arms draw this far under every body (world units). */
var DECK_LOOK = {
	identity: hexToRgb("#55647A"),
	gloss: .7,
	albedo: .46,
	glow: .62,
	depthBias: -60
};
/** The hearth model's drawn radius as a share of the furnace intake radius. */
var HEARTH_SHARE = .42;
/** Where the grate sits below the furnace centre, in intake radii. */
var MOUTH_DROP = .32;
var RING_SEGMENTS = 48;
/** World units between embers riding a lit conduit, and their speed share. */
var EMBER_SPACING = 28;
var EMBER_SPEED = .85;
/**
* A blast-furnace draft: a column of gold roaring up the intake inside an orange edge, two licks
* curling off its base, and a small white heart on the grate. Each tongue is one light ribbon whose
* reach breathes on three detuned clocks, so the fire never repeats a pose. No blue in the edge and
* the body, so they stay orange and gold where they lie over each other; only `heat` turns white.
*/
var FLAME_EDGE = [
	1,
	.3,
	.03
];
var FLAME_BODY = [
	1,
	.56,
	.06
];
var FLAME_TONGUES = [
	{
		color: FLAME_EDGE,
		height: 1.42,
		halfWidth: .2,
		lean: 0,
		curl: .05,
		phase: .31,
		alpha: .85,
		heat: 0
	},
	{
		color: FLAME_EDGE,
		height: .86,
		halfWidth: .11,
		lean: -.17,
		curl: -.24,
		phase: 3.27,
		alpha: .8,
		heat: 0
	},
	{
		color: FLAME_EDGE,
		height: .78,
		halfWidth: .105,
		lean: .18,
		curl: .26,
		phase: 5.02,
		alpha: .8,
		heat: 0
	},
	{
		color: FLAME_BODY,
		height: 1,
		halfWidth: .115,
		lean: 0,
		curl: -.03,
		phase: 1.43,
		alpha: .8,
		heat: .3
	},
	{
		color: FLAME_BODY,
		height: .52,
		halfWidth: .055,
		lean: -.16,
		curl: -.16,
		phase: 3.27,
		alpha: .7,
		heat: .2
	},
	{
		color: FLAME_BODY,
		height: .48,
		halfWidth: .055,
		lean: .17,
		curl: .18,
		phase: 5.02,
		alpha: .7,
		heat: .2
	},
	{
		color: FLAME_BODY,
		height: .34,
		halfWidth: .075,
		lean: 0,
		curl: 0,
		phase: 2.07,
		alpha: .7,
		heat: 1
	}
];
/** Pieces to a tongue, how far its tip sways (shares of its reach), and how its gas breaks up. */
var FLAME$1 = {
	cuts: 9,
	sway: .13,
	churn: .35,
	billows: 2.6,
	rise: 2.4
};
/** Of the embers `emit` allows, the share that leaves the fire, and how long one flies. */
var FLAME_EMBER = {
	share: .35,
	seconds: .7,
	size: 1.5,
	alpha: .8
};
/** Breath of one tongue at effects time `seconds`: 0.38..1.3 of its full reach. */
function flameRoar(phase, seconds) {
	return .84 + Math.sin(seconds * 4.61 + phase) * .26 + Math.sin(seconds * 7.93 + phase * 1.7) * .12 + Math.sin(seconds * 1.27 + phase * 2.3) * .08;
}
/** How far a tongue reaches above the grate, in world units, capped inside the intake. */
function flameReach(radius, heightScale, roar) {
	return Math.min(radius * heightScale * roar, radius * 1.29);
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
	halfWidth: 2.2,
	glow: 7,
	alpha: .42,
	occlusion: .4
};
var conduitCore = {
	color: CONDUIT_CORE,
	halfWidth: .7,
	glow: 0,
	alpha: .5,
	occlusion: .3
};
var emberLook = {
	color: EMBER_A,
	halfWidth: 1.8,
	glow: 6,
	alpha: .8,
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
/** Emit every nearby furnace, foundation and conduit. `emit`: embers each fire may throw this frame. */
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
		const footprint = town ? TOWN_DECK_RADIUS * 2.2 : furnace.radius * 1.4;
		if (!frame.isVisible(furnace.position.x, furnace.position.y, footprint)) continue;
		const { x, y } = furnace.position;
		if (town) emitTownSquare(frame, x, y, furnace.radius, getSettlement().level);
		const place = town ? {
			shadow: TOWN_DECK_RADIUS * FOOTING.deck,
			reach: FOOTING.reach,
			spill: FOOTING.spill,
			key: FOOTING.key
		} : void 0;
		emitHearth(frame, x, y, furnace.radius, nowMs, emit, random, place);
	}
}
/** How much further and brighter the richest payout makes the hearth that paid it. */
var PAYOUT_FLARE = {
	reach: .6,
	intensity: 1.5
};
/** One lit hearth standing in `place`: delivery ring, pulsing intake, the stove model and its flames. */
function emitHearth(frame, x, y, radius, nowMs, emit, random, place = {
	shadow: radius * HEARTH_SHARE * FOOTING.hearth,
	reach: 1,
	spill: 1,
	key: 1
}) {
	const flicker = .92 + .08 * Math.sin(frame.time * 9 + x * .01);
	const flare = payoutMoment.glowAt({
		x,
		y
	}, nowMs);
	pushFloorLight(frame, x, y, {
		shadow: place.shadow,
		color: HEARTH_LIGHT,
		reach: (FLOOR_LIGHT.hearth.reach + radius * FLOOR_LIGHT.hearth.reachPerRadius) * place.reach * (1 + PAYOUT_FLARE.reach * flare),
		intensity: FLOOR_LIGHT.hearth.intensity * place.spill * flicker * (1 + PAYOUT_FLARE.intensity * flare)
	});
	pushBurstLight(frame, x, y, HEARTH_KEY.reach + radius * HEARTH_KEY.reachPerRadius, HEARTH_KEY.intensity * place.key * flicker, HEARTH_KEY.color);
	emitRing(frame, x, y, radius, ringLook, 1, 0);
	ringLook.alpha = .75 * (.78 + Math.sin(nowMs / 850) * .12);
	emitRing(frame, x, y, radius * .88, ringLook, 2, frame.time * .05);
	ringLook.alpha = .32;
	pushMesh(frame, meshAtlas().entries["furnace-hearth"], x, y, radius * HEARTH_SHARE, frame.time * .15, {
		...FURNACE_LOOK,
		glow: .85 + .15 * Math.sin(frame.time * 9 + x * .01),
		lift: .12
	});
	emitFlames(frame, x, y, radius, emit, random);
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
var flameKnots = [ribbonKnot(), ribbonKnot()];
/** One tongue of the fire: a ribbon that swells off the grate and thins to a swaying tip. */
function emitTongue(frame, x, mouthY, radius, tongue) {
	const { time } = frame;
	const reach = flameReach(radius, tongue.height, flameRoar(tongue.phase, time));
	const sideAt = (t) => tongue.lean * radius + (tongue.curl * t * t + FLAME$1.sway * t * (Math.sin(time * 5.3 + tongue.phase - t * 3.4) * .7 + Math.sin(time * 9.1 + tongue.phase * 2.1 - t * 6.2) * .3)) * reach;
	let [from, to] = flameKnots;
	for (let n = 0; n <= FLAME$1.cuts; n++) {
		const t = n / FLAME$1.cuts;
		const side = sideAt(t);
		const slope = (sideAt(t + .02) - sideAt(t - .02)) / (.04 * reach);
		const square = Math.hypot(1, slope);
		to.x = x + side;
		to.y = mouthY - t * reach;
		to.nx = 1 / square;
		to.ny = slope / square;
		to.halfWidth = tongue.halfWidth * radius * Math.sqrt(Math.min(1, t * 3.6)) * (1 - t) ** .62;
		to.heat = tongue.heat * Math.max(0, 1 - t * 1.5);
		const [r, g, b] = tongue.color;
		to.r = r;
		to.g = g * (1 - .45 * t);
		to.b = b;
		to.alpha = tongue.alpha * Math.min(1, t * 7);
		to.along = t * FLAME$1.billows - time * FLAME$1.rise + tongue.phase * 7;
		to.churn = FLAME$1.churn * (1 - tongue.heat);
		if (n > 0) pushRibbonSegment(frame, from, to);
		[from, to] = [to, from];
	}
}
/** The fire of one hearth, with an ember flying off it now and then. */
function emitFlames(frame, x, y, radius, emit, random) {
	const mouthY = y + radius * MOUTH_DROP;
	for (const tongue of FLAME_TONGUES) emitTongue(frame, x, mouthY, radius, tongue);
	for (let n = 0; n < emit; n++) {
		if (random() > FLAME_EMBER.share) continue;
		const life = FLAME_EMBER.seconds * (.7 + random() * .6);
		const reach = radius * 1.29 * (.6 + random() * .4);
		frame.particles.spawn({
			x: x + (random() - .5) * radius * .3,
			y: mouthY,
			vx: (random() - .5) * radius * .4 / life,
			vy: -reach / life,
			t0: frame.time,
			life,
			size0: FLAME_EMBER.size,
			size1: FLAME_EMBER.size * .4,
			r: EMBER_A[0],
			g: EMBER_A[1],
			b: EMBER_A[2],
			a: FLAME_EMBER.alpha,
			kind: PARTICLE_KIND.glow,
			drag: 0,
			seed: random(),
			curl: radius * .08
		});
	}
}
/** The octagonal deck, its docking arms (more as the settlement grows) and outer rings. */
function emitTownSquare(frame, x, y, radius, level) {
	const atlas = meshAtlas().entries;
	const deck = TOWN_DECK_RADIUS;
	pushMesh(frame, atlas["town-deck"], x, y, deck, Math.PI / 8, {
		...DECK_LOOK,
		lift: .13
	});
	const { count: arms, modules } = townDockArms(level);
	const { width, length } = DOCK_ARM;
	const moduleScale = Math.hypot(length / 2, width / 2);
	for (let i = 0; i < arms; i++) {
		const angle = i * Math.PI * 2 / arms;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const offSide = angle - Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
		const side = deck * Math.cos(Math.PI / 8) / Math.cos(offSide);
		for (let m = 0; m < modules; m++) {
			const along = side - 2 + length * (m + .5);
			pushMesh(frame, atlas["dock-arm"], x + cos * along, y + sin * along, moduleScale, angle, {
				...DECK_LOOK,
				lift: .3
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

/**
* What a blow does, read from the speed change each body felt (`ContactResult`
* `deltaA`/`deltaB`, in px per tick). The same impulse moves a light body
* further than a heavy one, so a Hauler shoulders aside the rock that cracks a
* Scout's hull, and a small rock shatters where a big one only tumbles.
*/
var IMPACT = {
	/** A hull shrugs off blows gentler than this. */
	HULL_HARM: .9,
	/** Past this a blow crushes: double damage. */
	HULL_CRUSH: 2.4,
	/** A rammed rock shatters when the blow changes its speed by this much. */
	ROCK_BREAK: {
		ice: .45,
		rubble: .6,
		crystal: .5,
		metal: 1.1
	},
	/**
	* Towed cargo smashes, with what it hits, when the blow carries this much
	* impulse (mass·px per tick, the masses of `body.ts`): a rock flung on its
	* cable shatters, a nudge only bounces. Two rubble rocks of size 25 meeting
	* at about 0.7 px per tick land it; a heavier rock needs less speed.
	*/
	CARGO_SMASH_IMPULSE: 300,
	/** Contacts gentler than this send no impact event: resting rocks stay silent. */
	EVENT_SPEED: .15,
	/** Impact events held between broadcasts; the strongest are kept. */
	EVENT_BACKLOG: 48
};
/** Hull damage for a blow that changed the ship's speed by `speedChange`. */
function hullImpactDamage(speedChange) {
	if (speedChange < IMPACT.HULL_HARM) return 0;
	return speedChange < IMPACT.HULL_CRUSH ? DAMAGE.ASTEROID_COLLISION : DAMAGE.ASTEROID_COLLISION * 2;
}
/**
* Whether the local hull meets rocks this frame: it flies itself, is not on
* a ride or downed, and is past its protection unless a rail or bridge holds
* it (`hullRams`). The server applies the same rule to the poses it reads.
*/
function localHullRams(ship, spawnProtectionFrames) {
	return !ship.serverOwnsMotion && !ship.furnaceTransit && !ship.rescue && (ship.downedUntil === null || ship.downedUntil === 0) && hullRams({
		immune: isCombatantImmune({
			exploding: ship.exploding,
			health: ship.health,
			blinkCount: ship.blinkCount,
			spawnProtectionTimer: spawnProtectionFrames,
			overlayHold: ship.movementLocked
		}),
		contourLocked: ship.contourLock !== null,
		contourTransit: false
	});
}
/** How long before contact each kind of blow is told, in seconds. */
var WARNING_SECONDS = {
	meteor: 3.2,
	crash: 1.5,
	knock: .8
};
/** A rock that would spill at least this much ore is worth a call. */
var CALL_ORE = 150;
/**
* A rock's course and what it would take must hold this long before it is called out loud: steering
* past it is not a crash, and two rocks that line up for an instant are not one blow.
*/
var CALL_CONFIRM_MS = 320;
/** Damage doubles at a fixed speed, so a blow this close under it is told as the harder one. */
var SPEED_MARGIN = 1.08;
/** Rocks that land this soon after the first are told as one blow. */
var TOGETHER_SECONDS = .7;
/** With less time than this left a call only talks over the blow: too late to read it and steer. */
var CALL_LEAST_SECONDS = .7;
/** Two calls for rocks are at least this far apart. */
var CALL_GAP_MS = 2e3;
/** Calls for cargo alone are this few in any such stretch; one that would down the pilot may add to them. */
var CALLS_PER_WINDOW = 2;
var CALL_WINDOW_MS = 18e3;
/** A course must hold this long before it is called, so a turn across a rock never blinks. */
var CONFIRM_MS = 90;
var EASE_IN_MS = 110;
var EASE_OUT_MS = 260;
/** A threat last seen this close to the hull met it. */
var LANDED_SECONDS = .12;
/** Slack round the hull: a meteor that grazes past this close is still called. */
var METEOR_SLACK = 8;
/** Nothing rock-sized further off than this can arrive inside the longest rock warning. */
var ROCK_SEARCH = 900;
var hull = emptyContactBody();
var rock = emptyContactBody();
var contact = emptyContactResult();
var still = {
	x: 0,
	y: 0
};
/** Ticks until two discs `reach` apart at contact touch on straight paths, or NaN when they never do. */
function ticksToContact(dx, dy, vx, vy, reach, slack) {
	const speedSquared = vx * vx + vy * vy;
	const closing = -(dx * vx + dy * vy);
	if (closing <= 0 || speedSquared < 1e-6) return NaN;
	const gapSquared = dx * dx + dy * dy;
	if (gapSquared <= reach * reach) return 0;
	const missSquared = gapSquared - closing * closing / speedSquared;
	const wide = reach + slack;
	if (missSquared > wide * wide) return NaN;
	const inside = Math.max(0, reach * reach - missSquared);
	return (closing - Math.sqrt(inside * speedSquared)) / speedSquared;
}
/** The ore a blow would knock out: the hold takes it before the hull does (`ShipDamage.apply`). */
function oreLoss(cost, local) {
	return Math.min(Math.max(0, Math.floor(local.cargo)), Math.ceil(cost * ECONOMY.cargoPointsPerHp));
}
function hullLoss(cost, local) {
	return Math.max(0, cost - oreLoss(cost, local) / ECONOMY.cargoPointsPerHp);
}
/** What a blow of this weight would take from the pilot as they are now. */
function price({ stakes }, cost, local) {
	stakes.ore = oreLoss(cost, local);
	stakes.hull = hullLoss(cost, local);
	stakes.downs = stakes.hull >= local.ship.health;
}
var CollisionCourse = class {
	known = /* @__PURE__ */ new Map();
	ordered = [];
	/** Meteors that were on course for this hull, and whether they have since passed it. */
	called = /* @__PURE__ */ new Set();
	lastNow = NaN;
	dodged = Number.NEGATIVE_INFINITY;
	/** When rocks were last called, oldest first. */
	rockCalls = [];
	/** Read the paths for this frame. */
	observe(local, roids, now) {
		const elapsed = Number.isNaN(this.lastNow) ? 0 : Math.max(0, Math.min(100, now - this.lastNow));
		this.lastNow = now;
		for (const threat of this.known.values()) threat.live = false;
		const ship = local.ship;
		if (ship.health > 0 && !ship.exploding && !ship.furnaceTransit && !ship.rescue && (ship.downedUntil ?? 0) === 0) {
			if (!isCombatantImmune({
				exploding: ship.exploding,
				health: ship.health,
				blinkCount: ship.blinkCount,
				spawnProtectionTimer: local.serverSpawnProtectionTimer,
				overlayHold: ship.movementLocked
			})) this.readMeteors(local, now);
			if (localHullRams(ship, local.serverSpawnProtectionTimer)) this.readRocks(local, roids);
		}
		this.settle(local, elapsed, now);
	}
	readMeteors(local, now) {
		const ship = local.ship;
		const reach = METEOR.radius + hullRadiusForKit(ship.kitId);
		for (const meteor of fallingMeteors()) {
			const dx = meteor.position.x - ship.position.x;
			const dy = meteor.position.y - ship.position.y;
			const vx = meteor.velocity.x - ship.velocity.x;
			const vy = meteor.velocity.y - ship.velocity.y;
			const ticks = ticksToContact(dx, dy, vx, vy, reach, METEOR_SLACK);
			if (ticks <= WARNING_SECONDS.meteor * GAME.FPS) {
				this.called.add(meteor.id);
				this.note(meteor.id, "meteor", meteor, meteor.r, ticks, METEOR.damage, local);
			} else if (this.called.has(meteor.id) && dx * vx + dy * vy > 0) {
				this.called.delete(meteor.id);
				if (dx * dx + dy * dy < 44100) this.dodged = now;
			}
		}
		if (this.called.size > METEOR.max * 2) this.called.clear();
	}
	readRocks(local, roids) {
		const ship = local.ship;
		const radius = hullRadiusForKit(ship.kitId);
		const horizon = WARNING_SECONDS.crash * GAME.FPS;
		for (const roid of roids) {
			const dx = roid.position.x - ship.position.x;
			const dy = roid.position.y - ship.position.y;
			if (Math.abs(dx) > ROCK_SEARCH || Math.abs(dy) > ROCK_SEARCH || roid.health <= 0 || !rockTakesRam(ship, roid)) continue;
			const reach = radius + roid.r;
			const vx = roid.velocity.x - ship.velocity.x;
			const vy = roid.velocity.y - ship.velocity.y;
			const ticks = ticksToContact(dx, dy, vx, vy, reach, 0);
			if (!(ticks <= horizon)) continue;
			const nx = dx + vx * ticks;
			const ny = dy + vy * ticks;
			const gap = Math.max(1e-6, Math.hypot(nx, ny));
			shipBodyInto(hull, ship, ship.kitId, radius);
			asteroidBodyInto(rock, {
				position: roid.position,
				velocity: roid.velocity,
				angularVelocity: 0,
				size: roid.r,
				...roid.material ? { material: roid.material } : {}
			}, rockIsAnchored(roid));
			hull.position = still;
			hull.velocity = {
				x: ship.velocity.x,
				y: ship.velocity.y
			};
			rock.position = {
				x: nx / gap * (reach - .01),
				y: ny / gap * (reach - .01)
			};
			rock.velocity = {
				x: roid.velocity.x,
				y: roid.velocity.y
			};
			const cost = resolveContact(hull, rock, IMPULSE_ONLY, contact) ? hullImpactDamage(contact.deltaA * SPEED_MARGIN) : 0;
			const seconds = cost >= 20 ? WARNING_SECONDS.crash : WARNING_SECONDS.knock;
			if (cost > 0 && ticks <= seconds * GAME.FPS) this.note(roid.id, "rock", roid, roid.r, ticks, cost, local);
		}
	}
	note(id, kind, body, r, ticks, cost, local) {
		const { ship } = local;
		let threat = this.known.get(id);
		if (!threat) {
			threat = {
				id,
				kind,
				position: body.position,
				velocity: body.velocity,
				r,
				seconds: 0,
				cost,
				closing: 0,
				stakes: {
					ore: 0,
					hull: 0,
					downs: false
				},
				called: false,
				meet: {
					x: 0,
					y: 0
				},
				urgency: 0,
				level: 0,
				live: true,
				held: 0,
				worthFor: 0
			};
			this.known.set(id, threat);
		}
		const seconds = ticks / GAME.FPS;
		const span = kind === "meteor" ? WARNING_SECONDS.meteor : threat.cost >= 20 ? WARNING_SECONDS.crash : WARNING_SECONDS.knock;
		threat.position = body.position;
		threat.velocity = body.velocity;
		threat.r = r;
		threat.seconds = seconds;
		const closing = Math.hypot(body.velocity.x - ship.velocity.x, body.velocity.y - ship.velocity.y);
		if (closing < threat.closing * .7) {
			threat.closing = closing;
			threat.cost = cost;
		} else {
			threat.closing = Math.max(threat.closing, closing);
			threat.cost = Math.max(threat.cost, cost);
		}
		price(threat, threat.cost, local);
		threat.meet.x = ship.position.x + ship.velocity.x * ticks;
		threat.meet.y = ship.position.y + ship.velocity.y * ticks;
		threat.urgency = Math.max(0, Math.min(1, 1 - seconds / span));
		threat.live = true;
	}
	settle(local, elapsed, now) {
		this.ordered.length = 0;
		for (const [id, threat] of this.known) {
			threat.held = threat.live ? threat.held + elapsed : 0;
			if (threat.live && (threat.held >= CONFIRM_MS || threat.level > 0)) threat.level = Math.min(1, threat.level + elapsed / EASE_IN_MS);
			else if (!threat.live) {
				threat.level = threat.seconds < LANDED_SECONDS ? 0 : Math.max(0, threat.level - elapsed / EASE_OUT_MS);
				if (threat.level <= 0) {
					this.known.delete(id);
					continue;
				}
			}
			if (threat.level > 0) this.ordered.push(threat);
		}
		this.ordered.sort((a, b) => a.seconds - b.seconds || a.id.localeCompare(b.id));
		this.priceTogether(local);
		for (const threat of this.ordered) {
			const { downs, ore } = threat.stakes;
			const worth = threat.live && (threat.kind === "meteor" || downs || ore >= CALL_ORE);
			threat.worthFor = worth ? threat.worthFor + elapsed : 0;
			threat.called ||= worth && this.mayCall(threat, now);
		}
	}
	/** Two rocks the hull could take one at a time can still down it together: the first one says so. */
	priceTogether(local) {
		const first = this.ordered.find((threat) => threat.live && threat.cost >= 20);
		if (first === void 0 || first.stakes.downs) return;
		let cost = 0;
		for (const { live, seconds, cost: each } of this.ordered) cost += live && seconds - first.seconds <= TOGETHER_SECONDS ? each : 0;
		if (hullLoss(cost, local) >= local.ship.health) price(first, cost, local);
	}
	/** Whether to say this one out loud now, which a rock may only do after a gap since the last. */
	mayCall(threat, now) {
		if (threat.kind === "meteor") return true;
		if (threat.worthFor < CALL_CONFIRM_MS || threat.seconds < CALL_LEAST_SECONDS) return false;
		while (now - (this.rockCalls[0] ?? now) > CALL_WINDOW_MS) this.rockCalls.shift();
		if (now - (this.rockCalls.at(-1) ?? Number.NEGATIVE_INFINITY) < CALL_GAP_MS || !threat.stakes.downs && this.rockCalls.length >= CALLS_PER_WINDOW) return false;
		this.rockCalls.push(now);
		return true;
	}
	/** Every body on course for the hull, soonest first. */
	threats() {
		return this.ordered;
	}
	threat(id) {
		const known = this.known.get(id);
		return known !== void 0 && known.level > 0 ? known : void 0;
	}
	/** The soonest called blow still on course: what the tone and the blinking bite speak for. */
	imminent() {
		return this.ordered.find((threat) => threat.live && threat.called);
	}
	/** When the last meteor called on this hull went by without landing. */
	dodgedAt() {
		return this.dodged;
	}
	reset() {
		this.known.clear();
		this.ordered.length = 0;
		this.called.clear();
		this.lastNow = NaN;
		this.dodged = Number.NEGATIVE_INFINITY;
		this.rockCalls.length = 0;
	}
};
new CollisionCourse();

/**
* The meteor storm in the draw list: each falling rock is a white-hot, lit body the size that
* hits, trailing a ribbon of fire, sparks and smoke and lighting the ground it crosses. A body
* whose course meets the local hull also lays that course on the floor in the danger red, at
* least a second ahead of it, and a meteor that lands bursts.
*/
var DANGER$1 = hexToRgb(PALETTE.DANGER);
var FLAME = hexToRgb("#FF5A1F");
var FLAME_DEEP = hexToRgb("#FF2A2A");
var EMBER = hexToRgb("#FFC078");
var WHITE_HOT$1 = hexToRgb("#FFF1D6");
var SMOKE$1 = hexToRgb("#3B2A2E");
var BODY = {
	/** White heat over the whole body, flickering by `flicker`. */
	heat: .42,
	flicker: .1,
	/** Lost health in the rock's own wear: the crust is split by glowing fissures. */
	cracks: .75,
	spinPerSecond: 2.4,
	light: {
		reach: 300,
		intensity: 1.5,
		shadow: 1.5
	}
};
/** The fire behind the body, in body radii; the inner ribbon is the hot core. */
var TAILS = [{
	length: 11,
	width: 1.2,
	heat: .15,
	alpha: .75,
	color: FLAME_DEEP
}, {
	length: 7,
	width: .8,
	heat: .95,
	alpha: .95,
	color: FLAME
}];
var TAIL_KNOTS = 7;
var TRAIL_RATE = 46;
/** The course on the floor: dashes that run the way the body is going. */
var COURSE = {
	/** Seconds of flight a line always shows, however close the hull is. */
	ahead: 1.35,
	/** Seconds shown for a meteor that is aimed at somebody else. */
	passing: .8,
	dash: 26,
	gap: 14,
	runPerSecond: 150
};
/** How far round a rock's rim its struck side is marked, either way from the point that will hit. */
var RIM_MARK = {
	spread: .62,
	segments: 8,
	clear: 5,
	/** Half-width in world units and share of the mark's strength. */
	bands: [[5.5, .32], [1.7, 1.1]]
};
var MeteorScene = class {
	random;
	bursts = [];
	knotA = ribbonKnot();
	knotB = ribbonKnot();
	dash = {
		color: DANGER$1,
		halfWidth: 1.8,
		glow: 11,
		alpha: 1,
		occlusion: 0
	};
	trailCarry = 0;
	constructor(random) {
		this.random = random;
	}
	/** Meteors that burst on a hull since the last frame. */
	queueImpacts(impacts) {
		for (const impact of impacts) if (impact.meteor && this.bursts.length < METEOR.max) this.bursts.push({
			x: impact.position.x,
			y: impact.position.y,
			nx: impact.normal.x,
			ny: impact.normal.y
		});
	}
	reset() {
		this.bursts.length = 0;
		this.trailCarry = 0;
	}
	/** The warning lines, under every body. */
	courses(frame, meteors, threats, ship) {
		for (const meteor of meteors) if (!threats.some((threat) => threat.id === meteor.id)) this.meteorCourse(frame, meteor, COURSE.passing, .34, 0);
		for (const threat of threats) if (threat.kind === "meteor") this.meteorCourse(frame, threat, Math.max(COURSE.ahead, threat.seconds + .25), threat.level * (.7 + .3 * threat.urgency), threat.urgency);
		else this.rockCourse(frame, threat, ship);
	}
	meteorCourse(frame, body, seconds, alpha, urgency) {
		const speed = Math.hypot(body.velocity.x, body.velocity.y);
		if (speed < 1e-6 || alpha <= .01) return;
		const ux = body.velocity.x / speed;
		const uy = body.velocity.y / speed;
		this.dash.halfWidth = 1.5 + urgency * 1.4;
		this.dashes(frame, body.position.x + ux * (body.r + 8), body.position.y + uy * (body.r + 8), ux, uy, speed * GAME.FPS * seconds, alpha);
	}
	/**
	* A rock drifts too slowly for its own line to say much. A called one lays the hull's course to
	* where they meet; every rock on course burns red along the side the hull will meet, and that
	* glow is all an ordinary one gets, so a thick field stays readable.
	*/
	rockCourse(frame, threat, ship) {
		const dx = threat.meet.x - ship.position.x;
		const dy = threat.meet.y - ship.position.y;
		const length = Math.hypot(dx, dy);
		const heavy = threat.cost >= 20 ? 1 : .6;
		const alpha = threat.level * heavy * (.7 + .3 * threat.urgency);
		if (threat.called && length > ship.r * 1.2) {
			const ux = dx / length;
			const uy = dy / length;
			this.dash.halfWidth = 1.3 + threat.urgency;
			this.dashes(frame, ship.position.x + ux * (ship.r + 6), ship.position.y + uy * (ship.r + 6), ux, uy, length - ship.r - 6 + ship.r, alpha);
		}
		const { x, y } = threat.position;
		const facing = Math.atan2(ship.position.y - y, ship.position.x - x);
		const r = threat.r + RIM_MARK.clear;
		const step = RIM_MARK.spread * 2 / RIM_MARK.segments;
		for (const [halfWidth, share] of RIM_MARK.bands) {
			this.dash.halfWidth = halfWidth * (1 + threat.urgency);
			this.dash.alpha = Math.min(1, alpha * share);
			for (let i = 0; i < RIM_MARK.segments; i++) {
				const a = facing - RIM_MARK.spread + step * i;
				pushLine(frame, "air", x + Math.cos(a) * r, y + Math.sin(a) * r, x + Math.cos(a + step) * r, y + Math.sin(a + step) * r, this.dash);
			}
		}
	}
	dashes(frame, x, y, ux, uy, length, alpha) {
		const stride = COURSE.dash + COURSE.gap;
		const run = frame.time * COURSE.runPerSecond % stride;
		for (let at = run - stride; at < length; at += stride) {
			const from = Math.max(0, at);
			const to = Math.min(length, at + COURSE.dash);
			if (to - from < 2) continue;
			this.dash.alpha = alpha * (1 - .6 * (from / length));
			pushLine(frame, "floor", x + ux * from, y + uy * from, x + ux * to, y + uy * to, this.dash);
		}
	}
	/** Every falling meteor in view, its tail behind it. */
	bodies(frame, meteors, dtMs) {
		this.trailCarry += dtMs / 1e3 * TRAIL_RATE;
		const puffs = Math.floor(this.trailCarry);
		this.trailCarry -= puffs;
		for (const meteor of meteors) {
			const { x, y } = meteor.position;
			if (!frame.isVisible(x, y, METEOR.radius * TAILS[0].length + 40)) continue;
			const speed = Math.hypot(meteor.velocity.x, meteor.velocity.y) || 1;
			const ux = meteor.velocity.x / speed;
			const uy = meteor.velocity.y / speed;
			const seed = hashId(meteor.id);
			pushFloorLight(frame, x, y, {
				color: FLAME,
				reach: BODY.light.reach,
				intensity: BODY.light.intensity,
				shadow: METEOR.radius * BODY.light.shadow
			});
			this.tail(frame, x, y, ux, uy, seed);
			const flicker = Math.sin(frame.time * 31 + seed) * Math.sin(frame.time * 17 + seed * 2);
			const spin = (seed % 2 === 0 ? 1 : -1) * BODY.spinPerSecond;
			const turn = rollTurn(seed, frame.time * spin + seed);
			const form = rockForms.rock(seed, ROCK_MINERAL.slag, 0, [
				1,
				0,
				0
			]);
			rockForms.face(form, turn, METEOR.radius);
			pushRock(frame, x, y, METEOR.radius, turn, {
				form,
				mineral: ROCK_MINERAL.slag,
				seed,
				glow: rockSurface(ROCK_MINERAL.slag).core,
				lift: .5,
				damage: BODY.cracks,
				heat: BODY.heat + BODY.flicker * flicker
			});
			const side = .62;
			const reach = METEOR.radius * .78;
			const mid = Math.atan2(uy, ux);
			for (let i = -2; i < 2; i++) {
				const a = mid + i * (side / 2);
				const b = a + side / 2;
				pushLine(frame, "air", x + Math.cos(a) * reach, y + Math.sin(a) * reach, x + Math.cos(b) * reach, y + Math.sin(b) * reach, BOW);
			}
			for (let i = 0; i < puffs; i++) this.trail(frame, x, y, ux, uy, meteor.velocity);
		}
	}
	tail(frame, x, y, ux, uy, seed) {
		for (const look of TAILS) {
			this.knot(this.knotA, x, y, ux, uy, 0, look, frame.time, seed);
			for (let k = 1; k < TAIL_KNOTS; k++) {
				this.knot(this.knotB, x, y, ux, uy, k / 6, look, frame.time, seed);
				pushRibbonSegment(frame, this.knotA, this.knotB);
				Object.assign(this.knotA, this.knotB);
			}
		}
	}
	/** One cross-section of a tail, `t` of the way from the body (0) to its tip (1). */
	knot(out, x, y, ux, uy, t, look, time, seed) {
		const back = METEOR.radius * look.length * t;
		const sway = Math.sin(time * 19 - t * 7 + seed) * METEOR.radius * .28 * t;
		out.x = x - ux * back - uy * sway;
		out.y = y - uy * back + ux * sway;
		out.nx = -uy;
		out.ny = ux;
		out.halfWidth = METEOR.radius * look.width * (1 - t) ** .8;
		out.heat = look.heat * (1 - t);
		out.r = look.color[0];
		out.g = look.color[1];
		out.b = look.color[2];
		out.alpha = look.alpha * (1 - t) ** 1.3;
	}
	trail(frame, x, y, ux, uy, velocity) {
		const across = (this.random() - .5) * METEOR.radius * 1.5;
		const px = x - ux * METEOR.radius * .6 - uy * across;
		const py = y - uy * METEOR.radius * .6 + ux * across;
		const roll = this.random();
		const carry = roll < .4 ? .35 : .1;
		const vx = velocity.x * GAME.FPS * carry + (this.random() - .5) * 60;
		const vy = velocity.y * GAME.FPS * carry + (this.random() - .5) * 60;
		if (roll < .4) this.particle(frame, PARTICLE_KIND.spark, px, py, vx, vy, .5 + this.random() * .4, 2, .4, EMBER, 1, 1.8);
		else if (roll < .75) this.particle(frame, PARTICLE_KIND.fire, px, py, vx, vy, .35 + this.random() * .3, 11, 2, FLAME, .9, 2);
		else this.particle(frame, PARTICLE_KIND.smoke, px, py, vx, vy, .9 + this.random() * .6, 9, 24, SMOKE$1, .4, 1.4);
	}
	/** A meteor landing: white flash, two rings, a fan of fire back the way it came, slag and smoke. */
	burst(frame) {
		for (const { x, y, nx, ny } of this.bursts) {
			const spawn = (kind, vx, vy, life, from, to, color, alpha, drag) => this.particle(frame, kind, x, y, vx, vy, life, from, to, color, alpha, drag);
			spawn(PARTICLE_KIND.flash, 0, 0, .2, 130, 40, WHITE_HOT$1, 1, 0);
			spawn(PARTICLE_KIND.ring, 0, 0, .5, 24, 210, FLAME, 1, 0);
			spawn(PARTICLE_KIND.ring, 0, 0, .32, 14, 120, WHITE_HOT$1, .8, 0);
			for (let i = 0; i < 70; i++) {
				const spread = i % 4 === 0 ? Math.PI : 1.15;
				const angle = Math.atan2(ny, nx) + (this.random() - .5) * 2 * spread;
				const speed = 90 + this.random() * 360;
				const vx = Math.cos(angle) * speed;
				const vy = Math.sin(angle) * speed;
				if (i % 7 === 0) spawn(PARTICLE_KIND.smoke, vx * .25, vy * .25, 1.1 + this.random() * .5, 16, 46, SMOKE$1, .5, 1.6);
				else if (i % 3 === 0) spawn(PARTICLE_KIND.fire, vx * .6, vy * .6, .45 + this.random() * .4, 17, 3, FLAME, 1, 3);
				else spawn(PARTICLE_KIND.spark, vx, vy, .4 + this.random() * .5, 2.8, .5, i % 2 ? EMBER : WHITE_HOT$1, 1, 2.6);
			}
		}
		this.bursts.length = 0;
	}
	particle(frame, kind, x, y, vx, vy, life, size0, size1, color, a, drag) {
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
			a,
			kind,
			drag,
			seed: this.random()
		});
	}
};
var BOW = {
	color: WHITE_HOT$1,
	halfWidth: 2.4,
	glow: 9,
	alpha: .95,
	occlusion: 0
};

/**
* Wakes. Every moving pilot pushes a pressure wave through the floor behind it
* (`WakeSurge`). While it rides the contour current (a speed bonus from
* flying along the grain, or a Contour Lock), streamlines, light ribbons, also
* peel off both wings and trail along the path flown: narrow where they leave the
* hull, fullest a moment later, then tapering to nothing as they ease apart
* and fade over a little over half a second. They leave the wing ice white and cool to the
* violet of contour speed, so they never read as exhaust or as one more contour. A faster ship lays longer,
* brighter ribbons. Beyond the wingtips the light runs down the contours themselves
* (`railStreaks.ts`), so nothing trails across a line.
* They are world-fixed light on the floor, and the young part of each streamline
* wake is a floor light that briefly brightens the contours it passes.
*
* The path flown is never the raw frame samples: a long step (a slow frame)
* is walked along the terrain level the ship rode, then the whole path is
* resampled evenly by distance and smoothed, so a ribbon bends as one curve at
* any frame rate. Where the path turns tighter than a lane is wide, the lanes
* on the inner side fade out instead of folding over themselves,
* and the lanes sweeping round the outside are cut finer. Samples live in one preallocated ring per pilot; nothing
* allocates per frame once a pilot has been seen.
*/
var STREAMLINE = {
	/** A sample fades from full to nothing over this many effects-clock seconds. */
	lifeSeconds: .6,
	/**
	* Ribbons per side, inner to outer: lateral offset and aft offset in hull radii,
	* how fast the ribbon drifts outward (world units per second of age), peak
	* alpha and half width (hull radii). `cruise` is how much of it shows in plain
	* flight at `floorPace`: the two inmost are the engines' slipstream, in the pilot's own color.
	* Farther out the light keeps to the contours themselves (`RailStreaks`).
	*/
	lanes: [
		{
			offset: .3,
			aft: .85,
			spread: 5,
			alpha: .5,
			halfWidth: .17,
			cruise: 3.6
		},
		{
			offset: .5,
			aft: .7,
			spread: 10,
			alpha: .7,
			halfWidth: .17,
			cruise: 1.7
		},
		{
			offset: 1.02,
			aft: .45,
			spread: 18,
			alpha: 1,
			halfWidth: .14,
			cruise: .9
		}
	],
	/** A ribbon leaves the hull at this share of its width and reaches full width this old (s). */
	birthWidth: .3,
	fullAt: .07,
	/** The white-hot core shows on samples younger than this (s), at most this strong. */
	hotSeconds: .12,
	hot: .32,
	/**
	* Speed (world units per second) at which a ribbon is at full brightness and
	* width; slower ribbons dim and thin toward `slowShare`, faster ones grow to `fastShare`.
	*/
	fullSpeed: 250,
	slowShare: .45,
	fastShare: 1.25,
	/** Wake ages (seconds) whose points light the contours around them. */
	lightAges: [.2, .5],
	/** A ride at least this strong charges, to full over `chargeSeconds`; ribbons then burn this much brighter. */
	chargeFrom: .5,
	chargeSeconds: 1.8,
	chargeGain: .35,
	/**
	* A sample is at least as old as its distance behind the ship over this speed (world units per
	* second), so the capped effects clock of a slow frame cannot stretch a wake.
	*/
	longestSpeed: 280,
	/** A jump longer than this that no terrain level explains (a respawn) breaks the wake. */
	breakDistance: 180,
	/** A new sample waits until the hull has moved this far (world units). */
	minStep: 3,
	/**
	* A longer step than this is walked along the terrain level under it, `walkStep` at a time and
	* at most `walkSteps` of them, arriving within `arrive` of its end.
	*/
	longStep: 12,
	walkStep: 5,
	walkSteps: 90,
	arrive: 8,
	/** The path is resampled this far apart (world units), then smoothed this many times. */
	spacing: 4,
	smoothing: 6,
	/** The ribbons taper to a point over this distance (world units) at both ends of a wake. */
	capLength: 40,
	/** A lane keeps its outer edge within this share of the turn's radius on its inner side. */
	innerShare: .85,
	/** A lane inside a bend shows fully with this many times its reach in room, and not at all with one. */
	roomy: 1.6,
	/** A bend's room reaches this many path points either side of it, so lanes fade in and out. */
	easePoints: 9,
	/**
	* Streamlines burn in a light of their own, apart from the teal rail and the exhaust: ice white
	* off the wing, cooling to the violet of contour speed along the ribbon, with a share of the
	* pilot's color so partners' wakes stay theirs.
	*/
	young: hexToRgb("#CBD2FF"),
	old: hexToRgb("#7B5CFF"),
	crewShare: .28,
	/** Share of a ribbon's life over which it has cooled. */
	coolShare: .45,
	/**
	* The ground takes a free wake as it ages: over its life it slides `drift` world units down the
	* slope, breaks into bands along the terraces (`bands` to a contour interval, down to `gap` of
	* its light between them), and on level ground, where nothing breaks it, sinks to `level`.
	* Ground counts as sloped from about `sloped` contour intervals to the world unit.
	*/
	ground: {
		drift: 52,
		bands: 2,
		gap: .3,
		level: .42,
		sloped: .006
	},
	/** Ring capacity per pilot: enough samples for a wake's life at 240 Hz. */
	samples: 240,
	/** The most resampled points one wake carries. */
	points: 150
};
/**
* time, strength, x, y, speed, distance flown, 1 for a wake's first sample | the way down there
* (x, y; shorter on level ground), height in contour intervals.
*/
var STRIDE = 10;
var surface = {
	height: 0,
	slopeX: 0,
	slopeY: 0
};
/** The way a level runs at the last point asked about, and the slide back onto it. */
var heading = {
	x: 0,
	y: 0,
	slideX: 0,
	slideY: 0
};
/** The points walked between two frames, `walked` of them (the last is where the step ended). */
var walkX = new Float64Array(STREAMLINE.walkSteps + 1);
var walkY = new Float64Array(STREAMLINE.walkSteps + 1);
/**
* Walk from `a` to `b` along the terrain level between them, `way` round it, into `walkX` and
* `walkY`; returns how many points it took, or 0 when that way does not lead there.
*/
function walkLevel(ax, ay, bx, by, way, scale) {
	const field = getTerrainField();
	const { walkStep, walkSteps, arrive } = STREAMLINE;
	const from = sampleSurface(field, ax / scale, ay / scale, surface).height;
	const rise = sampleSurface(field, bx / scale, by / scale, surface).height - from;
	const chord = Math.hypot(bx - ax, by - ay);
	let x = ax;
	let y = ay;
	for (let n = 0; n < walkSteps; n++) {
		if (Math.hypot(bx - x, by - y) < arrive) {
			walkX[n] = bx;
			walkY[n] = by;
			return n + 1;
		}
		const target = from + rise * Math.min(1, n * walkStep / chord);
		if (!faceLevel(x, y, way, target, scale) || !faceLevel(x + heading.x * walkStep / 2, y + heading.y * walkStep / 2, way, target, scale)) return 0;
		x += heading.x * walkStep + heading.slideX;
		y += heading.y * walkStep + heading.slideY;
		walkX[n] = x;
		walkY[n] = y;
	}
	return 0;
}
/**
* Set `heading` to the level's direction at a point and the slide that brings the point onto
* `height`; false on ground too flat to have a direction.
*/
function faceLevel(x, y, way, height, scale) {
	sampleSurface(getTerrainField(), x / scale, y / scale, surface);
	const steep = Math.hypot(surface.slopeX, surface.slopeY);
	if (steep < 3e-5) return false;
	heading.x = -surface.slopeY * way / steep;
	heading.y = surface.slopeX * way / steep;
	const most = STREAMLINE.walkStep / 2;
	const slide = Math.max(-most, Math.min(most, (height - surface.height) / steep * scale));
	heading.slideX = surface.slopeX / steep * slide;
	heading.slideY = surface.slopeY / steep * slide;
	return true;
}
var Trail = class {
	scale;
	data = new Float64Array(STREAMLINE.samples * STRIDE);
	head = 0;
	count = 0;
	radius = 1;
	/** The ribbons' color as they leave the wing and once cooled, and the pilot's own. */
	young = [
		1,
		1,
		1
	];
	old = [
		1,
		1,
		1
	];
	hue = [
		1,
		1,
		1
	];
	/** What the floor under the wake makes of that color. */
	cast = [
		1,
		1,
		1
	];
	/** When the ride under way began to charge (infinite: none is). */
	ridingSince = Number.POSITIVE_INFINITY;
	/** When the last ride let go, and how charged it was: its outer lanes die with the wake. */
	endedAt = Number.NEGATIVE_INFINITY;
	lastCharge = 0;
	/** False while the pilot flies no hull: the next sample starts a new wake. */
	joined = false;
	seen = 0;
	flown = 0;
	lastX = 0;
	lastY = 0;
	lastTime = 0;
	constructor(scale) {
		this.scale = scale;
	}
	/** Seconds the ride under way has lasted (0: none is). */
	ridden(time) {
		return this.ridingSince < Number.POSITIVE_INFINITY ? Math.max(0, time - this.ridingSince) : 0;
	}
	/** 0..1: how charged the wake's ride is, or was. */
	charge(time) {
		if (this.ridingSince < Number.POSITIVE_INFINITY) return Math.min(1, Math.max(0, (time - this.ridingSince) / STREAMLINE.chargeSeconds));
		const left = 1 - (time - this.endedAt) / STREAMLINE.lifeSeconds;
		return this.lastCharge * Math.max(0, left);
	}
	/** Note whether a ride is under way at `time`. */
	ride(time, riding) {
		if (riding) this.ridingSince = Math.min(this.ridingSince, time);
		else if (this.ridingSince < Number.POSITIVE_INFINITY) {
			this.lastCharge = this.charge(time);
			this.endedAt = time;
			this.ridingSince = Number.POSITIVE_INFINITY;
		}
	}
	push(time, strength, x, y) {
		const step = Math.hypot(x - this.lastX, y - this.lastY);
		const walked = this.joined && step > STREAMLINE.longStep ? this.walk(x, y) : 0;
		if (this.count > 0 && step > STREAMLINE.breakDistance && walked === 0) {
			this.count = 0;
			this.joined = false;
		}
		if (!this.joined || this.count === 0) {
			this.write(time, strength, x, y, 0, true);
			this.joined = true;
			return;
		}
		if (step < STREAMLINE.minStep) return;
		const from = this.lastTime;
		const speed = time > from ? step / (time - from) : 0;
		for (let n = 0; n + 1 < walked; n++) {
			const at = from + (time - from) * (n + 1) / walked;
			this.append(at, strength, walkX[n], walkY[n], speed);
		}
		this.append(time, strength, x, y, speed);
	}
	/** The level walked from the last sample to (`x`, `y`), whichever way round is shorter. */
	walk(x, y) {
		const back = walkLevel(this.lastX, this.lastY, x, y, -1, this.scale);
		const forth = walkLevel(this.lastX, this.lastY, x, y, 1, this.scale);
		return back > 0 && (forth === 0 || back < forth) ? walkLevel(this.lastX, this.lastY, x, y, -1, this.scale) : forth;
	}
	append(time, strength, x, y, speed) {
		this.flown += Math.hypot(x - this.lastX, y - this.lastY);
		this.write(time, strength, x, y, speed);
	}
	write(time, strength, x, y, speed, opens = false) {
		const o = this.head * STRIDE;
		const d = this.data;
		d[o] = time;
		d[o + 1] = strength;
		d[o + 2] = x;
		d[o + 3] = y;
		d[o + 4] = speed;
		d[o + 5] = this.flown;
		d[o + 6] = opens ? 1 : 0;
		const ground = sampleSurface(getTerrainField(), x / this.scale, y / this.scale, surface);
		const toLevels = 1 / (TERRAIN.CONTOUR_INTERVAL * this.scale);
		const steep = Math.hypot(ground.slopeX, ground.slopeY) * toLevels + STREAMLINE.ground.sloped;
		d[o + 7] = -ground.slopeX * toLevels / steep;
		d[o + 8] = -ground.slopeY * toLevels / steep;
		d[o + 9] = ground.height / TERRAIN.CONTOUR_INTERVAL;
		this.lastX = x;
		this.lastY = y;
		this.lastTime = time;
		this.head = (this.head + 1) % STREAMLINE.samples;
		this.count = Math.min(this.count + 1, STREAMLINE.samples);
	}
};
/**
* The light of the current for a pilot of `color`, into `out`: ice white as it leaves the wing,
* the violet of contour speed once it has `cooled` (0..1), with a share of the pilot's own.
*/
function streamlineColor(color, cooled, out) {
	const { young, old, crewShare } = STREAMLINE;
	for (let c = 0; c < 3; c++) {
		const flow = young[c] + (old[c] - young[c]) * cooled;
		out[c] = flow + (color[c] - flow) * crewShare;
	}
}
var knotA = ribbonKnot();
var knotB = ribbonKnot();
var wakePoint = {
	x: 0,
	y: 0,
	nx: 0,
	ny: 1,
	age: 0,
	speed: 0,
	radius: 1,
	left: 1
};
/** Room on the open side of a bend, and along a straight: more than any lane asks for. */
var WIDE_OPEN = 160;
/** One wake's path, newest point first, evenly spaced and smoothed. */
var WakePath = class {
	count = 0;
	x = new Float64Array(STREAMLINE.points);
	y = new Float64Array(STREAMLINE.points);
	nx = new Float64Array(STREAMLINE.points);
	ny = new Float64Array(STREAMLINE.points);
	time = new Float64Array(STREAMLINE.points);
	strength = new Float64Array(STREAMLINE.points);
	speed = new Float64Array(STREAMLINE.points);
	/** The way down under each point, and its height in contour intervals. */
	fallX = new Float64Array(STREAMLINE.points);
	fallY = new Float64Array(STREAMLINE.points);
	level = new Float64Array(STREAMLINE.points);
	/** 0..1: how much of the wake the ground has left at each point. */
	left = new Float64Array(STREAMLINE.points);
	/** Distance behind the newest point. */
	back = new Float64Array(STREAMLINE.points);
	/** How far a lane's outer edge may sit to the left and to the right of the path. */
	roomLeft = new Float64Array(STREAMLINE.points);
	roomRight = new Float64Array(STREAMLINE.points);
	scratch = new Float64Array(STREAMLINE.points);
	/** Seconds since the ship passed point `k`, by the clock or by the distance since. */
	age(k, time) {
		const flown = this.back[k] / STREAMLINE.longestSpeed;
		return Math.max(0, time - this.time[k], flown);
	}
	add(data, a, b, share, back) {
		const k = this.count;
		const mix = (field) => {
			const from = data[a + field];
			return from + (data[b + field] - from) * share;
		};
		this.time[k] = mix(0);
		this.strength[k] = mix(1);
		this.x[k] = mix(2);
		this.y[k] = mix(3);
		this.fallX[k] = mix(7);
		this.fallY[k] = mix(8);
		this.level[k] = mix(9);
		this.speed[k] = data[b + 6] === 1 ? data[a + 4] : mix(4);
		this.back[k] = back;
		this.count = k + 1;
	}
	/** Let the ground carry the path off down its slopes, by each point's age at `time`. */
	settleIntoGround(time) {
		const { drift, bands, gap, level } = STREAMLINE.ground;
		for (let k = 0; k < this.count; k++) {
			const worn = Math.min(1, this.age(k, time) / 2);
			const free = 1 - Math.min(1, this.strength[k]);
			const fallX = this.fallX[k];
			const fallY = this.fallY[k];
			const slid = drift * free * worn ** 1.5;
			this.x[k] = this.x[k] + fallX * slid;
			this.y[k] = this.y[k] + fallY * slid;
			const band = .5 + .5 * Math.cos(this.level[k] * bands * 2 * Math.PI);
			const sloped = Math.hypot(fallX, fallY);
			const kept = level + (gap + (1 - gap) * band * band - level) * sloped;
			this.left[k] = 1 - (1 - kept) * free * Math.min(1, worn * 1.5);
		}
	}
	/** Settle the path at `time` into the ground, round it, then find its normals and how much room each side has at every bend. */
	settle(time) {
		this.settleIntoGround(time);
		const { x, y, nx, ny, roomLeft, roomRight, back } = this;
		const last = this.count - 1;
		for (let pass = 0; pass < STREAMLINE.smoothing; pass++) {
			let px = x[0];
			let py = y[0];
			for (let k = 1; k < last; k++) {
				const cx = x[k];
				const cy = y[k];
				x[k] = (px + 2 * cx + x[k + 1]) / 4;
				y[k] = (py + 2 * cy + y[k + 1]) / 4;
				px = cx;
				py = cy;
			}
		}
		for (let k = 0; k <= last; k++) {
			const a = Math.max(0, k - 1);
			const b = Math.min(last, k + 1);
			const dx = x[a] - x[b];
			const dy = y[a] - y[b];
			const length = Math.hypot(dx, dy) || 1;
			nx[k] = -dy / length;
			ny[k] = dx / length;
		}
		for (let k = 0; k <= last; k++) {
			const a = Math.max(0, k - 1);
			const b = Math.min(last, k + 1);
			const run = Math.max(1e-6, back[b] - back[a]);
			const turn = nx[b] * ny[a] - ny[b] * nx[a];
			const room = STREAMLINE.innerShare * run / Math.max(1e-6, Math.abs(turn));
			roomLeft[k] = turn > 0 ? Math.min(WIDE_OPEN, room) : WIDE_OPEN;
			roomRight[k] = turn < 0 ? Math.min(WIDE_OPEN, room) : WIDE_OPEN;
		}
		this.easeRoom(roomLeft, last);
		this.easeRoom(roomRight, last);
	}
	/**
	* Spread each bend's room along the path: the least room within reach of a point, averaged
	* twice over half that reach, so a lane narrows into a bend and out of it with no notch and
	* never has more room than the bend allows.
	*/
	easeRoom(room, last) {
		const { easePoints } = STREAMLINE;
		const { scratch } = this;
		for (let k = 0; k <= last; k++) {
			let least = WIDE_OPEN;
			for (let n = Math.max(0, k - easePoints); n <= Math.min(last, k + easePoints); n++) least = Math.min(least, room[n]);
			scratch[k] = least;
		}
		average(scratch, room, last);
		average(room, scratch, last);
		for (let k = 0; k <= last; k++) room[k] = scratch[k];
	}
};
/** Fill `to` with `from` averaged over half a bend's easing either side of each point. */
function average(from, to, last) {
	const half = Math.floor(STREAMLINE.easePoints / 2);
	for (let k = 0; k <= last; k++) {
		let sum = 0;
		for (let n = k - half; n <= k + half; n++) sum += from[Math.max(0, Math.min(last, n))];
		to[k] = sum / (2 * half + 1);
	}
}
/** The knot of `lane` on `side` (+1 left, -1 right) at point `k` of the path at `time`. */
function laneKnot(path, k, lane, side, trail, time, charge, out) {
	const look = STREAMLINE;
	const { radius, young, old, hue } = trail;
	const age = path.age(k, time);
	const life = Math.max(0, 1 - age / look.lifeSeconds);
	const riding = path.strength[k];
	const wash = lane.cruise * floorPace(path.speed[k]);
	const strength = Math.max(riding, wash);
	const own = 1 - riding / Math.max(1e-6, strength);
	const pace = Math.min(look.fastShare, Math.max(look.slowShare, path.speed[k] / look.fullSpeed));
	const back = path.back[k];
	const end = path.back[path.count - 1];
	const cap = Math.min(1, Math.max(0, Math.min(back - lane.aft * radius, end - back) / look.capLength));
	const taper = cap * (2 - cap);
	const grow = Math.min(1, look.birthWidth + (1 - look.birthWidth) * age / look.fullAt);
	const half = lane.halfWidth * radius * grow * life ** .7 * (.75 + .25 * pace) * taper;
	const room = (side > 0 ? path.roomLeft[k] : path.roomRight[k]) - half;
	const reach = lane.offset * radius + lane.spread * age;
	const lateral = side * reach;
	out.nx = path.nx[k];
	out.ny = path.ny[k];
	out.x = path.x[k] + out.nx * lateral;
	out.y = path.y[k] + out.ny * lateral;
	out.halfWidth = half;
	out.heat = Math.max(0, 1 - age / look.hotSeconds) * strength * look.hot;
	const cooled = Math.min(1, age / (look.lifeSeconds * look.coolShare));
	const current = (c) => {
		const flow = young[c] + (old[c] - young[c]) * cooled;
		return flow + (hue[c] - flow) * own;
	};
	out.r = current(0);
	out.g = current(1);
	out.b = current(2);
	const shown = 1 + look.chargeGain * charge;
	const eased = Math.min(1, Math.max(0, (room / reach - 1) / (look.roomy - 1)));
	const open = eased * eased * (3 - 2 * eased);
	out.alpha = lane.alpha * life * strength * Math.max(pace, wash) * shown * taper * open * path.left[k];
	return out;
}
var StreamlineTrails = class {
	scale;
	trails = /* @__PURE__ */ new Map();
	path = new WakePath();
	generation = 0;
	/** `scale` is how large the terrain is drawn: 1 in the game, less in the Wiki media. */
	constructor(scale = 1) {
		this.scale = scale;
	}
	/**
	* Record where pilot `id` is this frame; strength 0..1 is how hard it rides the current, and
	* null means it flies no hull.
	*/
	record(id, time, strength, x, y, radius, color, floor) {
		let trail = this.trails.get(id);
		if (strength === null) {
			if (trail) {
				trail.joined = false;
				trail.ride(time, false);
				trail.seen = this.generation;
			}
			return;
		}
		if (!trail) {
			trail = new Trail(this.scale);
			this.trails.set(id, trail);
		}
		trail.seen = this.generation;
		trail.radius = radius;
		trail.hue = [
			color[0],
			color[1],
			color[2]
		];
		trail.cast = [
			floor[0],
			floor[1],
			floor[2]
		];
		streamlineColor(color, 0, trail.young);
		streamlineColor(color, 1, trail.old);
		trail.ride(time, strength >= STREAMLINE.chargeFrom);
		trail.push(time, Math.min(1, strength), x, y);
	}
	/** Seconds pilot `id` has ridden the current without a break. */
	ridden(id, time) {
		return this.trails.get(id)?.ridden(time) ?? 0;
	}
	/** The hull turned on the spot (a lock's snap onto its line): its next point begins a new wake. */
	cut(id) {
		const trail = this.trails.get(id);
		if (trail) trail.joined = false;
	}
	/**
	* Push every live wake as ribbons and floor light, then forget pilots gone for a
	* whole life. `still` (reduced motion) leaves the ground flat under them. The Wiki media scrolls its world under a fixed ship, so it
	* shifts the wakes by (`shiftX`, `shiftY`); the game passes none.
	*/
	emit(frame, still = false, shiftX = 0, shiftY = 0) {
		this.still = still;
		const time = frame.time;
		const ring = STREAMLINE.samples;
		for (const [id, trail] of this.trails) {
			if (trail.count === 0) {
				if (trail.seen !== this.generation) this.trails.delete(id);
				continue;
			}
			const d = trail.data;
			const path = this.path;
			let live = 0;
			path.count = 0;
			for (let n = 0; n < trail.count; n++) {
				const o = (trail.head - 1 - n + 2 * ring) % ring * STRIDE;
				const age = time - d[o];
				const flown = path.count > 0 ? this.newest - d[o + 5] : 0;
				if (age < 0 || Math.max(age, flown / STREAMLINE.longestSpeed) > 2) break;
				live += 1;
				const older = (trail.head - 2 - n + 2 * ring) % ring * STRIDE;
				if (d[o + 6] === 1 || n + 1 >= trail.count) {
					this.ribbons(frame, trail, shiftX, shiftY);
					path.count = 0;
					continue;
				}
				this.follow(d, o, older);
			}
			this.ribbons(frame, trail, shiftX, shiftY);
			trail.count = live;
		}
		this.generation += 1;
	}
	/**
	* Add the path from sample `a` back to the older sample `b`: one point wherever the distance
	* flown crosses a multiple of the spacing, so points stay put in the world as the wake grows.
	*/
	follow(d, a, b) {
		const { path } = this;
		const newest = d[a + 5];
		const oldest = d[b + 5];
		if (path.count === 0) {
			this.newest = newest;
			path.add(d, a, b, 0, 0);
		}
		const run = newest - oldest;
		if (run < 1e-6) return;
		const { spacing, points } = STREAMLINE;
		for (let at = Math.ceil(newest / spacing - 1) * spacing; at >= oldest && path.count < points; at -= spacing) {
			const back = this.newest - at;
			if (back > path.back[path.count - 1] + spacing * .3) path.add(d, a, b, (newest - at) / run, back);
		}
	}
	still = false;
	surge = new WakeSurge();
	/** Distance flown at the newest point of the wake being followed. */
	newest = 0;
	/** Smooth the gathered path and push its pressure wave, ribbons and floor lights. */
	ribbons(frame, trail, shiftX, shiftY) {
		const { path } = this;
		if (path.count < 4) return;
		const time = frame.time;
		path.settle(time);
		const charge = trail.charge(time);
		this.surge.begin();
		for (let k = 1; k < path.count; k++) {
			const x = path.x[k] + shiftX;
			const y = path.y[k] + shiftY;
			const newerAge = path.age(k - 1, time);
			const age = path.age(k, time);
			for (const lit of STREAMLINE.lightAges) {
				const riding = path.strength[k];
				const strength = Math.max(riding, floorPace(path.speed[k]));
				if (strength > .05 && newerAge < lit && age >= lit) {
					const wake = FLOOR_LIGHT.wake;
					pushFloorLight(frame, x, y, {
						color: riding > .5 ? trail.old : trail.cast,
						reach: wake.reach,
						intensity: wake.intensity * (1 - lit / 2) * strength
					});
				}
			}
			this.pressure(frame, trail, k, age, x, y);
			if (newerAge > STREAMLINE.lifeSeconds || !frame.isVisible(x, y, trail.radius * 4)) continue;
			for (const lane of STREAMLINE.lanes) for (let side = -1; side <= 1; side += 2) {
				laneKnot(path, k - 1, lane, side, trail, time, charge, knotA);
				laneKnot(path, k, lane, side, trail, time, charge, knotB);
				if (knotA.alpha > .004 || knotB.alpha > .004) {
					knotA.x += shiftX;
					knotA.y += shiftY;
					knotB.x += shiftX;
					knotB.y += shiftY;
					pushRibbonCurve(frame, knotA, knotB);
				}
			}
		}
	}
	/** The swell the hull left at point `k` of its path, with a cross wave every so far flown. */
	pressure(frame, trail, k, age, x, y) {
		const { path } = this;
		const waves = (at) => Math.floor((this.newest - path.back[at]) / WAKE_CROSS_EVERY);
		const cross = waves(k - 1) !== waves(k);
		if (k % 2 === 1 && !cross) return;
		wakePoint.x = x;
		wakePoint.y = y;
		wakePoint.nx = path.nx[k];
		wakePoint.ny = path.ny[k];
		wakePoint.age = age;
		wakePoint.speed = path.speed[k];
		wakePoint.radius = trail.radius;
		wakePoint.left = path.left[k];
		this.surge.add(frame, wakePoint, trail.hue, cross, this.still);
	}
	clear() {
		this.trails.clear();
	}
};

/**
* Streamlines: while a hull runs along the contours, light streams back from it down the very
* lines beside it, bending as each one bends, so the whole flank of the slope reads as flowing.
* A streamline leaves abreast of the hull, is fullest a little behind it and tapers to nothing, and gleams
* run back along it. It reaches no farther back than the ride began and never leaves its line,
* so none of them cross. The farther a line lies from the hull, the fainter and thinner its light,
* and the later in the ride it lights, so the flow opens outward from the hull.
*/
/** World units per second at full cruise. */
var CRUISE = SHIP.MAX_VELOCITY * GAME.FPS;
var STREAK = {
	/** The lines that carry one, in levels from the hull's own: hairlines lie at the halves. */
	lines: [
		-3,
		-2.5,
		-2,
		-1.5,
		-1,
		-.5,
		.5,
		1,
		1.5,
		2,
		2.5,
		3
	],
	/** Lines nearer than `least` or farther than `most` (world units) from the hull carry none. */
	least: 14,
	most: 270,
	/**
	* Speed shows in three clear steps: drifting, at cruise and on the current. Each is a streak
	* longer (`seconds` of flight behind the hull), on lines farther out (world units) and brighter
	* than the last; `from` is the share of full cruise a step begins at and has fully come in at.
	*/
	steps: [
		{
			from: [.12, .3],
			seconds: .2,
			most: 75,
			alpha: .24
		},
		{
			from: [.62, .88],
			seconds: .5,
			most: 165,
			alpha: .62
		},
		{
			from: null,
			seconds: .85,
			most: 270,
			alpha: 1.1
		}
	],
	/** The far lines' streaks have this share of the near ones' length; each is fullest this far down it. */
	farShare: .45,
	crest: .16,
	step: 12,
	/**
	* How fast the flow opens outward over the lines (world units per second), and how long a line
	* takes to light once it has reached it, so none shows first as a loose tick.
	*/
	openSpeed: 240,
	lightSeconds: .4,
	/** How far it has cooled from ice white to violet abreast of the hull and at its tail. */
	coolFrom: .45,
	coolTo: 1,
	/** Half width (world units), and how far off its line, toward the hull, it runs. */
	halfWidth: 2.7,
	inset: 2.5,
	/** Gleams run back along it, one this often (seconds), this long (world units) and this much brighter. */
	gleamSeconds: .32,
	gleamLength: 26,
	gleam: .7,
	/** A line must run this nearly along the flight (cosine) to carry one, and carries it fully at `fully`. */
	along: .82,
	fully: .97
};
/** How long, how far out and how bright streaks run now. */
var pace = {
	seconds: 0,
	most: 0,
	alpha: 0
};
/** Set `pace` for a hull at `cruise` of its cruise speed, 0..1 of a full ride on the current. */
function setPace(cruise, riding) {
	pace.seconds = 0;
	pace.most = 0;
	pace.alpha = 0;
	for (const { from, seconds, most, alpha } of STREAK.steps) {
		const in01 = from === null ? riding : (cruise - from[0]) / (from[1] - from[0]);
		const t = Math.min(1, Math.max(0, in01));
		const share = t * t * (3 - 2 * t);
		pace.seconds += (seconds - pace.seconds) * share;
		pace.most += (most - pace.most) * share;
		pace.alpha += (alpha - pace.alpha) * share;
	}
}
var knots = [ribbonKnot(), ribbonKnot()];
var RailStreaks = class {
	rail = new LockedRail();
	point = {
		x: 0,
		y: 0,
		tx: 1,
		ty: 0
	};
	surface = {
		height: 0,
		slopeX: 0,
		slopeY: 0
	};
	fresh = [
		0,
		0,
		0
	];
	cooled = [
		0,
		0,
		0
	];
	/**
	* Add the streaks round a hull at `velocity` (world units per second), `riding` 0..1 of a full
	* ride that has lasted `ridden` seconds, flown by the pilot of `color`.
	*/
	emit(frame, { x, y }, velocity, riding, ridden, color) {
		const speed = Math.hypot(velocity.x, velocity.y);
		setPace(speed / CRUISE, 0);
		const plain = pace.seconds;
		setPace(speed / CRUISE, riding);
		if (pace.alpha < .02 || speed < 1 || !frame.isVisible(x, y, STREAK.most)) return;
		const { height } = sampleSurface(getTerrainField(), x, y, this.surface);
		const own = Math.round(height / TERRAIN.CONTOUR_INTERVAL * 2) / 2;
		streamlineColor(color, STREAK.coolFrom, this.fresh);
		streamlineColor(color, STREAK.coolTo, this.cooled);
		const current = Math.min(1, riding);
		for (const c of [
			0,
			1,
			2
		]) {
			this.fresh[c] = color[c] + (this.fresh[c] - color[c]) * current;
			this.cooled[c] = color[c] + (this.cooled[c] - color[c]) * current;
		}
		for (const offset of STREAK.lines) {
			const level = own + offset;
			if (!this.rail.locate(frame.contours, level, x, y)) continue;
			const { tangent } = this.rail;
			const away = Math.hypot(tangent.x - x, tangent.y - y);
			const heading = (velocity.x * tangent.tx + velocity.y * tangent.ty) / speed;
			const opened = ridden - away / STREAK.openSpeed;
			const lit = Math.max(plain, Math.min(opened, pace.seconds));
			const combed = (Math.abs(heading) - STREAK.along) / (STREAK.fully - STREAK.along);
			if (away < STREAK.least || away > pace.most || combed <= 0 || lit <= 0) continue;
			const near = 1 - away / pace.most;
			const risen = Math.min(1, lit / Math.min(STREAK.lightSeconds, pace.seconds)) ** 2;
			const peak = pace.alpha * Math.min(1, combed) * near * risen;
			const reach = speed * lit * (STREAK.farShare + (1 - STREAK.farShare) * near);
			this.streak(frame, x, y, level, heading < 0 ? -1 : 1, reach, peak, near, speed);
		}
	}
	/** One streamline: from abreast of the hull back along its line, `way` being the way of flight. */
	streak(frame, x, y, level, way, length, peak, near, speed) {
		const { point, fresh, cooled } = this;
		const { tangent } = this.rail;
		const count = Math.ceil(length / STREAK.step);
		if (count < 2) return;
		const side = (x - tangent.x) * -tangent.ty + (y - tangent.y) * tangent.tx < 0 ? -1 : 1;
		const spacing = speed * STREAK.gleamSeconds;
		const beat = frame.time / STREAK.gleamSeconds + level * .37;
		const run = (beat - Math.floor(beat)) * spacing;
		let [from, to] = knots;
		for (let n = 0; n <= count; n++) {
			const t = n / count;
			const s = length * t;
			if (!this.rail.pointAt(-way * s, point)) break;
			to.x = point.x - point.ty * side * STREAK.inset;
			to.y = point.y + point.tx * side * STREAK.inset;
			to.nx = point.ty * way;
			to.ny = -point.tx * way;
			const swell = t < STREAK.crest ? t / STREAK.crest : 1 - (t - STREAK.crest) / (1 - STREAK.crest);
			const full = swell * swell * (3 - 2 * swell);
			const off = s - run - Math.round((s - run) / spacing) * spacing;
			const gleam = 1 + STREAK.gleam * Math.exp(-((off / STREAK.gleamLength) ** 2));
			to.halfWidth = STREAK.halfWidth * (.55 + .45 * near) * (.2 + .8 * full);
			to.heat = 0;
			to.r = fresh[0] + (cooled[0] - fresh[0]) * t;
			to.g = fresh[1] + (cooled[1] - fresh[1]) * t;
			to.b = fresh[2] + (cooled[2] - fresh[2]) * t;
			to.alpha = peak * full * gleam;
			if (n > 0 && (from.alpha > .004 || to.alpha > .004)) pushRibbonCurve(frame, from, to);
			[from, to] = [to, from];
		}
	}
};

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
	/** The tip starts this far (radians) into its cycle, so the first frame already shows it. */
	tipLead: .9,
	/** Share of the punch the body is knocked back by, and then swings through. */
	knock: .96,
	/** A pulse is forgotten after this long. */
	lifeMs: 900,
	/** Wobble cycle of a reference-size rock and its decay: a sharp shove, then two or three swings. */
	periodMs: 150,
	decayMs: 170,
	/** Peak tip and wrench (radians), press and scale punch of a full-strength hit on a reference-size rock. */
	tip: .34,
	wrench: .17,
	squash: .15,
	punch: .11,
	/** No blow presses or punches a rock past these. */
	mostSquash: .2,
	mostPunch: .15,
	/** Smaller rocks rock harder and faster: amplitude and pace follow reference / radius, clamped. */
	referenceRadius: 30,
	minScale: .85,
	maxScale: 1.5,
	/** Knocks lighter than a full laser chip: speed change (px per tick) for full strength. */
	impactFullSpeed: .6,
	impactMinStrength: .35,
	impactFlash: 1,
	/** A contact this close to a rock's hit circle belongs to it. */
	contactSlack: 6
};
var PENDING_LIMIT = 48;
var RockPulses = class {
	pulses = /* @__PURE__ */ new Map();
	pendingImpacts = [];
	lastFrameMs = 0;
	/**
	* A blow landed on `rock` at world point `at` with 0..1 `strength`; it starts
	* on the next frame drawn. Returns the body direction of the blow.
	*/
	strike(rock, at, strength = 1, flash = 1, scorch = 1) {
		const dx = at.x - rock.position.x;
		const dy = at.y - rock.position.y;
		const length = Math.hypot(dx, dy);
		const ux = length > 1e-6 ? dx / length : 1;
		const uy = length > 1e-6 ? dy / length : 0;
		const previous = this.pulses.get(rock.id);
		const carried = previous ? previous.startedAt === null ? previous.flash : this.flashAt(previous, this.lastFrameMs) : 0;
		const hit = unturned(rockTurn(rock), ux, uy, 0);
		const pulse = {
			startedAt: null,
			hit,
			way: hit[0] * hit[1] < 0 ? -1 : 1,
			pushX: -ux,
			pushY: -uy,
			strength: Math.min(1, Math.max(strength, carried)),
			flash: Math.min(1, Math.max(flash * strength, carried)),
			scorch
		};
		this.pulses.set(rock.id, pulse);
		return pulse.hit;
	}
	/** Physical contacts near this pilot: each knocks the rocks it touched once they are in view. */
	noteImpacts(impacts) {
		for (const impact of impacts) {
			if (this.pendingImpacts.length >= PENDING_LIMIT) return;
			if (impact.meteor || !impact.kinds.includes("rock")) continue;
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
		out.tip = 0;
		out.wrench = 0;
		out.squash = 0;
		out.punch = 0;
		out.knockX = 0;
		out.knockY = 0;
		const pulse = this.pulses.get(rock.id);
		if (!pulse || pulse.startedAt === null) return out;
		const age = nowMs - pulse.startedAt;
		if (age >= ROCK_WOBBLE.lifeMs || age < 0) return out;
		out.hit = pulse.hit;
		out.pushX = pulse.pushX;
		out.pushY = pulse.pushY;
		out.flash = this.flashAt(pulse, nowMs);
		out.scorch = pulse.scorch * Math.max(0, 1 - age / ROCK_LIGHT.scorchMs);
		if (still) return out;
		const scale = Math.min(ROCK_WOBBLE.maxScale, Math.max(ROCK_WOBBLE.minScale, ROCK_WOBBLE.referenceRadius / Math.max(rock.r, 1)));
		const envelope = Math.exp(-age / ROCK_WOBBLE.decayMs) * pulse.strength * scale;
		const phase = age / (ROCK_WOBBLE.periodMs / Math.sqrt(scale)) * Math.PI * 2;
		out.tip = ROCK_WOBBLE.tip * envelope * Math.sin(phase + ROCK_WOBBLE.tipLead);
		const press = .5 + .5 * Math.cos(phase);
		out.wrench = pulse.way * ROCK_WOBBLE.wrench * envelope * Math.cos(phase * .8);
		out.squash = Math.min(ROCK_WOBBLE.mostSquash, ROCK_WOBBLE.squash * envelope * press);
		out.punch = Math.min(ROCK_WOBBLE.mostPunch, ROCK_WOBBLE.punch * envelope);
		const knock = out.punch * ROCK_WOBBLE.knock * Math.cos(phase);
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
	return rock.mirror ? rockForms.mirror(rock.seed, rock.mirror) : rockForms.rock(rock.seed, rockMineralId(rock.material), rockWearStage(rock.damage), rockFault(rock.seed, rock.struck));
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
	let turn = rollTurn(rock.seed, rock.angle, rock.mirror !== void 0);
	if (pose && pose.tip !== 0 && !rock.mirror) {
		turn = turnBoth(turnAbout([
			-pose.pushY,
			pose.pushX,
			0
		], pose.tip), turn);
		turn = turnBoth(turnAbout([
			0,
			0,
			1
		], pose.wrench), turn);
	}
	rockForms.face(form, turn, size);
	const hit = pose && (flash > 0 || scorch > 0) ? surfacePoint(form, turn, pose.hit) : null;
	pushRock(frame, rock.x, rock.y, size, turn, {
		form,
		mineral,
		seed: rock.seed,
		glow: core + (rock.surge ? .35 : 0),
		lift: ROCK_LIFT.min + ROCK_LIFT.range * Math.min(1, rock.size / ROCK_LIFT.fullRadius),
		damage: rock.damage,
		flash: hit ? flash : 0,
		scorch: hit ? scorch : 0,
		...hit ? { hit } : {},
		squash: pose?.squash ?? 0,
		heat: rock.heat ?? 0,
		...rock.struck ? { struck: rock.struck } : {},
		alpha: rock.alpha ?? 1
	});
}
/** A blow lands this far inside the outline. */
var HIT_INSET = .05;
/** Where body direction `way` comes out of the drawn rock, in view axes; null once it has rolled out of sight. */
function surfacePoint(form, turn, way) {
	const [x, y, z] = turned(turn, way[0], way[1], way[2]);
	const flat = Math.hypot(x, y);
	if (z < -.5 || flat < .001) return null;
	const reach = rockForms.reach(form, Math.atan2(y, x)) - HIT_INSET;
	const at = [x / flat * reach, y / flat * reach];
	return [...at, sampleRock(rockForms.form(form), at[0], at[1]).height];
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
	* Mixed sizes, as shares of the parent's radius: its big pieces (`SHARD_THROW`), then a
	* `mediumShare` of the rest medium, the remainder small. Never below `floor` world units,
	* and a rock smaller than `burstsAs` throws pieces cut from one that large.
	*/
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
	hotSeconds: .7,
	/** Fraction of its life after which a shard shrinks away to nothing, cold; it never turns see-through. */
	shrinkFrom: .5,
	/** A shard that meets a neighbouring rock bounces off with this share of its speed. */
	bounce: .55,
	/** Speeds under this (world units per second) carry a shard into no bounce worth drawing. */
	bounceSpeed: 25,
	/** A big chunk crumbles into this many crumbs, this share of its size, and a puff of dust. */
	crumbs: 9,
	crumb: [.16, .46],
	/** Hot motes a chunk or middling shard leaves along its path, and the seconds they span. */
	trail: 9,
	trailSeconds: .34,
	trailLife: .3,
	/** Shards start this high over the floor (in their radius) and sink to `liftEnd`. */
	liftStart: .45,
	liftEnd: .1
};
var COARSE = {
	chunks: 3,
	chunk: [.36, .5],
	kick: .85,
	heat: .5,
	stray: .8
};
var SHARD_THROW = {
	[ROCK_MINERAL.plain]: COARSE,
	[ROCK_MINERAL.ice]: {
		chunks: 2,
		chunk: [.5, .58],
		kick: 1,
		heat: .45,
		stray: .2
	},
	[ROCK_MINERAL.metal]: {
		chunks: 3,
		chunk: [.42, .54],
		kick: .8,
		heat: .95,
		stray: .8
	},
	[ROCK_MINERAL.rubble]: {
		chunks: 5,
		chunk: [.3, .44],
		kick: .55,
		heat: .6,
		stray: 1.6
	},
	[ROCK_MINERAL.crystal]: {
		chunks: 5,
		chunk: [.26, .44],
		kick: 1.25,
		heat: .5,
		stray: 1.4
	},
	[ROCK_MINERAL.slag]: COARSE
};
/** Chips a laser or a knock breaks off the struck face: tiny, quick, gone in a second. */
var ROCK_CHIP = {
	sizeMin: .05,
	sizeMax: .09,
	floor: 1.4,
	kickMin: 90,
	kickMax: 290,
	/** Radians either side of the face's normal. */
	spread: .7,
	lifeMin: .6,
	lifeMax: 1.15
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
	* chunks fly slowest and live longest, the first of them along `part` (radians).
	*/
	shatter(rock, part, time, lead, obstacles, particles) {
		const count = Math.min(ROCK_SHARD.max, ROCK_SHARD.min + Math.floor(rock.size / ROCK_SHARD.perCount));
		const way = SHARD_THROW[rock.mineral];
		const mediumUntil = way.chunks + Math.round((count - way.chunks) * ROCK_SHARD.mediumShare);
		for (let i = 0; i < count; i++) {
			const range = i < way.chunks ? way.chunk : i < mediumUntil ? ROCK_SHARD.medium : ROCK_SHARD.small;
			const share = range[0] + (range[1] - range[0]) * this.random();
			const size = Math.max(ROCK_SHARD.floor, burstRadius(rock.size) * share);
			const chunk = i < way.chunks;
			const direction = chunk ? part + (i + way.stray * (this.random() - .5)) / way.chunks * Math.PI * 2 : this.random() * Math.PI * 2;
			const reach = rock.size * (chunk ? .45 : .75 * Math.sqrt(this.random()));
			const nimble = 1.25 - share * 1.6;
			const kick = (ROCK_SHARD.kickMin + (ROCK_SHARD.kickMax - ROCK_SHARD.kickMin) * this.random() ** 1.4) * nimble * way.kick;
			const life = i < way.chunks ? ROCK_SHARD.chunkLife : i < mediumUntil ? ROCK_SHARD.mediumLife : ROCK_SHARD.smallLife;
			this.spawn(rock, time - lead * (.5 + .5 * this.random()), direction, reach, kick, size, way.heat, {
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
			this.spawn(from, frame.time, angle, size * (.1 + .6 * this.random()), 6 + 70 * this.random() ** 2, size * share, 0, ROCK_FLAKE);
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
				a: .6,
				kind: PARTICLE_KIND.dust,
				drag: 1.4,
				seed: this.random()
			});
		}
	}
	/** The chunk damage knocked out of a rock, tumbling off along `direction` (radians) from (x, y). */
	chunk(rock, direction, time, lead) {
		this.spawn(rock, time - lead * .5, direction, 0, 70, rock.size * .34, .55, ROCK_CHUNK);
		for (let i = 0; i < 4; i++) {
			const aside = direction + (this.random() - .5) * 1.6;
			const size = Math.max(ROCK_CHIP.floor, rock.size * (.08 + .08 * this.random()));
			this.spawn(rock, time - lead * .5, aside, 0, 90 + 120 * this.random(), size, .55, ROCK_CHIP);
		}
	}
	/** Chips a laser knocked off the face whose outward normal is (nx, ny), at the contact point `rock.x, rock.y`. */
	chip(rock, nx, ny, time, lead, count) {
		const facing = Math.atan2(ny, nx);
		for (let i = 0; i < count; i++) {
			const direction = facing + (this.random() - .5) * 2 * ROCK_CHIP.spread;
			const size = Math.max(ROCK_CHIP.floor, rock.size * (ROCK_CHIP.sizeMin + (ROCK_CHIP.sizeMax - ROCK_CHIP.sizeMin) * this.random()));
			const kick = ROCK_CHIP.kickMin + (ROCK_CHIP.kickMax - ROCK_CHIP.kickMin) * this.random();
			this.spawn(rock, time - lead * (.5 + .5 * this.random()), direction, 0, kick, size, .55, ROCK_CHIP);
		}
	}
	/** A flake chipped off a failing rock's rim at effects time `time`. */
	flake(rock, time) {
		const direction = this.random() * Math.PI * 2;
		const size = Math.max(ROCK_FLAKE.floor, rock.size * (ROCK_FLAKE.sizeMin + (ROCK_FLAKE.sizeMax - ROCK_FLAKE.sizeMin) * this.random()));
		const kick = ROCK_FLAKE.kickMin + (ROCK_FLAKE.kickMax - ROCK_FLAKE.kickMin) * this.random();
		this.spawn(rock, time, direction, rock.size * .85, kick, size, 0, ROCK_FLAKE);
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
			const size = d[o + 8] * (d[o + 16] === 1 ? 1 - .3 * waning * waning : 1 - waning * waning);
			if (!frame.isVisible(x, y, size)) continue;
			const angle = particlePositionAt(d[o + 4], d[o + 5], ROCK_SHARD.drag, age);
			const mineral = d[o + 9];
			const hot = d[o + 12];
			const heat = hot > 0 ? Math.max(0, 1 - (age + flown) / ROCK_SHARD.hotSeconds) ** 2 * hot : 0;
			pushRock(frame, x, y, size, rollTurn(d[o + 10], angle), {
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
	spawn(rock, time, direction, reach, kick, size, heat, lives) {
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
		d[o + 10] = (rock.seed * 31 + index * 7 + 1) % 2 ** 24;
		d[o + 11] = Math.floor(8 * this.random());
		d[o + 12] = heat;
		d[o + 13] = heat > 0 ? .7 : .35;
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
* visual hit-stop, then a shatter into shards of its own mineral out of a heap
* of lit puffs (`puffs.ts`) that swell, part and burn down to its own smoke,
* mist or dust, with sparks, lingering embers and a ring. Two rocks that break
* against each other go up in one blast.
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
/** Torn metal burns deep orange, so its gold shards stand out of the fire. */
var METAL_FIRE = [
	1,
	.36,
	.06
];
/** Ice goes up as a pale blue mist: its own cyan in shade would turn sea green. */
var FROST = [
	.6,
	1.08,
	1.3
];
var VAPOUR$1 = [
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
/** Lights thrown by blows and breaks: reach past the rock's radius, brightness (`floor`: the share of it on the floor) and life. */
var BLOW_LIGHT = {
	hit: {
		reach: 90,
		reachPerRadius: 1.8,
		intensity: 1.3,
		floor: .9,
		lifeMs: 170
	},
	knock: {
		reach: 120,
		reachPerRadius: 1.6,
		intensity: 1.7,
		floor: .9,
		lifeMs: 320
	},
	break: {
		reach: 230,
		reachPerRadius: 4.2,
		intensity: 2.7,
		floor: 1.6,
		lifeMs: 1500
	}
};
/** A thrown light is white this long, falls from its flash this fast, then burns on at this share of it. */
var BLOW_COOL = {
	whiteMs: 45,
	fallMs: 220,
	low: .72
};
var BURST_LOOK = {
	[ROCK_MINERAL.plain]: {
		fire: .3,
		dust: .8,
		pure: .6,
		sparks: .7,
		embers: .6,
		blaze: 1.8,
		pace: .8,
		hot: .2,
		ring: .4,
		cleaves: false,
		pops: 0,
		glints: 0
	},
	[ROCK_MINERAL.ice]: {
		fire: .4,
		dust: .7,
		pure: 1,
		sparks: .7,
		embers: 1.5,
		blaze: 2.05,
		pace: 1,
		hot: .1,
		ring: .5,
		cleaves: true,
		pops: 0,
		glints: 34
	},
	[ROCK_MINERAL.metal]: {
		fire: 1,
		dust: .75,
		pure: .2,
		sparks: 1.1,
		embers: 2,
		blaze: 2.45,
		pace: 1.3,
		hot: .3,
		ring: .3,
		cleaves: false,
		pops: 0,
		glints: 0
	},
	[ROCK_MINERAL.rubble]: {
		fire: .4,
		dust: .9,
		pure: .24,
		sparks: .5,
		embers: 2.4,
		blaze: 2.5,
		pace: .6,
		hot: .3,
		ring: 0,
		cleaves: false,
		pops: 0,
		glints: 0
	},
	[ROCK_MINERAL.crystal]: {
		fire: .45,
		dust: .6,
		pure: .95,
		sparks: .8,
		embers: 1,
		blaze: 2.05,
		pace: 1,
		hot: .1,
		ring: .45,
		cleaves: false,
		pops: 5,
		glints: 44
	},
	[ROCK_MINERAL.slag]: {
		fire: 1,
		dust: 1,
		pure: .4,
		sparks: .6,
		embers: 2,
		blaze: 2.5,
		pace: .7,
		hot: .4,
		ring: 0,
		cleaves: false,
		pops: 0,
		glints: 0
	}
};
/**
* Seconds a puff of a break's cloud lives at most, longer for a bigger rock, and how many there are. Past
* `heldFrom` world units of radius it reaches up to `heldIn` less far, so a giant's stays on its own ground.
*/
var CLOUD = {
	life: 1.5,
	lifePerRadius: .006,
	longest: 2.1,
	puffs: 13,
	puffsPerRadius: .13,
	most: 30,
	/** Damping per second: they burst out and hang. */
	drag: 3.4,
	heldFrom: 45,
	heldIn: .35,
	/** How much less far the biggest of them go. */
	stays: .35
};
/** Seconds between a crystal's pops. */
var POP_GAP = .045;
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
/** A mineral's identity lifted `share` toward white. */
function lifted(identity, share) {
	return mixed(identity, [
		1,
		1,
		1
	], share);
}
function mixed(from, to, share) {
	return [
		from[0] + (to[0] - from[0]) * share,
		from[1] + (to[1] - from[1]) * share,
		from[2] + (to[2] - from[2]) * share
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
/** Dust ground off a mineral: `share` of it in the mineral's color, warmed toward its own light. Gold leaves only smoke. */
function dustOf(surface, share) {
	if (surface === rockSurface(ROCK_MINERAL.ice)) return mixed(SMOKE, FROST, share);
	if (surface === rockSurface(ROCK_MINERAL.metal)) return SMOKE;
	const pure = saturated(surface.identity);
	const own = [
		0,
		0,
		0
	];
	for (const c of [
		0,
		1,
		2
	]) own[c] = pure[c] * 1.1 + surface.veinColor[c] * .4;
	return mixed(SMOKE, own, share);
}
/** The color a broken rock's fire burns in. */
function fireOf(mineral) {
	if (mineral === ROCK_MINERAL.metal) return METAL_FIRE;
	return mineral === ROCK_MINERAL.ice ? FROST : lifted(rockSurface(mineral).veinColor, .05);
}
function glowOf(mineral) {
	return lifted(saturated(rockSurface(mineral).identity), .2);
}
/** Whether two rocks broke against each other. */
function together(a, b) {
	return Math.hypot(a.x - b.x, a.y - b.y) < (a.size + b.size) * 1.25;
}
function blastOf(rocks) {
	const mass = rocks.reduce((sum, { size }) => sum + size ** 2, 0);
	const mean = (of) => rocks.reduce((sum, rock) => sum + of(rock) * rock.size ** 2, 0) / mass;
	const [first, ...rest] = rocks;
	return {
		x: mean(({ x }) => x),
		y: mean(({ y }) => y),
		vx: mean(({ vx }) => vx),
		vy: mean(({ vy }) => vy),
		r: burstRadius(Math.sqrt(mass)) * (rest.length > 0 ? 1.4 : 1),
		minerals: [first.mineral, ...rest.map(({ mineral }) => mineral)]
	};
}
var RockEffects = class {
	random;
	pulses = new RockPulses();
	shards;
	pose = {
		flash: 0,
		scorch: 0,
		tip: 0,
		wrench: 0,
		squash: 0,
		punch: 0,
		hit: [
			1,
			0,
			0
		],
		pushX: 0,
		pushY: 0,
		knockX: 0,
		knockY: 0
	};
	breaking = [];
	/** Those that go off this frame. */
	bursting = [];
	/** Recent breaks, to tell a fragment the server spawned from a rock entering view. */
	recentBreaks = [];
	/** Rocks created in the last moments, and when each arrived. */
	born = /* @__PURE__ */ new Map();
	/** Where each rock was first struck (body direction): its fissures open there. */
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
				seed: hashId(roid.id)
			},
			material: roid.material,
			mirror: mirrorOf(roid),
			damage: damageOf(roid),
			struck,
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
		const seed = hashId(roid.id);
		const mirror = mirrorOf(roid);
		const form = mineralRockForm({
			seed,
			material: roid.material,
			damage: damageOf(roid),
			struck,
			...mirror ? { mirror } : {}
		});
		const dx = at.x - roid.position.x;
		const dy = at.y - roid.position.y;
		rockForms.face(form, rockTurn(roid), roid.r);
		const reach = roid.r * rockForms.reach(form, Math.atan2(dy, dx));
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
			floor: look.floor,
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
			const age = nowMs - light.bornMs;
			const left = 1 - age / light.lifeMs;
			if (left <= 0) continue;
			this.lights[kept++] = light;
			const white = Math.exp(-age / BLOW_COOL.whiteMs);
			const color = lifted(light.color, .7 * white);
			const low = BLOW_COOL.low + (1 - BLOW_COOL.low) * Math.exp(-age / BLOW_COOL.fallMs);
			const intensity = light.intensity * left * low;
			pushBurstLight(frame, light.x, light.y, light.reach, intensity, color);
			const reach = light.reach * 1.25;
			const floor = {
				color: light.color,
				reach,
				intensity: intensity * light.floor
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
				strength: Math.min(1.3, Math.max(.55, impact.speed / .6))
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
		rockForms.beginFrame();
		const latchNow = performance.now();
		this.pulses.beginFrame(roids, nowMs);
		this.forget(nowMs);
		const pose = this.pose;
		const still = !cameraMotionAllowed();
		const seconds = dtMs / 1e3;
		for (const roid of roids) {
			if (!(canDrawAsteroid(roid) && isAsteroidLit(roid))) continue;
			const seed = hashId(roid.id);
			const mirror = mirrorOf(roid);
			if (!frame.isVisible(roid.position.x, roid.position.y, roid.r)) {
				if (!mirror) rockForms.prepare(seed, rockMineralId(roid.material));
				continue;
			}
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
			const struck = this.struck.get(roid.id);
			emitMineralRock(frame, {
				x: roid.position.x + kick + pose.knockX * roid.r,
				y: roid.position.y + kick * .35 + pose.knockY * roid.r,
				size: roid.r,
				angle: roid.angle,
				seed,
				material: roid.material,
				damage,
				surge: roid.surge === true,
				nowMs,
				pose,
				heat,
				...struck ? { struck } : {},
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
	/** Damage opened a new bite in the rock: the chunk that sat there tumbles away, in dust where the mineral has any. */
	loseChunks(frame, roid, seed, damage, struck) {
		const stage = rockWearStage(damage);
		const before = this.stages.get(roid.id);
		if (before === stage) return;
		if (this.stages.size >= 512) this.stages.clear();
		this.stages.set(roid.id, stage);
		if (before === void 0) return;
		const fault = rockFault(seed, struck);
		const turn = rockTurn(roid);
		for (let bite = before; bite < stage; bite++) {
			const [bx, by] = turned(turn, ...rockBite(seed, bite, fault));
			const angle = Math.atan2(by, bx);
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
		const [hx, hy] = turned(rockTurn(roid), ...pose.hit);
		const toward = Math.atan2(hy, hx);
		const surface = rockSurface(rockMineralId(roid.material));
		const power = Math.min(1.8, Math.max(.8, Math.sqrt(roid.r / 28)));
		const { dust } = BURST_LOOK[rockMineralId(roid.material)];
		const puff = this.random() < PIT_VENT.dustRate * dust * pose.scorch * seconds;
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
			this.particle(frame, PARTICLE_KIND.dust, x, y, vx + ux * speed, vy + uy * speed, .8 + .5 * this.random(), 5 * power, (15 + 8 * this.random()) * power, dustOf(surface, .75), surface === rockSurface(ROCK_MINERAL.metal) ? .3 : .6, 1.3, 0);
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
			this.particle(frame, PARTICLE_KIND.smoke, roid.position.x + Math.cos(angle) * at, roid.position.y + Math.sin(angle) * at, rock.vx + Math.cos(angle) * 14, rock.vy + Math.sin(angle) * 14 - 18, .9 + this.random() * .6, roid.r * .18, roid.r * .55, icy ? VAPOUR$1 : dustOf(mineralLook(roid.material), .2), icy ? .32 : .42, 1.2, 0);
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
	* Rocks that broke against each other go up together, in one blast.
	*/
	holdBreaks(frame, roids, nowMs, dtMs) {
		const hold = rockBreakHoldMs(dtMs);
		const bursting = this.bursting;
		bursting.length = 0;
		for (const entry of this.breaking) {
			entry.heldFrom ??= nowMs;
			if (nowMs - entry.heldFrom >= hold) bursting.push(entry);
		}
		for (const entry of this.breaking) if (!bursting.includes(entry) && bursting.some((other) => together(entry.rock, other.rock))) bursting.push(entry);
		let kept = 0;
		for (const entry of this.breaking) {
			if (bursting.includes(entry)) {
				entry.record.burstMs = nowMs;
				continue;
			}
			this.breaking[kept++] = entry;
			const { rock } = entry;
			const given = (nowMs - (entry.heldFrom ?? nowMs)) / hold;
			if (frame.isVisible(rock.x, rock.y, rock.size)) emitMineralRock(frame, {
				x: rock.x,
				y: rock.y,
				size: rock.size * (1 - .03 * given),
				angle: rock.angle,
				seed: rock.seed,
				material: entry.material,
				damage: Math.max(entry.damage, .95),
				surge: false,
				nowMs,
				heat: .3 + .55 * given,
				...entry.struck ? { struck: entry.struck } : {},
				...entry.mirror ? { mirror: entry.mirror } : {}
			});
		}
		this.breaking.length = kept;
		while (bursting.length > 0) {
			const { rock } = bursting.shift();
			const at = bursting.findIndex((other) => together(rock, other.rock));
			const partner = at < 0 ? void 0 : bursting.splice(at, 1)[0]?.rock;
			if (frame.isVisible(rock.x, rock.y, rock.size * 3)) this.burst(frame, partner ? [rock, partner] : [rock], roids);
		}
	}
	/** One blast out of the rocks that broke together: their pieces, then its light, cloud, sparks, embers and ring. */
	burst(frame, rocks, roids) {
		const blast = blastOf(rocks);
		this.cloud(frame, blast);
		for (const rock of rocks) this.shatter(frame, rock, roids);
		const { x, y, vx, vy, r } = blast;
		this.kickCamera(frame, blast);
		for (const mineral of blast.minerals) this.throwLight(x, y, r, mineral, BLOW_LIGHT.break, 1);
		const core = [
			frame,
			PARTICLE_KIND.flash,
			x,
			y,
			0,
			0
		];
		this.particle(...core, .09, r * .5, r * .2, WHITE_HOT, .7, 0, 0);
		const own = glowOf(blast.minerals[0]);
		this.particle(...core, .24, r * 1.5, r * 2.2, scaled(own, 1.1), .28, 0, 0);
		for (const mineral of blast.minerals) this.throwSparks(frame, blast, mineral);
		const ring = Math.max(...blast.minerals.map((mineral) => BURST_LOOK[mineral].ring));
		for (const [life, reach, color, alpha] of [[
			.3,
			4.2,
			lifted(fireOf(blast.minerals[0]), .25),
			ring
		], [
			.5,
			3,
			own,
			ring * .7
		]]) this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, life, r * .5, r * reach, color, alpha, 0, this.lead * .5);
		for (const mineral of blast.minerals) {
			const glints = Math.round(BURST_LOOK[mineral].glints * Math.min(1.6, r / 50));
			const color = lifted(rockSurface(mineral).veinColor, .45);
			for (let i = 0; i < glints; i++) {
				const angle = this.random() * Math.PI * 2;
				const speed = r * CLOUD.drag * (.5 + 2 * this.random());
				this.particle(frame, PARTICLE_KIND.glint, x + Math.cos(angle) * r * .3, y + Math.sin(angle) * r * .3, vx * .6 + Math.cos(angle) * speed, vy * .6 + Math.sin(angle) * speed, .7 + 1.1 * this.random(), 7 + 8 * this.random(), 4, color, 1, CLOUD.drag, this.spread());
			}
		}
	}
	/** A few big tumbling chunks and a spray of shards of the rock's mineral, parted the way that mineral parts. */
	shatter(frame, rock, roids) {
		const r = burstRadius(rock.size);
		const look = BURST_LOOK[rock.mineral];
		this.gatherObstacles(rock, roids);
		const part = this.random() * Math.PI * 2;
		this.shards.shatter(rock, part, frame.time, this.lead, this.obstacles, frame.particles);
		if (look.cleaves) this.cleave(frame, rock, r, part);
		for (let i = 0; i < look.pops; i++) this.pop(frame, rock, r, part + i * 2.4, (i + 1) * POP_GAP);
	}
	/** One mineral's share of a blast's sparks, and the embers that drift on after them. */
	throwSparks(frame, blast, mineral) {
		const { x, y, vx, vy, r } = blast;
		const look = BURST_LOOK[mineral];
		const share = 1 / blast.minerals.length;
		const bright = lifted(fireOf(mineral), .25);
		const sparks = Math.round(share * look.sparks * Math.min(240, 70 + r * 2.9));
		for (let i = 0; i < sparks; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = look.pace * ((i % 3 === 0 ? 560 : 120) + 520 * this.random());
			const hot = this.random() < look.hot;
			const from = r * (.15 + .95 * Math.sqrt(this.random()));
			this.particle(frame, PARTICLE_KIND.spark, x + Math.cos(angle) * from, y + Math.sin(angle) * from, vx + Math.cos(angle) * speed, vy + Math.sin(angle) * speed, .28 + this.random() * .55, hot || i < sparks / 4 ? 2.4 : 1.4, .5, hot ? SPARK : bright, .42, 3.6, i % 2 === 0 ? this.spread() : -.07 * this.random());
		}
		const glow = glowOf(mineral);
		const embers = Math.round(share * look.embers * Math.min(60, 22 + r / 2.5));
		for (let i = 0; i < embers; i++) {
			const angle = this.random() * Math.PI * 2;
			const speed = 40 + this.random() * 230;
			this.particle(frame, PARTICLE_KIND.glow, x + Math.cos(angle) * r * .4, y + Math.sin(angle) * r * .4, vx * .6 + Math.cos(angle) * speed, vy * .6 + Math.sin(angle) * speed, (i % 3 === 0 ? 1.7 : .9) + 1.1 * this.random(), 2 + this.random() * 2, .7, glow, .95, 2.2, this.spread());
		}
	}
	/**
	* The burst's cloud: puffs thrown out of the rock with its chunks, the big outer ones first and
	* the hot inner ones over them, so its middle empties as each burns down to smoke. Every mineral
	* burns some of them and leaves the rest as dust of itself.
	*/
	cloud(frame, blast) {
		const { r, minerals } = blast;
		const close = 1 - CLOUD.heldIn * (1 - Math.min(1, CLOUD.heldFrom / r));
		const life = Math.min(CLOUD.longest, CLOUD.life + r * CLOUD.lifePerRadius);
		const puffs = Math.round(Math.min(CLOUD.most, CLOUD.puffs + r * CLOUD.puffsPerRadius));
		const span = r * close * Math.sqrt(CLOUD.puffs / puffs);
		const turn = this.random() * Math.PI * 2;
		const inward = minerals.toSorted((a, b) => BURST_LOOK[a].fire - BURST_LOOK[b].fire);
		for (let i = 0; i < puffs; i++) {
			const mineral = inward[Math.floor(i / puffs * inward.length)];
			const look = BURST_LOOK[mineral];
			const angle = turn + (i + .5 * this.random()) * 2.4;
			const share = 1 - i / puffs * .8;
			const ux = Math.cos(angle);
			const uy = Math.sin(angle);
			const from = r * .45 * share;
			const bulk = this.random() ** 1.5;
			const size = span * (.26 + .56 * bulk) * (1.2 - .45 * share);
			const reach = r * look.blaze * close * share * (.6 + .6 * this.random()) * (1 - CLOUD.stays * bulk);
			const speed = Math.max(0, reach - from) * CLOUD.drag;
			const burns = i * .618 % 1 < look.fire;
			this.particle(frame, burns ? PARTICLE_KIND.blaze : PARTICLE_KIND.dust, blast.x + ux * from, blast.y + uy * from, blast.vx * .6 + ux * speed, blast.vy * .6 + uy * speed, life * (.55 + .45 * this.random()), size, size * 1.8, burns ? fireOf(mineral) : scaled(dustOf(rockSurface(mineral), look.pure), .8 + .4 * this.random()), burns ? 1 : look.dust, CLOUD.drag, this.spread());
		}
	}
	/** Ice splits: a line of light along the plane, and a curtain of slivers thrown off it both ways. */
	cleave(frame, rock, r, part) {
		const surface = rockSurface(rock.mineral);
		const nx = Math.cos(part);
		const ny = Math.sin(part);
		const slivers = Math.min(90, 34 + Math.round(r * .6));
		for (let i = 0; i < slivers; i++) {
			const along = ((i + this.random()) / slivers * 2 - 1) * r;
			const x = rock.x - ny * along;
			const y = rock.y + nx * along;
			const speed = (i % 2 === 0 ? 1 : -1) * (170 + 330 * this.random());
			const aside = along / r * 90;
			this.particle(frame, PARTICLE_KIND.spark, x, y, rock.vx + nx * speed - ny * aside, rock.vy + ny * speed + nx * aside, .35 + .4 * this.random(), 2.6, .6, i % 3 === 0 ? WHITE_HOT : lifted(surface.veinColor, .5), .7, 3.2, this.spread());
			if (i % 5 === 0) {
				const thin = r * (.2 - .12 * Math.abs(along / r));
				this.particle(frame, PARTICLE_KIND.flash, x, y, 0, 0, .13, thin, thin * .3, lifted(surface.veinColor, .5), .5, 0, 0);
			}
		}
	}
	/** One point of a crystal goes off, `after` seconds behind the first burst: a flash, a ring and spines of light. */
	pop(frame, rock, r, angle, after) {
		const bright = lifted(rockSurface(rock.mineral).veinColor, .45);
		const out = r * (.7 + .5 * this.random());
		const x = rock.x + Math.cos(angle) * out;
		const y = rock.y + Math.sin(angle) * out;
		const at = [
			frame,
			PARTICLE_KIND.flash,
			x,
			y,
			rock.vx,
			rock.vy
		];
		this.particle(...at, .12, r * .42, r * .1, WHITE_HOT, .8, 0, -after);
		this.particle(...at, .28, r * .6, r, bright, .35, 0, -after);
		this.particle(frame, PARTICLE_KIND.ring, x, y, 0, 0, .24, r * .2, r * 1.3, bright, .7, 0, -after);
		for (let i = 0; i < 14; i++) {
			const way = angle + (this.random() - .5) * 2.4;
			const speed = 220 + 420 * this.random();
			this.particle(frame, PARTICLE_KIND.spark, x, y, rock.vx + Math.cos(way) * speed, rock.vy + Math.sin(way) * speed, .25 + .3 * this.random(), 2.4, .5, bright, .8, 3.6, -after);
		}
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
	kickCamera(frame, { x, y, r }) {
		const dx = frame.view.centerX - x;
		const dy = frame.view.centerY - y;
		const away = Math.hypot(dx, dy);
		const near = 1 - .6 * Math.min(1, away / BREAK_KICK.farAway);
		const amplitude = Math.min(BREAK_KICK.most, BREAK_KICK.least + r * BREAK_KICK.perRadius) * near;
		if (amplitude > this.burstKick.amplitude) {
			this.burstKick.amplitude = amplitude;
			this.burstKick.x = away > 1 ? dx / away : 0;
			this.burstKick.y = away > 1 ? dy / away : 1;
		}
	}
	/**
	* Dust in the rock's own tint, spreading, curling and settling; it outlives the shards.
	* The mineral decides how much of it there is.
	*/
	dust(frame, rock, r, puffs, strength) {
		const tint = dustOf(rockSurface(rock.mineral), .62);
		const turn = this.random() * Math.PI * 2;
		const count = Math.round(puffs * BURST_LOOK[rock.mineral].dust);
		for (let i = 0; i < count; i++) {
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
			const look = BURST_LOOK[chip.mineral];
			const sparks = Math.round(18 * power * Math.max(1, look.sparks));
			for (let i = 0; i < sparks; i++) {
				const [ux, uy] = fan(i % 3 === 0 ? 2.6 : 1);
				const speed = (130 + this.random() * 330) * power;
				this.particle(frame, PARTICLE_KIND.spark, chip.x, chip.y, chip.vx + ux * speed, chip.vy + uy * speed, .2 + this.random() * .3, 1.7 + .3 * power, .4, this.random() < look.hot + .15 ? SPARK : bright, 1, 5, this.spread());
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
			const burns = chip.mineral === ROCK_MINERAL.metal;
			const tint = burns ? METAL_FIRE : dustOf(surface, .7);
			const puffs = Math.round(7 * look.dust);
			for (let i = 0; i < puffs; i++) {
				const [ux, uy] = fan(1.8);
				const speed = (26 + this.random() * 60) * power;
				this.particle(frame, burns ? PARTICLE_KIND.blaze : PARTICLE_KIND.dust, chip.x, chip.y, chip.vx + ux * speed, chip.vy + uy * speed, .7 + this.random() * .6, 5 * power, (15 + 10 * this.random()) * power, burns ? tint : scaled(tint, .8 + .4 * this.random()), burns ? .42 : .6, 2, this.spread());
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
			const touching = touchingRocks(roids, contact);
			const pair = [rockMineralId(touching[0]?.material), rockMineralId(touching[1]?.material)];
			const mass = Math.min(touching[0]?.r ?? 20, touching[1]?.r ?? 20);
			const strength = contact.strength * Math.min(2, Math.max(.75, Math.sqrt(mass / 24)));
			for (const mineral of pair) this.throwLight(contact.x, contact.y, mass, mineral, BLOW_LIGHT.knock, .6 * strength);
			const count = Math.round(20 + strength * 26);
			for (let i = 0; i < count; i++) {
				const side = i % 2 === 0 ? 1 : -1;
				const spread = (this.random() - .5) * .9;
				const tx = -contact.ny * side;
				const ty = contact.nx * side;
				const speed = (110 + this.random() * 290) * strength;
				this.particle(frame, PARTICLE_KIND.spark, contact.x, contact.y, (tx + contact.nx * spread) * speed, (ty + contact.ny * spread) * speed, .22 + this.random() * .3, 2, .4, i % 3 === 0 ? SPARK : lifted(rockSurface(pair[(i >> 1) % 2]).veinColor, .3), 1, 4.4, this.spread());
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
			for (const [i, mineral] of pair.entries()) {
				const away = (i === 0 ? 8 : -8) * strength;
				this.particle(frame, PARTICLE_KIND.flash, contact.x + contact.nx * away, contact.y + contact.ny * away, 0, 0, .22, 22 * strength, 36 * strength, saturated(rockSurface(mineral).identity), .55, 0, 0);
			}
			for (const [i, side] of [
				1,
				-1,
				1,
				-1
			].entries()) {
				const mineral = pair[i >> 1];
				this.shards.chip({
					x: contact.x,
					y: contact.y,
					vx: 0,
					vy: 0,
					spin: 0,
					angle: 0,
					size: 34 * strength,
					mineral,
					seed: 7
				}, -contact.ny * side, contact.nx * side, frame.time, this.lead, 1 + Math.round(1.6 * strength));
			}
			const puffs = Math.round(6 + 5 * strength);
			for (let i = 0; i < puffs; i++) {
				const dust = dustOf(rockSurface(pair[(i >> 1) % 2]), .5);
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
/** The two rocks that touch at `at`: the one its normal points out of toward the other first. */
function touchingRocks(roids, at) {
	const nearest = (side) => {
		let best = Number.POSITIVE_INFINITY;
		let found;
		for (const roid of roids) {
			const dx = roid.position.x - at.x;
			const dy = roid.position.y - at.y;
			const gap = Math.hypot(dx, dy) - roid.r;
			if (gap < best && (dx * at.nx + dy * at.ny) * side > 0) {
				best = gap;
				found = roid;
			}
		}
		return found;
	};
	return [nearest(1), nearest(-1)];
}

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

/**
* Crew hulls in the lit scene: each Scout and Hauler as its hero model, banked
* into the turn with its lighting following the roll, a crew-colored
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
	maxRadians: HULL_ROLL,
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
* The pilot's colour as a faint pool on the floor under the hull. The local one's is the faintest:
* a teal ship needs a dark floor under it to stand off.
*/
var UNDERGLOW = {
	local: .1,
	teammate: .28,
	worker: .3
};
/** Radius of the crew-coloured pool of light on the floor under a hull, per hull radius. */
var UNDERGLOW_PER_RADIUS = 1.05;
/**
* A ship at rest still hovers: it rocks a little on its lift, and its trim thrusters puff. Drawn
* only, and gone as soon as the engines take the load.
*/
var HOVER = {
	/** Deepest rock, radians, and its rate, radians per second. */
	rock: .075,
	rate: 1.5,
	/** Speed, world units per frame, at which a drifting hull has stopped hovering. */
	stillBelow: 1.6,
	puffsPerSecond: 1.6
};
var PUFF = [
	.62,
	.78,
	.9
];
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
	/** Below this share of its hull a ship trails smoke from its scar, thicker the worse it is. */
	smokeBelow: .8,
	smokePerSecond: 26,
	/** Below this share, loose wiring spits sparks out of the scar as well. */
	arcBelow: .5,
	arcsPerSecond: 7
};
/**
* A blow jolts the drawn hull: it rolls away from the struck side and rings back level, and the
* engines cough. The ship itself never moves for it.
*/
var JOLT = {
	/** Deepest roll it throws, radians, how fast that rings, radians per second, and dies. */
	roll: .4,
	rate: 24,
	decayMs: 130,
	/** Shove away from the blow, per hull radius. */
	shove: .16,
	/** Time constant of the cough, and how often the fire catches and drops while it lasts, per second. */
	coughMs: 240,
	coughRate: 15
};
var HIT_SPARK = [
	1,
	.66,
	.3
];
/** Pale enough to show over the near-black floor. */
var HULL_SMOKE = [
	.3,
	.3,
	.33
];
var ARC_SPARK = [
	1,
	.8,
	.45
];
/** Exhaust ribbons. */
var ENGINE_TRAIL = {
	/** How much harder an outboard engine burns on the outside of a hard turn, and how far the inside one eases. */
	outsideFlare: .75,
	insideEase: .45,
	/** How much of that shows in the flame's width: the rest is length, or a hard-working jet is a ball. */
	flareWidth: .25,
	/** What a burning tail throws on the rocks and hulls it passes: how far behind, reach per hull radius, strength. */
	wakeBehind: 2.6,
	wakeReach: 3,
	wakeLight: .3,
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
	shockDepth: .3,
	/** How far the flame pinches in and dims between two diamonds. */
	shockPinch: .14,
	/**
	* The crew colour loses this much of the grey in it and is deepened by this power, so light
	* piled on light stays the pilot's hue: a wingman's exhaust alone tells the crews apart.
	*/
	tintGrey: .72,
	tintPower: 1.5,
	/** Each new sample's width varies by up to this share, smoothed, so the plume flickers and churns. */
	flicker: .2,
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
	embersPerSecond: 5,
	emberTurnBoost: .8,
	/** Engine level a spool-up must cross to throw an ignition puff from the bells. */
	ignitePuffAt: .35,
	/** That relight also kicks the flame: how much wider and longer it burns at first, and how fast it settles. */
	kick: 1.1,
	kickMs: 170,
	/** An idling engine still burns this low, in the pilot's own colour: a ship at rest is never dead. */
	idle: .24,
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
	floorLight: .95,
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
			.21,
			.095,
			.095
		],
		reach: [
			1.12,
			.62,
			.62
		],
		exhaust: 6.4,
		smoke: 0,
		shocks: 6,
		wobble: .15,
		recoil: .24,
		recoilMs: 65,
		focus: .16,
		flash: .72,
		tongue: .13
	},
	hauler: {
		bore: [.215, .215],
		reach: [1, 1],
		exhaust: 5.4,
		smoke: 13,
		shocks: 6,
		wobble: .5,
		recoil: .2,
		recoilMs: 115,
		focus: .18,
		flash: .62,
		tongue: .12
	}
};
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
	/** Time constant of the nose light after a shot. */
	lightMs: 80,
	/** A shot further than this many hull radii from its ship is not a fresh one. */
	freshRadii: 3,
	/** The flash on the floor under the nose: its reach per hull radius and its strength. */
	floorReach: 3.8,
	floorLight: .85,
	/** Its light on every hull and rock around: reach per hull radius, and strength. */
	lightReach: 5,
	light: 1.1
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
/** Share of a teammate's flash and flame lost right over the local ship. */
var YIELD_DEPTH = .7;
/** Share of the contour-speed violet an engine at full bonus speed takes on. */
var BOOST_TINT_MAX = .2;
/** Wingtip vapour: where in the roll it starts and is full, the tips in model units, and its threads. */
var VAPOUR = {
	from: .5,
	full: .85,
	tip: {
		scout: [-.5, .7],
		hauler: [-.3, .84]
	},
	life: .42,
	halfWidth: .065,
	alpha: .95,
	color: [
		.8,
		.94,
		1
	],
	shocks: 0,
	wobble: 0
};
/** The Hauler's boom in a turn: how far its tip trails (model units), and the spring it hangs on. */
var BOOM_SWING = {
	most: .12,
	rate: 9,
	damping: .38
};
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
/** Share of its fire an engine still coughing from a blow burns this instant. */
function catching(pose) {
	return Math.sin(pose.joltAge * JOLT.coughRate * 2 * Math.PI) < .3 ? 1 - .85 * pose.cough : 1;
}
function wrapAngle$2(angle) {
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
	const tongue = Math.min(1, .42 + .58 * Math.sqrt(cooled / .1));
	const pinch = 1 - ENGINE_TRAIL.shockPinch * shockAt(cooled, shocks) * flame;
	return (.58 + .42 * flame ** 1.2 + ENGINE_TRAIL.spread * progress ** 1.2) * tongue * pinch;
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
/** What a ship's hull is baked from. */
function fitOf(ship) {
	const { kitId, loadout } = ship;
	return {
		kitId,
		utility: kitId === "hauler" ? haulerUtilityOf(ship) : null,
		loadout
	};
}
/** The hull's farthest planar reach at a bank: dividing by it keeps the drawn hull on its hit radius. */
function reachAt({ bake }, bank) {
	const at = (bank / HULL_ROLL / 2 + .5) * (bake.reach.length - 1);
	const step = Math.min(bake.reach.length - 2, Math.max(0, Math.floor(at)));
	const from = bake.reach[step];
	return from + (bake.reach[step + 1] - from) * (at - step);
}
/** Per-ship presentation memory and the emitters for hulls, engines and trails. */
var ShipScene = class {
	poses = /* @__PURE__ */ new Map();
	seed = 0x9e3779b9;
	corner = [0, 0];
	stand = {
		x: 0,
		y: 0,
		scale: 1,
		angle: 0,
		bank: 0
	};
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
		for (const pose of this.poses.values()) pose.seen = false;
	}
	endFrame() {
		for (const [id, pose] of this.poses) if (!pose.seen) this.poses.delete(id);
	}
	reset() {
		this.poses.clear();
	}
	/** Have a pilot's hull baked before it comes on screen. */
	expect(ship) {
		requestShip(fitOf(ship));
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
		const step = wrapAngle$2(ship.angle - pose.angle);
		pose.angle = ship.angle;
		const turnRate = dt > 0 && Math.abs(step) < MAX_TURN_STEP ? step / (dt / 1e3) : 0;
		pose.turnRate = easeToward(pose.turnRate, turnRate, dt, SHIP_BANK.steadyMs);
		const bankGoal = Math.tanh(pose.turnRate / SHIP_BANK.leanTurnRate) * SHIP_BANK.maxRadians;
		const settling = Math.abs(bankGoal) < Math.abs(pose.bank) && bankGoal * pose.bank >= 0;
		pose.bank = easeToward(pose.bank, bankGoal, dt, settling ? SHIP_BANK.settleMs : SHIP_BANK.responseMs);
		const pull = BOOM_SWING.most * Math.tanh(pose.turnRate / SHIP_BANK.leanTurnRate) - pose.sway;
		pose.swaySpeed += (pull * BOOM_SWING.rate ** 2 - 2 * BOOM_SWING.damping * BOOM_SWING.rate * pose.swaySpeed) * (dt / 1e3);
		pose.sway += pose.swaySpeed * (dt / 1e3);
		const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
		const hover = (1 - pose.engine) * Math.max(0, 1 - speed / HOVER.stillBelow);
		const level = pose.bank + hover * HOVER.rock * Math.sin(frame.time * HOVER.rate + pose.phase);
		const engineGoal = isLocal ? ship.thrusting ? 1 : 0 : Math.max(0, Math.min(1, (speed - SHIP.MAX_VELOCITY * .08) / CRUISE_SPEED));
		pose.engine = easeToward(pose.engine, engineGoal, dt, engineGoal > pose.engine ? ENGINE_TRAIL.riseMs : ENGINE_TRAIL.fallMs);
		pose.heat = easeToward(pose.heat, pose.engine, dt, pose.engine > pose.heat ? ENGINE_TRAIL.soakMs : ENGINE_TRAIL.coolMs);
		const hull = shipHull(fitOf(ship));
		if (!hull) return;
		const lost = ship.maxHealth > 0 ? 1 - Math.max(0, ship.health) / ship.maxHealth : 0;
		this.takeHit(frame, pose, ship, dt, blowFrom);
		const beam = Math.sin(pose.struck + ship.angle);
		const ring = pose.jolt * Math.cos(pose.joltAge * JOLT.rate);
		const roll = Math.max(-SHIP_BANK.maxRadians, Math.min(SHIP_BANK.maxRadians, level - JOLT.roll * ring * (beam < 0 ? Math.min(beam, -.45) : Math.max(beam, .45))));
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
		const shove = JOLT.shove * pose.jolt * ship.r;
		const drawX = ship.position.x - forwardX * nudge - Math.cos(pose.struck) * shove;
		const drawY = ship.position.y - forwardY * nudge - Math.sin(pose.struck) * shove;
		const pool = this.pool;
		const floor = crew === "local" ? localFloorColor(color) : color;
		for (const c of CHANNELS) pool.color[c] = floor[c];
		pool.glow = ship.r * UNDERGLOW_PER_RADIUS;
		pool.alpha = UNDERGLOW[crew] * (.75 + .25 * pose.engine) * ignition;
		if (pool.alpha > 0) pushLine(frame, "floor", drawX, drawY, drawX, drawY, pool);
		pose.blaze += (this.random() - pose.blaze) * (1 - Math.exp(-dt / 28));
		const blaze = 1 + ENGINE_TRAIL.lightFlicker * (pose.blaze - .5);
		const fire = Math.max(ENGINE_TRAIL.idle, pose.engine * catching(pose)) * ignition;
		if (fire > 0) {
			const behind = ENGINE_TRAIL.floorBehind * ship.r;
			const glow = this.glow;
			for (const c of CHANNELS) glow[c] = crew === "local" ? pool.color[c] : color[c] + (ENGINE_TRAIL.sheath[c] - color[c]) * ENGINE_TRAIL.floorWarmth * pose.heat;
			pushFloorLight(frame, drawX - forwardX * behind, drawY - forwardY * behind, {
				color: glow,
				reach: ENGINE_TRAIL.floorReach * ship.r,
				intensity: ENGINE_TRAIL.floorLight * fire * blaze * (1 + pose.kick) * (crew === "local" ? FLOOR_LIGHT.localFire : 1)
			});
			const wake = ENGINE_TRAIL.wakeBehind * ship.r;
			pushBurstLight(frame, drawX - forwardX * wake, drawY - forwardY * wake, ENGINE_TRAIL.wakeReach * ship.r, ENGINE_TRAIL.wakeLight * fire * blaze, color);
		}
		if (pose.muzzle > .05 && ignition > 0) pushFloorLight(frame, drawX + forwardX * ship.r, drawY + forwardY * ship.r, {
			color: MUZZLE_GLOW,
			reach: MUZZLE.floorReach * ship.r,
			intensity: MUZZLE.floorLight * pose.muzzle * pose.muzzle
		});
		const scale = ship.r / reachAt(hull, roll);
		const row = {
			hull,
			x: drawX,
			y: drawY,
			scale,
			angle: -ship.angle,
			bank: roll,
			sway: pose.sway,
			reach: ship.r + spread * scale,
			spread,
			identity: color,
			engine: Math.max(fire, .4 * pose.heat * ignition) * blaze,
			heat: pose.heat * ignition,
			struck: pose.struck,
			wound: pose.wound,
			muzzle: pose.muzzle * ignition,
			flash,
			damage: lost,
			cargo: input.cargo ?? 0,
			cargoLamp: cargoLamp(input.cargo ?? 0, nowMs) * ignition,
			glow: (.45 + .55 * pose.engine) * ignition,
			mark: input.mark
		};
		pose.row = pose.row ? Object.assign(pose.row, row) : row;
		pushHull(frame, pose.row);
		const dim = 1 - YIELD_DEPTH * input.yields;
		if (ignition > 0) {
			this.muzzleTongues(frame, ship, pose.row, pose, color, dim);
			if (fired) this.muzzleFlare(frame, ship, pose.row, color, dim);
			if (this.random() < hover * HOVER.puffsPerSecond * (dt / 1e3)) this.trimPuff(frame, ship, drawX, drawY);
		}
		this.exhaust(frame, ship, pose, pose.row, color, dt, ignition, dim);
		this.vapour(frame, ship, pose, pose.row, dt, ignition);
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
				sway: 0,
				swaySpeed: 0,
				phase: this.random() * 2 * Math.PI,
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
				jolt: 0,
				joltAge: 0,
				cough: 0,
				struck: 0,
				wound: 2.5,
				recoil: 0,
				muzzle: 0,
				trails: KIT_WEIGHT[ship.kitId].bore.map((_, nozzle) => createTrail(nozzle)),
				vapour: [createTrail(0), createTrail(0)],
				row: null,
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
		pose.jolt *= Math.exp(-dtMs / JOLT.decayMs);
		pose.joltAge += dtMs / 1e3;
		pose.cough *= Math.exp(-dtMs / JOLT.coughMs);
		const { x, y } = ship.position;
		const carryX = ship.velocity.x * GAME.FPS;
		const carryY = ship.velocity.y * GAME.FPS;
		if (blow > 0) {
			const force = Math.min(1, blow / HULL_HIT.heavy);
			pose.hurt = Math.max(pose.hurt, .55 + .45 * force);
			pose.jolt = Math.max(pose.jolt, .4 + .6 * force);
			pose.joltAge = 0;
			pose.cough = Math.max(pose.cough, .5 + .5 * force);
			const bearing = blowFrom(ship);
			pose.struck = Number.isNaN(bearing) ? -ship.angle : bearing;
			pose.wound = pose.struck + ship.angle;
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
					life: .2 + .34 * this.random(),
					size0: 2.8,
					size1: .4,
					r: HIT_SPARK[0],
					g: HIT_SPARK[1],
					b: HIT_SPARK[2],
					a: 1,
					kind: PARTICLE_KIND.spark,
					drag: 5,
					curl: (this.random() - .5) * ship.r,
					seed: this.random()
				});
			}
		}
		pushBurstLight(frame, x + Math.cos(pose.struck) * ship.r * HULL_HIT.lightOut, y + Math.sin(pose.struck) * ship.r * HULL_HIT.lightOut, ship.r * HULL_HIT.lightReach, HULL_HIT.light * pose.hurt * pose.hurt, HIT_SPARK);
		const left = ship.maxHealth > 0 ? ship.health / ship.maxHealth : 1;
		const failing = Math.max(0, 1 - left / HULL_HIT.smokeBelow);
		const scar = pose.wound - ship.angle;
		const scarX = x + Math.cos(scar) * ship.r * .7;
		const scarY = y + Math.sin(scar) * ship.r * .7;
		if (failing > 0 && this.random() < HULL_HIT.smokePerSecond * (.3 + .7 * failing) * (dtMs / 1e3)) frame.particles.spawn({
			x: scarX + (this.random() - .5) * ship.r * .3,
			y: scarY + (this.random() - .5) * ship.r * .3,
			vx: carryX * .25,
			vy: carryY * .25,
			t0: frame.time,
			life: .55 + .35 * this.random(),
			size0: ship.r * .16,
			size1: ship.r * .55,
			r: HULL_SMOKE[0],
			g: HULL_SMOKE[1],
			b: HULL_SMOKE[2],
			a: .65 + .3 * failing,
			kind: PARTICLE_KIND.smoke,
			drag: 1.2,
			curl: (this.random() - .5) * ship.r * .5,
			seed: this.random()
		});
		if (left < HULL_HIT.arcBelow && this.random() < HULL_HIT.arcsPerSecond * (dtMs / 1e3)) for (let i = 0; i < 4; i++) {
			const out = scar + (this.random() - .5) * 1.8;
			const speed = ship.r * (2 + 3 * this.random());
			frame.particles.spawn({
				x: x + Math.cos(scar) * ship.r * .95,
				y: y + Math.sin(scar) * ship.r * .95,
				vx: carryX * .8 + Math.cos(out) * speed,
				vy: carryY * .8 + Math.sin(out) * speed,
				t0: frame.time,
				life: .14 + .2 * this.random(),
				size0: 2,
				size1: .3,
				r: ARC_SPARK[0],
				g: ARC_SPARK[1],
				b: ARC_SPARK[2],
				a: 1,
				kind: PARTICLE_KIND.spark,
				drag: 6,
				curl: (this.random() - .5) * ship.r,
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
	/** Place a point of the hull's model on the drawn, banked hull. Leaves the world position in `corner`. */
	placeOnHull(stand, { x, y, z }) {
		const across = y * Math.cos(stand.bank) - z * HULL_DEPTH * Math.sin(stand.bank);
		const cos = Math.cos(stand.angle);
		const sin = Math.sin(stand.angle);
		this.corner[0] = stand.x + (cos * x - sin * across) * stand.scale;
		this.corner[1] = stand.y + (sin * x + cos * across) * stand.scale;
	}
	/** Where a shot is born: ahead of the nose, in line with the hull. Leaves it in `corner`. */
	placeFocus(row) {
		const { bake, fit } = row.hull;
		this.placeOnHull(row, {
			x: bake.nose + KIT_WEIGHT[fit.kitId].focus,
			y: 0,
			z: 0
		});
	}
	/**
	* The fire of a shot while it lasts: a tongue off every barrel in to the point the bolt left
	* from, and a blade thrown on ahead of it with two short ones across.
	*/
	muzzleTongues(frame, ship, row, pose, color, dim) {
		const level = pose.muzzle * pose.muzzle;
		if (level < .03) return;
		const weight = KIT_WEIGHT[ship.kitId];
		const forwardX = Math.cos(ship.angle);
		const forwardY = -Math.sin(ship.angle);
		const alpha = Math.min(1, .25 + level) * dim;
		const heat = MUZZLE.tongueHeat;
		this.placeFocus(row);
		const [fx, fy] = this.corner;
		pushBurstLight(frame, fx, fy, MUZZLE.lightReach * ship.r, MUZZLE.light * level, color);
		for (const gun of row.hull.bake.guns) {
			this.placeOnHull(row, gun);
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
	muzzleFlare(frame, ship, row, color, dim) {
		const forwardX = Math.cos(ship.angle);
		const forwardY = -Math.sin(ship.angle);
		const carryX = ship.velocity.x * GAME.FPS;
		const carryY = ship.velocity.y * GAME.FPS;
		const size = ship.r * KIT_WEIGHT[ship.kitId].flash;
		this.placeFocus(row);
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
			a: alpha * dim,
			kind: PARTICLE_KIND.flash,
			drag: 0,
			seed: this.random()
		});
		for (let i = 0; i < 12; i++) {
			const turn = (this.random() - .5) * 1.9;
			const speed = ship.r * (4 + this.random() * 9);
			const hot = this.random() * .3;
			const cos = Math.cos(turn);
			const sin = Math.sin(turn);
			frame.particles.spawn({
				x: fx,
				y: fy,
				vx: carryX + (forwardX * cos - forwardY * sin) * speed,
				vy: carryY + (forwardX * sin + forwardY * cos) * speed,
				t0: frame.time,
				life: .14 + this.random() * .18,
				size0: .8 + this.random() * .7,
				size1: .2,
				r: color[0] + (MUZZLE_FLASH[0] - color[0]) * hot,
				g: color[1] + (MUZZLE_FLASH[1] - color[1]) * hot,
				b: color[2] + (MUZZLE_FLASH[2] - color[2]) * hot,
				a: 1,
				kind: PARTICLE_KIND.spark,
				drag: 10,
				curl: (this.random() - .5) * ship.r * .9,
				seed: this.random()
			});
		}
	}
	/**
	* Every nozzle's bell glow and exhaust ribbon. A new sample leaves the drawn
	* bell each frame while the engine runs; the ribbon then joins the live
	* samples, so it stays on the bell, curls where the hull turned and thins out.
	*/
	exhaust(frame, ship, pose, row, identity, dtMs, ignition, dim) {
		const { bells } = row.hull.bake;
		const { x, y } = row;
		const weight = KIT_WEIGHT[ship.kitId];
		const level = Math.max(ENGINE_TRAIL.idle, pose.engine * catching(pose)) * ignition;
		const dt = dtMs / 1e3;
		const boost = contourSpeedStrength(ship) * level;
		const turning = Math.min(1, Math.abs(pose.bank) / SHIP_BANK.maxRadians);
		const plume = enginePlume(ship.loadout.engine);
		const life = (ENGINE_TRAIL.minLife + (ENGINE_TRAIL.maxLife - ENGINE_TRAIL.minLife) * level) * plume.life * (1 - ENGINE_TRAIL.turnShorten * turning * turning);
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
		const exhaust = weight.exhaust * ship.r * (.12 + .88 * level) * (1 + ENGINE_TRAIL.boostSpeed * boost) * plume.speed * kick;
		const running = dt > 0 && ignition > 0;
		const resumed = Number.isFinite(pose.lastX) && Number.isFinite(pose.lastTime);
		const fromX = resumed ? pose.lastX : x;
		const fromY = resumed ? pose.lastY : y;
		const turn = resumed ? wrapAngle$2(ship.angle - pose.lastAngle) : 0;
		const fromAngle = ship.angle - turn;
		const fromBank = resumed ? pose.lastBank : row.bank;
		const span = resumed ? Math.max(0, frame.time - pose.lastTime) : 0;
		const velocityX = ship.velocity.x * GAME.FPS;
		const velocityY = ship.velocity.y * GAME.FPS;
		const chord = Math.hypot(x - fromX, y - fromY);
		const carry = ENGINE_TRAIL.carry;
		const fromCarryX = (resumed ? pose.lastVx : velocityX) * carry;
		const fromCarryY = (resumed ? pose.lastVy : velocityY) * carry;
		const fromLag = pose.jetLag;
		pose.jetLag = Math.max(-ENGINE_TRAIL.steadyLag, Math.min(ENGINE_TRAIL.steadyLag, (fromLag + turn) * Math.exp(-dtMs / ENGINE_TRAIL.steadyMs)));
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
		pose.lastBank = row.bank;
		pose.lastTime = frame.time;
		pose.lastVx = velocityX;
		pose.lastVy = velocityY;
		for (const [n, nozzle] of bells.entries()) {
			const trail = pose.trails[n];
			this.placeOnHull(row, nozzle);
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
					a: (.34 + .3 * level) * ignition * dim,
					kind: PARTICLE_KIND.glow,
					drag: 0,
					seed: this.random()
				});
			}
			if (running) {
				const rate = ENGINE_TRAIL.embersPerSecond * (1 + ENGINE_TRAIL.emberTurnBoost * turning);
				if (this.random() < rate * pose.engine * ignition * dt) this.ember(frame, ship, bellX, bellY, exhaust);
				if (this.random() < weight.smoke * pose.engine * ignition * dim * dt) this.exhaustSmoke(frame, ship, bellX, bellY, exhaust, identity);
			}
			if (ignite) this.ignitionPuff(frame, ship, bellX, bellY, flame);
			const bore = weight.bore[n] * ship.r * plume.width;
			const outside = Math.sign(nozzle.y) * Math.sign(pose.bank) * turning;
			const work = 1 + (outside > 0 ? ENGINE_TRAIL.outsideFlare : ENGINE_TRAIL.insideEase) * outside;
			const wide = 1 + ENGINE_TRAIL.flareWidth * (work - 1);
			const halfWidth = bore * (.4 + .75 * level) * (1 + .25 * boost) * kick * wide;
			const alpha = ENGINE_TRAIL.alpha * dim * (.4 + .6 * level) * (ship.contourLock === null ? 1 : ENGINE_TRAIL.lockedShare);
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
				const stand = this.stand;
				stand.x = fromX * startWeight + x * endWeight + fromTx * startTangent + toTx * endTangent;
				stand.y = fromY * startWeight + y * endWeight + fromTy * startTangent + toTy * endTangent;
				stand.scale = row.scale;
				stand.angle = -angle;
				stand.bank = fromBank + (row.bank - fromBank) * u;
				this.placeOnHull(stand, nozzle);
				trail.flicker += (1 - ENGINE_TRAIL.flicker / 2 + ENGINE_TRAIL.flicker * this.random() - trail.flicker) * .22;
				const jet = angle - (fromLag + (pose.jetLag - fromLag) * u);
				trail.billow += ENGINE_TRAIL.billows * exhaust * (span / steps) / ship.r;
				this.pushSample(trail, this.corner[0], this.corner[1], fromCarryX + (velocityX * carry - fromCarryX) * u - Math.cos(jet) * exhaust, fromCarryY + (velocityY * carry - fromCarryY) * u + Math.sin(jet) * exhaust, frame.time - (1 - u) * span, life * weight.reach[n] * work, halfWidth * trail.flicker, alpha * (.85 + .15 * trail.flicker), fresh && i === steps, trail.billow);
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
	/** Dark, heavy smoke off a labouring engine, lit a little by its pilot's flame. */
	exhaustSmoke(frame, ship, x, y, exhaust, identity) {
		const back = ship.angle + Math.PI + (this.random() - .5) * .25;
		const speed = exhaust * (.7 + .25 * this.random());
		const off = ship.r * .55;
		frame.particles.spawn({
			x: x + Math.cos(back) * off,
			y: y - Math.sin(back) * off,
			vx: ship.velocity.x * GAME.FPS * ENGINE_TRAIL.carry + Math.cos(back) * speed,
			vy: ship.velocity.y * GAME.FPS * ENGINE_TRAIL.carry - Math.sin(back) * speed,
			t0: frame.time,
			life: .5 + .3 * this.random(),
			size0: ship.r * .12,
			size1: ship.r * .42,
			r: .14 + .2 * identity[0],
			g: .14 + .2 * identity[1],
			b: .16 + .2 * identity[2],
			a: .42,
			kind: PARTICLE_KIND.smoke,
			drag: ENGINE_TRAIL.drag,
			curl: (this.random() - .5) * ship.r * .4,
			seed: this.random()
		});
	}
	/** A hovering hull trims itself: a small white puff off one flank. */
	trimPuff(frame, ship, x, y) {
		const side = this.random() < .5 ? 1 : -1;
		const along = (this.random() - .4) * ship.r * .7;
		const outX = -Math.sin(ship.angle) * side;
		const outY = -Math.cos(ship.angle) * side;
		const fromX = x + Math.cos(ship.angle) * along + outX * ship.r * .7;
		const fromY = y - Math.sin(ship.angle) * along + outY * ship.r * .7;
		for (let i = 0; i < 4; i++) {
			const speed = ship.r * (1.2 + i * .7);
			frame.particles.spawn({
				x: fromX,
				y: fromY,
				vx: ship.velocity.x * GAME.FPS + outX * speed,
				vy: ship.velocity.y * GAME.FPS + outY * speed,
				t0: frame.time,
				life: .4,
				size0: ship.r * .06,
				size1: ship.r * (.12 + .04 * i),
				r: PUFF[0],
				g: PUFF[1],
				b: PUFF[2],
				a: .24,
				kind: PARTICLE_KIND.glow,
				drag: 3,
				seed: this.random()
			});
		}
	}
	/** Two white threads off the wingtips while the hull lies over in a hard, fast turn. */
	vapour(frame, ship, pose, row, dtMs, ignition) {
		const lean = Math.abs(pose.bank) / SHIP_BANK.maxRadians;
		const pace = Math.hypot(ship.velocity.x, ship.velocity.y) / CRUISE_SPEED;
		const strength = Math.max(0, Math.min(1, (lean - VAPOUR.from) / (VAPOUR.full - VAPOUR.from))) * Math.min(1, pace) * ignition;
		const running = dtMs > 0 && strength > 0;
		const tip = VAPOUR.tip[ship.kitId];
		for (const [i, trail] of pose.vapour.entries()) {
			this.placeOnHull(row, {
				x: tip[0],
				y: i ? tip[1] : -tip[1],
				z: 0
			});
			const [tipX, tipY] = this.corner;
			const jumped = Math.hypot(tipX - trail.lastX, tipY - trail.lastY) > ship.r * 4;
			trail.lastX = tipX;
			trail.lastY = tipY;
			if (running) this.pushSample(trail, tipX, tipY, 0, 0, frame.time, VAPOUR.life, VAPOUR.halfWidth * ship.r, VAPOUR.alpha * strength, jumped || trail.idle, 0);
			trail.idle = !running;
			this.ribbon(frame, trail, VAPOUR.color, ship.r, running, VAPOUR, 0);
		}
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
			size0: 1.9,
			size1: .3,
			r: 1,
			g: .62,
			b: .24,
			a: .9,
			kind: PARTICLE_KIND.spark,
			drag: 9,
			curl: (this.random() - .5) * ship.r * .8,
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
				life: .14 + this.random() * .14,
				size0: .8 + this.random() * .7,
				size1: .3,
				r: flame[0],
				g: flame[1],
				b: flame[2],
				a: 1,
				kind: PARTICLE_KIND.spark,
				drag: 10,
				curl: (this.random() - .5) * ship.r * .7,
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

var SIDES = [-1, 1];
/** Feet are projected onto the very same line segments drawn as terrain. */
function spiderFootContacts(spider, levels, time, reach = 1) {
	const cosine = Math.cos(spider.angle);
	const sine = Math.sin(spider.angle);
	const { x, y } = spider.position;
	const feet = [];
	for (const side of SIDES) {
		const crossing = (footX, footY) => (-(footX - x) * sine + (footY - y) * cosine) * side < 0 ? 16e3 : 0;
		for (let leg = 0; leg < 4; leg++) {
			const gait = Math.sin(time * 8 + leg * Math.PI + side) * 9;
			const localX = ((1.5 - leg) * 30 + gait) * reach;
			const localY = side * (48 + Math.abs(gait)) * reach;
			const foot = nearestContourPoint(levels, x + localX * cosine - localY * sine, y + localX * sine + localY * cosine, crossing);
			if (foot) feet.push(foot);
		}
	}
	return feet;
}

/**
* Nest guards in the scene: the lit body model at its hit radius, eight jointed
* legs whose toes slide along the drawn isolines, and the infested contours
* pulsing red inside each guard's influence disc. The infested contours are read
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
			infestationCandidates: createContourQuery()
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
/** Longer than any contour segment and its glow, so one that crosses the screen edge still draws. */
var INFESTED_MARGIN = 80;
/** Guards whose isolines this frame already draws: where their discs overlap, a line is drawn once. */
var infestedBefore = [];
/** Whether an earlier guard's disc already covers the middle of the clipped piece. */
function alreadyInfested() {
	const x = (clipped.ax + clipped.bx) / 2;
	const y = (clipped.ay + clipped.by) / 2;
	return infestedBefore.some((guard) => Math.hypot(x - guard.x, y - guard.y) < SPIDER.INFLUENCE_RADIUS);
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
		for (const segment of segments) if (frame.isVisible(segment.ax, segment.ay, INFESTED_MARGIN) && clipToDisc(segment.ax, segment.ay, segment.bx, segment.by, x, y, radius) && !alreadyInfested()) pushLine(frame, "floor", clipped.ax, clipped.ay, clipped.bx, clipped.by, infestedLook);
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
	const feet = spiderFootContacts(spider, levels, time, unit * variant.legSpan);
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
	infestedBefore.length = 0;
	for (const spider of field.spiders) {
		if (spider.crawler) continue;
		if (Math.hypot(center.x - spider.position.x, center.y - spider.position.y) >= radius + SPIDER.INFLUENCE_RADIUS) continue;
		visibleSpiders++;
		const state = stateFor(spider);
		emitInfestedContours(frame, spider, time, levels, state);
		infestedBefore.push(spider.position);
		emitSpider(frame, spider, time, levels, state);
	}
	clientPerformance.recordVisibleSpiders(visibleSpiders);
}

/**
* Fills one `SceneFrame` from live game state: the void floor (stars, contour
* lines, the world boundary), faceted rocks, crew hulls, Earth-observation
* hardware, loot, furnaces, spiders, shots and tow cables, plus closed-form
* particle bursts. Both backends paint exactly this list. Work stays local: only
* entities inside the padded view are emitted, and contour and star candidates
* come from the existing patch-local queries.
*/
/** The title launch's touchdown: dust off the floor, and how much harder every hearth burns, for how long. */
var LANDING = {
	dust: 34,
	flare: 3,
	flareSeconds: 1.1,
	hearthReach: 900
};
/** World units beyond the screen's edge at which a pilot's hull is asked for: seconds of flight. */
var HULL_AHEAD = 1500;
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
/** What a furnace throws up as it takes a rock: the reward's gold, never the danger red. */
var SWALLOW = hexToRgb("#FFB52E");
var DANGER = hexToRgb(PALETTE.DANGER);
/** Sparks thrown off a ridden rail burn teal-white at the core; the lip's dust is pale rock. */
var RAIL_CORE = [
	.9,
	1.35,
	1.3
];
var RAIL_DUST = [
	.34,
	.44,
	.52
];
/** Bodies that knock together ring the ground in pale light, in full from this closing speed (px per tick). */
var KNOCK_LIGHT = [
	.8,
	.9,
	1
];
var KNOCK_FULL_SPEED = 1.8;
/** A softer touch than this share of it rings nothing. */
var KNOCK_LEAST = .2;
/** Furnace flame particles per tongue per second. */
var FLAME_RATE = 34;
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
	color: FIRE,
	halfWidth: 1.2,
	glow: 6,
	alpha: .9,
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
	pushRock(frame, x, y, drop.radius, rollTurn(seed, spin), {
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
/**
* A shot drop's shock front, racing out to the reach that shoves rocks and thinning as it goes, at
* effect height so it reads over every body. It hurts nobody, so it burns ember, never danger red.
*/
function emitBlastFront(frame, x, y, reach, age) {
	if (!frame.isVisible(x, y, reach + 8)) return;
	const left = 1 - age;
	const radius = reach * (1 - .75 * left ** 3);
	BLAST_RING.halfWidth = .4 + 2 * left;
	BLAST_RING.alpha = .9 * left;
	const step = Math.PI * 2 / BLAST_SEGMENTS;
	for (let i = 0; i < BLAST_SEGMENTS; i++) {
		const a = i * step;
		const b = a + step;
		pushLine(frame, "air", x + Math.cos(a) * radius, y + Math.sin(a) * radius, x + Math.cos(b) * radius, y + Math.sin(b) * radius, BLAST_RING);
	}
}
/** How much of their full reach the ship light pools get in this frame's view. */
function shipPoolShare(frame) {
	const view = frame.view;
	const shortSide = Math.min(view.width, view.height) / Math.max(view.zoom, 1e-6);
	return Math.min(1, Math.max(FLOOR_LIGHT.minPoolShare, shortSide / FLOOR_LIGHT.poolView));
}
/** The share of its light a partner's ride throws, so the pilot's own rail always leads. */
var PARTNER_RIDE_LIGHT = .6;
var partnerLight = [
	0,
	0,
	0
];
var flightVelocity = {
	x: 0,
	y: 0
};
/** How far off screen (world units) a partner's ride still lights the floor in view. */
var PARTNER_RIDE_REACH = 900;
/** The color a pilot lights the floor in: their callsign's, or the crew role's for an AI worker. */
function pilotColor(player, isLocal) {
	if (isLocal) return CREW_LOOK.local.identity;
	const crew = player.botRole === "worker" ? CREW_LOOK.worker : CREW_LOOK.teammate;
	return crewCallsigns.rgbOf(player.id) ?? crew.identity;
}
/**
* Looking down the rail for rocks (world units): how far, how finely, the share of the hull's
* radius that must clear, how much farther on the rock's own edge (a share of its radius) is looked
* for, and the beat of the warning light on the ground there (radians per second).
*/
var RAIL_BLOCK = {
	ahead: 900,
	step: 14,
	hull: .8,
	onward: 140,
	edge: .85,
	beat: 9
};
/**
* With a rock closer than `from` (world units along the rail), the way off onto a neighbouring line
* lights up, brighter as the rock nears: the hop is flown ahead in `steps` of `stride`, and has to
* stay clear for `least` of them.
*/
var HOP_AHEAD = {
	from: 420,
	full: 160,
	stride: 14,
	steps: 24,
	least: 14
};
/** The jaws of a refused lock: how long they show, their radii in hull radii, and their arcs. */
var REFUSAL = {
	ms: 420,
	open: 2.3,
	shut: 1.45,
	arc: .62,
	pieces: 8,
	look: {
		color: FIRE,
		halfWidth: 1.6,
		glow: 7,
		alpha: 1,
		occlusion: 0
	}
};
/**
* The flash where a lock strikes: how long, how far it lights the floor and the hull and how
* brightly, and the size of its white-hot spot on the line itself (world units).
*/
var LOCK_STRIKE = {
	seconds: .1,
	reach: 150,
	spot: 24,
	floor: 3,
	body: 3,
	color: [
		1.15,
		1.12,
		1
	]
};
/** A lock that turns a hull's course farther than this (radians) starts its wake afresh. */
var LOCK_SNAP = .2;
function turnBetween(a, b) {
	return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
}
/** 0..1: how close a hull is to a rail's top speed. */
function ridePace(ship) {
	const top = contourLockSpeed(SHIP.MAX_VELOCITY);
	return Math.min(1, Math.hypot(ship.velocity.x, ship.velocity.y) / top);
}
/** 0..1 how far `ship` lies over the pilot's own: 1 while their hulls touch, 0 a hull's width clear. */
function crowding(ship, own) {
	if (!shouldDrawShipHull(own)) return 0;
	const apart = Math.hypot(ship.position.x - own.position.x, ship.position.y - own.position.y);
	const touching = ship.r + own.r;
	return Math.max(0, Math.min(1, 2 - apart / touching));
}
/** Live state the builder remembers between frames to notice new events. */
var SceneBuilder = class {
	lastHealth = /* @__PURE__ */ new Map();
	exploding = /* @__PURE__ */ new Set();
	seenExploding = /* @__PURE__ */ new Set();
	/** The crew in drawing priority, rebuilt each frame. */
	hullOrder = [];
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
	meteorScene = new MeteorScene(() => this.random());
	flameCarry = 0;
	streamlines = new StreamlineTrails();
	streaks = new RailStreaks();
	/** Each pilot's course last frame and whether they were on a rail: a lock turns a hull at once. */
	courses = /* @__PURE__ */ new Map();
	/** Where the camera was last frame, for the star dust's speed streak. */
	lastCamera = {
		seen: false,
		x: 0,
		y: 0
	};
	/** The local pilot's hold on the contours: a new lock pulses, a released or broken one fades. */
	ride = new RideSurge();
	/** Every partner's, by pilot. */
	partnerRides = /* @__PURE__ */ new Map();
	partnerRail = new LockedRail();
	lockedRail = new LockedRail();
	railPoint = {
		x: 0,
		y: 0,
		tx: 1,
		ty: 0
	};
	grindCarry = 0;
	/** Rocks close enough to stand on the rail ahead, rebuilt each frame. */
	nearRocks = [];
	/** Blows running out through the floor: chips, knocks, breaks and lost hulls. */
	strikes = new FloorStrikes();
	/** Contours ringing where a hull flew across them. */
	crossings = new FloorCrossings();
	/** The title launch was flying the pilot in last frame, and when (scene time) it set them down. */
	launching = false;
	landedAt = Number.NEGATIVE_INFINITY;
	/** Motion is off (the setting or the system's request): the floor glows but never moves. */
	still = false;
	shipScene = new ShipScene();
	randomSource = () => this.random();
	seed = 1;
	events = {
		localDamage: 0,
		rockBreaks: 0,
		burstKick: this.rockEffects.burstKick,
		explosions: 0,
		localExploded: false,
		landed: false
	};
	/**
	* A rock left the belt in front of the player. Fed to a furnace, it goes up
	* in golden flame at once; shot apart, it is held white-hot through the break's
	* hold and then shatters into shards of its mineral. `motion` is the
	* break's own report of the rock's drift (px per tick) and spin (rad per
	* tick), which the shards, sparks and smoke carry on.
	*/
	queueRockBreak(roid, motion, furnace, nowMs) {
		this.queuedBreaks += 1;
		const color = furnace ? SWALLOW : mineralLook(roid.material).veinColor;
		const holdSeconds = furnace ? 0 : rockBreakHoldMs(0) / 1e3;
		this.strikes.add("break", roid.position, roid.r, 1, color, holdSeconds);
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
		this.strikes.add("hit", at, 0, 1, mineralLook(roid.material).identity);
		this.rockEffects.queueHit(roid, at, nowMs);
	}
	/**
	* Physical contacts near this pilot: the rocks they touched flash a little
	* and wobble, and where two rocks knock together sparks and dust spray out.
	*/
	queueRockImpacts(impacts) {
		for (const { position, speed } of impacts) {
			const strength = Math.min(1, speed / KNOCK_FULL_SPEED);
			if (strength >= KNOCK_LEAST) this.strikes.add("knock", position, 0, strength, KNOCK_LIGHT);
		}
		this.rockEffects.queueImpacts(impacts);
		this.meteorScene.queueImpacts(impacts);
	}
	reset() {
		this.rockEffects.reset();
		this.meteorScene.reset();
		this.queuedBreaks = 0;
		this.lastHealth.clear();
		this.exploding.clear();
		this.seenExploding.clear();
		this.pendingBreaks.length = 0;
		this.flameCarry = 0;
		this.streamlines.clear();
		this.lastCamera.seen = false;
		this.grindCarry = 0;
		this.ride = new RideSurge();
		this.partnerRides.clear();
		this.strikes.clear();
		this.launching = false;
		this.landedAt = Number.NEGATIVE_INFINITY;
		this.crossings.clear();
		this.courses.clear();
		this.shipScene.reset();
	}
	build(frame, inputs) {
		const events = this.events;
		events.localDamage = 0;
		events.rockBreaks = this.queuedBreaks;
		this.queuedBreaks = 0;
		events.explosions = 0;
		events.localExploded = false;
		this.still = !cameraMotionAllowed();
		const local = inputs.localPlayer.ship;
		this.floor(frame, local, inputs);
		this.partnerLocks(frame, inputs);
		this.headlights(frame, inputs);
		this.wakes(frame, inputs);
		events.landed = this.launching && !inputs.launchingLocal && !this.still;
		this.launching = inputs.launchingLocal;
		if (events.landed) this.touchDown(frame, local);
		this.strikes.emit(frame, this.still);
		this.meteorScene.courses(frame, inputs.meteors, inputs.threats, local);
		this.bolts.length = 0;
		for (const player of inputs.players) this.bolts.push(...player.ship.lasers);
		this.rockEffects.draw(frame, inputs.roids, this.bolts, inputs.nowMs, inputs.dtMs);
		this.court(frame);
		const greeting = Math.max(0, 1 - (frame.time - this.landedAt) / LANDING.flareSeconds);
		this.flameCarry += inputs.dtMs / 1e3 * FLAME_RATE * (1 + LANDING.flare * greeting);
		const flames = Math.floor(this.flameCarry);
		this.flameCarry -= flames;
		emitFurnaces(frame, inputs.nowMs, flames, this.randomSource);
		emitTerrainSpiders(frame);
		this.loot(frame, inputs.loot, inputs.nowMs);
		this.pickups(frame, inputs.pickups);
		frame.openCrewRoom();
		this.ships(frame, inputs);
		this.lockRefusal(frame, local, inputs.nowMs);
		this.meteorScene.bodies(frame, inputs.meteors, inputs.dtMs);
		this.meteorScene.burst(frame);
		this.shots(frame, inputs.players);
		this.bursts(frame);
		this.rockEffects.shineLights(frame, inputs.nowMs);
		return events;
	}
	floor(frame, ship, { contourFocus, dtMs, roids }) {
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
		sheenDrift(this.still ? 0 : frame.time, frame.sheenDrift);
		const terrain = currentTerrainFloor();
		frame.floor = terrain ? floorReliefFor(terrain.heights) : null;
		this.lockFocus(frame, ship, contourFocus, roids, dtMs / 1e3);
		this.boundary(frame);
	}
	/**
	* Light the ridden rail around the ship. A lock is at full strength on the frame it lands
	* and sends a pulse out along the rail both ways (a hop to another level pulses again), and
	* its light runs farther ahead as the ride goes on; the line a press would catch breathes softly, brightest where the hull would meet it; a
	* released lock fades. Where a rock stands in the way, the rail turns red and breaks.
	*/
	lockFocus(frame, ship, focus, roids, seconds) {
		const look = CONTOUR_LOCK_LOOK;
		const ride = this.ride;
		const time = frame.time;
		const out = frame.contourFocus;
		const { x, y } = ship.position;
		const level = focus === null ? null : Math.round(focus.height / TERRAIN.CONTOUR_INTERVAL);
		const step = ride.note(time, focus?.locked ? level : null, ship.contourLockBroke);
		const ended = (time - ride.endedAt) / (ride.broke ? look.breakSeconds : look.releaseSeconds);
		const stutter = ride.broke && !this.still ? .55 + .45 * Math.cos(ended * Math.PI * 9) : 1;
		const dying = ride.broke ? (1 - ended) ** 2 * stutter : 1 - ended;
		const fading = !ride.locked && ended >= 0 && ended < 1 ? dying : 0;
		let strength = 0;
		out.dark = this.still ? 0 : ride.dark(time);
		out.darkShare = 0;
		if (ride.locked) {
			strength = 1;
			out.level = ride.level;
		} else if (level !== null) {
			const breath = Math.sin(time * Math.PI * 2 * look.candidateHz);
			strength = look.candidate + look.candidateSwing * breath;
			if (fading > 0) {
				out.darkShare = level === ride.level ? strength / Math.max(strength, fading) : 0;
				strength = level === ride.level ? Math.max(strength, fading) : fading;
				out.level = ride.level;
			} else out.level = level;
		} else if (fading > 0) {
			strength = fading;
			out.level = ride.level;
		}
		const pulse = (time - ride.engagedAt) / look.pulseSeconds;
		const pulsing = pulse >= 0 && pulse < 1 && out.level === ride.level;
		const rail = this.lockedRail;
		if (strength <= 0 && !pulsing || !rail.locate(frame.contours, out.level, x, y)) return;
		out.strength = strength;
		out.rail = rail.rail;
		out.along = rail.along;
		out.loop = rail.loop;
		out.length = rail.length;
		const course = ship.velocity.x * rail.tangent.tx + ship.velocity.y * rail.tangent.ty;
		const nose = Math.cos(ship.angle) * rail.tangent.tx - Math.sin(ship.angle) * rail.tangent.ty;
		out.way = (Math.abs(course) > .1 ? course : nose) < 0 ? -1 : 1;
		out.hush = ride.hush(time);
		const { reach: struckReach, seconds: struckSeconds } = look.struck;
		const struck = ride.locked ? Math.max(0, 1 - (time - ride.engagedAt) / struckSeconds) ** 2 : 0;
		const ahead = look.ahead + look.rideAhead * ride.charge(time);
		out.ahead = ahead + (struckReach - ahead) * struck;
		out.behind = look.behind + (struckReach - look.behind) * struck;
		out.contact = out.level === ride.level && (ride.locked || fading > 0) ? ride.contact(time) : look.candidateMark;
		const crew = fading > 0 && ride.broke ? RAIL_BREAK_COLOR : CREW_LOOK.local.identity;
		out.color[0] = crew[0];
		out.color[1] = crew[1];
		out.color[2] = crew[2];
		if (fading <= 0) {
			out.blocked = this.railBlock(frame, ship, roids, out.way, ride.locked);
			if (ride.locked && out.blocked > 0 && out.blocked < HOP_AHEAD.from) this.hopGuide(frame, ship, out.blocked);
		}
		if (!this.still && (ride.locked || out.dark > 0)) {
			const { spacing, speed, gain } = look.flow;
			out.flowAt = time * speed % spacing;
			out.flowStrength = gain * ride.charge(time) * ridePace(ship) * Math.min(1, strength);
		}
		if (!pulsing && out.dark > 0) {
			out.pulseReach = whipReach(ended);
			out.pulseStrength = look.whip.gain * (1 - ended) ** .7;
			out.pulseBack = 0;
		} else if (pulsing) {
			out.pulseBack = 1;
			out.pulseReach = look.pulseReach * (1 - (1 - pulse) ** 2);
			out.pulseStrength = look.pulseGain * (1 - pulse);
			for (const way of [-1, 1]) if (rail.pointAt(way * out.pulseReach, this.railPoint)) pushFloorLight(frame, this.railPoint.x, this.railPoint.y, {
				color: crew,
				reach: look.pulseLight.reach,
				intensity: look.pulseLight.intensity * (1 - pulse)
			});
		}
		if (out.level === ride.level) {
			const pace = ridePace(ship);
			ride.emit(frame, rail, out.way, pace, CREW_LOOK.local.identity, this.still, out.blocked);
			this.lockStrike(frame, rail.tangent, (time - ride.engagedAt) / LOCK_STRIKE.seconds);
		}
		if (step.landed) {
			this.particle(frame, PARTICLE_KIND.flash, rail.tangent.x, rail.tangent.y, 0, 0, LOCK_STRIKE.seconds, LOCK_STRIKE.spot, LOCK_STRIKE.spot * .5, LOCK_STRIKE.color, 1, 0);
			this.lockSparks(frame, ship.position, CREW_LOOK.local.identity, 1);
		} else if (step.broke) this.lockSparks(frame, ship.position, RAIL_BREAK_COLOR, look.burst.breakSpeed);
		else if (step.released) {
			const { slingSpeed, sparkSpeed } = look.burst;
			this.lockSparks(frame, ship.position, CREW_LOOK.local.identity, slingSpeed / sparkSpeed, out.way);
		}
		if (ride.locked) this.grindRail(frame, ship, out.way, seconds);
	}
	/** The lock's hit where the hull meets its line, `age` 0..1 of it gone: a hot flash on hull and floor. */
	lockStrike(frame, { x, y }, age) {
		if (!(age >= 0 && age < 1)) return;
		const left = (1 - age) ** 1.5;
		const { reach, floor, body, color } = LOCK_STRIKE;
		pushFloorLight(frame, x, y, {
			color,
			reach,
			intensity: floor * left
		}, true);
		pushBurstLight(frame, x, y, reach, body * left, color);
	}
	/**
	* How far along the rail a ride `way` round it would meet a rock, where each rock will have
	* drifted to by then, up to the rock's edge (0: clear as far as the light runs); the ground
	* there glows red.
	*/
	railBlock(frame, ship, roids, way, riding) {
		const { x, y } = ship.position;
		const near = this.nearRocks;
		near.length = 0;
		for (const roid of roids) {
			const reach = RAIL_BLOCK.ahead + roid.r + ship.r;
			const dx = roid.position.x - x;
			const dy = roid.position.y - y;
			if (dx * dx + dy * dy < reach * reach && roid.health > 0 && rockTakesRam(ship, roid)) near.push(roid);
		}
		if (near.length === 0) return 0;
		const speed = contourLockSpeed(loadoutCruise(ship));
		const point = this.railPoint;
		const { step, ahead } = RAIL_BLOCK;
		const along = this.lockedRail.along * way;
		for (let s = step - (along - Math.floor(along / step) * step); s <= ahead; s += step) {
			if (!this.lockedRail.pointAt(way * s, point)) return 0;
			const rock = this.rockAt(point, s / speed, ship.r);
			if (rock) {
				const edge = this.rockEdge(rock, way, s);
				const beat = this.still ? .8 : .7 + .3 * Math.sin(frame.time * RAIL_BLOCK.beat);
				this.lockedRail.pointAt(way * edge, point);
				emitRailPool(frame, point, rock.r, (riding ? 1 : .5) * beat);
				return edge;
			}
		}
		return 0;
	}
	/** On along the rail from `s`, where the hull would touch it, to the rock itself as it is drawn. */
	rockEdge(rock, way, s) {
		const point = this.railPoint;
		const { x, y } = rock.position;
		const gap = () => Math.hypot(x - point.x, y - point.y) - rock.r * RAIL_BLOCK.edge;
		let last = gap();
		for (let on = s; on < s + RAIL_BLOCK.onward; on += RAIL_BLOCK.step) {
			if (last <= 0 || !this.lockedRail.pointAt(way * (on + RAIL_BLOCK.step), point)) return on;
			const next = gap();
			if (next >= last) return on;
			if (next <= 0) return on + RAIL_BLOCK.step * last / (last - next);
			last = next;
		}
		return s + RAIL_BLOCK.onward;
	}
	/** Lights the clearer of the two hops off a blocked rail; call right after `railBlock` found it blocked. */
	hopGuide(frame, ship, blocked) {
		const lock = ship.contourLock;
		if (!lock) return;
		const { stride, steps, least, from, full } = HOP_AHEAD;
		const speed = contourLockSpeed(loadoutCruise(ship));
		let clearest = [];
		for (const side of [1, -1]) {
			const next = {
				...lock,
				height: lock.height + side * TERRAIN.CONTOUR_INTERVAL
			};
			if (!canHopContour(ship.position, lock, next)) continue;
			let at = {
				x: ship.position.x,
				y: ship.position.y
			};
			const path = [at];
			while (path.length <= steps) {
				const step = contourRailVelocity(at, next, stride);
				if (!step) break;
				at = {
					x: at.x + step.x,
					y: at.y + step.y
				};
				if (this.rockAt(at, path.length * stride / speed, ship.r)) break;
				path.push(at);
			}
			if (path.length > clearest.length) clearest = path;
		}
		if (clearest.length > least) {
			const near = Math.min(1, (from - blocked) / (from - full));
			emitHopGuide(frame, clearest, stride, near, CREW_LOOK.local.identity, this.still);
		}
	}
	/** The one of `nearRocks`, if any, that drifted on for `ticks` is in the way of a hull at `point`. */
	rockAt(point, ticks, hull) {
		return this.nearRocks.find(({ position, velocity, r }) => {
			const dx = position.x + velocity.x * ticks - point.x;
			const dy = position.y + velocity.y * ticks - point.y;
			const reach = r + hull * RAIL_BLOCK.hull;
			return dx * dx + dy * dy < reach * reach;
		});
	}
	/**
	* A Contour Lock the ship could not take: two amber jaws close on the hull and spring open
	* again, clear of it all the while.
	*/
	lockRefusal(frame, ship, nowMs) {
		const age = (nowMs - ship.lockRefusedAt) / REFUSAL.ms;
		if (!(age >= 0 && age < 1) || ship.exploding) return;
		const { x, y } = ship.position;
		const shut = this.still ? .5 : Math.sin(Math.min(1, age * 2.6) * Math.PI) ** .8;
		const radius = ship.r * (REFUSAL.open - (REFUSAL.open - REFUSAL.shut) * shut);
		const look = {
			...REFUSAL.look,
			alpha: (1 - age) ** .7
		};
		for (const side of [Math.PI / 2, -Math.PI / 2]) {
			const middle = -ship.angle + side;
			for (let n = 0; n < REFUSAL.pieces; n++) {
				const a = middle + REFUSAL.arc * (2 * n / REFUSAL.pieces - 1);
				const b = middle + REFUSAL.arc * (2 * (n + 1) / REFUSAL.pieces - 1);
				pushLine(frame, "air", x + Math.cos(a) * radius, y + Math.sin(a) * radius, x + Math.cos(b) * radius, y + Math.sin(b) * radius, look);
			}
		}
	}
	/** Every partner's lock lights and lifts the floor as the local pilot's does, in their callsign color. */
	partnerLocks(frame, inputs) {
		const { time } = frame;
		const rail = this.partnerRail;
		for (const player of inputs.players) {
			if (player.id === inputs.localPlayer.id) continue;
			const { ship } = player;
			const height = ship.exploding ? null : ship.contourLock?.height ?? null;
			let ride = this.partnerRides.get(player.id);
			if (!ride) {
				if (height === null) continue;
				ride = new RideSurge();
				this.partnerRides.set(player.id, ride);
			}
			ride.note(time, height === null ? null : Math.round(height / TERRAIN.CONTOUR_INTERVAL), false);
			const { x, y } = ship.position;
			if (!ride.live(time)) {
				this.partnerRides.delete(player.id);
				continue;
			}
			if (frame.isVisible(x, y, PARTNER_RIDE_REACH) && rail.locate(frame.contours, ride.level, x, y)) {
				const { tx, ty } = rail.tangent;
				const way = ship.velocity.x * tx + ship.velocity.y * ty < 0 ? -1 : 1;
				const crew = pilotColor(player, false);
				for (let c = 0; c < 3; c++) partnerLight[c] = crew[c] * PARTNER_RIDE_LIGHT;
				ride.emit(frame, rail, way, ridePace(ship), partnerLight, this.still);
			}
		}
		for (const id of this.partnerRides.keys()) if (!inputs.players.some((player) => player.id === id)) this.partnerRides.delete(id);
	}
	/**
	* The lock's hit under the hull: sparks thrown along the rail, beneath every body, both ways or
	* (`oneWay`) only on ahead.
	*/
	lockSparks(frame, { x, y }, color, pace, oneWay = 0) {
		const look = CONTOUR_LOCK_LOOK.burst;
		const { tx, ty } = this.lockedRail.tangent;
		for (let i = 0; i < look.sparks; i++) {
			const way = oneWay !== 0 ? oneWay : i % 2 === 0 ? 1 : -1;
			const sideways = (this.random() - .5) * (oneWay !== 0 ? .22 : .5);
			const speed = look.sparkSpeed * pace * (.5 + this.random() * .7);
			this.particle(frame, PARTICLE_KIND.spark, x, y, (tx * way - ty * sideways) * speed, (ty * way + tx * sideways) * speed, .22 + this.random() * .2, 1.9, .4, i < 4 ? RAIL_CORE : color, 1, 5);
		}
	}
	/**
	* On a tight bend the ride grinds the terrace lip: sparks and a little rock dust fly off the
	* outer side of the rail, more of them the tighter the bend and the faster the ship.
	*/
	grindRail(frame, ship, way, seconds) {
		const look = CONTOUR_LOCK_LOOK.grind;
		const rail = this.lockedRail;
		const point = this.railPoint;
		if (!rail.pointAt(-look.span, point)) return;
		const { tx, ty } = point;
		if (!rail.pointAt(look.span, point)) return;
		const turn = Math.atan2(tx * point.ty - ty * point.tx, tx * point.tx + ty * point.ty);
		const tight = (Math.abs(turn) / (2 * look.span) - 1 / look.from) / (1 / look.full - 1 / look.from);
		const pace = Math.min(1, Math.hypot(ship.velocity.x, ship.velocity.y) / SHIP.MAX_VELOCITY);
		const share = Math.min(1, Math.max(0, tight)) * pace;
		this.grindCarry = share > 0 ? this.grindCarry + share * look.rate * seconds : 0;
		const { tangent } = rail;
		const outX = Math.sign(turn) * tangent.ty;
		const outY = -Math.sign(turn) * tangent.tx;
		while (this.grindCarry >= 1) {
			this.grindCarry -= 1;
			const dust = this.random() < .3;
			const speed = look.speed * (dust ? .3 : .6 + this.random() * .8);
			const lean = .35 + this.random() * .5;
			const back = -way * (.35 + this.random() * .5);
			const slip = (this.random() - .5) * look.span;
			this.particle(frame, dust ? PARTICLE_KIND.smoke : PARTICLE_KIND.spark, tangent.x + tangent.tx * slip, tangent.y + tangent.ty * slip, (outX * lean + tangent.tx * back) * speed, (outY * lean + tangent.ty * back) * speed, dust ? .5 + this.random() * .3 : .22 + this.random() * .22, dust ? 2.5 : 1.5, dust ? 11 : .4, dust ? RAIL_DUST : this.random() < .4 ? RAIL_CORE : CREW_LOOK.local.identity, dust ? .16 : .95, dust ? 2.4 : 3.2);
		}
	}
	/** Every flying hull lights the floor ahead of it; wrecks lying in the beam shade it. */
	headlights(frame, inputs) {
		const wrecks = getWorldRemains().filter((asset) => asset.kind === "ship-remains").map((asset) => asset.position);
		const own = inputs.localPlayer.ship;
		this.headlight(frame, own, HEADLIGHT.own, wrecks);
		for (const player of inputs.players) if (player.ship !== own) this.headlight(frame, player.ship, HEADLIGHT.teammate, wrecks);
	}
	headlight(frame, ship, light, wrecks) {
		const { x, y } = ship.position;
		if (ship.exploding || ship.health <= 0 || ship.furnaceTransit || frame.headlightCount >= HEADLIGHT.capacity || !frame.isVisible(x, y, HEADLIGHT.range)) return;
		writeHeadlight(frame.headlights, frame.headlightCount, {
			x,
			y,
			angle: ship.angle,
			light
		}, wrecks);
		frame.headlightCount += 1;
	}
	/**
	* Every pilot pushes a pressure wake through the floor and plucks the contours it crosses. One
	* riding the current also leaves streamlines, and streaks on the lines beside it.
	*/
	wakes(frame, inputs) {
		const localId = inputs.localPlayer.id;
		const time = frame.time;
		for (const player of inputs.players) {
			const ship = player.ship;
			const isLocal = player.id === localId;
			const riding = ship.exploding || !shouldDrawShipHull(ship) ? null : ship.contourLock !== null ? 1 : contourSpeedStrength(ship);
			const color = pilotColor(player, isLocal);
			if (riding !== null && ship.contourLock === null) {
				const speed = Math.hypot(ship.velocity.x, ship.velocity.y) * GAME.FPS;
				this.crossings.note(player.id, time, ship.position, speed, color);
			}
			if (riding !== null) {
				flightVelocity.x = ship.velocity.x * GAME.FPS;
				flightVelocity.y = ship.velocity.y * GAME.FPS;
				if (ship.contourLock === null) emitBow(frame, ship.position, flightVelocity, ship.r, color, this.still);
			}
			const course = Math.atan2(ship.velocity.y, ship.velocity.x);
			const held = this.courses.get(player.id);
			const locked = ship.contourLock !== null;
			if (locked && held && !held.locked && turnBetween(held.course, course) > LOCK_SNAP) this.streamlines.cut(player.id);
			this.courses.set(player.id, {
				course,
				locked
			});
			this.streamlines.record(player.id, time, riding, ship.position.x, ship.position.y, ship.r, color, isLocal ? localFloorColor(color) : color);
			if (riding !== null) this.streaks.emit(frame, ship.position, flightVelocity, riding * ridePace(ship), this.streamlines.ridden(player.id, time), color);
		}
		for (const id of this.courses.keys()) if (!inputs.players.some((player) => player.id === id)) this.courses.delete(id);
		this.streamlines.emit(frame, this.still);
		this.crossings.emit(frame, this.still);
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
			emitBlastFront(frame, blast.position.x, blast.position.y, blast.radius, blast.age);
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
		const blowFrom = (ship) => blowBearing(ship.position, ship.r, [
			{
				bodies: inputs.meteors,
				radius: METEOR.radius
			},
			{
				bodies: getSpiderField().spiders,
				radius: SPIDER.HIT_RADIUS
			},
			{
				bodies: inputs.roids,
				radius: 0
			}
		], inputs.nowMs);
		const order = this.hullOrder;
		order.length = 0;
		for (const player of inputs.players) if (player.id === localId) order.unshift(player);
		else order.push(player);
		for (const player of order) {
			const ship = player.ship;
			if (frame.isVisible(ship.position.x, ship.position.y, HULL_AHEAD)) this.shipScene.expect(ship);
			const isLocal = player.id === localId;
			const crew = isLocal ? "local" : player.botRole === "worker" ? "worker" : "teammate";
			const color = pilotColor(player, isLocal);
			const previous = this.lastHealth.get(player.id);
			this.lastHealth.set(player.id, ship.health);
			if (isLocal && previous !== void 0 && ship.health < previous) this.events.localDamage += previous - ship.health;
			if (ship.exploding) {
				this.seenExploding.add(player.id);
				if (!this.exploding.has(player.id)) {
					this.exploding.add(player.id);
					this.events.explosions += 1;
					this.events.localExploded ||= isLocal;
					this.explode(frame, ship, color);
				}
				continue;
			}
			if (!shouldDrawShipHull(ship)) continue;
			if (!frame.isVisible(ship.position.x, ship.position.y, ship.r * 3)) continue;
			const pool = isLocal ? FLOOR_LIGHT.localShip : FLOOR_LIGHT.crewShip;
			const reach = pool.reach * shipPoolShare(frame);
			pushFloorLight(frame, ship.position.x, ship.position.y, {
				color: isLocal ? localFloorColor(color) : color,
				reach,
				intensity: pool.intensity,
				shadow: Math.min(ship.r * pool.shadow * (ship.contourLock === null ? 1 : 1.2), reach)
			});
			if (isLocal && inputs.launchingLocal) continue;
			this.shipScene.emitHull(frame, {
				id: player.id,
				ship,
				crew,
				color,
				mark: crewCallsigns.markOf(player.id),
				yields: isLocal ? 0 : crowding(ship, inputs.localPlayer.ship),
				cargo: player.cargo / cargoCapacity(ship.kitId)
			}, inputs.dtMs, inputs.nowMs, isStill, blowFrom);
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
				if (!frame.isVisible(x, y, 112) || this.rockEffects.hides(laser)) continue;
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
				pushBolt(frame, player.ship.kitId, x, y, laser.velocity.x / speed, laser.velocity.y / speed, laser.energy ?? 1, rgb);
			}
		}
	}
	bursts(frame) {
		for (const rock of this.pendingBreaks) {
			const count = Math.min(64, 26 + Math.round(rock.radius * .8));
			for (let i = 0; i < count; i++) {
				const angle = this.random() * Math.PI * 2;
				const speed = 40 + this.random() * 240;
				this.particle(frame, PARTICLE_KIND.spark, rock.x, rock.y, rock.vx + Math.cos(angle) * speed, rock.vy + Math.sin(angle) * speed, .45 + this.random() * .4, i % 3 === 0 ? 3.2 : 2.2, .6, i % 4 === 0 ? FIRE : SWALLOW, 1, 3.2);
			}
			for (let i = 0; i < 14; i++) {
				const angle = this.random() * Math.PI * 2;
				const speed = 10 + this.random() * 40;
				this.particle(frame, PARTICLE_KIND.smoke, rock.x, rock.y, rock.vx + Math.cos(angle) * speed, rock.vy + Math.sin(angle) * speed - 30, .9 + this.random() * .5, rock.radius * .35, rock.radius * .9, SMOKE, .55, 1.4);
			}
		}
		this.pendingBreaks.length = 0;
	}
	/**
	* The launch puts its ship down: a ring of light and swell runs out through the contours, dust
	* rolls off the floor under the hull, and the hearths near it flare and ring back.
	*/
	touchDown(frame, ship) {
		const { x, y } = ship.position;
		this.landedAt = frame.time;
		this.strikes.add("land", ship.position, ship.r, 1, CREW_LOOK.local.identity);
		this.strikes.add("land", ship.position, ship.r, .45, CREW_LOOK.local.identity, .16);
		for (const furnace of worldFurnaces.nearby(ship.position, LANDING.hearthReach)) if (worldFurnaces.isLit(furnace.id)) this.strikes.add("land", furnace.position, furnace.radius, .8, FIRE, .28);
		for (let i = 0; i < LANDING.dust; i++) {
			const angle = (i + this.random() * .8) / LANDING.dust * Math.PI * 2;
			const speed = 110 + this.random() * 150;
			const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
			this.particle(frame, PARTICLE_KIND.smoke, x + cos * ship.r * .9, y + sin * ship.r * .9, cos * speed, sin * speed, .9 + this.random() * .7, ship.r * .3, ship.r * (1.1 + this.random() * .7), RAIL_DUST, .34, 2.6);
		}
	}
	explode(frame, ship, identity) {
		const { x, y } = ship.position;
		this.strikes.add("blast", ship.position, ship.r, 1, FIRE);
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
* is written once: a towed rock's smash, then a delivery, the pilot's own hull
* taking damage, a rock the pilot broke, a tow line latching, a mining
* chip, a laser shot. A rock someone else broke is not on it: it has its own
* quiet cue (`wing-break`).
*
* The order is judged the way a phone or a laptop plays it, with everything
* under 250 Hz filtered out: there a smash peaks at least 8 dB over a laser
* shot, a break at least 6 dB over one, a chip about 2 dB over one, and no
* interface sound reaches a break. Read a layer's own level that way too:
* the sub layers add nothing to it. A smash fills the output ceiling, so
* raising it further only flattens it: it stands out because the break is
* held under it.
*/
var LOUDNESS_LADDER = {
	smash: {
		gainDb: -9.5,
		duck: [14, .6],
		reach: 3,
		priority: 9
	},
	delivery: {
		gainDb: -15,
		duck: [10, .4],
		reach: 3,
		priority: 8
	},
	damage: {
		gainDb: -15.5,
		duck: [11, .4],
		reach: 1,
		priority: 7
	},
	break: {
		gainDb: -15,
		duck: [10, .2],
		reach: 1.8,
		priority: 7
	},
	attach: {
		gainDb: -17,
		reach: 1.2,
		priority: 4
	},
	chip: {
		gainDb: -21,
		reach: 1,
		priority: 3
	},
	shot: {
		gainDb: -23,
		duck: [4, .05],
		reach: 1,
		priority: 2
	}
};
var rung = (name) => LOUDNESS_LADDER[name];
var mineral = (prefix) => (options) => `${prefix}-${options.material ?? "rubble"}`;
/** Break cues carry a rock's size as `intensity`: the square root of its share of a colossal rock. */
var BIG_BREAK_INTENSITY = Math.sqrt(80 / ROID.COLOSSAL_MIN_SIZE);
/**
* Every rock that comes apart is led by noise, never by a note: the crack above
* 3 kHz, the distorted 120-600 Hz burst with its grit, and the boom all start
* on the same sample, so a break is one event at any frame rate. The boom is
* the only drop in mining: a chip only pushes (`chip-thump`), at least 5 dB under it. Then the rock comes down: `collapse` is over a second of falling
* pieces, wide, deeper and longer the bigger the rock, and the mineral's own
* ringing `body` colours the hit from far enough back never to turn it into a chime.
*/
var ROCK_BREAK_LAYERS = [
	{
		asset: "impact-crack",
		gainDb: 4
	},
	{
		asset: mineral("burst"),
		gainDb: 4,
		sizePitch: [2, -4]
	},
	{
		asset: mineral("body"),
		gainDb: -6,
		sizePitch: [3, -5]
	},
	{
		asset: "break-boom",
		gainDb: 0,
		sizePitch: [4, -3],
		sizeGainDb: [-1, 2]
	},
	{
		asset: mineral("collapse"),
		gainDb: 5,
		delayMs: 60,
		sizePitch: [4, -4],
		sizeGainDb: [-1, 1]
	},
	{
		asset: "boom",
		gainDb: -1,
		minIntensity: BIG_BREAK_INTENSITY,
		sizeGainDb: [-5, 0]
	}
];
/**
* A towed rock swung into another: a drop to 36 Hz that nothing else in the
* game has, the burst a third lower over a second one torn brighter, the blast,
* and boulders rolling away under it for two seconds, so the biggest event in
* the game is the deepest, the loudest and the longest.
*/
var SMASH_LAYERS = [
	{
		asset: "smash-drop",
		gainDb: 1
	},
	{
		asset: "impact-crack",
		gainDb: 6
	},
	{
		asset: mineral("burst"),
		gainDb: 9,
		sizePitch: [-1, -4]
	},
	{
		asset: "burst-metal",
		gainDb: 6,
		sizePitch: [2, 2]
	},
	{
		asset: "boom",
		gainDb: 1
	},
	{
		asset: mineral("body"),
		gainDb: -12,
		sizePitch: [-3, -7]
	},
	{
		asset: "smash-roll",
		gainDb: 1,
		delayMs: 110,
		sizePitch: [0, -2]
	},
	{
		asset: "burst-rubble",
		gainDb: 1,
		delayMs: 270,
		sizePitch: [-3, -6]
	},
	{
		asset: "boom",
		gainDb: -3,
		delayMs: 640,
		sizePitch: [-2, -5]
	},
	{
		asset: mineral("collapse"),
		gainDb: 2,
		delayMs: 420,
		sizePitch: [-2, -5]
	}
];
/** The rail's catch: a bright snap on the first instant, the coupling's weight, and the light running off. */
var CONTOUR_LOCK_LAYERS = [
	{
		asset: "contour-lock",
		gainDb: 0
	},
	{
		asset: "impact-crack",
		gainDb: -2,
		sizePitch: [6, 6]
	},
	{
		asset: "contour-flick",
		gainDb: -5
	}
];
/**
* The pilot's own hull: plate torn and glass thrown in the first 50 ms, bent steel and a tripped
* alarm falling over a low thump, the plate denting, then the frame groaning and sparking for a second
* after the blow. No rock breaks with any of these.
*/
var HULL_LAYERS = [
	{
		asset: "hull-shard",
		gainDb: 6,
		sizePitch: [2, -2]
	},
	{
		asset: "hull-hit",
		gainDb: 4,
		sizePitch: [2, -2]
	},
	{
		asset: "hull-plate",
		gainDb: -3,
		sizePitch: [1, -2]
	},
	{
		asset: "hull-groan",
		gainDb: 1,
		delayMs: 90,
		sizePitch: [2, -2],
		sizeGainDb: [-4, 1]
	}
];
/** A ship lost: its reactor running down and its bulkheads going one by one, over the plate. */
var SHIP_DEATH_LAYERS = [
	{
		asset: "ship-collapse",
		gainDb: 6
	},
	{
		asset: "hull-plate",
		gainDb: 0,
		sizePitch: [-5, -5]
	},
	{
		asset: "hull-groan",
		gainDb: -1,
		delayMs: 500,
		sizePitch: [-6, -6]
	}
];
/**
* A chip on a deposit: the mineral's own voice (ice glassy, metal ringing,
* crystal chiming, rubble dry) over a short dry knock in the rock's chest.
* It keeps one level from the first blow to the last: a worn deposit is heard
* in pitch and brightness, a crack that starts once it has lost a quarter and a
* trickle of grit a beat later. Under it the pilot feels a push at 60-100 Hz that grows as the rock
* gives; the last one stays at least 5 dB under the break it leads to. Between the shots a worn deposit goes on
* cracking by itself (`rock-stress` and the `rock-groan` loop).
*/
var CHIP_LAYERS = [
	{
		asset: mineral("hit"),
		gainDb: 0
	},
	{
		asset: "chip-knock",
		gainDb: -4,
		wearPitch: [-2, 3]
	},
	{
		asset: "chip-thump",
		gainDb: -3,
		wearGainDb: [-5, 1.5],
		wearPitch: [4, -1]
	},
	{
		asset: "impact-crack",
		gainDb: -8,
		minWear: .25,
		wearGainDb: [-8, 2]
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
		gainJitterDb: 1,
		minIntervalMs: 20
	},
	/**
	* Another pilot's laser: the same gun two layers back, dulled, and never quite on the
	* beat its trigger keeps, so a wingman's firing reads as company and not as a clock.
	*/
	"wing-shot": {
		...base,
		asset: kitLaser,
		gainDb: -33,
		voices: 4,
		pitchJitter: 3,
		gainJitterDb: 4,
		swayMs: 80,
		toneHz: 3200,
		side: .4,
		minIntervalMs: 90,
		priority: 1
	},
	"mining-hit": {
		...base,
		...rung("chip"),
		layers: CHIP_LAYERS,
		voices: 6,
		pitchJitter: 1,
		gainJitterDb: 1,
		rise: 5,
		minIntervalMs: 25
	},
	/** A worn deposit cracking by itself between shots, louder and closer together as it nears its break. */
	"rock-stress": {
		...base,
		asset: "rock-stress",
		gainDb: -22,
		voices: 2,
		pitchJitter: 2.5,
		gainJitterDb: 2.5,
		minIntervalMs: 140,
		priority: 1
	},
	/** A wingman's chip on a deposit: the same mineral voice a layer back, still climbing with wear. */
	"wing-hit": {
		...base,
		asset: mineral("hit"),
		gainDb: -27,
		voices: 4,
		pitchJitter: 3,
		gainJitterDb: 4,
		rise: 3,
		swayMs: 60,
		toneHz: 2600,
		side: .4,
		minIntervalMs: 90,
		priority: 2
	},
	/** `intensity` is the rock's size: a bigger rock rings lower, rattles longer and, past a size, blasts. */
	"rock-break": {
		...base,
		...rung("break"),
		layers: ROCK_BREAK_LAYERS,
		chokes: [
			"shot",
			"mining-hit",
			"rock-stress"
		],
		voices: 4,
		pitchJitter: 1.6,
		gainJitterDb: .5
	},
	/**
	* A rock somebody else broke: its burst and its fall, dulled, thrown to the side it is on and
	* never more than two at once, with no drop, no duck and no answer from the band. In a dense
	* field a crew of three breaks a rock a second, and only the pilot's own may stop the mix.
	*/
	"wing-break": {
		...base,
		layers: [{
			asset: mineral("burst"),
			gainDb: 0,
			sizePitch: [2, -4]
		}, {
			asset: mineral("collapse"),
			gainDb: -5,
			delayMs: 60,
			sizePitch: [4, -3]
		}],
		gainDb: -23,
		voices: 2,
		pitchJitter: 2,
		gainJitterDb: 2,
		side: .45,
		toneHz: 2400,
		minIntervalMs: 160,
		reach: 1.4,
		priority: 2
	},
	/** Both rocks of a smash break on one frame; the guard voices the pair as one blow. */
	"tow-smash": {
		...base,
		...rung("smash"),
		layers: SMASH_LAYERS,
		chokes: [
			"shot",
			"mining-hit",
			"rock-stress"
		],
		voices: 2,
		pitchJitter: 1.2,
		gainJitterDb: 0,
		minIntervalMs: 150
	},
	"ship-death": {
		...base,
		...rung("damage"),
		layers: SHIP_DEATH_LAYERS,
		voices: 3,
		duck: [12, 1.2],
		reach: 2.2
	},
	"hull-damage": {
		...base,
		...rung("damage"),
		bus: "focus",
		layers: HULL_LAYERS,
		voices: 2,
		pitchJitter: 1.2,
		muffle: [900, .35],
		minIntervalMs: 60
	},
	/**
	* A blow spilled ore from the hold: as loud as a hull hit, since it can cost as much, and its
	* own shape, a crate splitting and pieces tumbling away. `intensity` is the size of the spill.
	*/
	"cargo-spill": {
		...base,
		...rung("damage"),
		bus: "focus",
		layers: [
			{
				asset: "cargo-spill",
				gainDb: 0
			},
			{
				asset: "impact-crack",
				gainDb: -7
			},
			{
				asset: "impact-sub",
				gainDb: -4
			}
		],
		voices: 2,
		pitchJitter: .8,
		minIntervalMs: 60
	},
	/** The hull still grinding after a blow: the plate crunching a layer back, with no alarm, no muffle and no news for the score. */
	"hull-scuff": {
		...base,
		bus: "focus",
		asset: "hull-plate",
		gainDb: -24,
		voices: 1,
		pitchJitter: 2.5,
		gainJitterDb: 2,
		minIntervalMs: 180,
		priority: 4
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
		gainDb: -20,
		voices: 3,
		duck: [6, .2]
	},
	"tow-release": {
		...base,
		...rung("attach"),
		asset: "tow-release",
		gainDb: -22,
		voices: 2
	},
	/**
	* The tow line giving a little as pull builds or the cargo swings: a tighter line (`progress`)
	* cries higher and tears more grit off its lay, a heavier cargo (`intensity`) drags it all down
	* and heaves: a push of air and a dull knock as its weight comes onto the line. It comes every second
	* or two of a haul, so it stays well under a break: the smash a haul leads to owns the top.
	*/
	"tow-creak": {
		...base,
		...rung("attach"),
		layers: [
			{
				asset: "tow-creak",
				gainDb: 0,
				sizePitch: [5, -6]
			},
			{
				asset: "debris-rubble",
				gainDb: -8,
				wearGainDb: [-14, 2],
				sizePitch: [4, -3]
			},
			{
				asset: "impact-sub",
				gainDb: 0,
				sizePitch: [4, -4],
				sizeGainDb: [-12, -4]
			},
			{
				asset: "body-rubble",
				gainDb: -4,
				sizePitch: [0, -7],
				sizeGainDb: [-8, -2]
			}
		],
		gainDb: -17,
		rise: 9,
		voices: 3,
		pitchJitter: 2.5,
		gainJitterDb: 2,
		minIntervalMs: 90
	},
	/** The line snatching at its cargo: a steel string struck by a sudden load, harder the bigger the jump (`intensity`). */
	"tow-twang": {
		...base,
		...rung("attach"),
		asset: "tow-twang",
		gainDb: -18,
		voices: 2,
		pitchJitter: 1.5,
		minIntervalMs: 350
	},
	/** A tow line parting as its cargo breaks: it rides on the break, a rung under it. */
	"tow-snap": {
		...base,
		...rung("attach"),
		asset: "tow-snap",
		gainDb: -17,
		voices: 2
	},
	/** The furnace taking cargo: a roaring flare on the frame the rock vanishes, a fireball and a push of air under it. */
	"furnace-swallow": {
		...base,
		...rung("delivery"),
		layers: [
			{
				asset: "impact-crack",
				gainDb: -2
			},
			{
				asset: "furnace-swallow",
				gainDb: 6
			},
			{
				asset: "boom",
				gainDb: 1
			},
			{
				asset: "impact-sub",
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
		gainDb: -20,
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
		gainDb: -19,
		voices: 3,
		pitchJitter: 0,
		gainJitterDb: .6,
		priority: 3
	},
	"tap-eject": {
		...base,
		asset: "tap-eject",
		gainDb: -17,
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
	/** The rail catching the hull: a clunk with weight, and the score steps back for it. */
	"contour-lock": {
		...base,
		layers: CONTOUR_LOCK_LAYERS,
		gainDb: -15,
		duck: [4, .14],
		voices: 2,
		pitchJitter: 0,
		priority: 4
	},
	"contour-release": {
		...base,
		asset: "contour-release",
		gainDb: -21,
		voices: 2,
		pitchJitter: 0,
		priority: 3
	},
	/** The rail lost, not let go: a snapped cable over the held chord falling away. */
	"contour-break": {
		...base,
		asset: "contour-break",
		gainDb: -13,
		duck: [3, .16],
		voices: 1,
		pitchJitter: 0,
		priority: 4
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
		gainDb: -14,
		voices: 2,
		pitchJitter: 0,
		priority: 3
	},
	/** The hull thrown into a new hard bank: air folding over it, panned toward the turn. */
	"bank-whoosh": {
		...base,
		bus: "air",
		asset: "bank-whoosh",
		gainDb: -14,
		voices: 1,
		pitchJitter: 4,
		gainJitterDb: 3,
		minIntervalMs: 2500,
		priority: 1
	},
	/** The engine catching as the brake lets go. */
	"thrust-burst": {
		...base,
		bus: "air",
		asset: "thrust-burst",
		gainDb: -21,
		voices: 2,
		pitchJitter: 1,
		gainJitterDb: 1.5,
		minIntervalMs: 500,
		priority: 1
	},
	/** A rock skimming past the hull at speed: air, panned toward the rock, a little louder the faster the pass, and under the pilot's own hits. */
	"pass-by": {
		...base,
		bus: "air",
		layers: [{
			asset: "pass-by",
			gainDb: 0,
			sizePitch: [6, -7]
		}],
		gainDb: -13,
		voices: 3,
		pitchJitter: 2.5,
		gainJitterDb: 3,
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
	/**
	* One pip of the collision warning, from the side the danger comes from. The HUD plays it
	* again and again as the blow nears, each sooner and higher than the last
	* (`ThreatWarning`), so a pilot hears how long is left without looking.
	*/
	"threat-tone": {
		...base,
		bus: "focus",
		asset: "threat-tone",
		gainDb: -17,
		voices: 2,
		pitchJitter: 0,
		gainJitterDb: 0,
		minIntervalMs: 60,
		reach: 2,
		priority: 8
	},
	/** A meteor called on the pilot went by: the held breath let go. */
	"threat-clear": {
		...base,
		bus: "ui",
		layers: [{
			asset: "contour-flick",
			gainDb: 0
		}, {
			asset: "ui-confirm",
			gainDb: -6,
			delayMs: 40
		}],
		gainDb: -9,
		voices: 1,
		pitchJitter: .2,
		gainJitterDb: 0,
		minIntervalMs: 300,
		priority: 5
	},
	/** A meteor bursting on a hull: the blast over a cracked plate, heard across the screen. */
	"meteor-burst": {
		...base,
		...rung("break"),
		layers: [
			{
				asset: "boom",
				gainDb: 3
			},
			{
				asset: "impact-crack",
				gainDb: 4
			},
			{
				asset: "body-rubble",
				gainDb: 2,
				sizePitch: [-4, -4]
			},
			{
				asset: "debris-rubble",
				gainDb: -4,
				delayMs: 60
			}
		],
		voices: 2,
		pitchJitter: 1,
		minIntervalMs: 60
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
		gainDb: -19,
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
		gainDb: -17,
		voices: 2,
		pitchJitter: 0,
		priority: 2
	},
	"select-hauler": {
		...base,
		bus: "ui",
		asset: "select-hauler",
		gainDb: -16,
		voices: 2,
		pitchJitter: 0,
		priority: 2
	},
	/**
	* Enter Universe: spool, a held breath, the ignition hit on the launch's flash, and the ship
	* tearing away.
	*/
	"launch-ignition": {
		...base,
		bus: "focus",
		asset: "launch-ignition",
		gainDb: -8,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		priority: 9
	},
	/** The launch sets the ship down in play as the HUD arrives, and the whole band comes in. */
	"launch-landing": {
		...base,
		bus: "focus",
		asset: "launch-landing",
		gainDb: -4,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		priority: 9
	},
	/**
	* The HUD's credits counter taking a furnace's payout as its flying figure lands: a small confirm
	* under the reward chord and the delivery stinger, which own the moment. Interface sounds never
	* reach a break's level.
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
		gainDb: -12.5,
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
		gainDb: -12,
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
		gainDb: -14,
		voices: 2,
		pitchJitter: .4,
		minIntervalMs: 110,
		priority: 3
	},
	/** Another rock broken before the last one went cold: the same bell, a step higher each time. */
	"hud-chain": {
		...base,
		bus: "ui",
		asset: "ui-confirm",
		gainDb: -13,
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
		gainDb: -13,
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
		gainDb: -18,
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
		gainDb: -12,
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
		gainDb: -11,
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
		gainDb: -12,
		voices: 4,
		pitchJitter: .8,
		gainJitterDb: 1.5,
		minIntervalMs: 20,
		priority: 2,
		duck: [4, .15]
	},
	/**
	* Reassembly: the servo pulls the modules home. It starts before they touch, so the room is
	* already hushed when `hangar-lock` lands.
	*/
	"hangar-seat": {
		...base,
		bus: "ui",
		asset: "hangar-seat",
		gainDb: -5,
		voices: 1,
		pitchJitter: .3,
		priority: 4,
		duck: [12, .9]
	},
	/** The last module home: one heavy blow of metal with a long tail, the loudest beat in the hangar. */
	"hangar-lock": {
		...base,
		bus: "ui",
		layers: [
			{
				asset: "body-metal",
				gainDb: 0,
				sizePitch: [-7, -7]
			},
			{
				asset: "hull-plate",
				gainDb: -3,
				sizePitch: [-5, -5]
			},
			{
				asset: "impact-sub",
				gainDb: 0
			},
			{
				asset: "smash-roll",
				gainDb: -7,
				delayMs: 15,
				sizePitch: [-3, -3]
			},
			{
				asset: "debris-metal",
				gainDb: -13,
				delayMs: 70,
				sizePitch: [-4, -4]
			}
		],
		gainDb: -6,
		voices: 1,
		pitchJitter: 0,
		gainJitterDb: 0,
		priority: 8,
		duck: [14, .5]
	},
	/** The bay doors parting as the hangar opens. */
	"hangar-door": {
		...base,
		bus: "ui",
		layers: [{
			asset: "hangar-whoosh",
			gainDb: 0,
			sizePitch: [-6, -6]
		}, {
			asset: "hangar-unlatch",
			gainDb: -4,
			sizePitch: [-5, -5]
		}],
		gainDb: -11,
		voices: 1,
		pitchJitter: 0,
		priority: 3
	},
	/** The refitted engines lighting as the blow rings off. */
	"hangar-ignite": {
		...base,
		bus: "ui",
		asset: "thrust-burst",
		gainDb: -11,
		voices: 1,
		pitchJitter: .5,
		priority: 3
	},
	/** A module swapped in on the mount. */
	"hangar-swap": {
		...base,
		bus: "ui",
		asset: "hangar-swap",
		gainDb: -9,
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
		layers: [{
			asset: mineral("body"),
			gainDb: 0,
			sizePitch: [2, -4]
		}, {
			asset: "impact-crack",
			gainDb: -7,
			minIntensity: .3
		}],
		gainDb: -21,
		voices: 2,
		pitchJitter: 2,
		gainJitterDb: 2.5,
		minIntervalMs: 1200,
		priority: 1
	}
};
/** Silence stored ahead of a phrase's first beat, so neither the encoder's pre-echo nor a decoder's delay clips it. */
var SCORE_LEAD_SECONDS = .05;
/** Pitch class of a chord's root (0 is C) and whether its third is minor. */
var CHORD_ROOTS = {
	Am: {
		root: 9,
		minor: true
	},
	C: {
		root: 0,
		minor: false
	},
	Dm: {
		root: 2,
		minor: true
	},
	Em: {
		root: 4,
		minor: true
	},
	F: {
		root: 5,
		minor: false
	},
	G: {
		root: 7,
		minor: false
	},
	Bb: {
		root: 10,
		minor: false
	},
	E: {
		root: 4,
		minor: false
	}
};
var SCORE_SECTIONS = [
	"explore",
	"home",
	"work",
	"danger"
];
/**
* A phrase's layers. `core` is everything that belongs in the middle of the field (kick, bass,
* snare), stored in mono; `bed` the harmony, the tune and the air round it; `lift` what the band
* adds as the moment asks for more: flight, effort, the hearth coming close.
*/
var SCORE_LAYERS = [
	"core",
	"bed",
	"lift"
];
/** One chord a bar, four phrases a section: A, A answered, B, B answered. */
var SCORE_CHORDS = {
	explore: [
		[
			"Am",
			"Am",
			"F",
			"F",
			"C",
			"C",
			"Em",
			"G"
		],
		[
			"Am",
			"Am",
			"F",
			"F",
			"Dm",
			"Dm",
			"Em",
			"G"
		],
		[
			"F",
			"F",
			"G",
			"G",
			"C",
			"C",
			"Am",
			"Am"
		],
		[
			"F",
			"F",
			"Em",
			"Em",
			"Dm",
			"Dm",
			"G",
			"G"
		]
	],
	home: [
		[
			"C",
			"C",
			"F",
			"F",
			"Am",
			"G",
			"F",
			"G"
		],
		[
			"C",
			"Em",
			"F",
			"G",
			"Am",
			"Em",
			"F",
			"G"
		],
		[
			"F",
			"G",
			"Em",
			"Am",
			"F",
			"G",
			"C",
			"C"
		],
		[
			"F",
			"G",
			"Em",
			"Am",
			"Dm",
			"G",
			"C",
			"G"
		]
	],
	work: [
		[
			"Dm",
			"Dm",
			"Bb",
			"C",
			"Dm",
			"Dm",
			"F",
			"G"
		],
		[
			"Dm",
			"Dm",
			"Bb",
			"C",
			"Am",
			"Am",
			"Bb",
			"C"
		],
		[
			"Bb",
			"Bb",
			"F",
			"F",
			"C",
			"C",
			"Dm",
			"Dm"
		],
		[
			"Bb",
			"F",
			"C",
			"Dm",
			"Bb",
			"F",
			"G",
			"Am"
		]
	],
	danger: [
		[
			"Em",
			"Em",
			"F",
			"F",
			"Em",
			"Em",
			"G",
			"F"
		],
		[
			"Em",
			"Em",
			"F",
			"F",
			"Am",
			"Am",
			"Bb",
			"E"
		],
		[
			"Am",
			"Am",
			"Bb",
			"Bb",
			"Am",
			"Am",
			"F",
			"E"
		],
		[
			"F",
			"F",
			"G",
			"G",
			"Am",
			"Bb",
			"E",
			"E"
		]
	]
};
/**
* The chords the chord-aware stingers are rendered in, one variant each. The rest are the same
* voicing a semitone or two away, played that much faster or slower, so eight chords cost four files.
*/
var STINGER_CHORDS = [
	"Am",
	"Dm",
	"F",
	"C"
];
/** The rendered variant that voices `chord`, and the semitones to shift it by. */
function stingerVoicing(chord) {
	const { root, minor } = CHORD_ROOTS[chord];
	let best = {
		variant: 0,
		semitones: 12
	};
	for (const [variant, rendered] of STINGER_CHORDS.entries()) {
		const from = CHORD_ROOTS[rendered];
		const semitones = (root - from.root + 18) % 12 - 6;
		if (from.minor === minor && Math.abs(semitones) < Math.abs(best.semitones)) best = {
			variant,
			semitones
		};
	}
	return best;
}
/**
* The arrangement of each pass through a section's four phrases. The first plays everything; the
* next ones take a layer away for a few bars, so the same writing is a drum break, a breakdown or a tune
* left alone. With the fills on a cycle of their own, no pass sounds like another for over
* three minutes.
*/
var PASSES = {
	explore: [
		[
			[],
			[],
			[],
			[]
		],
		[
			[{
				layer: "core",
				from: 0,
				to: 4
			}],
			[{
				layer: "lift",
				from: 0,
				to: 4
			}],
			[{
				layer: "core",
				from: 0,
				to: 2
			}],
			[{
				layer: "core",
				from: 6,
				to: 8
			}]
		],
		[
			[{
				layer: "lift",
				from: 0,
				to: 6
			}],
			[{
				layer: "core",
				from: 4,
				to: 6
			}],
			[{
				layer: "lift",
				from: 4,
				to: 8
			}],
			[{
				layer: "core",
				from: 0,
				to: 4
			}]
		]
	],
	home: [
		[
			[],
			[],
			[],
			[]
		],
		[
			[{
				layer: "core",
				from: 0,
				to: 2
			}],
			[{
				layer: "lift",
				from: 4,
				to: 8
			}],
			[{
				layer: "core",
				from: 6,
				to: 8
			}],
			[{
				layer: "lift",
				from: 0,
				to: 4
			}]
		],
		[
			[{
				layer: "lift",
				from: 0,
				to: 4
			}],
			[{
				layer: "core",
				from: 0,
				to: 2
			}],
			[{
				layer: "bed",
				from: 0,
				to: 2
			}],
			[{
				layer: "core",
				from: 6,
				to: 7
			}]
		]
	],
	work: [
		[
			[],
			[],
			[],
			[]
		],
		[
			[{
				layer: "bed",
				from: 0,
				to: 2
			}],
			[{
				layer: "core",
				from: 6,
				to: 7
			}],
			[{
				layer: "lift",
				from: 0,
				to: 4
			}],
			[{
				layer: "bed",
				from: 4,
				to: 6
			}]
		],
		[
			[{
				layer: "lift",
				from: 4,
				to: 8
			}],
			[{
				layer: "bed",
				from: 0,
				to: 4
			}],
			[{
				layer: "core",
				from: 0,
				to: 1
			}],
			[{
				layer: "lift",
				from: 0,
				to: 4
			}]
		]
	],
	danger: [
		[
			[],
			[],
			[],
			[]
		],
		[
			[{
				layer: "lift",
				from: 0,
				to: 2
			}],
			[{
				layer: "core",
				from: 7,
				to: 7.5
			}],
			[{
				layer: "bed",
				from: 0,
				to: 2
			}],
			[{
				layer: "lift",
				from: 4,
				to: 6
			}]
		],
		[
			[{
				layer: "bed",
				from: 4,
				to: 6
			}],
			[{
				layer: "lift",
				from: 0,
				to: 4
			}],
			[{
				layer: "core",
				from: 3.5,
				to: 4
			}],
			[{
				layer: "bed",
				from: 0,
				to: 2
			}]
		]
	]
};
/** The phrase a section plays on its `count`th turn (from 0), however long the session. */
function planPhrase(section, count) {
	const phrase = count % SCORE_CHORDS[section].length;
	const passes = PASSES[section];
	const pass = Math.floor(count / SCORE_CHORDS[section].length) % passes.length;
	const turn = count % 5;
	return {
		phrase,
		rests: passes[pass]?.[phrase] ?? [],
		fill: turn < 3 ? turn : null
	};
}
/** The chord a phrase plays `seconds` after its first beat. */
function chordInPhrase(section, phrase, seconds) {
	const bars = SCORE_CHORDS[section][phrase] ?? SCORE_CHORDS[section][0];
	const bar = Math.floor(seconds / 2 + 1e-6);
	return bars[Math.min(7, Math.max(0, bar))] ?? bars[0];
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
/** Seconds of swell before the Enter Universe stinger lands on its downbeat. */
var LAUNCH_SWELL_SECONDS = 1.2;
var barSeconds = (bpm) => 240 / bpm;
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
	"burst-ice": {
		kind: "oneShot",
		variants: 4
	},
	"burst-metal": {
		kind: "oneShot",
		variants: 4
	},
	"burst-rubble": {
		kind: "oneShot",
		variants: 4
	},
	"burst-crystal": {
		kind: "oneShot",
		variants: 4
	},
	"break-boom": {
		kind: "oneShot",
		variants: 4
	},
	"collapse-ice": {
		kind: "oneShot",
		variants: 3
	},
	"collapse-metal": {
		kind: "oneShot",
		variants: 3
	},
	"collapse-rubble": {
		kind: "oneShot",
		variants: 3
	},
	"collapse-crystal": {
		kind: "oneShot",
		variants: 3
	},
	boom: {
		kind: "oneShot",
		variants: 3
	},
	"smash-drop": {
		kind: "oneShot",
		variants: 3
	},
	"chip-knock": {
		kind: "oneShot",
		variants: 4
	},
	"chip-thump": {
		kind: "oneShot",
		variants: 4
	},
	"hull-shard": {
		kind: "oneShot",
		variants: 3
	},
	"hull-hit": {
		kind: "oneShot",
		variants: 3
	},
	"ship-collapse": {
		kind: "oneShot",
		variants: 2
	},
	"smash-roll": {
		kind: "oneShot",
		variants: 3
	},
	"hull-plate": {
		kind: "oneShot",
		variants: 4
	},
	"cargo-spill": {
		kind: "oneShot",
		variants: 3
	},
	"hull-groan": {
		kind: "oneShot",
		variants: 3
	},
	"hull-alarm": {
		kind: "oneShot",
		variants: 1
	},
	"rock-stress": {
		kind: "oneShot",
		variants: 6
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
		variants: 8
	},
	"tow-twang": {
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
	"contour-break": {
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
		variants: 6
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
	"launch-landing": {
		kind: "oneShot",
		variants: 1
	},
	warning: {
		kind: "oneShot",
		variants: 1
	},
	"threat-tone": {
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
		seconds: 4
	},
	"tow-drag": {
		kind: "loop",
		seconds: 4
	},
	"rock-scrape": {
		kind: "loop",
		seconds: 2
	},
	"rock-groan": {
		kind: "loop",
		seconds: 4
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
	"title-hit": {
		kind: "stinger",
		variants: 1
	},
	"score-fill": {
		kind: "stinger",
		variants: 3
	},
	"score-slam": {
		kind: "stinger",
		variants: 1
	},
	"stinger-launch": {
		kind: "stinger",
		variants: 1
	},
	"stinger-break": {
		kind: "stinger",
		variants: STINGER_CHORDS.length
	},
	"stinger-delivery": {
		kind: "stinger",
		variants: STINGER_CHORDS.length
	},
	"stinger-smash": {
		kind: "stinger",
		variants: STINGER_CHORDS.length
	},
	"stinger-milestone": {
		kind: "stinger",
		variants: 1
	},
	"stinger-hurt": {
		kind: "stinger",
		variants: STINGER_CHORDS.length
	},
	"stinger-death": {
		kind: "stinger",
		variants: 1
	},
	"stinger-discovery": {
		kind: "stinger",
		variants: STINGER_CHORDS.length
	},
	"stinger-build": {
		kind: "stinger",
		variants: 1
	}
};
function phraseAsset(section, layer) {
	return `score-${section}-${layer}`;
}
var PHRASE_ASSETS = Object.fromEntries(SCORE_SECTIONS.flatMap((section) => SCORE_LAYERS.map((layer) => [phraseAsset(section, layer), {
	kind: "phrase",
	variants: SCORE_CHORDS[section].length
}])));
var ALL_ASSETS = {
	...SFX_ASSETS,
	...MUSIC_ASSETS,
	...PHRASE_ASSETS
};
function groupOf(id) {
	return id in SFX_ASSETS ? "sfx" : "music";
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
* Decoders differ in how much of an MP3's encoder delay they keep, and the
* encoder smears a faint echo of a hard attack up to 20 ms ahead of it, so a
* one-shot remembers where its attack really is and plays from there: a laser
* speaks on the frame it is fired on every browser, and the layers of a break
* land on one sample. Loops
* need no such care: they are stored with wrapped padding on both sides.
*/
/** The stretch of a decoded file the attack is looked for in: more than any decoder's delay. */
var ONSET_WINDOW_SECONDS = .08;
/** The attack is where the sound first reaches this share of that stretch's loudest sample: over any pre-echo. */
var ONSET_SHARE = .2;
/** Start this far ahead of it, so its own first edge is kept. */
var ONSET_LEAD_SECONDS = .001;
var owner$1;
var pending = /* @__PURE__ */ new Map();
var ready = /* @__PURE__ */ new Map();
function onsetSeconds(buffer) {
	const window = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel).subarray(0, buffer.sampleRate * ONSET_WINDOW_SECONDS));
	const loudest = Math.max(...window.map((data) => data.reduce((top, v) => Math.max(top, Math.abs(v)), 0)));
	const attack = Math.min(...window.map((data) => data.findIndex((v) => Math.abs(v) >= loudest * ONSET_SHARE)).filter((at) => at >= 0));
	return Math.max(0, attack / buffer.sampleRate - ONSET_LEAD_SECONDS);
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
		if (owner$1 !== context) return null;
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
		if (pending.has(id)) ready.set(id, decoded);
		return decoded;
	} catch (error) {
		if (owner$1 === context) logger.error("SOUND", "Failed to load sound", error instanceof Error ? error : new Error(String(error)), { asset: id });
		return null;
	}
}
/** Start (or join) loading an asset for this context. Failures are logged once and stay failed. */
function requestAsset(context, id) {
	if (owner$1 !== context) {
		resetSampleBank();
		owner$1 = context;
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
	return owner$1 === context ? ready.get(id) : void 0;
}
/** Let a large asset go once it is no longer near use; asking for it again loads it afresh. */
function releaseAsset(id) {
	pending.delete(id);
	ready.delete(id);
}
/** Forget every buffer of a retired context; late decodes are discarded. */
function resetSampleBank() {
	owner$1 = void 0;
	pending.clear();
	ready.clear();
}

var barsToMs = (bars) => bars * 2 * 1e3;
/** The section a cue asks for, and the bars it holds: the pilot's own cues, and a smash heard nearby. */
var CUE_SECTION = {
	"mining-hit": ["work", 4],
	"tow-smash": ["work", 4],
	"hull-damage": ["danger", 2.5],
	"cargo-spill": ["danger", 2.5]
};
/** Bars danger plays on after a hunter gives up. */
var THREAT_TAIL_BARS = 2.5;
var SMASH_BARS = 3;
/** A smash farther off than this leaves the score alone. */
var NEARBY_VOLUME = .35;
var workUntil = Number.NEGATIVE_INFINITY;
/** Until when a line that let its cargo go still counts as a haul, which the hearth comes before. */
var haulUntil = Number.NEGATIVE_INFINITY;
var dangerUntil = Number.NEGATIVE_INFINITY;
/** Until when a payoff keeps the band full out, whatever its section. */
var fullUntil = Number.NEGATIVE_INFINITY;
/** The launch is in flight: from Enter Universe until it sets the ship down in play. */
var launchFlying = false;
var launchedAt = 0;
/**
* The score holds its breath from the click to the landing, so the spool-up, the ignition and
* the ship's pass stand in open space and the band has somewhere to land. A launch that a slow
* machine or a late server holds in the air past this long after the click (ms), half a bar past
* its landing, lets the breath go and the band carries the wait.
*/
var LAUNCH_BUILD = .85;
var LAUNCH_LATE_MS = (LAUNCH_SWELL_SECONDS + 4) * 1e3;
/** How hard the rock on the tow line is pulling, 0..1, or null with nothing on it. */
var towLoad = null;
/**
* When the line took the cargo it holds. A haul has no blows of its own to carry it, so the band
* starts it well up; it then builds over the haul's length, with the line's own pull a smaller
* share, so a long tow goes somewhere instead of starting full.
*/
var haulSince = 0;
var HAUL_BUILD_MS = 12e3;
var HAUL_START = .6;
var HAUL_BUILD = .3;
/** How worn the last chip left the rock being mined, or full for the one just broken, and until when that counts. */
var wear = {
	level: 0,
	heldUntil: Number.NEGATIVE_INFINITY
};
/**
* A rock this worn under the pilot's laser is about to go: from that chip the score holds its breath,
* so no kick lands under the last blow and the break arrives in open space. A pilot who stops
* shooting for this long (ms) lets it go.
*/
var BRINK_WEAR = .6;
var BRINK_BUILD = .85;
var BRINK_HOLD_MS = 800;
var brinkUntil = Number.NEGATIVE_INFINITY;
/** 0..1 how the ship is flown, eased so the plucks swell and settle instead of twitching. */
var flow = 0;
/** 0..1 how near a contact is: cargo about to strike or be swallowed, or the hull about to ram. */
var approach = 0;
/**
* 0..1 how near the lit furnace in reach is, or null with none. A pilot who has not been away from it is not
* coming home: every launch and respawn is at one, and the road out belongs to the open.
*/
var hearth = null;
var beenAway = false;
/** 0..1 how hard the line pulls on how heavy a rock. */
var strain = 0;
var onChange;
/**
* The score asks to hear at once when a section starts or a build resolves,
* instead of at its next quarter-second look. It is told how many seconds from
* now the event is heard.
*/
function registerScoreStateListener(listener) {
	onChange = listener;
}
function readSection(now) {
	if (isMusicThreatActive()) dangerUntil = Math.max(dangerUntil, now + barsToMs(THREAT_TAIL_BARS));
	if (now < dangerUntil) return "danger";
	if (now < workUntil) return "work";
	if (hearth !== null && beenAway) return "home";
	return towLoad !== null || now < haulUntil ? "work" : "explore";
}
function holdSection(section, bars, now, heardIn) {
	const before = readSection(now);
	const until = now + heardIn * 1e3 + barsToMs(bars);
	if (section === "danger") dangerUntil = Math.max(dangerUntil, until);
	else workUntil = Math.max(workUntil, until);
	if (readSection(now) !== before) onChange?.(heardIn);
}
/** A payoff: the band plays its section full out for `bars`. */
function holdFull(bars, now = performance.now()) {
	fullUntil = Math.max(fullUntil, now + barsToMs(bars));
}
/** Cues that a build leads to: the breath is let go on their frame. */
var PAYOFFS = /* @__PURE__ */ new Set([
	"tow-smash",
	"furnace-swallow",
	"hull-damage",
	"cargo-spill",
	"ship-death"
]);
/** How long (ms) a worn rock keeps the band's effort up after its last chip. */
var WEAR_HOLD_MS = 3e3;
/**
* A cue sounds at `volumeScale` near the pilot, `heardIn` seconds from now;
* `progress` is how worn a chipped rock is.
*/
function noteCueActivity(cue, volumeScale, progress = 0, heardIn = 0, now = performance.now()) {
	if (volumeScale < NEARBY_VOLUME) return;
	if (cue === "mining-hit") {
		wear = {
			level: progress,
			heldUntil: now + WEAR_HOLD_MS
		};
		brinkUntil = progress >= BRINK_WEAR ? now + BRINK_HOLD_MS : Number.NEGATIVE_INFINITY;
		if (progress >= BRINK_WEAR) onChange?.(heardIn);
	} else if (PAYOFFS.has(cue)) {
		wear = {
			level: 0,
			heldUntil: Number.NEGATIVE_INFINITY
		};
		if (approach > 0) {
			approach = 0;
			onChange?.(heardIn);
		}
	}
	const row = CUE_SECTION[cue];
	if (row) {
		if (cue === "tow-smash") holdFull(SMASH_BARS, now);
		holdSection(row[0], row[1], now, heardIn);
	}
}
/** Whatever the band was playing for is over: the pilot died, or a delivery has been paid. */
function dropToCalm() {
	workUntil = Number.NEGATIVE_INFINITY;
	haulUntil = Number.NEGATIVE_INFINITY;
	dangerUntil = Number.NEGATIVE_INFINITY;
	fullUntil = Number.NEGATIVE_INFINITY;
	towLoad = null;
	strain = 0;
}
/** The pilot died: whatever comes back does so from its hearth, on the way out. */
function noteDeath() {
	dropToCalm();
	beenAway = false;
}
/** What the band adds to a section at rest; the reading that section follows moves the rest of the way. */
var LIFT_FROM = {
	explore: .12,
	home: .35,
	work: .15,
	danger: .85
};
function readLift(section, now) {
	if (now < fullUntil) return 1;
	const hauled = towLoad === null ? 0 : HAUL_START + HAUL_BUILD * Math.min(1, (now - haulSince) / HAUL_BUILD_MS) + .10000000000000003 * towLoad;
	const worn = now < wear.heldUntil ? wear.level : 0;
	const follows = {
		explore: flow,
		home: hearth ?? 0,
		work: Math.max(hauled, worn),
		danger: 1
	};
	return LIFT_FROM[section] + (1 - LIFT_FROM[section]) * follows[section];
}
function readScoreState(now = performance.now()) {
	const section = readSection(now);
	return {
		section,
		lift: readLift(section, now),
		strain,
		build: launchFlying && now - launchedAt < LAUNCH_LATE_MS ? LAUNCH_BUILD : Math.max(approach, now < brinkUntil ? BRINK_BUILD : 0)
	};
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
		pan: Math.max(-1, Math.min(1, offset.x / halfWidth)) * MAX_PAN / Math.max(1, reach),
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
/** The gap a break lands in: how far the beds step down and for how long, and the shots too young to cut, s. */
var HUSH_DB = 9;
var HUSH_HOLD_SECONDS = .16;
var HUSH_SPARES_SECONDS = .12;
/** The deeper one a towed rock's smash lands in, dB. It opens for the time left to the blow, with this much to spare, s. */
var SMASH_HUSH_DB = 14;
var SMASH_HUSH_SPARE = .12;
var SMASH_CHOKES = [
	"tow-latch",
	"tow-creak",
	"tow-twang",
	"pass-by",
	"bank-whoosh"
];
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
/** Longest a cue may be held back for its frame to reach the screen, s. */
var MAX_DELAY_SECONDS = .5;
var SoundEngine = class {
	voices = [];
	loops = /* @__PURE__ */ new Set();
	lastPlay = /* @__PURE__ */ new Map();
	/** The take each asset played last, so no layer repeats its previous take. */
	lastVariant = /* @__PURE__ */ new Map();
	scoreSettled = false;
	worldHeld = false;
	/** Session start: begin decoding every effect so the first shot is ready. */
	preload(mixer) {
		mixer.settleScore(this.scoreSettled);
		if (this.worldHeld) mixer.holdWorld(true);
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
		this.choke(spec.chokes ?? []);
		const sway = Math.random() * (spec.swayMs ?? 0) / 1e3;
		const startAt = now + Math.min(MAX_DELAY_SECONDS, Math.max(0, options.delaySeconds ?? 0) + sway);
		const intensity = options.intensity === void 0 ? 1 : .55 + .45 * size;
		const jitter = (Math.random() * 2 - 1) * spec.gainJitterDb;
		const gain = context.createGain();
		gain.gain.value = dbToGain(spec.gainDb + (options.levelDb ?? 0) + jitter) * plan.volumeScale * intensity;
		const nodes = [gain];
		let tail = gain;
		const cutoff = Math.min(spec.toneHz ?? Number.POSITIVE_INFINITY, plan.distance > .3 ? 1200 + 16e3 * (1 - plan.distance) ** 2 : Number.POSITIVE_INFINITY);
		if (Number.isFinite(cutoff)) {
			const muffle = context.createBiquadFilter();
			muffle.type = "lowpass";
			muffle.frequency.value = cutoff;
			tail.connect(muffle);
			tail = muffle;
			nodes.push(muffle);
		}
		if (plan.pan !== 0) {
			const panner = context.createStereoPanner();
			panner.pan.value = Math.sign(plan.pan) * Math.max(Math.abs(plan.pan), spec.side ?? 0);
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
		for (const { layer, id, asset } of layers) {
			if (!asset) continue;
			const variant = this.pickVariant(id, asset.buffers.length);
			const buffer = asset.buffers[variant];
			if (!buffer) continue;
			const source = context.createBufferSource();
			source.buffer = buffer;
			const semitones = options.semitones ?? (Math.random() * 2 - 1) * spec.pitchJitter + rise + lerp(layer.sizePitch, size) + lerp(layer.wearPitch, wear);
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
			source.start(startAt + (layer.delayMs ?? 0) / 1e3, asset.starts[variant] ?? 0);
		}
		this.voices.push(voice);
		if (spec.duck && plan.volumeScale > .4) mixer.duckBeds(spec.duck[0] * plan.volumeScale, spec.duck[1], startAt);
		if (spec.muffle) mixer.muffle(spec.muffle[0], spec.muffle[1]);
		return true;
	}
	/** Stand the score back, quieter and darker, while a sheet covers the game; false lets it back up. */
	settleScore(settled) {
		this.scoreSettled = settled;
		getRunningMixer()?.settleScore(settled);
	}
	/**
	* The pilot's bolt is about to break a rock: the tails of the shots and chips before it are cut
	* and every bed steps down, so the break lands in a gap. Only voices older than
	* `HUSH_SPARES_SECONDS` go; a point-blank shot is still heard.
	*/
	hushForBreak() {
		const mixer = getRunningMixer();
		if (!mixer) return;
		const { currentTime } = mixer.context;
		this.choke(CUES["rock-break"].chokes.filter((cue) => cue !== "rock-stress"), currentTime - HUSH_SPARES_SECONDS);
		mixer.duckBeds(HUSH_DB, HUSH_HOLD_SECONDS);
	}
	/**
	* The cargo is about to strike, `seconds` from now: the score, its bass, the rumble of the tow and
	* the tails of its creaks are gone until it does, so the smash is a door opening rather than one
	* more thing on the pile.
	*/
	hushForSmash(seconds) {
		this.choke(SMASH_CHOKES);
		getRunningMixer()?.duckBeds(SMASH_HUSH_DB, seconds + SMASH_HUSH_SPARE);
	}
	/** Keep the world's sounds back while the title's launch flies in; they return behind its landing. */
	holdWorld(held) {
		if (held !== this.worldHeld) {
			this.worldHeld = held;
			getRunningMixer()?.holdWorld(held);
		}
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
	/** Cut short every sounding voice of `cues` that started before `before` (context time). */
	choke(cues, before = Number.POSITIVE_INFINITY) {
		const cut = this.voices.filter((v) => cues.includes(v.cue) && v.startedAt < before);
		for (const voice of cut) this.steal(voice);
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

var playView = false;
function isPlayViewOn() {
	return playView;
}

/**
* The score's phrases on their way from the server to the speakers.
*
* A decoded phrase is about 17 MB, so all sixteen would cost a phone 280 MB. The shelf holds only what
* `music.ts` asks for: the phrase that plays, the one after it and the one danger would open with.
* What it no longer asks for is dropped at once. The compressed files are kept once fetched (about 10 MB in all),
* so a section already heard comes back without the network, and with nothing else to do the
* shelf fetches the rest of them one at a time.
*
* With the stingers of flight (about 25 MB) decoded music stays under 80 MB, which review of a
* change to `music.ts` must keep true: no test counts it.
*/
/** A phrase that failed to load is asked for again no sooner than this, ms. */
var RETRY_MS = 16e3;
var keyOf = ({ section, phrase }) => `${section}-${phrase}`;
var EVERY_PHRASE = SCORE_SECTIONS.flatMap((section) => SCORE_CHORDS[section].map((_, phrase) => ({
	section,
	phrase
})));
var files = /* @__PURE__ */ new Map();
var failedAt = /* @__PURE__ */ new Map();
var owner;
var wanted$1 = [];
var quietly = false;
var working = false;
var decoded = /* @__PURE__ */ new Map();
async function fetchPhrase(ref) {
	const known = files.get(keyOf(ref));
	if (known) return known;
	const loaded = await Promise.all(SCORE_LAYERS.map(async (layer) => {
		const url = assetUrl(phraseAsset(ref.section, layer), ref.phrase + 1);
		const response = await fetch(url);
		if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
		return response.arrayBuffer();
	}));
	files.set(keyOf(ref), loaded);
	return loaded;
}
async function decodePhrase(context, ref) {
	const loaded = await fetchPhrase(ref);
	const [core, bed, lift] = await Promise.all(loaded.map((bytes) => context.decodeAudioData(bytes.slice(0))));
	const stillWanted = wanted$1.some((other) => keyOf(other) === keyOf(ref));
	if (owner === context && stillWanted && core && bed && lift) decoded.set(keyOf(ref), {
		core,
		bed,
		lift
	});
}
/** The next thing worth doing: a phrase to decode, else a file to have at hand. */
function nextJob() {
	const now = performance.now();
	const open = (ref) => now - (failedAt.get(keyOf(ref)) ?? Number.NEGATIVE_INFINITY) > RETRY_MS;
	const missing = wanted$1.find((ref) => !decoded.has(keyOf(ref)) && open(ref));
	if (missing) return {
		ref: missing,
		decode: true
	};
	const later = quietly ? EVERY_PHRASE.find((ref) => !files.has(keyOf(ref)) && open(ref)) : void 0;
	return later ? {
		ref: later,
		decode: false
	} : null;
}
async function work(onDecoded) {
	if (working) return;
	working = true;
	for (let job = nextJob(); job; job = nextJob()) {
		const context = owner;
		if (!context) break;
		try {
			if (job.decode) {
				await decodePhrase(context, job.ref);
				onDecoded();
			} else await fetchPhrase(job.ref);
			failedAt.delete(keyOf(job.ref));
		} catch (error) {
			failedAt.set(keyOf(job.ref), performance.now());
			logger.error("SOUND", "Failed to load a phrase of the score; the section playing carries on", error instanceof Error ? error : new Error(String(error)), { phrase: keyOf(job.ref) });
		}
	}
	working = false;
}
/**
* Hold exactly these phrases, most urgent first, and call `onDecoded` as each arrives. `fetchRest`
* also has the other files brought in behind them.
*/
function stockShelf(context, refs, fetchRest, onDecoded) {
	if (owner !== context) {
		clearShelf();
		owner = context;
	}
	wanted$1 = refs;
	quietly = fetchRest;
	const keep = new Set(refs.map(keyOf));
	for (const key of decoded.keys()) if (!keep.has(key)) decoded.delete(key);
	work(onDecoded);
}
function readyPhrase(ref) {
	return decoded.get(keyOf(ref));
}
/** Forget every decoded phrase; the files stay. */
function clearShelf() {
	owner = void 0;
	wanted$1 = [];
	quietly = false;
	decoded.clear();
}

/**
* How loud each section plays with its lift full. Every section is rendered to one loudness, so
* these are what a player hears change: open space is the floor, work stands over it, and danger over both.
*/
var SECTION_LEVEL = {
	explore: .34,
	home: .36,
	work: .5,
	danger: .68
};
/** Quieter sections let a louder one in at once, and wait for its bar line on the way down. */
var SECTION_ORDER = {
	explore: 0,
	home: 0,
	work: 1,
	danger: 2
};
/** The lift moves in steps this big, so a trembling line never re-schedules the band every look. */
var LIFT_STEP = .1;
/** How much of each layer a complete build takes away, on top of its lows: the kit goes, the harmony hangs on. */
var BUILD_CUT = {
	core: .85,
	bed: .25,
	lift: .7
};
/** And how much a line at its limit on the heaviest rock takes: the haul is heard in its cable. */
var STRAIN_CUT = {
	core: .8,
	bed: .7,
	lift: .85
};
/**
* The title theme sits level with a working score and 4 dB under danger: the
* loudest thing in a session is something the player does in it.
*/
var TITLE_LEVEL = .36;
var BEAT_SECONDS = .5;
var GRID_SECONDS = {
	none: 0,
	beat: BEAT_SECONDS,
	bar: 2
};
/**
* Score accents. Discovery and build-complete wait for the exploring and outpost
* pieces: they are rendered, graded and
* quantized, ready for their owning events to call `playStinger`.
*/
var STINGERS = {
	launch: {
		asset: "stinger-launch",
		level: .5,
		grid: "none",
		duck: [0, 0],
		perChord: false,
		minGapSeconds: 2
	},
	break: {
		asset: "stinger-break",
		level: .17,
		delaySeconds: .09,
		grid: "none",
		duck: [4, .5],
		perChord: true,
		minGapSeconds: .9
	},
	/** A towed rock's smash: its own brass-and-toms family, a size above a break's. */
	smash: {
		asset: "stinger-smash",
		drop: "whole",
		level: .26,
		delaySeconds: .12,
		grid: "none",
		duck: [6, .9],
		perChord: true,
		minGapSeconds: .9
	},
	delivery: {
		asset: "stinger-delivery",
		drop: "calm",
		level: .42,
		grid: "none",
		duck: [8, 1.6],
		perChord: true,
		minGapSeconds: 1.5
	},
	milestone: {
		asset: "stinger-milestone",
		drop: "whole",
		level: 1.35,
		grid: "beat",
		duck: [10, 3],
		perChord: false,
		minGapSeconds: 3
	},
	/** The hull took a blow: brass out of key, under the hit, before the danger section comes in. */
	hurt: {
		asset: "stinger-hurt",
		level: .4,
		delaySeconds: .1,
		grid: "none",
		duck: [0, 0],
		perChord: true,
		minGapSeconds: 4
	},
	death: {
		asset: "stinger-death",
		level: .75,
		silence: true,
		delaySeconds: .12,
		grid: "none",
		duck: [0, 0],
		perChord: false,
		minGapSeconds: 2
	},
	discovery: {
		asset: "stinger-discovery",
		drop: "whole",
		level: 1.1,
		grid: "bar",
		duck: [6, 2.2],
		perChord: true,
		minGapSeconds: 3
	},
	"build-complete": {
		asset: "stinger-build",
		drop: "whole",
		level: 1.35,
		grid: "beat",
		duck: [9, 2.6],
		perChord: false,
		minGapSeconds: 3
	}
};
/** Decoded behind the first phrases of a flight, so an outcome never waits for its accent. The rest are loaded when first asked for. */
var FLIGHT_ACCENTS = [
	"score-fill",
	"score-slam",
	"stinger-break",
	"stinger-hurt",
	"stinger-smash",
	"stinger-delivery",
	"stinger-death",
	"stinger-milestone"
];
/** An accent asked for before it was decoded still sounds if it arrives within this long, ms. */
var LATE_ACCENT_MS = 1200;
/** The chord over the title's first bar and how hard the first tap lands on it. */
var TITLE_HIT_LEVEL = .55;
var TITLE_BAR_SECONDS = 2.4;
var TITLE_FADE_SECONDS = 1.2;
/** A section coming in: at once for a louder one, over a breath for a quieter. */
var ENTER_CONSTANT = .008;
var SETTLE_CONSTANT = .12;
/** The one it replaces: gone in a beat under a louder section, or rung out under a quieter, s. */
var CUT_CONSTANT = .05;
var RING_CONSTANT = .35;
/** A level that only follows flight, effort or a build glides, s. */
var FOLLOW_CONSTANT = .3;
/** The edges of a layer's rest, s. */
var REST_EDGE_SECONDS = .02;
/** A phrase is queued this long before the one playing ends, s: over several looks of the score's clock. */
var QUEUE_AHEAD_SECONDS = 3;
/** A phrase's follower is decoded this long after its own first beat, s, when the one before it is gone. */
var STOCK_NEXT_AFTER_SECONDS = 3;
/** The score's look at what the pilot is doing, between the moments that wake it. */
var SCORE_TICK_MS = 250;
/** Never schedule onto a grid line closer than this: the audio thread needs the notice. */
var SCHEDULE_LEAD_SECONDS = .03;
/** Only world events heard at this volume or more earn a musical answer. */
var STINGER_VOLUME = .5;
/** Share of its level the band keeps while a drop's accent speaks: the band all but stops. */
var DROP_FLOOR = .08;
/** The band comes back on the first half bar at least this long after the accent lands, s: about a bar in all. */
var DROP_MIN_SECONDS = .8;
var RETURN_FILL = .4;
/** The slam danger enters on. */
var SLAM_LEVEL = .6;
/** A phrase's own fill, at the level of the core it belongs to. */
var PHRASE_FILL = .8;
/** Bars the whole band plays for after a big outcome brings it back. */
var PAYOFF_BARS = 2;
/** How long a payout's chord rings before the band starts to come up under it, s. */
var REST_SECONDS = 1.6;
/**
* After a death the band stays out until the ship is whole again, but at least long enough for
* its run-down to be heard out, s; with no respawn it comes back by itself.
*/
var DEATH_QUIET_SECONDS = 2.6;
var DEATH_HOLD_SECONDS = 20;
var title = null;
/** The context the title's files were last asked for in. */
var titleAwaited;
var titleHitPlayed = false;
/** Context time of the first tap's hit: the theme comes in on a bar of it. */
var titleHitAt = null;
/** The section playing, and the one it replaced while that rings out. */
var deck = null;
var leaving = null;
/** Every deck plays through this gate, which a drop closes. */
var gate = null;
/** How many phrases each section has played this flight: where its form goes on when it returns. */
var turns = {
	explore: 0,
	home: 0,
	work: 0,
	danger: 0
};
var tick;
var wanted = null;
var lastStinger = /* @__PURE__ */ new Map();
/** Context time the last launch stinger's downbeat lands: the score comes in on it, never before. */
var launchDownbeat = 0;
/**
* Enter Universe has launched and the join is not settled: the score is already scheduled on the
* launch's downbeat, so it lands on the ignition however long the server takes to answer.
*/
var launching = false;
/** Context time until which a drop owns the gate; the section waits. */
var dropUntil = 0;
/** Context time before which a death keeps the band out, even after the respawn. */
var quietUntil = 0;
/** Context time until which the band stays out under a delivery waiting for its payout, or a death waiting for the respawn. */
var heldUntil = 0;
function startLoop(mixer, asset, output, when, level, fade, entry = 0) {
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
	source.start(when, asset.loop.start + entry);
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
	fill?.stop();
	fill = null;
	getRunningMixer()?.holdBreath(0);
	if (tick !== void 0) {
		clearInterval(tick);
		tick = void 0;
	}
}
/** Let a deck go from context time `at`, over about four times `constant`. */
function endDeck(ending, at, constant, now) {
	const { gain } = ending.out;
	gain.cancelScheduledValues(now);
	gain.setValueAtTime(ending.startsAt > now ? 0 : gain.value, now);
	gain.setTargetAtTime(0, at, constant);
	for (const { sources } of ending.phrases) for (const source of sources) source.stop(at + constant * 6);
}
function stopDeckNow(ending) {
	for (const source of ending.phrases.flatMap(({ sources }) => sources)) {
		source.onended = null;
		source.stop();
		source.disconnect();
	}
	ending.out.disconnect();
}
function stopImmediate() {
	stopTick();
	if (title) {
		stopLoopNow(title);
		title = null;
	}
	for (const playing of [deck, leaving]) if (playing) stopDeckNow(playing);
	deck = null;
	leaving = null;
	titleAwaited = void 0;
	gate?.disconnect();
	gate = null;
	clearShelf();
}
function fadeOutScore(mixer) {
	const now = mixer.context.currentTime;
	if (deck) {
		endDeck(deck, now, TITLE_FADE_SECONDS / 4, now);
		clearShelf();
	}
	deck = null;
	leaving = null;
	gate = null;
	stopTick();
}
function desired() {
	if (!musicIsOn() || document.hidden) return null;
	return isPlayViewOn() || launching ? "score" : "title";
}
function layerLevels(state, section) {
	const lift = Math.round(state.lift / LIFT_STEP) * LIFT_STEP;
	const level = (layer) => SECTION_LEVEL[section] * (layer === "lift" ? lift : 1) * (1 - BUILD_CUT[layer] * state.build) * (1 - STRAIN_CUT[layer] * Math.round(state.strain * 4) * .25);
	return {
		core: level("core"),
		bed: level("bed"),
		lift: level("lift")
	};
}
/** The deck whose beats a listener hears at context time `at`. */
function deckAt(at) {
	return deck && (deck.startsAt <= at || !leaving) ? deck : leaving ?? deck;
}
/** The next line of `grid` at least the scheduling lead, or `delay` seconds, from now, on the clock of the section playing. */
function nextGridTime(mixer, grid, delay = 0) {
	return gridLine(mixer.context.currentTime + Math.max(SCHEDULE_LEAD_SECONDS, delay), GRID_SECONDS[grid]);
}
/** The first line `unit` seconds apart at or after `at`. */
function gridLine(at, unit) {
	const playing = deckAt(at);
	if (!playing || unit === 0) return at;
	return playing.startsAt + Math.ceil((at - playing.startsAt) / unit - 1e-6) * unit;
}
function chordAt(at) {
	const playing = deckAt(at);
	const phrase = playing?.phrases.findLast(({ startsAt }) => startsAt <= at) ?? playing?.phrases[0];
	return playing && phrase ? chordInPhrase(playing.section, phrase.phrase, at - phrase.startsAt) : null;
}
/** Glide a fader to `target` from context time `at`. */
function glide(gain, target, at, constant, now) {
	gain.cancelScheduledValues(now);
	gain.setValueAtTime(gain.value, now);
	gain.setTargetAtTime(target, at, constant);
}
/** Mute `gain` for the bars of each rest of a phrase that starts at `startsAt`. */
function writeRests(gain, rests, startsAt) {
	gain.setValueAtTime(1, startsAt);
	for (const { from, to } of rests) {
		const off = startsAt + from * 2;
		const on = startsAt + to * 2;
		if (from > 0) {
			gain.setValueAtTime(1, off - REST_EDGE_SECONDS);
			gain.linearRampToValueAtTime(0, off);
		} else gain.setValueAtTime(0, off);
		if (to < 8) {
			gain.setValueAtTime(0, on - REST_EDGE_SECONDS / 4);
			gain.linearRampToValueAtTime(1, on);
		}
	}
}
/** The phrase a section starts from when it comes in: the head of its A or its B idea, whichever is next. */
function openingTurn(section) {
	return turns[section] + turns[section] % 2;
}
function phraseAt(section, turn) {
	return {
		section,
		phrase: planPhrase(section, turn).phrase
	};
}
/** Put the section's next phrase on the end of its deck, or once more the one it is on if that has not arrived. */
function queuePhrase(mixer, target) {
	const turn = turns[target.section];
	const plan = planPhrase(target.section, turn);
	const next = readyPhrase({
		section: target.section,
		phrase: plan.phrase
	});
	const last = target.phrases.at(-1);
	const buffers = next ?? last?.buffers;
	if (!buffers) return;
	const { context } = mixer;
	const startsAt = target.endsAt;
	const rests = next ? [...plan.rests] : [];
	if (plan.fill !== null) {
		rests.push({
			layer: "core",
			from: 7.75,
			to: 8
		});
		playFill(mixer, plan.fill, startsAt + 16, PHRASE_FILL, target.layers.core);
	}
	const sources = SCORE_LAYERS.map((layer) => {
		const source = context.createBufferSource();
		source.buffer = buffers[layer];
		const own = rests.filter((gap) => gap.layer === layer);
		const rest = context.createGain();
		writeRests(rest.gain, own, startsAt);
		source.connect(rest);
		rest.connect(target.layers[layer]);
		source.onended = () => {
			source.disconnect();
			rest.disconnect();
		};
		source.start(startsAt, SCORE_LEAD_SECONDS);
		return source;
	});
	target.phrases.push({
		phrase: next ? plan.phrase : last?.phrase ?? plan.phrase,
		buffers,
		startsAt,
		sources
	});
	target.endsAt = startsAt + 16;
	turns[target.section] = next ? turn + 1 : turn;
}
/**
* Bring `section` in on context time `at` from the head of an idea, and let the deck before it go.
* Returns false, and changes nothing, while its phrase has not been decoded.
*/
function enterSection(mixer, section, at, { rise, fall }) {
	if (!gate || !readyPhrase(phraseAt(section, openingTurn(section)))) return false;
	const { context } = mixer;
	const now = context.currentTime;
	if (deck) {
		if (deck.startsAt >= at) turns[deck.section] -= deck.phrases.length;
		if (leaving && deck.startsAt > now) endDeck(leaving, Math.min(at, deck.startsAt), fall, now);
		endDeck(deck, at, fall, now);
		leaving = leaving && deck.startsAt > now ? leaving : deck;
	}
	turns[section] = openingTurn(section);
	const out = context.createGain();
	out.gain.setValueAtTime(0, now);
	out.gain.setValueAtTime(0, at);
	out.gain.setTargetAtTime(1, at, rise);
	out.connect(gate);
	const levels = layerLevels(readScoreState(), section);
	const fader = (layer) => {
		const gain = context.createGain();
		gain.gain.value = levels[layer];
		gain.connect(out);
		return gain;
	};
	deck = {
		section,
		out,
		layers: {
			core: fader("core"),
			bed: fader("bed"),
			lift: fader("lift")
		},
		levels,
		startsAt: at,
		endsAt: at,
		phrases: []
	};
	queuePhrase(mixer, deck);
	return true;
}
/**
* Ask the shelf for what may be needed next: the phrases sounding, the section wanted, the one danger would open with
* and, once the last one queued is well under way, the phrase after it.
*/
function stock(mixer, target) {
	const now = mixer.context.currentTime;
	const refs = [];
	if (!deck || target !== deck.section) refs.push(phraseAt(target, openingTurn(target)));
	if (deck) {
		const { section, phrases } = deck;
		refs.push(...phrases.map(({ phrase }) => ({
			section,
			phrase
		})));
		if (target === section && now > (phrases.at(-1)?.startsAt ?? now) + STOCK_NEXT_AFTER_SECONDS) refs.push(phraseAt(section, turns[section]));
	}
	if (deck?.section !== "danger") refs.push(phraseAt("danger", openingTurn("danger")));
	stockShelf(mixer.context, refs, deck !== null, () => {
		followGame();
	});
}
/**
* Play the section and the levels the game asks for. `hitIn` is set when an
* event just started a section or resolved a build: the seconds until it is heard.
*/
function followGame(hitIn) {
	const mixer = getRunningMixer();
	if (!mixer || !deck) {
		if (wanted === "score") sync();
		return;
	}
	const state = readScoreState();
	const now = mixer.context.currentTime;
	mixer.holdBreath(state.build, hitIn);
	if (deck.endsAt - now < QUEUE_AHEAD_SECONDS) queuePhrase(mixer, deck);
	if (leaving && now > deck.startsAt + RING_CONSTANT * 6) leaving = null;
	deck.phrases = deck.phrases.filter(({ startsAt }) => now < startsAt + 16 + 2);
	stock(mixer, state.section);
	if (now < dropUntil) {
		if (state.section !== deck.section) enterSection(mixer, state.section, dropUntil, {
			rise: ENTER_CONSTANT,
			fall: CUT_CONSTANT
		});
		return;
	}
	if (state.section !== deck.section) {
		const danger = state.section === "danger";
		if (danger || now >= deck.startsAt) {
			const louder = SECTION_ORDER[state.section] > SECTION_ORDER[deck.section];
			const at = nextGridTime(mixer, danger ? "beat" : "bar", hitIn);
			if (enterSection(mixer, state.section, at, {
				rise: louder ? ENTER_CONSTANT : SETTLE_CONSTANT,
				fall: louder ? CUT_CONSTANT : RING_CONSTANT
			}) && danger) {
				fill?.stop();
				fill = playDrums(mixer, "score-slam", 0, at, SLAM_LEVEL, mixer.music);
			}
		}
		return;
	}
	const next = layerLevels(state, deck.section);
	for (const layer of SCORE_LAYERS) if (Math.abs(next[layer] - deck.levels[layer]) >= .01) {
		glide(deck.layers[layer].gain, next[layer], now, FOLLOW_CONSTANT, now);
		deck.levels[layer] = next[layer];
	}
}
function startScore(mixer) {
	tick ??= setInterval(() => followGame(), SCORE_TICK_MS);
	const { section } = readScoreState();
	stock(mixer, section);
	if (!gate) {
		gate = mixer.context.createGain();
		gate.connect(mixer.layers);
	}
	if (!enterSection(mixer, section, Math.max(mixer.context.currentTime + .05, launchDownbeat), {
		rise: SETTLE_CONSTANT,
		fall: CUT_CONSTANT
	})) return;
	releaseAsset("title");
	releaseAsset("title-hit");
	titleAwaited = void 0;
	for (const id of FLIGHT_ACCENTS) requestAsset(mixer.context, id);
}
/** Come back to `startTitle` as the hit and the theme arrive: once each, however often it is asked for. */
function awaitTitle(context) {
	if (titleAwaited === context) return;
	titleAwaited = context;
	const retry = () => {
		if (wanted === "title" && !title && titleAwaited === context) sync();
	};
	requestAsset(context, "title-hit").then((loaded) => {
		titleHitPlayed ||= loaded === null;
		retry();
	});
	requestAsset(context, "title").then(retry);
}
/**
* The first tap lands on a hit of its own, decoded ahead of the theme since it is a
* fiftieth of the size; the theme answers it on the first of its bars it is ready for.
*/
function startTitle(mixer) {
	const { context } = mixer;
	const hit = readyAsset(context, "title-hit");
	if (!titleHitPlayed && hit) {
		titleHitPlayed = true;
		titleHitAt = context.currentTime + SCHEDULE_LEAD_SECONDS;
		playAccent(mixer, hit, 0, titleHitAt, TITLE_HIT_LEVEL);
	}
	const asset = readyAsset(context, "title");
	if (!asset || !titleHitPlayed) {
		awaitTitle(context);
		return;
	}
	const soon = context.currentTime + .02;
	const when = titleHitAt === null ? soon : titleHitAt + Math.max(0, Math.ceil((soon - titleHitAt) / TITLE_BAR_SECONDS - .05)) * TITLE_BAR_SECONDS;
	titleHitAt = null;
	title = startLoop(mixer, asset, mixer.music, Math.max(soon, when), TITLE_LEVEL, .02);
	requestAsset(context, "stinger-launch");
	stockShelf(context, [phraseAt("explore", openingTurn("explore"))], false, () => void 0);
}
function sync() {
	const want = desired();
	const mixer = getRunningMixer();
	if (want === null) {
		wanted = null;
		if (mixer) {
			if (title) {
				fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
				title = null;
			}
			fadeOutScore(mixer);
		} else stopImmediate();
		return;
	}
	wanted = want;
	if (!mixer) {
		activateAudio();
		return;
	}
	if (want === "score") {
		if (title) {
			fadeOutLoop(title, mixer, TITLE_FADE_SECONDS);
			title = null;
		}
		if (!deck) startScore(mixer);
		else followGame();
		return;
	}
	fadeOutScore(mixer);
	if (!title) startTitle(mixer);
}
/**
* Stop the band on `hit`, or leave it out if something already holds it there,
* and bring it back whole, in the section the game is then in, on the first half bar at or after `back`, led in
* by a drum fill at level `fillLevel`; with no fill it swells back instead. Returns when
* the band lands.
*/
function dropAndReturn(mixer, hit, back, fillLevel) {
	const now = mixer.context.currentTime;
	const landing = gridLine(back, 1);
	if (gate) {
		const { gain } = gate;
		gain.cancelScheduledValues(now);
		gain.setValueAtTime(gain.value, now);
		if (now >= heldUntil) gain.setTargetAtTime(DROP_FLOOR, Math.max(now, hit), .03);
		gain.setTargetAtTime(1, landing - .01, fillLevel > 0 ? .006 : .6);
	}
	dropUntil = landing;
	enterSection(mixer, readScoreState().section, landing, {
		rise: ENTER_CONSTANT,
		fall: CUT_CONSTANT
	});
	fill?.stop();
	fill = null;
	if (fillLevel > 0) fill = playFill(mixer, 0, landing, fillLevel, mixer.music);
	return landing;
}
/** The fill or slam now waiting to bring the band in; a return that moves takes it along. */
var fill = null;
/** A beat of drums that ends in a crash on `landing`. */
function playFill(mixer, variant, landing, level, output) {
	const start = landing - BEAT_SECONDS;
	return start >= mixer.context.currentTime + SCHEDULE_LEAD_SECONDS ? playDrums(mixer, "score-fill", variant, start, level, output) : null;
}
/** One hit of the kit outside the phrases, from context time `at`. */
function playDrums(mixer, id, variant, at, strength, output) {
	const buffer = readyAsset(mixer.context, id)?.buffers[variant];
	return buffer ? playOnce(mixer, buffer, at, 0, 1, strength, output) : null;
}
function playOnce(mixer, buffer, at, offset, rate, strength, output) {
	const source = mixer.context.createBufferSource();
	source.buffer = buffer;
	source.playbackRate.value = rate;
	const level = mixer.context.createGain();
	level.gain.value = strength;
	source.connect(level);
	level.connect(output);
	source.onended = () => {
		source.disconnect();
		level.disconnect();
		if (fill === source) fill = null;
	};
	source.start(at, offset);
	return source;
}
/** A stinger from its attack on `at`, `semitones` from where it was rendered. */
function playAccent(mixer, asset, variant, at, level, semitones = 0) {
	const buffer = asset.buffers[variant];
	if (!buffer) return false;
	const rate = 2 ** (semitones / 12);
	playOnce(mixer, buffer, at, asset.starts[variant] ?? 0, rate, level, mixer.accents);
	return true;
}
/**
* The pilot's ship is whole again: the band that stopped with it
* (`playStinger('death')`) comes back in, quietly, once it has run down.
*/
function resumeScoreAfterDeath() {
	const mixer = getRunningMixer();
	if (!mixer || !deck || mixer.context.currentTime >= heldUntil) return;
	const now = mixer.context.currentTime;
	dropAndReturn(mixer, now, Math.max(now + DROP_MIN_SECONDS, quietUntil), 0);
	heldUntil = 0;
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
	if (!mixer || want === null || want === "title" !== (kind === "launch")) return false;
	const spec = STINGERS[kind];
	if (options.at !== void 0 && !heardUpClose(options.at)) return false;
	const now = mixer.context.currentTime;
	const last = lastStinger.get(kind);
	if (last !== void 0 && now - last < spec.minGapSeconds) return false;
	const asset = readyAsset(mixer.context, spec.asset);
	if (!asset) {
		const askedAt = performance.now();
		requestAsset(mixer.context, spec.asset).then((loaded) => {
			if (loaded && kind !== "launch" && performance.now() - askedAt < LATE_ACCENT_MS) playStinger(kind);
		});
		return false;
	}
	const when = nextGridTime(mixer, spec.grid) + (spec.delaySeconds ?? 0) + (options.delaySeconds ?? 0);
	const voicing = spec.perChord ? stingerVoicing(chordAt(when) ?? "Am") : {
		variant: 0,
		semitones: 0
	};
	if (!playAccent(mixer, asset, voicing.variant, when, spec.level, voicing.semitones)) return false;
	lastStinger.set(kind, now);
	if (deck && spec.drop === "whole") {
		holdFull(PAYOFF_BARS);
		dropAndReturn(mixer, when, when + DROP_MIN_SECONDS, RETURN_FILL);
		heldUntil = 0;
	} else if (deck && spec.drop === "calm") {
		dropToCalm();
		dropAndReturn(mixer, when, when + REST_SECONDS, 0);
		heldUntil = 0;
	} else if (deck && spec.silence === true) {
		noteDeath();
		quietUntil = when + DEATH_QUIET_SECONDS;
		heldUntil = dropAndReturn(mixer, when, when + DEATH_HOLD_SECONDS, 0);
	} else if (spec.duck[0] > 0) mixer.duckLayers(spec.duck[0], spec.duck[1], when);
	if (kind === "launch") {
		launchDownbeat = when + LAUNCH_SWELL_SECONDS - (asset.starts[0] ?? 0);
		if (title) {
			fadeOutLoop(title, mixer, LAUNCH_SWELL_SECONDS + .3);
			title = null;
		}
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
registerScoreStateListener(followGame);

/** A ship broke apart; the local pilot also hears the band run down and stop with it. */
function playShipDestroyed(at, local) {
	playCue("ship-death", local ? {} : { at });
	if (local) playStinger("death");
}
/** A ship assembled again; the local pilot's brings the band back. */
function playShipRespawned(at, local) {
	playCue("respawn", local ? {} : { at });
	if (local) resumeScoreAfterDeath();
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
function wrapAngle$1(angle) {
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
			out.angle = wrapAngle$1(out.angle + out.spin * ahead);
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
			out.angle = wrapAngle$1(angle0 + wrapAngle$1((this.angles[b] ?? 0) - angle0) * u);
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
		if (this.furnaceTransit || this.serverOwnsMotion || this.rescue || this.cargoHover || this.knockbackVelocityLimit > loadoutCruise(this)) return "not-free";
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
		const cruise = loadoutCruise(this);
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
		if (!contourLockVelocity(this.position, capture, loadoutCruise(this))) return false;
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
		const speed = loadoutCruise(this);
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
		return acceleratedContourVelocity(pose.position, rail, loadoutCruise(this) * contourDraftMultiplier(this.contourDraftFrames), Math.hypot(pose.velocity.x, pose.velocity.y), loadoutThrust(this) / GAME.FPS);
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
globalThis.builds ??= {};
globalThis.builds["opt"] = {
	hulls: shipHulls_exports,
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
