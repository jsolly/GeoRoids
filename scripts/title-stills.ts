import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { launchDrawingBrowser, openDrawingPage } from './drawing-page.ts';

// Pictures of the title's hero shot, drawn by the stage's own WebGL2 renderer
// (`npm run title:stills`). The page shows one while the ships load, then fades it out over the
// live stage's first frame. Take them again after a change to the title's ships, pads or view.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TARGET = join(ROOT, 'src/rendering/stage/stills');
const from = (path: string) => JSON.stringify(join(ROOT, path));
const ENTRY = `
import { STOCK_LOADOUT } from ${from('shared/loadout.ts')};
import { loadHeroMeshes } from ${from('src/rendering/hangar/hero/loadHeroMeshes.ts')};
import { GlStageRenderer } from ${from('src/rendering/stage/glStageRenderer.ts')};
import { stageFloorLines, stageGrids } from ${from('src/rendering/stage/stageFloor.ts')};
import { stageModels, stageShips } from ${from('src/rendering/stage/stageModels.ts')};
import { stageStars, TitleStageScene } from ${from('src/rendering/stage/stageScene.ts')};

globalThis.georoidsTitleStill = async (kit, { scale, ...viewport }) => {
  await loadHeroMeshes();
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width * scale;
  canvas.height = viewport.height * scale;
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
  });
  const models = stageModels(stageShips(STOCK_LOADOUT));
  const stage = new GlStageRenderer(gl, models, stageFloorLines(), stageGrids(), stageStars());
  stage.draw(new TitleStageScene(kit, models.ships, false).frame(0, viewport), scale);
  const picture = canvas.toDataURL('image/webp', 0.72);
  stage.dispose();
  return picture;
};
`;

/** The windows the pictures are framed for. `index.css` lays them out by the same figures. */
const VIEWPORTS = {
  wide: {
    width: 1600,
    height: 900,
    hero: { x: 460, y: 190, width: 930, height: 560 },
    compact: false,
    scale: 1,
  },
  compact: {
    width: 620,
    height: 900,
    hero: { x: 115, y: 140, width: 390, height: 340 },
    compact: true,
    scale: 1.5,
  },
} as const;

const browser = await launchDrawingBrowser();
try {
  const page = await openDrawingPage(browser, ENTRY, 'georoidsTitleStill');
  mkdirSync(TARGET, { recursive: true });
  for (const kit of ['scout', 'hauler']) {
    for (const [shape, viewport] of Object.entries(VIEWPORTS)) {
      const url = String(
        await page.evaluate(
          `globalThis.georoidsTitleStill(${JSON.stringify(kit)}, ${JSON.stringify(viewport)})`
        )
      );
      const picture = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      writeFileSync(join(TARGET, `${kit}-${shape}.webp`), picture);
      process.stdout.write(`${kit}-${shape}.webp ${Math.round(picture.length / 1024)} KiB\n`);
    }
  }
} finally {
  await browser.close();
}
