// Shared types between client and server
// These types are used in network communication and should be identical on both sides

import type { SatelliteTypeId } from './shared/eoSatellites';
import type { ShipLoadout } from './shared/loadout';

export type DiagnosticLogRecord = {
  version: 1;
  timestamp: string;
  source: 'client' | 'server';
  level: 'debug' | 'info' | 'warn' | 'error';
  releaseId: string;
  message: string;
  category?: string;
  context?: Record<string, unknown>;
  sessionId?: string;
  playerId?: string;
  connectionId?: string;
  receivedAt?: string;
  receiverReleaseId?: string;
};

/** The server-owned predator state rendered by every client. */
export interface TerrainSpider {
  id: string;
  position: Position;
  angle: number;
  health: number;
  maxHealth: number;
  phase: 'scuttling' | 'hunting';
  shudderFrames?: number;
  probe?: AsteroidProbe | null;
  targetId: string | null;
  /** Present only on spiders anchored to an asteroid belt deposit. */
  crawler?: {
    hostId: string;
    anchor: Position;
    phase: 'crawling' | 'winding' | 'lunging' | 'recovering' | 'escaping';
    progress: number;
  };
}

export interface SpiderFieldState {
  spiders: TerrainSpider[];
  /** Known nest homes whose original stationary resource is still present. */
  nests: { id: string; resourceId: string; position: Position; cleared: boolean }[];
}

// Common position and velocity types used throughout the system
export interface Position {
  x: number;
  y: number;
}

export interface Velocity {
  x: number;
  y: number;
}

/** Chosen at join. Shared by every player ship. */
export type ShipKitId = 'scout' | 'hauler';

/** Hauler v1 utility slot. Same E key; one option active. */
export type HaulerUtilityId = 'resource_tap' | 'tow_cable' | 'boost_coupling';

/** Scout v1 utility slot. Same E key; one option active. */
export type ScoutUtilityId = 'mineral_scan' | 'survey_probe';

/** Target pose at the start of a tool collision frame. */
export type ToolTargetPose = Position & { rotation?: number };

/** A single server-owned tool shot, carried by its pilot's snapshot row. */
export type UtilityFlight =
  | {
      kind: 'tow' | 'probe';
      phase: 'outbound';
      position: Position;
      velocity: Velocity;
      remainingDistance: number;
    }
  | { kind: 'tow'; phase: 'reeling'; position: Position; framesLeft: number }
  | { kind: 'probe'; phase: 'disintegrating'; position: Position; framesLeft: number };

/**
 * A Hauler's attached tow cable. It lives on the pilot's row, so snapshots,
 * client prediction and reconnects all read the same cable.
 */
export interface TowCable {
  /** The cargo the cable holds; always the row's `harpoonTargetId`. */
  targetId: string;
  /** Slack length: the cable pulls only while the cargo is farther than this. */
  restLength: number;
}

/**
 * A moment in a tow cable's life every nearby pilot sees
 * (`shared/physics/towSpring.ts`): `attach` when the hook bites, carrying the
 * tension of the cable's first tug, and `snap` when a yanked cable breaks
 * (`TOW_SPRING.SNAP_STRETCH`), carrying the tension asked of it. `position` is where the cable
 * meets the cargo.
 */
export interface TowEvent {
  kind: 'attach' | 'snap';
  hostId: string;
  cargoId: string;
  position: Position;
  tension: number;
}

export interface AbilityUsedEvent {
  id: string;
  kitId: ShipKitId;
  abilityId: 'harpoon' | 'surveyScan';
  harpoonTargetId?: string | null;
  harpoonLatchPos?: Position;
  utilityFlight?: UtilityFlight | null;
  abilityActiveFrames: number;
  /** Present only on an accepted ignition, never on a snapshot or ordinary release. */
  boostIgnitionPosition?: Position;
}

/** Highest complete snapshot applied on this physical gameplay socket. */
export interface SnapshotAcknowledgement {
  sequence: number;
}

