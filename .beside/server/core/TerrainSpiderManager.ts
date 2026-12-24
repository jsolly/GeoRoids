import { segmentCircleContact } from '../../shared/asteroidPhenomena';
import { FurnaceField } from '../../shared/furnaceField';
import { GLOWTOY } from '../../shared/glowtoy';
import { sampleGradient } from '../../shared/heightfield';
import { getTerrainField } from '../../shared/terrainField';
import { SPIDER, spiderHitRadius } from '../../shared/terrainSpider';
import { WORLD } from '../../shared/world';
import type { Position, SpiderFieldState, TerrainSpider } from '../../shared-types';
import { nearestRescueTow } from './spiderRescueTarget';
import type { SpiderResource } from './spiderResources';

interface SpiderActor {
  id: string;
  position: Position;
  health: number;
  exploding: boolean;
  respawnTimer?: number;
  spawnProtectionTimer?: number;
  radius: number;
  /** Reach of an active Mineral Scan; 0 or missing when not scanning. */
  scanReach?: number;
  cargo?: number;
}

interface SpiderAdvanceOptions {
  players: readonly SpiderActor[];
  nowFrame: number;
  towedIds?: ReadonlySet<string>;
  spiderTows?: readonly { ownerId: string; spiderId: string }[];
  releaseTow: (ownerId: string, spiderId: string) => void;
  resources: (players: readonly SpiderActor[]) => readonly SpiderResource[];
  resource: (id: string, home: Position) => SpiderResource | undefined;
  onNestCreated: (nest: SpiderFieldState['nests'][number]) => void;
  lightSources?: readonly Position[];
}

export interface SpiderAttack {
  spiderId: string;
  targetId: string;
  attackerId: 'spider';
}

interface SpiderTow {
  owner: SpiderActor;
  friend: RuntimeSpider;
}

interface SpiderBodyHit {
  kind: 'spider';
  spiderId: string;
  distance: number;
  point: Position;
}

type Territory =
  | { kind: 'roaming' }
  | {
      kind: 'guard';
      nestId: string;
      home: Position;
      activity: 'patrolling' | 'returning';
      chaseUntil: number;
    };

interface RuntimeSpider extends TerrainSpider {
  readonly kind: 'spider';
  size: number;
  velocity: Position;
  silkBursts: number;
  displaced: boolean;
  biteReadyAt: number;
  rescuing: boolean;
  territory: Territory;
}

interface SpiderNest {
  resourceId: string;
  home: Position;
  guards: RuntimeSpider[];
}

function nestCell(position: Position): string {
  const x = Math.floor(position.x / SPIDER.NEST_SPACING);
  const y = Math.floor(position.y / SPIDER.NEST_SPACING);
  return `${x},${y}`;
}

const SPAWN_ATTEMPTS = 32;
const POSITION_EPSILON = 1e-6;

function copyPosition(position: Position): Position {
  return { x: position.x, y: position.y };
}

function copySpider(spider: TerrainSpider): TerrainSpider {
  return {
    id: spider.id,
    position: copyPosition(spider.position),
    angle: spider.angle,
    health: spider.health,
    maxHealth: spider.maxHealth,
    phase: spider.phase,
    targetId: spider.targetId,
    shudderFrames: spider.shudderFrames ?? 0,
    ...(spider.probe ? { probe: { ...spider.probe } } : {}),
  };
}

function distanceBetween(a: Position, b: Position): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function normalizeAngle(angle: number): number {
  const fullTurn = Math.PI * 2;
  const wrapped = angle % fullTurn;
  return wrapped < 0 ? wrapped + fullTurn : wrapped;
}

function signedAngleDifference(target: number, current: number): number {
  const fullTurn = Math.PI * 2;
  let difference = (target - current) % fullTurn;
  if (difference > Math.PI) {
    difference -= fullTurn;
  } else if (difference < -Math.PI) {
    difference += fullTurn;
  }
  return difference;
}

function liveActor(actor: SpiderActor): boolean {
  return (
    Number.isFinite(actor.position.x) &&
    Number.isFinite(actor.position.y) &&
    actor.health > 0 &&
    !actor.exploding &&
    actor.respawnTimer === undefined
  );
}

/** Server-owned terrain predators and swept laser interactions. */
export class TerrainSpiderManager {
  private readonly spiders = new Map<string, RuntimeSpider>();
  private spiderSequence = 0;
  private nextSpawnFrame: number | null = null;
  private nextNestFrame = 0;
  private nextRescueFrame: number | null = null;
  private nowFrame = 0;
  private readonly nests = new Map<string, SpiderNest>();
  private nestMarkers: SpiderFieldState['nests'] = [];
  private spawnTargetIndex = 0;
  private readonly reservedSpiders = new Set<string>();
  private populationLimit: number = SPIDER.MAX_ACTIVE;
  private totalLimit: number = SPIDER.MAX_ACTIVE;

