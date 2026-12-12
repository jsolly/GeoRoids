import type { Position } from '../../shared-types';
import { type ContactBody, emptyContactBody, PHYSICS, ROCK_SEPARATION } from './body';
import { type ContactResult, emptyContactResult, resolveContact } from './contact';

/** The fields of a rock row the pair pass reads before it builds a contact body. */
interface PairBody {
  id: string;
  position: Position;
  size: number;
  angularVelocity: number;
}

/**
 * Where the pair pass finds bodies. `near` must visit every body whose circle
 * comes within `margin` of `body`'s; `fill` builds the contact body and
 * returns false for a row that takes no part in belt contacts this tick (a
 * self-propelled burn, cargo whose contacts its tow owner resolves).
 */
export interface PairSource<B extends PairBody> {
  body(id: string): B | undefined;
  near(body: B, margin: number, visit: (other: B) => void): void;
  fill(out: ContactBody, body: B): boolean;
}

/**
 * The least a neighbour list spends per tick, px: enough that every list is
 * rebuilt at least twice while a body stays awake. A pair whose only covering
 * list belonged to a body that was shifted and then fell asleep is therefore
 * picked up by its partner's next list, however slowly the belt drifts.
 */
const MIN_SPEND = (PHYSICS.SCAN_MARGIN * 2) / PHYSICS.SLEEP_FRAMES;

/** One awake body and the neighbour list it tests each tick. */
interface Wakefulness<B> {
  body: B;
  /** Ticks left before the body falls asleep. */
  countdown: number;
  /** How much closer anything may still drift before `neighbours` goes stale, px. */
  skin: number;
  /** Every body within `PHYSICS.SCAN_MARGIN` of this one when the list was built. */
  neighbours: B[];
  /** The tick this body last tested its neighbours. */
  tested: number;
}

/**
 * The bounded set of bodies that take part in pair tests. Every rock still
 * drifts in the belt pass; only an awake one looks for contacts. A body wakes
 * when something touches it or comes near, and falls asleep `SLEEP_FRAMES`
 * after the last time it was woken or touched anything. Iteration follows
 * wake order, so the same history always resolves contacts in the same order.
 *
 * Each awake body keeps a neighbour list: every body within
 * `PHYSICS.SCAN_MARGIN` of its circle when the list was built, found through
 * the source's broad phase. Each tick it tests only that list, and spends the
 * margin by the most any pair could close in a tick, twice the fastest body's
 * travel; the list is rebuilt once the margin is spent, because only then can
 * a body outside it have drifted into reach. A contact's position correction
 * spends the margin of each body it shifts by twice that shift, so of any two
 * shifted bodies at least one list still covers the pair. Every other way a
 * body moves (a hull or cargo push, a new fragment, an edit or an arrival near
 * an awake rock) wakes it with a spent margin, so its own fresh list finds the
 * pair.
 */
export class ActiveBodySet<B extends PairBody> {
  private readonly bodies = new Map<string, Wakefulness<B>>();
  private tick = 0;
  private readonly bodyA = emptyContactBody();
  private readonly bodyB = emptyContactBody();
  private readonly contact = emptyContactResult();

  get size(): number {
    return this.bodies.size;
  }

  has(id: string): boolean {
    return this.bodies.has(id);
  }

  /**
   * Keep `body` awake for at least another `SLEEP_FRAMES` ticks. `moved` is how
   * far the body was just shifted outside its drift, in px; its neighbour list
   * spends twice that, since both ends of a pair may have been shifted that
   * far. A body that was asleep, or that something moved by an unknown amount
   * (the default), rebuilds its list on its next test; an awake body woken
   * only for being near a hull (`moved` 0) keeps the list it has.
   */
  wake(body: B, moved = Number.POSITIVE_INFINITY): void {
    const state = this.bodies.get(body.id);
    if (!state) {
      this.bodies.set(body.id, {
        body,
        countdown: PHYSICS.SLEEP_FRAMES,
        skin: 0,
        neighbours: [],
        tested: 0,
      });
      return;
    }
    state.body = body;
    state.countdown = PHYSICS.SLEEP_FRAMES;
    state.skin -= 2 * moved;
  }

  /** Drop a body that left the world; the set holds live bodies only. */
  forget(id: string): void {
    this.bodies.delete(id);
  }

  clear(): void {
    this.bodies.clear();
  }

  /**
   * One tick of rock-rock contacts. `fastest` bounds how far any body moved
   * this tick, in px. Each awake body tests its neighbour list; a pair the
   * other body already tested this tick is skipped, so every pair resolves
   * once. A sleeping body a contact reaches wakes and tests later in the same
   * tick, which is how a push travels through a cluster. Every awake body
   * then counts down towards sleep.
   */
  collide(
    source: PairSource<B>,
    fastest: number,
    onContact: (a: B, b: B, contact: ContactResult) => void
  ): void {
    const tick = ++this.tick;
    for (const state of this.bodies.values()) {
      const a = state.body;
      state.skin -= Math.max(2 * fastest, MIN_SPEND);
      if (state.skin <= 0) {
        this.rebuild(source, a, state);
      }
      if (this.test(source, a, state, onContact)) {
        state.countdown = PHYSICS.SLEEP_FRAMES;
      }
      state.tested = tick;
      state.countdown--;
      if (state.countdown <= 0) {
        this.bodies.delete(a.id);
      }
    }
  }

  private rebuild(source: PairSource<B>, a: B, state: Wakefulness<B>): void {
    const neighbours = state.neighbours;
    neighbours.length = 0;
    source.near(a, PHYSICS.SCAN_MARGIN, (b) => {
      if (b === a) {
        return;
      }
      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const reach = a.size + b.size + PHYSICS.SCAN_MARGIN;
      if (dx * dx + dy * dy < reach * reach) {
        neighbours.push(b);
      }
    });
    state.skin = PHYSICS.SCAN_MARGIN;
  }

  /**
   * Resolve `a` against its list; true when it touches anything. `a`'s
   * contact body is built only once a neighbour touches it. A resting contact
   * that neither pushes nor separates changes nothing, so it reports no
   * contact; one that moves the pair apart spends both bodies' margins.
   */
  private test(
    source: PairSource<B>,
    a: B,
    state: Wakefulness<B>,
    onContact: (a: B, b: B, contact: ContactResult) => void
  ): boolean {
    const { bodyA, bodyB, contact } = this;
    let filled = false;
    let touching = false;
    for (const b of state.neighbours) {
      const dx = b.position.x - a.position.x;
      const dy = b.position.y - a.position.y;
      const reach = a.size + b.size;
      if (dx * dx + dy * dy >= reach * reach || source.body(b.id) !== b) {
        continue;
      }
      if (!filled) {
        if (!source.fill(bodyA, a)) {
          return false;
        }
        filled = true;
      }
      touching = true;
      const other = this.bodies.get(b.id);
      if (
        (other?.tested === this.tick && other.neighbours.includes(a)) ||
        !source.fill(bodyB, b) ||
        !resolveContact(bodyA, bodyB, ROCK_SEPARATION, contact) ||
        (contact.impulse === 0 && contact.correction === 0)
      ) {
        continue;
      }
      a.angularVelocity = bodyA.spin;
      b.angularVelocity = bodyB.spin;
      const share = contact.correction / (bodyA.invMass + bodyB.invMass);
      state.skin -= 2 * share * bodyA.invMass;
      this.wake(b, share * bodyB.invMass);
      onContact(a, b, contact);
    }
    return touching;
  }
}
