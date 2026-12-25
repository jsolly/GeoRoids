// node build.mjs CHECKOUT NAME : bundle the checkout's world renderer and scene builder for bench.html
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const [, , ROOT, NAME] = process.argv;
const here = dirname(fileURLToPath(import.meta.url));
const req = createRequire(join(ROOT, 'package.json'));
const { build } = await import(join(ROOT, 'node_modules/vite/dist/node/index.js'));
const j = (p) => JSON.stringify(join(ROOT, p));
const BAKED = existsSync(join(ROOT, 'src/rendering/scene/shipHulls.ts'));
const ENTRY = `
${BAKED ? `import * as hulls from ${j('src/rendering/scene/shipHulls.ts')};` : 'const hulls = null;'}
import { GlSceneRenderer } from ${j('src/rendering/gl/glSceneRenderer.ts')};
import { CanvasSceneRenderer } from ${j('src/rendering/scene/canvasSceneRenderer.ts')};
import * as sf from ${j('src/rendering/scene/sceneFrame.ts')};
import { SceneBuilder } from ${j('src/rendering/scene/sceneBuilder.ts')};
import { Player } from ${j('src/entities/player/Player.ts')};
import { Roid } from ${j('src/entities/roid/Roid.ts')};
import { meshAtlas } from ${j('src/rendering/scene/meshes.ts')};
import * as we from ${j('src/network/worldExploration.ts')};
import { ExplorationMap } from ${j('shared/exploration.ts')};
import { setWorldMapAssets } from ${j('src/network/worldExploration.ts')};
import * as rail from ${j('shared/contourLock.ts')};
import { TERRAIN } from ${j('shared/terrainConfig.ts')};
import { SHIP } from ${j('shared/constants/gameplay.ts')};
import { RockShards } from ${j('src/rendering/scene/rockShards.ts')};
import { ParticleRing } from ${j('src/rendering/scene/particles.ts')};
globalThis.builds ??= {};
globalThis.builds[${JSON.stringify(NAME)}] = { hulls, we, ExplorationMap, rail, TERRAIN, SHIP, RockShards, ParticleRing, GlSceneRenderer, CanvasSceneRenderer, SceneFrame: sf.SceneFrame, SceneBuilder, Player, Roid, meshAtlas, setWorldMapAssets, pushBurstLight: sf.pushBurstLight };
`;
const r = await build({ configFile: false, logLevel: 'warn', root: ROOT,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'w', enforce: 'pre', transform(code, id) {
    if (!id.endsWith('scene/shipHulls.ts')) return null;
    const from = "new Worker(new URL('./shipBake.worker.ts', import.meta.url), { type: 'module' })";
    if (!code.includes(from)) throw new Error('no worker');
    return "import { loadHeroMeshes as BL } from '../hangar/hero/loadHeroMeshes';\nimport { bakeShip as BB } from './shipBake';\n" + code.replace(from, "{ postMessage(fit) { BL().then(() => this.onmessage({ data: { fit, bake: BB(fit) } })); } } as any") + '\nexport const bakedStock = stock;';
  } }, { name: 'e', resolveId: (id) => (id === 'virtual:b' ? '\0b' : null), load: (id) => (id === '\0b' ? ENTRY : null) }],
  build: { assetsInlineLimit: Number.POSITIVE_INFINITY, write: false, minify: false, emptyOutDir: false, target: 'esnext', rolldownOptions: { input: 'virtual:b', output: { format: 'es', codeSplitting: false } } } });
const out = (Array.isArray(r) ? r : [r]).flatMap((o) => o.output).filter((c) => c.type === 'chunk');
if (out.length !== 1) throw new Error('chunks ' + out.length);
{ const t = out[0].code.replace(/^\/\/(#(end)?region| \.\.).*$/gm, ''); for (let i = 0; i * 1.2e6 < t.length; i++) writeFileSync(join(here, `bundle-${NAME}.${i}.txt.js`), t.slice(i * 1.2e6, (i + 1) * 1.2e6)); }
console.log(NAME, out[0].code.length);
