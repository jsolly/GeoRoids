import type { AsteroidMaterial, Position } from '../../../shared-types';
import { playCue } from '../../audio/soundEngine';
import {
  playPayoutCount,
  playPayoutFanfare,
  playPayoutFlight,
  playPayoutLanded,
  playPayoutStamp,
} from '../../audio/worldSounds';
import { formatPoints } from '../../utils/formatPoints';
import { canvasManager } from '../canvasSurface';
import { HULL_CRITICAL, localHit } from '../localHit';
import { payoutMoment } from '../payoutMoment';
import { drawWordRing } from './contourRings';
import { pointsIcon } from './hudIcons';
import { type HudLabels, LABEL_RANK } from './hudLabels';
import type { HudModel, HudObjective, HudRequirement } from './hudModel';
import { ROLL_MS } from './hudMotion';
import { drawKeylined, HUD_INK, type HudRect, valueFont } from './hudStyle';
import { LOSS_FIGURE_MS } from './lossFigure';
import { asteroidMapInk } from './resourceMapMark';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** A payout never waits at its source longer than this, however long the offload runs. */
const GATHER_MAX_MS = 3200;
/**
 * While the pilot still tows a rock toward the furnace the payout is waiting at, it keeps waiting
 * up to this long, so banked cargo and the rock trailing behind it land as one figure.
 */
const GATHER_RUN_UP_MAX_MS = 6500;
/** The figure's pop-in at the source, and the punch each later installment gives it. */
const POP_MS = 260;
const BUMP_MS = 200;
/**
 * A delivered rock's figure counts up from nothing over this share of its hold, and never faster
 * than this. The word over a rich haul slams down as the full amount stands.
 */
const COUNT_UP_SHARE = 0.6;
const COUNT_UP_MS = 340;
const STAMP_MS = 150;
/** Steps the figure is heard counting up in. */
const COUNT_STEPS = 7;
/** What each crewmate earned stays over their ship this long. */
const SHARE_MS = 1500;
/** The figure's flight on its arc into the credits counter. */
const FLY_MS = 440;
/** The counter's punch after the figure lands; the roll itself is `HudMotion`'s. */
const CREDIT_FLASH_MS = 760;
/** The counter stays large this long after a landing, and grows and shrinks over the swell. */
const CREDIT_SHOWN_MS = 2400;
const CREDIT_SWELL_MS = 260;
/** While the counter rolls it ticks this often, climbing this many semitones to the balance. */
const COUNT_TICK_MS = 62;
const COUNT_CLIMB = 7;
/** A delivery the server announced this recently names the next payout's source. */
const DELIVERY_CLAIM_MS = 2500;
/** A payout that rose from the ship this recently moves to a furnace announced after it. */
const RETARGET_MS = 400;
/** Hints and prompts keep quiet this long on either side of a payout. */
const QUIET_MS = 2000;
/** Towing within this range of the furnace counts as the payout's run-up. */
const RUN_UP_RANGE = 260;
/** Ore motes take this long to fly from the ship to the hold bar, a little apart. */
const ORE_FLY_MS = 480;
const ORE_STAGGER_MS = 55;
const ORE_PULSE_MS = 420;
const MAX_ORE_MOTES = 6;
/** Ore collected within this of the last pickup joins the same tally over the ship. */
const ORE_TALLY_MERGE_MS = 700;
const ORE_TALLY_MS = 1300;
/**
 * What a payout is worth decides how loud it is: the figure's size, how long it holds at the
 * furnace before it leaves (counted from the last of it arriving, because cargo banks in
 * installments a few frames apart), the pieces it throws and, for a haul worth telling, a word
 * over it. A barren rock, one good rock, a big haul and the richest rocks in the belt are four
 * different moments.
 */
const TIERS = [
  { from: 3000, size: 1.6, hold: 1300, pieces: 2.4, glow: 1, word: 'MOTHER LODE' },
  { from: 1000, size: 1.4, hold: 1050, pieces: 1.9, glow: 0.8, word: 'BIG HAUL' },
  { from: 100, size: 1.15, hold: 620, pieces: 1.3, glow: 0.4, word: null },
  { from: 0, size: 0.9, hold: 400, pieces: 0.7, glow: 0.15, word: null },
] as const;
type Tier = (typeof TIERS)[number];

export function rewardTier(amount: number): Tier {
  return TIERS.find((tier) => amount >= tier.from) ?? TIERS[3];
}

/** Gold stars a furnace payout throws out, which then stream into the counter with its figure. */
const COINS = { desktop: 16, phone: 11 } as const;
/** Nuggets of the delivered ore, at most, thrown out with them and into the build order. */
const NUGGETS = { desktop: 22, phone: 14 } as const;
const SPRAY_MS = 420;
/** Each piece's turn round the burst from the one before: the golden angle spreads them evenly. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Rises in points or ore this soon after the HUD starts are the session loading, not rewards. */
const SETTLE_MS = 1500;
/** While the hull is critical the warning repeats this often. */
const HULL_ALARM_EVERY_MS = 4000;

/** One payout: everything one delivery or one offload paid, shown as a single figure. */
interface Payout {
  amount: number;
  /** World point the figure bursts from: the furnace that paid, or the ship. */
  origin: { x: number; y: number };
  /** True when a furnace paid it, which makes it the big beat; a delivered rock adds the fanfare. */
  furnace: boolean;
  material: AsteroidMaterial | null;
  /** True when it includes cargo banked at the intake, not only a delivered rock. */
  banked: boolean;
  /** The crewmates the furnace paid for the rock too; any at all makes it a crew haul. */
  shares: readonly CrewShare[];
  /** Of `COUNT_STEPS`, how many of its count's steps have been heard. */
  counted: number;
  /** Its fanfare has been called for. */
  sung: boolean;
  born: number;
  lastRise: number;
  /** When it left for the counter; NaN while it gathers at its source. */
  flyAt: number;
  /** Which of `payoutSpots` it stands on; it keeps the place while no hull is under it. */
  spot: number;
  /** Where it stands from its source, easing to that place; NaN until it is first drawn. */
  stand: { x: number; y: number };
  /** Screen point it left from, so the arc does not follow the camera after take-off. */
  from: { x: number; y: number };
  /** The ring round its words: how far it reaches from the figure's middle. */
  ring: { rx: number; ry: number; dy: number };
}

