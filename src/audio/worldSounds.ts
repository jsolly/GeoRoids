/**
 * Multi-cue moments: one game event that the mix voices as several layers.
 */
import { ROID } from '../../shared/constants/gameplay';
import { IMPACT } from '../../shared/physics/impact';
import type { AsteroidMaterial, ImpactEvent, Position } from '../../shared-types';
import { getRunningMixer } from './audioRuntime';
import { holdBandForDelivery, playStinger, readScoreChord, resumeScoreAfterDeath } from './music';
import {
  forgetWornRock,
  noteContact,
  noteRockWorn,
  resetRockLoops,
  updateRockLoops,
} from './rockLoops';
import { rewardShift } from './scoreSheet';
import { noteRockBroken } from './scoreState';
import { playCue } from './soundEngine';

interface RockDestruction {
  asteroidId: string;
  at: Position;
  material?: AsteroidMaterial;
  size: number;
  consumedBy?: 'furnace';
  /** The server broke it in a towed-cargo smash (`AsteroidDestroyEvent.cause`). */
  smash?: boolean;
  /** It was on some pilot's tow line, which parts with it. */
  towed?: boolean;
}

/** Rocks remembered by who chipped them last; past this the oldest is forgotten. */
const SHOOTER_MEMORY = 256;
/** Whether the local pilot landed the last chip on each rock still in the field. */
const chippedByPilot = new Map<string, boolean>();

/** A chip landed on a rock: remember whether it was the pilot's, so its break sounds in front or behind. */
function noteRockChip(asteroidId: string, own: boolean): void {
  chippedByPilot.delete(asteroidId);
  chippedByPilot.set(asteroidId, own);
  if (chippedByPilot.size > SHOOTER_MEMORY) {
    const oldest = chippedByPilot.keys().next().value;
    if (oldest !== undefined) {
      chippedByPilot.delete(oldest);
    }
  }
}

/**
 * Sounds waiting for the frame that draws their event. A break reaches the
 * client between frames; the shatter is drawn on the next presented scene,
 * so its sound is held for that frame rather than leading the picture.
 */
const frameSounds: Array<{ queuedAt: number; play: () => void }> = [];
/** Rocks destroyed since the last frame: a knock at one of them is part of its break and stays silent. */
const frameBreaks: Position[] = [];
/** A knock this close (world units) to a rock breaking on the same frame belongs to the break. */
const BREAK_COVERS = 220;
/** A held sound older than this (ms) when its frame comes is dropped: the tab was hidden or the scene stalled. */
const FRAME_SOUND_MAX_WAIT_MS = 600;
/** Frame gaps longer than this (ms) are a stall, not the frame rate, and are left out of the average. */
const FRAME_GAP_MAX_MS = 600;
/** Smoothing of the measured frame period: about the last five frames. */
const FRAME_PERIOD_SMOOTHING = 0.2;
/**
 * Share of a frame period between building a frame's scene and that frame
 * reaching the screen. Measured over 41 hits in the harness's desktop and phone
 * captures, a frame shows a whole period after its scene is built, from ten
 * frames a second down to three; a little under that, since a sound that
 * trails its flash reads as late sooner than one that leads it.
 */
const PRESENT_SHARE = 0.9;
let lastFrameAt: number | null = null;
/** Running average of the time between frames, ms. */
let framePeriodMs = 1000 / 60;

/**
 * Seconds from the moment a frame's scene is built until it reaches the
 * screen, less the audio output's own latency: a sound voiced from that frame
 * waits this long, so it lands with its picture. On a 60 Hz display this is
 * a few milliseconds, and on a slow phone drawing ten frames a second it holds a
 * break's crack back about 80 ms rather than letting it lead the flash.
 */
function framePresentationDelay(): number {
  const context = getRunningMixer()?.context;
  const output = context ? context.outputLatency || context.baseLatency || 0 : 0;
  return Math.max(0, (PRESENT_SHARE * framePeriodMs) / 1000 - output);
}

/** Voice every sound held for this frame; called once the frame's scene is built. */
export function flushFrameSounds(now: number): void {
  const gap = lastFrameAt === null ? null : now - lastFrameAt;
  if (gap !== null && gap < FRAME_GAP_MAX_MS) {
    framePeriodMs += (gap - framePeriodMs) * FRAME_PERIOD_SMOOTHING;
  }
  lastFrameAt = now;
  const due = frameSounds.splice(0);
  for (const sound of due) {
    if (now - sound.queuedAt <= FRAME_SOUND_MAX_WAIT_MS) {
      sound.play();
    }
  }
  frameBreaks.length = 0;
  updateRockLoops(now);
}

/** Forget chip owners and held sounds when a game session starts or ends. */
export function resetWorldSounds(): void {
  chippedByPilot.clear();
  frameSounds.length = 0;
  frameBreaks.length = 0;
  resetRockLoops();
  lastFrameAt = null;
  framePeriodMs = 1000 / 60;
}