export interface PlayerUpdate {
  id: string;
  position: Position;
  velocity: Velocity;
  angle: number;
  thrusting: boolean;
  contourLock?: ContourLockState | null;
  /** True while the local map or tool picker, or the title's launch, holds this hull still. */
  overlayHold?: boolean;
  /** Acknowledges the server's current movement ownership epoch. */
  motionEpoch?: number;
  motionSequence?: number;
  /**
   * The server tick this pose belongs to by the browser's clock: the tick at
   * which the server is expected to read it. A pose read later is checked
   * against rocks rewound to this tick.
   */
  motionTick?: number;
  /**
   * The rocks this browser bounced the hull off since its previous pose, by
   * id, in the order it met them. The server repeats each bounce against its
   * own rock; a rock it does not have beside the pose is ignored. Absent when
   * there were none.
   */
  bounced?: string[];
  /**
   * How many of the motion row's kicks (`MotionKick.count`) this browser has
   * given its hull in this epoch. The server lets the hull fly as fast as a
   * kick makes it from the first pose that has felt it. Absent for none.
   */
  kicked?: number;
}

export interface PlayerJoin {
  /** Required current-protocol acknowledgement. */
  snapshotVersion: 4;
  asteroidInteractions: 1;
  explorationVersion: 1;
  /** This server accepts start/release/cancel charge commands. */
  chargedWeapons?: 1;
  /**
   * The pilot's guest key, private to the joined socket and never included in
   * world snapshots: the key the join presented, or the one the server made
   * for an older client's keyless join.
   */
  resumeToken: string;
  /** Private server build identifier for correlating client and server diagnostics. */
  serverReleaseId?: string;
  /**
   * A new pilot the server has not saved yet, as the snapshot row's marker
   * says; such a joined carries no credential or score provenance. An
   * additive key: an older server, which saves every pilot, never sends it.
   */
  unsaved?: true;
  /** Server release that first saved this guest key's digest. */
  credentialReleaseId?: string;
  /** Client release present when this guest key's digest was first saved. */
  credentialClientReleaseId?: string;
  /** Server clock when this guest key's digest was first saved. */
  credentialIssuedAt?: number;
  /** Server release that last wrote this pilot's score. */
  scoreReleaseId?: string;
  /** Client release present for a live score write. Omitted for server-only writes. */
  scoreClientReleaseId?: string;
  /** Server clock when this pilot's score was last written. */
  scoreUpdatedAt?: number;
  id: string;
  name: string;
  position: Position;
  color: string;
  kitId?: ShipKitId;
  /** Seeded heightfield shared by every client in the room. */
  terrainSeed: number;
}

/**
 * Why the server could not resume a pilot. `unmatched` (the guest key names
 * no live session) stays inside the server: a well-formed key that names no
 * pilot makes one, except from a cached older client (no page session),
 * which is answered `sessionExpired` as its own server did. Every refusal it
 * sends is a `resumeRefused`, and the key stays valid.
 */
export type ResumeRefusal = 'unmatched' | RetryableResumeRefusal;

/**
 * `capacity`: the server's motion-session limit was reached. Saved resumes
 * are exempt from the `MAX_PLAYERS` seat limit, so a pilot whose connection
 * blips on a full server reconnects. `conflict`: the pilot or the socket
 * already holds another motion session, the socket carries another pilot, or
 * (for a cached older client) a current page holds the pilot, connected or
 * gone less than the holder window; an older holder never blocks one,
 * connected or not, since an older client mints a new id each join.
 * `restarting`: a failure the server could not undo holds this pilot's saved
 * row until the server restarts, which it is about to do; the saved row and
 * the key survive the restart.
 */
export type RetryableResumeRefusal = 'capacity' | 'conflict' | 'restarting';

/**
 * Every reason a `resumeRefused` names. `elsewhere`: another page of this
 * browser holds the pilot, so an automatic reconnect stops and the player
 * chooses Play here to take it back; it is sent only to a client that sent
 * a page session id.
 */
export type ResumeRefusedReason = RetryableResumeRefusal | 'elsewhere';

/**
 * Why the server refused a join, named as `refusal` on its `error` reply. The
 * page words it for the pilot (`src/ui/networkStatus.ts`); `data` stays the
 * server's own text, for logs and older pages. `capacity`, `conflict` and
 * `restarting` mean what they do for a resume, with no saved pilot to keep.
 * `saved-pilot`: saved rows share this browser's guest key, so it names none
 * of them. `fault`: the server failed while it handled the join.
 */
