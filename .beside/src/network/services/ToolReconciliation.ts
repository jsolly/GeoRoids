import { abilityRechargeLeft } from '../../../shared/shipAbilities';
import type { ServerEntityData } from '../../../shared-types';
import { applySharedToolLine } from '../../entities/ship/harpoonField';
import type { Ship } from '../../entities/ship/Ship';

/**
 * Run a recharge out over `left` more frames from where its meter stands, by restating its length:
 * a shot heard later than the ship reckoned bends the meter's pace and never sets it back.
 */
function followRecharge(ship: Ship, left: number): void {
  const share = abilityRechargeLeft(ship);
  if (share > 0) {
    ship.abilityCooldownFrames = left;
    ship.abilityRechargeFrames = left / share;
  }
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
 * its cargo from a change of tool or a release, which let them go. Every such command is numbered, and the
 * pilot's row names the last one the server read, whether it did it or refused it. A row that names
 * an earlier one was sent before the server heard; every later row is the server's word.
 */
export class ToolReconciliation {
  /** The last tool command sent on this socket. */
  private sent = 0;
  /** The timers on rows that name an earlier command than this are out of date. */
  private awaited = 0;
  /** So is the line on rows that name an earlier one than this, the last to let it go. */
  private lineLetGo = 0;
  /** The server tick the recharge on the last row runs out: it names the recharge for its life. */
  private rechargeEnds = 0;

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

  /** Whether the ship has let its line go and the server has yet to hear of it. */
  get lineIsLetGo(): boolean {
    return this.lineLetGo > 0;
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
    this.rechargeEnds = 0;
  }

  /**
   * Take the line of a row stamped `tick` as it stands, and its timers as they will at `readAt`:
   * the local ship flies that far ahead of the row, at the tick a command sent now will be read.
   * A recharge or scan the ship already shows ends when the server's does, and is never set back.
   */
  reconcile(row: ToolRow, ship: Ship, tick: number, readAt: number): void {
    if (row.toolAck >= this.lineLetGo) {
      this.lineLetGo = 0;
      applySharedToolLine(ship, row);
    }
    if (row.toolAck < this.awaited) {
      return;
    }
    ship.unansweredTools = null;
    const lead = Math.max(0, readAt - tick);
    const recharge = row.abilityCooldownFrames ?? 0;
    const left = Math.max(0, recharge - lead);
    const active = Math.max(0, (row.abilityActiveFrames ?? 0) - lead);
    const ends = tick + recharge;
    const shown = ship.abilityCooldownFrames > 0 || ends === this.rechargeEnds;
    this.rechargeEnds = ends;
    if (shown) {
      followRecharge(ship, left);
      ship.abilityActiveFrames = Math.min(ship.abilityActiveFrames, active);
    } else {
      ship.abilityCooldownFrames = left;
      ship.abilityRechargeFrames = row.abilityRechargeFrames ?? 0;
      ship.abilityActiveFrames = active;
    }
  }
}
