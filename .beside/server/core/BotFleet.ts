import { AI_SHIPS } from '../../shared/aiShips';
import { GAME } from '../../shared/constants/gameplay';
import { ECONOMY } from '../../shared/economy';
import type { FurnaceField } from '../../shared/furnaceField';
import { loadoutCruise, loadoutThrust, loadoutTurnSpeed } from '../../shared/loadoutStats';
import { hullRadiusForKit } from '../../shared/shipKits';
import { terrainCruiseVelocity } from '../../shared/terrainTravel';
import { WORLD } from '../../shared/world';
import type { Position, SavedPointLoot } from '../../shared-types';
import { spatialQueryBounds } from '../world/spatialQueryBounds';
import type { AsteroidManager } from './AsteroidManager';
import type { EntityManager, GameEntity } from './EntityManager';
import type { LootManager } from './LootManager';
import type { WorldIds } from './WorldIds';

interface FleetInputs {
  readonly actors: Pick<EntityManager, 'getHumanPlayers' | 'addBot' | 'removeEntity'>;
  readonly loot: Pick<LootManager, 'queryCircle' | 'spawnPoints'>;
  readonly rocks: Pick<AsteroidManager, 'spatialIndex'>;
  readonly furnaces: Pick<FurnaceField, 'nearest'>;
  /** Names each bot; its saved cargo carries the name, so the world never gives it twice. */
  readonly ids: Pick<WorldIds, 'next'>;
  readonly removePlayer: (id: string) => void;
}

interface Bot {
  actor: GameEntity;
  awaitingRespawn: boolean;
}

function distance(a: Position, b: Position): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function nearest<T extends { position: Position }>(
  origin: Position,
  rows: readonly T[]
): T | undefined {
  let result: T | undefined;
  let best = Infinity;
  for (const row of rows) {
    const candidate = distance(origin, row.position);
    if (candidate < best) {
      result = row;
      best = candidate;
    }
  }
  return result;
}

function botSpawn(anchor: Position): Position {
  const position = { x: anchor.x + 350, y: anchor.y - 180 };
  const radius = Math.hypot(position.x, position.y);
  const limit = WORLD.radius - 200;
  if (radius > limit) {
    position.x *= limit / radius;
    position.y *= limit / radius;
  }
  return position;
}

function workerLoiterPosition(actor: GameEntity, human: GameEntity): Position {
  const humanDistance = distance(actor.position, human.position);
  const angle =
    humanDistance > 0
      ? Math.atan2(actor.position.y - human.position.y, actor.position.x - human.position.x)
      : -actor.angle;
  const position = {
    x: human.position.x + Math.cos(angle) * AI_SHIPS.workerLoiterRadius,
    y: human.position.y + Math.sin(angle) * AI_SHIPS.workerLoiterRadius,
  };
  // Leave room for the hull and for stopping anywhere within the loiter tolerance.
  const limit = WORLD.radius - hullRadiusForKit(actor.kitId) - AI_SHIPS.workerLoiterTolerance;
  const radius = Math.hypot(position.x, position.y);
  if (radius > limit) {
    position.x *= limit / radius;
    position.y *= limit / radius;
  }
  return position;
}

/** Server-owned decisions; existing engine owners apply physical and economic effects. */
export class BotFleet {
  private worker: Bot | undefined;
  private readonly departing = new Set<string>();
  private inhabitedFrames = 0;

  constructor(private readonly inputs: FleetInputs) {}

  /** Normal departures return cargo and report removals before the final checkpoint. */
  clear(): void {
    this.clearWith((actor) => this.depart(actor));
  }

  /** World resets discard transient actors without creating cargo or departure events. */
  reset(): void {
    this.clearWith((actor) => this.inputs.actors.removeEntity(actor.id));
  }

  private clearWith(remove: (actor: GameEntity) => void): void {
    const actor = this.worker?.actor;
    this.worker = undefined;
    this.inhabitedFrames = 0;
    if (actor) {
      remove(actor);
    }
  }

  /**
   * The fleet is the only holder of AI holds, so it spills one while the
   * actor is still registered, before asking the engine to remove it. The
   * spilled points land before whichever checkpoint comes next: the pause's
   * own checkpoint step when `clear` runs inside a pause, or a later
   * checkpoint otherwise. Callers drop the fleet's entry first.
   */
  private depart(actor: GameEntity): void {
    if (actor.cargo > 0) {
      this.inputs.loot.spawnPoints(actor.position, actor.cargo);
      actor.cargo = 0;
    }
    this.departing.add(actor.id);
    try {
      this.inputs.removePlayer(actor.id);
    } finally {
      this.departing.delete(actor.id);
    }
  }

  /** True only while the fleet itself is removing this AI ship. */
  isDeparting(id: string): boolean {
    return this.departing.has(id);
  }

