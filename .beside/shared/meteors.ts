/**
 * The meteor storm's falling rocks. Each is aimed at where one pilot is when it
 * appears and never steers, so a pilot who sees the warning and leaves the line
 * is missed. Both sides read these numbers: the server flies and lands the
 * meteors, and the browser draws them at the size that hits.
 */
export const METEOR = {
  /** The solid body, in world units; it hits a hull when the two discs touch. */
  radius: 28,
  /** World units per 60 Hz tick. */
  speed: 5,
  /** How far from its target one appears: about three seconds of warning. */
  spawnDistance: 950,
  lifetimeMs: 8_000,
  /** Hull a hit costs: a third of a Scout, so one missed warning hurts and a second is a lesson. */
  damage: 35,
  /**
   * Each pilot is aimed at once in this long, however small the crew: time to leave the line and
   * then hold a whole revive (`COOPERATIVE.reviveMs`) before the next one lands.
   */
  perPilotMs: 4_500,
  /** A full crew's meteors still come no closer together than this. */
  minGapMs: 1_000,
  /** Most in the sky at once. */
  max: 12,
} as const;
