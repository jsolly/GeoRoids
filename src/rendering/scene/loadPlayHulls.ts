/** Fetches the hulls play wears. Apart from `playHulls.ts` because only a bundler knows the file's address. */

import file from './play-hulls.bin?url';
import { unpackPlayHulls } from './playHulls';

let loading: Promise<void> | null = null;

async function fetchHulls(): Promise<void> {
  const response = await fetch(file);
  if (!response.ok || !response.body) {
    throw new Error(`The hulls of play failed to load (HTTP ${response.status})`);
  }
  const plain = response.body.pipeThrough(new DecompressionStream('gzip'));
  unpackPlayHulls(await new Response(plain).arrayBuffer());
}

export function loadPlayHulls(): Promise<void> {
  loading ??= fetchHulls().catch((error: unknown) => {
    // A dropped connection may heal: the next hull to bake asks again.
    loading = null;
    throw error;
  });
  return loading;
}