interface OreMote {
  ink: string;
  origin: { x: number; y: number };
  born: number;
}

/** What a furnace paid a crewmate for the rock that paid you. */
interface CrewShare {
  playerId: string;
  points: number;
}

interface PendingDelivery {
  position: { x: number; y: number };
  material: AsteroidMaterial;
  shares: readonly CrewShare[];
  at: number;
}

/** Where the build order's cell for an item is drawn, or null while the card does not list it. */
type OrderCell = (kind: HudRequirement['kind']) => { x: number; y: number } | null;

/** The two places on the pilot panel a reward flies to. */
interface PanelAnchors {
  points: { x: number; y: number };
  ore: { x: number; y: number };
  /** The panels a payout may meet: its figure is down to a coin before it does. */
  panels: readonly HudRect[];
  /** The build order, which a payout bound for the counter passes at the screen's edge. */
  goal: HudRect;
}

/** Room between a payout's words and the ring that closes on them. */
const RING_ROOM = { desktop: { x: 30, y: 14 }, phone: { x: 14, y: 9 } } as const;
/** The ring closes on a payout over this long. */
const RING_MS = 420;
/** What a payout has shrunk to as it crosses the panels: no larger than the counter's own star. */
const COIN_R = { desktop: 9, phone: 7 } as const;

/** How far a point is from the nearest of `panels`; 0 on one. */
function clearanceOf({ x, y }: { x: number; y: number }, panels: readonly HudRect[]): number {
  return Math.min(
    ...panels.map((panel) =>
      Math.hypot(
        Math.max(0, panel.x - x, x - panel.x - panel.width),
        Math.max(0, panel.y - y, y - panel.y - panel.height)
      )
    )
  );
}

let pendingDelivery: PendingDelivery | null = null;
let quietUntil = Number.NEGATIVE_INFINITY;
let engagedUntil = Number.NEGATIVE_INFINITY;

/**
 * A furnace credited the local pilot for a `material` rock at `position`, and paid `shares` to
 * the crewmates who scanned or launched it. The HUD bursts that payout at the furnace and flies it
 * into the credits counter once the points arrive.
 */
export function noteLocalDelivery(
  position: Position,
  material: AsteroidMaterial,
  shares: readonly CrewShare[]
): void {
  const now = performance.now();
  pendingDelivery = { position: { x: position.x, y: position.y }, material, shares, at: now };
  quietUntil = Math.max(quietUntil, now + QUIET_MS);
}

/**
 * True around a payout (its run-up, its flight and two seconds after it lands): hint toasts and
 * context prompts stay hidden so nothing sits beside the reward.
 */
export function hudPayoffQuiet(now = performance.now()): boolean {
  return now < quietUntil;
}

/** The pilot's hands are full this frame: towing, chipping a rock, hurt or in a world event. */
export function noteHudEngaged(now: number): void {
  engagedUntil = now + QUIET_MS;
}

/** True while a tip would interrupt: around a payout, or until two quiet seconds of free flight. */
export function hudHintsQuiet(now = performance.now()): boolean {
  return now < engagedUntil || hudPayoffQuiet(now);
}

/** A hull on the screen, in HUD units, that no payout may cover. */
export interface HudHull {
  x: number;
  y: number;
  r: number;
}

/** Clear sky between a payout's words and a hull. */
const HULL_GAP = 12;
/** A payout's figure over or under its furnace stands this far from the fire. */
const LIFT = { desktop: 78, phone: 56 } as const;
/** A payout that has to step aside for a hull glides there. */
const STEP_MS = 90;

const p0 = { x: 0, y: 0 };
const p2 = { x: 0, y: 0 };
const along = { x: 0, y: 0 };

function bezier(
  out: { x: number; y: number },
  ax: number,
  ay: number,
  cx: number,
  cy: number,
  bx: number,
  by: number,
  t: number
): void {
  const u = 1 - t;
  out.x = u * u * ax + 2 * u * t * cx + t * t * bx;
  out.y = u * u * ay + 2 * u * t * cy + t * t * by;
}

/** From this far under the build order a payout leans toward the edge it passes it by. */
const LEAN = 90;

/**
 * Keeps gold bound for the `star` off the build order's words where that stands in the way: it slides
 * along the screen's edge beside the panel, `room` clear of it, and turns in once it is past.
 */
function passGoal(
  at: { x: number; y: number },
  star: { x: number; y: number },
  goal: HudRect,
  room: number
): void {
  if (goal.y < star.y || goal.x > star.x) {
    return;
  }
  const foot = goal.y + goal.height;
  const near =
    at.y > foot ? 1 - (at.y - foot) / LEAN : Math.min(1, (at.y - star.y) / (goal.y - star.y));
  const lean = Math.max(0, near);
  at.x += (Math.min(at.x, goal.x - room) - at.x) * lean * lean * (3 - 2 * lean);
}

/** Keeps a block of words, `across` to each side of `point`, `up` over it and `down` under it, in `safe`. */
function clampInto(
  point: { x: number; y: number },
  safe: HudRect,
  across: number,
  up: number,
  down: number
): void {
  const side = Math.min(across, safe.width / 2);
  point.x = Math.min(safe.x + safe.width - side, Math.max(safe.x + side, point.x));
  point.y = Math.min(safe.y + safe.height - down, Math.max(safe.y + up, point.y));
}

/**
 * Where a payout from `source` may stand, best first: over the fire, or under it when your ship is
 * on its upper side, then beside, over and under your own hull, then out past the crew on either side.
 */
function payoutSpots(
  source: { x: number; y: number },
  hulls: readonly HudHull[],
  across: number,
  up: number,
  down: number,
  lift: number
): { x: number; y: number }[] {
  const over = { x: source.x, y: source.y - lift };
  const under = { x: source.x, y: source.y + lift };
  const own = hulls[0];
  if (own === undefined) {
    return [over, under];
  }
  const away = own.x > source.x ? -1 : 1;
  const beside = own.x + away * (own.r + across + HULL_GAP);
  return [
    ...(own.y < source.y - 12 ? [under, over] : [over, under]),
    { x: beside, y: over.y },
    { x: beside, y: source.y },
    { x: source.x, y: own.y - own.r - HULL_GAP - down },
    { x: source.x, y: own.y + own.r + HULL_GAP + up },
    { x: Math.max(...hulls.map((hull) => hull.x + hull.r)) + HULL_GAP + across, y: own.y },
    { x: Math.min(...hulls.map((hull) => hull.x - hull.r)) - HULL_GAP - across, y: own.y },
  ];
}

