import { Path2D } from '@napi-rs/canvas';

export interface TestPathCommand {
  kind: 'moveTo' | 'lineTo';
  x: number;
  y: number;
}

/**
 * Command recorder for focused renderer tests. jsdom exposes no Path2D global, so
 * suites stub this one. It extends the canvas backend's native Path2D because the
 * native stroke() accepts nothing else; recorded paths therefore still paint.
 */
export class TestPath2D extends Path2D {
  readonly commands: TestPathCommand[] = [];

  override moveTo(x: number, y: number): void {
    this.commands.push({ kind: 'moveTo', x, y });
    super.moveTo(x, y);
  }

  override lineTo(x: number, y: number): void {
    this.commands.push({ kind: 'lineTo', x, y });
    super.lineTo(x, y);
  }
}
