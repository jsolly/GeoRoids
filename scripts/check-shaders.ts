import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { launchDrawingBrowser, openDrawingPage } from './drawing-page.ts';

// Compiles and links every WebGL2 program the world renderer builds, in headless Chromium, and
// fails with the shader log on any error (`npm run check:shaders`). It does not copy the program
// list: it bundles the renderer and calls `GlSceneRenderer.create`, the same entry the game calls,
// with WebGL2's compile and link calls wrapped so every program's outcome is recorded, and then
// builds the title stage's renderer (`GlStageRenderer`) and the hangar's (`GlHangarRenderer`)
// the same way. A program
// the renderer adds is checked without touching this file. A new place that builds programs
// outside the renderer fails the source scan below until it is added to ENTRY.
// `drawing-page.ts` forces SwiftShader, so the verdict is the same with or without a GPU; ANGLE's
// GLSL ES translator, which reports these errors, is the same on every backend.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The modules allowed to create programs or hold GLSL, each reached through ENTRY. */
const PROGRAM_SOURCES = [
  'src/rendering/gl/glCommon.ts',
  'src/rendering/gl/glShaders.ts',
  'src/rendering/gl/heroHulls.ts',
  'src/rendering/gl/heroShaders.ts',
  'src/rendering/stage/glStageRenderer.ts',
  'src/rendering/hangar/glHangarRenderer.ts',
  'src/rendering/hangar/hero/glProgram.ts',
  'src/rendering/hangar/hero/heroPass.ts',
];
// Runs in the page. Capacities only size buffers, so one row of each keeps the check small.
const ENTRY = `
import { GlSceneRenderer } from ${JSON.stringify(join(ROOT, 'src/rendering/gl/glSceneRenderer.ts'))};
import * as shaders from ${JSON.stringify(join(ROOT, 'src/rendering/gl/glShaders.ts'))};
import * as heroes from ${JSON.stringify(join(ROOT, 'src/rendering/gl/heroShaders.ts'))};
import { GlStageRenderer } from ${JSON.stringify(join(ROOT, 'src/rendering/stage/glStageRenderer.ts'))};
import { stageFloorLines, stageGrids } from ${JSON.stringify(join(ROOT, 'src/rendering/stage/stageFloor.ts'))};
import { stageModels, stageShips } from ${JSON.stringify(join(ROOT, 'src/rendering/stage/stageModels.ts'))};
import { stageStars } from ${JSON.stringify(join(ROOT, 'src/rendering/stage/stageScene.ts'))};
import { GlHangarRenderer } from ${JSON.stringify(join(ROOT, 'src/rendering/hangar/glHangarRenderer.ts'))};
import { STOCK_LOADOUT } from ${JSON.stringify(join(ROOT, 'shared/loadout.ts'))};
import { loadHeroMeshes } from ${JSON.stringify(join(ROOT, 'src/rendering/hangar/hero/loadHeroMeshes.ts'))};
import { HANGAR_LOOK } from ${JSON.stringify(join(ROOT, 'src/rendering/hangar/hangarFloor.ts'))};

globalThis.georoidsShaderCheck = async () => {
  await loadHeroMeshes();
  const names = new Map();
  for (const [name, value] of Object.entries({ ...shaders, ...heroes })) {
    if (typeof value === 'string' && value.startsWith('#version')) names.set(value, name);
  }
  const proto = WebGL2RenderingContext.prototype;
  const compiled = new Map();
  const programs = [];
  const compile = proto.compileShader;
  proto.compileShader = function (shader) {
    compile.call(this, shader);
    const source = this.getShaderSource(shader) ?? '';
    compiled.set(shader, {
      name: names.get(source) ?? 'an unnamed shader',
      stage: this.getShaderParameter(shader, this.SHADER_TYPE) === this.VERTEX_SHADER ? 'vertex' : 'fragment',
      ok: this.getShaderParameter(shader, this.COMPILE_STATUS) === true,
      log: this.getShaderInfoLog(shader) ?? '',
      source,
    });
  };
  const link = proto.linkProgram;
  proto.linkProgram = function (program) {
    const shaders = (this.getAttachedShaders(program) ?? []).map((shader) => compiled.get(shader));
    link.call(this, program);
    programs.push({
      shaders,
      ok: this.getProgramParameter(program, this.LINK_STATUS) === true,
      log: this.getProgramInfoLog(program) ?? '',
    });
  };
  const canvas = document.createElement('canvas');
  let error = null;
  try {
    const world = GlSceneRenderer.create(canvas, {
      meshes: 1,
      rocks: 1,
      floorLines: 1,
      lines: 1,
      ribbonSegments: 1,
      surges: 1,
      heaves: 1,
      particles: 1,
    });
    // Asks each program for all its uniforms: one it does not have throws.
    for (const _ of world.programsReady()) {
      await new Promise(requestAnimationFrame);
    }
    world.destroy();
    // The title's menu stage builds its own programs on its own canvas.
    const stageGl = document.createElement('canvas').getContext('webgl2');
    new GlStageRenderer(
      stageGl,
      stageModels(stageShips(STOCK_LOADOUT)),
      stageFloorLines(),
      stageGrids(),
      stageStars()
    ).dispose();
    // So does the hangar's. Nothing asks whether its programs linked until one is used, and
    // disposing of them uses every one: a broken program throws here.
    new GlHangarRenderer(document.createElement('canvas').getContext('webgl2'), HANGAR_LOOK).dispose();
  } catch (failure) {
    error = String(failure?.message ?? failure);
  } finally {
    proto.compileShader = compile;
    proto.linkProgram = link;
  }
  const gl = canvas.getContext('webgl2');
  const debug = gl?.getExtension('WEBGL_debug_renderer_info');
  const renderer = gl
    ? gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
    : 'no WebGL2 context';
  return { programs, error, renderer };
};
`;

