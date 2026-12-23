/**
 * The meteor storm in the draw list: each falling rock is a white-hot, lit body the size that
 * hits, trailing a ribbon of fire, sparks and smoke and lighting the ground it crosses. A body
 * whose course meets the local hull also lays that course on the floor in the danger red, at
 * least a second ahead of it, and a meteor that lands bursts.
 */
import { GAME } from '../../../shared/constants/gameplay';
import { METEOR } from '../../../shared/meteors';
import type { ImpactEvent, Position } from '../../../shared-types';
import { PALETTE } from '../../constants';
import type { FallingMeteor } from '../../network/meteorField';
import { type CollisionThreat, HEAVY_THREAT } from '../collisionCourse';
import { PARTICLE_KIND, type ParticleKind } from './particles';
import { rockMineralId, rockShape } from './rockMinerals';
import {
  type LineLook,
  pushFloorLight,
  pushLine,
  pushRibbonSegment,
  pushRock,
  type RibbonKnot,
  type SceneFrame,
} from './sceneFrame';
import { hexToRgb, type Rgb } from './shading';

const DANGER = hexToRgb(PALETTE.DANGER);
/** Slag: a dark red crust, so the white-hot seams and the lit leading face carry the shape. */
const CRUST = hexToRgb('#8A2415');
const FLAME = hexToRgb('#FF5A1F');
const FLAME_DEEP = hexToRgb('#FF2A2A');
const EMBER = hexToRgb('#FFC078');
const WHITE_HOT = hexToRgb('#FFF1D6');
const SMOKE = hexToRgb('#3B2A2E');

const BODY = {
  /** White heat over the whole body, flickering by `flicker`. */
  heat: 0.42,
  flicker: 0.1,
  /** Lost health in the rock's own wear: the crust is split by glowing fissures. */
  cracks: 0.75,
  spinPerSecond: 2.4,
  light: { reach: 300, intensity: 1.5, shadow: 1.5 },
} as const;
/** The fire behind the body, in body radii; the inner ribbon is the hot core. */
const TAILS = [
  { length: 11, width: 1.2, heat: 0.15, alpha: 0.75, color: FLAME_DEEP },
  { length: 7, width: 0.8, heat: 0.95, alpha: 0.95, color: FLAME },
] as const;
const TAIL_KNOTS = 7;
const TRAIL_RATE = 46;

/** The course on the floor: dashes that run the way the body is going. */
const COURSE = {
  /** Seconds of flight a line always shows, however close the hull is. */
  ahead: 1.35,
  /** Seconds shown for a meteor that is aimed at somebody else. */
  passing: 0.8,
  dash: 26,
  gap: 14,
  runPerSecond: 150,
} as const;
/** How far round a rock's rim its struck side is marked, either way from the point that will hit. */
const RIM_MARK = {
  spread: 0.62,
  segments: 8,
  clear: 5,
  /** Half-width in world units and share of the mark's strength. */
  bands: [
    [5.5, 0.32],
    [1.7, 1.1],
  ],
} as const;

function hashId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  return (hash >>> 0) % 65521;
}

function emptyKnot(): RibbonKnot {
  return { x: 0, y: 0, nx: 0, ny: 0, halfWidth: 0, heat: 0, r: 0, g: 0, b: 0, alpha: 0 };
}

const ROUND: readonly number[] = Array.from({ length: 11 }, () => 1);

export class MeteorScene {
  private readonly bursts: { x: number; y: number; nx: number; ny: number }[] = [];
  private readonly knotA = emptyKnot();
  private readonly knotB = emptyKnot();
  private readonly dash = {
    color: DANGER,
    halfWidth: 1.8,
    glow: 11,
    alpha: 1,
    occlusion: 0,
  } satisfies LineLook;
  private trailCarry = 0;

  constructor(private readonly random: () => number) {}

  /** Meteors that burst on a hull since the last frame. */
  queueImpacts(impacts: readonly ImpactEvent[]): void {
    for (const impact of impacts) {
      if (impact.meteor && this.bursts.length < METEOR.max) {
        this.bursts.push({
          x: impact.position.x,
          y: impact.position.y,
          nx: impact.normal.x,
          ny: impact.normal.y,
        });
      }
    }
  }

