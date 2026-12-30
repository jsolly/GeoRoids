/**
 * Continuous sound of flight: the local pilot's engine (one loop per hull
 * class, rising in level, pitch and brightness with thrust, speed and turn), its
 * tow cable, which strains with the tension of the shared cable spring and the
 * cargo's swing, the rumble of the rock on it, and the engines of the nearest wingmen, panned
 * and attenuated by where they fly on screen, and the roar of a lit furnace the
 * ship approaches, swelling as it nears the intake. It also tells the adaptive score
 * how the ship is flown, how hard a towed rock pulls and how near home and the next
 * collision are. Called every frame with plain state; it only schedules
 * parameter glides when something audible changes. A towed rock closing on a
 * target also raises a tension riser, and a rock skimming past the hull at
 * speed tears the air (`pass-by`).
 */
import { DAMAGE, ROID, SHIP } from '../../shared/constants/gameplay';
import { contourLockSpeed } from '../../shared/contourLock';
import type { ShipLoadout } from '../../shared/loadout';
import { loadoutCruise, loadoutRockDamage, loadoutTowPull } from '../../shared/loadoutStats';
import { hullImpactDamage } from '../../shared/physics/impact';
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
import { rockBreakHoldMs } from '../constants/rock-break';
import { worldFurnaces } from '../network/worldExploration';
import { setApproach, setFlight, setHaulHome, setHearth, setTowLoad } from './scoreState';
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
  loadout?: ShipLoadout | undefined;
  /** The pilot's own bolts in flight. */
  lasers: readonly Bolt[];
}

interface Bolt {
  position: Position;
  velocity: Position;
}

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
    loadout?: ShipLoadout | undefined;
  };
}

/** A rock the ship passes, as drawn this frame. */
interface PassingRock {
  id: string;
  position: Position;
  velocity: Position;
  /** Radius, world units. */
  r: number;
  health: number;
  material?: AsteroidMaterial | undefined;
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
  const cruise = loadoutCruise(ship);
  const share = Math.min(1, speed / cruise);
  const cable = alive ? ship.towCable : null;
  const towing = cable !== null && cargo !== undefined;
  const cargoSpeed = towing
    ? Math.hypot(cargo.velocity.x, cargo.velocity.y) / SHIP.MAX_VELOCITY
    : null;
  const pull = towing ? cablePull(ship, cargo, cable) : 0;
  const swing = towing ? cargoSwing(ship, cargo) : 0;
  updateEngineSound({
    kit: ship.kitId,
    drive: ship.loadout?.engine,
    thrusting: ship.thrusting,
    speed,
    maxSpeed: cruise,
    turn: Math.abs(turn),
    load: pull,
    gripping: ship.contourLocked,
    alive,
  });
  const cargoClosing = towing ? cargoApproach(cargo, ship.position, rocks) : 0;
  updateFlightAir(alive ? share : null, Math.abs(turn));
  updateManoeuvres(alive ? ship : null, share, turn);
  // The rail's own top speed is the hum's full pitch: a ride is far faster than free cruise.
  const railShare = Math.min(1, speed / contourLockSpeed(cruise));
  updateContourHum(alive && ship.contourLocked ? railShare : null, Math.abs(turn));
  updateTowStrain(
    towing
      ? {
          pull,
          swing,
          at: cargo.position,
          speed: Math.min(1, cargoSpeed ?? 0),
          heft: cargoHeft(cargo),
          closing: cargoClosing,
        }
      : null
  );
  updateTowRiser(cargoSpeed, cargoClosing);
  soundEngine.thinBeds(towing);
  setTowLoad(towing ? Math.max(pull, swing) : null, towing ? cargoHeft(cargo) : 0);
  setHaulHome(towing ? haulHome(cargo.position) : 0);
  setFlight(alive ? share : 0, Math.abs(turn));
  setApproach(Math.max(cargoClosing, alive ? hullApproach(ship, rocks, cargo) : 0));
  updateWingmen(wingmen);
  updateFurnaceRoar(alive ? ship.position : null);
  if (alive) {
    updateHearth(ship.position);
  }
  updatePassBys(alive ? ship : null, rocks, cargo);
  updateBreakHole(alive ? ship : null, rocks);
  updateSmashHole(towing ? cargo : null, rocks);
}

/** Frames ahead (at 60 a second) that a strike, a delivery or a ram on the present course starts to build. */
const STRIKE_FRAMES = 80;
const RAM_FRAMES = 45;
/** Hull radius near enough for a ram on the present course, world units. */
const HULL_REACH = 40;
/** Closing speeds under this share of a hull's top speed are drift, not a course. */
const CLOSING_FROM = 0.25;

