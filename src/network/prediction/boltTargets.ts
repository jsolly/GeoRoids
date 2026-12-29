import {
  hiveBoltBodies,
  hullBoltBody,
  lootStopsBolts,
  satelliteBoltBody,
  spiderBoltBody,
} from '../../../shared/boltBodies';
import type { BoltBody } from '../../../shared/boltFlight';
import { inLootArmRange } from '../../../shared/lootBlast';
import type { Position } from '../../../shared-types';

type Row<Convert extends (...args: never[]) => unknown> = Parameters<Convert>[0];

/** A pilot's hull as this page draws it. */
interface DrawnHull {
  readonly id: string;
  readonly position: Position;
  readonly kitId: unknown;
  /** Dead, just respawned or behind an open map: bolts pass through it. */
  readonly immune: boolean;
}

/** Everything but the rocks that a bolt may strike, where this page draws it now. */
export interface DrawnTargets {
  /** The pilot whose page this is. */
  readonly localId: string | null;
  readonly hulls: readonly DrawnHull[];
  readonly spiders: readonly Row<typeof spiderBoltBody>[];
  readonly hives: readonly Row<typeof hiveBoltBodies>[];
  readonly loot: readonly (BoltBody & Row<typeof lootStopsBolts>)[];
  readonly satellites: readonly Row<typeof satelliteBoltBody>[];
}

/** What the bolts a page draws may strike beside the rocks, as `LaserCombat` has it. */
export class BoltTargets {
  constructor(private readonly drawn: () => DrawnTargets) {}

  /** What a bolt of pilot `ownerId`, undefined for the local one, may meet `reach` px on. */
  near(from: Position, reach: number, ownerId: string | undefined): BoltBody[] {
    const { localId, hulls, spiders, hives, loot, satellites } = this.drawn();
    const near: BoltBody[] = [];
    const add = (body: BoltBody | undefined): void => {
      if (
        body &&
        Math.hypot(body.position.x - from.x, body.position.y - from.y) <= reach + body.radius
      ) {
        near.push(body);
      }
    };
    for (const spider of spiders) {
      add(spiderBoltBody(spider));
    }
    for (const hive of hives) {
      hiveBoltBodies(hive).forEach(add);
    }
    const shooter = hulls.find(({ id }) => id === (ownerId ?? localId));
    for (const drop of loot) {
      // A drop goes off only for a pilot near enough to arm it.
      if (lootStopsBolts(drop) && shooter && inLootArmRange(shooter.position, drop.position)) {
        add(drop);
      }
    }
    for (const satellite of satellites) {
      add(satelliteBoltBody(satellite));
    }
    for (const hull of hulls) {
      add(hull.immune ? undefined : hullBoltBody(hull.id, hull.position, hull.kitId));
    }
    return near;
  }
}
