/** The page's side of `stageKit.worker.ts`: orders the title's stage and ship cards from it. */

import type { ShipLoadout } from '../../../shared/loadout';
import type { ShipKitId } from '../../../shared-types';
import type { StageMade } from './stageKit';
import type { StageDelivery, StageOrder } from './stageKit.worker';

interface StageCustomer {
  made(made: StageMade): void;
  /** Both ship cards' pictures, each an image URL that holds until the next two come. */
  cards(urls: Readonly<Record<ShipKitId, string>>): void;
  failed(reason: string): void;
}

type CardUrls = Readonly<Record<ShipKitId, string>>;

function decoded(url: string): Promise<void> {
  const image = new Image();
  image.src = url;
  return image.decode();
}

function revoke(urls: CardUrls): void {
  for (const url of Object.values(urls)) {
    URL.revokeObjectURL(url);
  }
}

export class StageMaker {
  private worker: Worker | null = null;
  private latest = 0;
  private urls: CardUrls | null = null;

  constructor(private readonly customer: StageCustomer) {}

  /** Have both ships made as `loadout` fits them, and with `whole` the stage; an order still open is dropped. */
  order(loadout: ShipLoadout, whole: boolean): void {
    this.worker ??= this.start();
    this.latest++;
    this.worker.postMessage({ number: this.latest, loadout, whole } satisfies StageOrder);
  }

  /** Give the machine back to play: drops what is still being made. */
  stop(): void {
    this.worker?.terminate();
    this.worker = null;
    this.latest++;
  }

  dispose(): void {
    this.stop();
    this.release();
  }

  private start(): Worker {
    const worker = new Worker(new URL('./stageKit.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<StageDelivery>) => {
      if (data.number === this.latest) {
        this.take(data).catch((error: unknown) => this.customer.failed(String(error)));
      }
    };
    worker.onerror = (event) => this.customer.failed(event.message);
    return worker;
  }

  private async take(delivery: StageDelivery): Promise<void> {
    if ('made' in delivery) {
      this.customer.made(delivery.made);
    } else if ('cards' in delivery) {
      const { scout, hauler } = delivery.cards;
      const urls = { scout: URL.createObjectURL(scout), hauler: URL.createObjectURL(hauler) };
      // Read ahead of the cards: one still decoding would stand empty beside the other.
      await Promise.all([decoded(urls.scout), decoded(urls.hauler)]);
      if (delivery.number !== this.latest) {
        revoke(urls);
        return;
      }
      this.customer.cards(urls);
      this.release();
      this.urls = urls;
    } else {
      this.customer.failed(delivery.failure);
    }
  }

  private release(): void {
    if (this.urls) {
      revoke(this.urls);
    }
    this.urls = null;
  }
}
