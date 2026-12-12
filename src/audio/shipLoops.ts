/**
 * Continuous sound of the local pilot's own ship: its engine (one loop per
 * hull class, rising in level, pitch and brightness with thrust and speed)
 * and the creak of its tow cable, which tightens with the same pull the
 * shared cable model applies to the cargo. Called every frame with plain state; it only schedules
 * parameter glides when something audible changes.
 */
import { SHIP } from '../../shared/constants/gameplay';
import { TOW_CABLE_MAX_PULL, towCablePull } from '../../shared/towCable';
import type { Position, ShipKitId, TowCable } from '../../shared-types';
import { setTowMusicHeld } from './musicIntensity';
import type { SfxAssetId } from './soundBank';
import { type LoopVoice, soundEngine } from './soundEngine';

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
}

/**
 * Drive both loops from the local ship's presented state, once per rendered
 * frame. `cargo` is the towed rock as drawn, when the ship holds one.
 */
export function updateShipLoops(ship: LocalShip, cargo?: Cargo): void {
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
  updateTowStrain(cable && cargo ? cableTension(ship, cargo, cable) : null);
}

/** The cable's own pull, as a share of the most it can give, over a slack floor. */
function cableTension(ship: LocalShip, cargo: Cargo, cable: TowCable): number {
  const pull = towCablePull(ship, cargo, cable.restLength);
  return SLACK_TENSION + (1 - SLACK_TENSION) * ((pull?.impulse ?? 0) / TOW_CABLE_MAX_PULL);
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
}

/** 0 = slack or no tow; 1 = the cable is hauling at its limit. */
function updateTowStrain(tension: number | null): void {
  setTowMusicHeld(tension !== null);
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
  const level = 0.05 + 0.5 * t * t;
  if (differs(level, strainLevel)) {
    strain.set(level, 0.85 + 0.35 * t, 600 + 2600 * t, 0.12);
    strainLevel = level;
  }
}
