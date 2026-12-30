import { COOPERATIVE } from '../../shared/cooperativeRules';
import { METEOR } from '../../shared/meteors';
import { hullRadiusForKit } from '../../shared/shipKits';
import { hazardPhase } from '../../shared/worldHazards';
import type { Position } from '../../shared-types';
import type { WorldHazardInputs } from './types';

const SWARM_GAP_MS = 1_000;

/** Event ownership is explicit so expiration never removes ordinary or queen-owned spiders. */
export class WorldHazards {
  private window: number | null = null;
  private readonly swarm = new Set<string>();
  private nextSpawnAt = 0;
  private lastNow = 0;
  private sequence = 0;
  private meteors: { id: string; position: Position; velocity: Position; expiresAt: number }[] = [];
  constructor(private readonly inputs: WorldHazardInputs) {}

  advance(now: number): void {
    if (!this.inputs.campaign.activated) {
      return;
    }
    this.inputs.population.refresh();
    const players = this.inputs.actors.getAllEntities();
    const phase = hazardPhase(now);
    if (phase.phase !== 'active' || this.window !== phase.startsAt || now < this.lastNow) {
      this.clearActors();
      this.window = phase.phase === 'active' ? phase.startsAt : null;
      this.nextSpawnAt = now;
    }
    this.lastNow = now;
    if (phase.phase !== 'active') {
      return;
    }
    const crew = players.filter((p) => p.ws && p.health > 0 && !p.exploding && !p.furnaceTransit);
    for (const id of this.swarm) {
      if (!this.inputs.spiders.getBody(id)) {
        this.swarm.delete(id);
      }
    }
    this.meteors = this.meteors.filter((m) => m.expiresAt > now);
    if (!crew.length) {
      this.clearActors();
      return;
    }
    if (now >= this.nextSpawnAt) {
      this.nextSpawnAt =
        now +
        (phase.kind === 'meteors'
          ? Math.max(METEOR.minGapMs, METEOR.perPilotMs / crew.length)
          : SWARM_GAP_MS);
      const pilot = crew[this.sequence++ % crew.length];
      if (pilot !== undefined) {
        const angle = this.sequence * 2.4;
        const from = (distance: number) => ({
          x: pilot.position.x + Math.cos(angle) * distance,
          y: pilot.position.y + Math.sin(angle) * distance,
        });
        if (phase.kind === 'swarm' && this.swarm.size < COOPERATIVE.swarmSlots) {
          const spider = this.inputs.spiders.spawnSpider(from(700), angle + Math.PI, true);
          if (spider) {
            this.swarm.add(spider.id);
          }
        } else if (phase.kind === 'meteors' && this.meteors.length < METEOR.max) {
          this.meteors.push({
            id: `meteor:${phase.startsAt}:${this.sequence}`,
            position: from(METEOR.spawnDistance),
            velocity: {
              x: -Math.cos(angle) * METEOR.speed,
              y: -Math.sin(angle) * METEOR.speed,
            },
            expiresAt: Math.min(phase.endsAt, now + METEOR.lifetimeMs),
          });
        }
      }
    }
    const targets = players.filter(
      (p) => (p.ws || p.botRole) && p.health > 0 && !p.exploding && !p.furnaceTransit
    );
    for (const meteor of this.meteors) {
      meteor.position.x += meteor.velocity.x;
      meteor.position.y += meteor.velocity.y;
      for (const pilot of targets) {
        const reach = METEOR.radius + hullRadiusForKit(pilot.kitId);
        if (
          Math.hypot(pilot.position.x - meteor.position.x, pilot.position.y - meteor.position.y) <=
          reach
        ) {
          this.inputs.hit(pilot.id, meteor);
          meteor.expiresAt = now;
          break;
        }
      }
    }
    // A meteor that burst is gone from this tick's snapshot, not the next one's.
    this.meteors = this.meteors.filter((m) => m.expiresAt > now);
  }
  private clearActors(): void {
    for (const id of this.swarm) {
      this.inputs.spiders.removeSpider(id);
    }
    this.swarm.clear();
    this.meteors = [];
  }
  reset(): void {
    this.clearActors();
    this.window = null;
    this.nextSpawnAt = 0;
    this.lastNow = 0;
    this.sequence = 0;
  }
  snapshot() {
    return this.meteors.map((m) => ({
      id: m.id,
      position: { ...m.position },
      velocity: { ...m.velocity },
    }));
  }
}
