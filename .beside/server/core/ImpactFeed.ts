import type { ContactResult } from '../../shared/physics/contact';
import { IMPACT, impactEvent, meteorImpact } from '../../shared/physics/impact';
import type { ImpactBodyKind, ImpactEvent, MeteorState } from '../../shared-types';

/** How an event ranks when the backlog is full: a smash outranks any blow. */
function strength(event: ImpactEvent | undefined): number {
  if (!event) {
    return 0;
  }
  return event.smash ? Number.POSITIVE_INFINITY : event.speed;
}

/**
 * Impact events waiting for the next broadcast. The frame records every
 * contact it resolves; only blows hard enough to see are kept, and when more
 * land between two broadcasts than a client could show, the strongest win.
 */
export class ImpactFeed {
  private pending: ImpactEvent[] = [];

  /** `smash` marks towed cargo shattering what it hit: always sent, and never crowded out. */
  record(
    contact: ContactResult,
    first: ImpactBodyKind,
    second: ImpactBodyKind,
    smash = false
  ): void {
    const event = impactEvent(contact, first, second, smash);
    if (event) {
      this.keep(event);
    }
  }

  /** A meteor burst on a hull, at the point of the meteor that struck first. */
  recordMeteor(meteor: Pick<MeteorState, 'position' | 'velocity'>): void {
    this.keep(meteorImpact(meteor));
  }

  private keep(event: ImpactEvent): void {
    if (this.pending.length < IMPACT.EVENT_BACKLOG) {
      this.pending.push(event);
      return;
    }
    let weakest = 0;
    for (let index = 1; index < this.pending.length; index++) {
      if (strength(this.pending[index]) < strength(this.pending[weakest])) {
        weakest = index;
      }
    }
    if (strength(this.pending[weakest]) < strength(event)) {
      this.pending[weakest] = event;
    }
  }

  drain(): ImpactEvent[] {
    const drained = this.pending;
    this.pending = [];
    return drained;
  }

  clear(): void {
    this.pending = [];
  }
}