  public constructor(
    /** The world's seeded draw. */
    private readonly random: () => number,
    private readonly furnaces = new FurnaceField(),
    private readonly onNestCleared?: (position: Position) => void
  ) {}

  public snapshot(): SpiderFieldState {
    return {
      spiders: [...this.spiders.values()].sort((a, b) => a.id.localeCompare(b.id)).map(copySpider),
      // Rebuilt with the resource refresh; snapshots never scan dormant nest history.
      nests: this.nestMarkers,
    };
  }

  public isAttackActive(attack: SpiderAttack): boolean {
    const spider = this.spiders.get(attack.spiderId);
    return spider?.phase === 'hunting' && !spider.rescuing && spider.targetId === attack.targetId;
  }

  /** Pause population without forgetting cleared or wounded territories. */
  public suspend(): void {
    this.removeDistantBodies([]);
    this.nextSpawnFrame = null;
    this.nextRescueFrame = null;
    this.nextNestFrame = 0;
  }

  public clear(): void {
    this.populationLimit = SPIDER.MAX_ACTIVE;
    this.totalLimit = SPIDER.MAX_ACTIVE;
    this.spiders.clear();
    this.reservedSpiders.clear();
    this.nextSpawnFrame = null;
    this.nextRescueFrame = null;
    this.nextNestFrame = 0;
    this.nests.clear();
    this.nestMarkers = [];
    this.spawnTargetIndex = 0;
  }

