/**
 * Plain joins beyond this many live pilots are refused before an actor exists.
 * A saved resume is exempt, so a pilot whose connection blips on a full server
 * reconnects instead of landing on the menu.
 */
export const MAX_PLAYERS = 100;

/** Whether one more pilot may join the `seated` live pilots. */
export function seatAvailable(seated: readonly unknown[]): boolean {
  return seated.length < MAX_PLAYERS;
}
