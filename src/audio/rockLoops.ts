/**
 * What rock sounds like between the hits: a worn deposit goes on groaning and
 * cracking until it breaks or is left alone, and a contact that keeps rubbing
 * scrapes for as long as it lasts instead of knocking over and over. Fed by
 * `worldSounds.ts` as the events arrive and advanced once per drawn frame.
 */
import type { Position } from '../../shared-types';
import { type LoopVoice, playCue, soundEngine } from './soundEngine';
import { planBoundPlayback } from './spatialAudio';

const lerp = (from: number, to: number, at: number): number => from + (to - from) * at;

/** Wear at which a deposit starts to sound by itself. */
const STRESS_FROM = 0.2;
/** How long (ms) a worn deposit goes on after its last chip, and the fade at the end of it. */
const STRESS_HOLD_MS = 4000;
const STRESS_FADE_MS = 1500;
/** Time between cracks (ms) on a deposit barely worn and on one about to break, and how far each strays. */
const STRESS_GAP_MS = [1150, 330] as const;
const STRESS_GAP_SPREAD = 0.45;
/** Louder and higher as the deposit nears its break: extra dB at no wear and at full wear. */
const STRESS_DB = [-7, 3] as const;
/** A wingman's deposit complains this far under the pilot's own, dB. */
const WING_STRESS_DB = -7;

interface WornRock {
  asteroidId: string;
  at: Position;
  own: boolean;
  wear: number;
  chippedAt: number;
  nextCrackAt: number;
}

/** The one deposit being heard: the pilot's own, or failing that a wingman's near by. */
let worn: WornRock | null = null;
let groan: LoopVoice | null = null;

function nextGap(wear: number): number {
  const spread = 1 + STRESS_GAP_SPREAD * (Math.random() * 2 - 1);
  return lerp(STRESS_GAP_MS[0], STRESS_GAP_MS[1], wear) * spread;
}

/** A chip left `asteroidId` this worn (0..1). */
export function noteRockWorn(
  rock: { asteroidId: string; at: Position; own: boolean; wear: number },
  now: number
): void {
  const holds = worn !== null && now - worn.chippedAt < STRESS_HOLD_MS;
  if (worn?.own === true && !rock.own && holds) {
    return;
  }
  const same = worn?.asteroidId === rock.asteroidId;
  worn = {
    ...rock,
    chippedAt: now,
    // The first crack comes after the chip's own grit has settled, never on the next shot.
    nextCrackAt: same && worn ? worn.nextCrackAt : now + 0.6 * nextGap(rock.wear),
  };
}

/** The deposit broke, was swallowed or left the field. */
export function forgetWornRock(asteroidId: string): void {
  if (worn?.asteroidId === asteroidId) {
    worn = null;
  }
}

function stopGroan(fadeSeconds: number): void {
  groan?.stop(fadeSeconds);
  groan = null;
}

function updateStress(now: number): void {
  const age = worn === null ? Number.POSITIVE_INFINITY : now - worn.chippedAt;
  if (worn === null || age > STRESS_HOLD_MS + STRESS_FADE_MS) {
    worn = null;
    stopGroan(0.12);
    return;
  }
  const { at, own, wear } = worn;
  const plan = planBoundPlayback(at);
  if (wear < STRESS_FROM || !plan.shouldPlay) {
    stopGroan(0.3);
    return;
  }
  const strain = (wear - STRESS_FROM) / (1 - STRESS_FROM);
  const fade = Math.min(1, Math.max(0, 1 - (age - STRESS_HOLD_MS) / STRESS_FADE_MS));
  if (now >= worn.nextCrackAt && fade === 1) {
    worn.nextCrackAt = now + nextGap(strain);
    playCue('rock-stress', {
      at,
      levelDb: lerp(STRESS_DB[0], STRESS_DB[1], strain) + (own ? 0 : WING_STRESS_DB),
    });
  }
  if (groan && !groan.alive) {
    groan = null;
  }
  groan ??= soundEngine.startLoop('rock-groan');
  const level = (0.012 + 0.075 * strain ** 1.5) * (own ? 1 : 0.45) * plan.volumeScale * fade;
  groan?.set(level, 0.8 + 0.4 * strain, 600 + 3200 * strain, 0.15, plan.pan);
}

/** Two contacts this close together (world units) and in time (ms) are one body rubbing, not two blows. */
const RUB_REACH = 170;
const RUB_WITHIN_MS = 650;
/** A rub ends this long (ms) after its last contact. */
const RUB_HOLD_MS = 350;

interface Rub {
  at: Position;
  /** 0..1 how hard the last contact pressed. */
  force: number;
  lastAt: number;
}

/** The last contact near the pilot, and whether the ones after it have turned it into a rub. */
let contact: Rub | null = null;
let rubbing = false;
let scrape: LoopVoice | null = null;

/**
 * A contact at `at`; returns whether it continues one already rubbing there,
 * in which case the scrape carries it and it must not knock again.
 */
export function noteContact(at: Position, force: number, now: number): boolean {
  const continues =
    contact !== null &&
    now - contact.lastAt < RUB_WITHIN_MS &&
    Math.hypot(at.x - contact.at.x, at.y - contact.at.y) < RUB_REACH;
  contact = { at: { x: at.x, y: at.y }, force: Math.min(1, Math.max(0, force)), lastAt: now };
  rubbing = continues;
  return continues;
}

function updateScrape(now: number): void {
  const plan =
    contact !== null && rubbing && now - contact.lastAt < RUB_HOLD_MS
      ? planBoundPlayback(contact.at)
      : null;
  if (contact === null || plan === null || !plan.shouldPlay) {
    scrape?.stop(0.25);
    scrape = null;
    return;
  }
  if (scrape && !scrape.alive) {
    scrape = null;
  }
  scrape ??= soundEngine.startLoop('rock-scrape');
  scrape?.set(
    (0.03 + 0.08 * contact.force) * plan.volumeScale,
    0.8 + 0.35 * contact.force,
    1400 + 5000 * contact.force,
    0.07,
    plan.pan
  );
}

/** Advance both sounds; called once per drawn frame. */
export function updateRockLoops(now: number): void {
  updateStress(now);
  updateScrape(now);
}

/** Silence both and forget the rocks when a game session starts or ends. */
export function resetRockLoops(): void {
  worn = null;
  contact = null;
  rubbing = false;
  stopGroan(0.12);
  scrape?.stop(0.12);
  scrape = null;
}
