/**
 * Lets Node load the game's packed hero parts, which Vite imports as a URL (`*.bin?url`): here
 * the URL holds the file's bytes. Preloaded, because modules load before the first one runs.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.bin?url')) {
      return nextLoad(url, context);
    }
    const packed = readFileSync(fileURLToPath(url.slice(0, url.indexOf('?')))).toString('base64');
    return {
      format: 'module',
      shortCircuit: true,
      source: `export default ${JSON.stringify(`data:application/octet-stream;base64,${packed}`)};`,
    };
  },
});