export type JoinRefusal =
  | RetryableResumeRefusal
  | 'fault'
  | 'name-invalid'
  | 'name-taken'
  | 'outdated-page'
  | 'saved-pilot';

/** The `resumeRefused` reply: the key still resumes the pilot, but not by this join. */
export interface ResumeRefused {
  reason: ResumeRefusedReason;
}

export interface PlayerLeave {
  id: string;
}

// Game state types that might be shared
export type AsteroidMaterial = 'ice' | 'metal' | 'rubble' | 'crystal';

export interface SettlementState {
  level: number;
  points: number;
  resources: Record<AsteroidMaterial, number>;
}

export interface AsteroidPhenomenon {
  kind: 'reflective';
  clusterId: string;
  energy: number;
  maxEnergy: number;
}

export interface PlayerMotionState {
  epoch: number;
  /**
   * Who moves the hull. `free`: its browser flies it. `handoff`: a new epoch
   * put it at this row's position and velocity, and its browser flies on from
   * there; the first pose it accepts makes it `free`. `carried`: the server
   * moves it along a contour bridge or a furnace pipe, and no pose is read.
   */
  mode: 'free' | 'handoff' | 'carried';
  ack: number;
  /**
   * Every velocity kick the server gave this hull in the current epoch, summed:
   * a hull bump or a surge ring. The pilot's browser adds the part it has not
   * applied yet, so a kick lost to nothing and never repeated. Absent until the
   * epoch's first kick.
   */
  kick?: MotionKick;
}

/** Running total of the server's velocity kicks to one hull within one motion epoch. */
export interface MotionKick {
  count: number;
  x: number;
  y: number;
}

export interface PlayerProjectileState {
  id: string;
  ownerId: string;
  position: Position;
  velocity: Velocity;
  energy: number;
  bounces: number;
  /** Ticks flown since it left the guns. With the snapshot's tick it dates the whole flight. */
  age: number;
}

/** Correlates a client-side predicted laser with its authoritative server entity. */
export interface PlayerShotAcknowledgement {
  requestId: string;
  projectileId: string | null;
}

/** Server-owned coupling; guidance points at the nearest furnace. */
export type AsteroidBoost =
  | { phase: 'armed'; ownerId: string; angle: number; couplings?: string[] }
  | { phase: 'burning'; ownerId: string; angle: number; couplings?: string[] };

/**
 * A tumbling piece a break threw out (`shared/physics/fragments.ts`): a real
 * body that collides, settles and is gone at `expiresAt`. The server never
 * saves one, mines nothing from it, and no tool latches onto it.
 */
export interface RockFragment {
  /** Server tick on which the fragment is removed. */
  expiresAt: number;
  /** The radius it was thrown at; it shrinks from this over its last frames. */
  size: number;
}

/** Transient Scout hardware attached to one asteroid face. */
export interface AsteroidProbe {
  id: string;
  ownerId: string;
  health: number;
  maxHealth: number;
  attachedAt: number;
  expiresAt: number;
  /** Angular offset from the host asteroid's current rotation. */
  angle: number;
  /** Radial distance from the host asteroid center in world units. */
  radialOffset: number;
}

export interface AsteroidData {
  supply?: { sourceId: string; value: number };
  id: string;
  position: Position;
  velocity: Velocity;
  size: number;
  jaggedness: number;
  rotation: number;
  angularVelocity: number;
  health: number;
  maxHealth: number;
  vertices: number;
  offsets: number[];
  /** Attached belt crawler health; zero remains dead until the deposit regenerates. */
  beltCrawlerHealth?: number[];
  /** Stable identities follow crawlers to their new host after an escape. */
  beltCrawlerIds?: string[];
  /** Mineral composition when present on the asteroid. */
  material?: AsteroidMaterial;
  /** Null is barren. When absent, a stable deposit is derived from the rock id. */
  ore?: AsteroidMaterial | null;
  /** Pilots who identified this deposit by scan or satellite; retained until it leaves the field. */
  surveyedBy?: string[];
  /** Pilots who have mined this deposit; persisted until the deposit is destroyed. */
  miningContributors?: string[];
  phenomenon?: AsteroidPhenomenon;
  /**
   * Breaking it releases one expanding contour ring (`shared/surgeRock.ts`).
   * An additive key: readers that predate it ignore it, while `phenomenon`
   * still rejects any kind it does not know.
   */
  surge?: true;
  contourRider?: ContourLockState | null;
  /** Present only on a transient break fragment; never on a saved deposit. */
  fragment?: RockFragment;
  /** Server-owned phosphorescent charge and one-time nearby hidden cache. */
  glowtoy?: { charge: number; cachePosition: Position; cacheRevealed: boolean };
  boost?: AsteroidBoost | null;
  /** Explicit null clears a previously rendered probe from client state. */
  probe?: AsteroidProbe | null;
}

