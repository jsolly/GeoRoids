import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Each wiki:review run writes one immutable batch file here, so two branches that
// record reviews never edit the same file and merge without a conflict.
export const WIKI_REVIEW_DIRECTORY = 'docs/wiki-source-review';

const BATCH_NAME = /^(\d{8}T\d{9}Z)-[a-z0-9]+(?:-[a-z0-9]+)*\.json$/u;
const DIGEST = /^sha256:[a-f0-9]{64}$/u;
const BATCH_FIELDS = ['media', 'note', 'owners', 'sources', 'topics'];

type Digest = string | null;

/** What one review saw for a source: the digest it accepted and the one it replaced. */
interface SourceRecord {
  readonly reviewed: Digest;
  readonly replaced: Digest;
}

interface WikiReviewLedger {
  readonly exists: boolean;
  /** Accepted digest per source; a reviewed deletion leaves no entry. */
  readonly accepted: Readonly<Record<string, string>>;
  /** Digest the newest record accepted, which the next review of that source replaces. */
  readonly latest: ReadonlyMap<string, Digest>;
  /** Sources whose newest record did not replace the record before it. */
  readonly concurrent: ReadonlySet<string>;
  readonly newestStamp: string | undefined;
  readonly failures: readonly string[];
}

function byName(a: string, b: string): -1 | 0 | 1 {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Compact UTC time that sorts lexically: 20261204T153012345Z. */
function stamp(time: number): string {
  return new Date(time).toISOString().replace(/[-:.]/gu, '');
}

function stampTime(value: string): number | undefined {
  const time = Date.parse(
    `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}.${value.slice(15, 18)}Z`
  );
  return Number.isFinite(time) && stamp(time) === value ? time : undefined;
}

function sortedNames(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item, index) =>
        typeof item === 'string' &&
        item.length > 0 &&
        (index === 0 || byName(String(value[index - 1]), item) < 0)
    )
  );
}

function isDigest(value: unknown): value is Digest {
  return value === null || (typeof value === 'string' && DIGEST.test(value));
}

/**
 * Validate one batch. A batch's sources map records the digest each source had when
 * reviewed and the digest it replaced. Batches carried over from the single-file
 * ledger list their sources without digests; the cutover batch holds those digests.
 */
function batchProblem(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return 'is not an object';
  }
  const fields = Object.keys(value).sort(byName);
  if (fields.join() !== BATCH_FIELDS.join()) {
    return `must have exactly the fields ${BATCH_FIELDS.join(', ')}`;
  }
  const { note, sources, topics, media, owners } = value;
  if (typeof note !== 'string' || !note || note !== note.trim()) {
    return 'has an empty or untrimmed note';
  }
  if (!sortedNames(topics) || !sortedNames(media)) {
    return 'topics and media must be sorted, unique, nonempty strings';
  }
  let paths: string[];
  if (Array.isArray(sources)) {
    if (!sources.length || !sortedNames(sources)) {
      return 'sources must be sorted, unique, nonempty strings';
    }
    paths = sources;
  } else if (isRecord(sources)) {
    paths = Object.keys(sources);
    if (!paths.length || paths.some((path) => !path)) {
      return 'records no sources or an empty source path';
    }
    for (const [path, record] of Object.entries(sources)) {
      if (
        !isRecord(record) ||
        Object.keys(record).sort(byName).join() !== 'replaced,reviewed' ||
        !isDigest(record['reviewed']) ||
        !isDigest(record['replaced'])
      ) {
        return `has an invalid record for ${path}; use { "reviewed": digest | null, "replaced": digest | null }`;
      }
    }
  } else {
    return 'sources must be a list or a digest map';
  }
  if (
    !isRecord(owners) ||
    Object.entries(owners).some(
      ([path, topic]) =>
        !paths.includes(path) || typeof topic !== 'string' || !topics.includes(topic)
    )
  ) {
    return 'owners must map recorded sources to recorded topics';
  }
  return undefined;
}

/**
 * Read every batch in name order (time first, so the file system's listing order
 * never matters) and fold them into the accepted digest per source. Any malformed
 * entry fails the whole read.
 */