/** The line under a furnace's figure: what paid it, and how many of the crew it paid. */
function payoutCaption(beat: Payout): string {
  const crew = beat.shares.length > 0 ? `, crew ×${beat.shares.length + 1}` : '';
  const words = beat.material
    ? `${beat.banked ? 'cargo + ' : ''}${beat.material} delivered${crew}`
    : 'cargo banked';
  return words.toUpperCase();
}

/** How long a furnace's figure takes to count up to `amount`. */
function countFor(amount: number): number {
  return Math.max(COUNT_UP_MS, rewardTier(amount).hold * COUNT_UP_SHARE);
}

/** The share of its amount a furnace's figure shows by now. */
function countedShare(beat: Payout, now: number): number {
  return 1 - (1 - Math.min(1, (now - beat.born) / countFor(beat.amount))) ** 2;
}

function captionPx(tier: Tier, compact: boolean): number {
  return (compact ? 14 : 18) * Math.max(1, tier.size * 0.85);
}

/** The word slammed over a rich haul. */
function stampPx(compact: boolean) {
  return compact ? 21 : 30;
}

/** What the HUD knows about the local ship's place this frame. */
export interface HudFxShip {
  position: Position;
  /** The furnace intake the hull sits in, if any. */
  intake: Position | null;
  /** The mineral of the loose ore last within the hull's reach, for the color of what it picks up. */
  gathering: AsteroidMaterial | undefined;
}

/**
 * The HUD stages its events where they happen. Each delivery or offload is ONE beat (cargo banked
 * while the pilot still tows a rock in waits for that rock and joins it): a large
 * gold figure bursts at the furnace intake and counts up while the payout arrives, flies on an
 * arc into the credits counter and lands on the frame the counter starts rolling by exactly that
 * amount; the counter punches and ticks as it rolls, the build order (held back with the points)
 * fills on the same frame, fed by nuggets of the ore the rock carried, and the reward sounds with
 * them: the fanfare for a delivered rock, the counter's confirm alone for banked cargo, a light
 * tick for points earned in the field. A crewmate in view, paid for the same rock, wears their share.
 * Ore tumbles from the ship into the hold bar as nuggets in its mineral's color, and the bar
 * pulses as each lands; a critical hull
 * keeps sounding its alarm and a partner going down calls out. Payouts not yet landed are held
 * back from the counter, so the number moves when the figure arrives.
 */
export class HudFx {
  private gathering: Payout | null = null;
  private readonly flying: Payout[] = [];
  private readonly motes: OreMote[] = [];
  /** The last frame a payout was placed. */
  private drawnAt = Number.NEGATIVE_INFINITY;
  private points = Number.NaN;
  private cargo = Number.NaN;
  private startedAt = Number.NaN;
  private landedAt = Number.NEGATIVE_INFINITY;
  /** The build order as it stood before the payout still on its way, or null when none is. */
  private heldOrder: HudObjective | null = null;
  private shownOrder: HudObjective | null = null;
  /** The last frame a payout was on its way to the build order. */
  /** The ore the payout on its way adds to the build order, by item. */
  private readonly orderGains: { kind: AsteroidMaterial; amount: number }[] = [];
  private shares: readonly CrewShare[] = [];
  private sharesAt = Number.NEGATIVE_INFINITY;
  /** The counter ticks until then as it rolls up to a furnace's payout. */
  private countUntil = Number.NEGATIVE_INFINITY;
  private lastTick = Number.NEGATIVE_INFINITY;
  private orePulseAt = Number.NEGATIVE_INFINITY;
  private orePulseInk: string = HUD_INK.cargo;
  private readonly oreTally = {
    amount: 0,
    bornAt: Number.NEGATIVE_INFINITY,
    lastAt: Number.NEGATIVE_INFINITY,
    ship: { x: 0, y: 0 },
  };
  private alarmAt = Number.NEGATIVE_INFINITY;
  private panels: readonly HudRect[] = [];
  private goal: HudRect = { x: 0, y: 0, width: 0, height: 0 };
  private readonly downed = new Set<string>();