/** Shared world pickups. Destroy-drop is shard; Tap extract is tap; mined cargo is points. */
export type EquipmentId = 'resource_tap' | 'boost_coupling' | 'survey_probe';

export type LootKind = 'shard' | 'tap' | 'silk' | EquipmentId | 'points';

/** One accepted collection, emitted before the next world snapshot. */
export interface LootCollected {
  /** Stable identity of this collection, optional while older servers remain deployed. */
  eventId?: string;
  lootId: string;
  collectorId: string;
  kind: LootKind;
  position: Position;
}

/** One Resource Tap canister leaving the rock, independent of snapshot visibility. */
export interface TapEjected {
  lootId: string;
  position: Position;
}

export interface SavedPointLoot {
  velocity?: Velocity;
  ejectFramesLeft?: number;
  id: string;
  position: Position;
  points: number;
  expiresAt: number;
}

export interface LootData {
  salvage?: AsteroidMaterial;
  /** The mineral of the rock a break shard came from, so it keeps the rock's color. */
  mineral?: AsteroidMaterial;
  points?: number;
  id: string;
  position: Position;
  mass: number;
  radius: number;
  kind: LootKind;
}

export type SatellitePickupTypeId = SatelliteTypeId;
export type SatellitePickupState = 'loose' | 'stored' | 'orbiting' | 'broken';

/** Server-owned collectible Earth-observation hardware. */
export interface SatellitePickupData {
  id: string;
  name: string;
  typeId: SatellitePickupTypeId;
  /** Stable key for the six canonical EO hardware outlines. */
  assetKey: `eo/${SatellitePickupTypeId}`;
  position: Position;
  velocity: Velocity;
  angle: number;
  radius: number;
  color: string;
  state: SatellitePickupState;
  ownerId: string | null;
  /** Remaining service life; deployment and impacts both consume health. */
  health: number;
  maxHealth: number;
}

export interface SatellitePickupCollected {
  position: Position;
  pickupId: string;
  playerId: string;
  playerName: string;
  pickupName: string;
  scoreBonus: number;
}

/**
 * The motion and stuff of a rock that just broke, so each browser throws its
 * own dust, sparks and small shards with the rock's drift and spin, whether or
 * not it held the rock's row. Only fragments big enough to hit things are server
 * bodies (`RockFragment`); this debris is cosmetic.
 */
export interface BreakDebris {
  /** The rock's drift, px per tick. */
  velocity: Velocity;
  /** Its spin, rad per tick. */
  spin: number;
  /** Its radius. */
  size: number;
  material?: AsteroidMaterial;
}

/** Authoritative destruction and its world position. */
export interface AsteroidDestroyEvent {
  asteroidId: string;
  origin?: Position;
  debris?: BreakDebris;
  /** Furnace intake; clients shatter the outline in danger-red with a smoke poof. */
  consumedBy?: 'furnace';
  /** A towed rock and the rock it was swung into broke together; both carry it. */
  cause?: 'smash';
  /**
   * The pilot whose shot, ram or cargo broke it, for a rock that died on its first hit as for one
   * worn down over many. Absent on a furnace intake, which no blow broke.
   */
  breakerId?: string;
}

/** What took part in a physical contact (`shared/physics/impact.ts`). */
export type ImpactBodyKind = 'rock' | 'cargo' | 'ship';

/**
 * One physical contact hard enough to see: where it landed, which way the
 * blow pointed (unit normal from the first body towards the second), the
 * normal impulse, and the larger speed change either body felt, which is what
 * a client scales sparks and shake by without knowing either mass.
 */
