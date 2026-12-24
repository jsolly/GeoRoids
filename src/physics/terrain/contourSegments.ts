export interface ContourSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /**
   * Which connected line of its level the segment belongs to (an index into
   * `ContourLevel.rails`), and how far along that line it starts. A level that is only marched
   * has no rails: -1 and 0.
   */
  rail: number;
  along: number;
}

/** ax, ay, bx, by, rail, along. */
const ROW = 6;

/**
 * A level's segments as rows of one packed array: a patch holds about 50,000, too many to be
 * objects. Readers walk them like an array of `ContourSegment`; each one read is a new object, so
 * a reader that keeps some keeps those alone.
 */
export class ContourSegments implements Iterable<ContourSegment> {
  private count = 0;
  private rows = new Float64Array(32 * ROW);

  get length(): number {
    return this.count;
  }

  add(ax: number, ay: number, bx: number, by: number, rail = -1, along = 0): void {
    const at = this.count * ROW;
    if (at === this.rows.length) {
      this.grow();
    }
    const { rows } = this;
    rows[at] = ax;
    rows[at + 1] = ay;
    rows[at + 2] = bx;
    rows[at + 3] = by;
    rows[at + 4] = rail;
    rows[at + 5] = along;
    this.count += 1;
  }

  private grow(): void {
    const larger = new Float64Array(this.rows.length * 2);
    larger.set(this.rows);
    this.rows = larger;
  }

  /** The same segments, holding no more room than they need. */
  copy(): ContourSegments {
    const copy = new ContourSegments();
    copy.rows = this.rows.slice(0, this.count * ROW);
    copy.count = this.count;
    return copy;
  }

  /** Drop every segment from `length` on. */
  truncate(length: number): void {
    this.count = length;
  }

  /** The coordinate at `end` (0: ax, 1: ay, 2: bx, 3: by) of segment `ordinal`. */
  coordinate(ordinal: number, end: number): number {
    return this.rows[ordinal * ROW + end] as number;
  }

  at(ordinal: number): ContourSegment {
    const { rows } = this;
    const at = ordinal * ROW;
    return {
      ax: rows[at] as number,
      ay: rows[at + 1] as number,
      bx: rows[at + 2] as number,
      by: rows[at + 3] as number,
      rail: rows[at + 4] as number,
      along: rows[at + 5] as number,
    };
  }

  *[Symbol.iterator](): Iterator<ContourSegment> {
    for (let ordinal = 0; ordinal < this.count; ordinal++) {
      yield this.at(ordinal);
    }
  }
}
