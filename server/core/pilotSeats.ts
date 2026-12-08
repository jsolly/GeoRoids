/** Joins and saved resumes beyond this many live pilots are refused before an actor exists. */
export const MAX_PLAYERS = 100;

/**
 * Whether one more pilot may take a seat among `seated` live pilots. A
 * returning pilot's own expired-grace hull leaves in its place, so `returning`
 * names an id that does not count against the limit.
 */
export function seatAvailable(
  seated: readonly { readonly id: string }[],
  returning?: string
): boolean {
  return seated.filter((pilot) => pilot.id !== returning).length < MAX_PLAYERS;
}
