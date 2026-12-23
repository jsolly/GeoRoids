// Film a scene until a take holds enough different pictures, and keep the best one: a runner's
// neighbours and its own housekeeping make the same scene run at 45 or at 60.
//
//   node mac/takes.mjs --out DIR [--takes 5] [--want 58] [any record.mjs option]
//
// Leaves the best take's files in DIR and every take's numbers in DIR/takes.json.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ensureDir, exitOnSignals, intArg, numArg, parseArgs, run } from '../util.mjs';

const RECORD = join(dirname(fileURLToPath(import.meta.url)), 'record.mjs');

exitOnSignals();
const { out: folder, takes, want, ...passed } = parseArgs(process.argv.slice(2));
const out = ensureDir(resolve(folder));
const options = Object.entries(passed)
  .filter(([name]) => name !== '_')
  .flatMap(([name, value]) => (value === true ? [`--${name}`] : [`--${name}`, String(value)]));
const wanted = numArg(want, 58);
const results = [];
while (results.length < intArg(takes, 5)) {
  const dir = join(out, `take-${results.length + 1}`);
  run(process.execPath, [RECORD, '--out', dir, ...options], {
    allowFailure: true,
    stdio: 'inherit',
  });
  const file = join(dir, 'report.json');
  const report = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : { error: 'the take ended without a report: see the job log' };
  const { clip = null, frameTimes = null, load = null, error = null } = report;
  results.push({
    dir,
    distinctPerSecond: clip?.distinctPerSecond ?? 0,
    clip,
    frameTimes,
    load,
    error,
  });
  if (results.at(-1).distinctPerSecond >= wanted) {
    break;
  }
}
const best = results.toSorted((a, b) => b.distinctPerSecond - a.distinctPerSecond)[0];
if (existsSync(best.dir)) {
  cpSync(best.dir, out, { recursive: true });
}
for (const { dir } of results) {
  rmSync(dir, { recursive: true, force: true });
}
writeFileSync(
  join(out, 'takes.json'),
  `${JSON.stringify(
    results.map(({ dir: _dir, ...result }) => result),
    null,
    2
  )}\n`
);
process.stdout.write(
  `TAKES ${folder}: ${results.map((take) => take.distinctPerSecond).join(', ')} pictures a second; kept ${best.distinctPerSecond}\n`
);
process.exitCode = best.distinctPerSecond >= wanted ? 0 : 1;