/**
 * Frames until a body moving at `v` relative to a spot `d` away comes within
 * `reach` of it on a straight course, or null when it never does. A course that passes within `graze` counts
 * too, as a contact where it comes nearest.
 */
function framesToContact(
  d: Position,
  v: Position,
  reach: number,
  graze: number = reach
): number | null {
  const speedSquared = v.x * v.x + v.y * v.y;
  if (speedSquared < (CLOSING_FROM * SHIP.MAX_VELOCITY) ** 2) {
    return null;
  }
  const along = (d.x * v.x + d.y * v.y) / speedSquared;
  const missSquared = d.x * d.x + d.y * d.y - along * along * speedSquared;
  if (along <= 0 || missSquared > graze * graze) {
    return null;
  }
  return Math.max(0, along - Math.sqrt(Math.max(0, reach * reach - missSquared) / speedSquared));
}

/**
 * 0..1 how soon the towed rock, on its present course, strikes another rock or
 * reaches a furnace's intake: 0 more than `STRIKE_FRAMES` out, 1 on contact.
 */
function cargoApproach(cargo: Cargo, pilot: Position, rocks: readonly PassingRock[]): number {
  let soonest = STRIKE_FRAMES;
  const consider = (at: Position, velocity: Position, reach: number): void => {
    const frames = framesToContact(
      { x: at.x - cargo.position.x, y: at.y - cargo.position.y },
      { x: cargo.velocity.x - velocity.x, y: cargo.velocity.y - velocity.y },
      reach
    );
    if (frames !== null) {
      soonest = Math.min(soonest, frames);
    }
  };
  for (const rock of rocks) {
    if (rock.position !== cargo.position) {
      consider(rock.position, rock.velocity, rock.r + cargo.r);
    }
  }
  for (const site of worldFurnaces.nearby(pilot, FURNACE_HEARING + 200)) {
    consider(site.position, STILL, site.radius);
  }
  return 1 - soonest / STRIKE_FRAMES;
}

const STILL: Position = { x: 0, y: 0 };

/**
 * Frames before a great blow, as drawn, that the mix makes room for it, and how long after it (s) that is held for
 * the server's word of the hit. Together they are never more than 0.2 s for a smash or a colossal rock's
 * fall and 0.15 s for a ram: any longer reads as the sound dropping out. A blow that never comes lets it close again softly.
 */
const HOLE_FRAMES = 9;
const RAM_HOLE_FRAMES = 6;
/** A colossal rock's fall is heard only as it bursts (`rockBreakHoldMs`), so its room is made that much later. */
const BREAK_HOLE_FRAMES = 4;
const HOLE_SPARE_SECONDS = 0.05;
/** How a hull springs off a rock, about: for guessing what a ram will cost. */
const RAM_BOUNCE = 0.35;
/** The ram under way has been made room for; the next one is not under way until the course is clear. */
let ramHoled = false;

/** Whether a ram at closing speed `closing` costs the hull more than a knock: the shared rule, on the blow's own momentum. */
function ramCrushes(ship: LocalShip, rock: PassingRock, closing: number): boolean {
  const hull = towHullInvMass(ship);
  const share = hull / (hull + towCargoInvMass(rock));
  return hullImpactDamage((1 + RAM_BOUNCE) * closing * share) > DAMAGE.ASTEROID_COLLISION;
}

/** 0..1 how soon the hull rams a rock hard enough to be crushed, on its present course; a knock gets no build, and the towed rock never counts. */
function hullApproach(ship: LocalShip, rocks: readonly PassingRock[], cargo?: Cargo): number {
  let soonest = RAM_FRAMES;
  for (const rock of rocks) {
    if (rock.position === cargo?.position) {
      continue;
    }
    const v = { x: ship.velocity.x - rock.velocity.x, y: ship.velocity.y - rock.velocity.y };
    if (!ramCrushes(ship, rock, Math.hypot(v.x, v.y))) {
      continue;
    }
    const frames = framesToContact(
      { x: rock.position.x - ship.position.x, y: rock.position.y - ship.position.y },
      v,
      rock.r + HULL_REACH
    );
    if (frames !== null) {
      soonest = Math.min(soonest, frames);
    }
  }
  if (soonest <= RAM_HOLE_FRAMES && !ramHoled) {
    soundEngine.openHole(soonest / 60 + HOLE_SPARE_SECONDS);
    ramHoled = true;
  } else if (soonest === RAM_FRAMES) {
    ramHoled = false;
  }
  return 1 - soonest / RAM_FRAMES;
}

