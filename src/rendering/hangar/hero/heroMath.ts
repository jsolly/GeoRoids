/** The small sums `heroLight.ts` and `heroCabin.ts` share; the noise is `heroNoise.ts`'s. */

export const C = [0, 1, 2] as const;

export function normalize(v: [number, number, number]): void {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  for (const i of C) {
    v[i] /= length;
  }
}
