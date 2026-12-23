import { logger } from '../../setup/serverLogger';
import type { BeltSlotState } from '../../shared/asteroidBelt';
import type { ExplorationMap } from '../../shared/exploration';
import type { FurnaceField } from '../../shared/furnaceField';
import { boundedDiagnosticError } from '../../shared/stateDiagnostics';
import { WORLD } from '../../shared/world';
import type { CivicModule, ExplorationTile, SettlementState } from '../../shared-types';
import { SERVER_RELEASE_ID } from '../release';
import type { CooperativeCampaign } from '../world/CooperativeCampaign';
import type { RegionalAsteroidField } from '../world/RegionalAsteroidField';
import type { SavedWorld } from '../world/WorldStore';
import type { WorldPersistence } from '../world/worldPersistence';
import type { AsteroidField } from './AsteroidField';
import type { AsteroidManager } from './AsteroidManager';
import type { BotFleet } from './BotFleet';
import type { EntityManager } from './EntityManager';
import type { LootManager } from './LootManager';
import type { PilotLedger } from './PilotLedger';
import type { PilotSessionLifecycle } from './PilotSessionLifecycle';
import type { SettlementLedger } from './SettlementLedger';
import type { WorldIds } from './WorldIds';

/**
 * How long shutdown waits for an in-flight commit before giving up on the
 * final flush. Railway kills the process ten seconds after SIGTERM: two go to
 * the transports, this plus the writer's own close deadline to persistence,
 * and the log flushes need the rest.
 */
const SHUTDOWN_IDLE_WAIT_MS = 1_500;

