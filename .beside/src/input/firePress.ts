import type { Player } from '../entities/player/Player';

/** Holding fire this long turns a tap into a mining-beam charge, for Space, mouse and touch alike. */
const CHARGE_HOLD_MS = 220;

/**
 * One held fire control. A release before CHARGE_HOLD_MS is a tap; after it,
 * the ship is charging and the release decides whether the beam fires.
 */
export class FirePress {
  private timer: ReturnType<typeof setTimeout> | null;
  private charged = false;

  /** `mayCharge` is the source's own guard, checked when the hold threshold passes. */
  constructor(
    private readonly player: Player,
    mayCharge: () => boolean,
    onCharge: () => void = () => {}
  ) {
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!mayCharge()) {
        return;
      }
      this.charged = true;
      player.ship.beginWeaponCharge();
      onCharge();
    }, CHARGE_HOLD_MS);
  }

  get charging(): boolean {
    return this.charged;
  }

  /**
   * End the press. A charge fires only when `fire` is true; otherwise it is
   * discarded. Returns true when the press was a tap, so the caller fires its shot.
   */
  end(fire: boolean): boolean {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.charged) {
      this.charged = false;
      this.player.ship.finishWeaponCharge(fire);
      return false;
    }
    return true;
  }
}
