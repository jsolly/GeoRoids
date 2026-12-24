import { type ContactBody, PHYSICS, type Separation } from './body';

/**
 * What one resolved contact did. The normal points from the first body to the
 * second; `deltaA` and `deltaB` are the speed changes each body felt, which is
 * what damage and breaking read, because the same blow moves a light body
 * further than a heavy one.
 */
export interface ContactResult {
  pointX: number;
  pointY: number;
  normalX: number;
  normalY: number;
  /** Normal impulse in mass·px per tick; zero for a contact that only separated. */
  impulse: number;
  deltaA: number;
  deltaB: number;
  /** How far position correction moved the pair apart this tick, in px. */
  correction: number;
}

export function emptyContactResult(): ContactResult {
  return {
    pointX: 0,
    pointY: 0,
    normalX: 1,
    normalY: 0,
    impulse: 0,
    deltaA: 0,
    deltaB: 0,
    correction: 0,
  };
}

/** Bodies this close share no usable normal; fall back to the closing direction. */
const COINCIDENT = 1e-6;

/**
 * Resolve one circle-circle contact in place: a restitution impulse along the
 * normal, a Coulomb-capped friction impulse along the tangent (the part that
 * turns a glancing blow into spin), then position correction, split by
 * inverse mass or given to the first body alone (`Separation.moves`).
 * Returns false when the circles do not touch. Pure and allocation-free, so
 * identical inputs give identical results on every side.
 */
export function resolveContact(
  a: ContactBody,
  b: ContactBody,
  separation: Separation,
  out: ContactResult
): boolean {
  const invMassSum = a.invMass + b.invMass;
  if (invMassSum === 0) {
    return false;
  }
  let dx = b.position.x - a.position.x;
  let dy = b.position.y - a.position.y;
  const reach = a.radius + b.radius;
  const distanceSq = dx * dx + dy * dy;
  if (distanceSq >= reach * reach) {
    return false;
  }
  let distance = Math.sqrt(distanceSq);
  if (distance < COINCIDENT) {
    // Coincident centres: push along the closing direction, else along +x.
    dx = a.velocity.x - b.velocity.x;
    dy = a.velocity.y - b.velocity.y;
    distance = Math.hypot(dx, dy);
    if (distance < COINCIDENT) {
      dx = 1;
      dy = 0;
      distance = 1;
    }
  }
  const nx = dx / distance;
  const ny = dy / distance;
  const penetration = reach - Math.sqrt(distanceSq);

  // Lever arms from each centre to the contact point.
  const leverA = a.radius - penetration / 2;
  const leverB = b.radius - penetration / 2;
  const rax = nx * leverA;
  const ray = ny * leverA;
  const rbx = -nx * leverB;
  const rby = -ny * leverB;

  // Surface velocities at the contact point: v + ω × r.
  const relX = b.velocity.x - b.spin * rby - (a.velocity.x - a.spin * ray);
  const relY = b.velocity.y + b.spin * rbx - (a.velocity.y + a.spin * rax);
  const closing = relX * nx + relY * ny;

  let impulse = 0;
  let deltaA = 0;
  let deltaB = 0;
  if (closing < 0) {
    const restitution = -closing < PHYSICS.REST_SPEED ? 0 : Math.max(a.restitution, b.restitution);
    impulse = (-(1 + restitution) * closing) / invMassSum;
    const ax0 = a.velocity.x;
    const ay0 = a.velocity.y;
    const bx0 = b.velocity.x;
    const by0 = b.velocity.y;
    a.velocity.x -= impulse * nx * a.invMass;
    a.velocity.y -= impulse * ny * a.invMass;
    b.velocity.x += impulse * nx * b.invMass;
    b.velocity.y += impulse * ny * b.invMass;

    // Friction opposes the sliding part of the surface velocity.
    const tangentX = relX - closing * nx;
    const tangentY = relY - closing * ny;
    const slide = Math.hypot(tangentX, tangentY);
    if (slide > COINCIDENT) {
      const tx = tangentX / slide;
      const ty = tangentY / slide;
      const armA = rax * ty - ray * tx;
      const armB = rbx * ty - rby * tx;
      const tangentMass = invMassSum + armA * armA * a.invInertia + armB * armB * b.invInertia;
      const limit = Math.sqrt(a.friction * b.friction) * impulse;
      const friction = Math.max(-limit, Math.min(limit, -slide / tangentMass));
      a.velocity.x -= friction * tx * a.invMass;
      a.velocity.y -= friction * ty * a.invMass;
      b.velocity.x += friction * tx * b.invMass;
      b.velocity.y += friction * ty * b.invMass;
      a.spin -= armA * friction * a.invInertia;
      b.spin += armB * friction * b.invInertia;
    }
    deltaA = Math.hypot(a.velocity.x - ax0, a.velocity.y - ay0);
    deltaB = Math.hypot(b.velocity.x - bx0, b.velocity.y - by0);
  }

  // The contact point sits midway through the overlap, where both surfaces met.
  out.pointX = a.position.x + nx * leverA;
  out.pointY = a.position.y + ny * leverA;

  const overlap = penetration - PHYSICS.POSITION_SLOP;
  const correction = overlap > 0 ? Math.min(separation.maxPush, overlap * separation.fraction) : 0;
  if (correction > 0 && separation.moves === 'first') {
    a.position.x -= nx * correction;
    a.position.y -= ny * correction;
  } else if (correction > 0) {
    const push = correction / invMassSum;
    a.position.x -= nx * push * a.invMass;
    a.position.y -= ny * push * a.invMass;
    b.position.x += nx * push * b.invMass;
    b.position.y += ny * push * b.invMass;
  }

  out.normalX = nx;
  out.normalY = ny;
  out.impulse = impulse;
  out.deltaA = deltaA;
  out.deltaB = deltaB;
  out.correction = correction;
  return true;
}
