/**
 * Continuous sound of flight: the local pilot's engine (one loop per hull
 * class, rising in level, pitch and brightness with thrust and speed), the
 * creak of its tow cable, which tightens with the tension of the shared
 * cable spring, and the engines of the nearest wingmen, panned
 * and attenuated by where they fly on screen, and the roar of a lit furnace the
 * ship approaches, swelling as it nears the intake. It also tells the adaptive score
 * how fast the towed rock moves and how many pilots fly close by. Called every
 * frame with plain state; it only schedules parameter glides when something
 * audible changes. A towed rock gaining speed also raises a tension riser.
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
import { type LoopVoice, soundEngine } from './soundEngine';
import { planBoundPlayback } from './spatialAudio';

interface LocalShip {
  kitId: ShipKitId;
  thrusting: boolean;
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
  wingmen: readonly WingmanShip[] = []
): void {
  const alive = ship.health > 0 && !ship.exploding;
  const speed = Math.hypot(ship.velocity.x, ship.velocity.y);
  updateEngineSound({
    kit: ship.kitId,
    thrusting: ship.thrusting,
    speed,
    maxSpeed: SHIP.MAX_VELOCITY,
    alive,
  });
  const cable = alive ? ship.towCable : null;
  const towing = cable !== null && cargo !== undefined;
  updateTowStrain(towing ? cableTension(ship, cargo, cable) : null);
  const cargoSpeed = towing
    ? Math.hypot(cargo.velocity.x, cargo.velocity.y) / SHIP.MAX_VELOCITY
    : null;
  updateTowRiser(cargoSpeed);
  setTowMotion(cargoSpeed);
  updateWingmen(wingmen);
  updateFurnaceRoar(alive ? ship.position : null);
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
    const level = (0.03 + 0.05 * speed + 0.07 * push) * plan.volumeScale;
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
  // The engine is a bed under the action, not a lead: about -5 dB under full scale at full burn.
  const level = 0.06 + 0.1 * speed + 0.18 * push;
  const rate = 0.82 + 0.22 * speed + 0.1 * push;
  const cutoff = 500 + 2600 * speed + 3500 * push;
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
}

/** 0 = slack or no tow; 1 = the cable is hauling at its limit. */
function updateTowStrain(tension: number | null): void {
  if (tension === null) {
    strain?.stop(0.2);
    strain = null;
    strainLevel = -1;
    return;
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
  const t = Math.min(1, Math.max(0, tension));
  // A taut cable is texture under the haul, never a bed a smash has to climb over.
  const level = 0.04 + 0.22 * t * t;
  if (differs(level, strainLevel)) {
    strain.set(level, 0.85 + 0.35 * t, 600 + 2600 * t, 0.12);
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
