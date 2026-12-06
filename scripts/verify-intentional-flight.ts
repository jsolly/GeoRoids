import { spawnSync } from 'node:child_process';
import process from 'node:process';

// Rerun the control contract without launching a browser or a game service.
const result = spawnSync(
  'npm',
  [
    'run',
    'test',
    '--',
    'tests/unit/entities/auto-thrust-cruises-until-the-pilot-brakes.test.ts',
    'tests/unit/input/mobile-pilots-steer-fire-and-brake.test.ts',
    'tests/unit/input/visible-objects-offer-actions-within-reach.test.ts',
    'tests/unit/server/player-shield-protects-without-resetting-cooldown.test.ts',
  ],
  { stdio: 'inherit', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } }
);
if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
