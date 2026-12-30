/**
 * Presentation camera. It decides where the world is framed on screen: a soft
 * follow spring, a lead along the ship's velocity, a speed zoom, a stack of
 * directional shakes and visual hit-stop timers. It never moves the ship, never
 * smooths the local ship's pose, and never feeds gameplay: input, audio and
 * contour capture keep using the ship-centered projection plus the published
 * ship offset (`shipScreenOffset`).
 *
 * The local ship always stays inside the central 30% of the screen: the framing offset is clamped
 * to 12.5% of the viewport on each axis, which leaves its long hull room to swing. A wide Scan view also never reaches
 * past `VIEW_REACH`, where the server's rocks end: the speed zoom and the framing give way.
 *
 * One view leaves that box: a pilot who has just arrived at Town Square and not flown off yet sees
 * the whole of it beside their ship (`arriveBeside`), on any screen that can hold both. An upright
 * screen is too narrow for that: there the ship keeps the middle and the Square runs off the side.
 */

import { VIEW_REACH, widestViewZoom } from './playfieldCamera';

interface CameraTarget {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Speed at which the lead and speed zoom reach their full amount. */
  cruiseSpeed: number;
  /** Riding a Contour Lock: the view pulls out to show the rail ahead. */
  locked: boolean;
}

interface Shake {
  amplitude: number;
  dirX: number;
  dirY: number;
  durationMs: number;
  ageMs: number;
  phase: number;
}

const CAMERA_TUNING = {
  /** Follow spring time constant (critically damped). */
  followMs: 90,
  /** Lead along velocity at cruise, as a share of the short screen side. */
  leadShare: 0.11,
  leadMs: 260,
  /** Zoom out at top speed, and while riding a Contour Lock. */
  speedZoomOut: 0.08,
  lockZoomOut: 0.09,
  /**
   * On a screen larger than a phone's a slow ship is seen from this much nearer, so its hull reads;
   * the view is back at flight scale by this share of cruise.
   */
  slowZoomIn: 0.1,
  slowShare: 0.5,
  zoomEaseMs: 550,
  /** The ship's framing offset never exceeds this share of the viewport per axis. */
  centralBox: 0.125,
  /** Room kept round the ship, and past the far edge of the place it arrives beside, in world units. */
  besideRoom: 64,
  besideEdge: 30,
  /** The most an upright screen moves the ship off its middle for the place, as a share of its width. */
  besideUpright: 0.08,
  /** Farther than this from the place, in world units, an arrival has nothing to be shown beside. */
  besideReach: 300,
  /** Speed that ends the arrival's view, as a share of cruise, and how gently it ends. */
  besideSpeed: 0.04,
  besideMs: 420,
  shakeFrequencyHz: 26,
  maxShakes: 8,
} as const;

interface CameraFrame {
  /** World point at the screen center. */
  centerX: number;
  centerY: number;
  /** Presentation zoom (1 = flight scale). */
  zoom: number;
  /** Seconds on the effects clock; hit-stop holds it still. */
  effectsTime: number;
}

/** How far the view center may sit from the ship along an axis the view spans `span` units of. */
function framingLimit(span: number): number {
  return Math.max(0, Math.min(span * CAMERA_TUNING.centralBox, VIEW_REACH - span / 2));
}

/** Somewhere to frame together with the ship. */
interface Landmark {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/**
 * How far the view's center moves from the ship, along one axis, to hold both it and a landmark
 * `away` from it in a view `span` long: as little as will do, or to the middle of the two.
 */
function besideOffset(away: number, radius: number, span: number): number {
  const room = CAMERA_TUNING.besideRoom;
  const reach = radius + CAMERA_TUNING.besideEdge;
  const [low, high] = [Math.min(-room, away - reach), Math.max(room, away + reach)];
  const half = span / 2;
  if (high - low > span) {
    // Too long for the screen: the ship stays whole.
    return Math.max(room - half, Math.min(half - room, (low + high) / 2));
  }
  return Math.max(high - half, Math.min(low + half, 0));
}

export class PresentationCamera {
  private followX = 0;
  private followY = 0;
  private followVx = 0;
  private followVy = 0;
  private leadX = 0;
  private leadY = 0;
  private speedZoom = 1;
  private landmark: Landmark | null = null;
  /** How much of the arrival's view is left: it eases out once the pilot flies. */
  private besideShare = 0;
  private leaving = false;
  private initialized = false;
  private readonly shakes: Shake[] = [];
  private shakeX = 0;
  private shakeY = 0;
  private hitStopMs = 0;
  private slowMs = 0;
  private effectsClock = 0;
  private motionAllowed = true;
  private readonly frameState: CameraFrame = { centerX: 0, centerY: 0, zoom: 1, effectsTime: 0 };
  private readonly offset = { x: 0, y: 0 };

