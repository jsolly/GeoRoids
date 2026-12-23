/**
 * Shared iso-contour terrain tunables. Client render and server ship physics
 * both read these so every player in a room gets the same contours and the same current.
 */
export const TERRAIN = {
  DEFAULT_SEED: 0x7ec01d,
  /** Height samples across the arena diameter for marching squares. */
  GRID_SIZE: 224,
  /**
   * World units between the control heights the terrain surface is splined over. Wider
   * than the finest noise, so every contour bends as a smooth curve a ship can fly.
   */
  SURFACE_CELL: 64,
  /**
   * Fixed levels keep each visible rail stable across camera patches. Saved rocks store the
   * level they ride, so a new spacing needs a new `WORLD.generation`.
   */
  CONTOUR_INTERVAL: 0.064,
  /** World units per noise cell — varied hills within the close gameplay view. */
  FEATURE_SCALE: 650,
  OCTAVES: 4,
  LACUNARITY: 2,
  PERSISTENCE: 0.48,
  /** Seeded gaussian hills/valleys in the mid-ring so the map has readable landmarks. */
  LANDMARK_COUNT: 6,
  LANDMARK_MIN_RADIUS: 0.32,
  LANDMARK_MAX_RADIUS: 0.74,
  LANDMARK_AMP: 0.72,
  LANDMARK_SIGMA_MIN: 220,
  LANDMARK_SIGMA_MAX: 500,
  /** Fade height to a flat saddle at the origin so spawn stays stable. */
  FLATTEN_SIGMA: 140,
  /** Smoothly meet the flat exterior instead of introducing a rim cliff. */
  RIM_FADE_WIDTH: 260,
  /** Sparse contours keep ordinary handling; tight contours reach the full speed bonus. */
  TRAVEL_FLAT_GRADIENT: 0.00015,
  TRAVEL_STEEP_GRADIENT: 0.0019,
  /** Maximum extra cruise speed when following a contour in either direction. */
  CONTOUR_SPEED_BONUS: 1.15,
  /** Maximum time to shed the full contour bonus after turning across the grain. */
  CONTOUR_RELEASE_SECONDS: 0.35,
  /** Below this, contour-laser ticks stay off (flat spawn saddle stays quiet). */
  CONTOUR_LASER_MIN_GRAD: 0.00035,
} as const;
