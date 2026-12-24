import {
  emptySampledPose,
  MAX_EXTRAPOLATION_TICKS,
  MotionSamples,
  type SampledPose,
} from './motionSamples';

/**
 * A discontinuity larger than this is a teleport (a respawn, a furnace ride's
 * end) and is shown at once instead of eased.
 */
const BLEND_LIMIT_PX = 240;
/** Per-frame decay of a blend-back offset: about 130 ms to fade, never overshooting. */
const BLEND_RETENTION = Math.exp(-1 / 8);
const BLEND_DONE_PX = 0.01;

/** The hull a timeline draws: position, velocity and heading are written each frame. */
interface TimelineHull {
  position: { x: number; y: number };
  velocity: { x: number; y: number };
  angle: number;
}

/**
 * Where another pilot's ship is drawn. Each snapshot adds a tick-stamped
 * sample; the ship is drawn at the clock's interpolation tick, about 100 ms
 * behind the newest snapshot, between two real samples. When snapshots stall
 * it coasts on its last velocity for at most 200 ms and then holds; when they
 * resume, the jump between the coasted pose and the true one becomes an offset
 * that fades in about 130 ms, so the ship never snaps. A new motion epoch (a
 * respawn, a ride) or a pose further than `BLEND_LIMIT_PX` from where the
 * last one was heading starts the timeline over at the new pose.
 */
export class RemoteShipTimeline {
  private readonly samples = new MotionSamples(MAX_EXTRAPOLATION_TICKS);
  private readonly before = emptySampledPose();
  private readonly after = emptySampledPose();
  private readonly incoming = emptySampledPose();
  private epoch: number | undefined;
  private offsetX = 0;
  private offsetY = 0;
  private offsetAngle = 0;

  reset(): void {
    this.samples.clear();
    this.epoch = undefined;
    this.offsetX = 0;
    this.offsetY = 0;
    this.offsetAngle = 0;
  }

  /**
   * Add the pose a snapshot stamped `tick` reported. `renderTick` is where
   * the ship is being drawn, so the discontinuity the new sample causes there
   * can be eased away. True when this is the timeline's first pose, which the
   * caller shows at once.
   */
  receive(
    tick: number,
    pose: { position: { x: number; y: number }; velocity: { x: number; y: number }; angle: number },
    epoch: number | undefined,
    renderTick: number | undefined
  ): boolean {
    if (epoch !== this.epoch || this.discontinuous(tick, pose)) {
      this.reset();
      this.epoch = epoch;
    }
    const incoming = this.incoming;
    incoming.x = pose.position.x;
    incoming.y = pose.position.y;
    incoming.vx = pose.velocity.x;
    incoming.vy = pose.velocity.y;
    incoming.angle = pose.angle;
    incoming.spin = 0;
    const drawnAt = renderTick ?? tick;
    const hadPose = this.samples.evaluate(drawnAt, this.before);
    if (!this.samples.push(tick, incoming) || !hadPose) {
      return !hadPose;
    }
    this.samples.evaluate(drawnAt, this.after);
    this.offsetX += this.before.x - this.after.x;
    this.offsetY += this.before.y - this.after.y;
    this.offsetAngle += Math.atan2(
      Math.sin(this.before.angle - this.after.angle),
      Math.cos(this.before.angle - this.after.angle)
    );
    if (Math.hypot(this.offsetX, this.offsetY) > BLEND_LIMIT_PX) {
      this.offsetX = 0;
      this.offsetY = 0;
      this.offsetAngle = 0;
    }
    return false;
  }

  /** Whether `pose` at `tick` is further than a blend from where the newest sample was heading. */
  private discontinuous(tick: number, pose: { position: { x: number; y: number } }): boolean {
    const newest = this.samples.newestTick();
    if (newest === undefined || !this.samples.newest(this.before)) {
      return false;
    }
    const ahead = Math.max(0, tick - newest);
    return (
      Math.hypot(
        pose.position.x - (this.before.x + this.before.vx * ahead),
        pose.position.y - (this.before.y + this.before.vy * ahead)
      ) > BLEND_LIMIT_PX
    );
  }

  /** Draw `hull` at `renderTick`, easing any blend-back offset. False when there is nothing to draw. */
  advance(hull: TimelineHull, renderTick: number | undefined): boolean {
    const pose: SampledPose = this.after;
    const tick = renderTick ?? this.samples.newestTick();
    if (tick === undefined || !this.samples.evaluate(tick, pose)) {
      return false;
    }
    hull.position.x = pose.x + this.offsetX;
    hull.position.y = pose.y + this.offsetY;
    hull.velocity.x = pose.vx;
    hull.velocity.y = pose.vy;
    hull.angle = pose.angle + this.offsetAngle;
    this.offsetX *= BLEND_RETENTION;
    this.offsetY *= BLEND_RETENTION;
    this.offsetAngle *= BLEND_RETENTION;
    if (Math.abs(this.offsetX) + Math.abs(this.offsetY) < BLEND_DONE_PX) {
      this.offsetX = 0;
      this.offsetY = 0;
    }
    return true;
  }
}