export interface ImpactEvent {
  position: Position;
  normal: Position;
  impulse: number;
  speed: number;
  kinds: [ImpactBodyKind, ImpactBodyKind];
  /** Towed cargo struck hard enough to shatter itself and what it hit: the big one. */
  smash?: true;
  /** A meteor burst on a hull: the second body is the meteor, which is gone. */
  meteor?: true;
}

/** A surge rock broke; nearby pilots draw its ring from these shared values. */
export interface SurgeRingEvent {
  ringId: string;
  asteroidId: string;
  origin: Position;
}

/**
 * A laser hit a durable deposit that survived it. Ordinary rocks report
 * `asteroidDestroy` instead, so a chip and a shatter never sound together.
 */
export interface AsteroidHitEvent {
  asteroidId: string;
  /** Where the blow landed: the point on the rim a laser struck. */
  position: Position;
  /** The deposit's mineral, so the chip rings with its own voice. */
  material?: AsteroidMaterial;
  /** Share of the deposit's health already lost (0..1), so chips climb toward the shatter. */
  wear?: number;
  /** Who landed the chip: the shooter hears it up front, everyone else a layer back. */
  shooterId: string;
}

/** A furnace a Scout lit with their own score. */
export interface CivicModule {
  id: string;
  builderName: string;
  /** Public pilot id of the Scout who paid. Absent on older unnamed furnaces. */
  builderId?: string;
}

/** Neutral wildlife; it never participates in combat damage or loot. */
export interface RolyPolyState {
  id: string;
  position: Position;
  velocity: Velocity;
  phase: 'walking' | 'curled' | 'rolling';
}

export interface ContourBridge {
  id: string;
  ownerId: string;
  from: Position;
  to: Position;
  source: ContourLockState;
  target: ContourLockState;
  charged: boolean;
  framesLeft: number;
}
export interface ServerGameState {
  cooperativeActive?: boolean;
  campaign?: CampaignSnapshot;
  /** Epoch milliseconds for client animation clocks. */
  serverTime: number;
  settlement: SettlementState;
  /** Furnaces the crew has lit, named for the Scout who paid. */
  civicModules: CivicModule[];
  /** Server-owned terrain predators, pursuit targets, and remaining health. */
  spiderField: SpiderFieldState;
  rolyPolys?: RolyPolyState[];
  contourBridges?: ContourBridge[];
  beltRecovery: import('./shared/asteroidBelt').BeltRecoveryWarning[];
  /** Shared explored minimap cells, encoded as a fixed-width hexadecimal bitset. */
  exploration: ExplorationTile[];
  /** Revealed landmarks and valuable drops, independent of local simulation visibility. */
  mapAssets: MapAsset[];
  entities: ServerEntityData[];
  asteroids: AsteroidData[];
  loot: LootData[];
  satellitePickups: SatellitePickupData[];
  /** Authoritative simulation tick this state was captured at; equals its frame's `tick`. */
  gameTime: number;
  isPaused: boolean;
  /** Same seed on every client → same contours and slope field. */
  terrainSeed: number;
}

export interface MapAsset {
  id: string;
  /** Snapshots call surviving point-cargo markers `wreckage`. */
  kind: 'furnace' | 'foundation' | 'wreckage' | 'satellite' | 'ship-remains' | 'nest-remains';
  position: Position;
  name: string;
}

/** Complete authoritative snapshot, including recovery state. */
export interface ServerGameSnapshot extends ServerGameState {
  playerProjectiles: PlayerProjectileState[];
}

/** Moving world DTO. Atlas segments have independent recovery within its envelope. */
export type LiveGameSnapshot = Omit<ServerGameSnapshot, 'exploration'>;

export interface ContourLockState {
  height: number;
  direction: 1 | -1;
}

export interface FurnaceTransit {
  sourceId: string;
  destinationId: string;
  startedAt: number;
  durationMs: number;
}

export type CrewAction =
  | { kind: 'revive'; targetId: string }
  | { kind: 'release' }
  | { kind: 'give-up' }
  | { kind: 'withdraw-supply' };
export interface RescueState {
  targetId: string;
  completesAt: number;
}

export type BotRole = 'worker';

