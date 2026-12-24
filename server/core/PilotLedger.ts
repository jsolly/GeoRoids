import { logger } from '../../setup/serverLogger';
import { epochField } from '../../shared/epochField';
import { furnaceTravelPose } from '../../shared/furnaceTravel';
import { STOCK_LOADOUT, sameLoadout } from '../../shared/loadout';
import { pilotHasProgress } from '../../shared/pilotProgress';
import { readReleaseId, releaseField } from '../../shared/releaseId';
import { purchasedHullColor } from '../../shared/townStore';
import { SERVER_RELEASE_ID } from '../release';
import type { PersistentPilot } from '../world/WorldStore';
import { hullFlightFaults } from '../world/worldDataValidation';
import type { WorldCheckpoint } from '../world/worldPersistence';
import type { GameEntity } from './EntityManager';
import type { PilotLedgerInputs, PilotRegistration } from './types';

type SavedHull = Required<
  Pick<
    PersistentPilot,
    | 'lastSeenAt'
    | 'kitId'
    | 'position'
    | 'velocity'
    | 'angle'
    | 'mass'
    | 'health'
    | 'healthRegenTimer'
  >
>;

/** Saved pilot memory and write provenance; sessions own raw credentials and persistence owns I/O. */
export class PilotLedger {
  private readonly pilots = new Map<string, PersistentPilot>();
  /**
   * Which pilot each saved guest-key digest names, kept in step with `pilots`
   * by `putPilot` and `dropPilot`, so a join finds its pilot in O(1) inside
   * the message handler.
   */
  private readonly pilotByTokenHash = new Map<
    PersistentPilot['tokenHash'],
    PersistentPilot['id']
  >();
  /**
   * Digests two saved rows share, with those pilots' ids. Such a key names no
   * pilot, and no join may make another one under it.
   */
  private readonly ambiguousPilots = new Map<
    PersistentPilot['tokenHash'],
    readonly PersistentPilot['id'][]
  >();
  private readonly dirtyPilots = new Set<string>();
  /** Pilots whose live hull is invalid and already reported for this episode. */
  private readonly invalidHulls = new Set<string>();
  /** Pilots whose rows are held at a restore point after a failure past undoing. */
  private readonly withheldPilots = new Set<string>();
  /**
   * New pilots with no progress yet (`pilotHasProgress`) that no saved world
   * record names: their rows live in `pilots` and their digests name them,
   * but they are never written. The first row with progress, the first world
   * record naming the pilot, or the shutdown flush finding it online
   * (`retain`) takes the pilot out of this set, stamps its row as first saved
   * now (`firstSaved`), and the next checkpoint writes it like any change.
   * One still here once its holder memory ends is forgotten
   * (`forgetUnsaved`), so a join-and-leave loop saves nothing.
   */
  private readonly unsavedPilots = new Set<string>();
  private readonly actors: PilotLedgerInputs['actors'];
  private readonly now: PilotLedgerInputs['now'];
  private readonly settlementLedger: PilotLedgerInputs['settlementLedger'];

  constructor({ saved, actors, now, settlementLedger }: PilotLedgerInputs) {
    this.actors = actors;
    this.now = now;
    this.settlementLedger = settlementLedger;
    for (const pilot of saved) {
      const holder = this.pilotByTokenHash.get(pilot.tokenHash);
      const sharing =
        this.ambiguousPilots.get(pilot.tokenHash) ?? (holder === undefined ? [] : [holder]);
      if (sharing.length > 0) {
        // Random 256-bit keys never collide, so rows sharing a digest are
        // copied data. The key cannot say which pilot it means, so it names
        // none of them; every row stays saved and the world still loads.
        this.ambiguousPilots.set(pilot.tokenHash, [...sharing, pilot.id]);
        this.pilotByTokenHash.delete(pilot.tokenHash);
        logger.error(
          'STATE',
          'saved_pilots_share_guest_key',
          new Error(`Saved pilots ${sharing.join(', ')} and ${pilot.id} hold one guest key digest`)
        );
      }
      this.putPilot(pilot);
    }
  }