interface RockChip {
  asteroidId: string;
  at: Position;
  /** The local pilot landed it. */
  own: boolean;
  material?: AsteroidMaterial;
  /** 0..1 how worn the chip left the rock. */
  wear?: number;
}

/** A chip landed on a rock that held; voiced on the frame that draws its flash. */
export function playRockChip(chip: RockChip, now: number): void {
  noteRockChip(chip.asteroidId, chip.own);
  if (chip.wear !== undefined) {
    noteRockWorn({ ...chip, wear: chip.wear }, now);
  }
  frameSounds.push({
    queuedAt: now,
    play: () =>
      playCue(chip.own ? 'mining-hit' : 'wing-hit', {
        at: chip.at,
        ...(chip.material ? { material: chip.material } : {}),
        ...(chip.wear === undefined ? {} : { progress: chip.wear }),
        delaySeconds: framePresentationDelay(),
      }),
  });
}

/** A rock broke or a furnace took it; voiced on the frame that draws it (`flushFrameSounds`). */
export function playRockDestroyed(event: RockDestruction, now: number): void {
  const own = chippedByPilot.get(event.asteroidId) === true;
  chippedByPilot.delete(event.asteroidId);
  forgetWornRock(event.asteroidId);
  frameBreaks.push({ x: event.at.x, y: event.at.y });
  frameSounds.push({
    queuedAt: now,
    play: () => voiceRockDestroyed(event, own),
  });
}

function voiceRockDestroyed(event: RockDestruction, own: boolean): void {
  const { at, material } = event;
  const delaySeconds = framePresentationDelay();
  if (event.consumedBy === 'furnace') {
    playCue('furnace-swallow', { at, delaySeconds });
    return;
  }
  // Square root, so an ordinary mining break still lands with most of a big one's weight.
  const intensity = Math.sqrt(Math.min(1, event.size / ROID.COLOSSAL_MIN_SIZE));
  // A smash carries every layer of a break, heavier, so it replaces it. Both
  // rocks of a smash arrive in one broadcast; the cue's flam guard voices the pair once.
  // A smash is everyone's moment; a mining break is loudest for whoever landed it.
  const front = event.smash === true || own;
  playCue(event.smash === true ? 'tow-smash' : own ? 'rock-break' : 'wing-break', {
    at,
    ...(material ? { material } : {}),
    intensity,
    delaySeconds,
  });
  if (event.towed === true) {
    playCue('tow-snap', { at, delaySeconds });
  }
  if (own && event.smash !== true) {
    noteRockBroken(event.size, delaySeconds);
  }
  if (front) {
    // The band answers on the hit, as the tail under it.
    playStinger(event.smash === true ? 'smash' : 'break', { at, delaySeconds });
  }
}

/** Shares of health at which the hull alarm sounds once, as the hull falls past them. */
const HULL_ALARM_LINES = [0.4, 0.2] as const;
/**
 * The lowest warning line the hull has fallen past since it was last above
 * the first; a hit on a repaired or respawned hull re-arms every line.
 */
let alarmedBelow = 1;
/**
 * A hull ground against a rock takes a hit on every contact; after the first
 * blow, the next ones within this long are only a scuff of the plate, so the pilot
 * hears one heavy hit and then the grinding, not a wall of equal blows, and
 * the score is not told of danger again by each of them.
 */
const HULL_REPEAT_MS = 900;
let lastHullHitAt = Number.NEGATIVE_INFINITY;

/**
 * The local hull took a hit; `remaining` is the share of health left. Called
 * on the frame the hit is drawn, so the crunch lands with the red flash.
 */
export function playHullDamage(remaining: number, now: number): void {
  const left = Math.min(1, Math.max(0, remaining));
  if (left >= (HULL_ALARM_LINES[0] ?? 1)) {
    alarmedBelow = 1;
  }
  const repeat = now - lastHullHitAt < HULL_REPEAT_MS;
  lastHullHitAt = now;
  playCue(repeat ? 'hull-scuff' : 'hull-damage', {
    intensity: 1 - left * 0.5,
    delaySeconds: framePresentationDelay(),
  });
  if (!repeat) {
    playStinger('hurt', { delaySeconds: framePresentationDelay() });
  }
  const crossed = HULL_ALARM_LINES.filter((line) => left > 0 && left < line && line < alarmedBelow);
  const lowest = crossed.at(-1);
  if (lowest !== undefined) {
    alarmedBelow = lowest;
    playCue('hull-alarm', { progress: lowest === HULL_ALARM_LINES[1] ? 1 : 0 });
  }
}

/** A blow spilled `ore` from the hold; voiced like `playHullDamage`, with the figure it throws. */
export function playCargoSpill(ore: number): void {
  playCue('cargo-spill', {
    intensity: Math.min(1, 0.4 + ore / 400),
    delaySeconds: framePresentationDelay(),
  });
}