  /** Watch the frame's model for payouts and alarms. */
  observe(model: HudModel, ship: HudFxShip, now: number): void {
    if (Number.isNaN(this.startedAt)) {
      this.startedAt = now;
    }
    const settling = now - this.startedAt < SETTLE_MS;
    const { pilot } = model;
    const offloading = pilot.cargo > 0 && ship.intake !== null;
    if (offloading || (pilot.tow !== null && pilot.tow.distance < RUN_UP_RANGE)) {
      quietUntil = Math.max(quietUntil, now + QUIET_MS);
    }

    // The last of the hold went into the furnace's tray, as points rather than spilled by a hit.
    const emptied = pilot.cargo === 0 && this.cargo > 0 && pilot.points > this.points;
    if (emptied && ship.intake !== null && !settling) {
      playCue('ore-drop');
    }

    if (Number.isNaN(this.points) || settling || pilot.points < this.points) {
      this.points = pilot.points;
    } else if (pilot.points > this.points) {
      this.gather(pilot.points - this.points, ship, now);
      this.points = pilot.points;
    }
    this.claimDelivery(now);

    const beat = this.gathering;
    if (beat?.furnace === true) {
      this.voiceCount(beat, now);
      if (beat.material && !beat.sung) {
        beat.sung = true;
        playPayoutFanfare(now - beat.born);
      }
    }
    // A rock still on its way in joins the cargo already banked, so the pair is one payout.
    const runUp = pilot.tow !== null && pilot.tow.distance < RUN_UP_RANGE;
    const hold = rewardTier(beat?.amount ?? 0).hold;
    const settled = now - (beat?.lastRise ?? now) >= hold && !offloading && !runUp;
    const overdue = now - (beat?.born ?? now) >= (runUp ? GATHER_RUN_UP_MAX_MS : GATHER_MAX_MS);
    if (beat && (settled || overdue)) {
      beat.flyAt = now;
      beat.from.x = Number.NaN;
      this.flying.push(beat);
      this.gathering = null;
      if (beat.furnace) {
        playPayoutFlight();
      }
    }
    for (let index = this.flying.length - 1; index >= 0; index--) {
      const flyer = this.flying[index] as Payout;
      if (now - flyer.flyAt >= FLY_MS) {
        this.flying.splice(index, 1);
        this.land(flyer, now);
      }
    }
    if (now < this.countUntil && now - this.lastTick >= COUNT_TICK_MS) {
      this.lastTick = now;
      const rolled = 1 - (this.countUntil - now) / ROLL_MS;
      playCue('hud-count', { semitones: Math.round(rolled * COUNT_CLIMB) });
    }
    if (this.gathering || this.flying.length > 0) {
      quietUntil = Math.max(quietUntil, now + QUIET_MS);
    }

    if (localHit.freshOre > 0) {
      // A spill takes back whatever pickups were still being counted up at the ship.
      this.oreTally.lastAt = Number.NEGATIVE_INFINITY;
      this.motes.length = 0;
    }
    if (Number.isNaN(this.cargo) || settling || pilot.cargo < this.cargo) {
      this.cargo = pilot.cargo;
    } else if (pilot.cargo > this.cargo) {
      const gained = pilot.cargo - this.cargo;
      const tally = this.oreTally;
      if (now - tally.lastAt < ORE_TALLY_MERGE_MS) {
        tally.amount += gained;
      } else {
        tally.amount = gained;
        tally.bornAt = now;
      }
      tally.lastAt = now;
      const count = Math.max(1, Math.min(MAX_ORE_MOTES, Math.ceil(gained / 4)));
      for (let i = 0; i < count && this.motes.length < MAX_ORE_MOTES * 2; i++) {
        this.motes.push({
          ink: ship.gathering ? asteroidMapInk(ship.gathering) : HUD_INK.cargo,
          origin: { x: ship.position.x, y: ship.position.y },
          born: now + i * ORE_STAGGER_MS,
        });
      }
      this.cargo = pilot.cargo;
    }

    if (!pilot.alive) {
      // What the last ship was scooping up is not the next one's.
      this.oreTally.lastAt = Number.NEGATIVE_INFINITY;
    }
    this.oreTally.ship.x = ship.position.x;
    this.oreTally.ship.y = ship.position.y;

    const critical = pilot.alive && pilot.health / pilot.maxHealth < HULL_CRITICAL;
    if (!critical) {
      this.alarmAt = Number.NEGATIVE_INFINITY;
    } else if (this.alarmAt === Number.NEGATIVE_INFINITY) {
      // The crossing itself already sounded the hull alarm; repeat it from here.
      this.alarmAt = now;
    } else if (now - this.alarmAt >= HULL_ALARM_EVERY_MS) {
      this.alarmAt = now;
      playCue('hud-hull-critical');
    }

    for (const member of model.crew) {
      if (member.you) {
        continue;
      }
      if (member.downed && !this.downed.has(member.id)) {
        this.downed.add(member.id);
        if (!settling) {
          playCue('hud-partner-down');
        }
      } else if (!member.downed) {
        this.downed.delete(member.id);
      }
    }
  }

  /** A coin for every step the figure climbs, and the stamp on the frame it shows the whole amount. */
  private voiceCount(beat: Payout, now: number): void {
    const step = Math.floor(countedShare(beat, now) * COUNT_STEPS);
    if (step <= beat.counted) {
      return;
    }
    beat.counted = step;
    if (step === COUNT_STEPS) {
      playPayoutStamp(rewardTier(beat.amount).glow);
    } else {
      playPayoutCount(step / COUNT_STEPS);
    }
  }

  private gather(amount: number, ship: HudFxShip, now: number): void {
    const beat = this.gathering;
    if (beat) {
      beat.amount += amount;
      beat.lastRise = now;
      return;
    }
    const claim =
      pendingDelivery !== null && now - pendingDelivery.at < DELIVERY_CLAIM_MS
        ? pendingDelivery
        : null;
    if (claim) {
      pendingDelivery = null;
    }
    const source = claim?.position ?? ship.intake ?? ship.position;
    this.gathering = {
      amount,
      origin: { x: source.x, y: source.y },
      furnace: claim !== null || ship.intake !== null,
      material: claim?.material ?? null,
      banked: claim === null && ship.intake !== null,
      shares: claim?.shares ?? [],
      counted: 0,
      sung: false,
      born: now,
      lastRise: now,
      flyAt: Number.NaN,
      spot: -1,
      stand: { x: Number.NaN, y: Number.NaN },
      from: { x: Number.NaN, y: Number.NaN },
      ring: { rx: 0, ry: 0, dy: 0 },
    };
    this.share(this.gathering, now);
  }

  private share(beat: Payout, now: number): void {
    if (beat.shares.length > 0) {
      this.shares = beat.shares;
      this.sharesAt = now;
    }
  }

  /** A delivery announced just after its points still names the payout's furnace and mineral. */
  private claimDelivery(now: number): void {
    const beat = this.gathering;
    if (pendingDelivery === null || !beat) {
      return;
    }
    if (beat.furnace || now - beat.born < RETARGET_MS) {
      beat.origin.x = pendingDelivery.position.x;
      beat.origin.y = pendingDelivery.position.y;
      beat.furnace = true;
      beat.material = pendingDelivery.material;
      beat.shares = pendingDelivery.shares;
      this.share(beat, now);
      pendingDelivery = null;
    }
  }

  private land(flyer: Payout, now: number): void {
    this.landedAt = now;
    if (flyer.furnace) {
      this.countUntil = now + ROLL_MS;
      this.lastTick = now;
    }
    const paidBy = flyer.material ? 'rock' : 'ore';
    playPayoutLanded(flyer.furnace ? paidBy : 'field');
  }

  /** Points not yet landed in the counter, which it does not show until they arrive. */
  heldPoints(): number {
    let held = this.gathering?.amount ?? 0;
    for (const flyer of this.flying) {
      held += flyer.amount;
    }
    return held;
  }

  /** 0..1 punch on the credits counter after a payout lands. */
  creditFlash(now: number): number {
    const t = (now - this.landedAt) / CREDIT_FLASH_MS;
    return t >= 0 && t < 1 ? (1 - t) ** 1.6 : 0;
  }

  /** 0..1 progress of the light a landed payout sends across the panel; -1 when none. */
  landedSweep(now: number): number {
    const t = (now - this.landedAt) / CREDIT_FLASH_MS;
    return t >= 0 && t < 1 ? t : -1;
  }