  /** Reduced motion (OS setting or the in-game Motion switch off) disables shake, zoom pulses and hit-stop. */
  setMotionAllowed(allowed: boolean): void {
    this.motionAllowed = allowed;
    if (!allowed) {
      this.shakes.length = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      this.hitStopMs = 0;
      this.slowMs = 0;
      this.speedZoom = 1;
    }
  }

  /** Whether motion effects may run, for HUD layers that slam or shake with the camera. */
  allowsMotion(): boolean {
    return this.motionAllowed;
  }

  /** Jump to the target with no lag, e.g. on spawn or teleport. */
  private snapTo(target: CameraTarget): void {
    this.followX = target.x;
    this.followY = target.y;
    this.followVx = 0;
    this.followVy = 0;
    this.leadX = 0;
    this.leadY = 0;
    this.initialized = true;
  }

  /** The pilot arrives beside `landmark`: show both until they fly off. */
  arriveBeside(landmark: Landmark): void {
    this.landmark = landmark;
    this.besideShare = 1;
    this.leaving = false;
  }

  /**
   * Add a directional shake. `amplitude` is the peak offset in CSS pixels and
   * `(dirX, dirY)` the direction the impact pushes the view.
   */
  shake(amplitude: number, durationMs: number, dirX = 0, dirY = 0): void {
    if (!this.motionAllowed || !(amplitude > 0) || !(durationMs > 0)) {
      return;
    }
    const length = Math.hypot(dirX, dirY);
    if (this.shakes.length >= CAMERA_TUNING.maxShakes) {
      this.shakes.shift();
    }
    this.shakes.push({
      amplitude,
      dirX: length > 1e-6 ? dirX / length : 0,
      dirY: length > 1e-6 ? dirY / length : 0,
      durationMs,
      ageMs: 0,
      // A blow with a direction pushes the view that way on its first frame.
      phase: length > 1e-6 ? Math.PI / 2 : this.shakes.length * 1.7,
    });
  }

  /** Freeze the effects clock (never the simulation) for a short beat. */
  hitStop(ms: number): void {
    if (this.motionAllowed && ms > 0) {
      this.hitStopMs = Math.max(this.hitStopMs, ms);
    }
  }

  /** Run effects at reduced speed (never the simulation), e.g. on the local ship's death. */
  slowEffects(ms: number): void {
    if (this.motionAllowed && ms > 0) {
      this.slowMs = Math.max(this.slowMs, ms);
    }
  }

