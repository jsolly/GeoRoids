import type {
  AsteroidProbe,
  CooperativeRecord,
  LootData,
  Position,
  SatellitePickupData,
  TerrainSpider,
} from '../shared-types';
import { BELT_CRAWLER } from './beltCrawler';
import type { BoltBody } from './boltFlight';
import { LASER } from './constants/gameplay';
import { QUEEN_COMBAT, SAC_RADIUS } from './cooperativeRules';
import { isEquipmentId } from './equipment';
import { sacPosition } from './frontier';
import { hullRadiusForKit } from './shipKits';
import { probePosition, SURVEY_PROBE } from './surveyProbe';
import { spiderHitRadius } from './terrainSpider';

/** The circles bolts meet, made in one place for the server's shots and every browser's bolts. */

/** A roaming spider, or one that crawls a belt rock. */
export function spiderBoltBody(
  spider: Pick<TerrainSpider, 'id' | 'position' | 'crawler'>
): BoltBody {
  return {
    id: spider.id,
    position: spider.position,
    radius: spider.crawler ? BELT_CRAWLER.HIT_RADIUS : spiderHitRadius(spider.id),
  };
}

export function probeBoltBody(
  host: Parameters<typeof probePosition>[0],
  probe: AsteroidProbe
): BoltBody {
  return { id: probe.id, position: probePosition(host, probe), radius: SURVEY_PROBE.RADIUS };
}

/** Ore, silk and Tap canisters go off when shot; points and equipment let bolts by. */
export function lootStopsBolts(loot: Pick<LootData, 'kind'>): boolean {
  return loot.kind !== 'points' && !isEquipmentId(loot.kind);
}

/** A hive's queen, and each sac still whole. */
export function hiveBoltBodies(
  hive: Pick<Extract<CooperativeRecord, { kind: 'hive' }>, 'id' | 'position' | 'clearedAt' | 'sacs'>
): BoltBody[] {
  const queen = { id: hive.id, position: hive.position, radius: QUEEN_COMBAT.radius };
  return [
    ...(hive.clearedAt === null ? [queen] : []),
    ...hive.sacs.flatMap((health, index) =>
      health > 0
        ? [
            {
              id: `${hive.id}/sac/${index}`,
              position: sacPosition(hive.position, index, hive.sacs.length),
              radius: SAC_RADIUS,
            },
          ]
        : []
    ),
  ];
}

export function hullBoltBody(id: string, position: Position, kitId: unknown): BoltBody {
  return {
    id,
    position,
    radius: hullRadiusForKit(kitId) + LASER.HIT_RADIUS,
    ricochetOnly: true,
  };
}

/** A satellite flying around its pilot; a loose or stored one lets every bolt by. */
export function satelliteBoltBody(
  satellite: Pick<SatellitePickupData, 'id' | 'position' | 'radius' | 'state' | 'health'>
): BoltBody | undefined {
  const { id, position, radius, state, health } = satellite;
  return state === 'orbiting' && health > 0
    ? { id, position, radius, ricochetOnly: true }
    : undefined;
}
