import type { ServerEntityData } from '../../../shared-types';
import { applySharedToolLine } from '../../entities/ship/harpoonField';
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
  | 'toolAck'
  | 'abilityCooldownFrames'
  | 'abilityRechargeFrames'
  | 'abilityActiveFrames'
  | 'utilityFlight'
  | 'harpoonTargetId'
  | 'harpoonLatchPos'
  | 'towCable'
>;

/**
 * Keeps what the local ship's tools show its own from the moment the pilot's command changes it
 * until the server has heard that command: the timers from any use or change of tool, the line and
 * its cargo from a change of tool, which lets both go. Every such command is numbered, and the
 * pilot's row names the last one the server read, whether it did it or refused it. A row that names
 * an earlier one was sent before the server heard; every later row is the server's word.
 */
export class ToolReconciliation {
  /** The last tool command sent on this socket. */
  private sent = 0;
  /** The timers on rows that name an earlier command than this are out of date. */
  private awaited = 0;
  /** So is the line on rows that name an earlier one than this, the last change of tool. */
  private lineLetGo = 0;

  nextSequence(): number {
    return this.sent + 1;
  }

  noteSent(sequence: number, letsLineGo: boolean): void {
    this.sent = sequence;
    this.awaited = sequence;
    if (letsLineGo) {
      this.lineLetGo = sequence;
    }
  }

  /** The ship predicts nothing: the next row, whatever it names, places its tools. */
  adoptNextRow(): void {
    this.awaited = 0;
    this.lineLetGo = 0;
  }

  /** A joined socket numbers its commands afresh, as the server does. */
  reset(): void {
    this.sent = 0;
    this.awaited = 0;
    this.lineLetGo = 0;
  }

  /**
   * Take the row's line as it stands, and its timers `lead` ticks further on: the local ship flies
   * that far ahead of the row, at the tick a command sent now will be read.
   */
  reconcile(row: ToolRow, ship: Ship, lead: number): void {
    if (row.toolAck >= this.lineLetGo) {
      applySharedToolLine(ship, row);
    }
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