  /** A crash recovers transient holds as ordinary loose points, in the same economy batch. */
  savedCargo(now: number): SavedPointLoot[] {
    const actor = this.worker?.actor;
    if (!actor || actor.cargo <= 0) {
      return [];
    }
    return [
      {
        id: `bot-cargo-${actor.id}`,
        position: { ...actor.position },
        points: actor.cargo,
        expiresAt: now + ECONOMY.pointLootMs,
      },
    ];
  }

  advance(): void {
    const humans = this.inputs.actors
      .getHumanPlayers()
      .filter((entity) => entity.ws !== undefined && entity.playerMotion !== undefined);
    if (!humans.length) {
      this.clear();
      return;
    }
    this.inhabitedFrames++;
    if (this.inhabitedFrames < AI_SHIPS.spawnDelayFrames) {
      return;
    }
    const anchor = humans[0];
    if (anchor === undefined) {
      return;
    }
    this.worker ??= {
      actor: this.inputs.actors.addBot(this.inputs.ids.next('bot'), botSpawn(anchor.position)),
      awaitingRespawn: false,
    };
    const bot = this.worker;
    const actor = bot.actor;
    const human = nearest(actor.position, humans);
    if (!human) {
      return;
    }
    // A distant worker disappears, spilling its cargo where it stood.
    // A fresh bounded replacement arrives on the next inhabited frame.
    if (distance(actor.position, human.position) > AI_SHIPS.tetherRadius) {
      this.worker = undefined;
      this.depart(actor);
      return;
    }
    if (actor.health <= 0 || actor.exploding || actor.respawnTimer !== undefined) {
      bot.awaitingRespawn = true;
      return;
    }
    if (bot.awaitingRespawn) {
      actor.position = botSpawn(human.position);
      actor.velocity = { x: 0, y: 0 };
      bot.awaitingRespawn = false;
    }
    const target = this.workerTarget(actor, human);
    const destination = target?.position ?? workerLoiterPosition(actor, human);
    const remaining = distance(actor.position, destination);
    const wanted = Math.atan2(
      -(destination.y - actor.position.y),
      destination.x - actor.position.x
    );
    let turn = Math.atan2(Math.sin(wanted - actor.angle), Math.cos(wanted - actor.angle));
    // Avoid local rocks, never enumerate the saved asteroid world.
    const obstacle = this.inputs.rocks
      .spatialIndex()
      .query(spatialQueryBounds(actor.position, AI_SHIPS.avoidRadius))
      .find((rock) => {
        const dx = rock.position.x - actor.position.x;
        const dy = rock.position.y - actor.position.y;
        const ahead = dx * Math.cos(actor.angle) - dy * Math.sin(actor.angle);
        return (
          ahead > 0 &&
          ahead < rock.size + AI_SHIPS.avoidRadius / 2 &&
          Math.abs(dx * Math.sin(actor.angle) + dy * Math.cos(actor.angle)) <
            rock.size + hullRadiusForKit(actor.kitId)
        );
      });
    if (obstacle !== undefined) {
      turn = Math.PI / 2;
    }
    const maxTurn = (loadoutTurnSpeed(actor) * Math.PI) / 180 / GAME.FPS;
    actor.angle += Math.max(-maxTurn, Math.min(maxTurn, turn));
    actor.thrusting = remaining > (target ? 20 : AI_SHIPS.workerLoiterTolerance);
    if (actor.thrusting) {
      // It keeps up with a pilot whose drive is faster than its own.
      const cruise = Math.max(loadoutCruise(actor), loadoutCruise(human));
      const targetVelocity = terrainCruiseVelocity(actor.position, actor.angle, cruise);
      const speed = Math.hypot(targetVelocity.x, targetVelocity.y);
      const acceleration = loadoutThrust(actor) / GAME.FPS;
      const propelled = Math.min(
        speed,
        Math.hypot(actor.velocity.x, actor.velocity.y) + acceleration
      );
      actor.velocity = {
        x: (targetVelocity.x * propelled) / speed,
        y: (targetVelocity.y * propelled) / speed,
      };
      actor.position.x += actor.velocity.x;
      actor.position.y += actor.velocity.y;
    } else {
      actor.velocity = { x: 0, y: 0 };
    }
  }

  private workerTarget(actor: GameEntity, human: GameEntity): { position: Position } | undefined {
    if (actor.cargo > 0) {
      const furnace = this.inputs.furnaces.nearest(actor.position);
      return distance(furnace.position, human.position) < AI_SHIPS.tetherRadius
        ? furnace
        : undefined;
    }
    return nearest(
      actor.position,
      this.inputs.loot
        .queryCircle(actor.position, AI_SHIPS.workRadius)
        .filter((loot) => loot.kind === 'points')
    );
  }
}