  /** Whether the pilot is earning: a payout is on its way in, or its landing still shows. */
  earning(now: number): boolean {
    return (
      this.gathering !== null || this.flying.length > 0 || now - this.landedAt < CREDIT_SHOWN_MS
    );
  }

  /** 0..1 how far the credits have swelled for a payout: up as it bursts, down once it is counted. */
  earningShare(now: number): number {
    const born = Math.min(
      this.gathering?.born ?? Number.POSITIVE_INFINITY,
      ...this.flying.map((flyer) => flyer.born)
    );
    const rising = Math.max(0, Math.min(1, (now - born) / CREDIT_SWELL_MS));
    const counted = now - this.landedAt;
    const falling = Math.max(0, Math.min(1, (CREDIT_SHOWN_MS - counted) / CREDIT_SWELL_MS));
    return Math.max(rising, falling);
  }

  /** Whether a payout's figure is still in the sky, over its furnace or on its way to the counter. */
  paying(): boolean {
    return this.gathering !== null || this.flying.length > 0;
  }

  /**
   * The build order to show. The server fills it the moment a rock is swallowed; the HUD keeps
   * the last reading until the payout lands, so credits and build order move on one beat.
   */
  buildOrder(live: HudObjective, now: number): HudObjective {
    const inFlight =
      this.gathering?.furnace === true ||
      this.flying.some((flyer) => flyer.furnace) ||
      (pendingDelivery !== null && now - pendingDelivery.at < DELIVERY_CLAIM_MS);
    if (inFlight) {
      this.heldOrder ??= this.shownOrder;
    } else {
      this.heldOrder = null;
    }
    this.shownOrder = this.heldOrder ?? live;
    this.orderGains.length = 0;
    for (const held of this.heldOrder?.requirements ?? []) {
      const filled = live.requirements.find(({ kind }) => kind === held.kind);
      if (held.kind !== 'points' && filled !== undefined && filled.have > held.have) {
        this.orderGains.push({ kind: held.kind, amount: filled.have - held.have });
      }
    }
    return this.shownOrder;
  }

  /** The ores the payout still on its way adds to the build order. */
  orderKinds(): readonly AsteroidMaterial[] {
    return this.orderGains.map(({ kind }) => kind);
  }

  /** 0..1 flash on the ore bar as a mote lands. */
  orePulse(now: number): number {
    const t = (now - this.orePulseAt) / ORE_PULSE_MS;
    return t >= 0 && t < 1 ? 1 - t : 0;
  }

  /** The color of the ore that last landed in the hold. */
  orePulseColor(): string {
    return this.orePulseInk;
  }

  /**
   * Paint the payout and the ore motes. `anchors` are the HUD-unit points on the pilot panel
   * they fly to and `cell` the build order's; `crewAt` finds a paid crewmate's ship; `hulls` are the
   * crew's ships in view, your own first, which no payout covers; `safe` is the playfield the panels and controls leave clear, which keeps a
   * payout at a furnace under the phone's control strip in view.
   */
  draw(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    project: WorldToScreen,
    anchors: PanelAnchors,
    cell: OrderCell,
    crewAt: (playerId: string) => Position | null,
    hulls: readonly HudHull[],
    safe: HudRect,
    counterPx: number,
    compact: boolean,
    now: number
  ): void {
    this.panels = anchors.panels;
    this.goal = anchors.goal;
    ctx.save();
    this.drawMotes(ctx, project, anchors.ore, now);
    this.requestOreTally(ctx, labels, project, compact, now);
    const full = compact ? 40 : 58;
    if (this.gathering) {
      const tier = rewardTier(this.gathering.amount);
      const big = full * tier.size;
      if (this.gathering.furnace) {
        payoutMoment.tell(this.gathering.origin, tier.glow, this.gathering.born, now);
      }
      this.drawGathering(ctx, project, this.gathering, hulls, safe, big, compact, now);
      labels.reserve(p0.x, p0.y + big * 0.15, big * 3, big * 1.6);
      labels.count(p0.x, p0.y, big * 2, big);
    }
    for (const flyer of this.flying) {
      const big = full * rewardTier(flyer.amount).size;
      this.drawFlight(
        ctx,
        project,
        flyer,
        anchors,
        cell,
        hulls,
        safe,
        big,
        counterPx,
        compact,
        now
      );
    }
    this.requestShares(ctx, labels, project, crewAt, compact, now);
    ctx.restore();
  }

  /**
   * Where the payout stands, into `p0`: over the furnace that paid it, or on whichever side of it no
   * hull is. The pilot's own ship is often still over the fire, and a reward never hides it.
   */
  private sourcePoint(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    beat: Payout,
    hulls: readonly HudHull[],
    safe: HudRect,
    big: number,
    compact: boolean,
    now: number
  ): void {
    const tier = rewardTier(beat.amount);
    ctx.font = valueFont(big, 800);
    let across = ctx.measureText(`+${formatPoints(beat.amount)}`).width / 2 + 10;
    if (beat.furnace) {
      ctx.font = valueFont(captionPx(tier, compact), 900);
      across = Math.max(across, ctx.measureText(payoutCaption(beat)).width / 2 + 10);
    }
    // The block runs from its slammed word, or the figure's own top, down to the caption.
    const room = compact ? RING_ROOM.phone : RING_ROOM.desktop;
    const over =
      big * 0.42 + (beat.furnace && tier.word !== null ? big * 0.2 + stampPx(compact) : 0);
    const under = big * 0.42 + (beat.furnace ? captionPx(tier, compact) * 1.35 : 0);
    beat.ring.rx = across + room.x;
    beat.ring.ry = (over + under) / 2 + room.y;
    beat.ring.dy = (under - over) / 2;
    const up = over + room.y;
    const down = under + room.y;
    across += room.x;
    project(p0, beat.origin);
    const spots = payoutSpots(p0, hulls, across, up, down, compact ? LIFT.phone : LIFT.desktop);
    for (const spot of spots) {
      clampInto(spot, safe, across, up, down);
    }
    const covers = (at: { x: number; y: number }, hull: HudHull): boolean =>
      Math.abs(hull.x - at.x) < across + hull.r &&
      hull.y + hull.r > at.y - up &&
      hull.y - hull.r < at.y + down;
    const own = hulls.slice(0, 1);
    const holds = spots[beat.spot];
    if (holds === undefined || own.some((hull) => covers(holds, hull))) {
      const clear = (from: readonly HudHull[]) =>
        spots.findIndex((at) => !from.some((hull) => covers(at, hull)));
      const free = clear(hulls);
      beat.spot = Math.max(0, free >= 0 ? free : clear(own));
    }
    const spot = spots[beat.spot] ?? p0;
    const { stand } = beat;
    const share = Number.isNaN(stand.x)
      ? 1
      : 1 - Math.exp(-Math.max(0, Math.min(100, now - this.drawnAt)) / STEP_MS);
    stand.x = share === 1 ? spot.x - p0.x : stand.x + (spot.x - p0.x - stand.x) * share;
    stand.y = share === 1 ? spot.y - p0.y : stand.y + (spot.y - p0.y - stand.y) * share;
    this.drawnAt = now;
    const paidAt = { x: p0.x, y: p0.y };
    p0.x += stand.x;
    p0.y += stand.y;
    // Words that grow as a rock joins banked cargo stay on the screen while the block is still moving.
    clampInto(p0, safe, across, up, down);
    stand.x = p0.x - paidAt.x;
    stand.y = p0.y - paidAt.y;
  }

