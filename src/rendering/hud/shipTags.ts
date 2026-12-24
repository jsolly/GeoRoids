import { SHIP } from '../../../shared/constants/gameplay';
import type { Position } from '../../../shared-types';
import type { Player } from '../../entities/player/Player';
import { hexToRgba } from '../../utils/colorUtils';
import { crewCallsigns } from '../crewCallsigns';
import { coverTouches, partnerHidden } from './edgeMarkers';
import type { HudDamage } from './hudDamage';
import { aroundSpots, type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
import { HULL_CRITICAL, type HudCrewMember, type HudRescue, hullInk } from './hudModel';
import { formatClock, HUD_INK, type HudCover, RESCUE_INK, valueFont } from './hudStyle';

type WorldToScreen = (out: { x: number; y: number }, world: Position) => void;

/** The arc runs over the top of the ship from lower left to lower right, leaving room for the name. */
const ARC_START = Math.PI * 0.8;
const ARC_SPAN = Math.PI * 1.4;
/** A hit rings the ship this long, its arc burns red for `HIT_ARC_MS`, and its red figure rises for longer. */
const HIT_ARC_MS = 1500;
const HIT_RING_MS = 650;
const HIT_FIGURE_MS = 1500;
/** A blow that takes this share of the hull is a heavy one: the full figure, ring and sparks. */
const HEAVY_HIT = 0.25;
/** Hits closer together than this add into one figure instead of overprinting. */
const HIT_MERGE_MS = 420;
/** A hull reading stays up this long after a hit, then hides while the hull is sound. */
const READOUT_MS = 2600;
/** A hull at or above this share is sound: no ring and no percentage on any ship. */
const HULL_SOUND = 0.995;
/** The AI worker's bone hull (`CREW_LOOK.worker`). */
const WORKER_INK = '#D2C6B0';
/** Rescue pulses and hit sparks reach this far past the ring. */
const RING_BLEED = 30;
/** A downed pilot's medallion, in HUD units. */
const RESCUE_R = { desktop: 25, phone: 21 } as const;
/** Names keep off this much of a flying hull's exhaust: how long and how wide, in hull radii. */
const PLUME = { length: 2.4, width: 1.5, fromSpeed: SHIP.MAX_VELOCITY * 0.08 } as const;
/** The same for its line of fire, ahead of the nose. */
const MUZZLE_LINE = { length: 1.6, width: 0.7 } as const;
/** A partner's name fades to `faint` as they come this close to your ship, in rings of theirs. */
const CLOSE = { near: 2, far: 4, faint: 0.5 } as const;
const SPAWN_SHIELD_FRAMES = SHIP.INVINCIBILITY_DURATION_FRAMES;

interface TagMemory {
  health: number;
  hitAt: number;
  hitAmount: number;
  maxHealth: number;
  seen: boolean;
}

const screen = { x: 0, y: 0 };
/** Your own ship's screen point. */
const home = { x: 0, y: 0 };

/**
 * Crew status at the point of action: every partner's ship wears a nameplate in their callsign
 * color, and once they are hurt a hull arc and the percentage under their name; your own ship
 * wears a slim arc only while it is hurt. A sound crew in formation is therefore names and hulls,
 * never a knot of rings. A name sits clear of its ship's exhaust and line of fire and fades while they fly at your
 * side. A spawn shield shows as a bubble. Your own hit rings the ship red, points
 * a crescent at what hit you and throws the damage out as one figure on the side away from the
 * blow; a partner's only blinks their ring, because the number is theirs to read. A partner
 * out of sight, past the edge or under a HUD panel, loses the tag; the edge markers put a beacon
 * there instead.
 */
export class ShipTags {
  private readonly memory = new Map<string, TagMemory>();

  draw(
    ctx: CanvasRenderingContext2D,
    players: readonly Player[],
    crew: readonly HudCrewMember[],
    localId: string,
    project: WorldToScreen,
    /** HUD units per world unit. */
    worldScale: number,
    viewport: { width: number; height: number },
    covers: readonly HudCover[],
    labels: HudLabels,
    damage: HudDamage,
    compact: boolean,
    now: number
  ): void {
    for (const memory of this.memory.values()) {
      memory.seen = false;
    }
    ctx.save();
    const own = players.find((player) => player.id === localId);
    if (own) {
      project(home, own.ship.position);
    }
    for (const player of players) {
      const ship = player.ship;
      if (player.botRole !== undefined) {
        // An AI worker is not crew: it wears only its name, in the worker bone.
        if (!ship.exploding && ship.health > 0) {
          project(screen, ship.position);
          const hull = ship.r * worldScale;
          if (partnerHidden(screen.x, screen.y, hull, viewport, covers) === null) {
            labels.reserve(screen.x, screen.y, hull * 2, hull * 2);
            this.nameplate(
              ctx,
              labels,
              player.id,
              player.name,
              null,
              Math.max(hull * 1.4, 14) + 2,
              WORKER_INK,
              compact
            );
          }
        }
        continue;
      }
      const ratio = Math.max(0, Math.min(1, ship.health / Math.max(1, ship.maxHealth)));
      const memory = this.remember(player.id, ship.health, ship.maxHealth, now);
      if (ship.exploding || (ship.health <= 0 && ship.downedUntil === null)) {
        continue;
      }
      project(screen, ship.position);
      const local = player.id === localId;
      const shipR = ship.r * worldScale;
      // Your own ring hugs the hull; a partner's sits wider to carry their percentage and name.
      const ringR = local
        ? Math.max(shipR * 1.35, compact ? 17 : 20)
        : Math.max(shipR * 1.7, compact ? 21 : 26);
      // A partner out of sight wears an edge marker instead of the tag.
      if (!local && partnerHidden(screen.x, screen.y, shipR, viewport, covers) !== null) {
        continue;
      }
      ctx.save();
      clipOutPanels(ctx, screen.x, screen.y, ringR + RING_BLEED, viewport, covers);
      this.crewTag(
        ctx,
        player,
        memory,
        ratio,
        crew,
        local,
        shipR,
        ringR,
        labels,
        damage,
        compact,
        now
      );
      ctx.restore();
    }
    ctx.restore();
    for (const [id, memory] of this.memory) {
      if (!memory.seen) {
        this.memory.delete(id);
      }
    }
  }

  /** One crew ship's ring, percentage, hit and name; the ship's screen point is in `screen`. */
  private crewTag(
    ctx: CanvasRenderingContext2D,
    player: Player,
    memory: TagMemory,
    ratio: number,
    crew: readonly HudCrewMember[],
    local: boolean,
    shipR: number,
    ringR: number,
    labels: HudLabels,
    damage: HudDamage,
    compact: boolean,
    now: number
  ): void {
    const ship = player.ship;
    const callsign = crewCallsigns.colorOf(player.id, player.color);
    const rescue = crew.find((member) => member.id === player.id)?.rescue ?? null;
    if (rescue) {
      const across = (compact ? RESCUE_R.phone : RESCUE_R.desktop) * 2 + 6;
      labels.reserve(screen.x, screen.y, across, across);
      this.rescueBeacon(ctx, screen.x, screen.y, rescue, compact, now);
      if (!local) {
        this.nameplate(
          ctx,
          labels,
          player.id,
          player.name,
          {
            text: rescue.revive === null ? `RESCUE ${formatClock(rescue.seconds)}` : 'REVIVING',
            ink: RESCUE_INK,
          },
          compact ? 34 : 40,
          RESCUE_INK,
          compact
        );
      }
      return;
    }
    const shield = local
      ? Math.max(0, Math.min(1, player.serverSpawnProtectionTimer / SPAWN_SHIELD_FRAMES))
      : 0;
    if (shield > 0 || ship.blinkCount > 0) {
      this.bubble(ctx, screen.x, screen.y, ringR + 5, shield > 0 ? shield : 1, now);
    }
    labels.reserve(screen.x, screen.y, shipR * 2, shipR * 2);
    const hitAge = now - memory.hitAt;
    const force = Math.min(1, memory.hitAmount / memory.maxHealth / HEAVY_HIT);
    const critical = ratio < HULL_CRITICAL;
    const recent = hitAge >= 0 && hitAge < READOUT_MS;
    const showFigure = ratio < HULL_SOUND || recent;
    if (local) {
      damage.drawCrescent(ctx, screen, ringR, now);
    }
    if (!local) {
      if (Math.hypot(ship.velocity.x, ship.velocity.y) > PLUME.fromSpeed) {
        // Boxes on the screen: the plume runs back from the bells, the shots go out past the nose.
        const ahead = { x: Math.cos(ship.angle), y: -Math.sin(ship.angle) };
        for (const [middle, length, width] of [
          [-1 - PLUME.length / 2, PLUME.length, PLUME.width],
          [1 + MUZZLE_LINE.length / 2, MUZZLE_LINE.length, MUZZLE_LINE.width],
        ] as const) {
          labels.reserve(
            screen.x + ahead.x * middle * shipR,
            screen.y + ahead.y * middle * shipR,
            (Math.abs(ahead.x) * length + Math.abs(ahead.y) * width) * shipR,
            (Math.abs(ahead.y) * length + Math.abs(ahead.x) * width) * shipR,
            LABEL_RANK.crewName
          );
        }
      }
      const apart = Math.hypot(screen.x - home.x, screen.y - home.y) / ringR;
      const clear = Math.max(0, Math.min(1, (apart - CLOSE.near) / (CLOSE.far - CLOSE.near)));
      this.nameplate(
        ctx,
        labels,
        player.id,
        player.name,
        showFigure
          ? { text: `${Math.ceil(ratio * 100)}% HULL`, ink: hullInk(ratio, '#F3F6FF') }
          : null,
        (showFigure ? ringR : shipR * 1.2) + 4,
        callsign,
        compact,
        // A hurt partner's reading never fades.
        showFigure ? 1 : CLOSE.faint + (1 - CLOSE.faint) * clear
      );
    }
    if (!showFigure) {
      return;
    }
    this.arc(
      ctx,
      screen.x,
      screen.y,
      ringR,
      ratio,
      // Right after a hit the whole arc burns red, on the ship that was hurt, and longer for a
      // heavier blow.
      hitAge >= 0 && hitAge < HIT_ARC_MS * (0.25 + 0.75 * force) ? HUD_INK.danger : callsign,
      local,
      critical,
      compact,
      now
    );
    if (hitAge >= 0 && hitAge < HIT_RING_MS) {
      this.hitRing(ctx, screen.x, screen.y, ringR, hitAge / HIT_RING_MS, force);
    }
    if (local && hitAge >= 0 && hitAge < HIT_FIGURE_MS && memory.hitAmount >= 1) {
      // Your damage flies out on the side away from the blow, so it never sits on the rock.
      const bearing = damage.hitBearing(now);
      const away = Number.isNaN(bearing) ? -Math.PI / 2 : bearing + Math.PI;
      // Thrown sideways it needs its own half width of room, or it would sit on the hull.
      const reach = ringR + 18 + Math.abs(Math.cos(away)) * (compact ? 16 : 22);
      this.hitFigure(
        ctx,
        labels,
        { x: Math.cos(away) * reach, y: Math.sin(away) * reach },
        memory.hitAmount,
        force,
        hitAge / HIT_FIGURE_MS,
        compact
      );
    }
  }

  /**
   * A downed pilot's beacon where their hull lies: a ring that drains with the rescue window
   * round a medic's cross, throwing slow pulses outward so it is found at a glance; a crewmate's
   * revive fills the ring green.
   */
  private rescueBeacon(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rescue: HudRescue,
    compact: boolean,
    now: number
  ): void {
    const r = compact ? RESCUE_R.phone : RESCUE_R.desktop;
    const reviving = rescue.revive !== null;
    const ink = reviving ? HUD_INK.health : RESCUE_INK;
    for (const offset of [0, 0.5]) {
      const t = (now / 1500 + offset) % 1;
      ctx.beginPath();
      ctx.arc(x, y, r + 26 * t, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(ink, 0.55 * (1 - t));
      ctx.lineWidth = 1 + 2 * (1 - t);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 10, 2, 0.72)';
    ctx.fill();
    ctx.strokeStyle = hexToRgba(ink, 0.25);
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(
      x,
      y,
      r,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * (rescue.revive ?? rescue.remaining)
    );
    ctx.strokeStyle = ink;
    ctx.lineCap = 'butt';
    ctx.stroke();
    // The cross: a square plus, lit along its top.
    const arm = r * 0.5;
    const half = r * 0.17;
    ctx.fillStyle = ink;
    ctx.fillRect(x - arm, y - half, arm * 2, half * 2);
    ctx.fillRect(x - half, y - arm, half * 2, arm * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(x - half, y - arm, half * 2, 1.5);
  }

  /** The pilot's last hull reading; a drop starts (or adds to) the hit ring and red figure. */
  private remember(id: string, health: number, maxHealth: number, now: number): TagMemory {
    let memory = this.memory.get(id);
    if (!memory) {
      memory = {
        health,
        hitAt: Number.NEGATIVE_INFINITY,
        hitAmount: 0,
        maxHealth: Math.max(1, maxHealth),
        seen: true,
      };
      this.memory.set(id, memory);
      return memory;
    }
    memory.seen = true;
    memory.maxHealth = Math.max(1, maxHealth);
    if (health < memory.health && health >= 0) {
      const lost = memory.health - health;
      memory.hitAmount = now - memory.hitAt < HIT_MERGE_MS ? memory.hitAmount + lost : lost;
      memory.hitAt = now;
    }
    memory.health = health;
    return memory;
  }

  private arc(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    ratio: number,
    callsign: string,
    local: boolean,
    critical: boolean,
    compact: boolean,
    now: number
  ): void {
    const ink = hullInk(ratio, callsign);
    const pulse = critical ? 0.55 + 0.45 * Math.sin(now / 120) : 1;
    const width = local ? (compact ? 2 : 2.5) : compact ? 3 : 3.5;
    ctx.lineCap = 'round';
    // A dark under-stroke keeps the arc legible over bright rocks, flames and bloom.
    ctx.beginPath();
    ctx.arc(x, y, r, ARC_START, ARC_START + ARC_SPAN);
    ctx.strokeStyle = 'rgba(0, 0, 10, 0.55)';
    ctx.lineWidth = width + 3;
    ctx.stroke();
    ctx.strokeStyle = hexToRgba(callsign, local ? 0.18 : 0.24);
    ctx.lineWidth = width;
    ctx.stroke();
    if (ratio > 0) {
      ctx.beginPath();
      ctx.arc(x, y, r, ARC_START, ARC_START + ARC_SPAN * ratio);
      ctx.strokeStyle = hexToRgba(ink, 0.95 * pulse);
      ctx.stroke();
    }
    if (critical) {
      // The whole ring breathes red while the hull is about to give.
      ctx.beginPath();
      ctx.arc(x, y, r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.4 * pulse);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  /** `force` is 0..1 how heavy the blow was: a scratch blinks the ring, a crash throws sparks. */
  private hitRing(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    t: number,
    force: number
  ) {
    const fade = 1 - t;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r + 2 + 12 * t * force, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, 0.9 * fade);
    ctx.lineWidth = 1 + 4 * fade * force;
    ctx.stroke();
    if (force < 0.4) {
      return;
    }
    // A white-hot flash on the ring itself for the first instant of the hit.
    if (t < 0.35) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 244, 240, ${(0.9 * (1 - t / 0.35)).toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    // Eight short sparks thrown out from the ring.
    ctx.strokeStyle = hexToRgba(HUD_INK.danger, fade);
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const inner = r + 6 + 10 * t;
      const outer = inner + 7 * fade + 2;
      ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
      ctx.lineTo(x + Math.cos(a) * outer, y + Math.sin(a) * outer);
    }
    ctx.stroke();
  }

  /**
   * The damage taken, as an outlined figure that pops and drifts out from the ship. Its size is
   * the blow's: a graze is a small number, a crash the largest thing beside the hull.
   */
  private hitFigure(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    offset: { x: number; y: number },
    amount: number,
    force: number,
    t: number,
    compact: boolean
  ): void {
    const pop = t < 0.12 ? 0.6 + (t / 0.12) * 0.7 : 1.3 - Math.min(0.3, (t - 0.12) * 0.9);
    const px = (compact ? 28 : 34) * (0.5 + 0.5 * force) * pop;
    // A graze is gone in half the time a crash stays up.
    const life = Math.min(1, t / (0.5 + 0.5 * force));
    const alpha = life < 0.65 ? 1 : 1 - (life - 0.65) / 0.35;
    if (alpha <= 0) {
      return;
    }
    const text = `−${Math.round(amount)}`;
    ctx.font = valueFont(px, 900);
    const width = ctx.measureText(text).width + 6;
    const rise = 14 * t;
    const spot = (sx: number, sy: number) => ({
      x: screen.x + offset.x * sx,
      y: screen.y + offset.y * sy - rise,
    });
    labels.request({
      id: 'own-hit',
      rank: LABEL_RANK.ownDamage,
      width,
      height: px,
      spots: [spot(1, 1), spot(1, -1), spot(-1, 1), spot(-1, -1)],
      fixed: true,
      paint: (target, x, y) => {
        target.globalAlpha *= alpha;
        target.font = valueFont(px, 900);
        target.textAlign = 'center';
        target.textBaseline = 'middle';
        target.lineJoin = 'round';
        // A white-hot outline over a dark keyline, then the red face: legible on rock and fire.
        target.lineWidth = Math.max(4, px * 0.3);
        target.strokeStyle = 'rgba(20, 0, 6, 0.9)';
        target.strokeText(text, x, y);
        target.lineWidth = Math.max(1.5, px * 0.1);
        target.strokeStyle = 'rgba(255, 240, 240, 0.95)';
        target.strokeText(text, x, y);
        target.fillStyle = '#FF3B5C';
        target.fillText(text, x, y);
      },
    });
  }

  /** The spawn shield (and the brief blink after a menu closes) as a faint bubble round the hull. */
  private bubble(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    strength: number,
    now: number
  ): void {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(HUD_INK.shield, 0.06 + 0.06 * strength);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(HUD_INK.shield, 0.35 + 0.3 * strength);
    ctx.lineWidth = 1.25;
    ctx.stroke();
    // Three bright segments orbit the bubble so it reads as an active field, not a decal.
    const spin = now / 900;
    ctx.lineWidth = 2;
    ctx.strokeStyle = hexToRgba(HUD_INK.shield, 0.85 * strength);
    for (let i = 0; i < 3; i++) {
      const a = spin + (i * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.arc(x, y, r, a, a + 0.5);
      ctx.stroke();
    }
  }

  /** A partner's name on a dark plate `reach` from their hull, on the first side with room. */
  private nameplate(
    ctx: CanvasRenderingContext2D,
    labels: HudLabels,
    id: string,
    name: string,
    status: { text: string; ink: string } | null,
    reach: number,
    ink: string,
    compact: boolean,
    alpha = 1
  ): void {
    const px = compact ? 13 : 14;
    const plate = plateLabel(
      ctx,
      [
        { text: name, px, ink },
        ...(status === null ? [] : [{ text: status.text, px: px - 1.5, ink: status.ink }]),
      ],
      ink
    );
    labels.request({
      id: `name:${id}`,
      rank: LABEL_RANK.crewName,
      width: plate.width,
      height: plate.height,
      spots: aroundSpots(screen.x, screen.y, reach, plate.width, plate.height),
      paint: (target, x, y) => {
        target.globalAlpha *= alpha;
        plate.paint(target, x, y);
      },
    });
  }

  reset(): void {
    this.memory.clear();
  }
}

/** Keep a ring at the edge of a panel off its glass; nothing to do while no panel is that close. */
function clipOutPanels(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  reach: number,
  viewport: { width: number; height: number },
  covers: readonly HudCover[]
): void {
  for (const cover of covers) {
    if (coverTouches(cover, x, y, reach)) {
      ctx.beginPath();
      ctx.rect(0, 0, viewport.width, viewport.height);
      if (cover.round === true) {
        const radius = cover.width / 2;
        ctx.moveTo(cover.x + radius * 2, cover.y + radius);
        ctx.arc(cover.x + radius, cover.y + radius, radius, 0, Math.PI * 2);
      } else {
        ctx.rect(cover.x, cover.y, cover.width, cover.height);
      }
      ctx.clip('evenodd');
    }
  }
}
