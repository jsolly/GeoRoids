import { epochField } from '../../shared/epochField';
import { furnaceTravelPose } from '../../shared/furnaceTravel';
import { readReleaseId, releaseField } from '../../shared/releaseId';
import { purchasedHullColor } from '../../shared/townStore';
import { SERVER_RELEASE_ID } from '../release';
import type { PersistentPilot } from '../world/WorldStore';
import type { WorldCheckpoint } from '../world/worldPersistence';
import type { GameEntity } from './EntityManager';
import type { PilotLedgerInputs, PilotRegistration } from './types';

/** Saved pilot memory and write provenance; sessions own raw credentials and persistence owns I/O. */
export class PilotLedger {
  private readonly pilots = new Map<string, PersistentPilot>();
  private readonly dirtyPilots = new Set<string>();
  /** Pilots whose rows are held at a restore point after a failure past undoing. */
  private readonly withheldPilots = new Set<string>();
  private readonly actors: PilotLedgerInputs['actors'];
  private readonly now: PilotLedgerInputs['now'];
  private readonly settlementLedger: PilotLedgerInputs['settlementLedger'];

  constructor({ saved, actors, now, settlementLedger }: PilotLedgerInputs) {
    this.actors = actors;
    this.now = now;
    this.settlementLedger = settlementLedger;
    for (const pilot of saved) {
      this.pilots.set(pilot.id, pilot);
    }
  }

  private snapshotPilot(
    actor: GameEntity,
    tokenHash: string,
    clientReleaseId?: string
  ): PersistentPilot {
    const previous = this.pilots.get(actor.id);
    const lastClientReleaseId = readReleaseId(clientReleaseId) ?? previous?.lastClientReleaseId;
    const now = this.now();
    const arrival = actor.furnaceTransit
      ? furnaceTravelPose(
          actor.furnaceTransit,
          actor.furnaceTransit.startedAt + actor.furnaceTransit.durationMs
        )
      : undefined;
    const flight = {
      id: actor.id,
      tokenHash,
      name: actor.name,
      score: actor.score,
      cargo: actor.cargo,
      purchases: [...actor.purchases],
      silk: actor.silk ?? 0,
      equipment: [...(actor.equipment ?? [])],
      lastSeenAt: now,
      kitId: actor.kitId,
      position: arrival?.position ?? { x: actor.position.x, y: actor.position.y },
      velocity: arrival ? { x: 0, y: 0 } : { x: actor.velocity.x, y: actor.velocity.y },
      angle: arrival?.angle ?? actor.angle,
      mass: actor.mass,
      health: actor.health,
      healthRegenTimer: actor.healthRegenTimer,
      ...(purchasedHullColor(actor.color) ? { hullColor: actor.color } : {}),
      ...releaseField('lastClientReleaseId', lastClientReleaseId),
    };
    if (previous === undefined) {
      return {
        ...flight,
        credentialReleaseId: SERVER_RELEASE_ID,
        scoreReleaseId: SERVER_RELEASE_ID,
        credentialIssuedAt: now,
        scoreUpdatedAt: now,
        ...releaseField('credentialClientReleaseId', lastClientReleaseId),
        ...releaseField('scoreClientReleaseId', lastClientReleaseId),
      };
    }
    const issuedCredential = previous.tokenHash !== tokenHash;
    const wroteScore = previous.score !== actor.score;
    return {
      ...flight,
      ...(issuedCredential
        ? {
            credentialReleaseId: SERVER_RELEASE_ID,
            credentialIssuedAt: now,
            ...releaseField('credentialClientReleaseId', lastClientReleaseId),
          }
        : {
            ...releaseField('credentialReleaseId', previous.credentialReleaseId),
            ...releaseField('credentialClientReleaseId', previous.credentialClientReleaseId),
            ...epochField('credentialIssuedAt', previous.credentialIssuedAt),
          }),
      ...(wroteScore
        ? {
            scoreReleaseId: SERVER_RELEASE_ID,
            scoreUpdatedAt: now,
            ...releaseField('scoreClientReleaseId', lastClientReleaseId),
          }
        : {
            ...releaseField('scoreReleaseId', previous.scoreReleaseId),
            ...releaseField('scoreClientReleaseId', previous.scoreClientReleaseId),
            ...epochField('scoreUpdatedAt', previous.scoreUpdatedAt),
          }),
    };
  }

  rememberClientRelease(id: string, clientReleaseId?: string): void {
    const releaseId = readReleaseId(clientReleaseId);
    const saved = this.pilots.get(id);
    if (!saved || releaseId === undefined) {
      return;
    }
    this.setPilot({ ...saved, lastClientReleaseId: releaseId });
  }

  private writePilotScore(pilot: PersistentPilot, score: number): PersistentPilot {
    const next: PersistentPilot = {
      ...pilot,
      score,
      scoreReleaseId: SERVER_RELEASE_ID,
      scoreUpdatedAt: this.now(),
    };
    delete next.scoreClientReleaseId;
    return next;
  }