  private drawGathering(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    beat: Payout,
    hulls: readonly HudHull[],
    safe: HudRect,
    big: number,
    compact: boolean,
    now: number
  ): void {
    this.sourcePoint(ctx, project, beat, hulls, safe, big, compact, now);
    const age = now - beat.born;
    const t = Math.min(1, age / POP_MS);
    // Overshoot on the way in, then a smaller punch on every installment that joins it.
    const pop = t < 1 ? 0.35 + 0.95 * Math.sin(t * Math.PI * 0.62) : 1;
    const bumpAge = now - beat.lastRise;
    const bump =
      beat.lastRise > beat.born && bumpAge < BUMP_MS ? 0.16 * (1 - bumpAge / BUMP_MS) : 0;
    const tier = rewardTier(beat.amount);
    this.halo(ctx, p0.x, p0.y, big * 1.25 * tier.size, 0.32 + bump);
    this.closeRing(ctx, beat, age, bump, compact);
    if (beat.furnace) {
      const spray = 1 - (1 - Math.min(1, age / SPRAY_MS)) ** 3;
      this.stream(ctx, p0.x, p0.y, big, spray, null, 0, coinCount(tier, compact), compact, now);
      this.nuggets(ctx, p0.x, p0.y, big, spray, null, 0, tier, compact, now);
    }
    // Counted out as it bursts; an installment that joins later shows at once, with its punch.
    const counted = beat.furnace ? countedShare(beat, now) : 1;
    const shown = Math.max(1, Math.round(beat.amount * counted));
    this.figure(ctx, `+${formatPoints(shown)}`, p0.x, p0.y, big * (pop + bump), 1);
    if (beat.furnace) {
      // Cream like the ship's own figures: a mineral's ink sinks into the furnace's glow behind it.
      ctx.globalAlpha = Math.min(1, (2 * age) / POP_MS);
      const capPx = captionPx(tier, compact);
      const capY = p0.y + big * 0.5 + capPx * 0.75;
      drawKeylined(ctx, payoutCaption(beat), p0.x, capY, capPx, '#FFF8E1');
      ctx.globalAlpha = 1;
      const stamp = (age - countFor(beat.amount)) / STAMP_MS + 1;
      if (tier.word !== null && stamp > 0) {
        // Slammed down onto the figure from twice its size, and a flash where it lands.
        const landed = Math.min(1, stamp);
        const wordPx = stampPx(compact) * (1 + (1 - landed) ** 2);
        ctx.globalAlpha = landed;
        drawKeylined(ctx, tier.word, p0.x, p0.y - big * 0.7, wordPx, '#FFF8E1');
        const glint = 1 - Math.min(1, Math.max(0, stamp - 1) / 1.6);
        if (stamp >= 1 && glint > 0) {
          ctx.globalAlpha = 1;
          this.halo(ctx, p0.x, p0.y - big * 0.7, wordPx * 3.4, 0.5 * glint);
        }
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawFlight(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    flyer: Payout,
    { points: anchor, goal }: PanelAnchors,
    cell: OrderCell,
    hulls: readonly HudHull[],
    safe: HudRect,
    big: number,
    counterPx: number,
    compact: boolean,
    now: number
  ): void {
    if (Number.isNaN(flyer.from.x)) {
      this.sourcePoint(ctx, project, flyer, hulls, safe, big, compact, now);
      flyer.from.x = p0.x;
      flyer.from.y = p0.y;
    }
    const t = Math.min(1, (now - flyer.flyAt) / FLY_MS);
    // Lift off gently, then speed into the counter so it lands with weight, without a jump
    // between frames on a slow device.
    const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
    const ax = flyer.from.x;
    const ay = flyer.from.y;
    // The throw rises first and swings across into the counter: the control point sits above
    // the source and level with the counter's row, never above it, so the arc reads as aimed
    // at the counter rather than at the top of the screen.
    const cx = ax + (anchor.x - ax) * 0.15;
    const cy = Math.max(anchor.y + (compact ? 24 : 36), ay + (anchor.y - ay) * 0.85);
    for (let ghost = 6; ghost >= 1; ghost--) {
      const back = Math.max(0, eased - ghost * 0.04);
      bezier(along, ax, ay, cx, cy, anchor.x, anchor.y, back);
      passGoal(along, anchor, goal, compact ? COIN_R.phone : COIN_R.desktop);
      ctx.globalAlpha = 0.6 * (1 - ghost / 7);
      ctx.fillStyle = ghost % 2 === 0 ? '#FFF8E1' : HUD_INK.points;
      ctx.beginPath();
      ctx.arc(along.x, along.y, (compact ? 3 : 4) * (1 - ghost / 8), 0, Math.PI * 2);
      ctx.fill();
    }
    if (flyer.furnace) {
      ctx.globalAlpha = 1;
      const tier = rewardTier(flyer.amount);
      this.stream(ctx, ax, ay, big, 1, anchor, t, coinCount(tier, compact), compact, now);
      this.nuggets(ctx, ax, ay, big, 1, cell, t, tier, compact, now);
    }
    const coin = compact ? COIN_R.phone : COIN_R.desktop;
    bezier(along, ax, ay, cx, cy, anchor.x, anchor.y, eased);
    passGoal(along, anchor, goal, coin);
    // The ring draws in on the figure as it nears the panels and has shrunk it to a coin before it
    // meets one, so no payout ever prints over a word there: the coin alone runs on to the star.
    const size = big + (counterPx * 1.1 - big) * eased;
    ctx.font = valueFont(size, 800);
    const text = `+${formatPoints(flyer.amount)}`;
    const half = ctx.measureText(text).width / 2 + size * 0.4;
    const free = Math.max(0, Math.min(1, (clearanceOf(along, this.panels) - coin) / half));
    const leaving = Math.min(1, eased / 0.3);
    const whole = 1 - (1 - free) * leaving;
    const drawn = Math.min(1, eased / 0.5);
    const rx = flyer.ring.rx + (half + 8 - flyer.ring.rx) * drawn;
    const ry = flyer.ring.ry + (size * 0.75 - flyer.ring.ry) * drawn;
    ctx.globalAlpha = 1;
    drawWordRing(
      ctx,
      {
        x: along.x,
        y: along.y + flyer.ring.dy * (1 - drawn),
        rx: coin + Math.max(0, rx - coin) * whole,
        ry: coin + Math.max(0, ry - coin) * whole,
      },
      0,
      'gold',
      compact ? 1.8 : 2.4
    );
    if (whole < 0.35) {
      pointsIcon(ctx, along.x, along.y, coin * (1 - whole));
    }
    this.figure(ctx, text, along.x, along.y, size * whole, Math.min(1, whole * 2.5));
  }

  /** The payout's ring: its pieces come in from all round, close on the words and stay whole. */
  private closeRing(
    ctx: CanvasRenderingContext2D,
    { ring: { rx, ry, dy } }: Payout,
    age: number,
    bump: number,
    compact: boolean
  ): void {
    const still = !canvasManager.camera.allowsMotion();
    const t = still ? 1 : Math.min(1, age / RING_MS);
    const open = (1 - t) ** 2;
    const size = 1 + 0.45 * open + bump * 0.4;
    ctx.save();
    ctx.globalAlpha = Math.min(1, age / 120);
    drawWordRing(
      ctx,
      { x: p0.x, y: p0.y + dy, rx: rx * size, ry: ry * size },
      open,
      'gold',
      compact ? 2 : 2.8,
      // It flares as it closes, then burns on.
      still ? 0.5 : 0.5 + 0.5 * Math.max(0, 1 - Math.abs(age - RING_MS) / 260)
    );
    ctx.restore();
  }

  /**
   * The ore the rock carried, on its way to the build order: nuggets thrown out past the stars,
   * then drawn into their own mineral's cell. A barren rock carries none, so it throws none.
   */
  private nuggets(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    big: number,
    spray: number,
    cell: OrderCell | null,
    flight: number,
    tier: Tier,
    compact: boolean,
    now: number
  ): void {
    const most = (compact ? NUGGETS.phone : NUGGETS.desktop) * Math.min(1, tier.pieces / 1.9);
    for (const { kind, amount } of this.orderGains) {
      const count = Math.round(Math.min(most, Math.max(4, amount)));
      const goal = cell?.(kind) ?? null;
      const ink = asteroidMapInk(kind);
      if (cell === null || goal !== null) {
        this.stream(ctx, x, y, big * 1.25, spray, goal, flight, count, compact, now, ink);
      }
    }
  }

  /**
   * What each crewmate the rock paid earned, by their ship while you count yours. It takes its
   * place with the other words on the playfield, so it never prints on a panel.
   */
  private requestShares(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    project: WorldToScreen,
    crewAt: (playerId: string) => Position | null,
    compact: boolean,
    now: number
  ): void {
    const age = now - this.sharesAt;
    if (age < 0 || age >= SHARE_MS) {
      return;
    }
    const t = age / SHARE_MS;
    const pop = Math.min(1, age / 160);
    for (const { playerId, points } of this.shares) {
      const at = crewAt(playerId);
      if (at === null) {
        continue;
      }
      project(p0, at);
      const px = (compact ? 18 : 24) * (0.5 + 0.5 * pop + 0.25 * Math.sin(pop * Math.PI));
      const text = `+${formatPoints(points)}`;
      ctx.font = valueFont(px, 800);
      const width = ctx.measureText(text).width + 6;
      const up = (compact ? 46 : 58) + 12 * t;
      const out = (compact ? 30 : 42) + width / 2;
      labels.request({
        id: `share-${playerId}`,
        rank: LABEL_RANK.oreGain,
        width,
        height: px + 2,
        spots: [
          { x: p0.x, y: p0.y - up },
          { x: p0.x + out, y: p0.y },
          { x: p0.x - out, y: p0.y },
          { x: p0.x, y: p0.y + up },
        ],
        paint: (target, x, y) => {
          target.globalAlpha *= t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
          drawKeylined(target, text, x, y, px, HUD_INK.points);
        },
      });
    }
  }

  /**
   * A payout's pieces, gold stars or nuggets of `ore` ink: thrown out round the figure (`spray`
   * 0..1), then drawn into their gauge one after another as `flight` runs 0..1, the last on the
   * frame the figure lands.
   */
  private stream(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    big: number,
    spray: number,
    anchor: { x: number; y: number } | null,
    flight: number,
    count: number,
    compact: boolean,
    now: number,
    ore: string | null = null
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = i * GOLDEN_ANGLE + now / 2600 + (ore === null ? 0 : 1);
      const reach = big * (0.95 + 0.75 * ((i * 0.618) % 1)) * spray;
      const sx = x + Math.cos(angle) * reach;
      const sy = y + Math.sin(angle) * reach * 0.72;
      let px = sx;
      let py = sy;
      let size = (compact ? 6.5 : 9) * (0.7 + 0.3 * Math.sin(now / 90 + i * 2));
      if (anchor) {
        const leave = (i / count) * 0.45;
        const t = Math.max(0, Math.min(1, (flight - leave) / (1 - 0.45)));
        if (t >= 1) {
          continue;
        }
        const eased = t * t;
        // Each piece swings out on its own side before it dives into the counter.
        const swing = (i % 2 === 0 ? 1 : -1) * (40 + (i % 5) * 16);
        const dx = anchor.x - sx;
        const dy = anchor.y - sy;
        const length = Math.hypot(dx, dy) || 1;
        bezier(
          p2,
          sx,
          sy,
          sx + dx * 0.4 - (dy / length) * swing,
          sy + dy * 0.4 + (dx / length) * swing,
          anchor.x,
          anchor.y,
          eased
        );
        if (ore === null) {
          passGoal(p2, anchor, this.goal, 4);
        }
        px = p2.x;
        py = p2.y;
        size *= 1 - 0.35 * eased;
        if (clearanceOf(p2, this.panels) === 0) {
          // Over a panel's words they are sparks.
          size *= 0.5;
        }
      }
      if (ore === null) {
        pointsIcon(ctx, px, py, size);
      } else {
        nugget(ctx, px, py, size * 1.1, now / 110 + i, ore);
      }
    }
  }

  /** What the last few pickups added to the hold, as one figure rising beside the ship. */
  private requestOreTally(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    project: WorldToScreen,
    compact: boolean,
    now: number
  ): void {
    const { amount, bornAt, lastAt, ship } = this.oreTally;
    const age = now - lastAt;
    // While the ship still says what it lost, scooping some of it back is no good news to pop.
    const losing = now - localHit.at() < LOSS_FIGURE_MS;
    if (amount < 1 || age < 0 || age >= ORE_TALLY_MS || losing) {
      return;
    }
    project(p0, ship);
    const pop = Math.min(1, (now - bornAt) / 140);
    const bump = age < 140 ? 0.25 * (1 - age / 140) : 0;
    const t = age / ORE_TALLY_MS;
    const px = (compact ? 17 : 20) * (0.5 + 0.5 * pop + bump);
    const text = `+${Math.round(amount)} ORE`;
    ctx.font = valueFont(px, 800);
    const width = ctx.measureText(text).width + 6;
    const out = (compact ? 30 : 38) + width / 2;
    const up = (compact ? 50 : 60) + 12 * t;
    labels.request({
      id: 'ore-gain',
      rank: LABEL_RANK.oreGain,
      width,
      height: px + 2,
      spots: [
        { x: p0.x + out, y: p0.y - up },
        { x: p0.x - out, y: p0.y - up },
        { x: p0.x + out, y: p0.y + up },
        { x: p0.x - out, y: p0.y + up },
        { x: p0.x, y: p0.y - up - 26 },
      ],
      paint: (target, x, y) => {
        target.globalAlpha *= t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
        target.font = valueFont(px, 800);
        target.textAlign = 'center';
        target.textBaseline = 'middle';
        target.lineJoin = 'round';
        target.lineWidth = 4;
        target.strokeStyle = 'rgba(6, 10, 20, 0.9)';
        target.strokeText(text, x, y);
        target.fillStyle = HUD_INK.cargo;
        target.fillText(text, x, y);
      },
    });
  }

  /** A soft gold glow behind the figure, so it reads over fire and bright rock. */
  private halo(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, `rgba(253, 230, 138, ${alpha.toFixed(3)})`);
    glow.addColorStop(1, 'rgba(253, 230, 138, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  private figure(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    px: number,
    alpha: number
  ): void {
    if (alpha <= 0) {
      return;
    }
    ctx.globalAlpha = alpha;
    ctx.font = valueFont(px, 800);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, px * 0.16);
    ctx.strokeStyle = 'rgba(40, 18, 0, 0.92)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = HUD_INK.points;
    ctx.fillText(text, x, y);
    // A pale top light on the figure, so it reads as a lit gold token.
    ctx.globalAlpha = alpha * 0.45;
    ctx.fillStyle = '#FFF8E1';
    ctx.fillText(text, x, y - px * 0.06);
    ctx.globalAlpha = 1;
  }

  private drawMotes(
    ctx: CanvasRenderingContext2D,
    project: WorldToScreen,
    anchor: { x: number; y: number },
    now: number
  ): void {
    for (let index = this.motes.length - 1; index >= 0; index--) {
      const mote = this.motes[index] as OreMote;
      const age = now - mote.born;
      if (age < 0) {
        continue;
      }
      if (age >= ORE_FLY_MS) {
        this.motes.splice(index, 1);
        this.orePulseAt = now;
        this.orePulseInk = mote.ink;
        playCue('hud-ore');
        continue;
      }
      project(p0, mote.origin);
      const t = age / ORE_FLY_MS;
      const eased = t * t;
      const cx = p0.x + (anchor.x - p0.x) * 0.2;
      const cy = Math.min(p0.y, anchor.y) - 40;
      bezier(along, p0.x, p0.y, cx, cy, anchor.x, anchor.y, eased);
      // A nugget turning over as it goes, never a streak: streaks are shots.
      nugget(ctx, along.x, along.y, 5.2 - 1.4 * eased, age / 70 + index, mote.ink);
    }
  }

  reset(): void {
    this.gathering = null;
    this.flying.length = 0;
    this.motes.length = 0;
    this.points = Number.NaN;
    this.cargo = Number.NaN;
    this.startedAt = Number.NaN;
    this.landedAt = Number.NEGATIVE_INFINITY;
    this.heldOrder = null;
    this.shownOrder = null;
    this.orderGains.length = 0;
    this.shares = [];
    this.sharesAt = Number.NEGATIVE_INFINITY;
    this.countUntil = Number.NEGATIVE_INFINITY;
    this.orePulseAt = Number.NEGATIVE_INFINITY;
    this.oreTally.amount = 0;
    this.oreTally.lastAt = Number.NEGATIVE_INFINITY;
    this.alarmAt = Number.NEGATIVE_INFINITY;
    this.downed.clear();
    payoutMoment.reset();
    pendingDelivery = null;
    quietUntil = Number.NEGATIVE_INFINITY;
    engagedUntil = Number.NEGATIVE_INFINITY;
  }
}

function coinCount(tier: Tier, compact: boolean): number {
  return Math.round((compact ? COINS.phone : COINS.desktop) * tier.pieces);
}

/** A piece of ore turning over as it flies, never a streak: streaks are shots. */
function nugget(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  turn: number,
  ink: string
): void {
  ctx.beginPath();
  for (let corner = 0; corner < 5; corner++) {
    const a = turn + (corner / 5) * Math.PI * 2;
    ctx.lineTo(x + Math.cos(a) * size, y + Math.sin(a) * size);
  }
  ctx.closePath();
  ctx.fillStyle = ink;
  ctx.fill();
  ctx.strokeStyle = 'rgba(6, 10, 20, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.fillRect(x - size * 0.45, y - size * 0.5, size * 0.55, size * 0.4);
}
