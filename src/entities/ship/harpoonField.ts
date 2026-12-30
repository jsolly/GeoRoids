import { QUEEN_COMBAT } from '../../../shared/cooperativeRules';
import {
  type AbilityBody,
  type AbilityHost,
  clearHaulerLatch,
} from '../../../shared/shipAbilities';
import type { Position, TowCable, UtilityFlight } from '../../../shared-types';
import { getWorldCampaign } from '../../network/worldCampaign';

let field: readonly AbilityBody[] = [];
let holdEmptyField = false;
let fieldSource: (() => readonly AbilityBody[]) | null = null;

/** The ability input can refresh the live asteroid field before the next render tick. */
export function bindHarpoonFieldSource(source: (() => readonly AbilityBody[]) | null): void {
  fieldSource = source;
}

export function syncHarpoonFieldFromPlay(): readonly AbilityBody[] {
  if (fieldSource) {
    publishHarpoonField(fieldSource());
  }
  return getHarpoonField();
}

/** Retain visible cargo while a disconnected client waits for its next snapshot. */
export function setHoldEmptyHarpoonField(hold: boolean): void {
  holdEmptyField = hold;
}

export function publishHarpoonField(asteroids: readonly AbilityBody[]): void {
  if (asteroids.length === 0 && holdEmptyField) {
    return;
  }
  if (asteroids.length > 0) {
    holdEmptyField = false;
  }
  field = asteroids;
}

export function getHarpoonField(): readonly AbilityBody[] {
  return [
    ...field,
    ...(getWorldCampaign()?.hives ?? [])
      .filter((h) => h.clearedAt === null)
      .map((h) => ({
        id: h.id,
        kind: 'spider' as const,
        position: h.position,
        velocity: { x: 0, y: 0 },
        size: QUEEN_COMBAT.radius,
        health: h.queenHealth,
      })),
  ];
}

export function findHarpoonFieldBody(id: string | null | undefined): AbilityBody | undefined {
  return getHarpoonField().find((body) => body.id === id);
}

type ToolLineHost = Pick<
  AbilityHost,
  'kitId' | 'harpoonTargetId' | 'harpoonLatchPos' | 'towCable' | 'utilityFlight'
>;

/** What a ship's tool has out in the world, as a row or an ability report names it. */
interface ToolLineSnapshot {
  harpoonTargetId?: string | null;
  harpoonLatchPos?: Position;
  towCable?: TowCable | null;
  utilityFlight?: UtilityFlight | null;
}

function rememberLatchPos(
  host: Pick<AbilityHost, 'harpoonTargetId' | 'harpoonLatchPos'>,
  snapshot?: ToolLineSnapshot
): void {
  if (snapshot?.harpoonLatchPos) {
    host.harpoonLatchPos = { x: snapshot.harpoonLatchPos.x, y: snapshot.harpoonLatchPos.y };
    return;
  }
  const body = findHarpoonFieldBody(host.harpoonTargetId);
  if (body) {
    host.harpoonLatchPos = { x: body.position.x, y: body.position.y };
  }
}

/**
 * Put a ship's outgoing line, or probe, and its latch where the server has them. Explicit null
 * detaches the tow on every client; the row's cable follows it.
 */
export function applySharedToolLine(host: ToolLineHost, snapshot: ToolLineSnapshot): void {
  if (snapshot.utilityFlight !== undefined) {
    host.utilityFlight = snapshot.utilityFlight ? structuredClone(snapshot.utilityFlight) : null;
  }
  if (host.kitId !== 'hauler') {
    clearHaulerLatch(host);
    return;
  }
  if (snapshot.towCable !== undefined) {
    host.towCable = snapshot.towCable === null ? null : { ...snapshot.towCable };
  }
  if (snapshot.harpoonTargetId === undefined) {
    return;
  }
  host.harpoonTargetId = snapshot.harpoonTargetId;
  if (host.harpoonTargetId === null) {
    delete host.harpoonLatchPos;
    host.towCable = null;
  } else {
    rememberLatchPos(host, snapshot);
  }
}
