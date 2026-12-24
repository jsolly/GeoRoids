import { loadHeroMeshes } from '/home/user/wt-p16-hangar/src/rendering/hangar/hero/heroMeshes';
export { HERO_FLOATS as FLOATS } from '/home/user/wt-p16-hangar/src/rendering/hangar/hero/solid';
export async function ready() { await loadHeroMeshes(); }
