let actionStateListener: (() => void) | null = null;

/** Pointer headings stay in screen space and are converted each simulation step. */
export const controlSources: {
  pointerHeading: number | null;
  cursorClientPos: { x: number; y: number } | null;
  touchFire: boolean;
  /** The on-screen Brake button is held; S and Down are read from the pressed-key set. */
  brakeHeld: boolean;
  steeringEpoch: number;
  actionStatus: string;
} = {
  pointerHeading: null,
  cursorClientPos: null,
  touchFire: false,
  brakeHeld: false,
  steeringEpoch: 0,
  actionStatus: '',
};

export function setActionStateListener(listener: (() => void) | null): void {
  actionStateListener = listener;
}

export function notifyActionState(): void {
  actionStateListener?.();
}

/** Release every held control source at once. */
export function resetControlSources(): void {
  controlSources.pointerHeading = null;
  controlSources.cursorClientPos = null;
  controlSources.steeringEpoch++;
  controlSources.touchFire = false;
  controlSources.brakeHeld = false;
  controlSources.actionStatus = '';
}
