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

/**
 * What one review saw for a source: the digest it accepted, and the earlier reviews of
 * that source it replaced, named by batch file. Like a commit's parents, the names
 * record which reviews this one had seen, so the fold can tell side-by-side reviews
 * apart from a review that saw them all.
 */
interface SourceRecord {
  readonly reviewed: Digest;
  readonly replaces: readonly string[];
}

interface WikiReviewLedger {
  readonly exists: boolean;
  /** Accepted digest per source; a reviewed deletion or a concurrent source leaves no entry. */
  readonly accepted: Readonly<Record<string, string>>;
  /** Per source, the reviews no later review replaced; the next review replaces them all. */
  readonly heads: ReadonlyMap<string, readonly string[]>;
  /** Sources whose unreplaced reviews recorded different digests. */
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
 * Parse one batch into its source records, or say what is wrong with it. A batch's
 * sources map records each source's reviewed digest and the reviews it replaced.
 * Batches carried over from the single-file ledger list their sources without
 * digests, so they hold no records; the cutover batch holds those digests.
 */
function parseBatch(
  value: unknown
): { readonly records: ReadonlyMap<string, SourceRecord> } | { readonly problem: string } {
  if (!isRecord(value)) {
    return { problem: 'is not an object' };
  }
  const fields = Object.keys(value).sort(byName);
  if (fields.join() !== BATCH_FIELDS.join()) {
    return { problem: `must have exactly the fields ${BATCH_FIELDS.join(', ')}` };
  }
  const { note, sources, topics, media, owners } = value;
  if (typeof note !== 'string' || !note || note !== note.trim()) {
    return { problem: 'has an empty or untrimmed note' };
  }
  if (!sortedNames(topics) || !sortedNames(media)) {
    return { problem: 'topics and media must be sorted, unique, nonempty strings' };
  }
  const records = new Map<string, SourceRecord>();
  let paths: string[];
  if (Array.isArray(sources)) {
    if (!sources.length || !sortedNames(sources)) {
      return { problem: 'sources must be sorted, unique, nonempty strings' };
    }
    paths = sources;
  } else if (isRecord(sources)) {
    paths = Object.keys(sources);
    if (!paths.length || paths.some((path) => !path)) {
      return { problem: 'records no sources or an empty source path' };
    }
    for (const [path, record] of Object.entries(sources)) {
      if (
        !isRecord(record) ||
        Object.keys(record).sort(byName).join() !== 'replaces,reviewed' ||
        !isDigest(record['reviewed']) ||
        !sortedNames(record['replaces']) ||
        !record['replaces'].every((name) => BATCH_NAME.test(name))
      ) {
        return {
          problem: `has an invalid record for ${path}; use { "reviewed": digest | null, "replaces": [sorted batch file names] }`,
        };
      }
      records.set(path, { reviewed: record['reviewed'], replaces: record['replaces'] });
    }
  } else {
    return { problem: 'sources must be a list or a digest map' };
  }
  if (
    !isRecord(owners) ||
    Object.entries(owners).some(
      ([path, topic]) =>
        !paths.includes(path) || typeof topic !== 'string' || !topics.includes(topic)
    )
  ) {
    return { problem: 'owners must map recorded sources to recorded topics' };
  }
  return { records };
}

/**
 * Read every batch in name order (time first, so the file system's listing order
 * never matters) and fold them into the accepted digest per source. Any malformed
 * entry fails the whole read.
 */
export function readWikiReviewLedger(root: string): WikiReviewLedger {
  const directory = resolve(root, WIKI_REVIEW_DIRECTORY);
  const failures: string[] = [];
  // Per source, every batch that recorded it so far, and the ones nothing replaced yet.
  const recordedIn = new Map<string, Set<string>>();
  const open = new Map<string, Map<string, Digest>>();
  const exists = existsSync(directory);
  let newestStamp: string | undefined;
  const entries = exists
    ? readdirSync(directory, { withFileTypes: true })
        // Dotfiles (editor or Finder litter, an interrupted write) are never batches.
        .filter((entry) => !entry.name.startsWith('.'))
        .sort((a, b) => byName(a.name, b.name))
    : [];
  const names = new Set(entries.map((entry) => entry.name));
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
    const parsed = parseBatch(batch);
    if ('problem' in parsed) {
      failures.push(`Invalid Wiki review batch: ${label} ${parsed.problem}`);
      continue;
    }
    for (const [path, record] of parsed.records) {
      const earlier = recordedIn.get(path) ?? new Set<string>();
      // A review only ever replaces reviews it saw, and every batch it saw sorts
      // before it, so a name that is not an earlier record of this source is invalid.
      // A missing one is usually a revert or cherry-pick that dropped a batch file.
      const missing = record.replaces.filter((name) => !names.has(name));
      const unknown = record.replaces.filter((name) => names.has(name) && !earlier.has(name));
      if (missing.length) {
        failures.push(
          `Invalid Wiki review batch: ${label} replaces ${missing.join(', ')}, which is missing from ${WIKI_REVIEW_DIRECTORY}; a revert or cherry-pick must keep every batch file, so restore it from Git history`
        );
      }
      if (unknown.length) {
        failures.push(
          `Invalid Wiki review batch: ${label} replaces ${unknown.join(', ')}, which is not an earlier review of ${path}`
        );
      }
      if (missing.length || unknown.length) {
        continue;
      }
      const heads = open.get(path) ?? new Map<string, Digest>();
      for (const name of record.replaces) {
        heads.delete(name);
      }
      heads.set(entry.name, record.reviewed);
      open.set(path, heads);
      earlier.add(entry.name);
      recordedIn.set(path, earlier);
    }
  }
  const accepted: Record<string, string> = {};
  const concurrent = new Set<string>();
  const heads = new Map<string, readonly string[]>();
  for (const [path, reviews] of [...open].sort(([a], [b]) => byName(a, b))) {
    heads.set(path, [...reviews.keys()].sort(byName));
    // Reviews that nothing replaced never saw each other: they ran side by side on
    // different branches, so none of them covers the merge, even if the merged bytes
    // match one side. Agreeing digests are the one exception, because then every
    // side reviewed the same bytes.
    const digests = new Set(reviews.values());
    const [digest] = digests;
    if (digests.size > 1) {
      concurrent.add(path);
    } else if (typeof digest === 'string') {
      accepted[path] = digest;
    }
  }
  return { exists, accepted, heads, concurrent, newestStamp, failures };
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
        .map(([path, reviewed]) => [path, { reviewed, replaces: ledger.heads.get(path) ?? [] }])
    ),
    topics: [...topics].sort(byName),
    media: [...media].sort(byName),
    owners: Object.fromEntries(owners),
  };
  const text = `${JSON.stringify(batch, null, 2)}\n`;
  // Order by time, bumped past the newest batch on this branch if the clock lags, so
  // every review this batch replaces sorts before it.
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