/** Bolts whose break has already been made room for. */
let holed = new WeakSet<Bolt>();

/**
 * The fall of a colossal rock lands out of a gap: when one of the pilot's bolts is about to reach one it
 * will finish, the mix empties. An ordinary break never asks for that: a dozen holes a minute are no groove.
 */
function updateBreakHole(ship: LocalShip | null, rocks: readonly PassingRock[]): void {
  if (ship === null || ship.lasers.length === 0) {
    return;
  }
  const damage = loadoutRockDamage(ship);
  for (const bolt of ship.lasers) {
    if (holed.has(bolt)) {
      continue;
    }
    let soonest = BREAK_HOLE_FRAMES + 1;
    for (const rock of rocks) {
      if (rock.r < ROID.COLOSSAL_MIN_SIZE || rock.health > damage) {
        continue;
      }
      const frames = framesToContact(
        { x: rock.position.x - bolt.position.x, y: rock.position.y - bolt.position.y },
        { x: bolt.velocity.x - rock.velocity.x, y: bolt.velocity.y - rock.velocity.y },
        rock.r
      );
      soonest = Math.min(soonest, frames ?? soonest);
    }
    if (soonest <= BREAK_HOLE_FRAMES) {
      holed.add(bolt);
      soundEngine.openHole(soonest / 60 + rockBreakHoldMs(0) / 1000 + HOLE_SPARE_SECONDS);
    }
  }
}

/** A swing's curve bends the course a little, so a course that passes within this share of the reach still counts. */
const SMASH_GRAZE = 1.25;
/** The rock the last hole was for; it is not made twice for one approach. */
let holedFor: string | null = null;

/** A smash lands out of a gap, every time: the score's bass and the tow's rumble go before the cargo strikes. */
function updateSmashHole(cargo: Cargo | null, rocks: readonly PassingRock[]): void {
  let target: { id: string; frames: number } | null = null;
  for (const rock of cargo ? rocks : []) {
    if (cargo === null || rock.position === cargo.position) {
      continue;
    }
    const reach = rock.r + cargo.r;
    const frames = framesToContact(
      { x: rock.position.x - cargo.position.x, y: rock.position.y - cargo.position.y },
      { x: cargo.velocity.x - rock.velocity.x, y: cargo.velocity.y - rock.velocity.y },
      reach,
      reach * SMASH_GRAZE
    );
    if (frames !== null && frames <= (target?.frames ?? HOLE_FRAMES)) {
      target = { id: rock.id, frames };
    }
  }
  if (target && target.id !== holedFor) {
    soundEngine.openHole(target.frames / 60 + HOLE_SPARE_SECONDS);
  }
  holedFor = target?.id ?? null;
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
  // Nothing at a drift and a rush at full speed, wide round the hull: with the turbine's note it is
  // how fast the ship is going, under the score's groove.
  const level = 0.003 + 0.052 * speed * speed + 0.08 * turn * speed;
  if (differs(level, airLevel)) {
    air.set(level, 0.82 + 0.36 * speed + 0.08 * turn, 700 + 8500 * speed ** 1.5, 0.12);
    airLevel = level;
  }
}

/** A bank this hard (share of a full-rate turn), at this share of top speed, throws a whoosh. */
const BANK_TURN = 0.8;
/** Under the turn a hull holds flying a steady curve, so a circling pilot's next hard bank is heard. */
const BANK_REARM = 0.45;
const BANK_MIN_SPEED = 0.5;
/** World units beside the hull, toward the turn, that the whoosh is placed at. */
const BANK_SIDE = 160;
let banking = false;
let wasThrusting: boolean | null = null;

/**
 * One-shots the pilot's own handling throws: a whoosh as the hull banks hard
 * at speed (once per bank, placed on the side it turns toward), and the engine
 * cutting out and catching as the brake comes on and lets go. A rail carries the hull whatever its engine does.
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
  if (wasThrusting !== null && wasThrusting !== ship.thrusting && !ship.contourLocked) {
    playCue(ship.thrusting ? 'thrust-on' : 'thrust-off', {
      kit: ship.kitId,
      ...(ship.thrusting ? {} : { levelDb: -5 * (1 - speed) }),
    });
  }
  wasThrusting = ship.thrusting;
}

/** A ride charges over this long (ms), as its glow does on the floor. */
const HUM_CHARGE_MS = 1800;
let hum: LoopVoice | null = null;
let humLevel = -1;
let humSince = 0;

/**
 * The rail's magnetic hum while a contour lock holds: its pitch climbs with speed and strains
 * upward through a bend, and it swells and opens as the ride charges.
 */