  /**
   * Advance by `dtMs` of real time and frame `target` in a viewport of
   * `width` × `height` CSS pixels at base zoom `baseZoom` (Scan widens it).
   */
  update(
    target: CameraTarget,
    dtMs: number,
    width: number,
    height: number,
    baseZoom: number
  ): CameraFrame {
    const dt = Math.min(Math.max(dtMs, 0), 100);
    if (!this.initialized) {
      this.snapTo(target);
    }
    // Critically damped follow spring: settles without overshoot.
    const omega = 2 / (CAMERA_TUNING.followMs / 1000);
    const seconds = dt / 1000;
    const x = omega * seconds;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const dx = this.followX - target.x;
    const dy = this.followY - target.y;
    const tempX = (this.followVx + omega * dx) * seconds;
    const tempY = (this.followVy + omega * dy) * seconds;
    this.followVx = (this.followVx - omega * tempX) * decay;
    this.followVy = (this.followVy - omega * tempY) * decay;
    this.followX = target.x + (dx + tempX) * decay;
    this.followY = target.y + (dy + tempY) * decay;

    const shortSide = Math.min(width, height);
    const speed = Math.hypot(target.vx, target.vy);
    const speedShare = target.cruiseSpeed > 0 ? Math.min(1, speed / target.cruiseSpeed) : 0;
    const leadReach = CAMERA_TUNING.leadShare * shortSide;
    const goalLeadX = speed > 1e-6 ? (target.vx / speed) * leadReach * speedShare : 0;
    const goalLeadY = speed > 1e-6 ? (target.vy / speed) * leadReach * speedShare : 0;
    const leadBlend = 1 - Math.exp(-dt / CAMERA_TUNING.leadMs);
    this.leadX += (goalLeadX - this.leadX) * leadBlend;
    this.leadY += (goalLeadY - this.leadY) * leadBlend;

    const pullOut = Math.max(
      CAMERA_TUNING.speedZoomOut * speedShare * speedShare,
      target.locked ? CAMERA_TUNING.lockZoomOut : 0
    );
    const slow = target.locked ? 0 : Math.max(0, 1 - speedShare / CAMERA_TUNING.slowShare);
    const comeIn = baseZoom > 1 ? CAMERA_TUNING.slowZoomIn * slow : 0;
    const goalZoom = this.motionAllowed ? 1 + comeIn - pullOut : 1;
    this.speedZoom += (goalZoom - this.speedZoom) * (1 - Math.exp(-dt / CAMERA_TUNING.zoomEaseMs));

    this.advanceShakes(dt);
    this.advanceEffectsClock(dt);

    const zoom = Math.max(baseZoom * this.speedZoom, widestViewZoom(width, height));
    // Framing offset of the view center from the ship, in world units, clamped so the
    // ship stays inside the central box of the screen and the view inside its reach.
    const steadyX = this.followX - target.x + this.leadX;
    const steadyY = this.followY - target.y + this.leadY;
    const limitX = framingLimit(width / zoom);
    const limitY = framingLimit(height / zoom);
    let frameX = Math.max(-limitX, Math.min(limitX, steadyX));
    let frameY = Math.max(-limitY, Math.min(limitY, steadyY));
    // A shake moves the picture and never the aim, or a held finger's heading would shake with it.
    const shakenX = Math.max(-limitX, Math.min(limitX, steadyX + this.shakeX / zoom)) - frameX;
    const shakenY = Math.max(-limitY, Math.min(limitY, steadyY + this.shakeY / zoom)) - frameY;
    const landmark = this.landmark;
    if (landmark) {
      const [awayX, awayY] = [landmark.x - target.x, landmark.y - target.y];
      this.leaving ||=
        speedShare > CAMERA_TUNING.besideSpeed ||
        Math.hypot(awayX, awayY) > CAMERA_TUNING.besideReach;
      if (this.leaving) {
        this.besideShare *= Math.exp(-dt / CAMERA_TUNING.besideMs);
      }
      const most = width < height ? (CAMERA_TUNING.besideUpright * width) / zoom : Infinity;
      const besideX = besideOffset(awayX, landmark.radius, width / zoom);
      frameX += Math.max(-most, Math.min(most, besideX)) * this.besideShare;
      frameY += besideOffset(awayY, landmark.radius, height / zoom) * this.besideShare;
      if (this.besideShare < 0.002) {
        this.landmark = null;
      }
    }
    this.frameState.centerX = target.x + frameX + shakenX;
    this.frameState.centerY = target.y + frameY + shakenY;
    this.frameState.zoom = zoom;
    this.frameState.effectsTime = this.effectsClock;
    this.offset.x = -frameX * zoom;
    this.offset.y = -frameY * zoom;
    return this.frameState;
  }

  /** Where the local ship sits relative to the screen center, in CSS pixels, any shake aside. */
  shipScreenOffset(): Readonly<{ x: number; y: number }> {
    return this.offset;
  }

  reset(): void {
    this.landmark = null;
    this.initialized = false;
    this.shakes.length = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.hitStopMs = 0;
    this.slowMs = 0;
    this.speedZoom = 1;
    this.leadX = 0;
    this.leadY = 0;
    this.offset.x = 0;
    this.offset.y = 0;
  }

  private advanceShakes(dt: number): void {
    let sx = 0;
    let sy = 0;
    for (let i = this.shakes.length - 1; i >= 0; i--) {
      const shake = this.shakes[i] as Shake;
      shake.ageMs += dt;
      if (shake.ageMs >= shake.durationMs) {
        this.shakes.splice(i, 1);
        continue;
      }
      const life = 1 - shake.ageMs / shake.durationMs;
      const envelope = shake.amplitude * life * life;
      const wave = Math.sin(
        shake.phase + (shake.ageMs / 1000) * CAMERA_TUNING.shakeFrequencyHz * Math.PI * 2
      );
      const cross = Math.sin(
        shake.phase * 2.3 +
          (shake.ageMs / 1000) * CAMERA_TUNING.shakeFrequencyHz * 1.37 * Math.PI * 2
      );
      if (shake.dirX !== 0 || shake.dirY !== 0) {
        // Mostly along the impact direction, a little across it.
        sx += envelope * (shake.dirX * wave - shake.dirY * cross * 0.35);
        sy += envelope * (shake.dirY * wave + shake.dirX * cross * 0.35);
      } else {
        sx += envelope * wave;
        sy += envelope * cross;
      }
    }
    this.shakeX = sx;
    this.shakeY = sy;
  }

  private advanceEffectsClock(dt: number): void {
    let scale = 1;
    if (this.hitStopMs > 0) {
      this.hitStopMs = Math.max(0, this.hitStopMs - dt);
      scale = 0;
    } else if (this.slowMs > 0) {
      this.slowMs = Math.max(0, this.slowMs - dt);
      scale = 0.35;
    }
    this.effectsClock += (dt / 1000) * scale;
  }
}