  reset(): void {
    this.bursts.length = 0;
    this.trailCarry = 0;
  }

  /** The warning lines, under every body. */
  courses(
    frame: SceneFrame,
    meteors: readonly FallingMeteor[],
    threats: readonly CollisionThreat[],
    ship: { position: Position; r: number }
  ): void {
    for (const meteor of meteors) {
      if (!threats.some((threat) => threat.id === meteor.id)) {
        this.meteorCourse(frame, meteor, COURSE.passing, 0.34, 0);
      }
    }
    for (const threat of threats) {
      if (threat.kind === 'meteor') {
        this.meteorCourse(
          frame,
          threat,
          Math.max(COURSE.ahead, threat.seconds + 0.25),
          threat.level * (0.7 + 0.3 * threat.urgency),
          threat.urgency
        );
      } else {
        this.rockCourse(frame, threat, ship);
      }
    }
  }

  private meteorCourse(
    frame: SceneFrame,
    body: { position: Position; velocity: Position; r: number },
    seconds: number,
    alpha: number,
    urgency: number
  ): void {
    const speed = Math.hypot(body.velocity.x, body.velocity.y);
    if (speed < 1e-6 || alpha <= 0.01) {
      return;
    }
    const ux = body.velocity.x / speed;
    const uy = body.velocity.y / speed;
    this.dash.halfWidth = 1.5 + urgency * 1.4;
    this.dashes(
      frame,
      body.position.x + ux * (body.r + 8),
      body.position.y + uy * (body.r + 8),
      ux,
      uy,
      speed * GAME.FPS * seconds,
      alpha
    );
  }

  /**
   * A rock drifts too slowly for its own line to say much. A called one lays the hull's course to
   * where they meet; every rock on course burns red along the side the hull will meet, and that
   * glow is all an ordinary one gets, so a thick field stays readable.
   */
  private rockCourse(
    frame: SceneFrame,
    threat: CollisionThreat,
    ship: { position: Position; r: number }
  ): void {
    const dx = threat.meet.x - ship.position.x;
    const dy = threat.meet.y - ship.position.y;
    const length = Math.hypot(dx, dy);
    const heavy = threat.cost >= HEAVY_THREAT ? 1 : 0.6;
    const alpha = threat.level * heavy * (0.7 + 0.3 * threat.urgency);
    if (threat.called && length > ship.r * 1.2) {
      const ux = dx / length;
      const uy = dy / length;
      this.dash.halfWidth = 1.3 + threat.urgency;
      this.dashes(
        frame,
        ship.position.x + ux * (ship.r + 6),
        ship.position.y + uy * (ship.r + 6),
        ux,
        uy,
        length - ship.r - 6 + ship.r,
        alpha
      );
    }
    // The side of the rock the hull will meet burns red along its rim.
    const { x, y } = threat.position;
    const facing = Math.atan2(ship.position.y - y, ship.position.x - x);
    const r = threat.r + RIM_MARK.clear;
    const step = (RIM_MARK.spread * 2) / RIM_MARK.segments;
    // A soft wide band under a thin hot one reads as heat on the rock, not as a drawn arc.
    for (const [halfWidth, share] of RIM_MARK.bands) {
      this.dash.halfWidth = halfWidth * (1 + threat.urgency);
      this.dash.alpha = Math.min(1, alpha * share);
      for (let i = 0; i < RIM_MARK.segments; i++) {
        const a = facing - RIM_MARK.spread + step * i;
        pushLine(
          frame,
          'air',
          x + Math.cos(a) * r,
          y + Math.sin(a) * r,
          x + Math.cos(a + step) * r,
          y + Math.sin(a + step) * r,
          this.dash
        );
      }
    }
  }

  private dashes(
    frame: SceneFrame,
    x: number,
    y: number,
    ux: number,
    uy: number,
    length: number,
    alpha: number
  ): void {
    const stride = COURSE.dash + COURSE.gap;
    const run = (frame.time * COURSE.runPerSecond) % stride;
    for (let at = run - stride; at < length; at += stride) {
      const from = Math.max(0, at);
      const to = Math.min(length, at + COURSE.dash);
      if (to - from < 2) {
        continue;
      }
      // Solid at the body, thinning out toward the far end.
      this.dash.alpha = alpha * (1 - 0.6 * (from / length));
      pushLine(frame, 'floor', x + ux * from, y + uy * from, x + ux * to, y + uy * to, this.dash);
    }
  }

