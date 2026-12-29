import { ASTEROID_BELT, beltSlots } from '../../shared/asteroidBelt';
import { ASTEROID_BOOST } from '../../shared/asteroidBoost';
import { ASTEROID_INTERACTIONS } from '../../shared/asteroidPhenomena';
import { rockMiningHealth } from '../../shared/asteroidScale';
import { BELT_CRAWLER } from '../../shared/beltCrawler';
import { WORLD_BOUNDARY } from '../../shared/boundary';
import { CHARGED_WEAPON } from '../../shared/chargedWeapon';
import {
  DAMAGE,
  DEPOSIT_FIELD,
  GAME,
  LASER,
  ROID,
  SATELLITE_PICKUP,
  SHIP,
} from '../../shared/constants/gameplay';
import { calculateHealthRegenDelayFrames } from '../../shared/constants/health';
import { CONTOUR_ASTEROID_SPEED } from '../../shared/contourAsteroid';
import { CONTOUR_BRIDGE } from '../../shared/contourBridge';
import { CONTOUR_LOCK } from '../../shared/contourLock';
import { COOPERATIVE, QUEEN_COMBAT } from '../../shared/cooperativeRules';
import { ECONOMY, settlementRecipe } from '../../shared/economy';
import { SATELLITE_PROFILES } from '../../shared/eoSatellites';
import { EQUIPMENT_DROPS } from '../../shared/equipment';
import { EXPLORATION_RANGE } from '../../shared/exploration';
import { FURNACE_BUILD } from '../../shared/furnaceField';
import {
  CIVIC_LOTS,
  FURNACE_ACTION_MARGIN,
  FURNACE_PIPE_SPEED,
  furnaceReward,
  TOWN_HEARTH,
  TOWN_SPAWN_RADIUS,
} from '../../shared/furnaces';
import { FURNACE_TRAVEL } from '../../shared/furnaceTravel';
import { MAX_CATCH_UP_TICKS } from '../../shared/gameClock';
import { GLOWTOY } from '../../shared/glowtoy';
import { type ShipLoadout, STOCK_LOADOUT, withModule } from '../../shared/loadout';
import { loadoutScanReach } from '../../shared/loadoutStats';
import { LOOT_BLAST } from '../../shared/lootBlast';
import { NAVIGATION_SALVAGE } from '../../shared/navigationSalvage';
import { MATERIAL_BODIES, PHYSICS } from '../../shared/physics/body';
import { FRAGMENT, fragmentCount } from '../../shared/physics/fragments';
import { IMPACT } from '../../shared/physics/impact';
import { SHIP_CONTACT } from '../../shared/physics/shipContact';
import { TOW_SPRING } from '../../shared/physics/towSpring';
import { PILOT_HOLDER_MEMORY_MS } from '../../shared/pilotResume';
import { CONNECTION_STALE_TIMEOUT_MS, PLAYER_MOTION } from '../../shared/playerMotion';
import { RIDE_WAVE } from '../../shared/rideWave';
import { ROLY_POLY } from '../../shared/rolyPoly';
import { GROWTH } from '../../shared/shipGrowth';
import { getShipKit, SHIP_ABILITY, SHIP_KIT_IDS } from '../../shared/shipKits';
import { SURGE, SURGE_LIFETIME_FRAMES } from '../../shared/surgeRock';
import { SURVEY_PROBE } from '../../shared/surveyProbe';
import { TERRAIN } from '../../shared/terrainConfig';
import { SPIDER } from '../../shared/terrainSpider';
import { STORE_OFFERS, TOWN_STORE_RADIUS } from '../../shared/townStore';
import { WORLD } from '../../shared/world';
import type { ShipKitId } from '../../shared-types';
import { RECONNECT_DELAYS_MS } from '../network/services/connectionReconnect';
import { VIEW_REACH } from '../rendering/playfieldCamera';

function seconds(frames: number): string {
  return `${frames / GAME.FPS} seconds`;
}

/** The most a screen's long side may be of its short side for the whole scan range to show. */
function wholeScanRatio(loadout: ShipLoadout): string {
  return (VIEW_REACH / loadoutScanReach({ kitId: 'scout', loadout })).toFixed(1);
}

/** A per-tick speed in world units per second, as the manual quotes speeds. */
function perSecond(perTick: number): string {
  return (perTick * GAME.FPS).toFixed(0);
}

function frameValue(frames: number): string {
  return `${frames} frames (${seconds(frames)})`;
}

/** A kit's figures with its stock parts; the Hangar's cards show what each other part changes. */
function shipStats(id: ShipKitId): string {
  const kit = getShipKit(id);
  const cooldown = SHIP_ABILITY.COOLDOWN_FRAMES[id];
  return `${kit.name} with stock parts: ${kit.maxHealth} maximum health, size ${kit.size}, thrust ${SHIP.THRUST}, maximum velocity ${SHIP.MAX_VELOCITY}, ${SHIP.TURN_SPEED} degree per second turn rate, ${kit.shotCooldown} millisecond shot interval, and E cooldown ${frameValue(cooldown)}. Parts fitted in the Hangar change these.`;
}

function satelliteProfiles(): string[] {
  return SATELLITE_PROFILES.map(
    (profile) => `${profile.displayName}: collectible ${profile.typeId} hull (${profile.assetKey}).`
  );
}

function furnaceLots(ring: 1 | 2 | 3) {
  return CIVIC_LOTS.filter((lot) => lot.ring === ring);
}

function furnaceCost(ring: 1 | 2 | 3): string {
  return (furnaceLots(ring)[0]?.cost ?? 0).toLocaleString('en-US');
}

