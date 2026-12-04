let actionStateListener: (() => void) | null = null;

/** Pointer headings stay in screen space and are converted each simulation step. */
export const controlSources: {
  pointerHeading: number | null;
  cursorClientPos: { x: number; y: number } | null;
  touchFire: boolean;
  steeringEpoch: number;
  actionStatus: string;
} = {
  pointerHeading: null,
  cursorClientPos: null,
  touchFire: false,
  steeringEpoch: 0,
  actionStatus: '',
};

export function setActionStateListener(listener: (() => void) | null): void {
  actionStateListener = listener;
}

export function notifyActionState(): void {
  actionStateListener?.();
}

/** Release held controls independently of navigation orders. */
export function resetControlSources(): void {
  controlSources.pointerHeading = null;
  controlSources.cursorClientPos = null;
  controlSources.steeringEpoch++;
  controlSources.touchFire = false;
  controlSources.actionStatus = '';
}
