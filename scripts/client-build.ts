import { resolve } from 'node:path';
import process from 'node:process';
import type { Plugin } from 'vite';
import { clientReleaseSha } from './client-release-sha';

/** Attribute gameplay by source modules, independent of output filenames. */
function clientAssets(): Plugin {
  return {
    name: 'client-assets',
    // After Vite's own pass, which deletes the JavaScript placeholder of a chunk that held only
    // styles: listing one would publish a module that is never written.
    generateBundle: {
      order: 'post',
      handler(
        this: ThisParameterType<
          Exclude<Plugin['generateBundle'], undefined | { handler: unknown }>
        >,
        _options,
        bundle
      ) {
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
        const roots = chunks.filter((chunk) =>
          Object.keys(chunk.modules).some((id) => /\/src\/runtime\/gameRuntime\.ts$/u.test(id))
        );
        // Astro also builds server-side page renderers. Only the client graph has this module.
        if (!roots.length) {
          return;
        }
        const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const reachable = new Set<string>();
        const visit = (name: string): void => {
          if (reachable.has(name)) {
            return;
          }
          const chunk = byName.get(name);
          if (chunk == null) {
            throw new Error(`Missing attributed chunk: ${name}`);
          }
          reachable.add(name);
          for (const dependency of [...chunk.imports, ...chunk.dynamicImports]) {
            if (byName.has(dependency)) {
              visit(dependency);
            }
          }
        };
        for (const root of roots) {
          visit(root.fileName);
        }
        for (const name of reachable) {
          if (
            Object.keys(byName.get(name)?.modules ?? {}).some((id) =>
              id.includes('/node_modules/echarts/')
            )
          ) {
            throw new Error('Gameplay must not load ECharts');
          }
        }
        const modules = Object.fromEntries(
          chunks.map((chunk) => [
            chunk.fileName,
            [...chunk.imports, ...chunk.dynamicImports].filter((name) => byName.has(name)),
          ])
        );
        this.emitFile({
          type: 'asset',
          fileName: 'client-assets.json',
          source: JSON.stringify({
            gameplay: [...reachable].sort((a, b) => a.localeCompare(b)),
            modules,
          }),
        });
      },
    },
  };
}

/** Generated documentation facts import gameplay rules at build time. Recreate
 * that module graph when their inputs change rather than reusing cached values. */
function refreshWikiFacts(): Plugin {
  return {
    name: 'refresh-wiki-facts',
    configureServer(server) {
      const refresh = (_event: string, file: string): void => {
        if (
          /\/(src|shared)\/.*\.(ts|json)$/u.test(file) ||
          /\/scripts\/wiki-[^/]+\.ts$/u.test(file)
        ) {
          // Let Astro rebuild its container, routes and content-module graph.
          // Restarting just Vite discards Astro's outer HTTP middleware.
          server.watcher.emit('change', resolve(server.config.root, 'config/app/astro.ts'));
        }
      };
      server.watcher.on('all', refresh);
      server.httpServer?.once('close', () => server.watcher.off('all', refresh));
    },
  };
}

/** Publish the same full identity embedded in the built client. */
function publishClientRelease(releaseSha: string): Plugin {
  const source = JSON.stringify({ releaseSha });
  return {
    name: 'client-release-manifest',
    generateBundle(
      this: ThisParameterType<Exclude<Plugin['generateBundle'], undefined | { handler: unknown }>>
    ) {
      this.emitFile({ type: 'asset', fileName: 'release.json', source });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (new URL(request.url ?? '/', 'http://vite.local').pathname !== '/release.json') {
          next();
          return;
        }
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(request.method === 'HEAD' ? '' : source);
      });
    },
  };
}

export function clientViteConfig() {
  const define: Record<string, string> = {};
  const testVitePort = Number(process.env['GEOROIDS_TEST_VITE_PORT'] ?? 5173);
  const testServerPort = process.env['GEOROIDS_TEST_SERVER_PORT'] ?? '3001';

  // Hosted builds may omit .git; release polling still needs the deployed identity.
  const commitHash = clientReleaseSha();
  define['import.meta.env.VITE_COMMIT_SHA'] = JSON.stringify(commitHash.toLowerCase());

  // Direct Astro reads endpoint env files; npm run dev clears the endpoint for its proxy.
  // Production receives VITE_WEBSOCKET_URL from Vercel.
  // Do not define it here — vite `define` overrides env and breaks production builds.

  return {
    envPrefix: ['PUBLIC_', 'VITE_WEBSOCKET_URL'],
    plugins: [refreshWikiFacts(), publishClientRelease(commitHash.toLowerCase()), clientAssets()],
    preview: { strictPort: true },
    server: {
      port: testVitePort,
      strictPort: true, // Fail if port is not available
      proxy: {
        '/health': {
          target: `http://localhost:${testServerPort}`,
          changeOrigin: true,
        },
        '/debug-reports': {
          target: `http://localhost:${testServerPort}`,
          changeOrigin: true,
        },
        '/ws': {
          target: `ws://localhost:${testServerPort}`,
          ws: true,
          changeOrigin: true,
          secure: false,
        },
        '/logs': {
          target: `ws://localhost:${testServerPort}`,
          ws: true,
          changeOrigin: true,
          secure: false,
        },
      },
    },
    define,
  };
}
