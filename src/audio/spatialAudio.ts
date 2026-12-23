import type { Position } from '../../shared-types';
import { AUDIO } from '../constants';
import { getDistance } from '../utils/mathUtils';

type ViewportSize = { width: number; height: number };

interface PlaybackPlan {
  shouldPlay: boolean;
  volumeScale: number;
  offset?: Position;
  /** Stereo position, -1 hard left to 1 hard right; 0 for local cues. */
  pan: number;
  /** 0 at the listener, 1 at the edge of hearing: distant cues lose their top end. */
  distance: number;
}

/** Keep a little of the opposite speaker even at the screen edge. */
const MAX_PAN = 0.8;

type ListenerProvider = () => Position | undefined;
type ViewportProvider = () => ViewportSize | undefined;

let getListenerPosition: ListenerProvider = () => undefined;
let getViewportSize: ViewportProvider = () => undefined;
let worldAudioSuppressed = false;

/** Applying a connection baseline updates retained entities without replaying missed events. */
export function withoutWorldAudio(apply: () => void): void {
  const previous = worldAudioSuppressed;
  worldAudioSuppressed = true;
  try {
    apply();
  } finally {
    worldAudioSuppressed = previous;
  }
}

export function bindGameAudio(options: {
  getListenerPosition: ListenerProvider;
  getViewport: ViewportProvider;
}): void {
  getListenerPosition = options.getListenerPosition;
  getViewportSize = options.getViewport;
}

export function resetGameAudio(): void {
  getListenerPosition = () => undefined;
  getViewportSize = () => undefined;
}

/**
 * Screen-space test matching canvasManager.worldToScreen (local ship at center).
 */
function isInViewport(worldPos: Position, listener: Position, viewport: ViewportSize): boolean {
  const offset = { x: worldPos.x - listener.x, y: worldPos.y - listener.y };
  const screenX = viewport.width / 2 + offset.x;
  const screenY = viewport.height / 2 + offset.y;
  return screenX >= 0 && screenX <= viewport.width && screenY >= 0 && screenY <= viewport.height;
}

function volumeScaleForDistance(distance: number, maxDistance: number): number {
  if (!(maxDistance > 0) || !(distance > 0)) {
    return 1;
  }
  if (distance >= maxDistance) {
    return 0;
  }
  // Smoothstep: stay warmer nearby, blush away toward the edge (not a hard linear drop).
  const t = 1 - distance / maxDistance;
  return t * t * (3 - 2 * t);
}

function maxAudibleDistance(viewport?: ViewportSize): number {
  if (!viewport) {
    return AUDIO.FALLBACK_MAX_DISTANCE;
  }
  return Math.hypot(viewport.width / 2, viewport.height / 2);
}

/**
 * Decide whether to play and at what volume.
 * No position (or no listener) => local / full volume.
 * Sources outside the viewport are silent, except a big event (`reach` past
 * 1), which carries in from off screen, muffled, as far as it reaches.
 */
function planPositionalPlayback(
  sourcePosition: Position | undefined,
  listener: Position | undefined,
  viewport: ViewportSize | undefined,
  reach = 1
): PlaybackPlan {
  if (sourcePosition === undefined || listener === undefined) {
    return { shouldPlay: true, volumeScale: 1, pan: 0, distance: 0 };
  }

  const inViewport = viewport ? isInViewport(sourcePosition, listener, viewport) : true;

  if (viewport && !inViewport && reach <= 1) {
    return { shouldPlay: false, volumeScale: 0, pan: 0, distance: 1 };
  }

  // A big event carries farther: it fades over `reach` times the hearing distance.
  const maxDistance = maxAudibleDistance(viewport) * reach;
  const distance = getDistance(sourcePosition, listener);
  let volumeScale = volumeScaleForDistance(distance, maxDistance);

  if (inViewport) {
    volumeScale = Math.max(volumeScale, AUDIO.MIN_IN_VIEWPORT_VOLUME);
  }

  const offset = { x: sourcePosition.x - listener.x, y: sourcePosition.y - listener.y };
  const halfWidth = viewport ? viewport.width / 2 : maxAudibleDistance(viewport);
  return {
    shouldPlay: volumeScale > 0,
    volumeScale,
    offset,
    // Big events are wide: hard to one side they would lose half the output to its silent channel.
    pan: (Math.max(-1, Math.min(1, offset.x / halfWidth)) * MAX_PAN) / Math.max(1, reach),
    distance: Math.min(1, distance / maxDistance),
  };
}

export function planBoundPlayback(sourcePosition: Position | undefined, reach = 1): PlaybackPlan {
  if (worldAudioSuppressed) {
    return { shouldPlay: false, volumeScale: 0, pan: 0, distance: 1 };
  }
  return planPositionalPlayback(sourcePosition, getListenerPosition(), getViewportSize(), reach);
}
