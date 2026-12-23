import { LASER } from '../../../shared/constants/gameplay';
import type { PlayerProjectileState, PlayerShotAcknowledgement } from '../../../shared-types';
import type { Ship } from '../ship/Ship';
import { Laser } from './Laser';

interface PendingShot {
  ship: Ship;
  laser: Laser;
  expiresAt: number;
}

/** Server-keyed bolts plus bounded local predictions awaiting their shot receipt. */
export class AuthoritativeProjectileField {
  private static instance: AuthoritativeProjectileField;
  private rows: PlayerProjectileState[] = [];
  private ticksLate = 0;
  private pending = new Map<string, PendingShot>();
  static getInstance(): AuthoritativeProjectileField {
    if (!AuthoritativeProjectileField.instance) {
      AuthoritativeProjectileField.instance = new AuthoritativeProjectileField();
    }
    return AuthoritativeProjectileField.instance;
  }
  /** `ticksLate`: how old the rows are; each bolt flies that many ticks on from its row. */
  sync(projectiles: readonly PlayerProjectileState[], ticksLate = 0): void {
    this.ticksLate = ticksLate;
    this.rows = projectiles.map((row) => ({
      ...row,
      position: { ...row.position },
      prevPosition: { ...row.prevPosition },
      velocity: { ...row.velocity },
    }));
  }
  trackShot(ship: Ship, laser: Laser): string {
    this.expirePendingShots();
    const requestId = crypto.randomUUID();
    this.pending.set(requestId, {
      ship,
      laser,
      expiresAt: performance.now() + LASER.PREDICTION_TIMEOUT_MS,
    });
    return requestId;
  }

  acknowledgeShot(ack: PlayerShotAcknowledgement): void {
    this.expirePendingShots();
    const pending = this.pending.get(ack.requestId);
    if (!pending) {
      return;
    }
    this.pending.delete(ack.requestId);
    if (ack.projectileId === null) {
      this.removePrediction(pending);
    } else {
      pending.laser.serverId = ack.projectileId;
    }
  }

  private removePrediction({ ship, laser }: PendingShot): void {
    const index = ship.lasers.indexOf(laser);
    if (index !== -1) {
      ship.lasers.splice(index, 1);
    }
  }

  expirePendingShots(): void {
    if (this.pending.size === 0) {
      return;
    }
    const now = performance.now();
    for (const [id, pending] of this.pending) {
      if (now >= pending.expiresAt || !pending.ship.lasers.includes(pending.laser)) {
        this.removePrediction(pending);
        this.pending.delete(id);
      }
    }
  }

  reconcileShip(ship: Ship, ownerId: string): void {
    this.expirePendingShots();
    const previous = new Map(
      ship.lasers
        .filter((laser) => laser.serverId != null && laser.serverId !== '')
        .map((laser) => [laser.serverId, laser])
    );
    ship.lasers = this.rows
      .filter((row) => row.ownerId === ownerId)
      .map((row) => {
        const laser =
          previous.get(row.id) ?? new Laser({ ...row.position }, { ...row.velocity }, 0, 0);
        laser.serverId = row.id;

        laser.position = { ...row.position };
        laser.prevPosition = { ...row.prevPosition };
        laser.velocity = { ...row.velocity };
        laser.bounceCount = row.bounces;
        laser.energy = row.energy;
        laser.distTraveled = 0;
        laser.hasExploded = false;
        laser.explodeTime = 0;
        for (let tick = 0; tick < this.ticksLate; tick++) {
          laser.move();
        }
        return laser;
      });
    for (const pending of this.pending.values()) {
      if (pending.ship === ship) {
        ship.lasers.push(pending.laser);
      }
    }
  }
  clear(): void {
    for (const pending of this.pending.values()) {
      this.removePrediction(pending);
    }
    this.pending.clear();
    this.rows = [];
  }
}
