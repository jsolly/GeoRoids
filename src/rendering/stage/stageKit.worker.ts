// Makes the title's ships as they are fitted and paints their cards off the page's thread: together
// they take seconds of work. `stageMaker.ts` asks.
import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import { loadHeroParts } from '../hangar/hero/loadHeroMeshes';
import { shipPortrait } from './shipPortraits';
import { makeShips, type ShipsMade } from './stageKit';
import { stagePartNames } from './stageModels';

export interface StageOrder {
  readonly number: number;
  readonly loadout: ShipLoadout;
}

export type StageDelivery = { readonly number: number } & (
  | { readonly made: ShipsMade }
  | { readonly cards: Readonly<Record<ShipKitId, Blob>> }
  | { readonly failure: string }
);

/** The latest order: an older one still under way is dropped. */
let latest = 0;

/** Every buffer `value` holds, however deep. */
function buffersIn(value: unknown, found = new Set<ArrayBufferLike>()): Set<ArrayBufferLike> {
  if (ArrayBuffer.isView(value)) {
    found.add(value.buffer);
  } else if (value instanceof Map) {
    for (const [key, held] of value) {
      buffersIn(key, found);
      buffersIn(held, found);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const held of Object.values(value)) {
      buffersIn(held, found);
    }
  }
  return found;
}

async function make({ number, loadout }: StageOrder): Promise<void> {
  const deliver = (delivery: StageDelivery) => self.postMessage(delivery);
  await loadHeroParts(stagePartNames(loadout));
  if (number !== latest) {
    return;
  }
  const made = makeShips(loadout);
  // Moved, not copied: the page would be held while it took a copy. The ones made here stay.
  const moved = structuredClone(made);
  self.postMessage({ number, made: moved } satisfies StageDelivery, {
    transfer: [...buffersIn(moved)],
  });
  // Both in one delivery, so neither card is left a drawing beside the other.
  const scout = await shipPortrait(made.scout.model);
  const hauler = await shipPortrait(made.hauler.model);
  deliver({ number, cards: { scout, hauler } });
}

self.onmessage = ({ data }: MessageEvent<StageOrder>) => {
  latest = data.number;
  // A rejection in a worker reaches no one, so the page is told.
  make(data).catch((error: unknown) =>
    self.postMessage({ number: data.number, failure: String(error) } satisfies StageDelivery)
  );
};
