/**
 * Fetches the hero parts. Apart from `heroMeshes.ts`, which every hull is built with, because only
 * a bundler knows the packed file's address: rules and tests that reach a hull load in plain Node.
 */

import meshesUrl from './hero-meshes.bin?url';
import { unpackHeroMeshes } from './heroMeshes';

let loading: Promise<void> | null = null;

/** Fetch and unpack the hero parts; later calls share the first one's work. */
export function loadHeroMeshes(): Promise<void> {
  loading ??= (async () => {
    const response = await fetch(meshesUrl);
    if (!response.ok || !response.body) {
      throw new Error(`Hero meshes failed to load (HTTP ${response.status})`);
    }
    const plain = response.body.pipeThrough(new DecompressionStream('gzip'));
    unpackHeroMeshes(await new Response(plain).arrayBuffer());
  })().catch((error: unknown) => {
    // A dropped connection may heal: let the next screen that needs them ask again.
    loading = null;
    throw error;
  });
  return loading;
}
