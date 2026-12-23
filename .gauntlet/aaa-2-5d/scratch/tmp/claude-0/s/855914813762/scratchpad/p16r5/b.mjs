import { createRequire } from 'node:module';
const require = createRequire('/home/user/wt-p16-hangar/package.json');
const { pathToFileURL } = await import('node:url');
const { rolldown } = await import(pathToFileURL(require.resolve('rolldown')).href);
const b = await rolldown({ input: process.argv[2], platform: 'node', external: ['canvas'], logLevel: 'silent' });
await b.write({ file: process.argv[3], format: 'esm', codeSplitting: false });