  /** Every falling meteor in view, its tail behind it. */
  bodies(frame: SceneFrame, meteors: readonly FallingMeteor[], dtMs: number): void {
    this.trailCarry += (dtMs / 1000) * TRAIL_RATE;
    const puffs = Math.floor(this.trailCarry);
    this.trailCarry -= puffs;
    for (const meteor of meteors) {
      const { x, y } = meteor.position;
      if (!frame.isVisible(x, y, METEOR.radius * TAILS[0].length + 40)) {
        continue;
      }
      const speed = Math.hypot(meteor.velocity.x, meteor.velocity.y) || 1;
      const ux = meteor.velocity.x / speed;
      const uy = meteor.velocity.y / speed;
      const seed = hashId(meteor.id);
      pushFloorLight(frame, x, y, {
        color: FLAME,
        reach: BODY.light.reach,
        intensity: BODY.light.intensity,
        shadow: METEOR.radius * BODY.light.shadow,
      });
      this.tail(frame, x, y, ux, uy, seed);
      const flicker = Math.sin(frame.time * 31 + seed) * Math.sin(frame.time * 17 + seed * 2);
      const spin = (seed % 2 === 0 ? 1 : -1) * BODY.spinPerSecond;
      pushRock(frame, x, y, METEOR.radius, frame.time * spin + seed, ROUND, seed, {
        mineral: SLAG,
        identity: CRUST,
        gloss: 0.35,
        albedo: 0.75,
        glow: 1.6,
        lift: 0.5,
        damage: BODY.cracks,
        heat: BODY.heat + BODY.flicker * flicker,
        vertices: 11,
        lump: SLAG_SHAPE.lump,
        stretch: 0,
      });
      // The face it falls on is the hottest: a bow of light just inside the hit size.
      const side = 0.62;
      const reach = METEOR.radius * 0.78;
      const mid = Math.atan2(uy, ux);
      for (let i = -2; i < 2; i++) {
        const a = mid + i * (side / 2);
        const b = a + side / 2;
        pushLine(
          frame,
          'air',
          x + Math.cos(a) * reach,
          y + Math.sin(a) * reach,
          x + Math.cos(b) * reach,
          y + Math.sin(b) * reach,
          BOW
        );
      }
      for (let i = 0; i < puffs; i++) {
        this.trail(frame, x, y, ux, uy, meteor.velocity);
      }
    }
  }

  private tail(
    frame: SceneFrame,
    x: number,
    y: number,
    ux: number,
    uy: number,
    seed: number
  ): void {
    for (const look of TAILS) {
      this.knot(this.knotA, x, y, ux, uy, 0, look, frame.time, seed);
      for (let k = 1; k < TAIL_KNOTS; k++) {
        this.knot(this.knotB, x, y, ux, uy, k / (TAIL_KNOTS - 1), look, frame.time, seed);
        pushRibbonSegment(frame, this.knotA, this.knotB);
        Object.assign(this.knotA, this.knotB);
      }
    }
  }

  /** One cross-section of a tail, `t` of the way from the body (0) to its tip (1). */
  private knot(
    out: RibbonKnot,
    x: number,
    y: number,
    ux: number,
    uy: number,
    t: number,
    look: (typeof TAILS)[number],
    time: number,
    seed: number
  ): void {
    const back = METEOR.radius * look.length * t;
    // The fire whips from side to side, more the further it is from the rock.
    const sway = Math.sin(time * 19 - t * 7 + seed) * METEOR.radius * 0.28 * t;
    out.x = x - ux * back - uy * sway;
    out.y = y - uy * back + ux * sway;
    out.nx = -uy;
    out.ny = ux;
    out.halfWidth = METEOR.radius * look.width * (1 - t) ** 0.8;
    out.heat = look.heat * (1 - t);
    out.r = look.color[0];
    out.g = look.color[1];
    out.b = look.color[2];
    out.alpha = look.alpha * (1 - t) ** 1.3;
  }