/**
 * A furnace took a rock at `at` that pays the pilot: the band stops with the swallow's hit, on
 * the frame that draws it, and waits for the payout (`playPayoutLanded`).
 */
export function playDeliveryAccepted(at: Position, now: number): void {
  frameSounds.push({
    queuedAt: now,
    play: () => holdBandForDelivery(at, framePresentationDelay()),
  });
}

/**
 * A payout's figure landed in the HUD's credits counter, heard on the frame that shows it. A
 * furnace's rings the counter's confirm, and a delivered rock adds the reward chord, its coin
 * glitter and the delivery stinger, which brings the band back in on the next downbeat. Points
 * earned in the field are a light tick.
 */
export function playPayoutLanded(source: 'rock' | 'ore' | 'field'): void {
  const delaySeconds = framePresentationDelay();
  playCue(source === 'field' ? 'hud-ore' : 'hud-credit', { delaySeconds });
  if (source === 'rock') {
    playCue('furnace-reward', {
      delaySeconds,
      semitones: rewardShift(readScoreChord(delaySeconds) ?? 'C'),
    });
    playStinger('delivery', { delaySeconds });
  }
}

/** Town Square grew a level. */
export function playSettlementMilestone(): void {
  playCue('furnace-reward', { semitones: rewardShift(readScoreChord() ?? 'C') });
  playStinger('milestone');
}

/** A ship broke apart; the local pilot also hears the band run down and stop with it. */
export function playShipDestroyed(at: Position, local: boolean): void {
  playCue('ship-death', local ? {} : { at });
  if (local) {
    playStinger('death');
  }
}

/** A ship assembled again; the local pilot's brings the band back. */
export function playShipRespawned(at: Position, local: boolean): void {
  playCue('respawn', local ? {} : { at });
  if (local) {
    resumeScoreAfterDeath();
  }
}

/** Contacts gentler than these (speed change, px per tick) never knock: they only feed a scrape. */
const ROCK_KNOCK_SPEED = 0.5;
const HULL_KNOCK_SPEED = 0.35;

/** How far the gentlest clatter between loose rocks sits under the hardest, dB. */
const CLATTER_RANGE_DB = 9;

/**
 * Physical contacts the server saw near the pilot since its last broadcast.
 * The hardest blow to a hull or towed cargo knocks by its force (a crushing
 * blow at full weight) and the hardest clash between loose rocks clatters
 * quietly, fainter the gentler it was; the rest of the batch is left to the
 * picture. A contact that goes on at the same spot is a rub: one scrape
 * carries it (`rockLoops.ts`), so grinding along a rock is a single sound
 * rather than a run of knocks. They wait for the frame that draws them, where
 * a rock breaking at the same spot swallows its own knock.
 */
export function playImpacts(impacts: readonly ImpactEvent[], now: number): void {
  let knock: ImpactEvent | undefined;
  let clatter: ImpactEvent | undefined;
  for (const impact of impacts) {
    if (impact.meteor) {
      frameSounds.push({
        queuedAt: now,
        play: () =>
          playCue('meteor-burst', {
            at: impact.position,
            intensity: 1,
            delaySeconds: framePresentationDelay(),
          }),
      });
    } else if (impact.kinds.some((kind) => kind !== 'rock')) {
      knock =
        knock && (knock.smash || (!impact.smash && knock.speed >= impact.speed)) ? knock : impact;
    } else {
      clatter = clatter && clatter.speed >= impact.speed ? clatter : impact;
    }
  }
  // The pilot's own contact is the one that may rub; loose rocks only when nothing touches the ship.
  const pressing = knock ?? clatter;
  const rubs =
    pressing !== undefined && !pressing.smash
      ? noteContact(pressing.position, pressing.speed / IMPACT.HULL_CRUSH, now)
      : false;
  for (const [cue, impact, floor] of [
    ['impact', knock, HULL_KNOCK_SPEED],
    ['rock-knock', clatter, ROCK_KNOCK_SPEED],
  ] as const) {
    if (impact && (impact.smash || impact.speed >= floor) && !(rubs && impact === pressing)) {
      frameSounds.push({ queuedAt: now, play: () => voiceKnock(cue, impact) });
    }
  }
}

function voiceKnock(cue: 'impact' | 'rock-knock', impact: ImpactEvent): void {
  const at = impact.position;
  if (frameBreaks.some((spot) => Math.hypot(spot.x - at.x, spot.y - at.y) < BREAK_COVERS)) {
    return;
  }
  // A cargo smash lands at full weight however the speed split.
  const force = impact.smash ? 1 : Math.min(1, impact.speed / IMPACT.HULL_CRUSH);
  playCue(cue, {
    at,
    intensity: force,
    delaySeconds: framePresentationDelay(),
    ...(cue === 'rock-knock' ? { levelDb: -CLATTER_RANGE_DB * (1 - force) } : {}),
  });
}
