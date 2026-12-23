import type { ServerEntityData } from '../../../shared-types';
import type { Ship } from '../../entities/ship/Ship';

/**
 * A row this many frames either side of the ship's own countdown is the same countdown read through
 * the network's jitter, so the meter keeps its own and never steps back.
 */
const JITTER_FRAMES = 3;

function countdown(own: number, server: number): number {
  return Math.abs(server - own) <= JITTER_FRAMES ? own : server;
}

type ToolRow = Pick<
  ServerEntityData,
  'toolAck' | 'abilityCooldownFrames' | 'abilityRechargeFrames' | 'abilityActiveFrames'
>;

/**
 * Keeps the local ship's tool timers its own from the moment the pilot uses or changes a tool until
 * the server has heard it. Every such command is numbered, and the pilot's row names the last one
 * the server read, whether it did it or refused it. A row that names an earlier one was sent before
 * the server heard and says nothing about the timers now; every later row is the server's word.
 */
export class ToolReconciliation {
  /** The last tool command sent on this socket. */
  private sent = 0;
  /** Rows that name an earlier command than this are out of date. */
  private awaited = 0;

  nextSequence(): number {
    return this.sent + 1;
  }

  noteSent(sequence: number): void {
    this.sent = sequence;
    this.awaited = sequence;
  }

  /** The ship predicts nothing: the next row, whatever it names, places its timers. */
  adoptNextRow(): void {
    this.awaited = 0;
  }

  /** A joined socket numbers its commands afresh, as the server does. */
  reset(): void {
    this.sent = 0;
    this.awaited = 0;
  }

  /**
   * Take the row's timers, `lead` ticks further on: the local ship flies that far ahead of the row,
   * at the tick a command sent now will be read.
   */
  reconcile(row: ToolRow, ship: Ship, lead: number): void {
    if (row.toolAck < this.awaited) {
      return;
    }
    const left = (frames = 0) => Math.max(0, frames - lead);
    ship.abilityCooldownFrames = countdown(
      ship.abilityCooldownFrames,
      left(row.abilityCooldownFrames)
    );
    ship.abilityActiveFrames = countdown(ship.abilityActiveFrames, left(row.abilityActiveFrames));
    ship.abilityRechargeFrames = row.abilityRechargeFrames ?? 0;
  }
}
