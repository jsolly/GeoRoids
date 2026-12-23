type StrokeContext = Pick<
  CanvasRenderingContext2D,
  'beginPath' | 'lineTo' | 'lineWidth' | 'moveTo' | 'strokeStyle'
> & { stroke(): void };

/**
 * Lines of light for the Canvas 2D twin, stroked one path for each width and style. Added light
 * lands the same in any order, and a scene's thousands of short segments share a few hundred
 * looks, where a stroke for each segment would cost most of a frame.
 */
export class LightStrokes {
  /** Segment ends (ax, ay, bx, by, ...) by line width, then by stroke style. */
  private readonly widths = new Map<number, Map<string, number[]>>();

  /** Adds one segment; a null `style` is light too faint to draw. */
  add(width: number, style: string | null, ax: number, ay: number, bx: number, by: number): void {
    if (style === null) {
      return;
    }
    let styles = this.widths.get(width);
    if (styles === undefined) {
      styles = new Map();
      this.widths.set(width, styles);
    }
    const ends = styles.get(style);
    if (ends === undefined) {
      styles.set(style, [ax, ay, bx, by]);
    } else {
      ends.push(ax, ay, bx, by);
    }
  }

  /** Strokes every line added since the last call. The context must be adding light. */
  stroke(ctx: StrokeContext): void {
    for (const [width, styles] of this.widths) {
      ctx.lineWidth = width;
      for (const [style, ends] of styles) {
        ctx.strokeStyle = style;
        ctx.beginPath();
        for (let i = 0; i < ends.length; i += 4) {
          ctx.moveTo(ends[i] as number, ends[i + 1] as number);
          ctx.lineTo(ends[i + 2] as number, ends[i + 3] as number);
        }
        ctx.stroke();
      }
    }
    this.widths.clear();
  }
}