export interface ServerEntityData {
  /** Server-controlled hull; omitted for human pilots. */
  botRole?: BotRole;
  /**
   * A new pilot the server has not saved yet (it has no progress). An
   * additive key, present only while it holds: a saved pilot's row omits it,
   * as every row from an older server, which saved every pilot, does.
   */
  unsaved?: true;
  downedUntil?: number | null;
  rescue?: RescueState | null;
  furnaceTransit?: FurnaceTransit | null;
  /** Stored spider silk, retained across flights. */
  silk?: number;
  /** Salvaged tools owned by this pilot, retained across flights. */
  equipment?: EquipmentId[];
  id: string;
  name: string;
  type: 'player';
  position: Position;
  velocity: Velocity;
  angle: number;
  exploding: boolean;
  thrusting: boolean;
  /** Omission means the pilot is not following a contour rail. */
  contourLock?: ContourLockState;
  color: string;
  cargo: number;
  /** Session cumulative accepted cargo deposits; independent of bank spending. */
  bankedCargo?: number;
  weaponChargeFrames?: number;
  navigationAssistFrames?: number;
  contourDraftFrames?: number;
  purchases: string[];
  score: number;
  health: number;
  maxHealth: number;

  mass: number;
  respawnTimer?: number;
  spawnProtectionTimer?: number;
  kitId?: ShipKitId;
  abilityCooldownFrames?: number;
  /** The whole length of the running recharge, whichever tool started it. */
  abilityRechargeFrames?: number;
  abilityActiveFrames?: number;
  /**
   * The last tool command (`toolSequence`) the server read from this pilot's socket, done or
   * refused: 0 before any. A row that names an older one than the pilot's page sent last holds
   * the timers from before it.
   */
  toolAck: number;

  harpoonTargetId?: string | null;
  harpoonLatchPos?: Position;
  /** The attached tow cable; null when none. Every snapshot-v4 row carries it. */
  towCable?: TowCable | null;
  utilityFlight?: UtilityFlight | null;
  /** Equipped Hauler utility. Omitted on other kits. Missing means tow cable. */
  haulerUtility?: HaulerUtilityId;
  /** Equipped Scout utility. Omitted on other kits. Missing means mineral scan. */
  scoutUtility?: ScoutUtilityId;
  /** Mounted ship modules (`shared/loadout.ts`). Every pilot row carries it. */
  loadout?: ShipLoadout;
  playerMotion?: PlayerMotionState;
}

/** Optional monotonic probe identity; bare heartbeat messages remain supported. */
export interface PingMessage {
  type: 'ping';
  probeId?: number;
}

type EmptyData = Record<string, never>;

/** Every frame the gameplay client sends on `/ws`; the server still decodes each as untrusted. */
export type WeaponChargeAction = 'start' | 'release' | 'cancel';

export type ClientWireMessage =
  | {
      type: 'join';
      id: string;
      data: {
        name: string;
        position: Position;
        kitId: ShipKitId;
        snapshotVersion: 4;
        asteroidInteractions: 1;
        explorationVersion: 1;
        cooperativeVersion?: 1;
        worldRemains?: 1;

        clientReleaseId: string;
        /** The browser's guest key; only a join answered with `sessionExpired` by an older server omits it. */
        resumeToken?: string;
        /** This page load's session id, which decides who holds the pilot. */
        pageSession: string;
        /** A join the player started (Enter Universe, Play here): it takes the pilot over. */
        takeover?: true;
        /**
         * The page holds this hull (a new pilot who has touched no control yet, or an open map),
         * so the server holds it from the moment it arrives, before the page's first pose.
         */
        overlayHold?: true;
      };
    }
  | { type: 'update'; data: PlayerUpdate }
  | {
      type: 'shoot';
      id: string;
      data: { laserStart: Position; laserDirection: Velocity; requestId: string };
    }
  | { type: 'snapshotAck'; data: SnapshotAcknowledgement }
  | { type: 'snapshotResync'; data: EmptyData | { atlas: 'reset' } }
  | { type: 'leave'; data: EmptyData }
  | { type: 'crewAction'; id: string; data: CrewAction }
  /**
   * `toolSequence` numbers every command that uses or changes the ship's tool, from 1 on each
   * joined socket; the pilot's row answers with the last one read (`toolAck`).
   */
  | { type: 'useAbility'; id: string; data: { toolSequence: number } }
  | { type: 'chargeWeapon'; id: string; data: { action: WeaponChargeAction } }
  | {
      type: 'setHaulerUtility';
      id: string;
      data: { utilityId: HaulerUtilityId; toolSequence: number };
    }
  | {
      type: 'setScoutUtility';
      id: string;
      data: { utilityId: ScoutUtilityId; toolSequence: number };
    }
  | { type: 'buyStoreItem'; id: string; data: { offerId: string } }
  | { type: 'setLoadout'; id: string; data: { loadout: ShipLoadout } }
  | { type: 'travelFurnace'; id: string; data: { destinationId: string } }
  | PingMessage;

