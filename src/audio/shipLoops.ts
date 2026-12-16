/**
 * Continuous sound of flight: the local pilot's engine (one loop per hull
 * class, rising in level, pitch and brightness with thrust and speed), the
 * creak of its tow cable, which tightens with the tension of the shared
 * cable spring, and the engines of the nearest wingmen, panned
 * and attenuated by where they fly on screen, and the roar of a lit furnace the
 * ship approaches, swelling as it nears the intake. It also tells the adaptive score
 * how fast the towed rock moves and how many pilots fly close by. Called every
 * frame with plain state; it only schedules parameter glides when something
 * audible changes. A towed rock gaining speed also raises a tension riser,
 * and a rock skimming past the hull at speed tears the air (`pass-by`).
 */
import { SHIP } from '../../shared/constants/gameplay';
import {
  TOW_SPRING,
  towCargoInvMass,
  towHullInvMass,
  towTension,
} from '../../shared/physics/towSpring';
import type {
  AsteroidMaterial,
  AsteroidPhenomenon,
  Position,
  ShipKitId,
  TowCable,
} from '../../shared-types';
import { worldFurnaces } from '../network/worldExploration';
import { setNearbyPilots, setTowMotion } from './musicIntensity';
import type { SfxAssetId } from './soundBank';
import { type LoopVoice, playCue, soundEngine } from './soundEngine';
import { planBoundPlayback } from './spatialAudio';

interface LocalShip {
  kitId: ShipKitId;
  thrusting: boolean;
  /** Nose heading, radians. */
  angle: number;
  contourLocked: boolean;
  velocity: Position;
  health: number;
  exploding: boolean;
  position: Position;
  towCable: TowCable | null;
}

/** A slack cable still sways and ticks a little. */
const SLACK_TENSION = 0.1;

interface Cargo {
  position: Position;
  velocity: Position;
  r: number;
  material?: AsteroidMaterial | undefined;
  phenomenon?: AsteroidPhenomenon | null | undefined;
}

/** Another pilot's ship as drawn this frame. */
interface WingmanShip {
  id: string;
  ship: {
    kitId: ShipKitId;
    thrusting: boolean;
    velocity: Position;
    health: number;
    exploding: boolean;
    position: Position;
  };
}

/** A rock the ship passes, as drawn this frame. */
interface PassingRock {
  id: string;
  position: Position;
  velocity: Position;
  /** Radius, world units. */
  r: number;
}

/** Wingmen whose engines are voiced at once; farther pilots stay silent. */
const WINGMAN_VOICES = 2;

/**
 * Drive every loop from the presented state, once per rendered frame. `cargo`
 * is the towed rock as drawn, when the ship holds one; `wingmen` are the other
 * pilots on screen.
 */
export function updateShipLoops(
  ship: LocalShip,
  cargo?: Cargo,
  wingmen: readonly WingmanShip[] = [],
  rocks: readonly PassingRock[] = []
): void {
  const alive = ship.health > 0 && !ship.exploding;
  const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
  const turn = turnRate(ship, speed);
  const share = Math.min(1, speed / SHIP.MAX_VELOCITY);
  const cable = alive ? ship.towCable : null;
  const towing = cable !== null && cargo !== undefined;
  const cargoSpeed = towing
    ? Math.hypot(cargo.velocity.x, cargo.velocity.y) / SHIP.MAX_VELOCITY
    : null;
  const tension = towing ? cableTension(ship, cargo, cable) : 0;
  updateEngineSound({
    kit: ship.kitId,
    thrusting: ship.thrusting,
    speed,
    maxSpeed: SHIP.MAX_VELOCITY,
    turn: Math.abs(turn),
    load: tension,
    alive,
  });
  updateFlightAir(alive ? share : null, Math.abs(turn));
  updateManoeuvres(alive ? ship : null, share, turn);
  updateContourHum(alive && ship.contourLocked ? share : null);
  updateTowStrain(
    towing ? { tension, at: cargo.position, speed: Math.min(1, cargoSpeed ?? 0) } : null
  );
  updateTowRiser(cargoSpeed);
  setTowMotion(cargoSpeed);
  updateWingmen(wingmen);
  updateFurnaceRoar(alive ? ship.position : null);
  updatePassBys(alive ? ship : null, rocks, cargo);
}