export const gameReference: Record<string, { heading: string; paragraphs: string[] }[]> = {
  'field-manual': [
    {
      heading: 'Current values',
      paragraphs: [
        `Players respawn indefinitely. Points start banked at ${GAME.STARTING_SCORE}; collected points must be hauled to a furnace. Ship kits: ${SHIP_KIT_IDS.length} (${SHIP_KIT_IDS.map((id) => getShipKit(id).name).join(', ')}).`,
        `Earth-observation pickup hulls: ${SATELLITE_PROFILES.length}.`,
        `${TOWN_HEARTH.name} is the only pre-lit hearth. ${CIVIC_LOTS.length} furnace foundations start dark: ${furnaceLots(1).length} at score ${furnaceCost(1)}, ${furnaceLots(2).length} at score ${furnaceCost(2)}, and ${furnaceLots(3).length} at score ${furnaceCost(3)}.`,
        `Death discards carried points. Banked points persist. A disconnect shorter than ${PLAYER_MOTION.returnToShipMs / 1000} seconds returns you to the same ship; longer gaps preserve cargo and bank.`,
      ],
    },
  ],
  controls: [
    {
      heading: 'Movement values',
      paragraphs: [
        `With stock parts, both kits share thrust ${SHIP.THRUST}, maximum velocity ${SHIP.MAX_VELOCITY}, and turn rate ${SHIP.TURN_SPEED} degrees per second, regardless of cargo or saved hull mass; an engine or hull fitted in the Hangar can change thrust, maximum velocity and turn rate. Terrain still affects flight. The simulation runs at ${GAME.FPS} frames per second.`,
        `Shift, a desktop right-click, or the Contour Lock button catches the nearest visible contour within ${CONTOUR_LOCK.captureRadius} world units. The line it would catch glows softly before you press, and the nearest one out of reach glows fainter; it turns red toward a rock, or a crewmate riding the other way, that will end the ride; a press that catches nothing flickers that line red. A press up to ${(CONTOUR_LOCK.pressHoldFrames / GAME.FPS).toFixed(1)} seconds early holds until the ship reaches it. Desktop A/D keys and a tap of S, the scroll wheel, and mobile flicks can catch an adjacent line within ${CONTOUR_LOCK.hopRadius} world units or reverse along the current line. Locked travel follows its curves at ${CONTOUR_LOCK.speedMultiplier} times maximum contour cruise. A held brake slows the ride to ${CONTOUR_LOCK.crawl} times normal cruise. Tap the same control again to release. Where the nose points more than 53 degrees off the line, or a second line is nearly as near, the ride that stays clear longer is caught; turning the ship right round takes a ride ${CONTOUR_LOCK.turnBackFrames / GAME.FPS} seconds longer, and a ride that would hit something within ${seconds(CONTOUR_LOCK.shortestRideFrames)} is not caught at all. The wave goes out with the lock and every ${seconds(RIDE_WAVE.beatTicks)} after: it changes the speed of each loose rock the next ${(RIDE_WAVE.ticks / GAME.FPS).toFixed(1)} seconds of the ride would meet by up to ${perSecond(RIDE_WAVE.speed)} world units per second, shared by momentum with a wave that weighs ${RIDE_WAVE.mass[0]} at the lock and ${RIDE_WAVE.mass[RIDE_WAVE.mass.length - 1]} from the ${RIDE_WAVE.mass.length - 1}th second on. It leaves alone rocks held by a tool, on a lit furnace, or within a ship's own length of another ship, and does no damage. A rider shoulders aside a loose rock of at most ${Math.round(100 * SHIP_CONTACT.SHOULDER_MASS_SHARE)}% of its fitted hull's mass, for ${IMPACT.SHOULDER_HARM * 100}% of the damage; such a rock pays nothing if it breaks. Ordinary steering is ignored while locked; other damage, the wall, contact with a heavier asteroid or another ship even while protected, a shove above cruise speed, opening a menu or map, death, and furnace travel also release it, while lasers pass through invulnerable hulls without releasing it. There is no charge or cooldown.`,
      ],
    },
    {
      heading: 'Town store values',
      paragraphs: [
        `On or within ${FURNACE_ACTION_MARGIN} units of any lit furnace’s visible footprint, press F on desktop or click/tap the travel prompt to open Furnace travel (middle-click stays on your equipped tool, and right-click on Contour Lock). The prompt offers Enter, Travel, or Build only within that reach. Select another lit furnace on the destination map for a free rocket ride along the pipe network, lasting ${FURNACE_TRAVEL.MIN_DURATION_MS / 1000}–${FURNACE_TRAVEL.MAX_DURATION_MS / 1000} seconds. Boarding releases towed cargo and couplings; the ship is protected and cannot act during the ride. The menu holds the ship like the map and the phone tool picker. Town Square’s store, within ${TOWN_STORE_RADIUS} units of the square, sells each placeholder once: ${STORE_OFFERS.map((offer) => `${offer.name} at level ${offer.level} for ${offer.cost} banked points`).join(', ')}. They have no gameplay effect.`,
      ],
    },
  ],
  scout: [
    {
      heading: 'Furnace construction',
      paragraphs: [
        `Within ${FURNACE_ACTION_MARGIN} units of a dark furnace lot's footprint, E becomes Build instead of Mineral Scan or Survey Probe. Build spends the Scout's own score to light that ${FURNACE_BUILD.RADIUS}-unit furnace foundation. The inward lot on that pipeline must already be burning, and that pilot's score must cover the lot (${furnaceCost(1)}, ${furnaceCost(2)}, or ${furnaceCost(3)}). Building works during tool cooldown. Lit furnaces provide the normal safe area; construction does not clear nests or convert their guards. The lit furnace keeps the builder's name. Success spends that cost without resetting the current tool cooldown. Lit furnaces persist until the world resets. ${TOWN_HEARTH.name} stays lit.`,
      ],
    },
    {
      heading: 'Scout values',
      paragraphs: [shipStats('scout')],
    },
    {
      heading: 'Ability and exploration values',
      paragraphs: [
        'Supported low-end devices use a softer, lower-resolution wide Scan view with coarse distant terrain and mineral symbols; hazards, ships, shots and controls stay live. Detailed flight resolution returns as the camera settles back.',
        `With Mineral Scan equipped, E runs one radar pulse lasting ${seconds(SHIP_ABILITY.SCAN_FRAMES)} within ${SHIP_ABILITY.SCAN_RANGE} units with the stock scanner. The camera zooms out to fit the whole scan range while that thin cyan sweep expands to the view edge, then eases back; neither visual cue expands the scan range. The view never reaches more than ${VIEW_REACH.toLocaleString('en-US')} units from your ship, so the outer edge of the range runs off a screen whose long side is more than about ${wholeScanRatio(STOCK_LOADOUT)} times its short side with the stock scanner, or ${wholeScanRatio(withModule(STOCK_LOADOUT, 'scan-deep'))} times with a Deep Array; rocks there are still scanned. Spiders inside that range flee and cannot bite while the pulse is active. The stock scan cooldown is ${seconds(SHIP_ABILITY.COOLDOWN_FRAMES.scout)}, and another scanner changes both reach and cooldown; each identified rock keeps its classification and records the Scout player ID for a later furnace delivery. A probe shares the scan cooldown. Beacons are lost on a server restart.`,
        `Survey Probe: launch range ${SURVEY_PROBE.LAUNCH_RANGE} units; beacon scan radius ${SURVEY_PROBE.RANGE} units every ${SURVEY_PROBE.PULSE_MS / 1000} seconds; battery ${SURVEY_PROBE.LIFETIME_MS / 60000} minutes with a warning during the last ${SURVEY_PROBE.WARNING_MS / 1000} seconds. Health: ${SURVEY_PROBE.MAX_HEALTH}. Maximum ${SURVEY_PROBE.MAX_PER_OWNER} active probes per Scout; a successful extra attachment replaces the oldest. Launch cooldown, including misses: ${seconds(SURVEY_PROBE.COOLDOWN_FRAMES)}.`,
        `Passive shared exploration reaches ${EXPLORATION_RANGE.scout} world units for Scout and ${EXPLORATION_RANGE.hauler} for Hauler; revealed cells persist with the world, including server restarts. An active Mineral Scan charts its whole scan range, and live probes chart around their host.`,
      ],
    },
  ],
  hauler: [
    {
      heading: 'Hauler values',
      paragraphs: [shipStats('hauler')],
    },
    {
      heading: 'Tow and mining values',
      paragraphs: [
        `Hauler lasers deal ${SHIP_ABILITY.ASTEROID_DAMAGE_MULTIPLIER} times normal mining damage to metal asteroids and colossal deposits. The ability has no ship-targeting mode.`,
        `With the stock tow rig, Resource Tap and Boost Coupling attach within a ${SHIP_ABILITY.HARPOON_RANGE}-unit hull gap, and Tow Cable shoots forward from the nose for ${SHIP_ABILITY.HARPOON_RANGE} units and attaches on contact; a miss reels back. Another tow rig changes that reach and how hard the line pulls. Resource Tap ejects ${SHIP_ABILITY.TAP_EXTRACT_BURSTS} canisters over ${seconds(SHIP_ABILITY.TAP_EXTRACT_FRAMES)} and leaves the rock intact. Tow Cable is a springy line: it takes up ${TOW_SPRING.ATTACH_TAKEUP} units of slack with a tug when it hooks, pulls the rock along and lets it swing out on turns, and holds the Hauler back by the rock's share of the load, so a heavy rock slows it more than a light one. The line carries at most ${TOW_SPRING.TENSION_CAP} units of tension a tick, more than a Hauler's engines ever pull, so a full-thrust pull on a fixed bumper holds; asked for more while stretched ${TOW_SPRING.SNAP_STRETCH} units past its length, it snaps and drops the latch, which a Hauler racing a contour rail away from a bumper on a slack line does. A rock the line lets go of while still moving stays the crew's for ${seconds(TOW_SPRING.SLING_FRAMES)}, so a slung rock that drifts into an intake is still delivered. Launching starts the ${seconds(SHIP_ABILITY.COOLDOWN_FRAMES.hauler)} cooldown even on a miss; E again recalls an outgoing line or releases attached cargo. Towed cargo that strikes another rock with an impulse of at least ${IMPACT.CARGO_SMASH_IMPULSE} (mass times units per tick) shatters both and detaches the cable; a softer blow bounces them apart. Cargo striking another ship is an ordinary asteroid impact. A colossal deposit needs ${ROID.COLOSSAL_CREW} Tow Cables before it will haul, and ${ROID.COLOSSAL_CREW} Boost Couplings for full burn speed (fewer crawl at ${ASTEROID_BOOST.undercrewedFactor * 100}% speed); ramming it or dragging it into another rock does not shatter it.`,
        `Furnace intakes are ${TOWN_HEARTH.radius} units, and a rock delivers the moment its own centre enters one, wherever its Hauler is: still on the cable, or slung off it within the last ${seconds(TOW_SPRING.SLING_FRAMES)} and still moving at ${(TOW_SPRING.SLING_MIN_SPEED * GAME.FPS).toLocaleString('en-US')} world units per second or faster. At size 25, delivery rewards are ice ${furnaceReward({ id: 'reference', ore: 'ice', material: 'ice', size: 25 })}, metal ${furnaceReward({ id: 'reference', ore: 'metal', material: 'metal', size: 25 })}, rubble ${furnaceReward({ id: 'reference', ore: 'rubble', material: 'rubble', size: 25 })}, and crystal ${furnaceReward({ id: 'reference', ore: 'crystal', material: 'crystal', size: 25 })} points for each launcher and every recorded scanner (Scout scan, Survey Probe, or deployed satellite); a barren rock pays only a token amount. A lit furnace shows a right-angle fire trail from its grate through each inward lot on its parent chain to ${TOWN_HEARTH.name}. A delivery sends a brighter head along that trail at ${FURNACE_PIPE_SPEED.toLocaleString('en-US')} world units per second.`,
      ],
    },
  ],
  'loot-growth': [
    {
      heading: 'Loot and salvage values',
      paragraphs: [
        `Cargo and saved hull mass do not change acceleration or ship speed. Pickups leave ship mass, health capacity and hull size unchanged. The live loot limit is ${GROWTH.MAX_LOOT}. Shards, Tap canisters, and silk last ${seconds(GROWTH.LOOT_TTL_FRAMES)}; point drops from mined rocks last ${ECONOMY.pointLootMs / 1000} seconds of real time and survive restarts; equipment and nest caches last ${EQUIPMENT_DROPS.NEST_LIFETIME_FRAMES / GAME.FPS / 60} minutes. A nest holds a tool with ${EQUIPMENT_DROPS.NEST_CHANCE * 100}% chance, and an ordinary laser-killed rock with ${EQUIPMENT_DROPS.ASTEROID_CHANCE * 100}%. Cargo capacity: Scout ${ECONOMY.scoutCapacity}, Hauler ${ECONOMY.haulerCapacity}.`,
        `Shard drops have radius ${GROWTH.LOOT_RADIUS}. Tap canisters have radius ${GROWTH.TAP_LOOT_RADIUS}: ice restores up to ${NAVIGATION_SALVAGE.iceRepair} HP, metal grants ${NAVIGATION_SALVAGE.metalCargo} cargo, rubble grants one fiber, and crystal refreshes ${seconds(NAVIGATION_SALVAGE.frames)} of ${NAVIGATION_SALVAGE.captureRadius}-unit Contour Lock acquisition reach. A living ship magnetizes ordinary drops within ${GROWTH.LOOT_MAGNET_RANGE} units with acceleration ${GROWTH.LOOT_MAGNET_ACCEL}. Tap loot uses range ${GROWTH.TAP_LOOT_MAGNET_RANGE} and acceleration ${GROWTH.TAP_LOOT_MAGNET_ACCEL} toward a Hauler. Pickup overlap uses each kit's hull radius plus the drop radius.`,
        `Furnace offloading transfers ${ECONOMY.offloadPoints} points every ${ECONOMY.offloadIntervalFrames / GAME.FPS} seconds. Cargo protects one HP per ${ECONOMY.cargoPointsPerHp} points ejected; hit spills pause magnetism and collection for ${ECONOMY.cargoSpillEjectFrames / GAME.FPS} seconds and launch at ${ECONOMY.cargoSpillSpeed} units per frame.`,
        `Shard score: ${GROWTH.SHARD_SCORE}. Reflected shots can reach a maximum laser energy of ${ASTEROID_INTERACTIONS.maxLaserEnergy}.`,
      ],
    },
    {
      heading: 'Loot blast values',
      paragraphs: [
        `A laser can arm a drop within ${LOOT_BLAST.ARM_RANGE} units. The shot-triggered blast radius is ${LOOT_BLAST.RADIUS} units, leaves crew hulls unharmed, applies an asteroid push of ${LOOT_BLAST.PUSH}, and affects small asteroids up to size ${LOOT_BLAST.SMALL_ROID_MAX}.`,
      ],
    },
  ],
  asteroids: [
    {
      heading: 'Belt recovery and crawler values',
      paragraphs: [
        `The eastern belt contains ${beltSlots().length} metal deposits around ${ASTEROID_BELT.radius.toLocaleString('en-US')} world units from launch. Destroying a deposit or moving it more than ${ASTEROID_BELT.removalDistance} units from home starts a ${ASTEROID_BELT.recoveryMs / 60000}-minute replacement timer. The final ${ASTEROID_BELT.warningMs / 1000} seconds show the reformation warning.`,
        `A belt crawler has ${BELT_CRAWLER.MAX_HEALTH} health. Its lunge extends ${BELT_CRAWLER.LUNGE_REACH} units after ${frameValue(BELT_CRAWLER.WINDUP_FRAMES)} of warning, then takes ${frameValue(BELT_CRAWLER.RECOVERY_FRAMES)} to recover. Pursuit hops and destroyed-host escapes take ${frameValue(BELT_CRAWLER.ESCAPE_FRAMES)} to reach a clear rock surface within ${BELT_CRAWLER.ESCAPE_DISTANCE} units.`,
        'Belt crawlers cannot be tapped, probed, towed directly or repelled by Mineral Scan. They cannot attack during a hop; towing their host carries them along.',
      ],
    },
    {
      heading: 'Field and material values',
      paragraphs: [
        `The procedural field uses ${WORLD.sectorSize.toLocaleString('en-US')}-unit sectors inside the ${WORLD.radius.toLocaleString('en-US')}-unit world. Rich fields hold up to ${DEPOSIT_FIELD.PEAK_DEPOSITS} deterministic deposits per sector and quiet voids about ${DEPOSIT_FIELD.VOID_DEPOSITS}; within ${DEPOSIT_FIELD.LAUNCH_CALM_INNER.toLocaleString('en-US')} units of launch the field stays calm and has no fast drifters, and ordinary deposits keep clear of the belt lanes; ${Math.round(DEPOSIT_FIELD.STATIONARY_FRACTION_VOID * 100)}% of void deposits and ${Math.round(DEPOSIT_FIELD.STATIONARY_FRACTION_PEAK * 100)}% of rich-field deposits are stationary. Deposit sizes range from ${ROID.DEPOSIT_SIZE_MIN} to ${ROID.DEPOSIT_SIZE_MAX}. Drift speeds range from ${(ROID.DRIFT_SPEED_MIN * GAME.FPS).toFixed(1)} to ${(ROID.SERVER_VELOCITY_MAX * GAME.FPS).toFixed(1)} world units per second; small rocks drift and spin faster. Every ${DEPOSIT_FIELD.REGROWTH_INTERVAL_MS / 1000} seconds each nearby sector regrows ${Math.round(DEPOSIT_FIELD.REGROWTH_FRACTION * 100)}% of its missing deposits (at least one), never within ${DEPOSIT_FIELD.REGROWTH_HIDDEN_DISTANCE.toLocaleString('en-US')} units of a pilot or probe along either axis; a sleeping sector catches up when a pilot returns. Ice, rubble, and crystal have ${DAMAGE.LASER_HIT * ROID.STURDY_HITS} health from size ${ROID.STURDY_MIN_SIZE} up and ${DAMAGE.LASER_HIT} below it; metal has ${DAMAGE.LASER_HIT * ROID.METAL_HITS}. A colossal deposit is size ${ROID.COLOSSAL_SIZE} with ${rockMiningHealth({ size: ROID.COLOSSAL_SIZE })} mining health.`,
      ],
    },
    {
      heading: 'Mining and score values',
      paragraphs: [
        `Ice, rubble and crystal rocks break on ${ROID.STURDY_HITS} Scout laser hits, and on one below size ${ROID.STURDY_MIN_SIZE}; metal takes ${ROID.METAL_HITS}. Large scoring starts at size ${ROID.LARGE_MIN_SIZE}. Colossal deposits begin at size ${ROID.COLOSSAL_MIN_SIZE}, need ${ROID.COLOSSAL_CREW} Tow Cables to haul or Boost Couplings for full burn speed, take ${ROID.COLOSSAL_LASER_HITS} Scout laser hits, and appear in 1 of every ${ROID.COLOSSAL_SECTOR_PERIOD} sectors outside the ${ROID.COLOSSAL_CORE_EXCLUSION * 2 - 1}×${ROID.COLOSSAL_CORE_EXCLUSION * 2 - 1} launch neighborhood. Asteroid point drops are colossal ${ROID.POINTS_COLOSSAL}, large ${ROID.POINTS_LARGE}, medium ${ROID.POINTS_MEDIUM}, and small ${ROID.POINTS_SMALL}.`,
      ],
    },
    {
      heading: 'Break fragment values',
      paragraphs: [
        `A rock of size ${FRAGMENT.MIN_PARENT_SIZE} or more breaks into ${fragmentCount(FRAGMENT.MIN_PARENT_SIZE)} to ${FRAGMENT.MAX_PER_BREAK} tumbling fragments, one more per ${FRAGMENT.SIZE_STEP} size past that. Each keeps its point of the rock's drift and spin, flies out at ${(FRAGMENT.BURST_SPEED * GAME.FPS).toLocaleString('en-US')} world units per second, loses ${Math.round(FRAGMENT.LINEAR_DRAG * 100)}% of its speed a frame, and vanishes ${frameValue(FRAGMENT.LIFETIME_FRAMES)} after the break, shrinking over the last ${frameValue(FRAGMENT.FADE_FRAMES)}. A sector holds at most ${FRAGMENT.SECTOR_CAP} live fragments and the world ${FRAGMENT.WORLD_CAP}; a break past either cap throws fewer, or only dust. Fragments hold no ore, pay nothing, take no tool and are never saved.`,
      ],
    },
    {
      heading: 'Surge rock values',
      paragraphs: [
        `Surge rocks appear in 1 of every ${SURGE.sectorPeriod} sectors. Breaking one by laser, ram, or towed-cargo impact releases a ring that grows ${(SURGE.ringSpeed * GAME.FPS).toLocaleString('en-US')} world units per second to ${SURGE.maxRadius} units over ${frameValue(SURGE_LIFETIME_FRAMES)}. Each pilot whose hull the front crosses gets one outward push of ${(SURGE.pushSpeed * GAME.FPS).toFixed(1)} world units per second, capped at ${(SURGE.maxShipSpeed * GAME.FPS).toFixed(1)}, which then decays to normal cruise. Pilots within ${SURGE.rimGuard.toLocaleString('en-US')} units of the world edge, AI ships, hulls in furnace transit, pilots with the map or phone tool picker open, and pilots gliding on a contour bridge are never pushed. A rock consumed by a furnace releases no ring.`,
      ],
    },
    {
      heading: 'Reflection values',
      paragraphs: [
        `Reflective metal absorbs ${ASTEROID_INTERACTIONS.reflectiveEnergy} energy. Each reflected shot multiplies energy by ${ASTEROID_INTERACTIONS.laserEnergyGain}, up to ${ASTEROID_INTERACTIONS.maxLaserEnergy}; the bounce limit is ${ASTEROID_INTERACTIONS.maxBounces} and the laser lifetime cap is ${ASTEROID_INTERACTIONS.maxLaserFrames} frames.`,
      ],
    },
  ],
  satellites: [
    {
      heading: 'Profile values',
      paragraphs: satelliteProfiles(),
    },
    {
      heading: 'Pickup values',
      paragraphs: [
        `Shared hardware maximum: ${SATELLITE_PICKUP.MAX_COUNT}; spawn ring: ${SATELLITE_PICKUP.SPAWN_RING_MIN}–${SATELLITE_PICKUP.SPAWN_RING_MAX}; carried point bonus: ${SATELLITE_PICKUP.SCORE_BONUS}; automatic collection range: ${SATELLITE_PICKUP.AUTO_COLLECT_RANGE}; health: ${SATELLITE_PICKUP.HEALTH}; minimum owner orbit radius: ${SATELLITE_PICKUP.ORBIT_RADIUS}; hull gap: ${SATELLITE_PICKUP.ORBIT_GAP}; scan range: ${SATELLITE_PICKUP.SCAN_RANGE}; full-health lifetime without damage: ${frameValue(SATELLITE_PICKUP.LIFETIME_FRAMES)}; broken or exhausted pickup respawn: ${frameValue(SATELLITE_PICKUP.RESPAWN_FRAMES)}. Each pilot orbits one satellite at a time; the server deploys a collected satellite at once, and the oldest spare on the first simulation frame after the orbiting one is lost, once the pilot is connected, alive and out of furnace transit.`,
      ],
    },
  ],
  terrain: [
    {
      heading: 'Crew bridge and navigation values',
      paragraphs: [
        `A combo allows ${CONTOUR_BRIDGE.hopLimit} adjacent hops, resetting after ${seconds(CONTOUR_BRIDGE.comboFrames)} without a hop. The third bridge catches another locked pilot within ${CONTOUR_BRIDGE.catchRadius} units on the same source level and direction, transfers over ${seconds(CONTOUR_BRIDGE.transitFrames)}, and grants ${seconds(CONTOUR_BRIDGE.draftFrames)} at ${CONTOUR_BRIDGE.draftMultiplier} times contour speed. Each pilot crosses once. Crossings refresh the ${seconds(CONTOUR_BRIDGE.lifetimeFrames)} lifetime, capped at ${seconds(CONTOUR_BRIDGE.maximumLifetimeFrames)} from creation; at most ${CONTOUR_BRIDGE.maximum} trails exist. No cooldown or energy is replenished.`,
        `Contour-riding rocks travel at ${CONTOUR_ASTEROID_SPEED * GAME.FPS} units per second. Their laser break drops one navigation crystal; collision breaks do not. Navigation salvage refreshes ${seconds(NAVIGATION_SALVAGE.frames)} of ${NAVIGATION_SALVAGE.captureRadius}-unit acquisition reach, leaving ordinary cruise and ${CONTOUR_LOCK.hopRadius}-unit hop reach unchanged.`,
      ],
    },
    {
      heading: 'Terrain travel values',
      paragraphs: [
        `Neutral roly-polys curl within ${ROLY_POLY.curlDistance} units and roll for ${seconds(ROLY_POLY.rollFrames)} after a hull nudge. At most ${ROLY_POLY.maximumActive} visited wildlife bodies are active; they award no cargo and deal no damage.`,
        `Glowtoys charge under headlights within ${GLOWTOY.headlightRange} units or aft thrust within ${GLOWTOY.thrusterRange}. A laser adds ${GLOWTOY.laserCharge} charge per energy, up to 1. Charge above 0.7 attracts wandering spiders within ${GLOWTOY.attractionRadius} units and reveals its one-time ${GLOWTOY.cachePoints}-point cache within ${GLOWTOY.revealRadius} units. At most ${GLOWTOY.maximumActive} nearby glowtoys update each ${GLOWTOY.tickFrames} frames.`,
        `At full contour strength, following a line in either direction reaches ${(1 + TERRAIN.CONTOUR_SPEED_BONUS) * 100}% of normal cruise. Crossing perpendicular to the lines keeps normal cruise. Both kits share the same baseline regardless of cargo or saved hull mass; Contour Lock adds guided travel along a nearby line.`,
      ],
    },
    {
      heading: 'Boundary values',
      paragraphs: [
        `The lethal boundary radius is ${WORLD_BOUNDARY.radius.toLocaleString('en-US')} units. The asteroid field radius is ${WORLD.radius} units and boundary contact destroys a vulnerable ship regardless of hull health. Asteroids and lasers bounce inward; after a bounce, a laser damages any live ship it hits.`,
        `A terrain spider has ${SPIDER.MAX_HEALTH} health. One ordinary hit, including a ricochet, removes the spider.`,
        `Nests spawn ${SPIDER.NEST_GUARDS} guards that patrol within ${SPIDER.NEST_PATROL_RADIUS} units, notice prey within ${SPIDER.NEST_ACQUIRE_DISTANCE}, chase for at most ${SPIDER.NEST_CHASE_FRAMES / GAME.FPS} seconds, and turn back at ${SPIDER.NEST_LEASH_DISTANCE} units from home. Up to ${SPIDER.MAX_ROAMERS} roaming hunter${SPIDER.MAX_ROAMERS === 1 ? '' : 's'} appear${SPIDER.MAX_ROAMERS === 1 ? 's' : ''} at a time, noticing prey within ${SPIDER.HUNT_ACQUIRE_DISTANCE} units and giving up past ${SPIDER.HUNT_RELEASE_DISTANCE}. A towed spider draws up to ${SPIDER.MAX_RESCUE_ROAMERS} rescuers, one every ${SPIDER.RESCUE_SPAWN_INTERVAL_FRAMES / GAME.FPS} seconds. A bite reaches ${SPIDER.BITE_DISTANCE} units. Spiders avoid ${SPIDER.FURNACE_SAFE_RADIUS} units around a lit furnace and ${SPIDER.STARTER_SAFE_RADIUS} around Town Square. Tapping a spider yields ${SPIDER.SILK_BURSTS} silk.`,
      ],
    },
  ],
  'combat-survival': [
    {
      heading: 'Combat values',
      paragraphs: [
        `Hold Space or the left mouse button on desktop, or two fingers on mobile, then release to fire a beam. Minimum charge is ${seconds(CHARGED_WEAPON.minimumFrames)}, full charge ${seconds(CHARGED_WEAPON.fullFrames)}, maximum energy ${CHARGED_WEAPON.maximumEnergy}, and cooldown ${seconds(CHARGED_WEAPON.cooldownFrames)}. The server owns elapsed charge; death, menus, cancellation and ${seconds(CHARGED_WEAPON.expiryFrames)} without release discard it.`,
        `A ship can have ${SHIP.MAX_LASERS} local lasers. Laser projectiles use hit radius ${LASER.HIT_RADIUS} and expire after ${LASER.MAX_TRAVEL_DISTANCE} world units of travel; a normal laser hit deals ${DAMAGE.LASER_HIT}. Unbounced ship lasers, ship-to-ship ramming, tow cables, and shot-triggered loot blasts leave crew hulls unharmed. After a bounce, a laser deals ${DAMAGE.LASER_HIT} times its energy to any live ship it hits, including its owner, and is consumed. Ships and rocks collide with momentum: mass is material density times size squared (ice ${MATERIAL_BODIES.ice.density}, rubble ${MATERIAL_BODIES.rubble.density}, crystal ${MATERIAL_BODIES.crystal.density}, metal ${MATERIAL_BODIES.metal.density}), a Scout weighs ${getShipKit('scout').mass} and a Hauler ${getShipKit('hauler').mass}. An asteroid blow that changes a hull's speed by ${perSecond(IMPACT.HULL_HARM)} world units per second deals ${DAMAGE.ASTEROID_COLLISION}, and one past ${perSecond(IMPACT.HULL_CRUSH)} deals ${DAMAGE.ASTEROID_COLLISION * 2}; softer bumps only push. The struck rock shatters when the blow changes its speed by ice ${perSecond(IMPACT.ROCK_BREAK.ice)}, rubble ${perSecond(IMPACT.ROCK_BREAK.rubble)}, crystal ${perSecond(IMPACT.ROCK_BREAK.crystal)}, or metal ${perSecond(IMPACT.ROCK_BREAK.metal)} world units per second; a colossal deposit never shatters from a blow. Rocks within ${PHYSICS.WAKE_RADIUS.toLocaleString('en-US')} units of a ship bounce off each other; distant rocks drift through. Boundary contact applies the current hull health as damage; cargo absorbs it first.`,
        `Spawn protection lasts ${frameValue(SHIP.INVINCIBILITY_DURATION_FRAMES)}.`,
      ],
    },
    {
      heading: 'Lifecycle and health values',
      paragraphs: [
        `Explosion duration is ${frameValue(SHIP.EXPLODE_DURATION_FRAMES)}; respawn delay is ${frameValue(SHIP.RESPAWN_DELAY_FRAMES)}. New pilots arrive, and every ship respawns, on a ring ${TOWN_SPAWN_RADIUS} units from the center of Town Square, at a place clear of other ships, and of rocks as they drift by, when there is one. Carried points are lost on death; banked points survive.`,
        `Health regeneration restores ${SHIP.HEALTH_REGEN_FRACTION_PER_SECOND * 100}% of current max health per second after a ${SHIP.HEALTH_REGEN_DELAY} second delay (${calculateHealthRegenDelayFrames()} frames).`,
      ],
    },
    {
      heading: 'Score values',
      paragraphs: [
        `Carried asteroid points: colossal ${ROID.POINTS_COLOSSAL}, large ${ROID.POINTS_LARGE}, medium ${ROID.POINTS_MEDIUM}, small ${ROID.POINTS_SMALL}. Shard score: ${GROWTH.SHARD_SCORE}. Satellite pickup score: ${SATELLITE_PICKUP.SCORE_BONUS}. Furnace delivery at size 25 awards ice ${furnaceReward({ id: 'reference', ore: 'ice', material: 'ice', size: 25 })}, metal ${furnaceReward({ id: 'reference', ore: 'metal', material: 'metal', size: 25 })}, or rubble ${furnaceReward({ id: 'reference', ore: 'rubble', material: 'rubble', size: 25 })} to each contributor.`,
      ],
    },
  ],
  'hud-network': [
    {
      heading: 'Display and HUD values',
      paragraphs: [
        `The shared simulation runs at ${GAME.FPS} frames per second. The local minimap reaches ${WORLD.minimapRadius} units, tightening as far as 500 while the whole crew is close. Lit hearths appear there after the crew reveals them; dark furnace foundations inside that radar stay marked. Fire trails appear on that radar and on the full-screen universe map only after a furnace is lit, and they turn at right angles back to ${TOWN_HEARTH.name}. The universe map also shows the shared exploration chart and other discovered assets across the ${WORLD.radius.toLocaleString('en-US')}-unit world. M or the on-screen Map button opens the overview; M, Escape, or Close returns to flight. Touch chrome hides those keyboard badges. The local minimap shows every rock in range as a dot in its mineral's color and each pilot as an arrow in their crew color (teal for you); the universe map uses each pilot's hull silhouette.`,
      ],
    },
    {
      heading: 'Connection and protocol values',
      paragraphs: [
        `The client allows at most ${MAX_CATCH_UP_TICKS} catch-up frames after a stall. The client retries a dropped connection after ${RECONNECT_DELAYS_MS.join(', ')} ms, and treats ${CONNECTION_STALE_TIMEOUT_MS / 1000} seconds of server silence as a drop. Live socket grace is ${PLAYER_MOTION.reconnectGraceMs / 1000} seconds; after the socket is gone, Enter Universe returns you to the same ship for ${PLAYER_MOTION.returnToShipMs / 1000} seconds. A pilot is kept once it has progress: banked points, cargo, a purchase, a bought hull paint, silk, salvaged equipment, or a mark the world keeps, such as survey credit, a boost coupling, a mining hit, a launched probe, a downing, a hive contribution or a built furnace. One online, or that left in the last two minutes, when the server restarts is kept too. One with none is forgotten ${PILOT_HOLDER_MEMORY_MS / 1000} seconds after it leaves, and the next join starts a fresh one. For a kept pilot, join records the client and server releases that first saved this browser's guest key and last wrote the score, plus the server times of those writes; a pilot not kept yet has none. Server-only score writes omit a client release.`,
        `Another tab's automatic reconnect cannot take your pilot until the tab that held it has been gone ${PILOT_HOLDER_MEMORY_MS / 1000} seconds; Enter Universe or Play here takes it at once. "This browser's saved pilot can't be loaded" means more than one saved pilot carries this browser's key, so the server loads none of them; close other GeoRoids tabs, then clear this site's data to start a new pilot; the old one stays saved for repair. "Your previous pilot could not be found" means the server made a new pilot in place of one this tab flew that had progress, for example after a world reset.`,
      ],
    },
  ],
  teamwork: [
    {
      heading: 'Cooperative campaign',
      paragraphs: [
        `Downed: ${COOPERATIVE.downedMs / 1000} seconds; the rescue beacon shows to the whole crew at any range. Revive: hold ${COOPERATIVE.reviveMs / 1000} seconds within ${COOPERATIVE.reviveRadius} units; restores ${COOPERATIVE.reviveHealthFraction * 100}% hull.`,
        `Queen: ${COOPERATIVE.queenHealth} HP; one child every ${COOPERATIVE.birthFrames / GAME.FPS} active seconds, at most ${COOPERATIVE.childrenPerHive} living children. Opposite shots from different pilots within ${QUEEN_COMBAT.oppositeWindowMs / 1000} seconds open the shield for ${QUEEN_COMBAT.shieldWindowMs / 1000} seconds (direction cosine at most ${QUEEN_COMBAT.oppositeCosine}). Tow Cable holds it open while attached.`,
        `Sacs: two initially, three in the expanded frontier; ${COOPERATIVE.sacHealth} HP each, ${COOPERATIVE.sacSpacing} units apart, ${COOPERATIVE.sacWindowMs / 1000} seconds from the first pop.`,
        `Restoration: ${COOPERATIVE.restoreValue} physical supply value; each shipment carries at most 1000. Commissioning permanently reveals ${COOPERATIVE.atlasRadius} units.`,
        `Initial frontier: ${COOPERATIVE.initialInnerRadius}–${COOPERATIVE.initialOuterRadius} units from Town Square; expanded frontier, open from the start: ${COOPERATIVE.initialOuterRadius}–${COOPERATIVE.expandedOuterRadius}.`,
        'UTC hazards warn at :25–:30 and :55–:00, then run at :30–:33 and :00–:03. Spider population is capped at 48 including 12 reserved swarm slots; no offline replay.',
        'Travelling tow and probe heads move at 1200 world units per second.',
      ],
    },
    {
      heading: 'Shared field values',
      paragraphs: [
        `World radius is ${WORLD.radius.toLocaleString('en-US')} units with ${WORLD.sectorSize.toLocaleString('en-US')}-unit sectors. Passive exploration ranges are Scout ${EXPLORATION_RANGE.scout} and Hauler ${EXPLORATION_RANGE.hauler} world units. Active Scout scans reach ${SHIP_ABILITY.SCAN_RANGE} with the stock scanner; explored cells persist and are shared by every pilot. Player cruise uses speed scale ${GAME.PLAYER_SPEED_SCALE}. Mined regions stay flyable while their harvested deposits regrow out of sight.`,
        `Cargo capacity: Scout ${ECONOMY.scoutCapacity}, Hauler ${ECONOMY.haulerCapacity}. Each requirement scales with the current level: the next settlement tier costs the current level times ${settlementRecipe(1).points} points, ${settlementRecipe(1).resources.ice} ice, ${settlementRecipe(1).resources.metal} metal, ${settlementRecipe(1).resources.rubble} rubble, and ${settlementRecipe(1).resources.crystal} crystal. All five requirements must be met; surplus carries forward.`,
        `${TOWN_HEARTH.name} (${TOWN_HEARTH.radius}-unit intake) is the only pre-lit hearth. ${furnaceLots(1).length} furnace lots sit in the first band, then ${furnaceLots(2).length} and ${furnaceLots(3).length} farther lots scattered through outer bands. A Scout builds the next dark foundation with their own score once its inward parent lot is burning and that score covers ${furnaceCost(1)}, ${furnaceCost(2)}, or ${furnaceCost(3)}. The furnace keeps the builder's name. Each launcher and every recorded scanner receives the size-scaled material reward. Size-25 base values are ice ${furnaceReward({ id: 'reference', ore: 'ice', material: 'ice', size: 25 })}, metal ${furnaceReward({ id: 'reference', ore: 'metal', material: 'metal', size: 25 })}, and rubble ${furnaceReward({ id: 'reference', ore: 'rubble', material: 'rubble', size: 25 })}. The Town Square store sells level-gated placeholders with no gameplay effect.`,
      ],
    },
  ],
};
