/**
 * The bound on one wait on a page, a socket, a child process or the server, in every scenario. It
 * sits above Vitest's 60 s test and hook timeouts, so Vitest reports a hang first and this only
 * stops a wait spinning on after that: it is never a speed claim. A wait on what frames bring is
 * bounded by frames instead (`Frames.until`, `world.step`).
 */
export const HANG_GUARD_MS = 120_000;
