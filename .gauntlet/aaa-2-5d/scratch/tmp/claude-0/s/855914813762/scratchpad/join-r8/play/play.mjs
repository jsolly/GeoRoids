// node play.mjs PROFILE : three pilots play the joined game's main moments, filmed and pictured.
import process from 'node:process';
const H = '/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness';
const profile = process.argv[2];
process.argv = [process.argv[0], `${H}/capture.mjs`, '--client-port', '4470', '--out', `${import.meta.dirname}/${profile}`, '--profiles', profile,
  '--scenarios', 'title-launch-hauler,fly-turns,mine-damage,mine-chain,contour-lock,tow,hud-dodge,hud-haul,hangar', '--max-clip-s', '30'];
await import(`${H}/capture.mjs`);
