export interface PresentationSubscription<View> {
  subscribe(listener: (view: View) => void): () => void;
}

/**
 * Whether two views of plain values say the same. Compared where they stand: written out as text ten
 * times a second, the ship cards' pictures alone made 5 MB a second for the garbage collector.
 */
function sameView(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) {
    return true;
  }
  if (
    typeof previous !== 'object' ||
    typeof next !== 'object' ||
    previous === null ||
    next === null ||
    Array.isArray(previous) !== Array.isArray(next)
  ) {
    return false;
  }
  const before = Object.entries(previous);
  const after = new Map(Object.entries(next));
  return (
    before.length === after.size &&
    before.every(([key, value]) => after.has(key) && sameView(value, after.get(key)))
  );
}

/** Project bounded UI values outside fixed simulation steps, never world entities. */
export function createPresentation<View>(project: () => View): PresentationSubscription<View> & {
  sample(now: number): void;
  transition(): void;
  dispose(): void;
} {
  let view = project();
  let sampledAt = Number.NEGATIVE_INFINITY;
  let disposed = false;
  const listeners = new Set<(view: View) => void>();
  const publish = (): void => {
    if (disposed) {
      return;
    }
    const next = project();
    if (sameView(view, next)) {
      return;
    }
    view = next;
    for (const listener of listeners) {
      listener(view);
    }
  };
  return {
    subscribe(listener) {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      listener(view);
      return () => {
        listeners.delete(listener);
      };
    },
    sample(now) {
      if (disposed || now - sampledAt < 100) {
        return;
      }
      sampledAt = now;
      publish();
    },
    transition: publish,
    dispose() {
      disposed = true;
      listeners.clear();
    },
  };
}