function updateContourHum(speed: number | null, turn: number): void {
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
    humSince = performance.now();
    if (!hum) {
      return;
    }
  }
  const bend = Math.min(1, turn);
  const charge = Math.min(1, (performance.now() - humSince) / HUM_CHARGE_MS);
  // Kept under the band, so that letting go is the loud part of a ride.
  const level = 0.09 + (0.11 + 0.06 * charge + 0.07 * bend) * speed ** 2;
  if (differs(level, humLevel)) {
    const rate = 0.7 + 0.5 * speed + 0.1 * charge + 0.24 * bend;
    hum.set(level, rate, 2200 + (6200 + 4600 * charge) * speed ** 2, 0.1);
    humLevel = level;
  }
}

/** A rock passes within this gap of the hull (world units, rim to rim) to be heard. */
const PASS_GAP = 340;
/** Closing speed, as a share of the hull's top speed, at which a pass is heard at all, and at full level. */
const PASS_MIN_SPEED = 0.4;
const PASS_FULL_SPEED = 1;
/** Radius (world units) of a rock whose pass is as deep and heavy as they get. */
const PASS_BIG_ROCK = 90;
/**
 * Frames ahead of the nearest point that a pass starts: the `pass-by` take
 * swells for 0.3 s to its loudest, so it peaks as the rock goes by.
 */
const PASS_LEAD_FRAMES = 18;
/** How far (dB) a pass steps back while cargo hangs on the line. */
const PASS_TOWING_DB = 8;
/** Rocks already heard on this pass; a rock leaves the set when it drifts out of range. */
const passed = new Set<string>();

/**
 * Air tearing past the hull when a rock skims by at speed. From the rock's
 * motion relative to the hull, it predicts the nearest point of the pass;
 * when that point is under `PASS_GAP` and about to arrive, it plays
 * `pass-by` at the rock, louder for a faster and closer pass and deeper for a
 * bigger rock, once per pass.
 * The towed rock never counts, and with cargo on the line every pass steps back: the hull
 * skims the rock its cargo is about to strike, and that air must not stand as tall as the blow.
 * Reads only the rocks the client already holds near the pilot.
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
    playCue('pass-by', {
      at: rock.position,
      levelDb: speedDb + nearDb - (cargo ? PASS_TOWING_DB : 0),
      intensity: Math.min(1, rock.r / PASS_BIG_ROCK),
    });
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

/** World units past a lit furnace's rim at which the score turns for home, and at which it leaves again. */
const HOME_FROM = 1000;
const HOME_UNTIL = 1500;
let atHome = false;

/** Tell the score how near the closest lit furnace is, once it is in reach. */
function updateHearth(position: Position): void {
  const reach = atHome ? HOME_UNTIL : HOME_FROM;
  const gap = worldFurnaces
    .nearby(position, reach + 200)
    .filter(({ id }) => worldFurnaces.isLit(id))
    .reduce(
      (nearest, site) =>
        Math.min(
          nearest,
          Math.hypot(site.position.x - position.x, site.position.y - position.y) - site.radius
        ),
      Number.POSITIVE_INFINITY
    );
  atHome = gap < reach;
  setHearth(atHome ? 1 - Math.max(0, gap) / HOME_UNTIL : null);
}

/** World units from the nearest furnace's rim at which a haul starts to tighten. */
const HAUL_HOME_FROM = 2600;

/** 0..1 how near the closest furnace the cargo is. */
function haulHome(cargo: Position): number {
  const { position, radius } = worldFurnaces.nearest(cargo);
  const gap = Math.hypot(position.x - cargo.x, position.y - cargo.y) - radius;
  return Math.min(1, Math.max(0, 1 - gap / HAUL_HOME_FROM));
}

const wingmanEngines = new Map<string, { voice: LoopVoice; kit: ShipKitId; level: number }>();

