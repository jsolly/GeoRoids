/**
 * Multi-cue moments: one game event that the mix voices as several layers.
 */
import { ROID } from '../../shared/constants/gameplay';
import { IMPACT } from '../../shared/physics/impact';
import type { AsteroidMaterial, ImpactEvent, Position } from '../../shared-types';
import { rockBreakHoldMs } from '../constants/rock-break';
import { HULL_CRITICAL } from '../rendering/localHit';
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
  /** The local pilot's own blow broke it (`AsteroidDestroyEvent.breakerId`). */
  own: boolean;
  /** It took more than one blow: metal, or a colossal rock. */
  tough?: boolean;
  /** A tumbling piece of a rock that has already broken. */
  fragment?: boolean;
  consumedBy?: 'furnace';
  /** The server broke it in a towed-cargo smash (`AsteroidDestroyEvent.cause`). */
  smash?: boolean;
  /** It was on some pilot's tow line, which parts with it. */
  towed?: boolean;
}

/**
 * Sounds waiting for the frame that draws their event. A break reaches the
 * client between frames; its burst is drawn once the rock has held its last
 * crack (`rockBreakHoldMs`), so its sound is kept for that frame rather than
 * leading the picture.
 */
interface FrameSound {
  /** When the event arrived; for a break, its first frame once that has come. */
  queuedAt: number;
  play: () => void;
  /** A break that has yet to burst: whether a frame has drawn it holding. A smash is heard from its first. */
  holding?: boolean;
}
let frameSounds: FrameSound[] = [];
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
  const hold = rockBreakHoldMs(gap ?? 0);
  const queued = frameSounds;
  frameSounds = [];
  for (const sound of queued) {
    const waited = now - sound.queuedAt;
    if (waited > FRAME_SOUND_MAX_WAIT_MS) {
      continue;
    }
    if (sound.holding === false && hold > 0) {
      frameSounds.push({ ...sound, queuedAt: now, holding: true });
    } else if (sound.holding === true && waited < hold) {
      frameSounds.push(sound);
    } else {
      sound.play();
    }
  }
  frameBreaks.length = 0;
  updateRockLoops(now);
}

