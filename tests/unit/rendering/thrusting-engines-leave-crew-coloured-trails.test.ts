import { beforeAll, expect, test } from 'vitest';
import { GAME, SHIP } from '../../../shared/constants/gameplay';
import { TERRAIN } from '../../../shared/terrainConfig';
import { ensureTerrain } from '../../../shared/terrainField';
import type { ShipKitId } from '../../../shared-types';
import { Player } from '../../../src/entities/player/Player';
import { getKitHullOutline, projectHullPoint } from '../../../src/entities/ship/hullOutlines';
import { PARTICLE_KIND } from '../../../src/rendering/scene/particles';
import type { SceneBuilder } from '../../../src/rendering/scene/sceneBuilder';
import type { SceneFrame } from '../../../src/rendering/scene/sceneFrame';
import { CREW_LOOK } from '../../../src/rendering/scene/shading';
import { buildTestScene, type ParticleRow, particleRows } from '../../support/sceneRows';

// feel.md "Engine trail": grows with thrust, a 200–500 ms tail, coloured by
// crew colour, and it curls around the ship's turn.
const FRAME_S = 1 / GAME.FPS;

beforeAll(() => {
  ensureTerrain();
});

type Puff = ParticleRow;

function puffs(frame: SceneFrame, kind: number): Puff[] {
  return particleRows(frame).filter((row) => row.kind === kind);
}

function crew(id: string, kit: ShipKitId, type: 'local' | 'remote', x: number): Player {
  const player = new Player({ id, name: id, type, kitId: kit });
  player.ship.health = 100;
  player.ship.exploding = false;
  player.ship.position.x = x;
  player.ship.position.y = 0;
  player.ship.angle = Math.PI / 2;
  player.ship.hullAssemblyStartedAt = Number.NEGATIVE_INFINITY;
  return player;
}

/** A short flight: every pilot moves by its velocity, the local one thrusts as told. */
class Sortie {
  readonly frame: SceneFrame;
  private readonly builder: SceneBuilder;
  time = 0;

  constructor(
    private readonly local: Player,
    private readonly crewmates: Player[] = []
  ) {
    const scene = buildTestScene(local, { players: this.all(), time: 0 });
    this.frame = scene.frame;
    this.builder = scene.builder;
  }

  private all(): Player[] {
    return [this.local, ...this.crewmates];
  }

  fly(frames: number, options: { thrust: boolean; turn?: number; speed?: number }): void {
    for (let step = 0; step < frames; step++) {
      for (const player of this.all()) {
        const ship = player.ship;
        ship.angle += options.turn ?? 0;
        if (player === this.local) {
          ship.thrusting = options.thrust;
        }
        const speed = options.speed ?? (options.thrust ? SHIP.MAX_VELOCITY : 0);
        ship.velocity.x = Math.cos(ship.angle) * speed;
        ship.velocity.y = -Math.sin(ship.angle) * speed;
        ship.position.x += ship.velocity.x;
        ship.position.y += ship.velocity.y;
      }
      this.time += FRAME_S;
      buildTestScene(this.local, {
        players: this.all(),
        builder: this.builder,
        frame: this.frame,
        dtMs: FRAME_S * 1000,
        time: this.time,
        nowMs: this.time * 1000,
      });
    }
  }

  live(kind: number): Puff[] {
    return puffs(this.frame, kind).filter(
      (puff) => puff.t0 <= this.time && puff.t0 + puff.life > this.time
    );
  }
}

function hue(rgb: readonly number[]): number {
  const [r, g, b] = rgb as [number, number, number];
  return Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b);
}

test('a coasting ship leaves no trail; thrust lights one that lives 200-500 ms and grows with the burn', () => {
  const local = crew('vega', 'scout', 'local', 0);
  const sortie = new Sortie(local);
  sortie.fly(20, { thrust: false });
  expect(sortie.live(PARTICLE_KIND.trail)).toHaveLength(0);

  sortie.fly(3, { thrust: true });
  const early = sortie.live(PARTICLE_KIND.trail);
  expect(early.length).toBeGreaterThan(0);
  sortie.fly(40, { thrust: true });
  const burning = sortie.live(PARTICLE_KIND.trail);
  for (const puff of burning) {
    expect(puff.life).toBeGreaterThanOrEqual(0.2 * 0.85);
    expect(puff.life).toBeLessThanOrEqual(0.5 * 1.15);
  }
  const meanLife = (list: Puff[]) => list.reduce((sum, puff) => sum + puff.life, 0) / list.length;
  const meanSize = (list: Puff[]) => list.reduce((sum, puff) => sum + puff.size, 0) / list.length;
  // A spooled-up engine throws a longer, fatter tail than one just lighting.
  expect(meanLife(burning)).toBeGreaterThan(meanLife(early) * 1.3);
  expect(meanSize(burning)).toBeGreaterThan(meanSize(early) * 1.2);

  // Cutting thrust spools the engine down and the last of the tail is gone within 0.8 s.
  sortie.fly(Math.ceil(0.8 / FRAME_S), { thrust: false });
  expect(sortie.live(PARTICLE_KIND.trail)).toHaveLength(0);
});

