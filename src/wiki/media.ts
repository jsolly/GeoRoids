interface WikiMediaEntry {
  title: string;
  alt: string;
  caption: string;
  sources: string[];
}

/**
 * Generated wiki demonstrations. Keep the source list beside the copy so a
 * gameplay change has an obvious media review surface.
 */
export const media: Record<string, WikiMediaEntry> = {
  scout: {
    title: 'Scout shared mineral scan',
    alt: 'A Scout sends one mineral-scan pulse. A teammate radar receives ice, metal, and rubble marks, and those marks remain after the pulse ends.',
    caption:
      'Press E, or tap your ship on a phone, to send one pulse that classifies nearby rocks on every teammate radar. The tag stays after the pulse ends and records the Scout for a later furnace delivery.',
    sources: [
      'shared/shipAbilities.ts',
      'shared/surveyScan.ts',
      'src/entities/ship/shipRenderer.ts',
      'src/rendering/hud/minimap.ts',
      'src/rendering/hud/resourceMapMark.ts',
      'shared/shipKits.ts',
      'server/services/GameStateBroadcaster.ts',
      'server/core/FurnaceDeliveryManager.ts',
      'server/core/AsteroidLifecycle.ts',
      'shared/exploration.ts',
      'server/core/WorldDiscovery.ts',
      'server/core/ShipAbilityManager.ts',
    ],
  },
  hauler: {
    title: 'Hauler tow cable and furnace delivery',
    alt: 'A Hauler tows a spinning asteroid behind its hull toward a furnace while a Scout watches the shared delivery score.',
    caption:
      'Controlled demonstration: aim and E shoot a line that attaches on contact with a moving asteroid, the springy cable hauls the rock behind the Hauler while its weight holds the hull back, and the crew brings it into a furnace intake for equal Hauler and Scout credit.',
    sources: [
      'shared/shipAbilities.ts',
      'src/entities/ship/harpoonField.ts',
      'shared/physics/towSpring.ts',
      'shared/shipKits.ts',
      'src/entities/ship/shipRenderer.ts',
      'src/entities/ship/hullOutlines.ts',
      'shared/utilityFlight.ts',
      'shared/toolFlightContact.ts',
      'shared/furnaces.ts',
      'src/rendering/furnaceRenderer.ts',
      'server/core/PilotLedger.ts',
      'server/core/FurnaceDeliveryManager.ts',
      'server/core/AsteroidLifecycle.ts',
      'server/core/CooperativeSupplyRestoration.ts',
      'server/core/ToolFlightManager.ts',
      'server/core/ShipAbilityManager.ts',
    ],
  },
  movement: {
    title: 'Always-on thrust, steering and braking',
    alt: 'An overhead diagram shows a Scout cruising forward on automatic thrust, turning while steered, flying on after release, and stopping while the brake is held. The playfield and maps keep north at the top.',
    caption:
      'Overhead movement diagram: thrust is automatic, steering turns the nose, releasing keeps the ship flying, and holding the brake slows it to a stop. The viewport stays north-up as the ship turns.',
    sources: [
      'src/entities/ship/Ship.ts',
      'src/input/keybindings.ts',
      'src/entities/ship/shipUtils.ts',
      'src/constants/index.ts',
      'shared/constants/gameplay.ts',
      'src/entities/ship/hullOutlines.ts',
    ],
  },
  terrain: {
    title: 'Contour flow and Contour Lock',
    alt: 'A Scout follows gray contours, captures a highlighted rail for faster automatic guidance, then releases and crosses at normal cruise.',
    caption:
      'Controlled demonstration: follow a contour for extra speed, lock onto it for faster automatic guidance, then release to steer across. Steering is ignored while locked.',
    sources: [
      'shared/heightfield.ts',
      'src/physics/terrain/contours.ts',
      'src/rendering/scene/streamlines.ts',
      'shared/terrainConfig.ts',
      'shared/terrainTravel.ts',
      'src/entities/ship/cruiseMotion.ts',
      'src/rendering/contourSpatialIndex.ts',
      'src/physics/terrain/contourCapture.ts',
      'shared/contourLock.ts',
      'src/entities/ship/Ship.ts',
    ],
  },
  cargo: {
    title: 'Cargo furnace offload',
    alt: 'A Scout hovers beside a lit furnace while gold crates empty from its aft cargo bay and stream into the fire in small pulses. The remaining cargo counts down, bank and settlement totals rise, and Cargo Banked flashes at completion.',
    caption:
      'Controlled demonstration: a Scout unloads 400 cargo through the authoritative deposit cadence. Steering away would keep the remainder aboard.',
    sources: [
      'server/core/PilotLedger.ts',
      'server/core/CargoOffloadManager.ts',
      'server/core/SettlementLedger.ts',
      'shared/economy.ts',
      'shared/furnaceField.ts',
      'src/rendering/cargoOffloadRenderer.ts',
      'src/rendering/cargoHoldRenderer.ts',
      'src/rendering/scene/shipModels.ts',
    ],
  },
  loot: {
    title: 'Loot blast and collect',
    alt: 'A laser destroys one loot drop and blasts a small asteroid outward. A remaining shard flies toward a Scout and is collected without changing the hull size.',
    caption:
      'Controlled demonstration: shoot one drop to detonate it and push a small rock. A remaining shard magnetizes to the hull and is collected.',
    sources: [
      'shared/lootBlast.ts',
      'shared/shipGrowth.ts',
      'server/core/LootManager.ts',
      'src/entities/loot/lootRenderer.ts',
    ],
  },
  reflection: {
    title: 'Reflective asteroid',
    alt: 'An amber laser strikes a faceted metal asteroid and reflects from its polygon face.',
    caption:
      'Controlled demonstration: a laser bounces from a metal face along the predicted path. After that bounce the shot is a hull hazard while remaining a bounded asteroid interaction.',
    sources: [
      'shared/asteroidReflection.ts',
      'shared/asteroidPhenomena.ts',
      'src/rendering/scene/meshes.ts',
    ],
  },
  surge: {
    title: 'Surge rock ring',
    alt: 'A Scout shoots a rock wrapped in blue contour rings. It breaks into an expanding band of dense blue contours that pushes three nearby ships outward, while a fourth ship beyond the ring stays still.',
    caption:
      'Controlled demonstration: one laser hit breaks a surge rock. Its ring pushes each crew ship it crosses outward once, below the speed cap, and the push fades back to cruise.',
    sources: [
      'shared/surgeRock.ts',
      'server/core/SurgeRings.ts',
      'server/core/AsteroidManager.ts',
      'src/rendering/surgeRingRenderer.ts',
      'src/entities/roid/roidRenderer.ts',
      'src/entities/ship/Ship.ts',
    ],
  },
  satellites: {
    title: 'EO satellite pickups',
    alt: 'Six separate satellite views show the Earth-observation hulls glowing as stationary collectible pickups.',
    caption:
      'Controlled demonstration: six separate views compare the live Earth-observation pickup hulls. They stay stationary and glow until a pilot collects one.',
    sources: [
      'shared/eoSatellites.ts',
      'server/core/SatellitePickupManager.ts',
      'scripts/wiki-satellite-demo.ts',
      'src/entities/satellitePickup/satellitePickupGlow.ts',
      'src/entities/satellite/eoOutlines.ts',
    ],
  },
  pickups: {
    title: 'Satellite pickup orbit',
    alt: 'A collected Landsat 7 orbits its pilot and shows reduced health after a physical hit.',
    caption:
      'Controlled demonstration: Landsat 7 deploys into orbit as soon as it is collected, then remains in orbit after one physical hit. The green health bar drains with time, and the hit shortens its remaining lifetime.',
    sources: [
      'server/core/SatellitePickupManager.ts',
      'server/core/SatellitePickupField.ts',
      'src/constants/index.ts',
      'shared/constants/gameplay.ts',
      'shared/satellitePickupMath.ts',
      'src/entities/satellitePickup/satellitePickupRenderer.ts',
      'src/entities/satellitePickup/satellitePickupGlow.ts',
      'src/entities/satellitePickup/satelliteHealthRenderer.ts',
      'src/entities/satellite/eoOutlines.ts',
    ],
  },
  survival: {
    title: 'Surviving an asteroid impact',
    alt: 'A Scout clips an environmental asteroid, loses 25 health, and keeps flying with a visible 75 out of 100 health capsule.',
    caption:
      'Controlled demonstration: one server-sized asteroid impact removes 25 health, leaves the Scout alive, and lets it continue flying clear of the hazard.',
    sources: [
      'src/entities/ship/Ship.ts',
      'src/entities/ship/shipUtils.ts',
      'src/constants/index.ts',
      'shared/constants/gameplay.ts',
      'shared/combat.ts',
      'server/core/CollisionAuthority.ts',
    ],
  },
};