  /** Deterministic arrangement hook used by server scenarios and diagnostics. */
  public spawnSpider(position: Position, angle = 0, reserved = false): TerrainSpider | null {
    if (
      this.spiders.size >= this.totalLimit ||
      (!reserved && this.ordinaryCount() >= this.populationLimit) ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y) ||
      !Number.isFinite(angle) ||
      Math.hypot(position.x, position.y) > WORLD.radius - SPIDER.WORLD_INSET
    ) {
      return null;
    }
    const id = `spider-${++this.spiderSequence}`;
    const spider: RuntimeSpider = {
      id,
      position: copyPosition(position),
      angle: normalizeAngle(angle),
      health: SPIDER.MAX_HEALTH,
      maxHealth: SPIDER.MAX_HEALTH,
      phase: 'scuttling',
      targetId: null,
      kind: 'spider',
      size: spiderHitRadius(id),
      velocity: { x: 0, y: 0 },
      silkBursts: SPIDER.SILK_BURSTS,
      displaced: false,
      biteReadyAt: 0,
      rescuing: false,
      territory: { kind: 'roaming' },
    };
    this.spiders.set(spider.id, spider);
    if (reserved) {
      this.reservedSpiders.add(spider.id);
    }
    return copySpider(spider);
  }

  public ordinaryCount(): number {
    return this.spiders.size - this.reservedSpiders.size;
  }

  public setPopulationLimit(ordinary: number, total: number): void {
    this.populationLimit = Math.max(0, ordinary);
    this.totalLimit = Math.max(this.populationLimit, total);
    for (const id of [...this.spiders.keys()].reverse()) {
      if (this.ordinaryCount() <= this.populationLimit) {
        break;
      }
      if (!this.reservedSpiders.has(id)) {
        this.removeSpider(id);
      }
    }
    while (this.spiders.size > this.totalLimit) {
      const id = [...this.spiders.keys()].pop();
      if (!id) {
        break;
      }
      this.removeSpider(id);
    }
  }

  public getBody(id: string): RuntimeSpider | undefined {
    return this.spiders.get(id);
  }

  public getBodies(): readonly RuntimeSpider[] {
    return [...this.spiders.values()];
  }

  /** Tapping agitates the living spider without reducing its health. */
  public provoke(id: string, targetId: string): void {
    const spider = this.spiders.get(id);
    if (!spider) {
      return;
    }
    spider.phase = 'hunting';
    spider.targetId = targetId;
    spider.shudderFrames = SPIDER.SHUDDER_FRAMES;
    if (spider.territory.kind === 'guard') {
      spider.territory.activity = 'patrolling';
      spider.territory.chaseUntil = this.nowFrame + SPIDER.NEST_CHASE_FRAMES;
    }
  }

  /** A spider has a finite silk reserve; repeated latches cannot farm infinite drops. */
  public extractSilk(id: string, targetId: string): boolean {
    this.provoke(id, targetId);
    const spider = this.spiders.get(id);
    if (!spider || spider.silkBursts <= 0) {
      return false;
    }
    spider.silkBursts -= 1;
    return true;
  }

  /** Remove a spider and invalidate its pending attacks. */
  public removeSpider(spiderId: string): boolean {
    const spider = this.spiders.get(spiderId);
    if (spider?.territory.kind === 'guard') {
      const nest = this.nests.get(spider.territory.nestId);
      if (nest) {
        nest.guards = nest.guards.filter((guard) => guard.id !== spiderId);
        if (nest.guards.length === 0) {
          this.onNestCleared?.(copyPosition(nest.home));
          const nestId = spider.territory.nestId;
          this.nestMarkers = this.nestMarkers.filter((marker) => marker.id !== nestId);
        }
      }
    }
    return this.removeLiveBody(spiderId);
  }

  private removeLiveBody(spiderId: string): boolean {
    this.reservedSpiders.delete(spiderId);
    return this.spiders.delete(spiderId);
  }

  /**
   * Advance the predator state and return bite intents. Damage is deliberately
   * applied by GameEngine so protection, death, regen, and combat broadcasts
   * continue through the one authoritative ship damage path.
   */
  public advance(options: SpiderAdvanceOptions): SpiderAttack[] {
    const nowFrame = Number.isFinite(options.nowFrame) ? options.nowFrame : 0;
    this.nowFrame = nowFrame;
    const players = options.players
      .filter(liveActor)
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id));
    const playerById = new Map(players.map((player) => [player.id, player]));

    for (const spider of this.spiders.values()) {
      spider.shudderFrames = Math.max(0, (spider.shudderFrames ?? 0) - 1);
      if (options.towedIds?.has(spider.id) === true) {
        spider.displaced = true;
      }
    }
    this.repelProtectedSpiders();
    this.removeDistantBodies(players);
    if (players.length > 0 && nowFrame >= this.nextNestFrame) {
      this.updateNests(
        options.resources(players),
        players,
        options.resource,
        options.onNestCreated
      );
      this.nextNestFrame = nowFrame + 60;
    }
    if (this.nextSpawnFrame === null) {
      this.scheduleRoamer(nowFrame);
    }

    const tows: SpiderTow[] = [];
    for (const tow of options.spiderTows ?? []) {
      const owner = playerById.get(tow.ownerId);
      const friend = this.spiders.get(tow.spiderId);
      if (
        owner != null &&
        friend &&
        friend.health > 0 &&
        options.towedIds?.has(friend.id) === true
      ) {
        tows.push({ owner, friend });
      }
    }
    if (tows.length > 0 && this.nextRescueFrame === null) {
      this.nextRescueFrame = nowFrame + SPIDER.RESCUE_SPAWN_INTERVAL_FRAMES;
    }
    const attacks: SpiderAttack[] = [];
    for (const spider of [...this.spiders.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (options.towedIds?.has(spider.id) === true) {
        const start = copyPosition(spider.position);
        spider.position = this.containPosition({
          x: start.x + spider.velocity.x,
          y: start.y + spider.velocity.y,
        });
        this.biteWhileTowed(spider, players, nowFrame, attacks);
        continue;
      }
      spider.velocity.x = 0;
      spider.velocity.y = 0;
      if (spider.displaced) {
        if (this.retreatFromProtection(spider)) {
          continue;
        }
        spider.displaced = false;
      }
      this.advanceSpider(
        spider,
        players,
        playerById,
        nowFrame,
        attacks,
        tows,
        options.releaseTow,
        options.lightSources
      );
    }

    const rescueOwners = tows
      .filter(({ owner, friend }) => this.canRescue(owner, friend))
      .map(({ owner }) => owner);
    if (rescueOwners.length > 0 && nowFrame >= (this.nextRescueFrame ?? Infinity)) {
      const roamers = [...this.spiders.values()].filter(
        (spider) => spider.territory.kind === 'roaming'
      );
      if (roamers.length < SPIDER.MAX_RESCUE_ROAMERS) {
        this.spawnNearPlayers(rescueOwners, players);
      }
      // A global deadline survives release/re-latch and failed spawn attempts.
      this.nextRescueFrame = nowFrame + SPIDER.RESCUE_SPAWN_INTERVAL_FRAMES;
    }

    // A nest encounter also buys a full quiet interval before another ambush.
    if ([...this.spiders.values()].some((spider) => spider.phase === 'hunting')) {
      this.nextSpawnFrame = Math.max(
        this.nextSpawnFrame ?? 0,
        nowFrame + SPIDER.SPAWN_INTERVAL_FRAMES
      );
    }
    if (players.length > 0 && nowFrame >= (this.nextSpawnFrame ?? 0)) {
      const roamers = [...this.spiders.values()].filter(
        (spider) => spider.territory.kind === 'roaming'
      );
      if (roamers.length < SPIDER.MAX_ROAMERS && this.ordinaryCount() < this.populationLimit) {
        this.spawnNearPlayers(players);
      }
      // Failed attempts consume the interval too; never retry spawning every frame.
      this.scheduleRoamer(nowFrame);
    }
    return attacks;
  }

  /** Find the first spider body crossed by a swept laser segment. */
  public findLaserHit(start: Position, end: Position): SpiderBodyHit | null {
    const candidates: SpiderBodyHit[] = [];
    for (const spider of this.spiders.values()) {
      const fraction = segmentCircleContact(
        start,
        end,
        spider.position,
        spiderHitRadius(spider.id)
      );
      if (fraction === undefined) {
        continue;
      }
      candidates.push({
        kind: 'spider',
        spiderId: spider.id,
        distance: fraction * Math.hypot(end.x - start.x, end.y - start.y),
        point: {
          x: start.x + (end.x - start.x) * fraction,
          y: start.y + (end.y - start.y) * fraction,
        },
      });
    }
    return (
      candidates.sort(
        (a, b) => a.distance - b.distance || a.spiderId.localeCompare(b.spiderId)
      )[0] ?? null
    );
  }

  /** Apply damage only after this body wins the ordinary swept hit ordering. */
  public resolveLaserHit(start: Position, end: Position, damage: number): SpiderBodyHit | null {
    const hit = this.findLaserHit(start, end);
    if (!hit) {
      return null;
    }
    const spider = this.spiders.get(hit.spiderId);
    if (spider) {
      this.nextSpawnFrame = Math.max(
        this.nextSpawnFrame ?? 0,
        this.nowFrame + SPIDER.SPAWN_INTERVAL_FRAMES
      );
      spider.health = Math.max(0, spider.health - damage);
      if (spider.health === 0) {
        this.removeSpider(spider.id);
      }
    }
    return hit;
  }

  /** Keep untowed spiders outside ordinary protected areas. */
  private repelProtectedSpiders(): void {
    for (const spider of this.spiders.values()) {
      if (!spider.displaced && !this.canOccupy(spider.position, spider.size)) {
        this.retreatFromProtection(spider);
      }
    }
  }

  private removeDistantBodies(players: readonly SpiderActor[]): void {
    for (const spider of [...this.spiders.values()]) {
      const origin =
        spider.territory.kind === 'guard' && !spider.displaced
          ? spider.territory.home
          : spider.position;
      const nearest = players.reduce(
        (distance, player) => Math.min(distance, distanceBetween(origin, player.position)),
        Number.POSITIVE_INFINITY
      );
      const limit =
        spider.territory.kind === 'guard' ? SPIDER.NEST_WAKE_DISTANCE : SPIDER.DESPAWN_DISTANCE;
      if (nearest > limit && !spider.probe) {
        // Sleeping guards retain their health and identity. Death uses removeSpider.
        this.removeLiveBody(spider.id);
        spider.targetId = null;
        spider.phase = 'scuttling';
        if (spider.territory.kind === 'guard') {
          spider.territory.activity = 'returning';
        }
      }
    }
  }

  private scheduleRoamer(nowFrame: number): void {
    this.nextSpawnFrame =
      nowFrame +
      SPIDER.SPAWN_INTERVAL_FRAMES +
      Math.floor(this.random() * (SPIDER.SPAWN_INTERVAL_MAX_FRAMES - SPIDER.SPAWN_INTERVAL_FRAMES));
  }

  private updateNests(
    resources: readonly SpiderResource[],
    players: readonly SpiderActor[],
    resolveResource: SpiderAdvanceOptions['resource'],
    onNestCreated: SpiderAdvanceOptions['onNestCreated']
  ): void {
    const candidates = new Map<string, SpiderResource>();
    for (const resource of resources) {
      const cell = nestCell(resource.position);
      if (
        this.nests.has(cell) ||
        !this.canOccupy(resource.position, SPIDER.NEST_PATROL_RADIUS + SPIDER.HIT_RADIUS) ||
        !players.some(
          (player) =>
            distanceBetween(player.position, resource.position) <= SPIDER.NEST_WAKE_DISTANCE
        ) ||
        players.some(
          (player) =>
            distanceBetween(player.position, resource.position) < SPIDER.NEST_SPAWN_SAFE_RADIUS
        )
      ) {
        continue;
      }
      const previous = candidates.get(cell);
      if (
        !previous ||
        resource.value > previous.value ||
        (resource.value === previous.value && resource.id.localeCompare(previous.id) < 0)
      ) {
        candidates.set(cell, resource);
      }
    }
    const observedResources = new Map<string, SpiderResource>();
    const observeAnchor = (cell: string, resourceId: string, position: Position): void => {
      const resource = resolveResource(resourceId, position);
      if (resource) {
        observedResources.set(cell, { ...resource, position: copyPosition(resource.position) });
      }
    };
    // Reward callbacks may evict an anchor; this refresh observes the earlier resource state.
    for (const [cell, nest] of this.nests) {
      observeAnchor(cell, nest.resourceId, nest.home);
    }
    for (const [cell, resource] of candidates) {
      observeAnchor(cell, resource.id, resource.position);
    }
    for (const [id, resource] of candidates) {
      const count = SPIDER.NEST_GUARDS;
      if (this.ordinaryCount() + count > this.populationLimit) {
        continue;
      }
      const home = copyPosition(resource.position);
      const positions = Array.from({ length: count }, (_, index) => {
        const angle = (index * Math.PI * 2) / count;
        return {
          x: home.x + Math.cos(angle) * SPIDER.NEST_PATROL_RADIUS * 0.6,
          y: home.y + Math.sin(angle) * SPIDER.NEST_PATROL_RADIUS * 0.6,
        };
      });
      if (!positions.every((position) => this.canOccupy(position, SPIDER.HIT_RADIUS))) {
        continue;
      }
      const nest: SpiderNest = { resourceId: resource.id, home, guards: [] };
      this.nests.set(id, nest);
      for (const position of positions) {
        const spawned = this.spawnSpider(position);
        const guard = spawned ? this.spiders.get(spawned.id) : undefined;
        if (guard) {
          guard.territory = {
            kind: 'guard',
            nestId: id,
            home,
            activity: 'patrolling',
            chaseUntil: 0,
          };
          nest.guards.push(guard);
        }
      }
      onNestCreated({
        id,
        resourceId: resource.id,
        position: copyPosition(home),
        cleared: false,
      });
    }
    const markers: SpiderFieldState['nests'] = [];
    // At most one nest per 5,000-unit cell (576 cells across this world).
    // Check only those known homes once a second, never scan dormant sectors.
    for (const [id, nest] of this.nests) {
      const resource = observedResources.get(id);
      if (
        nest.guards.length > 0 &&
        resource &&
        distanceBetween(nest.home, resource.position) <= POSITION_EPSILON
      ) {
        markers.push({
          id,
          resourceId: nest.resourceId,
          position: copyPosition(nest.home),
          cleared: nest.guards.length === 0,
        });
      }
    }
    this.nestMarkers = markers.sort((a, b) => a.id.localeCompare(b.id));
    // Constant-size neighborhood lookup per pilot, never a scan of the saved world.
    for (const player of players) {
      const x = Math.floor(player.position.x / SPIDER.NEST_SPACING);
      const y = Math.floor(player.position.y / SPIDER.NEST_SPACING);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const nest = this.nests.get(`${x + dx},${y + dy}`);
          if (!nest || distanceBetween(nest.home, player.position) > SPIDER.NEST_WAKE_DISTANCE) {
            continue;
          }
          for (const guard of nest.guards) {
            if (this.ordinaryCount() >= this.populationLimit) {
              break;
            }
            if (
              !this.spiders.has(guard.id) &&
              players.some(
                (other) =>
                  distanceBetween(other.position, guard.position) < SPIDER.NEST_SPAWN_SAFE_RADIUS
              )
            ) {
              continue;
            }
            this.spiders.set(guard.id, guard);
          }
        }
      }
    }
  }

  private advanceSpider(
    spider: RuntimeSpider,
    players: readonly SpiderActor[],
    playerById: ReadonlyMap<string, SpiderActor>,
    nowFrame: number,
    attacks: SpiderAttack[],
    tows: SpiderTow[],
    releaseTow: SpiderAdvanceOptions['releaseTow'],
    lightSources: SpiderAdvanceOptions['lightSources']
  ): void {
    spider.rescuing = false;
    const scanner = players
      .filter(
        (player) =>
          (player.scanReach ?? 0) > 0 &&
          distanceBetween(player.position, spider.position) <= (player.scanReach ?? 0)
      )
      .sort(
        (a, b) =>
          distanceBetween(a.position, spider.position) -
          distanceBetween(b.position, spider.position)
      )[0];
    if (scanner) {
      this.fleeFrom(spider, scanner.position);
      return;
    }
    const territory = spider.territory;
    const target =
      spider.targetId != null && spider.targetId !== ''
        ? playerById.get(spider.targetId)
        : undefined;
    if (target && !this.canOccupy(target.position, target.radius)) {
      // Shelter overrides an existing chase before it can move or bite.
      if (territory.kind === 'guard') {
        territory.activity = 'returning';
      }
      this.fleeFrom(spider, target.position);
      return;
    }
    if (territory.kind === 'guard') {
      if (
        spider.phase === 'hunting' &&
        (nowFrame >= territory.chaseUntil ||
          distanceBetween(spider.position, territory.home) > SPIDER.NEST_LEASH_DISTANCE)
      ) {
        territory.activity = 'returning';
      }
      if (territory.activity === 'returning') {
        spider.phase = 'scuttling';
        spider.targetId = null;
        this.returnHome(spider, territory);
        return;
      }
    }
    if (this.rescueFriend(spider, tows, nowFrame, releaseTow)) {
      return;
    }
    if (spider.phase !== 'hunting') {
      const nextTarget = this.findHuntTarget(spider, players);
      if (nextTarget) {
        spider.targetId = nextTarget.id;
        spider.phase = 'hunting';
        if (territory.kind === 'guard') {
          territory.chaseUntil = nowFrame + SPIDER.NEST_CHASE_FRAMES;
        }
        return;
      }
    }

    if (spider.phase === 'scuttling') {
      if (
        territory.kind === 'guard' &&
        distanceBetween(spider.position, territory.home) >= SPIDER.NEST_PATROL_RADIUS
      ) {
        territory.activity = 'returning';
        this.returnHome(spider, territory);
      } else {
        const light =
          territory.kind === 'roaming'
            ? lightSources
                ?.filter(
                  (position) =>
                    this.canOccupy(position, spider.size) &&
                    distanceBetween(spider.position, position) < GLOWTOY.attractionRadius
                )
                .sort(
                  (a, b) =>
                    distanceBetween(spider.position, a) - distanceBetween(spider.position, b)
                )[0]
            : undefined;
        if (light) {
          const angle = Math.atan2(light.y - spider.position.y, light.x - spider.position.x);
          const next = {
            x: spider.position.x + Math.cos(angle),
            y: spider.position.y + Math.sin(angle),
          };
          if (this.canOccupy(next, spider.size)) {
            spider.position = next;
            spider.angle = angle;
            spider.velocity = { x: Math.cos(angle), y: Math.sin(angle) };
          }
        } else {
          this.scuttle(spider);
        }
      }
      return;
    }

    if (
      !target ||
      (territory.kind === 'guard' &&
        distanceBetween(target.position, territory.home) > SPIDER.NEST_LEASH_DISTANCE) ||
      distanceBetween(target.position, spider.position) > SPIDER.HUNT_RELEASE_DISTANCE
    ) {
      spider.targetId = null;
      spider.phase = 'scuttling';
      if (territory.kind === 'guard') {
        territory.activity = 'returning';
      }
      return;
    }

    const dx = target.position.x - spider.position.x;
    const dy = target.position.y - spider.position.y;
    const distance = Math.hypot(dx, dy);
    if (distance > POSITION_EPSILON) {
      spider.angle = normalizeAngle(Math.atan2(dy, dx));
      const stride = Math.min(SPIDER.HUNT_SPEED, Math.max(0, distance - SPIDER.BITE_DISTANCE));
      const next = this.containPosition({
        x: spider.position.x + (dx / distance) * stride,
        y: spider.position.y + (dy / distance) * stride,
      });
      if (!this.canOccupy(next, spider.size)) {
        spider.targetId = null;
        spider.phase = 'scuttling';
        return;
      }
      spider.position = next;
    }
    this.bite(spider, target, nowFrame, attacks);
  }

  /** A tow restrains movement, but ships within reach can still be bitten. */
  private biteWhileTowed(
    spider: RuntimeSpider,
    players: readonly SpiderActor[],
    nowFrame: number,
    attacks: SpiderAttack[]
  ): void {
    spider.rescuing = false;
    spider.phase = 'scuttling';
    spider.targetId = null;
    if (
      !this.canOccupy(spider.position, spider.size) ||
      players.some(
        (player) =>
          (player.scanReach ?? 0) > 0 &&
          distanceBetween(player.position, spider.position) <= (player.scanReach ?? 0)
      )
    ) {
      return;
    }
    const target = players
      .filter(
        (player) =>
          this.canOccupy(player.position, player.radius) &&
          distanceBetween(player.position, spider.position) <=
            SPIDER.BITE_DISTANCE + POSITION_EPSILON
      )
      .sort(
        (a, b) =>
          (b.cargo ?? 0) - (a.cargo ?? 0) ||
          distanceBetween(a.position, spider.position) -
            distanceBetween(b.position, spider.position) ||
          a.id.localeCompare(b.id)
      )[0];
    if (!target) {
      return;
    }
    spider.phase = 'hunting';
    spider.targetId = target.id;
    spider.angle = normalizeAngle(
      Math.atan2(target.position.y - spider.position.y, target.position.x - spider.position.x)
    );
    this.bite(spider, target, nowFrame, attacks);
  }

  private bite(
    spider: RuntimeSpider,
    target: SpiderActor,
    nowFrame: number,
    attacks: SpiderAttack[]
  ): void {
    if (
      distanceBetween(spider.position, target.position) <=
        SPIDER.BITE_DISTANCE + POSITION_EPSILON &&
      nowFrame >= spider.biteReadyAt
    ) {
      attacks.push({ spiderId: spider.id, targetId: target.id, attackerId: 'spider' });
      spider.biteReadyAt = nowFrame + SPIDER.BITE_COOLDOWN_FRAMES;
    }
  }

  private canRescue(owner: SpiderActor, friend: RuntimeSpider): boolean {
    return (
      this.spiders.has(friend.id) &&
      friend.health > 0 &&
      this.canOccupy(owner.position, owner.radius) &&
      this.canOccupy(friend.position, friend.size)
    );
  }

  private rescueFriend(
    spider: RuntimeSpider,
    tows: SpiderTow[],
    nowFrame: number,
    releaseTow: SpiderAdvanceOptions['releaseTow']
  ): boolean {
    const rescue = nearestRescueTow(
      spider.position,
      tows.filter((tow) => tow.friend.id !== spider.id && this.canRescue(tow.owner, tow.friend)),
      spider.territory.kind === 'guard' ? spider.territory.home : undefined
    );
    if (!rescue) {
      return false;
    }
    const { tow: chosenTow, point, distance } = rescue;
    const stride = Math.min(SPIDER.HUNT_SPEED, Math.max(0, distance - SPIDER.BITE_DISTANCE));
    const angle = Math.atan2(point.y - spider.position.y, point.x - spider.position.x);
    const next = {
      x: spider.position.x + Math.cos(angle) * stride,
      y: spider.position.y + Math.sin(angle) * stride,
    };
    if (!this.canOccupy(next, spider.size)) {
      return false;
    }
    if (spider.territory.kind === 'guard' && spider.phase !== 'hunting') {
      spider.territory.chaseUntil = nowFrame + SPIDER.NEST_CHASE_FRAMES;
    }
    spider.phase = 'hunting';
    spider.targetId = chosenTow.owner.id;
    spider.rescuing = true;
    spider.angle = normalizeAngle(angle);
    spider.position = next;
    if (
      distanceBetween(next, point) <= SPIDER.BITE_DISTANCE + POSITION_EPSILON &&
      nowFrame >= spider.biteReadyAt
    ) {
      releaseTow(chosenTow.owner.id, chosenTow.friend.id);
      tows.splice(tows.indexOf(chosenTow), 1);
      spider.biteReadyAt = nowFrame + SPIDER.BITE_COOLDOWN_FRAMES;
      spider.shudderFrames = SPIDER.SHUDDER_FRAMES;
      spider.phase = 'scuttling';
      spider.targetId = null;
    }
    return true;
  }

  private fleeFrom(spider: RuntimeSpider, origin: Position): void {
    spider.phase = 'scuttling';
    spider.targetId = null;
    const away =
      distanceBetween(spider.position, origin) > POSITION_EPSILON
        ? Math.atan2(spider.position.y - origin.y, spider.position.x - origin.x)
        : spider.angle;
    // A blocked exit may slide along a sector or world edge, but never toward the source of protection.
    for (const turn of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2]) {
      const angle = away + turn;
      const next = {
        x: spider.position.x + Math.cos(angle) * SPIDER.HUNT_SPEED,
        y: spider.position.y + Math.sin(angle) * SPIDER.HUNT_SPEED,
      };
      if (this.canOccupy(next, spider.size)) {
        spider.angle = normalizeAngle(angle);
        spider.position = next;
        break;
      }
    }
  }

  /** Released cargo walks out of safe areas instead of freezing or attacking inside them. */
  private retreatFromProtection(spider: RuntimeSpider): boolean {
    const furnace = this.furnaces
      .nearby(spider.position, SPIDER.FURNACE_SAFE_RADIUS + spider.size)
      .find(
        (site) =>
          distanceBetween(spider.position, site.position) < SPIDER.FURNACE_SAFE_RADIUS + spider.size
      );
    const inStarter =
      Math.hypot(spider.position.x, spider.position.y) < SPIDER.STARTER_SAFE_RADIUS + spider.size;
    const origin = inStarter ? { x: 0, y: 0 } : furnace?.position;
    if (!origin) {
      return false;
    }
    const angle = Math.atan2(spider.position.y - origin.y, spider.position.x - origin.x);
    const next = {
      x: spider.position.x + Math.cos(angle) * SPIDER.SCUTTLE_SPEED,
      y: spider.position.y + Math.sin(angle) * SPIDER.SCUTTLE_SPEED,
    };
    spider.phase = 'scuttling';
    spider.targetId = null;
    spider.angle = angle;
    spider.position = next;
    return true;
  }

  private returnHome(
    spider: RuntimeSpider,
    territory: Extract<Territory, { kind: 'guard' }>
  ): void {
    const distance = distanceBetween(spider.position, territory.home);
    if (distance <= SPIDER.NEST_PATROL_RADIUS * 0.5) {
      territory.activity = 'patrolling';
      return;
    }
    const angle = Math.atan2(
      territory.home.y - spider.position.y,
      territory.home.x - spider.position.x
    );
    const stride = Math.min(SPIDER.SCUTTLE_SPEED, distance);
    const next = {
      x: spider.position.x + Math.cos(angle) * stride,
      y: spider.position.y + Math.sin(angle) * stride,
    };
    if (this.canOccupy(next, spider.size)) {
      spider.angle = normalizeAngle(angle);
      spider.position = next;
    }
  }

  private scuttle(spider: RuntimeSpider): void {
    const gradient = sampleGradient(getTerrainField(), spider.position.x, spider.position.y);
    const gradientMagnitude = Math.hypot(gradient.x, gradient.y);
    if (gradientMagnitude > 1e-6) {
      const tangent = Math.atan2(gradient.x, -gradient.y);
      const opposite = tangent + Math.PI;
      const tangentTarget =
        Math.abs(signedAngleDifference(tangent, spider.angle)) <=
        Math.abs(signedAngleDifference(opposite, spider.angle))
          ? tangent
          : opposite;
      const turn = signedAngleDifference(tangentTarget, spider.angle);
      spider.angle = normalizeAngle(
        spider.angle + Math.max(-SPIDER.TURN_RATE, Math.min(SPIDER.TURN_RATE, turn))
      );
    }
    spider.angle = normalizeAngle(spider.angle + (this.random() - 0.5) * SPIDER.TURN_RATE * 0.5);
    const next = this.containPosition({
      x: spider.position.x + Math.cos(spider.angle) * SPIDER.SCUTTLE_SPEED,
      y: spider.position.y + Math.sin(spider.angle) * SPIDER.SCUTTLE_SPEED,
    });
    if (!this.canOccupy(next, spider.size)) {
      spider.angle = normalizeAngle(spider.angle + Math.PI);
      return;
    }
    spider.position = next;
  }

  private findHuntTarget(
    spider: RuntimeSpider,
    players: readonly SpiderActor[]
  ): SpiderActor | undefined {
    return players
      .filter(
        (player) =>
          this.canOccupy(player.position, player.radius) &&
          distanceBetween(player.position, spider.position) <=
            (spider.territory.kind === 'guard'
              ? SPIDER.NEST_ACQUIRE_DISTANCE
              : SPIDER.HUNT_ACQUIRE_DISTANCE) &&
          (spider.territory.kind !== 'guard' ||
            distanceBetween(player.position, spider.territory.home) <= SPIDER.NEST_LEASH_DISTANCE)
      )
      .sort(
        (a, b) =>
          (b.cargo ?? 0) - (a.cargo ?? 0) ||
          distanceBetween(a.position, spider.position) -
            distanceBetween(b.position, spider.position) ||
          a.id.localeCompare(b.id)
      )[0];
  }

  private canOccupy(position: Position, radius: number): boolean {
    return (
      Number.isFinite(position.x) &&
      Number.isFinite(position.y) &&
      Math.hypot(position.x, position.y) <= WORLD.radius - SPIDER.WORLD_INSET &&
      Math.hypot(position.x, position.y) >= SPIDER.STARTER_SAFE_RADIUS + radius &&
      !this.furnaces
        .nearby(position, SPIDER.FURNACE_SAFE_RADIUS + radius)
        .some(
          (furnace) =>
            distanceBetween(position, furnace.position) < SPIDER.FURNACE_SAFE_RADIUS + radius
        )
    );
  }

  private spawnNearPlayers(players: readonly SpiderActor[], allPlayers = players): boolean {
    for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
      const player = players[(this.spawnTargetIndex + attempt) % players.length];
      if (!player || !this.canOccupy(player.position, player.radius)) {
        continue;
      }
      const angle = this.random() * Math.PI * 2;
      const distance =
        SPIDER.SPAWN_RADIUS_MIN +
        Math.max(0, Math.min(1, this.random())) *
          (SPIDER.SPAWN_RADIUS_MAX - SPIDER.SPAWN_RADIUS_MIN);
      const position = {
        x: player.position.x + Math.cos(angle) * distance,
        y: player.position.y + Math.sin(angle) * distance,
      };
      if (!this.validSpawn(position, allPlayers)) {
        continue;
      }
      const spawned = this.spawnSpider(position, angle);
      if (spawned) {
        const roamer = this.spiders.get(spawned.id);
        if (roamer) {
          roamer.phase = 'hunting';
          roamer.targetId = player.id;
        }
        this.spawnTargetIndex = (this.spawnTargetIndex + 1) % players.length;
      }
      return spawned !== null;
    }
    return false;
  }

  private validSpawn(position: Position, players: readonly SpiderActor[]): boolean {
    return (
      this.canOccupy(position, SPIDER.HIT_RADIUS) &&
      !players.some(
        (player) => distanceBetween(position, player.position) < SPIDER.NEST_SPAWN_SAFE_RADIUS
      )
    );
  }

  private containPosition(position: Position): Position {
    const distance = Math.hypot(position.x, position.y);
    const limit = WORLD.radius - SPIDER.WORLD_INSET;
    if (distance <= limit || distance <= POSITION_EPSILON) {
      return position;
    }
    const scale = limit / distance;
    return { x: position.x * scale, y: position.y * scale };
  }
}