  private snapshotPilot(
    actor: GameEntity,
    tokenHash: string,
    { clientReleaseId, committing }: { clientReleaseId?: string | undefined; committing: boolean }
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
    const hull = this.savableHull(
      actor.id,
      {
        lastSeenAt: now,
        kitId: actor.kitId,
        position: arrival?.position ?? { x: actor.position.x, y: actor.position.y },
        velocity: arrival ? { x: 0, y: 0 } : { x: actor.velocity.x, y: actor.velocity.y },
        angle: arrival?.angle ?? actor.angle,
        mass: actor.mass,
        health: actor.health,
        healthRegenTimer: actor.healthRegenTimer,
      },
      previous,
      committing
    );
    const flight = {
      id: actor.id,
      tokenHash,
      name: actor.name,
      score: actor.score,
      cargo: actor.cargo,
      purchases: [...actor.purchases],
      silk: actor.silk ?? 0,
      equipment: [...(actor.equipment ?? [])],
      ...(sameLoadout(actor.loadout, STOCK_LOADOUT) ? {} : { loadout: actor.loadout }),
      ...hull,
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

  /**
   * The flight fields to save. An invalid live hull is never saved: the row
   * keeps the last good flight whole (its last-seen time, kit, pose, health
   * and regen timing), or no flight when there is none, so a stale pose is
   * never stamped as recent, and everything else on the row is still saved
   * from the live pilot. A credential commit refuses outright, so its arrival
   * is undone instead of committed with a hull it never had.
   */
  private savableHull(
    id: string,
    hull: SavedHull,
    previous: PersistentPilot | undefined,
    committing: boolean
  ): Partial<SavedHull> {
    const faults = hullFlightFaults(hull);
    if (Object.keys(faults).length === 0) {
      this.invalidHulls.delete(id);
      return hull;
    }
    if (committing) {
      throw new Error(`Refused to register pilot ${id}: its hull is not finite or has no mass`);
    }
    if (!this.invalidHulls.has(id)) {
      this.invalidHulls.add(id);
      logger.error("❌ Refused to save an invalid hull; kept the pilot's last saved flight", {
        playerId: id,
        faults,
      });
    }
    const { lastSeenAt, kitId, position, velocity, angle, mass, health, healthRegenTimer } =
      previous ?? {};
    if (
      lastSeenAt === undefined ||
      kitId === undefined ||
      position === undefined ||
      angle === undefined ||
      mass === undefined ||
      health === undefined
    ) {
      return {};
    }
    return {
      lastSeenAt,
      kitId,
      position,
      angle,
      mass,
      health,
      ...(velocity === undefined ? {} : { velocity }),
      ...(healthRegenTimer === undefined ? {} : { healthRegenTimer }),
    };
  }

  /** A departed or abandoned pilot's invalid-hull episode ends with its hull. */
  released(id: PersistentPilot['id']): void {
    this.invalidHulls.delete(id);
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

  /**
   * The saved row's release and time stamps. A pilot not saved yet has none:
   * nothing has saved its key's digest, so nothing is reported; its first
   * save stamps them (`firstSaved`).
   */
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
    if (!saved || this.unsavedPilots.has(id)) {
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
    // A held pilot's row stays at its restore point; its actor is not read at all.
    if (!previous || !actor || this.withheldPilots.has(id)) {
      return;
    }
    this.setPilot(this.snapshotPilot(actor, previous.tokenHash, { committing: false }));
  }

  /**
   * Throws for a held pilot, a digest another pilot holds, or an invalid
   * hull, before changing anything, so the arrival that commits it is undone.
   */
  recordRegistration({
    actor,
    tokenHash,
    clientReleaseId,
    unsavedUntilProgress,
  }: PilotRegistration): void {
    if (this.withheldPilots.has(actor.id)) {
      // A pilot that cannot be saved must never reach the client.
      throw new Error(`Pilot ${actor.id}'s saved row is withheld after a latched failure`);
    }
    const holder = this.pilotByTokenHash.get(tokenHash);
    if (holder !== undefined && holder !== actor.id) {
      // Sessions resume the pilot a key names before making one, so this is a fault.
      throw new Error(`Pilot ${actor.id}'s guest key is already pilot ${holder}'s`);
    }
    if (this.ambiguousPilots.has(tokenHash)) {
      // Joins refuse such a key first, so this too is a fault.
      throw new Error(`Pilot ${actor.id}'s guest key is shared by saved pilots`);
    }
    const row = this.snapshotPilot(actor, tokenHash, { clientReleaseId, committing: true });
    if (unsavedUntilProgress === true && !this.pilots.has(actor.id) && !pilotHasProgress(row)) {
      this.unsavedPilots.add(actor.id);
    }
    this.setPilot(row);
  }

  /** Whether pilot `id` is a new pilot nothing has saved yet. */
  unsaved(id: PersistentPilot['id']): boolean {
    return this.unsavedPilots.has(id);
  }

  /**
   * Pilot `id` is saved from now on, progress or not: a world record that is
   * saved (an asteroid's surveyors, miners or boost crew, a downing, a hive's
   * contributors, a civic module's builder) now names it, so the saved world
   * never names a pilot that has no row and points the record pays later
   * always find one; or the shutdown flush finds it online, so a deploy keeps
   * its ship. O(1), and a no-op for a saved pilot, an AI ship or an unknown
   * id. A held pilot's row is its restore point, so that row is what is
   * saved; captures still leave it alone.
   */
  retain(id: PersistentPilot['id']): void {
    if (!this.unsavedPilots.delete(id)) {
      return;
    }
    const row = this.pilots.get(id);
    if (!row) {
      return;
    }
    this.putPilot(this.firstSaved(row));
    this.dirtyPilots.add(id);
  }

  /**
   * Forget a departed pilot that never had progress and that no saved world
   * record names: its in-memory row and digest entry go, and nothing was or
   * will be written for it, so the same key then names nothing. Returns
   * whether it was such a pilot; a pilot with a written row is never
   * forgotten, and no row on disk is touched.
   */
  forgetUnsaved(id: PersistentPilot['id']): boolean {
    if (!this.unsavedPilots.delete(id)) {
      return false;
    }
    this.dropPilot(id);
    this.dirtyPilots.delete(id);
    this.invalidHulls.delete(id);
    return true;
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
      this.putPilot(prior);
      if (!this.unsavedPilots.has(id)) {
        this.dirtyPilots.add(id);
      }
    } else {
      this.dropPilot(id);
      this.dirtyPilots.delete(id);
      this.unsavedPilots.delete(id);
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

  /** The saved pilots sharing a guest-key digest, which then names none of them. */
  pilotsSharing(hash: PersistentPilot['tokenHash']): readonly PersistentPilot['id'][] | undefined {
    return this.ambiguousPilots.get(hash);
  }

  /**
   * The pilot a guest-key digest names, read from the digest index in O(1):
   * a saved pilot, or a new one still in memory, which the key names the same
   * way until the pilot is forgotten.
   */
  findByTokenHash(hash: PersistentPilot['tokenHash']): Readonly<PersistentPilot> | undefined {
    const id = this.pilotByTokenHash.get(hash);
    return id === undefined ? undefined : this.pilots.get(id);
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
    this.pilotByTokenHash.clear();
    this.ambiguousPilots.clear();
    this.dirtyPilots.clear();
    this.invalidHulls.clear();
    this.withheldPilots.clear();
    this.unsavedPilots.clear();
  }

  /**
   * Change a row in memory and mark it for the next checkpoint. An unsaved
   * pilot's row is marked only once it has progress, and from then on it is
   * an ordinary saved pilot, whatever it later spends or loses.
   */
  private setPilot(pilot: PersistentPilot): void {
    if (this.withheldPilots.has(pilot.id)) {
      return;
    }
    if (!this.unsavedPilots.has(pilot.id)) {
      this.putPilot(pilot);
      this.dirtyPilots.add(pilot.id);
      return;
    }
    if (!pilotHasProgress(pilot)) {
      this.putPilot(pilot);
      return;
    }
    this.unsavedPilots.delete(pilot.id);
    this.putPilot(this.firstSaved(pilot));
    this.dirtyPilots.add(pilot.id);
  }

  /**
   * A new pilot's row as it is first saved: its credential and score stamps
   * say this release and the client it last flew with saved them now, not
   * when it joined, since nothing saved its key's digest before.
   */
  private firstSaved(pilot: PersistentPilot): PersistentPilot {
    const now = this.now();
    const next: PersistentPilot = {
      ...pilot,
      credentialReleaseId: SERVER_RELEASE_ID,
      credentialIssuedAt: now,
      scoreReleaseId: SERVER_RELEASE_ID,
      scoreUpdatedAt: now,
    };
    delete next.credentialClientReleaseId;
    delete next.scoreClientReleaseId;
    return {
      ...next,
      ...releaseField('credentialClientReleaseId', pilot.lastClientReleaseId),
      ...releaseField('scoreClientReleaseId', pilot.lastClientReleaseId),
    };
  }

  /**
   * The only writer of a row, so the digest index moves with it. A row whose
   * digest is unchanged keeps its place in the index, a shared one included.
   */
  private putPilot(pilot: PersistentPilot): void {
    if (this.pilots.get(pilot.id)?.tokenHash !== pilot.tokenHash) {
      this.dropPilot(pilot.id);
      if (!this.ambiguousPilots.has(pilot.tokenHash)) {
        this.pilotByTokenHash.set(pilot.tokenHash, pilot.id);
      }
    }
    this.pilots.set(pilot.id, pilot);
  }

  /**
   * The only remover of a single row, so its digest stops naming the pilot.
   * A shared digest forgets the dropped pilot; once one sharer remains, the
   * key names that pilot again.
   */
  private dropPilot(id: PersistentPilot['id']): void {
    const previous = this.pilots.get(id);
    this.pilots.delete(id);
    if (!previous) {
      return;
    }
    const hash = previous.tokenHash;
    if (this.pilotByTokenHash.get(hash) === id) {
      this.pilotByTokenHash.delete(hash);
    }
    const sharing = this.ambiguousPilots.get(hash);
    if (sharing === undefined || !sharing.includes(id)) {
      return;
    }
    const rest = sharing.filter((pilot) => pilot !== id);
    const [only] = rest;
    if (rest.length === 1 && only !== undefined) {
      this.ambiguousPilots.delete(hash);
      this.pilotByTokenHash.set(hash, only);
      logger.info('STATE', 'saved_pilot_guest_key_unshared', { playerId: only });
    } else {
      this.ambiguousPilots.set(hash, rest);
    }
  }
}