  private trail(
    frame: SceneFrame,
    x: number,
    y: number,
    ux: number,
    uy: number,
    velocity: Position
  ): void {
    const across = (this.random() - 0.5) * METEOR.radius * 1.5;
    const px = x - ux * METEOR.radius * 0.6 - uy * across;
    const py = y - uy * METEOR.radius * 0.6 + ux * across;
    const roll = this.random();
    const carry = roll < 0.4 ? 0.35 : 0.1;
    const vx = velocity.x * GAME.FPS * carry + (this.random() - 0.5) * 60;
    const vy = velocity.y * GAME.FPS * carry + (this.random() - 0.5) * 60;
    if (roll < 0.4) {
      this.particle(
        frame,
        PARTICLE_KIND.spark,
        px,
        py,
        vx,
        vy,
        0.5 + this.random() * 0.4,
        2,
        0.4,
        EMBER,
        1,
        1.8
      );
    } else if (roll < 0.75) {
      this.particle(
        frame,
        PARTICLE_KIND.fire,
        px,
        py,
        vx,
        vy,
        0.35 + this.random() * 0.3,
        11,
        2,
        FLAME,
        0.9,
        2
      );
    } else {
      this.particle(
        frame,
        PARTICLE_KIND.smoke,
        px,
        py,
        vx,
        vy,
        0.9 + this.random() * 0.6,
        9,
        24,
        SMOKE,
        0.4,
        1.4
      );
    }
  }

  /** A meteor landing: white flash, two rings, a fan of fire back the way it came, slag and smoke. */
  burst(frame: SceneFrame): void {
    for (const { x, y, nx, ny } of this.bursts) {
      const spawn = (
        kind: ParticleKind,
        vx: number,
        vy: number,
        life: number,
        from: number,
        to: number,
        color: Readonly<Rgb>,
        alpha: number,
        drag: number
      ) => this.particle(frame, kind, x, y, vx, vy, life, from, to, color, alpha, drag);
      spawn(PARTICLE_KIND.flash, 0, 0, 0.2, 130, 40, WHITE_HOT, 1, 0);
      spawn(PARTICLE_KIND.ring, 0, 0, 0.5, 24, 210, FLAME, 1, 0);
      spawn(PARTICLE_KIND.ring, 0, 0, 0.32, 14, 120, WHITE_HOT, 0.8, 0);
      for (let i = 0; i < 70; i++) {
        // Most of it is thrown back off the hull, the rest every way.
        const spread = i % 4 === 0 ? Math.PI : 1.15;
        const angle = Math.atan2(ny, nx) + (this.random() - 0.5) * 2 * spread;
        const speed = 90 + this.random() * 360;
        const vx = Math.cos(angle) * speed;
        const vy = Math.sin(angle) * speed;
        if (i % 7 === 0) {
          spawn(
            PARTICLE_KIND.smoke,
            vx * 0.25,
            vy * 0.25,
            1.1 + this.random() * 0.5,
            16,
            46,
            SMOKE,
            0.5,
            1.6
          );
        } else if (i % 3 === 0) {
          spawn(
            PARTICLE_KIND.fire,
            vx * 0.6,
            vy * 0.6,
            0.45 + this.random() * 0.4,
            17,
            3,
            FLAME,
            1,
            3
          );
        } else {
          spawn(
            PARTICLE_KIND.spark,
            vx,
            vy,
            0.4 + this.random() * 0.5,
            2.8,
            0.5,
            i % 2 ? EMBER : WHITE_HOT,
            1,
            2.6
          );
        }
      }
    }
    this.bursts.length = 0;
  }

  private particle(
    frame: SceneFrame,
    kind: ParticleKind,
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    size0: number,
    size1: number,
    color: Readonly<Rgb>,
    a: number,
    drag: number
  ): void {
    frame.particles.spawn({
      x,
      y,
      vx,
      vy,
      t0: frame.time,
      life,
      size0,
      size1,
      r: color[0],
      g: color[1],
      b: color[2],
      a,
      kind,
      drag,
      seed: this.random(),
    });
  }
}

/** Rubble's chunked relief, in the crust's own colour. */
const SLAG = rockMineralId('rubble');
const SLAG_SHAPE = rockShape(SLAG);
const BOW = {
  color: WHITE_HOT,
  halfWidth: 2.4,
  glow: 9,
  alpha: 0.95,
  occlusion: 0,
} as const satisfies LineLook;
