import type { ContactResult } from '../../shared/physics/contact';
import { IMPACT, impactEvent } from '../../shared/physics/impact';
import type { ImpactBodyKind, ImpactEvent } from '../../shared-types';

/**
 * Impact events waiting for the next broadcast. The frame records every
 * contact it resolves; only blows hard enough to see are kept, and when more
 * land between two broadcasts than a client could show, the strongest win.
 */
export class ImpactFeed {
  private pending: ImpactEvent[] = [];

  record(contact: ContactResult, first: ImpactBodyKind, second: ImpactBodyKind): void {
    const event = impactEvent(contact, first, second);
    if (!event) {
      return;
    }
    if (this.pending.length < IMPACT.EVENT_BACKLOG) {
      this.pending.push(event);
      return;
    }
    let weakest = 0;
    for (let index = 1; index < this.pending.length; index++) {
      if ((this.pending[index]?.speed ?? 0) < (this.pending[weakest]?.speed ?? 0)) {
        weakest = index;
      }
    }
    if ((this.pending[weakest]?.speed ?? 0) < event.speed) {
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
