/** Whether the page's tip about the radar is up. It lies over the canvas, whose labels keep off it. */
let up = false;

export function setRadarTip(visible: boolean): void {
  up = visible;
}

export function radarTipUp(): boolean {
  return up;
}