/** Commands a pilot may send only after the server acknowledged its join. */
export type ClientGameplayMessage = Extract<
  ClientWireMessage,
  {
    type:
      | 'crewAction'
      | 'useAbility'
      | 'chargeWeapon'
      | 'setHaulerUtility'
      | 'setScoutUtility'
      | 'buyStoreItem'
      | 'setLoadout'
      | 'travelFurnace'
      | 'snapshotResync';
  }
>;

/** The commands that use or change the ship's tool. */
export type ClientToolMessage = Extract<
  ClientGameplayMessage,
  { type: 'useAbility' | 'setHaulerUtility' | 'setScoutUtility' }
>;

/** One newly accepted ship shot; snapshots remain silent on join/reconnect. */
export type PlayerShotFired = Pick<PlayerProjectileState, 'id' | 'ownerId' | 'position'> & {
  charged?: boolean;
};

/** One authoritative delivery, including the same full reward for each contributor. */
export interface FurnaceDelivery {
  furnaceId: string;
  asteroidId: string;
  position: Position;
  material: AsteroidMaterial;
  rewards: Array<{ playerId: string; playerName: string; points: number }>;
}

/** A sector of permanent shared map discoveries; 16 by 16 bits, hex encoded. */
export interface ExplorationTile {
  id: string;
  bits: string;
}

/** Additive campaign state. IDs are stable across sector sleep and server restart. */
export type CooperativeRecord =
  | { kind: 'supply'; id: string; availableValue: number; nextShipment: number }
  | {
      kind: 'hive';
      id: string;
      position: Position;
      frontier: 'initial' | 'expanded';
      queenHealth: number;
      /** Active simulation frames until the next birth; offline time never births children. */
      birthFramesLeft: number;
      clearedAt: number | null;
      sacs: number[];
      sacDeadline: number | null;
      sacsCompletedAt: number | null;
      restoredValue: number;
      contributors: string[];
      commissionedAt: number | null;
    }
  | {
      kind: 'downed';
      id: string;
      position: Position;
      deadline: number;
      cause: string;
    };

export interface CooperativeWorld {
  schemaVersion: 1;
  activated: boolean;
  records: CooperativeRecord[];
}

export interface HazardPhase {
  phase: 'quiet' | 'warning' | 'active';
  kind: 'swarm' | 'meteors';
  startsAt: number;
  endsAt: number;
}
export interface MeteorState {
  id: string;
  position: Position;
  velocity: Velocity;
}
export interface CampaignSnapshot {
  supplies: { id: string; value: number }[];
  hives: (Extract<CooperativeRecord, { kind: 'hive' }> & { shieldOpen: boolean })[];
  commissioned: string[];
  cleared: string[];
  hazard: HazardPhase;
  /** Falling rocks near this pilot; `velocity` is world units per 60 Hz tick and never changes. */
  meteors: MeteorState[];
}
/** Explicit JSON values crossing the debug-report boundary. */
export type DebugJsonValue =
  | null
  | boolean
  | number
  | string
  | DebugJsonValue[]
  | { [key: string]: DebugJsonValue };

export interface DebugDiagnosticSnapshot {
  state: { [key: string]: DebugJsonValue };
  recentLogs: string[];
}

export interface DebugReportSubmission {
  version: 1;
  id: string;
  receiptToken: string;
  description: string;
  submittedAt: string;
  diagnostics: DebugDiagnosticSnapshot;
}

export type DebugReportState = 'pending' | 'delivered' | 'blocked';

export interface DebugReportReceipt {
  id: string;
  state: DebugReportState;
}