export function readWikiReviewLedger(root: string): WikiReviewLedger {
  const directory = resolve(root, WIKI_REVIEW_DIRECTORY);
  const failures: string[] = [];
  const latest = new Map<string, SourceRecord>();
  const prior = new Map<string, SourceRecord>();
  const exists = existsSync(directory);
  let newestStamp: string | undefined;
  const entries = exists
    ? readdirSync(directory, { withFileTypes: true })
        // Dotfiles (editor or Finder litter, an interrupted write) are never batches.
        .filter((entry) => !entry.name.startsWith('.'))
        .sort((a, b) => byName(a.name, b.name))
    : [];
  for (const entry of entries) {
    const label = `${WIKI_REVIEW_DIRECTORY}/${entry.name}`;
    const time = BATCH_NAME.exec(entry.name)?.[1];
    if (!entry.isFile() || time === undefined || stampTime(time) === undefined) {
      failures.push(
        `Invalid Wiki review batch name: ${label}; expect <YYYYMMDDTHHMMSSmmmZ>-<id>.json`
      );
      continue;
    }
    newestStamp = time;
    let batch: unknown;
    try {
      batch = JSON.parse(readFileSync(join(directory, entry.name), 'utf8'));
    } catch {
      failures.push(`Invalid Wiki review batch JSON: ${label}`);
      continue;
    }
    const problem = batchProblem(batch);
    if (problem !== undefined || !isRecord(batch)) {
      failures.push(`Invalid Wiki review batch: ${label} ${problem}`);
      continue;
    }
    const { sources } = batch;
    if (!isRecord(sources)) {
      continue;
    }
    for (const [path, record] of Object.entries(sources)) {
      if (!isRecord(record) || !isDigest(record['reviewed']) || !isDigest(record['replaced'])) {
        continue;
      }
      const previous = latest.get(path);
      if (previous !== undefined) {
        prior.set(path, previous);
      }
      latest.set(path, { reviewed: record['reviewed'], replaced: record['replaced'] });
    }
  }
  const accepted: Record<string, string> = {};
  const concurrent = new Set<string>();
  for (const [path, record] of [...latest].sort(([a], [b]) => byName(a, b))) {
    if (record.reviewed !== null) {
      accepted[path] = record.reviewed;
    }
    // A review that did not see the record before it ran beside it on another
    // branch. Both reviewed different bytes, so neither covers the merge; agreeing
    // digests are the one exception, because then both reviewed the same bytes.
    const before = prior.get(path);
    if (
      before === undefined
        ? record.replaced !== null
        : record.replaced !== before.reviewed && record.reviewed !== before.reviewed
    ) {
      concurrent.add(path);
    }
  }
  return {
    exists,
    accepted,
    latest: new Map([...latest].map(([path, record]) => [path, record.reviewed])),
    concurrent,
    newestStamp,
    failures,
  };
}

/**
 * Write one new batch that sorts after every existing one. It never edits another
 * batch, and an existing name is never overwritten.
 */
export async function recordWikiReview({
  root,
  ledger,
  note,
  sources,
  topics,
  media,
  owners,
}: {
  root: string;
  ledger: WikiReviewLedger;
  note: string;
  sources: ReadonlyMap<string, Digest>;
  topics: ReadonlySet<string>;
  media: ReadonlySet<string>;
  owners: ReadonlyMap<string, string>;
}): Promise<string> {
  const batch = {
    note,
    sources: Object.fromEntries(
      [...sources]
        .sort(([a], [b]) => byName(a, b))
        .map(([path, reviewed]) => [path, { reviewed, replaced: ledger.latest.get(path) ?? null }])
    ),
    topics: [...topics].sort(byName),
    media: [...media].sort(byName),
    owners: Object.fromEntries(owners),
  };
  const text = `${JSON.stringify(batch, null, 2)}\n`;
  // Order by time, bumped past the newest batch on this branch if the clock lags.
  const newest = ledger.newestStamp === undefined ? undefined : stampTime(ledger.newestStamp);
  const time = Math.max(Date.now(), newest === undefined ? 0 : newest + 1);
  const id = createHash('sha256').update(text).digest('hex').slice(0, 10);
  const name = `${stamp(time)}-${id}.json`;
  const batchPath = `${WIKI_REVIEW_DIRECTORY}/${name}`;
  const formatting = execFileAsync(
    process.execPath,
    [
      resolve(root, 'node_modules/@biomejs/biome/bin/biome'),
      'format',
      `--config-path=${resolve(root, 'config/quality/biome.settings.jsonc')}`,
      '--vcs-enabled=false',
      `--stdin-file-path=${batchPath}`,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  const stdin = formatting.child.stdin;
  if (stdin === null) {
    await formatting;
    throw new Error('Biome formatter stdin is unavailable');
  }
  const [result, input] = await Promise.allSettled([
    formatting,
    pipeline(Readable.from([text]), stdin),
  ]);
  // Report the formatter's diagnostics when it closes stdin early. A failed
  // input stream also rejects acceptance even if the process exits cleanly.
  if (result.status === 'rejected') {
    throw result.reason;
  }
  if (input.status === 'rejected') {
    throw input.reason;
  }
  const directory = resolve(root, WIKI_REVIEW_DIRECTORY);
  mkdirSync(directory, { recursive: true });
  const temporary = join(directory, `.${name}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, result.value.stdout, { flag: 'wx' });
    // A hard link publishes the complete file and refuses an existing name.
    linkSync(temporary, join(directory, name));
  } finally {
    rmSync(temporary, { force: true });
  }
  return batchPath;
}
