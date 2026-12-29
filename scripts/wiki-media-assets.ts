/** Lets the media generator import what Vite serves as a URL (`file.bin?url`): the file itself, as a data URL. */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.endsWith('?url')) {
      return next(specifier, context);
    }
    return { url: new URL(specifier, context.parentURL).href, shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.endsWith('?url')) {
      return next(url, context);
    }
    const bytes = readFileSync(new URL(url)).toString('base64');
    return {
      format: 'module',
      source: `export default 'data:application/octet-stream;base64,${bytes}';`,
      shortCircuit: true,
    };
  },
});
