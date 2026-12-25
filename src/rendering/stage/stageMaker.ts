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

export class StageMaker {
  private worker: Worker | null = null;
  private latest = 0;
  private urls: Readonly<Record<ShipKitId, string>> | null = null;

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
  }

  dispose(): void {
    this.stop();
    this.release();
  }

  private start(): Worker {
    const worker = new Worker(new URL('./stageKit.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<StageDelivery>) => {
      if (data.number === this.latest) {
        this.take(data);
      }
    };
    worker.onerror = (event) => this.customer.failed(event.message);
    return worker;
  }

  private take(delivery: StageDelivery): void {
    if ('made' in delivery) {
      this.customer.made(delivery.made);
    } else if ('cards' in delivery) {
      const { scout, hauler } = delivery.cards;
      const urls = { scout: URL.createObjectURL(scout), hauler: URL.createObjectURL(hauler) };
      this.customer.cards(urls);
      this.release();
      this.urls = urls;
    } else {
      this.customer.failed(delivery.failure);
    }
  }

  private release(): void {
    for (const url of Object.values(this.urls ?? {})) {
      URL.revokeObjectURL(url);
    }
    this.urls = null;
  }
}