interface ShaderRecord {
  name: string;
  stage: 'vertex' | 'fragment';
  ok: boolean;
  log: string;
  source: string;
}
interface ProgramRecord {
  shaders: (ShaderRecord | undefined)[];
  ok: boolean;
  log: string;
}
interface CheckResult {
  programs: ProgramRecord[];
  error: string | null;
  renderer: string;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return /\.(?:ts|js|svelte)$/u.test(entry.name) ? [path.split(sep).join('/')] : [];
  });
}

/** Files under src/ that create programs or hold GLSL but are not reached through ENTRY. */
function unreachedProgramSources(): string[] {
  return sourceFiles('src').filter(
    (file) =>
      !PROGRAM_SOURCES.includes(file) &&
      /\.createProgram\(|#version 300 es/u.test(readFileSync(join(ROOT, file), 'utf8'))
  );
}

/** The info log, followed by each source line it names (`0:<line>:`), numbered as GLSL counts them. */
function explain(shader: ShaderRecord): string {
  const lines = shader.source.split('\n');
  const named = [...shader.log.matchAll(/\b0:(\d+):/gu)].map((match) => Number(match[1]));
  const quoted = [...new Set(named)]
    .filter((line) => line >= 1 && line <= lines.length)
    .map((line) => `      ${String(line).padStart(4)} | ${lines[line - 1]}`);
  return [
    `  ${shader.name} (${shader.stage}) failed to compile:`,
    ...shader.log
      .trim()
      .split('\n')
      .map((line) => `    ${line}`),
    ...quoted,
  ].join('\n');
}

const started = performance.now();
const unreached = unreachedProgramSources();
if (unreached.length > 0) {
  process.stderr.write(
    `✗ check:shaders: ${unreached.join(', ')} build WebGL2 programs or hold GLSL outside the renderer this check drives. Reach them from ENTRY in scripts/check-shaders.ts and add them to PROGRAM_SOURCES.\n`
  );
  process.exit(1);
}
const browser = await launchDrawingBrowser();
let result: CheckResult;
try {
  const page = await openDrawingPage(browser, ENTRY, 'georoidsShaderCheck');
  result = (await page.evaluate('globalThis.georoidsShaderCheck()')) as CheckResult;
} finally {
  await browser.close();
}

const failures: string[] = [];
for (const program of result.programs) {
  const label = program.shaders.map((shader) => shader?.name ?? 'an unrecorded shader').join(' + ');
  const broken = program.shaders.filter((shader) => shader !== undefined && !shader.ok);
  if (broken.length > 0) {
    failures.push(
      `✗ ${label}\n${broken.map((shader) => explain(shader as ShaderRecord)).join('\n')}`
    );
  } else if (!program.ok) {
    failures.push(
      `✗ ${label} failed to link:\n    ${program.log.trim().split('\n').join('\n    ')}`
    );
  }
}
if (failures.length === 0 && result.error !== null) {
  failures.push(`✗ GlSceneRenderer.create threw after its programs linked: ${result.error}`);
}
if (failures.length === 0 && result.programs.length === 0) {
  failures.push(`✗ no WebGL2 program was built (${result.error ?? result.renderer})`);
}
const seconds = ((performance.now() - started) / 1000).toFixed(1);
if (failures.length > 0) {
  process.stderr.write(
    `${failures.join('\n')}\n✗ check:shaders failed on ${result.renderer} (${seconds} s)\n`
  );
  process.exit(1);
}
process.stdout.write(
  `✓ check:shaders: ${result.programs.length} WebGL2 programs compiled and linked on ${result.renderer} (${seconds} s)\n`
);
for (const program of result.programs) {
  process.stdout.write(`  ${program.shaders.map((shader) => shader?.name).join(' + ')}\n`);
}