  provenance(
    id: PersistentPilot['id']
  ): Pick<
    PersistentPilot,
    | 'credentialReleaseId'
    | 'credentialClientReleaseId'
    | 'credentialIssuedAt'
    | 'scoreReleaseId'
    | 'scoreClientReleaseId'
    | 'scoreUpdatedAt'
  > {
    const saved = this.pilots.get(id);
    if (!saved) {
      return {};
    }
    return {
      ...releaseField('credentialReleaseId', saved.credentialReleaseId),
      ...releaseField('credentialClientReleaseId', saved.credentialClientReleaseId),
      ...epochField('credentialIssuedAt', saved.credentialIssuedAt),
      ...releaseField('scoreReleaseId', saved.scoreReleaseId),
      ...releaseField('scoreClientReleaseId', saved.scoreClientReleaseId),
      ...epochField('scoreUpdatedAt', saved.scoreUpdatedAt),
    };
  }

  capture(id: PersistentPilot['id']): void {
    const previous = this.pilots.get(id);
    const actor = this.actors.getEntity(id);
    if (!previous || !actor) {
      return;
    }
    this.setPilot(this.snapshotPilot(actor, previous.tokenHash));
  }

  recordRegistration({ actor, tokenHash, clientReleaseId }: PilotRegistration): void {
    if (this.withheldPilots.has(actor.id)) {
      // A credential that cannot be saved must never reach the client.
      throw new Error(`Pilot ${actor.id}'s saved row is withheld after a latched failure`);
    }
    this.setPilot(this.snapshotPilot(actor, tokenHash, clientReleaseId));
  }

  /**
   * Put a pilot's row back to `prior`, the row before an arrival or a
   * settlement that failed past undoing, and hold it there: captures and
   * score writes leave it alone from now on, and a new credential is refused,
   * so no checkpoint, the crash path's shutdown flush included, saves the
   * half-made or half-settled actor or a token digest the client never
   * received. The first hold wins: returns false, changing nothing, when the
   * pilot is already held. A world reset releases it.
   *
   * With no `prior` row the pilot had none before the arrival, so only the
   * in-memory row goes; nothing is deleted on disk. No row can be there: a
   * pilot without one gets it only from the arrival's credential, its last
   * step, and nothing between the restore point and a failed arrival's undo
   * checkpoints. A settlement's restore point is the row the pilot already
   * had; a pilot without one (a sessionless test or tool hull) has nothing on
   * disk either.
   */
  withhold(id: PersistentPilot['id'], prior: Readonly<PersistentPilot> | undefined): boolean {
    if (this.withheldPilots.has(id)) {
      return false;
    }
    this.withheldPilots.add(id);
    if (this.pilots.get(id) === prior) {
      return true;
    }
    if (prior) {
      this.pilots.set(id, prior);
      this.dirtyPilots.add(id);
    } else {
      this.pilots.delete(id);
      this.dirtyPilots.delete(id);
    }
    return true;
  }

  /** The pilots `withhold` holds; empty unless a failure past undoing was latched. */
  withheld(): ReadonlySet<PersistentPilot['id']> {
    return this.withheldPilots;
  }

  has(id: PersistentPilot['id']): boolean {
    return this.pilots.has(id);
  }

  /** Trusted session lookup, retaining the saved row identity and existing linear digest search. */
  findByTokenHash(hash: PersistentPilot['tokenHash']): Readonly<PersistentPilot> | undefined {
    return [...this.pilots.values()].find((pilot) => pilot.tokenHash === hash);
  }

  /** Re-read after complete actor removal captures its last flight into memory. */
  saved(id: PersistentPilot['id']): Readonly<PersistentPilot> | undefined {
    return this.pilots.get(id);
  }

  savedName(id: PersistentPilot['id']): PersistentPilot['name'] | undefined {
    return this.pilots.get(id)?.name;
  }

  /**
   * Award a score to a live actor or to its saved offline pilot record. A
   * withheld pilot gets nothing, and neither does the settlement, so the shared
   * total never counts points no saved pilot holds.
   */
  awardPoints(entityId: string, points: number): number | undefined {
    if (this.withheldPilots.has(entityId)) {
      return undefined;
    }
    const entity = this.actors.getEntity(entityId);
    if (entity) {
      if (entity.botRole === undefined) {
        entity.score += points;
      }
      this.settlementLedger.addPoints(points);
      this.capture(entityId);
      return entity.score;
    }
    const saved = this.pilots.get(entityId);
    if (saved) {
      const next = this.writePilotScore(saved, saved.score + points);
      this.setPilot(next);
      this.settlementLedger.addPoints(points);
      return next.score;
    }
    return undefined;
  }

  checkpointRows(): WorldCheckpoint['pilots'] {
    const pilots: PersistentPilot[] = [];
    for (const id of this.dirtyPilots) {
      const pilot = this.pilots.get(id);
      if (pilot) {
        pilots.push(pilot);
      }
    }
    return pilots;
  }

  /** Called synchronously after handoff/inline success, never by a later durable or network ACK. */
  submitted(): void {
    this.dirtyPilots.clear();
  }

  reset(): void {
    this.pilots.clear();
    this.dirtyPilots.clear();
    this.withheldPilots.clear();
  }

  private setPilot(pilot: PersistentPilot): void {
    if (this.withheldPilots.has(pilot.id)) {
      return;
    }
    this.pilots.set(pilot.id, pilot);
    this.dirtyPilots.add(pilot.id);
  }
}
