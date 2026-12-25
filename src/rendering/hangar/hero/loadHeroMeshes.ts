/**
 * Fetches the hero parts. Apart from `heroMeshes.ts`, which every hull is built with, because only
 * a bundler knows a packed file's address: rules and tests that reach a hull load in plain Node.
 * Each part is a file of its own, so a screen waits for the parts it shows and no more: the title
 * for its ships as they are fitted, the hangar for the rest.
 */

import { unpackHeroPart } from './heroMeshes';
import bayCrew from './meshes/bay-crew.bin?url';
import bayTug from './meshes/bay-tug.bin?url';
import bayWelder from './meshes/bay-welder.bin?url';
import crewGrip from './meshes/crew-grip.bin?url';
import crewHead from './meshes/crew-head.bin?url';
import crewLever from './meshes/crew-lever.bin?url';
import crewReach from './meshes/crew-reach.bin?url';
import engineStandard from './meshes/engine-standard.bin?url';
import engineTorch from './meshes/engine-torch.bin?url';
import engineVane from './meshes/engine-vane.bin?url';
import haulerCabin from './meshes/hauler-cabin.bin?url';
import haulerCanopy from './meshes/hauler-canopy.bin?url';
import haulerCore from './meshes/hauler-core.bin?url';
import haulerFrameBastion from './meshes/hauler-frame-bastion.bin?url';
import haulerFrameGossamer from './meshes/hauler-frame-gossamer.bin?url';
import haulerFrameStandard from './meshes/hauler-frame-standard.bin?url';
import haulerGear from './meshes/hauler-gear.bin?url';
import laserLance from './meshes/laser-lance.bin?url';
import laserStandard from './meshes/laser-standard.bin?url';
import laserStitcher from './meshes/laser-stitcher.bin?url';
import nacelleStandard from './meshes/nacelle-standard.bin?url';
import nacelleTorch from './meshes/nacelle-torch.bin?url';
import nacelleVane from './meshes/nacelle-vane.bin?url';
import scanDeep from './meshes/scan-deep.bin?url';
import scanQuick from './meshes/scan-quick.bin?url';
import scanStandard from './meshes/scan-standard.bin?url';
import scoutCabin from './meshes/scout-cabin.bin?url';
import scoutCanopy from './meshes/scout-canopy.bin?url';
import scoutCore from './meshes/scout-core.bin?url';
import scoutFrameBastion from './meshes/scout-frame-bastion.bin?url';
import scoutFrameGossamer from './meshes/scout-frame-gossamer.bin?url';
import scoutFrameStandard from './meshes/scout-frame-standard.bin?url';
import scoutGear from './meshes/scout-gear.bin?url';
import toolBoostCoupling from './meshes/tool-boost_coupling.bin?url';
import toolResourceTap from './meshes/tool-resource_tap.bin?url';
import toolTowCable from './meshes/tool-tow_cable.bin?url';
import towHeavy from './meshes/tow-heavy.bin?url';
import towLongline from './meshes/tow-longline.bin?url';
import towStandard from './meshes/tow-standard.bin?url';

const FILES = {
  'scout-core': scoutCore,
  'scout-gear': scoutGear,
  'scout-cabin': scoutCabin,
  'scout-canopy': scoutCanopy,
  'scout-frame-standard': scoutFrameStandard,
  'scout-frame-bastion': scoutFrameBastion,
  'scout-frame-gossamer': scoutFrameGossamer,
  'engine-standard': engineStandard,
  'engine-torch': engineTorch,
  'engine-vane': engineVane,
  'nacelle-standard': nacelleStandard,
  'nacelle-torch': nacelleTorch,
  'nacelle-vane': nacelleVane,
  'laser-standard': laserStandard,
  'laser-lance': laserLance,
  'laser-stitcher': laserStitcher,
  'scan-standard': scanStandard,
  'scan-deep': scanDeep,
  'scan-quick': scanQuick,
  'tow-standard': towStandard,
  'tow-heavy': towHeavy,
  'tow-longline': towLongline,
  'hauler-core': haulerCore,
  'hauler-gear': haulerGear,
  'hauler-cabin': haulerCabin,
  'hauler-canopy': haulerCanopy,
  'hauler-frame-standard': haulerFrameStandard,
  'hauler-frame-bastion': haulerFrameBastion,
  'hauler-frame-gossamer': haulerFrameGossamer,
  'tool-boost_coupling': toolBoostCoupling,
  'tool-tow_cable': toolTowCable,
  'tool-resource_tap': toolResourceTap,
  'crew-head': crewHead,
  'crew-reach': crewReach,
  'crew-grip': crewGrip,
  'crew-lever': crewLever,
  'bay-crew': bayCrew,
  'bay-welder': bayWelder,
  'bay-tug': bayTug,
} as const;
type HeroPartName = keyof typeof FILES;

function isHeroPart(name: string): name is HeroPartName {
  return name in FILES;
}

const loading = new Map<HeroPartName, Promise<void>>();

async function fetchPart(name: HeroPartName): Promise<void> {
  const response = await fetch(FILES[name]);
  if (!response.ok || !response.body) {
    throw new Error(`Hero part ${name} failed to load (HTTP ${response.status})`);
  }
  const plain = response.body.pipeThrough(new DecompressionStream('gzip'));
  unpackHeroPart(name, await new Response(plain).arrayBuffer());
}

function loadPart(name: HeroPartName): Promise<void> {
  const asked =
    loading.get(name) ??
    fetchPart(name).catch((error: unknown) => {
      // A dropped connection may heal: let the next screen that needs it ask again.
      loading.delete(name);
      throw error;
    });
  loading.set(name, asked);
  return asked;
}

/** Fetch and unpack `names` (see `shipPartNames`); a part already here or on its way is not asked for twice. */
export async function loadHeroParts(names: readonly string[]): Promise<void> {
  await Promise.all(
    names.map((name) => {
      if (!isHeroPart(name)) {
        throw new Error(`There is no hero part named ${name}`);
      }
      return loadPart(name);
    })
  );
}

/** Every hero part at once, for a screen that shows any module, tool or bay. */
export function loadHeroMeshes(): Promise<void> {
  return loadHeroParts(Object.keys(FILES));
}

/** Every part still missing, one after another, so a moving picture never waits on more than one unpacking. */
export async function followHeroMeshes(): Promise<void> {
  for (const name of Object.keys(FILES)) {
    await loadHeroParts([name]);
  }
}
