/**
 * Lay pictures taken at `times` (µs, ascending) into 1/`fps` s slots: each slot holds a picture's
 * index, or -1 where none came. The grid is shifted to where the fewest pictures share a slot.
 * Self-contained, because the memory recorder's worker runs its source text.
 */
export function slotPictures(times, fps) {
  const slotAt = (time, phase) => Math.round(((time + phase) * fps) / 1e6);
  let best = { phase: 0, filled: 0 };
  for (let step = 0; step < 16; step++) {
    const phase = ((step / 16) * 1e6) / fps;
    const filled = new Set(times.map((time) => slotAt(time, phase))).size;
    if (filled > best.filled) {
      best = { phase, filled };
    }
  }
  const first = slotAt(times[0], best.phase);
  const slots = Array.from({ length: slotAt(times.at(-1), best.phase) - first + 1 }, () => -1);
  for (const [index, time] of times.entries()) {
    slots[slotAt(time, best.phase) - first] = index;
  }
  return { slots, start: (first * 1e6) / fps - best.phase };
}
