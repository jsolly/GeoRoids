export type MusicBedId = 'menu' | 'inGame' | 'danger' | 'route';

export const MUSIC_BED_IDS = ['menu', 'inGame', 'danger', 'route'] as const;

type MusicBedCatalog = {
  menu: readonly string[];
  inGame: readonly string[];
  danger: readonly string[];
  route?: readonly string[];
};

const PRODUCTION_BEDS: MusicBedCatalog = {
  menu: ['/music/menu-bed.ogg', '/music/menu-bed.mp3'],
  inGame: ['/music/in-game-bed.ogg', '/music/in-game-bed.mp3'],
  danger: ['/music/danger-bed.ogg', '/music/danger-bed.mp3'],
  route: ['/music/route-bed.ogg', '/music/route-bed.mp3'],
};

export function getMusicBedCatalog(): MusicBedCatalog {
  return PRODUCTION_BEDS;
}

export function musicBedsAreConfigured(): boolean {
  return PRODUCTION_BEDS.menu.length > 0 || PRODUCTION_BEDS.inGame.length > 0;
}