function updateWingmen(wingmen: readonly WingmanShip[]): void {
  const heard = wingmen
    .filter(({ ship }) => ship.health > 0 && !ship.exploding)
    .map((pilot) => ({ pilot, plan: planBoundPlayback(pilot.ship.position) }))
    .filter(({ plan }) => plan.shouldPlay && plan.offset !== undefined)
    .sort((a, b) => b.plan.volumeScale - a.plan.volumeScale);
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
    // A wingman's engine sits well under the pilot's own, on the same note at full speed, and
    // loses its top with distance.
    const level = (0.01 + 0.015 * speed + 0.02 * push) * plan.volumeScale;
    if (differs(level, engine.level)) {
      engine.voice.set(
        level,
        0.74 + 0.2 * speed + 0.06 * push,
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

/** Tension share of its cap at which a line sounds fully loaded: a Hauler straining against a moored bumper. */
const FULL_LOAD = 0.62;
/**
 * The ear hears load by its ratios. A steady haul carries only about 4% of
 * the line's cap and a start from rest twice that, so on a straight scale every
 * ordinary haul was silent; on this curve they sound a third and a half loaded.
 */
const LOAD_CURVE = 0.4;

/** 0..1 how loaded the cable sounds, from the tension the shared spring gives it: 0 slack, 1 straining at a mooring. */
function cablePull(ship: LocalShip, cargo: Cargo, cable: TowCable): number {
  const pull = loadoutTowPull(ship);
  const tension = towTension(
    { position: ship.position, velocity: ship.velocity, invMass: towHullInvMass(ship), pull },
    { position: cargo.position, velocity: cargo.velocity, invMass: towCargoInvMass(cargo) },
    cable.restLength
  );
  return Math.min(1, tension / (TOW_SPRING.TENSION_CAP * pull * FULL_LOAD)) ** LOAD_CURVE;
}

/** Sideways speed of the cargo against the hull, as a share of top speed, that counts as a full swing. */
const FULL_SWING = 0.6;

/** 0..1 how fast the cargo is swinging round the hull: its speed across the line, not along it. */
function cargoSwing(ship: LocalShip, cargo: Cargo): number {
  const dx = cargo.position.x - ship.position.x;
  const dy = cargo.position.y - ship.position.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const vx = cargo.velocity.x - ship.velocity.x;
  const vy = cargo.velocity.y - ship.velocity.y;
  return Math.min(1, Math.abs(vx * dy - vy * dx) / length / (FULL_SWING * SHIP.MAX_VELOCITY));
}

/** Cargo mass (`density x size^2`) of a light tow and of a full-weight one. */
const LIGHT_CARGO = 500;
const HEAVY_CARGO = 12_000;

/** 0..1 how heavy the cargo is, from a pebble to the biggest thing on a line, by ear: each doubling is one step. */
function cargoHeft(cargo: Cargo): number {
  const inverse = towCargoInvMass(cargo);
  if (inverse <= 0) {
    return 1;
  }
  const share = Math.log(1 / inverse / LIGHT_CARGO) / Math.log(HEAVY_CARGO / LIGHT_CARGO);
  return Math.min(1, Math.max(0, share));
}

interface EngineState {
  kit: ShipKitId;
  drive: ShipLoadout['engine'] | undefined;
  thrusting: boolean;
  /** World units per frame. */
  speed: number;
  /** Speed the hull reaches under full thrust, same units. */
  maxSpeed: number;
  /** 0..1 how hard the hull is turning. */
  turn: number;
  /** 0..1 how hard a tow line is pulling the hull back (`cablePull`). */
  load: number;
  /** A contour lock is carrying the hull. */
  gripping: boolean;
  alive: boolean;
}

/** A Hauler's pistons under its engine: how loud they are coasting, and what thrust and a new demand add. */
const HEFT_LEVEL = { coast: 0.012, push: 0.045, surge: 0.07, speed: 0.012 } as const;

const ENGINE_ASSET: Record<ShipKitId, SfxAssetId> = {
  scout: 'engine-scout',
  hauler: 'engine-hauler',
};
/** Each refit drive's own voice: its note and brightness against the stock one's, a fourth down and a third up. */
const DRIVE_VOICE: Readonly<Record<string, { rate: number; cutoff: number }>> = {
  'engine-torch': { rate: 0.75, cutoff: 1.5 },
  'engine-vane': { rate: 1.19, cutoff: 0.85 },
};
const STOCK_VOICE = { rate: 1, cutoff: 1 } as const;
/** Only re-schedule when a target moves by more than this fraction of itself, or of a quiet loop's level. */
const CHANGE = 0.02;
const QUIET_LEVEL = 0.1;

let engine: { voice: LoopVoice; heft: LoopVoice | null; kit: ShipKitId } | null = null;
let engineTargets = { level: -1, rate: -1, cutoff: -1 };
/**
 * What the pilot has lately asked of the engine: the throttle, the turn and the contour lock, 0..1 in
 * all. It forgets over `DEMAND_MEMORY_MS`, so only a demand past the recent ones is a new one:
 * a nose nudged round a curve in little corrections surges once, not on every nudge.
 */
let demanded = 0;
const DEMAND_MEMORY_MS = 1600;
/** 0..1 the engine answering a new demand; it jumps up with one and settles over about a second. */
let surge = 0;
let surgeSeenAt: number | null = null;
/** Time constant of the surge settling, ms. */
const SURGE_FALL_MS = 420;
/**
 * A turn is heard as it is made. One held on is a steady state like any other, so the engine
 * gets used to it over about this long (ms) and keeps only this share of its lean: a
 * long curve is not a siren over the score.
 */
const TURN_SETTLE_MS = 700;
const TURN_KEPT = 0.25;
let settledTurn = 0;
/** The hands' corrections are evened out over this long (ms) before the engine answers a turn. */
const TURN_SMOOTH_MS = 110;
let smoothTurn = 0;
let strain: LoopVoice | null = null;
let strainLevel = -1;

function differs(a: number, b: number): boolean {
  return Math.abs(a - b) > CHANGE * Math.max(QUIET_LEVEL, Math.abs(b));
}

function updateEngineSound(state: EngineState): void {
  if (!state.alive) {
    stopEngineSound();
    return;
  }
  if (engine && (!engine.voice.alive || engine.kit !== state.kit)) {
    stopEngineSound();
  }
  if (!engine) {
    const voice = soundEngine.startLoop(ENGINE_ASSET[state.kit]);
    if (!voice) {
      return;
    }
    engine = { voice, heft: null, kit: state.kit };
    engineTargets = { level: -1, rate: -1, cutoff: -1 };
  }
  const speed = Math.min(1, state.speed / Math.max(0.01, state.maxSpeed));
  const push = state.thrusting ? 1 : 0;
  const now = performance.now();
  const sinceSeen = surgeSeenAt === null ? 0 : Math.min(200, now - surgeSeenAt);
  const settle = Math.exp(-sinceSeen / SURGE_FALL_MS);
  smoothTurn += (state.turn - smoothTurn) * (1 - Math.exp(-sinceSeen / TURN_SMOOTH_MS));
  settledTurn += (smoothTurn - settledTurn) * (1 - Math.exp(-sinceSeen / TURN_SETTLE_MS));
  const lean = Math.max(TURN_KEPT * smoothTurn, smoothTurn - settledTurn);
  surgeSeenAt = now;
  const demand = 0.4 * push + 0.4 * smoothTurn + 0.2 * (state.gripping ? 1 : 0);
  surge = Math.min(1, surge * settle + Math.max(0, demand - demanded) * 1.6);
  demanded = Math.max(demand, demanded * Math.exp(-sinceSeen / DEMAND_MEMORY_MS));
  // The engine is the always-present voice of flight, and it answers the hands:
  // its note and brightness rise with speed and thrust, lean up through a turn
  // and dig in on a contour lock, and every new demand makes it surge before it
  // settles into the cruise. A brake drops it to a low idle. A taut tow line
  // drags the note down and steps it back, so the cable is the voice of a haul.
  const voice = DRIVE_VOICE[state.drive ?? ''] ?? STOCK_VOICE;
  // On a straight it still hunts a little, like a turbine holding its speed. Full speed under full
  // thrust is a rate of 1: the hull's own note, an A, which every section of the score has room for.
  const labour = state.load * (0.5 + 0.5 * push);
  const grip = state.gripping ? 1 : 0;
  const hunt = speed * (0.6 * Math.sin(now / 1130) + 0.4 * Math.sin(now / 470));
  const level =
    (0.012 +
      0.014 * speed +
      0.05 * push +
      0.2 * lean +
      0.018 * grip +
      0.19 * surge +
      0.012 * hunt) *
    (1 - 0.35 * labour);
  const rate =
    (0.58 + 0.3 * speed + 0.12 * push + 0.42 * lean + 0.05 * grip + 0.24 * surge + 0.022 * hunt) *
    (1 - 0.18 * labour) *
    voice.rate;
  const cutoff =
    (380 +
      (900 + 1200 * push) * speed +
      1500 * push +
      4600 * lean +
      5200 * surge +
      1400 * labour +
      500 * hunt) *
    voice.cutoff;
  if (state.kit === 'hauler' && engine.heft?.alive !== true) {
    engine.heft = soundEngine.startLoop('engine-heft');
    engineTargets.level = -1;
  }
  if (
    differs(level, engineTargets.level) ||
    differs(rate, engineTargets.rate) ||
    differs(cutoff, engineTargets.cutoff)
  ) {
    engine.voice.set(level, rate, cutoff, push ? 0.05 : 0.18);
    // The pistons dig in under thrust and under a heavy line, and fall away the moment the brake is on.
    engine.heft?.set(
      HEFT_LEVEL.coast +
        HEFT_LEVEL.push * push * (1 + 0.4 * state.load) +
        HEFT_LEVEL.surge * surge +
        HEFT_LEVEL.speed * speed * push,
      (0.62 + 0.38 * speed + 0.16 * surge) * (1 - 0.15 * labour) * voice.rate,
      700 + 1600 * push + 2500 * surge,
      push ? 0.07 : 0.12
    );
    engineTargets = { level, rate, cutoff };
  }
}

function stopEngineSound(): void {
  engine?.voice.stop(0.25);
  engine?.heft?.stop(0.25);
  engine = null;
  demanded = 0;
  surge = 0;
  smoothTurn = 0;
  settledTurn = 0;
  surgeSeenAt = null;
}

/** Leaving the playfield silences the ship, whatever frame state remains. */
export function stopShipLoops(): void {
  stopEngineSound();
  updateTowStrain(null);
  updateTowRiser(null, 0);
  soundEngine.thinBeds(false);
  setTowLoad(null);
  setFlight(0, 0);
  setApproach(0);
  updateWingmen([]);
  updateFurnaceRoar(null);
  updatePassBys(null, []);
  holed = new WeakSet();
  holedFor = null;
  ramHoled = false;
  updateFlightAir(null, 0);
  updateManoeuvres(null, 0, 0);
  updateContourHum(null, 0);
  lastHeading = null;
  lastAngle = null;
}

/** A line this much tighter than it has lately been (share of a full load) has taken a sudden load. */
const TWANG_JUMP = 0.3;
/** How fast that recent load follows the line, ms. */
const LOAD_MEMORY_MS = 260;
/** The load of a straight, steady haul as the cable sounds it (`cablePull`): only what is over it is strain. */
const STEADY_LOAD = 0.36;
/**
 * Seconds of full strain between creaks while the cargo drags: each wait is
 * drawn afresh from this range, so the line groans like a load shifting and
 * never like a clock. A line with no strain on it waits `CREAK_IDLE` of that pace. It counts
 * presented time, so the rhythm holds at any frame rate.
 */
const CREAK_SECONDS = [1.5, 3.4] as const;
const CREAK_IDLE = 0.22;
/** How far a creak on a line with no strain sits under one at its limit, dB. */
const CREAK_RANGE_DB = 13;
/** How near a strike (`TowLine.closing`) the last creak may fall. */
const CREAK_UNTIL = 0.35;
/** Cargo slower than this share of top speed is resting on the line, not dragging. */
const DRAG_FROM = 0.04;
/** Longest frame gap counted toward the next creak (s): a stalled tab never fires a burst. */
const MAX_FRAME_GAP = 0.1;
let recentLoad = 0;
let strainSeconds = 0;
let creakAfter: number = CREAK_SECONDS[0];
let strainSeenAt: number | null = null;
/** Seconds the line goes on groaning after what moved it, and how readily a change of load moves it. */
const STIR_FADE_SECONDS = 0.45;
const STIR_SENSE = 4;
/** 0..1 how much the line is being worked right now: a load coming on or off, or the cargo swinging. */
let stir = 0;
let drag: LoopVoice | null = null;
let dragLevel = -1;

interface TowLine {
  /** 0..1 how loaded the cable sounds (`cablePull`). */
  pull: number;
  /** 0..1 how fast the cargo swings across the line. */
  swing: number;
  at: Position;
  /** The cargo's share of a hull's top speed. */
  speed: number;
  /** 0..1 how heavy the cargo is. */
  heft: number;
  /** 0..1 how near the cargo is to striking what is ahead of it. */
  closing: number;
}

/**
 * The tow line's voice, continuous for as long as something hangs on it: a
 * groan (`tow-strain`) that swells whenever the load changes or the cargo swings, whose pitch and
 * brightness climb with the pull and which sinks under a heavy rock, a rumble (`tow-drag`) that says how much rock is behind the
 * ship, a string struck (`tow-twang`) when the line goes taut with a jerk, and
 * now and then a creak (`tow-creak`) as it gives.
 */
function updateTowStrain(line: TowLine | null): void {
  if (line === null) {
    strain?.stop(0.2);
    strain = null;
    strainLevel = -1;
    drag?.stop(0.3);
    drag = null;
    dragLevel = -1;
    recentLoad = 0;
    strainSeconds = 0;
    strainSeenAt = null;
    stir = 0;
    return;
  }
  const { at, pull, swing, speed, heft, closing } = line;
  const now = performance.now();
  const dt = strainSeenAt === null ? 0 : Math.min(MAX_FRAME_GAP, (now - strainSeenAt) / 1000);
  strainSeenAt = now;
  if (pull - recentLoad > TWANG_JUMP) {
    playCue('tow-twang', { at, intensity: pull - recentLoad });
    recentLoad = pull;
    strainSeconds = 0;
  }
  stir = Math.max(
    stir * Math.exp(-dt / STIR_FADE_SECONDS),
    Math.min(1, STIR_SENSE * Math.abs(pull - recentLoad) + 0.7 * swing)
  );
  recentLoad += (pull - recentLoad) * (1 - Math.exp((-dt * 1000) / LOAD_MEMORY_MS));
  // How far the line is past an even pull: what the pilot does with it, and nothing the cargo does by itself.
  const tight = Math.min(1, Math.max(0, Math.max(pull, swing) - STEADY_LOAD) / (1 - STEADY_LOAD));
  if (speed > DRAG_FROM) {
    strainSeconds += dt * (CREAK_IDLE + (1 - CREAK_IDLE) * Math.max(tight, stir));
  }
  // A cargo about to strike goes quiet: the riser has the last second, and nothing masks the blow.
  if (strainSeconds >= creakAfter && closing < CREAK_UNTIL) {
    strainSeconds = 0;
    creakAfter = CREAK_SECONDS[0] + Math.random() * (CREAK_SECONDS[1] - CREAK_SECONDS[0]);
    playCue('tow-creak', {
      at,
      levelDb: -CREAK_RANGE_DB * (1 - tight),
      progress: tight,
      intensity: heft,
    });
  }
  const { pan } = planBoundPlayback(at);
  if (strain && !strain.alive) {
    strain = null;
  }
  if (!strain) {
    strain = soundEngine.startLoop('tow-strain');
    strainLevel = -1;
  }
  // A steady tow is a murmur the drums play over. The groan is for what the pilot does with it: a turn, a jerk,
  // a load coming on, each answered at once and let go within half a second.
  // It is gone two thirds of a second before the cargo strikes, so the blow has that much more to rise out of.
  const level =
    (0.008 + 0.008 * pull + 0.045 * tight + 0.07 * stir) *
    (0.6 + 0.4 * heft) *
    Math.max(0, 1 - 1.6 * closing);
  if (strain && differs(level, strainLevel)) {
    // The line sings up most of an octave between slack and its limit, leans up through a swing
    // and sinks under a heavy load.
    strain.set(
      level,
      (0.74 + 0.55 * pull + 0.24 * swing) * (1.08 - 0.26 * heft),
      2400 + 5000 * pull + 2400 * swing,
      0.09,
      0.6 * pan
    );
    strainLevel = level;
  }
  if (drag && !drag.alive) {
    drag = null;
  }
  if (!drag) {
    drag = soundEngine.startLoop('tow-drag');
    dragLevel = -1;
  }
  // Heft sets how deep and how loud the mass can get, and
  // the line's pull, the cargo's speed and its swing lean on it. It lets go as the cargo closes
  // on its target, with the score's own lows, so the blow lands in an empty low end.
  const work = Math.min(1, 0.12 + 0.6 * speed + 0.5 * pull + 0.6 * swing);
  const rumble = (0.02 + 0.045 * heft) * work * (1 - 0.85 * closing);
  if (drag && differs(rumble, dragLevel)) {
    drag.set(
      rumble,
      1.3 - 0.45 * heft + 0.12 * speed + 0.1 * swing,
      500 + 1400 * speed + 900 * pull,
      0.12,
      0.6 * pan
    );
    dragLevel = rumble;
  }
}

/** Share of top speed at which a towed rock's riser starts to sound, and where it peaks. */
const RISER_FROM = 0.45;
const RISER_FULL = 0.9;
let riser: LoopVoice | null = null;
let riserLevel = -1;

/**
 * A towed rock on its way to a target builds tension: an endlessly rising
 * glissando that swells and climbs faster as the contact nears (`closing`,
 * 0..1), with a hint of it under any fast swing. `speed` is the cargo's share
 * of a hull's top speed, or null.
 */
function updateTowRiser(speed: number | null, closing: number): void {
  const swing =
    speed === null ? 0 : Math.min(1, Math.max(0, (speed - RISER_FROM) / (RISER_FULL - RISER_FROM)));
  const drive = speed === null ? 0 : Math.max(0.35 * swing, closing);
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
  // It takes over as the score's lows and kit fall away. Pitch and brightness carry the climb, not
  // level: a loud riser takes away the height the smash has to rise from.
  const level = 0.06 * drive * drive;
  if (differs(level, riserLevel)) {
    riser.set(level, 0.8 + 0.5 * drive, 1800 + 7000 * drive, 0.2);
    riserLevel = level;
  }
}