/** Forget worn rocks and held sounds when a game session starts or ends. */
export function resetWorldSounds(): void {
  frameSounds = [];
  frameBreaks.length = 0;
  run = { count: 0, lastAt: Number.NEGATIVE_INFINITY };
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

/** A rock broke or a furnace took it; voiced on the frame that draws its burst or its flame (`flushFrameSounds`). */
export function playRockDestroyed(event: RockDestruction, now: number): void {
  forgetWornRock(event.asteroidId);
  frameBreaks.push({ x: event.at.x, y: event.at.y });
  frameSounds.push({
    queuedAt: now,
    play: () => voiceRockDestroyed(event),
    ...(event.consumedBy || event.smash === true ? {} : { holding: false }),
  });
}

/** A rock that goes on the first shot breaks this far under one that was worked for, dB. */
const ONE_SHOT_DB = -2.5;
/** And a colossal rock's fall this far over an ordinary one: only it and a smash reach the ceiling, dB. */
const COLOSSAL_DB = 5;
/** Breaks of the pilot's own within this long (ms) of each other are a run. */
const RUN_WITHIN_MS = 1100;
/** Breaks after the first over which a run climbs to its top. */
const RUN_LENGTH = 7;
/** Each break of a run is this much louder than the last, dB, so the run builds. */
const RUN_STEP_DB = 0.35;
/** Where a crystal's chime goes on the score's chord through a run, semitones over its root. */
const RUN_CHIME = [0, 2, 5, 7, 12] as const;
/** Under this size a crystal chimes an octave higher. */
const HIGH_CHIME_SIZE = 35;
let run = { count: 0, lastAt: Number.NEGATIVE_INFINITY };

/** The local pilot broke a rock: a crack, a boom and the mineral's own shatter, sized by the rock and climbing through a run. */
function voiceOwnBreak(event: RockDestruction, intensity: number, delaySeconds: number): void {
  const now = performance.now();
  run = { count: now - run.lastAt < RUN_WITHIN_MS ? run.count + 1 : 0, lastAt: now };
  const climbed = Math.min(RUN_LENGTH, run.count);
  playCue('rock-break', {
    at: event.at,
    ...(event.material ? { material: event.material } : {}),
    intensity,
    progress: climbed / RUN_LENGTH,
    tune:
      rewardShift(readScoreChord(delaySeconds) ?? 'C') +
      (RUN_CHIME[run.count % RUN_CHIME.length] ?? 0) +
      (event.size < HIGH_CHIME_SIZE ? 12 : 0),
    levelDb:
      (event.tough === true ? 0 : ONE_SHOT_DB) +
      (event.size >= ROID.COLOSSAL_MIN_SIZE ? COLOSSAL_DB : 0) +
      RUN_STEP_DB * climbed,
    delaySeconds,
  });
  noteRockBroken(event.size, delaySeconds);
  // The band answers on the hit, as the tail under it.
  playStinger('break', { at: event.at, delaySeconds });
}

function voiceRockDestroyed(event: RockDestruction): void {
  const { at, material, own } = event;
  const delaySeconds = framePresentationDelay();
  if (event.consumedBy === 'furnace') {
    playCue('furnace-swallow', { at, delaySeconds });
    return;
  }
  // Square root, so an ordinary mining break still lands with most of a big one's weight.
  const intensity = Math.sqrt(Math.min(1, event.size / ROID.COLOSSAL_MIN_SIZE));
  const mineral = material ? { material } : {};
  // A smash is everyone's moment and carries every layer of a break, heavier, so it replaces it. Both
  // rocks of a smash arrive in one broadcast; the cue's flam guard voices the pair once.
  if (event.smash === true) {
    playCue('tow-smash', { at, ...mineral, intensity, delaySeconds });
    playStinger('smash', { at, delaySeconds });
  } else if (event.fragment === true) {
    playCue('fragment-pop', { at, ...mineral, delaySeconds, levelDb: own ? 0 : -6 });
  } else if (own) {
    voiceOwnBreak(event, intensity, delaySeconds);
  } else {
    playCue('wing-break', { at, ...mineral, intensity, delaySeconds });
  }
  if (event.towed === true) {
    playCue('tow-snap', { at, delaySeconds });
  }
}

/** Shares of health at which the hull alarm sounds once, as the hull falls past them: the first lands with the HUD's strike. */
const HULL_ALARM_LINES = [HULL_CRITICAL, 0.2] as const;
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
 * the frame that draws it, and waits for the payout (`playPayoutFanfare`).
 */
export function playDeliveryAccepted(at: Position, now: number): void {
  frameSounds.push({
    queuedAt: now,
    play: () => holdBandForDelivery(at, framePresentationDelay()),
  });
}

/** The fanfare lands this long after a payout's figure appears, ms: its count climbs into it. */
const FANFARE_AFTER_MS = 170;

/**
 * A delivered rock's figure is counting out at the furnace, and has been for `age` ms: the delivery stinger
 * lands at the top of its count, a quarter second after the swallow, and brings the band back
 * in under the last of its chord.
 */
export function playPayoutFanfare(age: number): void {
  playStinger('delivery', {
    delaySeconds: framePresentationDelay() + Math.max(0, FANFARE_AFTER_MS - age) / 1000,
  });
}

/**
 * A payout's figure landed in the HUD's credits counter, heard on the frame that shows it. A
 * furnace's rings the counter's confirm, and a delivered rock adds the reward chord and its coin
 * glitter under the last of the fanfare. Points earned in the field are a light tick.
 */
export function playPayoutLanded(source: 'rock' | 'ore' | 'field'): void {
  const delaySeconds = framePresentationDelay();
  playCue(source === 'field' ? 'hud-ore' : 'hud-credit', { delaySeconds });
  if (source === 'rock') {
    playCue('furnace-reward', {
      delaySeconds,
      semitones: rewardShift(readScoreChord(delaySeconds) ?? 'C'),
    });
  }
}

/** Where a furnace's figure is on the score's chord as it counts up, semitones over its root. */
const COUNT_LADDER = [0, 4, 7, 12, 16, 19, 24] as const;

/** A furnace's figure counted on to `share` (0..1) of its amount. */
export function playPayoutCount(share: number): void {
  const rung = COUNT_LADDER[Math.round(share * (COUNT_LADDER.length - 1))] ?? 0;
  playCue('payout-count', {
    semitones: rewardShift(readScoreChord() ?? 'C') + rung,
    levelDb: 4 * share - 4,
  });
}

/** A furnace's figure reached its amount and stands; `weight` is 0..1 how rich the haul is. */
export function playPayoutStamp(weight: number): void {
  playCue('payout-stamp', { semitones: rewardShift(readScoreChord() ?? 'C'), intensity: weight });
}

/** A furnace's figure left for the credits counter. */
export function playPayoutFlight(): void {
  playCue('payout-flight', { semitones: rewardShift(readScoreChord() ?? 'C') });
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

/** Frames of a contour ride that let go in next to silence, and those that let go in full, and the range between, dB. */
const RIDE_BRIEF_FRAMES = 30;
const RIDE_FULL_FRAMES = 210;
const RIDE_RANGE_DB = 24;

/** The pilot let a contour line go after riding it for `frames`: the longer the ride, the bigger its light goes off. */
export function playContourRelease(frames: number): void {
  const share = (frames - RIDE_BRIEF_FRAMES) / (RIDE_FULL_FRAMES - RIDE_BRIEF_FRAMES);
  playCue('contour-release', {
    levelDb: -RIDE_RANGE_DB * (1 - Math.min(1, Math.max(0, share))) ** 1.6,
  });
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