/** Resolves true when `promise` settles first, false when the wait runs out. */
function settledWithin(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  if (!Number.isFinite(timeoutMs)) {
    return promise.then(() => true);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
    void promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/** What the last flushed world row was built from; the row is only sent again when this changes. */
interface FlushedWorldRow {
  asteroidBelt: readonly BeltSlotState[];
  exploration: ExplorationTile[];
  civicModules: readonly CivicModule[];
  startedAt: number;
}

interface CheckpointInputs {
  readonly persistence: WorldPersistence | undefined;
  readonly field: Pick<AsteroidField, 'mode'>;
  readonly regional: Pick<
    RegionalAsteroidField,
    'reconcileBelt' | 'checkpoint' | 'saved' | 'beltState' | 'requestFullFlush'
  >;
  readonly rocks: AsteroidManager;
  readonly actors: Pick<EntityManager, 'getHumanPlayers'>;
  readonly ledger: Pick<
    PilotLedger,
    'capture' | 'checkpointRows' | 'retain' | 'submitted' | 'withheld'
  >;
  readonly departed: Pick<PilotSessionLifecycle, 'recentlyDeparted'>;
  readonly settlement: Pick<SettlementLedger, 'current'>;
  readonly loot: Pick<LootManager, 'pointRevision' | 'savedPoints'>;
  readonly bots: Pick<BotFleet, 'savedCargo'>;
  readonly campaign: Pick<CooperativeCampaign, 'checkpoint' | 'saved'>;
  readonly exploration: Pick<ExplorationMap, 'snapshot'>;
  readonly furnaces: Pick<FurnaceField, 'litModules'>;
  readonly ids: Pick<WorldIds, 'revision' | 'saved'>;
  readonly seed: number;
  readonly startedAt: number;
  readonly now: () => number;
  readonly frame: () => number;
  /**
   * The world runs on the manual loop. A save there never waits on the writer's own timing: one
   * that finds a batch still committing throws instead of deferring to whenever the disk finishes,
   * which would land it between two frames the disk picked. The stepping side awaits `whenIdle()`
   * after a frame that handed the writer a batch.
   */
  readonly stepped: boolean;
}

/**
 * Owns capture and submission of the world to persistence, and the latch
 * that stops the server when a commit fails.
 *
 * Every mark recorded after `persist` returns (the pilot ledger's submitted
 * rows, the campaign, the regional sectors, the last world row and economy)
 * means *handed to the writer*, not durable. Durability belongs to the
 * writer: a failed commit arrives through `onFailure`, is latched here, and
 * the next simulation frame throws, whether or not the world is paused.
 */
export class WorldCheckpointer {
  private failure: Error | undefined;
  private lastFlushedWorldRow: FlushedWorldRow | undefined;
  private lastSavedEconomy:
    | {
        settlement: SettlementState;
        pointRevision: number;
        botCargo: boolean;
        entityIds: number;
      }
    | undefined;
  private waitingForIdle = false;

  constructor(private readonly inputs: CheckpointInputs) {
    inputs.persistence?.onFailure((cause) => this.fail(cause));
  }

  /** Throws the latched commit failure; the frame calls this before advancing the clock. */
  throwIfFailed(): void {
    if (this.failure) {
      throw this.failure;
    }
  }

  healthy(): boolean {
    return this.failure === undefined;
  }

  /** True when no batch is in flight, including with no persistence at all. */
  idle(): boolean {
    return (this.inputs.persistence?.diagnostics().pendingBatches ?? 0) === 0;
  }

  /** The next checkpoint writes every awake sector in full, not only changed ones. */
  requestFullFlush(): void {
    this.inputs.regional.requestFullFlush();
  }

  /** World reset: the store was wiped, so the next checkpoint rebuilds every row. */
  reset(): void {
    this.lastFlushedWorldRow = undefined;
    this.lastSavedEconomy = undefined;
  }

  /**
   * Hand everything that changed since the last flush to persistence as one
   * batch. The batch leaves this thread without waiting on the disk; the
   * inline store used by tests commits before returning instead. While a
   * batch is still committing, the request is coalesced into one flush that
   * runs as soon as the writer is idle, so a slow disk can never queue up
   * more than one batch behind the one in flight.
   *
   * The belt is reconciled first, even with no persistence or a latched
   * failure, because fixture worlds regrow their belt through this call.
   */
  checkpoint(): void {
    this.flush({ final: false });
  }

  /**
   * `checkpoint`, and for the shutdown flush (`final`) every pilot still
   * online, live or in its reconnect grace, and every pilot that departed
   * unsaved inside its holder window, is saved first, progress or not, so a
   * deploy or restart keeps the ship its key was promised, as main did. That
   * is at most the live seats plus the joins of the last
   * `PILOT_HOLDER_MEMORY_MS`, once per shutdown; a pilot already past its
   * window is not saved.
   */
  private flush({ final }: { final: boolean }): void {
    const { persistence, regional, rocks, field } = this.inputs;
    if (field.mode === 'regional') {
      regional.reconcileBelt(rocks, this.inputs.now());
    }
    this.throwIfFailed();
    if (!persistence) {
      return;
    }
    if (!this.idle()) {
      if (this.inputs.stepped) {
        throw new Error(
          'A manual-loop save found the world writer still committing; await checkpointer.whenIdle() before stepping the next frame'
        );
      }
      this.flushWhenIdle(persistence);
      return;
    }
    try {
      const { ledger, settlement, loot, campaign, ids } = this.inputs;
      this.reportWithheldPilots();
      for (const actor of this.inputs.actors.getHumanPlayers()) {
        if (final) {
          ledger.retain(actor.id);
        }
        ledger.capture(actor.id);
      }
      if (final) {
        for (const id of this.inputs.departed.recentlyDeparted()) {
          ledger.retain(id);
        }
      }
      const pilots = ledger.checkpointRows();
      const worldRow = this.worldRowIfChanged();
      const botCargo = this.inputs.bots.savedCargo(this.inputs.now());
      const economyChanged =
        this.lastSavedEconomy?.settlement !== settlement.current() ||
        this.lastSavedEconomy?.pointRevision !== loot.pointRevision ||
        botCargo.length > 0 ||
        this.lastSavedEconomy?.botCargo === true ||
        this.lastSavedEconomy?.entityIds !== ids.revision();
      const cooperative = campaign.checkpoint();
      persistence.persist({
        ...(cooperative ? { cooperative } : {}),
        ...(economyChanged
          ? {
              economy: {
                settlement: settlement.current(),
                pointLoot: [...loot.savedPoints(), ...botCargo],
                entityIds: ids.saved(),
              },
            }
          : {}),
        ...(worldRow ? { world: worldRow.world } : {}),
        // Custom diagnostic belts do not belong to regional activation or sleep bookkeeping.
        sectors: field.mode === 'regional' ? regional.checkpoint(rocks) : new Map(),
        pilots,
      });
      if (worldRow) {
        this.lastFlushedWorldRow = worldRow.builtFrom;
      }
      this.lastSavedEconomy = {
        settlement: settlement.current(),
        pointRevision: loot.pointRevision,
        botCargo: botCargo.length > 0,
        entityIds: ids.revision(),
      };
      ledger.submitted();
      campaign.saved();
      if (field.mode === 'regional') {
        regional.saved();
      }
    } catch (cause) {
      this.fail(cause);
      throw this.failure;
    }
  }

  /**
   * Resolves true once nothing is in flight: every batch handed over has been
   * committed or failed, including a flush that was waiting for the writer.
   * Resolves false if the writer is still busy when the wait runs out.
   */
  async whenIdle(timeoutMs = Number.POSITIVE_INFINITY): Promise<boolean> {
    const { persistence } = this.inputs;
    if (!persistence) {
      return true;
    }
    return await settledWithin(this.drain(persistence), timeoutMs);
  }

  /** Settles once nothing is in flight, including a flush that was waiting for the writer. */
  private async drain(persistence: WorldPersistence): Promise<void> {
    while (this.waitingForIdle || !this.idle()) {
      await persistence.whenIdle();
      // Let a coalesced flush that was waiting on the same idle post its batch.
      await Promise.resolve();
    }
  }

  /**
   * Flush the final state and release the database. Call after the loop has
   * stopped and the transports have closed, so departing pilots are captured.
   * A writer that does not drain within the shutdown budget forfeits the
   * final flush: the worker is still closed on its own deadline, and the
   * skipped flush is reported so the exit is not mistaken for a clean one.
   * A manual-loop world passes an unbounded wait: it judges game state, not
   * how fast the machine drained.
   */
  async shutdown(idleWaitMs = SHUTDOWN_IDLE_WAIT_MS): Promise<void> {
    const { persistence } = this.inputs;
    if (!persistence) {
      return;
    }
    let drained = false;
    try {
      drained = await this.whenIdle(idleWaitMs);
      if (drained && !this.failure) {
        this.requestFullFlush();
        this.flush({ final: true });
      }
    } finally {
      await persistence.shutdown();
    }
    // A deferred flush that failed while draining latched the failure without
    // anyone awaiting it; a clean exit would misreport that.
    this.throwIfFailed();
    if (!drained) {
      throw new Error(
        `World writer did not drain within ${idleWaitMs} ms; the final flush was skipped`
      );
    }
  }

  /**
   * The world row carries the whole exploration grid, so it is only rebuilt
   * and sent when one of its inputs changed since the last flush. The
   * exploration snapshot keeps its identity until a cell is revealed.
   */
  private worldRowIfChanged(): { world: SavedWorld; builtFrom: FlushedWorldRow } | undefined {
    const { regional, exploration, furnaces, seed, startedAt } = this.inputs;
    const builtFrom: FlushedWorldRow = {
      asteroidBelt: regional.beltState(),
      exploration: exploration.snapshot(),
      civicModules: furnaces.litModules(),
      startedAt,
    };
    const last = this.lastFlushedWorldRow;
    if (
      last &&
      last.asteroidBelt === builtFrom.asteroidBelt &&
      last.exploration === builtFrom.exploration &&
      last.civicModules === builtFrom.civicModules &&
      last.startedAt === builtFrom.startedAt
    ) {
      return undefined;
    }
    return {
      world: {
        asteroidBelt: [...builtFrom.asteroidBelt],
        seed,
        startedAt,
        generation: WORLD.generation,
        writtenReleaseId: SERVER_RELEASE_ID,
        exploration: builtFrom.exploration,
        civicModules: [...furnaces.litModules()],
      },
      builtFrom,
    };
  }

  /**
   * Do not continue from memory that the database no longer matches. The
   * next tick reaches the process fatal-error boundary, including while paused.
   * The first-hand reason is logged here, once, so the restart loop that
   * follows can be explained from the logs alone.
   */
  private fail(cause: unknown): void {
    if (this.failure) {
      return;
    }
    this.failure = new Error('Persistent world checkpoint failed', { cause });
    logger.error('WORLD', 'world_persistence_failed', {
      releaseId: SERVER_RELEASE_ID,
      observedAt: this.inputs.now(),
      gameTime: this.inputs.frame(),
      players: this.inputs.actors.getHumanPlayers().length,
      persistence: this.inputs.persistence?.diagnostics(),
      error: boundedDiagnosticError(cause, 'Unknown persistence failure'),
    });
  }

  /**
   * A failure past undoing (an arrival whose undo failed, or a downing that
   * failed to settle after its resume committed) holds that pilot's saved row
   * and downing as they were before. Every flush after it, the crash path's
   * shutdown flush included, writes those instead of capturing the actor, and
   * says so at error level, since the live actor's state is not saved.
   */
  private reportWithheldPilots(): void {
    const withheld = this.inputs.ledger.withheld();
    if (withheld.size === 0) {
      return;
    }
    logger.error('WORLD', 'world_flush_withheld_pilots', {
      releaseId: SERVER_RELEASE_ID,
      observedAt: this.inputs.now(),
      gameTime: this.inputs.frame(),
      pilots: [...withheld],
    });
  }

  private flushWhenIdle(persistence: WorldPersistence): void {
    if (this.waitingForIdle) {
      return;
    }
    this.waitingForIdle = true;
    void persistence.whenIdle().then(() => {
      this.waitingForIdle = false;
      if (this.failure) {
        return;
      }
      try {
        this.checkpoint();
      } catch (error) {
        // Nothing awaits a deferred flush, so anything it throws is latched
        // here; the next tick is fatal.
        this.fail(error);
      }
    });
  }
}