test('trails and engine glow carry crew colour: teal for you, sky blue for a teammate, green for an AI Worker', () => {
  const local = crew('vega', 'scout', 'local', -200);
  const mate = crew('lyra', 'hauler', 'remote', 200);
  const worker = crew('worker', 'scout', 'remote', 0);
  worker.botRole = 'worker';
  worker.ship.position.y = 250;
  const sortie = new Sortie(local, [mate, worker]);
  sortie.fly(30, { thrust: true });
  const trails = sortie.live(PARTICLE_KIND.trail);
  const mine = trails.filter((puff) => puff.x < -100);
  const theirs = trails.filter((puff) => puff.x > 100);
  const workers = trails.filter((puff) => Math.abs(puff.x) < 100);
  expect(mine.length).toBeGreaterThan(0);
  // A cruising teammate's engines plume from its motion alone.
  expect(theirs.length).toBeGreaterThan(0);
  const teal = hue(CREW_LOOK.local.identity);
  const sky = hue(CREW_LOOK.teammate.identity);
  for (const puff of mine) {
    expect(Math.abs(hue(puff.color) - teal)).toBeLessThan(0.12);
  }
  for (const puff of theirs) {
    expect(Math.abs(hue(puff.color) - sky)).toBeLessThan(0.12);
  }
  // The Wiki's "green ships named AI Worker" stay green in the lit scene.
  expect(workers.length).toBeGreaterThan(0);
  const green = hue(CREW_LOOK.worker.identity);
  for (const puff of workers) {
    expect(Math.abs(hue(puff.color) - green)).toBeLessThan(0.12);
    expect(Math.abs(hue(puff.color) - teal)).toBeGreaterThan(0.12);
  }
  const glows = sortie.live(PARTICLE_KIND.glow);
  expect(glows.filter((glow) => glow.x < -100).length).toBeGreaterThan(0);
  // Two engine bells on the Hauler, each with its own halo.
  const latest = Math.max(...glows.map((glow) => glow.t0));
  expect(glows.filter((glow) => glow.x > 100 && glow.t0 === latest)).toHaveLength(
    getKitHullOutline('hauler').nozzles.length
  );
});

test('the trail curls around a turn: it is laid along the path the engine actually swept', () => {
  const local = crew('vega', 'scout', 'local', 0);
  const sortie = new Sortie(local);
  const nozzle = getKitHullOutline('scout').nozzles[0];
  if (!nozzle) {
    throw new Error('The Scout needs an engine');
  }
  const swept: { x: number; y: number }[] = [];
  sortie.fly(10, { thrust: true });
  for (let step = 0; step < 18; step++) {
    sortie.fly(1, { thrust: true, turn: (SHIP.TURN_SPEED * Math.PI) / 180 / GAME.FPS / 2 });
    const ship = local.ship;
    swept.push(projectHullPoint(ship.position.x, ship.position.y, ship.r, ship.angle, nozzle));
  }
  // Puffs born during the turn started on the arc the nozzle traced, not on a straight line behind the ship.
  const born = puffs(sortie.frame, PARTICLE_KIND.trail).filter(
    (puff) => puff.t0 > sortie.time - 15 * FRAME_S
  );
  expect(born.length).toBeGreaterThan(20);
  for (const puff of born) {
    const nearest = Math.min(
      ...swept.map((point) => Math.hypot(point.x - puff.x, point.y - puff.y))
    );
    expect(nearest).toBeLessThan(local.ship.r * 0.25);
  }
  // The arc really bends: its ends point in clearly different directions.
  const first = swept[0] as { x: number; y: number };
  const middle = swept[8] as { x: number; y: number };
  const last = swept.at(-1) as { x: number; y: number };
  const turn = Math.abs(
    Math.atan2(middle.y - first.y, middle.x - first.x) -
      Math.atan2(last.y - middle.y, last.x - middle.x)
  );
  expect(turn).toBeGreaterThan(0.5);
});

test('riding a contour at bonus speed stretches the tail and heats the engine glow toward violet', () => {
  const cruising = new Sortie(crew('vega', 'scout', 'local', 0));
  cruising.fly(30, { thrust: true });
  const riding = new Sortie(crew('vega', 'scout', 'local', 0));
  riding.fly(30, {
    thrust: true,
    speed: SHIP.MAX_VELOCITY * (1 + TERRAIN.CONTOUR_SPEED_BONUS),
  });
  const life = (sortie: Sortie) => Math.max(...sortie.live(PARTICLE_KIND.trail).map((p) => p.life));
  expect(life(riding)).toBeGreaterThan(life(cruising));
  expect(life(riding)).toBeLessThanOrEqual(0.5 * 1.15);
  const glowHue = (sortie: Sortie) => hue((sortie.live(PARTICLE_KIND.glow).at(-1) as Puff).color);
  const violet = hue([0.7, 0.48, 1]);
  expect(Math.abs(glowHue(riding) - violet)).toBeLessThan(Math.abs(glowHue(cruising) - violet));
  expect(Math.abs(glowHue(cruising) - hue(CREW_LOOK.local.identity))).toBeLessThan(0.05);
});