/** Heading change per frame (radians) of the flight path, and of the nose, that counts as a full-rate turn. */
const FULL_TURN = 0.05;
const FULL_NOSE_TURN = 0.1;
let lastHeading: number | null = null;
let lastAngle: number | null = null;

/** Signed change from `previous` to `next`, wrapped into -pi..pi. */
function wrapped(next: number, previous: number): number {
  return ((next - previous + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

/**
 * -1..1 how hard the hull is turning and which way (positive is clockwise on
 * screen), the larger of its flight path's and its nose's change since the
 * last frame.
 */
function turnRate(ship: LocalShip, speed: number): number {
  const previousAngle = lastAngle;
  lastAngle = ship.angle;
  const nose =
    previousAngle === null
      ? 0
      : Math.max(-1, Math.min(1, wrapped(ship.angle, previousAngle) / FULL_NOSE_TURN));
  if (speed < 0.5) {
    lastHeading = null;
    return nose;
  }
  const heading = Math.atan2(ship.velocity.y, ship.velocity.x);
  const previous = lastHeading;
  lastHeading = heading;
  const path =
    previous === null ? 0 : Math.max(-1, Math.min(1, wrapped(heading, previous) / FULL_TURN));
  return Math.abs(path) > Math.abs(nose) ? path : nose;
}

let air: LoopVoice | null = null;
let airLevel = -1;

/**
 * The air the hull tears through: silent at rest, a wide rush that opens up
 * and climbs with speed and leans in through a turn. `speed` is the hull's
 * share of its top speed, or null when it is not flying.
 */
function updateFlightAir(speed: number | null, turn: number): void {
  if (speed === null) {
    air?.stop(0.3);
    air = null;
    airLevel = -1;
    return;
  }
  if (air && !air.alive) {
    air = null;
  }
  if (!air) {
    air = soundEngine.startLoop('flight-air');
    airLevel = -1;
    if (!air) {
      return;
    }
  }
  const level = 0.007 + 0.1 * speed * speed + 0.055 * turn * speed;
  if (differs(level, airLevel)) {
    air.set(level, 0.82 + 0.36 * speed + 0.08 * turn, 700 + 8500 * speed ** 1.5, 0.12);
    airLevel = level;
  }
}

/** A bank this hard (share of a full-rate turn), at this share of top speed, throws a whoosh. */
const BANK_TURN = 0.55;
const BANK_REARM = 0.25;
const BANK_MIN_SPEED = 0.3;
/** World units beside the hull, toward the turn, that the whoosh is placed at. */
const BANK_SIDE = 160;
/** A brake held at least this long (ms) re-ignites the engine audibly when it lets go. */
const RELIGHT_AFTER_MS = 220;
let banking = false;
let wasThrusting: boolean | null = null;
let thrustStoppedAt = 0;

/**
 * One-shots the pilot's own handling throws: a whoosh as the hull banks hard
 * at speed (once per bank, placed on the side it turns toward) and a burst as
 * the engine catches again after a brake.
 */
function updateManoeuvres(ship: LocalShip | null, speed: number, turn: number): void {
  if (ship === null) {
    banking = false;
    wasThrusting = null;
    return;
  }
  const hard = Math.abs(turn);
  if (!banking && hard >= BANK_TURN && speed >= BANK_MIN_SPEED) {
    banking = true;
    // Clockwise on screen turns the nose toward its right-hand side.
    const side = ship.angle + (turn > 0 ? Math.PI / 2 : -Math.PI / 2);
    playCue('bank-whoosh', {
      at: {
        x: ship.position.x + Math.cos(side) * BANK_SIDE,
        y: ship.position.y + Math.sin(side) * BANK_SIDE,
      },
      levelDb: -6 * (1 - speed) + 3 * (hard - BANK_TURN),
    });
  } else if (banking && hard < BANK_REARM) {
    banking = false;
  }
  const now = performance.now();
  if (wasThrusting === true && !ship.thrusting) {
    thrustStoppedAt = now;
  } else if (
    wasThrusting === false &&
    ship.thrusting &&
    now - thrustStoppedAt >= RELIGHT_AFTER_MS
  ) {
    playCue('thrust-burst', { levelDb: -4 * speed });
  }
  wasThrusting = ship.thrusting;
}

let hum: LoopVoice | null = null;
let humLevel = -1;

/** The rail's magnetic hum while a contour lock holds, rising in pitch with speed. */
function updateContourHum(speed: number | null): void {
  if (speed === null) {
    hum?.stop(0.25);
    hum = null;
    humLevel = -1;
    return;
  }
  if (hum && !hum.alive) {
    hum = null;
  }
  if (!hum) {
    hum = soundEngine.startLoop('contour-hum');
    humLevel = -1;
    if (!hum) {
      return;
    }
  }
  const level = 0.07 + 0.05 * speed;
  if (differs(level, humLevel)) {
    hum.set(level, 0.9 + 0.2 * speed, 2500 + 5000 * speed, 0.1);
    humLevel = level;
  }
}

/** A rock passes within this gap of the hull (world units, rim to rim) to be heard. */
const PASS_GAP = 420;
/** Closing speed, as a share of the hull's top speed, at which a pass is heard at all, and at full level. */
const PASS_MIN_SPEED = 0.25;
const PASS_FULL_SPEED = 1;
/**
 * Frames ahead of the nearest point that a pass starts: the `pass-by` take
 * swells for 0.3 s to its loudest, so it peaks as the rock goes by.
 */
const PASS_LEAD_FRAMES = 18;
/** Rocks already heard on this pass; a rock leaves the set when it drifts out of range. */
const passed = new Set<string>();

/**
 * Air tearing past the hull when a rock skims by at speed. From the rock's
 * motion relative to the hull, it predicts the nearest point of the pass;
 * when that point is under `PASS_GAP` and about to arrive, it plays
 * `pass-by` at the rock, louder for a faster and closer pass, once per pass.
 * The towed rock never counts. Reads only the rocks the client already holds
 * near the pilot.
 */
function updatePassBys(ship: LocalShip | null, rocks: readonly PassingRock[], cargo?: Cargo): void {
  if (ship === null) {
    passed.clear();
    return;
  }
  const seen = new Set<string>();
  for (const rock of rocks) {
    if (rock.position === cargo?.position) {
      continue;
    }
    const dx = rock.position.x - ship.position.x;
    const dy = rock.position.y - ship.position.y;
    const reach = PASS_GAP + rock.r + SHIP.MAX_VELOCITY * PASS_LEAD_FRAMES;
    if (dx * dx + dy * dy > reach * reach) {
      continue;
    }
    seen.add(rock.id);
    if (passed.has(rock.id)) {
      continue;
    }
    const vx = rock.velocity.x - ship.velocity.x;
    const vy = rock.velocity.y - ship.velocity.y;
    const closing = vx * vx + vy * vy;
    const share = Math.sqrt(closing) / SHIP.MAX_VELOCITY;
    if (share < PASS_MIN_SPEED) {
      continue;
    }
    const frames = -(dx * vx + dy * vy) / closing;
    if (frames < 0 || frames > PASS_LEAD_FRAMES) {
      continue;
    }
    const gap = Math.hypot(dx + vx * frames, dy + vy * frames) - rock.r;
    if (gap > PASS_GAP) {
      continue;
    }
    passed.add(rock.id);
    const speedDb =
      -8 * (1 - Math.min(1, (share - PASS_MIN_SPEED) / (PASS_FULL_SPEED - PASS_MIN_SPEED)));
    const nearDb = -6 * (Math.max(0, gap) / PASS_GAP);
    playCue('pass-by', { at: rock.position, levelDb: speedDb + nearDb });
  }
  for (const id of passed) {
    if (!seen.has(id)) {
      passed.delete(id);
    }
  }
}

/** World units past a furnace's rim at which its roar first reaches the pilot. */
const FURNACE_HEARING = 700;
/** Screen-width-ish distance that pans a furnace fully to one side. */
const FURNACE_PAN_SPAN = 700;
let roar: LoopVoice | null = null;
let roarLevel = -1;

function updateFurnaceRoar(position: Position | null): void {
  const hearth =
    position === null
      ? undefined
      : worldFurnaces
          .nearby(position, FURNACE_HEARING + 200)
          .map((site) => ({
            site,
            gap: Math.max(
              0,
              Math.hypot(site.position.x - position.x, site.position.y - position.y) - site.radius
            ),
          }))
          .filter(({ gap }) => gap < FURNACE_HEARING)
          .sort((a, b) => a.gap - b.gap)[0];
  if (!hearth || position === null) {
    roar?.stop(0.8);
    roar = null;
    roarLevel = -1;
    return;
  }
  if (roar && !roar.alive) {
    roar = null;
  }
  if (!roar) {
    roar = soundEngine.startLoop('furnace-roar');
    roarLevel = -1;
    if (!roar) {
      return;
    }
  }
  const near = 1 - hearth.gap / FURNACE_HEARING;
  // A presence, not a bed: Town Square is where every pilot spawns.
  const level = 0.14 * near * near;
  if (differs(level, roarLevel)) {
    const pan = Math.max(
      -0.7,
      Math.min(0.7, (hearth.site.position.x - position.x) / FURNACE_PAN_SPAN)
    );
    roar.set(level, 0.9 + 0.12 * near, 500 + 6000 * near * near, 0.3, pan);
    roarLevel = level;
  }
}

const wingmanEngines = new Map<string, { voice: LoopVoice; kit: ShipKitId; level: number }>();

function updateWingmen(wingmen: readonly WingmanShip[]): void {
  const heard = wingmen
    .filter(({ ship }) => ship.health > 0 && !ship.exploding)
    .map((pilot) => ({ pilot, plan: planBoundPlayback(pilot.ship.position) }))
    .filter(({ plan }) => plan.shouldPlay && plan.offset !== undefined)
    .sort((a, b) => b.plan.volumeScale - a.plan.volumeScale);
  setNearbyPilots(heard.length);
  const voiced = new Set<string>();
  for (const { pilot, plan } of heard.slice(0, WINGMAN_VOICES)) {
    voiced.add(pilot.id);
    let engine = wingmanEngines.get(pilot.id);
    if (engine && (!engine.voice.alive || engine.kit !== pilot.ship.kitId)) {
      engine.voice.stop();
      engine = undefined;
    }
    if (!engine) {
      const voice = soundEngine.startLoop(ENGINE_ASSET[pilot.ship.kitId]);
      if (!voice) {
        continue;
      }
      engine = { voice, kit: pilot.ship.kitId, level: -1 };
      wingmanEngines.set(pilot.id, engine);
    }
    const speed = Math.min(
      1,
      Math.hypot(pilot.ship.velocity.x, pilot.ship.velocity.y) / SHIP.MAX_VELOCITY
    );
    const push = pilot.ship.thrusting ? 1 : 0;
    // A wingman's engine sits well under the pilot's own and loses its top with distance.
    const level = (0.02 + 0.03 * speed + 0.04 * push) * plan.volumeScale;
    if (differs(level, engine.level)) {
      engine.voice.set(
        level,
        0.86 + 0.2 * speed + 0.08 * push,
        (400 + 2200 * speed + 2000 * push) * (1 - 0.6 * plan.distance),
        0.15,
        plan.pan
      );
      engine.level = level;
    }
  }
  for (const [id, engine] of wingmanEngines) {
    if (!voiced.has(id)) {
      engine.voice.stop(0.3);
      wingmanEngines.delete(id);
    }
  }
}

/** The tension the shared spring gives the cable, as a share of its cap, over a slack floor. */
function cableTension(ship: LocalShip, cargo: Cargo, cable: TowCable): number {
  const tension = towTension(
    { position: ship.position, velocity: ship.velocity, invMass: towHullInvMass(ship.kitId) },
    { position: cargo.position, velocity: cargo.velocity, invMass: towCargoInvMass(cargo) },
    cable.restLength
  );
  return SLACK_TENSION + (1 - SLACK_TENSION) * (tension / TOW_SPRING.TENSION_CAP);
}

interface EngineState {
  kit: ShipKitId;
  thrusting: boolean;
  /** World units per frame. */
  speed: number;
  /** Speed the hull reaches under full thrust, same units. */
  maxSpeed: number;
  /** 0..1 how hard the hull is turning. */
  turn: number;
  /** 0..1 how hard a tow line is pulling the hull back (`cableTension`). */
  load: number;
  alive: boolean;
}

const ENGINE_ASSET: Record<ShipKitId, SfxAssetId> = {
  scout: 'engine-scout',
  hauler: 'engine-hauler',
};
/** Only re-schedule when a target moves by more than this fraction. */
const CHANGE = 0.02;

let engine: { voice: LoopVoice; kit: ShipKitId } | null = null;
let engineTargets = { level: -1, rate: -1, cutoff: -1 };
let strain: LoopVoice | null = null;
let strainLevel = -1;

function differs(a: number, b: number): boolean {
  return Math.abs(a - b) > CHANGE * Math.max(1, Math.abs(b));
}

function updateEngineSound(state: EngineState): void {
  if (!state.alive) {
    stopEngineSound();
    return;
  }
  if (engine && (!engine.voice.alive || engine.kit !== state.kit)) {
    engine.voice.stop();
    engine = null;
  }
  if (!engine) {
    const voice = soundEngine.startLoop(ENGINE_ASSET[state.kit]);
    if (!voice) {
      return;
    }
    engine = { voice, kit: state.kit };
    engineTargets = { level: -1, rate: -1, cutoff: -1 };
  }
  const speed = Math.min(1, state.speed / Math.max(0.01, state.maxSpeed));
  const push = state.thrusting ? 1 : 0;
  // The engine is the always-present voice of flight: its turbine note and
  // brightness rise with speed and thrust and lean up through a turn, and a
  // brake drops it to a low idle, so the pilot's hands are heard.
  // A taut tow line makes the engine labour: louder, a little lower and
  // growling brighter, so the cargo's weight is heard in the hull's own voice.
  const labour = state.load * (0.5 + 0.5 * push);
  const level = (0.036 + 0.054 * speed + 0.072 * push + 0.054 * state.turn) * (1 + 0.35 * labour);
  const rate = (0.74 + 0.3 * speed + 0.1 * push + 0.09 * state.turn) * (1 - 0.1 * labour);
  const cutoff = 650 + 2400 * speed + 1800 * push + 1600 * state.turn + 1400 * labour;
  if (
    differs(level, engineTargets.level) ||
    differs(rate, engineTargets.rate) ||
    differs(cutoff, engineTargets.cutoff)
  ) {
    engine.voice.set(level, rate, cutoff, push ? 0.05 : 0.18);
    engineTargets = { level, rate, cutoff };
  }
}

function stopEngineSound(): void {
  engine?.voice.stop(0.25);
  engine = null;
}

/** Leaving the playfield silences the ship, whatever frame state remains. */
export function stopShipLoops(): void {
  stopEngineSound();
  updateTowStrain(null);
  updateTowRiser(null);
  setTowMotion(null);
  updateWingmen([]);
  updateFurnaceRoar(null);
  updatePassBys(null, []);
  updateFlightAir(null, 0);
  updateManoeuvres(null, 0, 0);
  updateContourHum(null);
  lastHeading = null;
  lastAngle = null;
}

/** 0 = slack or no tow; 1 = the cable is hauling at its limit. */
/** Tension a line must fall under before snapping taut again counts as a new snap, and the tension that snaps it. */
const SLACK_BELOW = 0.2;
const TAUT_ABOVE = 0.4;
/**
 * Seconds of full load between creaks while the cargo drags. Load is the
 * cable's pull while taut, or, while the cargo moves, a third of full load
 * plus the rest scaled by its share of top speed, whichever is more: a slow
 * haul on a steady line still groans about every 1.2 s, a fast swing every
 * half second. It counts presented time, so the rhythm holds at any frame rate.
 */
const CREAK_SECONDS = 0.45;
/** Cargo slower than this share of top speed is resting on the line, not dragging. */
const DRAG_FROM = 0.04;
/** Longest frame gap counted toward the next creak (s): a stalled tab never fires a burst. */
const MAX_FRAME_GAP = 0.1;
let taut = false;
let strainSeconds = 0;
let strainSeenAt: number | null = null;

/**
 * The tow line's voice: a strain loop that tightens with its pull, a creak
 * (`tow-creak`) each time the line snaps taut, and another every time enough
 * load has built up while the cargo drags, so a haul is heard as a run of
 * strains rather than one bed.
 */
function updateTowStrain(line: { tension: number; at: Position; speed: number } | null): void {
  if (line === null) {
    strain?.stop(0.2);
    strain = null;
    strainLevel = -1;
    taut = false;
    strainSeconds = 0;
    strainSeenAt = null;
    return;
  }
  const { at } = line;
  const now = performance.now();
  const dt = strainSeenAt === null ? 0 : Math.min(MAX_FRAME_GAP, (now - strainSeenAt) / 1000);
  strainSeenAt = now;
  const pull = Math.min(1, Math.max(0, line.tension));
  if (!taut && pull > TAUT_ABOVE) {
    taut = true;
    strainSeconds = 0;
    playCue('tow-creak', { at, levelDb: 2 });
  } else if (taut && pull < SLACK_BELOW) {
    taut = false;
  } else {
    const drag = line.speed > DRAG_FROM ? 0.35 + 0.65 * line.speed : 0;
    strainSeconds += dt * Math.max(taut ? pull : 0, drag);
    if (strainSeconds >= CREAK_SECONDS) {
      strainSeconds = 0;
      playCue('tow-creak', { at, levelDb: -6 + 5 * Math.max(pull, line.speed) });
    }
  }
  if (strain && !strain.alive) {
    strain = null;
  }
  if (!strain) {
    strain = soundEngine.startLoop('tow-strain');
    strainLevel = -1;
    if (!strain) {
      return;
    }
  }
  // A taut cable groans up front while it hauls, heavier as the cargo picks
  // up speed; the smash's duck still clears it.
  const level = 0.03 + 0.07 * pull + 0.05 * line.speed;
  if (differs(level, strainLevel)) {
    strain.set(level, 0.85 + 0.35 * pull, 600 + 2600 * pull, 0.12);
    strainLevel = level;
  }
}

/** Share of top speed at which a towed rock's riser starts to sound, and where it peaks. */
const RISER_FROM = 0.2;
const RISER_FULL = 0.9;
let riser: LoopVoice | null = null;
let riserLevel = -1;

/**
 * A towed rock picking up speed builds tension: an endlessly rising glissando
 * that swells and climbs faster as the rock speeds toward whatever it will
 * hit. `speed` is the cargo's share of a hull's top speed, or null.
 */
function updateTowRiser(speed: number | null): void {
  const drive =
    speed === null ? 0 : Math.min(1, Math.max(0, (speed - RISER_FROM) / (RISER_FULL - RISER_FROM)));
  if (drive <= 0) {
    riser?.stop(0.35);
    riser = null;
    riserLevel = -1;
    return;
  }
  if (riser && !riser.alive) {
    riser = null;
  }
  if (!riser) {
    riser = soundEngine.startLoop('tow-riser');
    riserLevel = -1;
    if (!riser) {
      return;
    }
  }
  // Tension under the score, never a wall: a smash has to land 12 dB over the bed it ends.
  const level = 0.07 * drive * drive;
  if (differs(level, riserLevel)) {
    riser.set(level, 0.8 + 0.5 * drive, 1800 + 7000 * drive, 0.2);
    riserLevel = level;
  }
}
