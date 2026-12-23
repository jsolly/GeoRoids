import { COOPERATIVE } from '../../shared/cooperativeRules';
import { isTowCableUtility } from '../../shared/shipUtilities';
import type { CrewAction } from '../../shared-types';
import type { Player } from '../entities/player/Player';
import { PlayerManager } from '../entities/player/PlayerManager';
import { takeControls } from '../input/movementLock';
import { ConnectionManager } from '../network/services/ConnectionManager';
import { cooperativeActive, getWorldCampaign } from '../network/worldCampaign';
import { worldFurnaces } from '../network/worldExploration';
import { crewCallsigns } from '../rendering/crewCallsigns';
import { formatRange } from '../rendering/hud/hudStyle';

/** The crewmate a downed pilot can hope for: the nearest live one and what they are doing. */
export interface RescuerView {
  name: string;
  /** Their callsign color. */
  color: string;
  /** How far off, as the HUD writes ranges, in steps coarse enough to read. */
  range: string;
  state: 'reviving' | 'coming' | 'away';
}

export interface CrewRescueView {
  active: boolean;
  downedSeconds: number | null;
  /** 0..1 of the rescue window left, in whole seconds, while downed. */
  downedLeft: number;
  rescuer: RescuerView | null;
  target: { id: string; name: string } | null;
  reviveSeconds: number | null;
  shipmentValue: number;
  supplyValue: number;
  canWithdraw: boolean;
}
/** Their range closes at least this fast, in world units per tick, when they are on their way. */
const COMING_SPEED = 0.6;
const RANGE_STEP = 50;

function readRescuer(pilot: Player, others: readonly Player[]): RescuerView | null {
  const range = (other: Player) =>
    Math.hypot(
      other.ship.position.x - pilot.ship.position.x,
      other.ship.position.y - pilot.ship.position.y
    );
  const rescuer = others
    .filter(
      (other) => other.botRole === undefined && other.ship.health > 0 && !other.ship.exploding
    )
    .sort((a, b) => range(a) - range(b) || a.id.localeCompare(b.id))[0];
  if (!rescuer) {
    return null;
  }
  const distance = range(rescuer);
  const { position, velocity, rescue } = rescuer.ship;
  const closing =
    ((pilot.ship.position.x - position.x) * velocity.x +
      (pilot.ship.position.y - position.y) * velocity.y) /
    Math.max(1, distance);
  return {
    name: rescuer.name,
    color: crewCallsigns.colorOf(rescuer.id, rescuer.color),
    range: formatRange(Math.max(RANGE_STEP, Math.round(distance / RANGE_STEP) * RANGE_STEP)),
    state:
      rescue?.targetId === pilot.id
        ? 'reviving'
        : closing > COMING_SPEED || distance <= COOPERATIVE.reviveRadius
          ? 'coming'
          : 'away',
  };
}

export function readCrewRescue(): CrewRescueView {
  const manager = PlayerManager.getInstance();
  const pilot = manager.getLocalPlayer();
  const campaign = getWorldCampaign();
  const source = pilot ? worldFurnaces.intakeAt(pilot.ship.position) : undefined;
  const supplyValue = campaign?.supplies.find((s) => s.id === source?.id)?.value ?? 0;
  const now = Date.now() + (pilot?.ship.furnaceClockOffsetMs ?? 0);
  const common = {
    active: cooperativeActive(),
    supplyValue,
    shipmentValue: Math.min(COOPERATIVE.shipmentValue, supplyValue),
    canWithdraw: Boolean(
      pilot &&
        pilot.ship.health > 0 &&
        isTowCableUtility(pilot.ship) &&
        (pilot.ship.harpoonTargetId == null || pilot.ship.harpoonTargetId === '') &&
        supplyValue > 0
    ),
  };
  if (!pilot) {
    return {
      ...common,
      downedSeconds: null,
      downedLeft: 0,
      rescuer: null,
      target: null,
      reviveSeconds: null,
    };
  }
  const target =
    pilot.ship.health > 0
      ? manager
          .getNonLocalPlayers()
          .filter(
            (other) =>
              (other.ship.downedUntil ?? 0) > 0 &&
              Math.hypot(
                other.ship.position.x - pilot.ship.position.x,
                other.ship.position.y - pilot.ship.position.y
              ) <= COOPERATIVE.reviveRadius
          )
          .sort((a, b) => a.id.localeCompare(b.id))[0]
      : undefined;
  const downedSeconds =
    pilot.ship.downedUntil != null &&
    pilot.ship.downedUntil !== 0 &&
    !Number.isNaN(pilot.ship.downedUntil)
      ? Math.max(0, Math.ceil((pilot.ship.downedUntil - now) / 1000))
      : null;
  return {
    ...common,
    downedSeconds,
    downedLeft: Math.min(1, ((downedSeconds ?? 0) * 1000) / COOPERATIVE.downedMs),
    rescuer: downedSeconds === null ? null : readRescuer(pilot, manager.getNonLocalPlayers()),
    target: target ? { id: target.id, name: target.name } : null,
    reviveSeconds: pilot.ship.rescue
      ? Math.max(0, Math.ceil((pilot.ship.rescue.completesAt - now) / 1000))
      : null,
  };
}
export function sendCrewAction(action: CrewAction): void {
  const pilot = PlayerManager.getInstance().getLocalPlayer();
  if (!pilot) {
    return;
  }
  if (action.kind === 'revive') {
    takeControls();
    pilot.ship.rescue = {
      targetId: action.targetId,
      completesAt: Date.now() + pilot.ship.furnaceClockOffsetMs + COOPERATIVE.reviveMs,
    };
    pilot.ship.velocity = { x: 0, y: 0 };
    pilot.ship.thrusting = false;
    pilot.ship.releaseContourLock();
  }
  if (action.kind === 'release') {
    pilot.ship.rescue = null;
  }
  ConnectionManager.getInstance().sendMessage({ type: 'crewAction', id: pilot.id, data: action });
}
