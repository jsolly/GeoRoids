/** How long the "equipped" note stays beside the ship after a scroll, in milliseconds. */
export const TOOL_CYCLE_NOTICE_MS = 1400;

type ToolCycleNotice = {
  /** Counts every scroll attempt, so the dock can replay its reaction each time. */
  readonly count: number;
  readonly changed: boolean;
  readonly message: string;
  /** `performance.now()` when the attempt happened. */
  readonly at: number;
};

let latest: ToolCycleNotice = Object.freeze({
  count: 0,
  changed: false,
  message: '',
  at: -Infinity,
});

/** The latest attempt to switch tools from the scroll wheel, answered on the dock and by the ship. */
export function readToolCycleNotice(): ToolCycleNotice {
  return latest;
}

export function noteToolCycle(equippedName: string | null): void {
  latest = Object.freeze({
    count: latest.count + 1,
    changed: equippedName !== null,
    message: equippedName === null ? 'No other equipment available' : `${equippedName} equipped`,
    at: performance.now(),
  });
}
