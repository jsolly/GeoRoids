// The same moments with music off, then the score alone.
import { spawnSync } from 'node:child_process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const go = (dir, ...more) => spawnSync('node', [`${H}/capture.mjs`, '--client-port', '4340', '--out', `${process.cwd()}/out/${dir}`, ...more], { stdio: 'inherit' });
go('fx', '--profiles', 'desktop,phone', '--scenarios', 'title-screen,fly-cruise,mine-damage,tow-crew,deliver-crew,smash-crew,take-damage-crew', '--music', 'off');
go('score', '--profiles', 'desktop', '--scenarios', 'title-rest,fly-cruise,mine-damage,smash-crew', '--no-sound', '--music', 'on');
